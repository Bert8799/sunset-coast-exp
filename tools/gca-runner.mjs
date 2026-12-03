import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { stripVTControlCharacters } from 'node:util'
import { milestones, validateProjection } from '../scripts/playtest.mjs'
import { budgets, configure, detect, initConfig, polishSettings, setupHint, timeouts } from './init-config.mjs'
import { doctor } from './critic-doctor.mjs'
import { axes, validateFeedback, verdict, verdictSchema } from './verdict.mjs'
import { isolated, listReferenceImages, withEvidence } from './critic-sandbox.mjs'

const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)))
process.chdir(root)
const read = name => fs.readFile(name, 'utf8')
const json = async name => JSON.parse(await read(name))
const save = async (name, value) => {
  const tmp = name + '.tmp'
  await fs.writeFile(tmp, JSON.stringify(value, null, 2) + '\n')
  await fs.rename(tmp, name)
}
const MAX_LOG_CHARS = 16_384
const HEARTBEAT_MS = 30_000
const NETWORK_FAILURE_LIMIT = 5
const NETWORK_FAILURES = [
  /\b(?:ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ECONNRESET|EAI_AGAIN)\b/i,
  /\b(?:connection (?:refused|reset|timed out)|network (?:error|timeout)|socket hang up)\b/i,
  /\b(?:too many requests|HTTP(?: error| status)?[ :]+429|(?:usage|rate)[ _-]+limit(?:_(?:exceeded|reached))?)\b/i,
  /\b(?:quota[ _-]+(?:exceeded|exhausted)|exceeded (?:your (?:current )?)?quota|insufficient_quota)\b/i
]
const RETRY_CHATTER = /^(?:at\s|caused by:)|\b(?:retrying|retry attempt|reconnecting|backoff|backing off)\b/i
const usage = 'Usage: detect | configure --projector H[:M] --builder H[:M] --critic H[:M] | init | project | run M1..M4 [--from-gates] | review M1..M4 | polish M1..M4 <feedback.json> | doctor critic | --dry-run'

let cfg
async function loadConfig(action) {
  let config
  try { config = await json('gca.config.json') } catch (e) {
    if (e.code !== 'ENOENT') throw e
    if (action === '--dry-run') {
      console.log('Using gca.config.example.json for dry-run.')
      config = await json('gca.config.example.json')
    } else if (process.stdin.isTTY) config = await initConfig({offer: true})
    else throw Error(setupHint)
  }
  config.critic.isolation ??= 'bwrap'
  assert(['bwrap', 'tmpdir'].includes(config.critic.isolation), 'critic.isolation must be bwrap or tmpdir')
  for (const [name, , initial, limit] of [...budgets, ...timeouts]) {
    if (config[name] === undefined) config[name] = initial
    const value = config[name]
    assert(Number.isInteger(value) && value >= 0 && value <= limit, name + ' must be 0..' + limit)
  }
  if (config.polish === undefined) config.polish = {}
  assert(config.polish && typeof config.polish === 'object' && !Array.isArray(config.polish), 'polish must be an object')
  for (const [name, , initial, limit] of polishSettings) {
    if (config.polish[name] === undefined) config.polish[name] = initial(config)
    const value = config.polish[name]
    assert(Number.isInteger(value) && value >= 0 && value <= limit, 'polish.' + name + ' must be 0..' + limit)
  }
  if (config.maxProjectRepairs === undefined) config.maxProjectRepairs = 2
  assert(Number.isInteger(config.maxProjectRepairs) && config.maxProjectRepairs >= 0 && config.maxProjectRepairs <= 3,
    'maxProjectRepairs must be 0..3')
  return config
}
function invocation(role, prompt, images = []) {
  const spec = cfg[role]
  assert(spec, 'Missing CLI configuration for ' + role)
  assert(typeof spec.command === 'string' && spec.command && Array.isArray(spec.args) && spec.args.every(s => typeof s === 'string'), role + ': invalid command/args')
  assert.equal(Number(spec.stdin === true) + spec.args.filter(a => a === '{prompt}').length, 1, role + ': choose one prompt input')
  const args = spec.args.flatMap(arg => {
    if (arg === '{prompt}') return [prompt]
    if (arg === '{images}') {
      assert(typeof spec.imageFlag === 'string' && spec.imageFlag, 'missing imageFlag')
      return images.flatMap(name => [spec.imageFlag, name])
    }
    return [arg]
  })
  return { cmd: spec.command, args, input: spec.stdin ? prompt : undefined }
}
function killProcessGroup(child) {
  if (!child.pid) return
  if (process.platform === 'win32') {
    child.kill('SIGKILL')
    return
  }
  try { process.kill(-child.pid, 'SIGKILL') }
  catch (e) { if (e.code !== 'ESRCH') child.kill('SIGKILL') }
}

