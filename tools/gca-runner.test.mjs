import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const repo = fileURLToPath(new URL('..', import.meta.url))
const requirements = {'REQ-01': 'The marker changes.'}
const milestone = {objective: 'Observe the marker.', requirements, steps: [
  {view: 'front'}, {shot: {name: 'front', requirements: ['REQ-01']}},
  {advance: 1}, {assert: {requirement_id: 'REQ-01', path: 'marker', op: 'changed'}},
  {view: 'side'}, {shot: {name: 'side', requirements: ['REQ-01']}}
]}
const contractFeedback = {id: 'FB-01', note: 'Raise the activation threshold.',
  expected: 'The marker exceeds one after activation.', updateContract: true}
const visualFeedback = {id: 'FB-02', note: 'The label blends into the background.', expected: 'The label is readable.'}

async function fixture(t, config = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gca-resume-test-'))
  t.after(() => fs.rm(dir, {recursive: true, force: true}))
  const file = name => path.join(dir, name)
  const read = name => fs.readFile(file(name), 'utf8')
  const json = async name => JSON.parse(await read(name))
  const jsonLines = async name => (await read(name)).trim().split('\n').map(JSON.parse)
  const write = (name, value) => fs.writeFile(file(name), typeof value === 'string' ? value : JSON.stringify(value))
  for (const name of ['tools', 'scripts']) await fs.cp(path.join(repo, name), file(name), {recursive: true})
  for (const name of ['bin', 'contracts/templates', 'docs', 'public/models', 'src']) await fs.mkdir(file(name), {recursive: true})
  await write('contracts/DESIGN_CONTRACT.md', 'REQ-01\n')
  await write('contracts/playtest.json', {version: 2, assets: [], milestones: Object.fromEntries(
    ['M1', 'M2', 'M3', 'M4'].map(id => [id, milestone]))})
  for (const name of ['DESIGN_CONTRACT.md', 'playtest.json']) {
    await fs.copyFile(file('contracts/' + name), file('contracts/templates/' + name))
  }
  await write('docs/GAME_BRIEF.md', 'Observe the marker.\n')
  await write('public/models/manifest.json', {models: []})
  await write('src/main.ts', 'export const marker = 1\n')
  await write('settings.json', {})
  const role = name => ({command: process.execPath, args: [file('probe.mjs'), name], stdin: true})
  await write('gca.config.json', {projector: role('projector'), builder: role('builder'), critic: {...role('critic'), isolation: 'tmpdir'},
    idleTimeoutMs: 10000, maxWallClockMs: 10000, ...config})
  await write('bin/npm', '#!' + process.execPath + '\nimport(' + JSON.stringify(file('probe.mjs')) + ')\n')
  await fs.chmod(file('bin/npm'), 0o755)
  await write('probe.mjs', 'await (' + probe.toString() + ')()\n')
  const env = {...process.env, GCA_TEST_ROOT: dir, PATH: file('bin') + path.delimiter + process.env.PATH}
  const launch = (...args) => spawn(process.execPath, ['tools/gca-runner.mjs', ...args], {cwd: dir, env, stdio: 'ignore'})
  const run = (args, code = 0) => {
    const result = spawnSync(process.execPath, ['tools/gca-runner.mjs', ...args], {cwd: dir, env, encoding: 'utf8', timeout: 15000})
    assert.ifError(result.error)
    assert.equal(result.status, code, args.join(' ') + '\n' + result.stdout + result.stderr)
    return {stdout: result.stdout, stderr: result.stderr}
  }
  return {file, read, json, write, launch, run, state: () => json('qa_shots/M4/run.json'),
    calls: () => jsonLines('calls.jsonl'), handoffs: () => jsonLines('handoffs.jsonl')}
}

