import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { milestones, validateProjection } from '../scripts/playtest.mjs'
import { budgets, configure, detect, initConfig, setupHint } from './init-config.mjs'
import { axes, verdict } from './verdict.mjs'
import { isolated, withEvidence } from './critic-sandbox.mjs'

const root = await fs.realpath(fileURLToPath(new URL('..', import.meta.url)))
process.chdir(root)
const read = name => fs.readFile(name, 'utf8')
const json = async name => JSON.parse(await read(name))
const save = async (name, value) => {
  const tmp = name + '.tmp'
  await fs.writeFile(tmp, JSON.stringify(value, null, 2) + '\n')
  await fs.rename(tmp, name)
}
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
  for (const [name, , initial, limit] of budgets) {
    if (config[name] === undefined) config[name] = initial
    const value = config[name]
    assert(Number.isInteger(value) && value >= 0 && value <= limit, name + ' must be 0..' + limit)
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
function execute({cmd, args, cwd = root, env = process.env, input}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {cwd, env, stdio: 'pipe'})
    let stdout = '', log = ''
    child.stdout.setEncoding('utf8').on('data', s => { stdout += s; log += s })
    child.stderr.setEncoding('utf8').on('data', s => { log += s })
    child.on('error', reject)
    child.stdin.on('error', e => { if (e.code !== 'EPIPE') reject(e) })
    child.stdin.end(input)
    child.on('close', (code, signal) => code === 0 ? resolve(stdout) : reject(Error(cmd + ' exited ' + (code ?? signal) + '\n' + log)))
  })
}
async function executeRole(role, text, cwd = root, images = []) {
  const cli = invocation(role, text, images)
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
    const launch = role === 'critic' ? await isolated(cli.cmd, cli.args, cwd, cfg.critic.isolation, patch) : {cwd}
    return await execute({...cli, ...launch})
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
    const instructions = await prompt('projector')
    let feedback = ''
    for (let round = 0; ; round++) {
      await executeRole('projector', instructions + feedback, staging)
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
async function buildMilestone(instructions, frozen) {
  try {
    await executeRole('builder', instructions)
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

async function review(id, requirements, round) {
  return withEvidence(root, id, async (dir, images) => {
    const relative = path.join('qa_shots', id)
    const report = await json(path.join(dir, relative, 'report.json'))
    assert.deepEqual(report.requirements, requirements, 'Verification requirements differ from the frozen contract')
    await fs.cp(path.join(dir, relative), path.join(root, relative, 'round_' + round), {recursive: true})
    const p = await prompt('critic') + '\n' + id + '\n' + images.join('\n')
    return verdict(await executeRole('critic', p, dir, images), requirements)
  })
}
async function run(id) {
  const { maxGateRepairs, maxCriticRepairs, critic: {isolation} } = cfg
  const plan = await checkContracts()
  const frozen = new Map(await Promise.all(contracts.map(async name => [name, await read(name)])))
  const dir = 'qa_shots/' + id
  const started = Date.now()
  try {
    await fs.rename(dir, dir + '-before-' + started)
  } catch (e) { if (e.code !== 'ENOENT') throw e }
  await fs.mkdir(dir)
  const stats = { milestone: id, startedAt: new Date(started).toISOString(), maxGateRepairs, maxCriticRepairs, isolation, gateFailures: 0, gateRepairs: 0, criticRepairs: 0, repairRounds: 0, verdicts: [], ship: false }
  let feedback = ''
  try {
    for (let round = 0; ; round++) {
      stats.repairRounds = round
      console.log(id, 'builder round', round)
      await buildMilestone([await prompt('builder'), id, feedback].join('\n'), frozen)
      feedback = ''
      for (const args of [['typecheck'], ['build'], ['check:arch'], ['verify', '--', id]]) {
        console.log('npm run', ...args)
        try { await execute({cmd: 'npm', args: ['run', ...args]}) }
        catch (e) { stats.gateFailures++; feedback = 'npm run ' + args.join(' ') + '\n' + e.message; break }
      }
      if (feedback) {
        if (stats.gateRepairs === maxGateRepairs) throw Error('Gate repair budget exhausted\n' + feedback)
        stats.gateRepairs++
      } else {
        const result = await review(id, plan.milestones[id].requirements, round)
        await save(dir + '/critic_round_' + round + '.json', result)
        stats.verdicts.push({ round, buildDigest: (await json(dir + '/round_' + round + '/report.json')).buildDigest, ...result })
        if (result.ship) { stats.ship = true; return }
        feedback = JSON.stringify(Object.groupBy(result.blockers, b => b.owner_dir))
        if (stats.criticRepairs === maxCriticRepairs) throw Error('Critic repair budget exhausted\n' + feedback)
        stats.criticRepairs++
      }
      console.error(feedback)
    }
  } catch (e) { stats.error = e.message; throw e }
  finally {
    stats.elapsedMs = Date.now() - started
    const name = 'qa_shots/telemetry.json'
    let history = []
    try { history = await json(name) } catch (e) { if (e.code !== 'ENOENT') throw e }
    history.push(stats)
    await save(name, history)
  }
}
async function dryRun() {
  const fixture = await fs.mkdtemp(path.join(os.tmpdir(), 'gca-smoke-'))
  try {
    const dir = path.join(fixture, 'qa_shots/M1')
    await fs.mkdir(dir, { recursive: true })
    await fs.mkdir(path.join(fixture, 'docs'))
    await fs.copyFile('docs/GAME_BRIEF.md', path.join(fixture, 'docs/GAME_BRIEF.md'))
    await fs.writeFile(path.join(dir, 'sample.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4xkAAAAASUVORK5CYII=', 'base64'))
    await save(path.join(dir, 'report.json'), {milestone: 'M1', passed: true, shots: ['sample.png']})
    await withEvidence(fixture, 'M1', async (cwd, images) => {
      for (const role of ['projector', 'builder', 'critic']) {
        assert((await prompt(role)).trim())
        const cli = invocation(role, '<prompt>', images)
        console.log(role, JSON.stringify([cli.cmd, ...cli.args]), cli.input ? '(stdin)' : '')
      }
      const sample = {ship: true, summary: 'Evidence checked', scores: Object.fromEntries(axes.map(axis => [axis, 1])), blockers: []}
      const output = 'Review complete\n```json\n' + JSON.stringify(sample) + '\n```\n'
      for (const mode of ['tmpdir', 'bwrap']) {
        let checks = 'test -r "$1" && test -r docs/GAME_BRIEF.md && test ! -e src'
        if (mode === 'bwrap') checks += ' && test ! -e "$2" && test ! -e /proc/1/root"$2"'
        const probe = await isolated('sh', ['-ec', checks + ' && cat', 'probe', images[0], root + '/src/main.ts'], cwd, mode)
        let raw
        try { raw = await execute({...probe, input: output}) }
        catch (e) {
          const unavailable = e.code === 'ENOENT' || /bwrap: .*?(?:namespace|[Pp]ermission|[Oo]peration not permitted)/.test(e.message)
          if (cfg.critic.isolation !== 'tmpdir' || mode !== 'bwrap' || !unavailable) throw e
          console.log('bwrap probe unavailable on this host: ' + e.message)
          continue
        }
        assert.deepEqual(verdict(raw, {}), sample)
        console.log(mode + ' evidence and fenced verdict OK')
      }
      assert.deepEqual(verdict('Response: ' + JSON.stringify(sample) + ' (end)', {}), sample)
      assert.throws(() => verdict('{"ship": true}', {}))
    })
  } finally { await fs.rm(fixture, {recursive: true, force: true}) }
  console.log('Dry run OK')
}

async function main() {
  const [action, id, ...extra] = process.argv.slice(2)
  if (action === 'detect' && id === undefined) return console.log(JSON.stringify(await detect()))
  if (action === 'configure') return configure(process.argv.slice(3))
  if (action === 'init' && id === undefined) return initConfig()
  const dry = action === '--dry-run' && id === undefined
  assert(!extra.length && (dry || (action === 'project' && id === undefined) || (action === 'run' && milestones.includes(id))),
    'Usage: detect | configure --projector H[:M] --builder H[:M] --critic H[:M] | init | project | run M1..M4 | --dry-run')
  cfg = await loadConfig(action)
  if (dry) return dryRun()
  await fs.mkdir('qa_shots', {recursive: true})
  const lock = 'qa_shots/.runner-lock'
  await fs.mkdir(lock)
  try { if (action === 'project') await project(); else await run(id) }
  finally { await fs.rmdir(lock) }
}

try { await main() } catch (e) { console.error(e.message); process.exitCode = 1 }