function appendTail(buf, chunk) {
  const next = buf + chunk
  return next.length > MAX_LOG_CHARS ? next.slice(-MAX_LOG_CHARS) : next
}

function readLines(emitLine) {
  let remainder = ''
  return {
    push(chunk) {
      const lines = (remainder + chunk).split(/\r\n?|\n/)
      remainder = appendTail('', lines.pop())
      for (const line of lines) emitLine(line)
    },
    flush() {
      if (remainder) emitLine(remainder)
      remainder = ''
    }
  }
}

function execute({
  cmd, args, cwd = root, env = process.env, input,
  idleTimeoutMs = 0, maxWallClockMs = 0, fastFailOnNetworkErrors = false,
  stream = false, label = cmd, captureStdout = !stream, onStarted
}) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now()
    const detached = process.platform !== 'win32' && (idleTimeoutMs > 0 || maxWallClockMs > 0 || fastFailOnNetworkErrors)
    const child = spawn(cmd, args, {cwd, env, detached, stdio: 'pipe'})
    let stdout = '', log = '', stderrTail = ''
    let idleTimer, wallClockTimer, termination
    let networkFailures = 0
    const heartbeat = stream ? setInterval(() => {
      const elapsedSec = Math.round((Date.now() - startedAt) / 1000)
      process.stderr.write(`[${label}] running (${elapsedSec}s elapsed)\n`)
    }, HEARTBEAT_MS) : null
    heartbeat?.unref()
    const cleanup = () => {
      clearTimeout(idleTimer)
      clearTimeout(wallClockTimer)
      clearInterval(heartbeat)
    }
    const stop = (reason, diagnostic) => {
      if (termination) return
      termination = {reason, diagnostic}
      cleanup()
      killProcessGroup(child)
      // Release the pipes even if an inherited descriptor outlives the group.
      child.stdin.destroy()
      child.stdout.destroy()
      child.stderr.destroy()
    }
    const resetIdleTimer = () => {
      if (idleTimeoutMs <= 0 || termination) return
      clearTimeout(idleTimer)
      idleTimer = setTimeout(() => stop('idle_timeout',
        `${label} timed out after ${Math.round(idleTimeoutMs / 1000)}s of inactivity (${idleTimeoutMs}ms)`), idleTimeoutMs)
    }
    const observeLine = raw => {
      const line = stripVTControlCharacters(raw).trimEnd()
      if (!line.trim()) return
      if (stream) {
        const compact = line.length > 240 ? line.slice(0, 237) + '...' : line
        process.stderr.write(`[${label}] ${compact}\n`)
      }
      if (!fastFailOnNetworkErrors || termination) return
      if (NETWORK_FAILURES.some(pattern => pattern.test(line))) {
        if (++networkFailures === NETWORK_FAILURE_LIMIT) stop('network_fast_fail',
          `${label} fast-fail: repeated network/quota errors (${NETWORK_FAILURE_LIMIT} consecutive failures)`)
      } else if (!RETRY_CHATTER.test(line.trimStart())) networkFailures = 0
    }
    const observeOutput = stream || fastFailOnNetworkErrors
    const stdoutLines = observeOutput ? readLines(observeLine) : null
    const stderrLines = observeOutput ? readLines(observeLine) : null
    resetIdleTimer()
    if (maxWallClockMs > 0) wallClockTimer = setTimeout(() => stop('wall_clock_timeout',
      `${label} exceeded its wall-clock cap (${maxWallClockMs}ms)`), maxWallClockMs)
    child.stdout.setEncoding('utf8').on('data', s => {
      resetIdleTimer()
      if (captureStdout) stdout += s
      log = appendTail(log, s)
      stdoutLines?.push(s)
    })
    child.stderr.setEncoding('utf8').on('data', s => {
      resetIdleTimer()
      log = appendTail(log, s)
      stderrTail = appendTail(stderrTail, s)
      stderrLines?.push(s)
    })
    child.on('error', err => { cleanup(); if (!termination) reject(err) })
    child.stdin.on('error', e => { if (e.code !== 'EPIPE' && !termination) reject(e) })
    child.stdin.end(input)
    child.on('close', (code, signal) => {
      cleanup()
      stdoutLines?.flush()
      stderrLines?.flush()
      const launchFailed = code !== 0 && cmd === '/usr/bin/bwrap' && /^bwrap:/m.test(stderrTail)
      if (child.pid && !launchFailed) onStarted?.()
      if (termination) return reject(Object.assign(Error(termination.diagnostic + (log ? '\n' + log : '')), {termination}))
      if (code === 0) return resolve(stdout)
      reject(Error(cmd + ' exited ' + (code ?? signal) + (log ? '\n' + log : '')))
    })
  })
}