async function probe() {
  const fs = await import('node:fs/promises')
  const {spawn} = await import('node:child_process')
  const {setTimeout: delay} = await import('node:timers/promises')
  const root = process.env.GCA_TEST_ROOT
  const at = file => root + '/' + file
  const settings = JSON.parse(await fs.readFile(at('settings.json'), 'utf8'))
  const [role, ...args] = process.argv.slice(2)
  const action = role === 'run' ? args[0] : role
  await fs.appendFile(at('calls.jsonl'), JSON.stringify({action, args, pid: process.pid}) + '\n')
  const calls = (await fs.readFile(at('calls.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse)
  const count = calls.filter(call => call.action === action).length
  const {treeDigest} = await import('./scripts/artifacts.mjs')
  let task
  if (['projector', 'builder', 'critic'].includes(action)) {
    let prompt = ''
    for await (const chunk of process.stdin.setEncoding('utf8')) prompt += chunk
    const handoff = action === 'builder' ? /in (qa_shots\/[^\n]+\/handoff\.json)/.exec(prompt)?.[1] : 'handoff.json'
    if (handoff) {
      const data = await fs.readFile(handoff, 'utf8').then(JSON.parse, e => { if (e.code !== 'ENOENT') throw e })
      if (data) {
        task = data.task
        await fs.appendFile(at('handoffs.jsonl'), JSON.stringify(data) + '\n')
      }
    }
  }
  if (action === 'projector') {
    if (!task) {
      for (const name of ['DESIGN_CONTRACT.md', 'playtest.json']) {
        await fs.copyFile('contracts/templates/' + name, 'contracts/' + name)
      }
    } else {
      const plan = JSON.parse(await fs.readFile('contracts/playtest.json', 'utf8'))
      const design = await fs.readFile('contracts/DESIGN_CONTRACT.md', 'utf8')
      const expected = task.feedback.items[0].expected
      for (const milestone of Object.values(plan.milestones)) {
        milestone.requirements['REQ-01'] = expected
        Object.assign(milestone.steps.find(step => step.assert).assert, {op: 'gt', value: 1})
      }
      if (settings.invalidProjection) plan.version = 0
      await fs.writeFile('contracts/playtest.json', JSON.stringify(plan))
      await fs.writeFile('contracts/DESIGN_CONTRACT.md', design.replace(/^REQ-01.*$/m, 'REQ-01 ' + expected))
    }
    return
  }
  if (action === 'builder' && settings.sidecar) {
    const code = 'const fs = require("node:fs"); fs.writeFileSync(process.argv[1], "started"); setTimeout(() => fs.writeFileSync(process.argv[2], "bad"), 700)'
    spawn(process.execPath, ['-e', code, at('sidecar'), at('late-write')], {detached: true, stdio: 'inherit'}).unref()
    for (let i = 0; i < 40; i++) {
      if (await fs.stat(at('sidecar')).catch(() => null)) break
      await delay(10)
    }
    return
  }
  if (action === 'builder' && settings.editSource) await fs.appendFile('src/main.ts', '// fixture builder edit\n')
  if (action === 'critic') {
    if (count <= (settings.providerFailures ?? 0)) { console.error('MaaS 400 invalid request context'); return }
    if (settings.hang) {
      const timer = settings.hang === 'wall' ? setInterval(() => console.log('Working'), 20) : null
      await delay(8000)
      clearInterval(timer)
      return
    }
    const file = 'qa_shots/M4/feedback.json'
    const feedback = await fs.readFile(file, 'utf8').then(JSON.parse, e => { if (e.code !== 'ENOENT') throw e })
    const result = {ship: true, summary: 'Actual fixture observations.', scores: Object.fromEntries(
      ['requirement_satisfaction', 'core_mechanics', 'visual_craft', 'spatial_layout', 'ui_clarity'].map(axis => [axis, 1])), blockers: []}
    const unresolved = settings.unresolved || count <= (settings.unresolvedUntil ?? 0)
    if (feedback) result.feedback = feedback.items.map(({id}) => ({id, status: unresolved ? 'unresolved' : 'needs_playtest',
      detail: 'Repeat the input and check the marker.', evidence: unresolved ? ['assertion:4'] : []}))
    console.log(JSON.stringify(result))
  } else if (action === 'typecheck' && settings.gateFailure) {
    console.error('Fixture type error')
    process.exitCode = 1
  } else if (action === 'build') {
    await fs.mkdir('dist', {recursive: true})
    await fs.copyFile('src/main.ts', 'dist/game.js')
  } else if (action === 'verify') {
    const id = args[2]
    const dir = args[3] === '--out-dir' ? args[4] : 'qa_shots/' + id
    const {sharedRequirementIds} = await import('./scripts/playtest.mjs')
    const plan = JSON.parse(await fs.readFile('contracts/playtest.json', 'utf8'))
    const stage = plan.milestones[id]
    await fs.mkdir(dir, {recursive: true})
    await fs.writeFile(dir + '/marker.png', 'fixture frame for ' + id)
    await fs.writeFile(dir + '/report.json', JSON.stringify({milestone: id, passed: true,
      buildDigest: await treeDigest('dist'), buildDirectory: 'dist', shots: ['marker.png'],
      requirements: stage.requirements, sharedRequirements: sharedRequirementIds(plan, id),
      objective: stage.objective, inputs: [{down: 'W'}],
      captures: [{file: 'marker.png', requirements: Object.keys(stage.requirements)}],
      snapshots: [{step: 4, state: {marker: 2}, assertion: stage.steps.find(step => step.assert).assert}]}))
  }
}

test('a provider 400 retries Critic and resumes its archived round without Builder or gates', async t => {
  const f = await fixture(t)
  await f.write('settings.json', {providerFailures: 2})
  f.run(['run', 'M4'], 1)
  const failed = await f.state()
  assert.equal(failed.stage, 'critic')
  assert.equal(failed.failureClass, 'provider')
  const archive = await f.read('qa_shots/M4/round_0/report.json')
  f.run(['resume', 'M4'])
  assert.equal((await f.state()).runId, failed.runId)
  assert.equal((await f.state()).status, 'complete')
  assert.equal(await f.read('qa_shots/M4/round_0/report.json'), archive)
  const calls = await f.calls()
  assert.equal(calls.filter(c => c.action === 'builder').length, 1)
  assert.equal(calls.filter(c => c.action === 'verify').length, 1)
  assert.equal(new Set(calls.filter(c => c.action === 'critic').map(c => c.pid)).size, 3)
  assert.match(await f.read('handoffs.jsonl'), /HTTP 400/)
})

for (const timeout of ['idle', 'wall']) {
  test('a ' + timeout + ' timeout resumes Critic with the Builder edit intact', async t => {
    const f = await fixture(t, {maxRoleRetries: 0, ...(timeout === 'idle' ? {idleTimeoutMs: 350} : {maxWallClockMs: 350})})
    await f.write('settings.json', {editSource: true, hang: timeout})
    f.run(['run', 'M4'], 1)
    const failed = await f.state()
    assert.equal(failed.stage, 'critic')
    assert.equal(failed.failureClass, 'timeout')
    await f.write('settings.json', {})
    f.run(['resume', 'M4'])
    const calls = await f.calls()
    assert.equal(calls.filter(c => c.action === 'builder').length, 1)
    assert.equal(calls.filter(c => c.action === 'verify').length, 1)
    assert.match(await f.read('src/main.ts'), /fixture builder edit/)
    const telemetry = await f.json('qa_shots/telemetry.json')
    assert(telemetry.some(row => row.runId === failed.runId && row.reason ===
      (timeout === 'idle' ? 'idle_timeout' : 'wall_clock_timeout')))
  })
}

test('an exhausted gate budget preserves the gate stage for resume', async t => {
  const f = await fixture(t, {maxGateRepairs: 0})
  await f.write('settings.json', {gateFailure: true})
  f.run(['run', 'M4'], 1)
  assert.equal((await f.state()).failureClass, 'gate')
  assert.equal((await f.state()).stage, 'gates')
  const earlierSource = (await f.state()).sourceDigest
  await f.write('src/main.ts', 'export const marker = 3\n')
  f.run(['resume', 'M4'], 1)
  assert.notEqual((await f.state()).sourceDigest, earlierSource)
  await f.write('settings.json', {})
  f.run(['resume', 'M4'])
  assert.equal((await f.calls()).filter(c => c.action === 'builder').length, 1)
  assert.equal((await f.state()).status, 'complete')
})

test('stages are independently callable and reject stale builds', async t => {
  const f = await fixture(t)
  f.run(['build', 'M4'])
  assert.equal((await f.state()).stage, 'gates')
  assert.deepEqual((await f.calls()).map(c => c.action), ['builder'])
  f.run(['gates', 'M4'])
  await f.write('dist/game.js', 'stale build')
  assert.match(f.run(['critic', 'M4'], 1).stderr, /Build changed after gates/)
  assert.equal((await f.calls()).filter(c => c.action === 'critic').length, 0)
  f.run(['retry', 'M4', '--from', 'gates'])
  f.run(['critic', 'M4'])
  f.run(['retry', 'M4', '--from', 'critic'])
  assert.equal((await f.state()).round, 1)
  assert.equal((await f.calls()).filter(c => c.action === 'verify').length, 2)
  const report = JSON.parse(f.run(['report', 'M4']).stdout)
  assert.equal(report.scores.core_mechanics, 1)
  assert.deepEqual(report.screenshots, ['qa_shots/M4/round_1/marker.png'])
  assert(report.playtestChecklist[0].controls.includes('W'))
})

test('gate-only polish and rejudge keep feedback and skip Builder even on an unresolved item', async t => {
  const f = await fixture(t)
  const feedback = {items: [{id: 'FB-01', note: 'The marker disappears.', expected: 'The marker stays visible.'}]}
  await f.write('feedback.json', feedback)
  await f.write('settings.json', {gateFailure: true})
  f.run(['polish', 'M4', 'feedback.json', '--from-gates'], 1)
  const blocked = JSON.parse(f.run(['report', 'M4']).stdout)
  assert.deepEqual(blocked.pendingFeedback, feedback.items)
  assert(blocked.playtestChecklist.some(item => item.id === 'FB-01'))
  await f.write('settings.json', {unresolved: true})
  f.run(['polish', 'M4', 'feedback.json', '--from-gates'], 1)
  assert.equal((await f.state()).failureClass, 'unresolved_feedback')
  await f.write('settings.json', {})
  await fs.unlink(f.file('contracts/playtest.json'))
  f.run(['polish', 'M4', 'feedback.json', '--rejudge'])
  const report = JSON.parse(f.run(['report', 'M4']).stdout)
  const calls = await f.calls()
  assert.equal(report.feedback[0].status, 'needs_playtest')
  assert.deepEqual(await f.json('qa_shots/M4/round_1/feedback.json'), feedback)
  assert.equal(calls.filter(c => c.action === 'verify').length, 1)
  assert.equal(calls.filter(c => c.action === 'builder').length, 0)
})

test('an unresolved feedback result spends one shared repair and restarts Builder with a handoff', async t => {
  const f = await fixture(t)
  await f.write('feedback.json', {items: [{id: 'FB-01', note: 'Tune the marker action.', expected: 'The action feels steady.'}]})
  await f.write('settings.json', {unresolvedUntil: 1})
  f.run(['polish', 'M4', 'feedback.json'])
  const run = await f.state()
  assert.deepEqual(run.budgetsUsed, {gate: 0, critic: 1, polish: 1})
  assert.equal(run.round, 1)
  assert.equal(run.outcome, 'needs_playtest')
  const calls = await f.calls()
  assert.equal(calls.filter(c => c.action === 'builder').length, 2)
  assert.equal(calls.filter(c => c.action === 'projector').length, 0)
  const repair = (await f.handoffs()).find(h => h.stage === 'builder' && h.round === 1)
  assert.equal(repair?.failureClass, 'unresolved_feedback')
})

test('project publishes validated initial contracts', async t => {
  const f = await fixture(t)
  for (const name of ['DESIGN_CONTRACT.md', 'playtest.json']) await fs.unlink(f.file('contracts/' + name))
  f.run(['project'])
  assert.deepEqual((await f.calls()).map(c => c.action), ['projector'])
  assert.equal(await f.read('contracts/DESIGN_CONTRACT.md'), await f.read('contracts/templates/DESIGN_CONTRACT.md'))
  assert.deepEqual(await f.json('contracts/playtest.json'), await f.json('contracts/templates/playtest.json'))
})

test('mixed feedback shares one Builder pass and uses revised criteria after resume', async t => {
  const f = await fixture(t, {polish: {maxRepairs: 0}})
  const plan = await f.json('contracts/playtest.json')
  plan.milestones.M2.requirements['REQ-02'] = 'The early menu is visible.'
  plan.milestones.M2.steps[1].shot.requirements.push('REQ-02')
  await f.write('contracts/playtest.json', plan)
  await f.write('contracts/DESIGN_CONTRACT.md', 'REQ-01\nREQ-02\n')
  f.run(['run', 'M4', '--from-gates'])
  const firstReview = await f.json('qa_shots/M4/round_0/review_index.json')
  assert.deepEqual(firstReview.sharedRequirements, ['REQ-01'])
  assert.deepEqual(Object.keys(firstReview.requirements), ['REQ-01'])
  const firstCalls = (await f.calls()).length

  const feedback = {items: [contractFeedback, visualFeedback]}
  await f.write('feedback.json', feedback)
  await f.write('settings.json', {gateFailure: true})
  f.run(['polish', 'M4', 'feedback.json'], 1)
  assert.equal((await f.state()).stage, 'gates')

  await f.write('settings.json', {})
  f.run(['resume', 'M4'])
  const calls = (await f.calls()).slice(firstCalls).map(c => c.action)
  assert.deepEqual(calls, ['projector', 'builder', 'typecheck', 'typecheck', 'build', 'check:arch', 'verify', 'critic'])
  const handoffs = await f.handoffs()
  assert.deepEqual(handoffs.find(h => h.stage === 'projector').task.feedback.items, [contractFeedback])
  assert.deepEqual(handoffs.find(h => h.stage === 'builder').task.feedback, feedback)
  assert.equal(handoffs.find(h => h.stage === 'builder').task.requirements['REQ-01'], contractFeedback.expected)
  const review = await f.json('qa_shots/M4/round_1/review_index.json')
  assert.deepEqual(review.sharedRequirements, ['REQ-01'])
  assert.equal(review.requirements['REQ-01'].criterion, contractFeedback.expected)
  assert.equal(review.requirements['REQ-01'].assertions[0].expected, 1)
  assert.deepEqual(await f.json('qa_shots/M4/round_1/feedback.json'), feedback)
  assert.deepEqual(await f.json('qa_shots/M4/round_0/review_index.json'), firstReview)
  assert.deepEqual((await f.json('contracts/playtest.json')).milestones.M2.requirements,
    {'REQ-01': contractFeedback.expected, 'REQ-02': 'The early menu is visible.'})
  assert.deepEqual(JSON.parse(f.run(['report', 'M4']).stdout).changes.map(change => change.file),
    ['contracts/DESIGN_CONTRACT.md', 'contracts/playtest.json'])
})

test('an invalid polish draft stays unpublished and resume can finish a saved revision', async t => {
  const f = await fixture(t, {maxProjectRepairs: 0})
  const designPath = 'contracts/DESIGN_CONTRACT.md'
  const planPath = 'contracts/playtest.json'
  const before = await f.read(designPath)
  const plan = await f.json(planPath)
  await f.write('feedback.json', {items: [contractFeedback]})
  await f.write('settings.json', {invalidProjection: true})
  const {stderr} = f.run(['polish', 'M4', 'feedback.json', '--from-gates'], 1)
  assert.match(stderr, /Expected traceable playtest version 2/)
  const run = await f.state()
  assert.equal(run.stage, 'projector')
  assert.equal((await f.calls()).length, 1)
  assert.equal(await f.read(designPath), before)
  assert.deepEqual(await f.json(planPath), plan)

  // Model an interruption after the validated draft was saved and its first file was published.
  const file = 'qa_shots/M4/runs/' + run.runId + '/inputs.json'
  const inputs = await f.json(file)
  for (const stage of Object.values(plan.milestones)) stage.requirements['REQ-01'] = contractFeedback.expected
  const design = 'REQ-01 ' + contractFeedback.expected + '\n'
  await f.write(file, {...inputs, projected: [[designPath, design], [planPath, JSON.stringify(plan)]]})
  await f.write(designPath, design)
  f.run(['resume', 'M4'])
  assert.equal((await f.state()).runId, run.runId)
  assert.equal((await f.state()).status, 'complete')
  assert.deepEqual(await f.json(planPath), plan)
  assert.deepEqual((await f.calls()).map(c => c.action), ['projector', 'typecheck', 'build', 'check:arch', 'verify', 'critic'])
})

test('regression builds once and keeps the current milestone directory intact', async t => {
  const f = await fixture(t)
  f.run(['gates', 'M4'])
  const original = await f.read('qa_shots/M4/report.json')
  const {stdout} = f.run(['regression', 'M4'])
  const result = await f.json(/^Regression report (.+)$/m.exec(stdout)[1])
  assert.deepEqual(result.replays.map(item => item.milestone), ['M1', 'M2', 'M3', 'M4'])
  assert.equal(result.passed, true)
  assert.equal(await f.read('qa_shots/M4/report.json'), original)
  const calls = await f.calls()
  assert.equal(calls.filter(c => c.action === 'build').length, 2)
  assert.equal(calls.filter(c => c.action === 'critic').length, 0)
})

test('normal role exit cleans a background descendant that holds the output pipes', {skip: process.platform !== 'linux'}, async t => {
  const f = await fixture(t)
  await f.write('settings.json', {sidecar: true})
  f.run(['build', 'M4'])
  assert.equal(await f.read('sidecar'), 'started')
  await delay(750)
  await assert.rejects(f.read('late-write'), {code: 'ENOENT'})
  assert.equal((await f.state()).stage, 'gates')
})

test('a hard-interrupted runner reports its stale checkpoint and resumes without a watcher', {skip: process.platform !== 'linux'}, async t => {
  const f = await fixture(t)
  await f.write('settings.json', {hang: true})
  const child = f.launch('run', 'M4')
  t.after(() => child.kill('SIGKILL'))
  const exited = once(child, 'exit')
  let active, critic
  for (let i = 0; i < 160; i++) {
    const run = await f.state().catch(() => null)
    critic = (await f.calls().catch(() => [])).find(call => call.action === 'critic')
    if (critic && run?.stage === 'critic' && run.status === 'running') { active = run; break }
    await delay(25)
  }
  assert(active)
  assert.equal(JSON.parse(f.run(['status']).stdout).runs[0].status, 'running')
  assert.match(f.run(['gates', 'M4'], 1).stderr, /Another runner is active/)
  child.kill('SIGKILL')
  await exited
  assert.equal(JSON.parse(f.run(['status']).stdout).runs[0].status, 'interrupted')
  await f.write('settings.json', {})
  f.run(['resume', 'M4'])
  assert.equal((await f.state()).runId, active.runId)
  assert.equal((await f.state()).status, 'complete')
  assert.equal((await f.calls()).filter(c => c.action === 'builder').length, 1)
  const stat = await fs.readFile('/proc/' + critic.pid + '/stat', 'utf8').catch(e => {
    if (e.code === 'ENOENT') return ''
    throw e
  })
  assert(!stat || stat.slice(stat.lastIndexOf(')') + 2).startsWith('Z '))
})
