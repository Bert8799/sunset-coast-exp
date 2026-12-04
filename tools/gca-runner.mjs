import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { stripVTControlCharacters } from 'node:util'
import { sha256, treeDigest, writeJson as save } from '../scripts/artifacts.mjs'
import { milestones, validateProjection } from '../scripts/playtest.mjs'
import { budgets, configure, detect, initConfig, polishSettings, setupHint, timeouts } from './init-config.mjs'
import { doctor } from './critic-doctor.mjs'
import { axes, validateFeedback, verdict, verdictSchema } from './verdict.mjs'
import { isolated, listReferenceImages, withEvidence } from './critic-sandbox.mjs'
import { acquireRunnerLock, evidenceSnapshot, optionalJson, readJson as json, runnerLockStatus, sourceSnapshot, stopOwnedProcesses } from './run-state.mjs'

const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)))
process.chdir(root)
const read = name => fs.readFile(name, 'utf8')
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
const PROVIDER_STATUS = /(?:\b(?:HTTP(?:\/\d(?:\.\d)?)?(?:[ _-]+(?:status|error))?|MaaS(?:[ _-]+error)?|status(?:[ _-]+code)?|API error|provider error)\b|["'](?:status|statusCode|status_code)["'])\s*[:=]?\s*["']?([45]\d{2})\b/i
const CLI_ERROR_STATUS = /^\s*(?:error|request failed)\s*:\s*([45]\d{2})\b|\bMaaS\b[^\d]{1,40}([45]\d{2})\b/i
const usage = 'Usage: detect | configure | init | project | run M1..M4 [--from-gates] | polish M1..M4 <feedback.json> [--from-gates|--rejudge] | status | report M1..M4 | resume M1..M4 | retry M1..M4 --from builder|gates|critic | build|gates|critic|regression|review M1..M4 | doctor critic | --dry-run'

let cfg
let runnerOwner, cancelExecution, interruptSignal
async function loadConfig(action, localOnly = false) {
  let config
  try { config = await json('gca.config.json') } catch (e) {
    if (e.code !== 'ENOENT') throw e
    if (action === '--dry-run' || localOnly) {
      console.log('Using gca.config.example.json for ' + action + '.')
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
  if (interruptSignal) return Promise.reject(Object.assign(Error('Runner interrupted by ' + interruptSignal), {failureClass: 'interrupted'}))
  return new Promise((resolve, reject) => {
    const startedAt = Date.now()
    const detached = process.platform !== 'win32'
    const childEnv = runnerOwner ? {...env, GCA_RUNNER_OWNER: runnerOwner} : env
    const child = spawn(cmd, args, {cwd, env: childEnv, detached, stdio: 'pipe'})
    let stdout = '', log = '', stderrTail = ''
    let idleTimer, wallClockTimer, termination, launchError, descendants, cleanupError
    let networkFailures = 0
    let providerStatus, terminalRejection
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
    cancelExecution = stop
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
      const fallback = CLI_ERROR_STATUS.exec(line)
      const status = PROVIDER_STATUS.exec(line)?.[1] ?? fallback?.[1] ?? fallback?.[2]
      if (status) {
        providerStatus = status
        terminalRejection = /\b(?:error|failed|MaaS)\b/i.test(line) ? status : undefined
      } else if (!RETRY_CHATTER.test(line.trimStart())) terminalRejection = undefined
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
    child.on('error', err => { launchError = err })
    child.stdin.on('error', e => { if (e.code !== 'EPIPE' && !termination) stop('stdin_error', e.message) })
    child.once('exit', () => {
      if (detached) killProcessGroup(child)
      descendants = stopOwnedProcesses(runnerOwner).catch(e => { cleanupError = e })
    })
    child.stdin.end(input)
    child.on('close', async (code, signal) => {
      cleanup()
      if (cancelExecution === stop) cancelExecution = undefined
      stdoutLines?.flush()
      stderrLines?.flush()
      await descendants
      const launchFailed = code !== 0 && cmd === '/usr/bin/bwrap' && /^bwrap:/m.test(stderrTail)
      if (child.pid && !launchFailed) onStarted?.()
      if (termination) return reject(Object.assign(Error(termination.diagnostic + (log ? '\n' + log : '')), {termination}))
      if (launchError || cleanupError) return reject(launchError ?? cleanupError)
      if (code === 0 && !terminalRejection) return resolve(stdout)
      const status = code === 0 ? terminalRejection : providerStatus
      const message = status ? `${label} provider returned HTTP ${status}` : cmd + ' exited ' + (code ?? signal)
      reject(Object.assign(Error(message + (log ? '\n' + log : '')), status ? {failureClass: 'provider'} : {}))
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
        const context = options?.runId ? {action: options.mode === 'polish' ? 'polish' : 'run', milestone: options.milestone, runId: options.runId, round: options.round} : {}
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
const contractFiles = () => Promise.all(contracts.map(async file => [file, await read(file)]))

async function checkContracts(files) {
  return validateProjection(files[0][1], JSON.parse(files[1][1]), await json('public/models/manifest.json'))
}

async function publishContracts(draft, current) {
  const previous = new Map(current ?? await Promise.all(contracts.map(async file => [
    file, await read(file).catch(e => { if (e.code !== 'ENOENT') throw e; return null })
  ])))
  const changed = draft.filter(([file, contents]) => contents !== previous.get(file))
  try {
    for (const [file, contents] of changed) {
      await fs.writeFile(file + '.new', contents)
      await fs.rename(file + '.new', file)
    }
  } catch (error) {
    for (const [file] of changed) {
      await fs.rm(file + '.new', {force: true})
      const original = previous.get(file)
      if (original === null) await fs.rm(file, {force: true})
      else await fs.writeFile(file, original)
    }
    throw error
  }
}

async function projectionSource(inputs) {
  const current = await contractFiles()
  assert(current.every(([, text], i) => text === inputs.frozen[i][1] || text === inputs.projected?.[i][1]),
    'Contracts changed since this polish started. Restore them or start a new polish run.')
  return current
}

async function project(run, inputs, handoff) {
  if (inputs?.projected) {
    await publishContracts(inputs.projected, await projectionSource(inputs))
    return inputs.projected
  }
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
    if (inputs) {
      for (const [file, contents] of inputs.frozen) await fs.writeFile(path.join(staging, file), contents)
      await fs.copyFile(handoff, path.join(staging, 'handoff.json'))
    }
    const instructions = ['Mode: ' + (run?.mode ?? 'project'), await prompt('projector')].join('\n')
    const options = run && {mode: run.mode, milestone: run.milestone, runId: run.runId, round: run.round}
    let draft
    let feedback = ''
    for (let round = 0; ; round++) {
      await executeRole('projector', instructions + feedback, staging, references, options)
      try {
        draft = await Promise.all(contracts.map(async file => {
          const output = path.join(staging, file)
          assert.equal(await fs.realpath(output), output, 'Expected a regular projection output')
          assert((await fs.stat(output)).isFile(), 'Expected a regular projection output')
          return [file, await read(output)]
        }))
        await checkContracts(draft)
        break
      } catch (e) {
        if (round >= cfg.maxProjectRepairs) throw e
        feedback = '\nPatch the existing drafts in place to resolve this validation error:\n' + e.message
        console.error('Projection repair ' + (round + 1) + '/' + cfg.maxProjectRepairs + ': ' + e.message)
      }
    }
    let previous
    if (inputs) {
      previous = await projectionSource(inputs)
      // Record the validated pair before replacing either file so resume can finish publication.
      await save(path.join(runFiles(run), 'inputs.json'), {...inputs, projected: draft})
      inputs.projected = draft
    }
    await publishContracts(draft, previous)
    return draft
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

async function review(id, requirements, round, {source, polish, reuseArchive = false, handoff, checkpoint, runId} = {}) {
  const relative = path.join('qa_shots', id)
  const archive = path.join(relative, 'round_' + round)
  // Older gate archives predate document snapshots.
  const docsRoot = source && await fs.stat(path.join(source, 'docs')).catch(e => {
    if (e.code !== 'ENOENT') throw e
  }) ? path.resolve(source) : root
  return withEvidence(root, id, async (dir, images, indexFile) => {
    const {report, digest} = await evidenceSnapshot(path.join(dir, relative), id)
    assert.deepEqual(report.requirements, requirements, 'Verification requirements differ from the gate archive or frozen contract')
    if (checkpoint) assert(digest === checkpoint.evidenceDigest, 'Evidence differs from the gate checkpoint')
    if (!reuseArchive) {
      const staging = await fs.mkdtemp(path.join(relative, '.archive-'))
      try {
        await fs.cp(path.join(dir, relative), staging, {recursive: true})
        await fs.cp(path.join(dir, 'docs'), path.join(staging, 'docs'), {recursive: true})
        await fs.rename(staging, archive)
      } finally { await fs.rm(staging, {recursive: true, force: true}) }
    }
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
    if (handoff) instructions.push('Read handoff.json for the task and the last failure before reviewing the evidence.')
    try {
      const options = {mode, runId, milestone: id, round}
      const raw = await executeCritic(instructions.join('\n'), dir, images, verdictSchema(requirements, criteria), undefined, options)
      const result = verdict(raw, requirements, criteria)
      await save(path.join(relative, 'critic_round_' + round + '.json'), result)
      return result
    } catch (e) { throw Error(e.message + '\nReview archive: ' + archive, {cause: e}) }
  }, docsRoot, polish, {source, handoff})
}

const milestoneDir = id => path.join('qa_shots', id)
const manifestPath = id => path.join(milestoneDir(id), 'run.json')
const roundDir = (id, round) => path.join(milestoneDir(id), 'round_' + round)
const verdictPath = (id, round) => path.join(milestoneDir(id), 'critic_round_' + round + '.json')
const runFiles = run => path.join(milestoneDir(run.milestone), 'runs', run.runId)

async function latestRound(dir) {
  const entries = await fs.readdir(dir).catch(e => { if (e.code === 'ENOENT') return []; throw e })
  const rounds = entries.filter(name => /^round_\d+$/.test(name)).map(name => Number(name.slice(6)))
  return rounds.length ? Math.max(...rounds) : undefined
}

async function readRun(id) {
  const run = await optionalJson(manifestPath(id))
  if (run) {
    assert(run.milestone === id && /^[\w-]+$/.test(run.runId) && run.version === 1, 'Invalid run manifest for ' + id)
    assert(run.evidenceDir === milestoneDir(id) && Number.isSafeInteger(run.round) && run.round >= 0,
      'Invalid evidence directory or round in ' + manifestPath(id))
    assert(['projector', 'builder', 'gates', 'critic', 'repair'].includes(run.stage), 'Unknown stage in ' + manifestPath(id))
  }
  return run
}

async function checkpoint(run, fields) {
  const next = {...run, ...fields, updatedAt: new Date().toISOString()}
  await save(manifestPath(run.milestone), next)
  Object.assign(run, next)
}

async function startRun(id, {stage = 'builder', afterProjection, feedback, archive = false, verified = null,
  requirements, baselineRound, autoRepair = true} = {}) {
  const frozen = verified?.historical ? null : await contractFiles()
  if (frozen) await checkContracts(frozen)
  const initial = await sourceSnapshot(root)
  const dir = milestoneDir(id)
  const started = Date.now()
  if (archive) {
    await fs.rename(dir, dir + '-before-' + started).catch(e => { if (e.code !== 'ENOENT') throw e })
  } else {
    const previous = await readRun(id)
    if (previous) await save(path.join(runFiles(previous), 'run.json'), previous)
  }
  await fs.mkdir(dir, {recursive: true})
  const last = await latestRound(dir)
  const round = (last ?? -1) + 1
  const mode = feedback ? 'polish' : 'milestone'
  const run = {
    version: 1, runId: [id, mode, started, randomUUID().slice(0, 8)].join('-'),
    milestone: id, mode, stage, round, firstRound: round, status: 'ready', outcome: null,
    failureClass: null, lastError: null, budgetsUsed: {gate: 0, critic: 0, polish: 0}, stageRetries: 0, attempt: 0,
    limits: {gate: cfg.maxGateRepairs, critic: cfg.maxCriticRepairs, polish: feedback ? cfg.polish.maxRepairs : null},
    sourceDigest: verified ? verified.sourceDigest : initial.digest, buildDigest: verified?.buildDigest ?? null,
    verified, evidenceDir: dir, lastReview: null, autoRepair, startedAt: new Date(started).toISOString()
  }
  const inputs = {frozen, afterProjection, requirements, before: initial.files, feedback: feedback ?? null,
    baselineRound: feedback ? baselineRound ?? last : undefined}
  await fs.mkdir(runFiles(run), {recursive: true})
  await save(path.join(runFiles(run), 'inputs.json'), inputs)
  await checkpoint(run, {})
  return {run, inputs}
}

async function readInputs(run) {
  const inputs = await json(path.join(runFiles(run), 'inputs.json'))
  if (inputs.feedback) validateFeedback(inputs.feedback)
  if (run.stage === 'projector') {
    assert(inputs.frozen && ['builder', 'gates'].includes(inputs.afterProjection) &&
      inputs.feedback?.items.some(item => item.updateContract), 'Invalid saved polish projection')
    await projectionSource(inputs)
  } else if (inputs.frozen) {
    assert.deepEqual(await contractFiles(), inputs.projected ?? inputs.frozen,
      'Frozen contracts changed since this run. Restore them or start a new run.')
  }
  assert(inputs.baselineRound === undefined || (Number.isSafeInteger(inputs.baselineRound) && inputs.baselineRound >= 0 && inputs.baselineRound < run.round),
    'Invalid polish baseline round')
  return inputs
}

function errorClass(error) {
  for (let cause = error; cause; cause = cause.cause) {
    if (cause.failureClass) return cause.failureClass
    if (['idle_timeout', 'wall_clock_timeout'].includes(cause.termination?.reason)) return 'timeout'
    if (cause.termination?.reason === 'network_fast_fail') return 'provider'
    if (cause.termination?.reason === 'interrupted') return 'interrupted'
  }
  return 'execution'
}

const buildChecks = [['typecheck'], ['build'], ['check:arch']]

async function runCheck(args) {
  const label = 'npm run ' + args.join(' ')
  console.log(label)
  try { await execute({cmd: 'npm', args: ['run', ...args], stream: true, label, captureStdout: false}) }
  catch (e) { throw Object.assign(Error(e.message, {cause: e}), {failureClass: interruptSignal ? 'interrupted' : 'gate'}) }
}

async function runGates(id, {outDir, build = true} = {}) {
  const verify = ['verify', '--', id]
  if (outDir) verify.push('--out-dir', outDir)
  for (const args of build ? [...buildChecks, verify] : [verify]) await runCheck(args)
}

async function captureGateCheckpoint(run, requirements) {
  const before = await sourceSnapshot(root)
  await checkpoint(run, {sourceDigest: before.digest})
  await runGates(run.milestone)
  const after = await sourceSnapshot(root)
  assert.equal(after.digest, before.digest, 'Source changed during gates. Run gates again for a consistent build.')
  const {report, digest} = await evidenceSnapshot(run.evidenceDir, run.milestone)
  assert.deepEqual(report.requirements, requirements, 'Verification requirements differ from the frozen contract')
  return {
    source: run.evidenceDir, sourceDigest: after.digest, buildDigest: report.buildDigest,
    buildDirectory: report.buildDirectory ?? 'dist', evidenceDigest: digest
  }
}

async function verifiedSource(run, {checkBuild = true} = {}) {
  const verified = run.verified
  assert(verified, 'No gate checkpoint. Run gates ' + run.milestone + ' first.')
  if (checkBuild && !verified.historical) {
    assert.equal((await sourceSnapshot(root)).digest, verified.sourceDigest, 'Source changed after gates. Run gates ' + run.milestone + ' again.')
    const buildDir = path.resolve(root, verified.buildDirectory)
    assert(buildDir.startsWith(root + path.sep), 'Build directory must be inside the repository')
    const current = await treeDigest(buildDir).catch(e => { if (e.code !== 'ENOENT') throw e })
    assert.equal(current, verified.buildDigest, 'Build changed after gates. Run gates ' + run.milestone + ' again.')
  }
  // A failed Critic may already have frozen this round. Keep using that archive.
  const archive = roundDir(run.milestone, run.round)
  const exists = await optionalJson(path.join(archive, 'report.json'))
  const source = exists ? archive : verified.source
  assert(source === run.evidenceDir || /^round_\d+$/.test(path.relative(run.evidenceDir, source)), 'Invalid gate evidence path')
  const {digest, report} = await evidenceSnapshot(source, run.milestone)
  assert.equal(digest, verified.evidenceDigest, 'Evidence changed after gates. Run gates ' + run.milestone + ' again.')
  return {source, report, archived: Boolean(exists)}
}

async function storedPolish(dir) {
  const feedback = await optionalJson(path.join(dir, 'feedback.json'))
  if (!feedback) return {}
  const {polish} = await json(path.join(dir, 'review_index.json'))
  assert(polish.baselineRound === undefined || (Number.isSafeInteger(polish.baselineRound) && polish.baselineRound >= 0),
    'Invalid archived polish baseline round')
  return {feedback: validateFeedback(feedback), baselineRound: polish.baselineRound}
}

async function historicalEvidence(id, previous, matchLatest = false) {
  const dir = milestoneDir(id)
  const round = await latestRound(dir)
  const recent = !matchLatest && previous?.verified ? (await verifiedSource(previous, {checkBuild: false})).source :
    round === undefined ? null : roundDir(id, round)
  assert(recent, 'No archived or checkpointed evidence for ' + id + '. Run gates first.')
  const {report, digest} = await evidenceSnapshot(recent, id)
  if (matchLatest) {
    const latest = await evidenceSnapshot(dir, id)
    assert.equal(latest.digest, digest, 'Latest report or screenshots differ from the archived evidence for ' + id)
  }
  // A rejudge represents the captured build even if the working source has since changed.
  const matching = previous?.verified?.evidenceDigest === digest ? previous.verified : null
  return {requirements: report.requirements, verified: {source: recent, sourceDigest: matching?.sourceDigest ?? null,
    buildDigest: report.buildDigest, buildDirectory: report.buildDirectory ?? 'dist', evidenceDigest: digest, historical: true}}
}

function canRepair(run, kind) {
  return run.budgetsUsed[kind] < run.limits[kind] &&
    (run.limits.polish === null || run.budgetsUsed.polish < run.limits.polish)
}

async function beginRepair(run) {
  const kind = run.failureClass === 'gate' ? 'gate' : 'critic'
  assert(canRepair(run, kind), (run.limits.polish === null ? kind + ' repair' : 'Polish repair') + ' budget exhausted')
  const budgetsUsed = {...run.budgetsUsed}
  budgetsUsed[kind]++
  if (run.mode === 'polish') budgetsUsed.polish++
  await checkpoint(run, {stage: 'builder', status: 'ready', round: Math.max(run.round, await latestRound(run.evidenceDir) ?? -1) + 1,
    stageRetries: 0, attempt: 0, budgetsUsed, verified: null, buildDigest: null})
}

async function handoffFor(run, inputs, requirements) {
  const handoff = path.join(runFiles(run), 'handoff.json')
  const previous = run.lastReview === null ? undefined : roundDir(run.milestone, run.lastReview)
  const evidence = run.stage === 'critic' ? {directory: run.evidenceDir,
    report: path.join(run.evidenceDir, 'report.json'), reviewIndex: path.join(run.evidenceDir, 'review_index.json')} :
    {directory: run.evidenceDir, verified: run.verified?.source, previousReview: previous}
  const lastError = ['provider', 'timeout', 'interrupted'].includes(run.failureClass) ? run.lastError?.split('\n')[0] : run.lastError
  const feedback = run.stage === 'projector' ?
    {items: inputs.feedback.items.filter(item => item.updateContract)} : inputs.feedback
  await save(handoff, {
    task: {milestone: run.milestone, mode: run.mode, requirements, feedback, baselineRound: inputs.baselineRound},
    runId: run.runId, stage: run.stage, round: run.round, attempt: run.attempt,
    lastError, failureClass: run.failureClass,
    evidence
  })
  return handoff
}

async function evaluate(run, inputs, requirements, handoff, printVerdict) {
  const id = run.milestone
  const {source, archived} = await verifiedSource(run)
  // After a crash following the atomic verdict write, adopt the completed judgment.
  const saved = await optionalJson(verdictPath(id, run.round))
  const polish = inputs.feedback && {feedback: inputs.feedback, baselineRound: inputs.baselineRound, runId: run.runId}
  const result = saved ?? await review(id, requirements, run.round, {
    source, polish, reuseArchive: archived, handoff, checkpoint: run.verified, runId: run.runId
  })
  if (printVerdict) console.log(JSON.stringify(result, null, 2))
  const unresolved = result.feedback?.filter(item => item.status === 'unresolved') ?? []
  const failure = result.ship ? unresolved.length ? 'unresolved_feedback' : null : 'critic'
  const verified = {...run.verified, source: roundDir(id, run.round)}
  await checkpoint(run, {lastReview: run.round, verified, buildDigest: verified.buildDigest})
  if (failure) {
    const findings = {blockers: Object.groupBy(result.blockers, item => item.owner_dir), feedback: unresolved}
    throw Object.assign(Error(JSON.stringify(findings)), {failureClass: failure})
  }
  const outcome = result.feedback?.some(item => item.status === 'needs_playtest') ? 'needs_playtest' : 'ready_for_approval'
  await checkpoint(run, {status: 'complete', stageRetries: 0, outcome, failureClass: null, lastError: null})
  return result
}

async function advanceRun(run, inputs, {stopAfter, repairs = run.autoRepair} = {}) {
  const id = run.milestone
  let frozen = inputs.projected ?? inputs.frozen
  let requirements = run.verified?.historical ? inputs.requirements : (await checkContracts(frozen)).milestones[id].requirements
  const started = Date.now()
  let gateFailures = 0
  let error
  const reviews = []
  try {
    while (true) {
      if (interruptSignal) throw Object.assign(Error('Runner interrupted by ' + interruptSignal), {failureClass: 'interrupted'})
      if (run.stage === 'repair') {
        await beginRepair(run)
        continue
      }
      const stage = run.stage
      await checkpoint(run, {status: 'running', outcome: null, attempt: run.attempt + 1, runnerOwner})
      console.log(id, stage, 'round', run.round, 'attempt', run.attempt)
      try {
        const handoff = await handoffFor(run, inputs, requirements)
        if (stage === 'projector') {
          frozen = await project(run, inputs, handoff)
          requirements = (await checkContracts(frozen)).milestones[id].requirements
          await checkpoint(run, {stage: inputs.afterProjection, status: 'ready', stageRetries: 0, attempt: 0,
            failureClass: null, lastError: null})
        } else if (stage === 'builder') {
          const instructions = ['Mode: ' + run.mode, await prompt('builder'), id,
            'Read the current task and any repair findings in ' + handoff].join('\n')
          await buildMilestone(instructions, frozen, {mode: run.mode, runId: run.runId, milestone: id, round: run.round})
          const {digest} = await sourceSnapshot(root)
          await checkpoint(run, {stage: 'gates', status: 'ready', sourceDigest: digest,
            verified: null, buildDigest: null, stageRetries: 0, attempt: 0, failureClass: null, lastError: null})
        } else if (stage === 'gates') {
          const verified = await captureGateCheckpoint(run, requirements)
          assert.deepEqual(await contractFiles(), frozen, 'Frozen contracts changed during gates')
          await checkpoint(run, {stage: 'critic', status: 'ready', sourceDigest: verified.sourceDigest,
            verified, buildDigest: verified.buildDigest, stageRetries: 0, attempt: 0, failureClass: null, lastError: null})
        } else {
          const result = await evaluate(run, inputs, requirements, handoff, stopAfter === 'critic')
          reviews.push({round: run.round, buildDigest: run.buildDigest, ...result})
          console.log(id, run.mode, run.outcome)
          return
        }
        if (stage === stopAfter) return
      } catch (e) {
        const failureClass = errorClass(e)
        if (failureClass === 'gate') gateFailures++
        const current = stage === 'builder' ? await sourceSnapshot(root) : null
        await checkpoint(run, {status: 'failed', failureClass, lastError: e.message, outcome: 'blocked',
          ...(current && {sourceDigest: current.digest})})
        if (['provider', 'timeout'].includes(failureClass) && stage !== 'gates' && run.stageRetries < cfg.maxRoleRetries && !interruptSignal) {
          console.error(id, 'retrying', stage, 'in a fresh process after', failureClass)
          await checkpoint(run, {status: 'ready', stageRetries: run.stageRetries + 1})
          continue
        }
        const kind = failureClass === 'gate' ? 'gate' : ['critic', 'unresolved_feedback'].includes(failureClass) ? 'critic' : null
        if (kind === 'critic') reviews.push({round: run.round, buildDigest: run.buildDigest, ...await json(verdictPath(id, run.round))})
        if (repairs && kind && canRepair(run, kind)) {
          console.error(id, 'routing', failureClass, 'to builder repair')
          await checkpoint(run, {stage: 'repair', status: 'ready'})
          continue
        }
        if (repairs && kind) throw Error((run.mode === 'polish' ? 'Polish' : kind) + ' repair budget exhausted\n' + e.message, {cause: e})
        throw e
      }
    }
  } catch (e) {
    error = e.message
    if (run.status !== 'failed') await checkpoint(run, {status: 'failed', outcome: 'blocked', failureClass: errorClass(e), lastError: error})
    throw e
  } finally {
    const {gate, critic} = run.budgetsUsed
    try {
      await appendTelemetry({action: run.mode === 'polish' ? 'polish' : 'run', milestone: id, runId: run.runId,
        startedAt: run.startedAt, stage: run.stage, round: run.round, firstRound: run.firstRound,
        maxGateRepairs: run.limits.gate, maxCriticRepairs: run.limits.critic, maxPolishRepairs: run.limits.polish,
        maxTotalRounds: 1 + Math.min(run.limits.gate + run.limits.critic, run.limits.polish ?? Infinity),
        isolation: cfg.critic.isolation, repairRounds: gate + critic, gateRepairs: gate, criticRepairs: critic,
        gateFailures, verdicts: reviews, ship: run.status === 'complete', outcome: run.outcome,
        baselineRound: inputs.baselineRound, feedbackHash: inputs.feedback && sha256(JSON.stringify(inputs.feedback, null, 2) + '\n'),
        ...(run.mode === 'polish' && {idleTimeoutMs: cfg.polish.idleTimeoutMs, maxWallClockMs: cfg.polish.maxWallClockMs}),
        failureClass: run.failureClass, elapsedMs: Date.now() - started, error})
    } catch (e) { console.error('Could not write qa_shots/telemetry.json: ' + e.message) }
  }
}

async function rejudge(id, suppliedFeedback, matchLatest = false) {
  const previous = await readRun(id)
  const {verified, requirements} = await historicalEvidence(id, previous, matchLatest)
  const archived = await storedPolish(verified.source)
  const previousInputs = previous?.verified?.evidenceDigest === verified.evidenceDigest ?
    await json(path.join(runFiles(previous), 'inputs.json')) : null
  const feedback = suppliedFeedback ?? archived.feedback ?? previousInputs?.feedback
  const baselineRound = archived.baselineRound ?? previousInputs?.baselineRound
  const {run, inputs} = await startRun(id, {stage: 'critic', feedback, baselineRound, verified, requirements, autoRepair: false})
  await advanceRun(run, inputs, {stopAfter: 'critic'})
}

async function runStage(id, stage, requireRun = false) {
  let run = await readRun(id)
  assert(run || !requireRun, 'No saved run for ' + id)
  if (!run && stage === 'critic') return rejudge(id)
  let inputs
  if (!run) ({run, inputs} = await startRun(id, {stage}))
  else {
    assert(run.stage !== 'projector', 'Use resume ' + id + ' to finish the pending Projector step.')
    inputs = await readInputs(run)
    const next = (await latestRound(run.evidenceDir) ?? -1) + 1
    let round = run.round
    let verified = run.verified
    if (stage === 'critic') {
      const {source} = await verifiedSource(run)
      verified = {...verified, source}
      if (await optionalJson(verdictPath(id, round))) round = Math.max(next, round + 1)
    } else {
      if (!inputs.frozen) {
        inputs.frozen = await contractFiles()
        await save(path.join(runFiles(run), 'inputs.json'), inputs)
      }
      round = Math.max(round, next)
      verified = null
    }
    await checkpoint(run, {stage, round, verified, buildDigest: verified?.buildDigest ?? null, status: 'ready',
      outcome: null, stageRetries: 0, attempt: stage === run.stage && round === run.round ? run.attempt : 0})
  }
  await advanceRun(run, inputs, {stopAfter: stage, repairs: false})
}

async function resumeRun(id) {
  const run = await readRun(id)
  assert(run, 'No saved run for ' + id)
  if (run.status === 'complete') {
    console.log(JSON.stringify(runSummary(run), null, 2))
    return
  }
  const inputs = await readInputs(run)
  if (run.stage === 'critic' && run.status === 'failed' && ['critic', 'unresolved_feedback'].includes(run.failureClass)) {
    if (run.autoRepair && canRepair(run, 'critic')) await checkpoint(run, {stage: 'repair', status: 'ready'})
    else throw Error('Critic verdict is blocked. Use retry ' + id + ' --from critic to rejudge or build ' + id + ' for a manual repair.')
  }
  await advanceRun(run, inputs)
}

async function regression(id) {
  const frozen = await contractFiles()
  await checkContracts(frozen)
  const directory = path.join(milestoneDir(id), 'regression', Date.now() + '-' + randomUUID().slice(0, 8))
  await fs.mkdir(directory, {recursive: true})
  const before = await sourceSnapshot(root)
  const result = {milestone: id, sourceDigest: before.digest, passed: false, replays: []}
  try {
    for (const args of buildChecks) await runCheck(args)
    for (const stage of milestones.slice(0, milestones.indexOf(id) + 1)) {
      const outDir = path.join(directory, stage)
      result.replays.push({milestone: stage, report: path.join(outDir, 'report.json'), passed: false})
      await runGates(stage, {outDir, build: false})
      const {report} = await evidenceSnapshot(outDir, stage)
      Object.assign(result.replays.at(-1), {passed: true, buildDigest: report.buildDigest})
    }
    assert.equal((await sourceSnapshot(root)).digest, before.digest, 'Source changed during regression')
    assert.deepEqual(await contractFiles(), frozen, 'Frozen contracts changed during regression')
    assert(result.replays.every(replay => replay.buildDigest === result.replays[0].buildDigest), 'Build changed during regression')
    result.passed = true
  } catch (e) { result.error = e.message; throw e }
  finally {
    const file = path.join(directory, 'report.json')
    await save(file, result)
    console.log('Regression report ' + file)
  }
}

function runSummary(run, lock) {
  const {runId, milestone, mode, stage, round, attempt, status, failureClass, outcome, budgetsUsed, sourceDigest,
    buildDigest, evidenceDir, updatedAt, lastError} = run
  const interrupted = status === 'running' && !(lock?.active && lock.owner?.token === run.runnerOwner)
  return {runId, milestone, mode, stage, round, attempt, status: interrupted ? 'interrupted' : status,
    failureClass: interrupted ? 'interrupted' : failureClass, outcome, budgetsUsed, sourceDigest,
    buildDigest, evidenceDir, updatedAt, lastError, historicalEvidence: run.verified?.historical === true}
}

async function runStatus() {
  const [runs, lock] = await Promise.all([Promise.all(milestones.map(readRun)), runnerLockStatus('qa_shots')])
  console.log(JSON.stringify({activeRunner: lock?.active === true ? lock.owner.pid : null,
    runs: runs.filter(Boolean).map(run => runSummary(run, lock))}, null, 2))
}

async function reportRun(id) {
  const run = await readRun(id)
  const round = run ? run.lastReview : await latestRound(milestoneDir(id)) ?? null
  const dir = run ? run.verified?.source ?? milestoneDir(id) : round === null ? milestoneDir(id) : roundDir(id, round)
  const report = await optionalJson(path.join(dir, 'report.json'))
  const judgement = round === null ? null : await optionalJson(verdictPath(id, round))
  const reviewedReport = judgement && await optionalJson(path.join(roundDir(id, round), 'report.json'))
  const inputs = run && await json(path.join(runFiles(run), 'inputs.json'))
  const current = run && await sourceSnapshot(root)
  const changes = run ? [...new Set([...Object.keys(inputs.before), ...Object.keys(current.files)])].sort()
    .filter(file => inputs.before[file] !== current.files[file])
    .map(file => ({file, kind: !inputs.before[file] ? 'added' : !current.files[file] ? 'removed' : 'modified'})) : []
  if (inputs?.projected && run.stage !== 'projector') {
    inputs.projected.forEach(([file, contents], i) => {
      if (contents !== inputs.frozen[i][1]) changes.push({file, kind: 'modified'})
    })
  }
  const feedback = judgement?.feedback ?? []
  const pendingFeedback = (inputs?.feedback?.items ?? []).filter(note => !feedback.some(item => item.id === note.id))
  const blockers = judgement?.blockers ?? []
  const checklist = [...blockers.map(item => ({id: item.requirement_id, check: item.fix_goal})),
    ...feedback.filter(item => item.status !== 'resolved').map(item => ({id: item.id, check: item.detail,
      repro: inputs?.feedback?.items.find(note => note.id === item.id)?.repro})),
    ...pendingFeedback.map(note => ({id: note.id, check: note.expected, repro: note.repro}))]
  if (report?.objective) checklist.unshift({check: report.objective, controls: [...new Set((report.inputs ?? []).map(input => input.down).filter(Boolean))]})
  const screenshots = (report?.shots ?? []).filter(name => /^[\w-]+\.png$/.test(name)).map(name => path.join(dir, name))
  const lock = await runnerLockStatus('qa_shots')
  console.log(JSON.stringify({milestone: id, run: run ? runSummary(run, lock) : null, reviewRound: round,
    scores: judgement?.scores ?? null, blockers, feedback, pendingFeedback, screenshots,
    evidenceBuildDigest: report?.buildDigest, reviewedBuildDigest: reviewedReport?.buildDigest,
    currentSourceDigest: current?.digest, changes, playtestChecklist: checklist}, null, 2))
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
    const handoff = 'qa_shots/M1/handoff-input.json'
    await save(path.join(fixture, handoff), {stage: 'critic', round: 1, lastError: 'Critic provider returned HTTP 400'})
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
      assert.equal((await json(path.join(cwd, index.handoff))).lastError, 'Critic provider returned HTTP 400')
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
        let checks = 'repo=$1; shift; for image do test -r "$image"; done; test -r qa_shots/M1/feedback.json && test -r baseline/report.json && test -r docs/GAME_BRIEF.md && test -r handoff.json && test ! -e src'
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
    }, root, {feedback, baselineRound: 0, runId: 'dry-run'}, {handoff})
  } finally { await fs.rm(fixture, {recursive: true, force: true}) }
  assert.deepEqual(parseCommand(['run', 'M1']), {action: 'run', id: 'M1', fromGates: false})
  assert.deepEqual(parseCommand(['run', 'M2', '--from-gates']), {action: 'run', id: 'M2', fromGates: true})
  assert.deepEqual(parseCommand(['run', '--from-gates', 'M3']), {action: 'run', id: 'M3', fromGates: true})
  assert.throws(() => parseCommand(['run', 'M1', '--unknown']))
  assert.throws(() => parseCommand(['run', '--from-gates']))
  assert.throws(() => parseCommand(['review', 'M1', '--from-gates']))
  assert.deepEqual(parseCommand(['review', 'M1']), {action: 'review', id: 'M1'})
  assert.deepEqual(parseCommand(['polish', 'M4', 'feedback.json']), {action: 'polish', id: 'M4', feedbackFile: 'feedback.json'})
  assert.deepEqual(parseCommand(['polish', 'M4', 'feedback.json', '--rejudge']),
    {action: 'polish', id: 'M4', feedbackFile: 'feedback.json', rejudge: true})
  assert.deepEqual(parseCommand(['retry', 'M4', '--from', 'critic']), {action: 'retry', id: 'M4', stage: 'critic'})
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
  if (action === 'status' && !rest.length) return {action}
  if (action === 'doctor' && rest.length === 1 && rest[0] === 'critic') return {action, id: 'critic'}
  if (['review', 'report', 'resume', 'build', 'gates', 'critic', 'regression'].includes(action) &&
      rest.length === 1 && milestones.includes(rest[0])) return {action, id: rest[0]}
  if (action === 'retry' && rest.length === 3 && milestones.includes(rest[0]) && rest[1] === '--from' &&
      ['builder', 'gates', 'critic'].includes(rest[2])) return {action, id: rest[0], stage: rest[2]}
  if (action === 'polish' && [2, 3].includes(rest.length) && milestones.includes(rest[0]) && rest[1] && !rest[1].startsWith('-')) {
    const flag = rest[2]
    assert(flag === undefined || ['--from-gates', '--rejudge'].includes(flag), usage)
    return {action, id: rest[0], feedbackFile: rest[1],
      ...(flag === '--from-gates' && {fromGates: true}), ...(flag === '--rejudge' && {rejudge: true})}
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
  if (action === 'status') return runStatus()
  if (action === 'report') return reportRun(id)
  const localOnly = ['gates', 'regression'].includes(action) || (action === 'retry' && parsed.stage === 'gates')
  cfg = await loadConfig(action, localOnly)
  if (action === '--dry-run') return dryRun()
  await fs.mkdir('qa_shots', {recursive: true})
  const lock = await acquireRunnerLock('qa_shots')
  runnerOwner = lock.token
  const signals = ['SIGINT', 'SIGTERM'].map(signal => [signal, () => {
    interruptSignal ??= signal
    cancelExecution?.('interrupted', 'Runner interrupted by ' + signal)
  }])
  for (const [signal, handler] of signals) process.on(signal, handler)
  try {
    if (action === 'project') await project()
    else if (action === 'review') await rejudge(id, undefined, true)
    else if (action === 'doctor') await doctor(executeCritic)
    else if (action === 'resume') await resumeRun(id)
    else if (action === 'retry') await runStage(id, parsed.stage, true)
    else if (action === 'regression') await regression(id)
    else if (['build', 'gates', 'critic'].includes(action)) await runStage(id, action === 'build' ? 'builder' : action)
    else {
      const feedback = action === 'polish' ? validateFeedback(await json(parsed.feedbackFile)) : undefined
      if (parsed.rejudge) await rejudge(id, feedback)
      else {
        const stage = parsed.fromGates ? 'gates' : 'builder'
        const afterProjection = feedback?.items.some(item => item.updateContract) ? stage : undefined
        const {run, inputs} = await startRun(id, {stage: afterProjection ? 'projector' : stage, afterProjection,
          feedback, archive: action === 'run', autoRepair: !(feedback && parsed.fromGates)})
        if (parsed.fromGates) console.log(id, 'round', run.round, '(--from-gates: skipping builder, running gates)')
        await advanceRun(run, inputs)
      }
    }
  } finally {
    try { await lock.release() } finally {
      runnerOwner = undefined
      for (const [signal, handler] of signals) process.off(signal, handler)
    }
  }
}

try { await main() } catch (e) { console.error(e.message); process.exitCode = 1 }
if (interruptSignal) process.exitCode = interruptSignal === 'SIGINT' ? 130 : 143