async function appendTelemetry(record) {
  const name = 'qa_shots/telemetry.json'
  let history = []
  try { history = await json(name) } catch (e) { if (e.code !== 'ENOENT') throw e }
  history.push(record)
  await save(name, history)
}

async function executeRole(role, text, cwd = root, images = [], options) {
  const cli = invocation(role, text, images)
  const limits = options?.mode === 'polish' ? cfg.polish : cfg
  let temporary, patch
  try {
    if (cfg[role].dshModel) {
      const slug = cfg[role].dshModel
      const split = slug.indexOf('/')
      const provider = split < 0 ? 'deepseek-official' : slug.slice(0, split)
      const model = slug.slice(split + 1)
      assert(provider && model, 'Expected a dsh model slug or provider/model')
      temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'gca-dsh-'))
      patch = path.join(temporary, 'model.yml')
      await fs.writeFile(patch, JSON.stringify([{id: 'agent-default-model', config: {provider, model}}]))
      cli.args = cli.args.map(arg => arg === '{modelPatch}' ? patch : arg)
    }
    if (options?.schema && path.basename(cli.cmd) === 'codex') {
      const execIndex = cli.args.indexOf('exec')
      assert(execIndex >= 0, 'Codex critic requires the exec subcommand')
      await save(path.join(cwd, 'response-schema.json'), options.schema)
      const schemaIndex = cli.args.indexOf('--output-schema')
      if (schemaIndex >= 0) cli.args.splice(schemaIndex, 2)
      cli.args.splice(execIndex + 1, 0, '--output-schema', 'response-schema.json')
    }
    const launch = role === 'critic' ? await isolated(cli.cmd, cli.args, cwd, cfg.critic.isolation, patch) : {cwd}
    return await execute({
      ...cli,
      ...launch,
      idleTimeoutMs: limits.idleTimeoutMs,
      maxWallClockMs: limits.maxWallClockMs,
      fastFailOnNetworkErrors: true,
      stream: true,
      label: role,
      captureStdout: role === 'critic',
      onStarted: options?.onStarted
    })
  } catch (e) {
    if (e.termination) {
      const {reason, diagnostic} = e.termination
      try {
        const context = options?.mode === 'polish' ? {action: 'polish', milestone: options.milestone, runId: options.runId, round: options.round} : {}
        await appendTelemetry({event: 'role_terminated', role, reason, error: diagnostic, endedAt: new Date().toISOString(), ...context})
      } catch (writeError) {
        console.error('Could not write qa_shots/telemetry.json: ' + writeError.message)
      }
    }
    throw e
  } finally { if (temporary) await fs.rm(temporary, {recursive: true, force: true}) }
}
const prompt = role => read('tools/prompts/' + role + '.md')
const contracts = ['contracts/DESIGN_CONTRACT.md', 'contracts/playtest.json']
async function checkContracts(base = root) {
  return validateProjection(await read(path.join(base, contracts[0])), await json(path.join(base, contracts[1])), await json('public/models/manifest.json'))
}

async function project() {
  const staging = await fs.mkdtemp(path.join(os.tmpdir(), 'gca-project-'))
  let removeStaging = true
  try {
    for (const file of ['scripts/playtest.mjs', 'docs/GAME_BRIEF.md', 'docs/ART_AND_ASSET_SPEC.md', 'public/models/manifest.json', 'contracts/templates']) {
      try { await fs.cp(file, path.join(staging, file), {recursive: true}) }
      catch (e) { if (e.code !== 'ENOENT' || file !== 'docs/ART_AND_ASSET_SPEC.md') throw e }
    }
    const references = await listReferenceImages(root)
    if (references.length) await fs.mkdir(path.join(staging, 'docs/references'))
    for (const file of references) await fs.copyFile(file, path.join(staging, file))
    const instructions = await prompt('projector')
    let feedback = ''
    for (let round = 0; ; round++) {
      await executeRole('projector', instructions + feedback, staging, references)
      try {
        await checkContracts(staging)
        break
      } catch (e) {
        if (round >= cfg.maxProjectRepairs) throw e
        feedback = '\nPatch the existing drafts in place to resolve this validation error:\n' + e.message
        console.error('Projection repair ' + (round + 1) + '/' + cfg.maxProjectRepairs + ': ' + e.message)
      }
    }
    const previous = new Map()
    try {
      for (const file of contracts) {
        try { previous.set(file, await read(file)) }
        catch (e) { if (e.code !== 'ENOENT') throw e; previous.set(file, null) }
        const output = path.join(staging, file)
        assert.equal(await fs.realpath(output), output, 'Expected a regular projection output')
        await fs.copyFile(output, file + '.new')
        await fs.rename(file + '.new', file)
      }
    } catch (e) {
      for (const [file, contents] of previous) {
        await fs.rm(file + '.new', {force: true})
        if (contents === null) await fs.rm(file, {force: true})
        else await fs.writeFile(file, contents)
      }
      throw e
    }
  } catch (error) {
    try {
      const archive = await fs.mkdtemp('qa_shots/project-failed-' + Date.now() + '-')
      await fs.cp(staging, archive, {recursive: true})
      await fs.writeFile(path.join(archive, 'error.txt'), error.message + '\n')
      console.error('Projection drafts saved to ' + archive)
    } catch (archiveError) {
      removeStaging = false
      console.error('Archive failed. Staging retained at ' + staging + ': ' + archiveError.message)
    }
    throw error
  } finally {
    if (removeStaging) await fs.rm(staging, {recursive: true, force: true})
  }
}
async function buildMilestone(instructions, frozen, options) {
  try {
    await executeRole('builder', instructions, root, [], options)
  } finally {
    const changed = []
    for (const [name, original] of frozen) {
      let current
      try { current = await read(name) } catch (e) { if (e.code !== 'ENOENT') throw e }
      if (current !== original) {
        await fs.writeFile(name, original)
        changed.push(name)
      }
    }
    assert(!changed.length, 'Builder modified frozen contracts. Restored: ' + changed.join(', '))
  }
}

const executeCritic = (text, dir, images, schema, onStarted, options) =>
  executeRole('critic', text, dir, images, {...options, schema, onStarted})

async function review(id, requirements, round, {previous, polish} = {}) {
  const relative = path.join('qa_shots', id)
  const archive = path.join(relative, 'round_' + round)
  // Older gate archives predate document snapshots.
  const docsRoot = previous && await fs.stat(path.join(previous, 'docs')).catch(e => {
    if (e.code !== 'ENOENT') throw e
  }) ? path.resolve(previous) : root
  return withEvidence(root, id, async (dir, images, indexFile) => {
    const report = await json(path.join(dir, relative, 'report.json'))
    assert.deepEqual(report.requirements, requirements, 'Verification requirements differ from the gate archive or frozen contract')
    if (previous) {
      for (const file of ['report.json', ...report.shots]) {
        const current = await fs.readFile(path.join(dir, relative, file))
        assert(current.equals(await fs.readFile(path.join(previous, file))), 'Evidence differs from gate archive: ' + file)
      }
    }
    const staging = await fs.mkdtemp(path.join(relative, '.archive-'))
    try {
      await fs.cp(path.join(dir, relative), staging, {recursive: true})
      await fs.cp(path.join(dir, 'docs'), path.join(staging, 'docs'), {recursive: true})
      await fs.rename(staging, archive)
    } finally { await fs.rm(staging, {recursive: true, force: true}) }
    const index = await json(path.join(dir, indexFile))
    const mode = polish ? 'polish' : 'milestone'
    const instructions = ['Mode: ' + mode, await prompt('critic'), 'Review index ' + indexFile,
      'Rendered game screenshots ' + JSON.stringify(index.shots),
      'Ground-truth visual references ' + JSON.stringify(index.referenceImages)]
    const criteria = polish && {ids: polish.feedback.items.map(item => item.id), evidence: index.polish.evidence}
    if (polish) {
      instructions.push('Human feedback ' + index.polish.feedbackFile)
      if (index.polish.baseline) instructions.push('Earlier baseline evidence ' + JSON.stringify(index.polish.baseline))
    }
    try {
      const options = polish && {mode, runId: polish.runId, milestone: id, round}
      const raw = await executeCritic(instructions.join('\n'), dir, images, verdictSchema(requirements, criteria), undefined, options)
      const result = verdict(raw, requirements, criteria)
      await save(path.join(relative, 'critic_round_' + round + '.json'), result)
      return result
    } catch (e) { throw Error(e.message + '\nReview archive: ' + archive, {cause: e}) }
  }, docsRoot, polish)
}

async function latestRound(dir) {
  const rounds = (await fs.readdir(dir)).filter(name => /^round_\d+$/.test(name)).map(name => Number(name.slice(6)))
  return rounds.length ? Math.max(...rounds) : undefined
}

async function reviewOnly(id) {
  const dir = path.join('qa_shots', id)
  // The runner creates round archives only after all four gates pass.
  const last = await latestRound(dir)
  assert(last !== undefined, 'No evidence archived after all four gates for ' + id)
  const previous = path.join(dir, 'round_' + last)
  const report = await json(path.join(previous, 'report.json'))
  const storedFeedback = await json(path.join(previous, 'feedback.json')).catch(e => {
    if (e.code !== 'ENOENT') throw e
  })
  let polish
  if (storedFeedback !== undefined) {
    const {polish: context} = await json(path.join(previous, 'review_index.json'))
    const feedback = validateFeedback(storedFeedback)
    const {baselineRound, runId} = context
    assert(baselineRound === undefined || (Number.isSafeInteger(baselineRound) && baselineRound >= 0 && baselineRound < last),
      'Invalid polish baseline round')
    polish = {feedback, baselineRound, runId}
  }
  const result = await review(id, report.requirements, last + 1, {previous, polish})
  console.log(JSON.stringify(result, null, 2))
  if (!result.ship || result.feedback?.some(item => item.status === 'unresolved')) process.exitCode = 1
}
async function run(id, {fromGates = false, humanFeedback} = {}) {
  const { maxGateRepairs, maxCriticRepairs, critic: {isolation} } = cfg
  const maxRepairs = humanFeedback ? Math.min(cfg.polish.maxRepairs, maxGateRepairs + maxCriticRepairs) : maxGateRepairs + maxCriticRepairs
  const maxTotalRounds = maxRepairs + 1
  const plan = await checkContracts()
  const frozen = new Map(await Promise.all(contracts.map(async name => [name, await read(name)])))
  const dir = 'qa_shots/' + id
  const started = Date.now()
  let polish
  if (humanFeedback) {
    await fs.mkdir(dir, {recursive: true})
    const baselineRound = await latestRound(dir)
    polish = {feedback: humanFeedback, baselineRound, runId: id + '-' + started}
  } else {
    try { await fs.rename(dir, dir + '-before-' + started) }
    catch (e) { if (e.code !== 'ENOENT') throw e }
    await fs.mkdir(dir)
  }
  const firstRound = (polish?.baselineRound ?? -1) + 1
  const mode = polish ? 'polish' : 'milestone'
  const stats = { milestone: id, startedAt: new Date(started).toISOString(), fromGates, maxGateRepairs, maxCriticRepairs, maxTotalRounds, isolation, gateFailures: 0, gateRepairs: 0, criticRepairs: 0, repairRounds: 0, verdicts: [], ship: false }
  const input = []
  if (polish) {
    const snapshot = JSON.stringify(humanFeedback, null, 2) + '\n'
    const feedbackHash = createHash('sha256').update(snapshot).digest('hex')
    Object.assign(stats, {action: 'polish', runId: polish.runId, baselineRound: polish.baselineRound, firstRound,
      feedbackHash, maxPolishRepairs: cfg.polish.maxRepairs, idleTimeoutMs: cfg.polish.idleTimeoutMs, maxWallClockMs: cfg.polish.maxWallClockMs})
    input.push('Human playtest feedback', snapshot)
    if (polish.baselineRound !== undefined) input.push('Baseline review archive ' + dir + '/round_' + polish.baselineRound)
    console.log(id, 'polish starts at round', firstRound)
  }
  let feedback = ''
  try {
    for (let attempt = 0; attempt < maxTotalRounds; attempt++) {
      const round = firstRound + attempt
      stats.repairRounds = attempt
      if (fromGates && attempt === 0) {
        console.log(id, 'round', round, '(--from-gates: skipping builder, running gates)')
      } else {
        console.log(id, 'builder round', round)
        const options = polish && {mode, runId: polish.runId, milestone: id, round}
        const instructions = ['Mode: ' + mode, await prompt('builder'), id, ...input, feedback].join('\n')
        await buildMilestone(instructions, frozen, options)
      }
      feedback = ''
      for (const args of [['typecheck'], ['build'], ['check:arch'], ['verify', '--', id]]) {
        console.log('npm run', ...args)
        try { await execute({cmd: 'npm', args: ['run', ...args], stream: true, label: 'npm run ' + args.join(' '), captureStdout: false}) }
        catch (e) { stats.gateFailures++; feedback = 'npm run ' + args.join(' ') + '\n' + e.message; break }
      }
      const failedGate = Boolean(feedback)
      if (!failedGate) {
        console.log(id, 'critic round', round)
        const result = await review(id, plan.milestones[id].requirements, round, {polish})
        stats.verdicts.push({ round, buildDigest: (await json(dir + '/round_' + round + '/report.json')).buildDigest, ...result })
        const unresolved = result.feedback?.filter(item => item.status === 'unresolved') ?? []
        if (result.ship && !unresolved.length) {
          stats.ship = true
          if (polish) {
            stats.outcome = result.feedback.some(item => item.status === 'needs_playtest') ? 'needs_playtest' : 'ready_for_approval'
            console.log(id, 'polish', stats.outcome)
          }
          return
        }
        const blockers = Object.groupBy(result.blockers, b => b.owner_dir)
        feedback = JSON.stringify(polish ? {blockers, feedback: unresolved} : blockers)
      }
      const repairKey = failedGate ? 'gateRepairs' : 'criticRepairs'
      const repairLimit = failedGate ? maxGateRepairs : maxCriticRepairs
      if (stats[repairKey] >= repairLimit) throw Error((failedGate ? 'Gate' : 'Critic') + ' repair budget exhausted\n' + feedback)
      if (polish && attempt >= maxRepairs) throw Error('Polish repair budget exhausted\n' + feedback)
      stats[repairKey]++
      console.error(feedback)
    }
    throw Error('Max total rounds exhausted (' + maxTotalRounds + ')')
  } catch (e) {
    stats.error = e.message
    if (polish) stats.outcome = 'blocked'
    throw e
  } finally {
    stats.elapsedMs = Date.now() - started
    await appendTelemetry(stats)
  }
}
async function dryRun() {
  console.log('Role timeouts (ms)', JSON.stringify(Object.fromEntries(timeouts.map(([name]) => [name, cfg[name]]))))
  console.log('Polish limits', JSON.stringify(cfg.polish))
  const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'gca-smoke-'))
  try {
    const dir = path.join(fixture, 'qa_shots/M1')
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(path.join(dir, 'sample.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4xkAAAAASUVORK5CYII=', 'base64'))
    await save(path.join(dir, 'report.json'), {milestone: 'M1', passed: true, requirements: {'REQ-01': 'The marker changes.'},
      snapshots: [{initial: {marker: 0}}, {step: 2, assertion: {requirement_id: 'REQ-01', path: 'marker', op: 'changed'}, state: {marker: 1}}],
      captures: [{file: 'sample.png', requirements: ['REQ-01']}], shots: ['sample.png']})
    await fs.mkdir(path.join(dir, 'round_0'))
    for (const file of ['report.json', 'sample.png']) await fs.copyFile(path.join(dir, file), path.join(dir, 'round_0', file))
    const feedback = validateFeedback({items: [
      {id: 'FB-01', note: 'Make the marker visible.', expected: 'A marker is visible in the frame.', evidence: {shots: ['sample.png']}},
      {id: 'FB-02', note: 'The action feels abrupt.', expected: 'The transition feels smooth.'}
    ]})
    assert.throws(() => validateFeedback({items: [feedback.items[0], feedback.items[0]]}), /Duplicate feedback ID/)
    await withEvidence(fixture, 'M1', async (cwd, images, indexFile) => {
      const index = await json(path.join(cwd, indexFile))
      assert.equal(index.requirements['REQ-01'].assertions[0].actual, 1)
      assert.deepEqual(index.requirements['REQ-01'].shots, ['sample.png'])
      assert.deepEqual(index.shots, ['qa_shots/M1/sample.png'])
      assert.deepEqual(index.referenceImages, await listReferenceImages(root))
      assert.deepEqual(index.polish.baseline.shots, ['baseline/sample.png'])
      assert.deepEqual(index.polish.evidence, ['qa_shots/M1/sample.png', 'assertion:2'])
      assert.deepEqual(await json(path.join(cwd, index.polish.feedbackFile)), feedback)
      assert.deepEqual(images, [...index.shots, ...index.referenceImages, ...index.polish.baseline.shots])
      for (const file of index.referenceImages) {
        assert(index.files.includes(file), 'Reference missing from evidence inventory: ' + file)
        const [original, copied] = await Promise.all([fs.readFile(file), fs.readFile(path.join(cwd, file))])
        assert(original.equals(copied), 'Reference differs in sandbox: ' + file)
      }
      console.log('Copied and indexed referenceImages', JSON.stringify(index.referenceImages))
      const attachments = {projector: index.referenceImages, builder: [], critic: images}
      for (const role of ['projector', 'builder', 'critic']) {
        assert((await prompt(role)).trim())
        const cli = invocation(role, '<prompt>', attachments[role])
        console.log(role, JSON.stringify([cli.cmd, ...cli.args]), cli.input ? '(stdin)' : '')
      }
      const sample = {ship: true, summary: 'Evidence checked', scores: Object.fromEntries(axes.map(axis => [axis, 1])), blockers: []}
      const criteria = {ids: feedback.items.map(item => item.id), evidence: index.polish.evidence}
      const result = {...sample, feedback: [
        {id: 'FB-01', status: 'resolved', evidence: [index.shots[0]], detail: 'Marker visible in the current capture.'},
        {id: 'FB-02', status: 'needs_playtest', evidence: [], detail: 'Repeat the action and check transition feel.'}
      ]}
      const output = 'Review complete\n```json\n' + JSON.stringify(result) + '\n```\n'
      for (const mode of ['tmpdir', 'bwrap']) {
        let checks = 'repo=$1; shift; for image do test -r "$image"; done; test -r qa_shots/M1/feedback.json && test -r baseline/report.json && test -r docs/GAME_BRIEF.md && test ! -e src'
        if (mode === 'bwrap') checks += ' && test ! -e "$repo" && test ! -e /proc/1/root"$repo"'
        const probe = await isolated('sh', ['-ec', checks + ' && cat', 'probe', root, ...images], cwd, mode)
        let raw
        try { raw = await execute({...probe, input: output, captureStdout: true}) }
        catch (e) {
          const unavailable = e.code === 'ENOENT' || /bwrap: .*?(?:namespace|[Pp]ermission|[Oo]peration not permitted)/.test(e.message)
          if (cfg.critic.isolation !== 'tmpdir' || mode !== 'bwrap' || !unavailable) throw e
          console.log('bwrap probe unavailable on this host: ' + e.message)
          continue
        }
        assert.deepEqual(verdict(raw, {}, criteria), result)
        console.log(mode + ' polish evidence and fenced verdict OK')
      }
      assert.deepEqual(verdict('Response: ' + JSON.stringify(sample) + ' (end)', {}), sample)
      assert.throws(() => verdict('{"ship": true}', {}))
      assert.throws(() => verdict(JSON.stringify({...result, feedback: result.feedback.slice(1)}), {}, criteria), /Missing feedback results/)
    }, root, {feedback, baselineRound: 0, runId: 'dry-run'})
  } finally { await fs.rm(fixture, {recursive: true, force: true}) }
  assert.deepEqual(parseCommand(['run', 'M1']), {action: 'run', id: 'M1', fromGates: false})
  assert.deepEqual(parseCommand(['run', 'M2', '--from-gates']), {action: 'run', id: 'M2', fromGates: true})
  assert.deepEqual(parseCommand(['run', '--from-gates', 'M3']), {action: 'run', id: 'M3', fromGates: true})
  assert.throws(() => parseCommand(['run', 'M1', '--unknown']))
  assert.throws(() => parseCommand(['run', '--from-gates']))
  assert.throws(() => parseCommand(['review', 'M1', '--from-gates']))
  assert.deepEqual(parseCommand(['review', 'M1']), {action: 'review', id: 'M1'})
  assert.deepEqual(parseCommand(['polish', 'M4', 'feedback.json']), {action: 'polish', id: 'M4', feedbackFile: 'feedback.json'})
  assert.throws(() => parseCommand(['polish', 'M1']))
  assert.throws(() => parseCommand(['polish', 'M5', 'feedback.json']))
  assert.deepEqual(parseCommand(['doctor', 'critic']), {action: 'doctor', id: 'critic'})
  await probeProcessLimits()
  console.log('Dry run OK')
}

async function probeProcessLimits() {
  const probe = (script, options) => execute({cmd: process.execPath, args: ['-e', script],
    label: 'dry-run process probe', captureStdout: false, ...options})
  const active = `
    const timer = setInterval(() => console.log('working'), 20)
    setTimeout(() => clearInterval(timer), 1000)
  `
  await assert.rejects(probe(active, {maxWallClockMs: 250}), /wall-clock cap \(250ms\)/)

  const retries = `
    for (const code of ['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNRESET']) {
      console.error(code)
      console.error('Retrying shortly')
    }
  `
  const fastFail = {fastFailOnNetworkErrors: true}
  await probe(retries + "console.error('Tool completed')\n" + retries, fastFail)
  await assert.rejects(probe(retries + "console.log('usage limit reached')\nsetTimeout(() => {}, 1000)", fastFail),
    /fast-fail: repeated network\/quota errors \(5 consecutive failures\)/)
  console.log('Wall-clock cap, network fast-fail and progress reset OK')
}

function parseCommand(argv) {
  const [action, ...rest] = argv
  if (action === 'detect' && !rest.length) return {action}
  if (action === 'configure') return {action, rest}
  if (action === 'init' && !rest.length) return {action}
  if (action === '--dry-run' && !rest.length) return {action}
  if (action === 'project' && !rest.length) return {action}
  if (action === 'doctor' && rest.length === 1 && rest[0] === 'critic') return {action, id: 'critic'}
  if (action === 'review' && rest.length === 1 && milestones.includes(rest[0])) return {action, id: rest[0]}
  if (action === 'polish' && rest.length === 2 && milestones.includes(rest[0]) && rest[1] && !rest[1].startsWith('-')) {
    return {action, id: rest[0], feedbackFile: rest[1]}
  }
  if (action === 'run') {
    let fromGates = false
    const positionals = []
    for (const arg of rest) {
      if (arg === '--from-gates') {
        assert(!fromGates, usage)
        fromGates = true
      } else {
        assert(!arg.startsWith('-'), usage)
        positionals.push(arg)
      }
    }
    assert(positionals.length === 1 && milestones.includes(positionals[0]), usage)
    return {action, id: positionals[0], fromGates}
  }
  throw Error(usage)
}

async function main() {
  const parsed = parseCommand(process.argv.slice(2))
  const { action, id } = parsed
  if (action === 'detect') return console.log(JSON.stringify(await detect()))
  if (action === 'configure') return configure(parsed.rest)
  if (action === 'init') return initConfig()
  cfg = await loadConfig(action)
  if (action === '--dry-run') return dryRun()
  await fs.mkdir('qa_shots', {recursive: true})
  const lock = 'qa_shots/.runner-lock'
  await fs.mkdir(lock)
  try {
    if (action === 'project') await project()
    else if (action === 'review') await reviewOnly(id)
    else if (action === 'doctor') await doctor(executeCritic)
    else if (action === 'polish') await run(id, {humanFeedback: validateFeedback(await json(parsed.feedbackFile))})
    else await run(id, {fromGates: parsed.fromGates})
  }
  finally { await fs.rmdir(lock) }
}

try { await main() } catch (e) { console.error(e.message); process.exitCode = 1 }
