import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { createServer, preview } from 'vite'
import { chromium } from 'playwright'
import { milestones, sharedRequirementIds, validatePlan } from './playtest.mjs'
import { treeDigest, writeJson } from './artifacts.mjs'

const [id, ...options] = process.argv.slice(2)
const smoke = id === 'dryrun'
assert(smoke || milestones.includes(id), 'Expected dryrun or M1..M4')
assert(!options.length || (options.length === 2 && options[0] === '--out-dir' && options[1]),
  'Usage: verify <dryrun|M1..M4> [--out-dir <directory>]')
const plan = smoke ? null : validatePlan(JSON.parse(await fs.readFile('contracts/playtest.json')))
const stage = plan?.milestones[id] ?? {objective: 'Browser smoke test', steps: []}
const dir = options[1] ?? 'qa_shots/' + id
await fs.mkdir(dir, { recursive: true })
const report = {milestone: id, objective: stage.objective, requirements: stage.requirements ?? {},
  sharedRequirements: plan ? sharedRequirementIds(plan, id) : [],
  inputs: [], snapshots: [], captures: [], shots: [], errors: [], passed: false}
let browser, server
try {
  const bind = { host: '127.0.0.1', port: 0 }
  if (smoke) {
    server = await createServer({ server: bind })
    await server.listen()
  } else {
    server = await preview({ preview: bind })
    const directory = path.resolve(server.config.root, server.config.build.outDir)
    report.buildDirectory = path.relative(process.cwd(), directory)
    report.buildDigest = await treeDigest(directory)
  }
  browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
  const page = await browser.newPage()
  page.on('pageerror', e => report.errors.push(e.message))
  page.on('console', msg => {
    if (msg.type() === 'error' || /(?:WebGL.*(?:INVALID_|CONTEXT_LOST|error))/i.test(msg.text())) report.errors.push(msg.text())
  })
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port + '/?gcaTest=1')
  const snapshot = () => page.evaluate(() => window.__GAME_DEBUG__.snapshot())
  async function capture(name) {
    const target = smoke ? page : page.locator('canvas').first()
    const pixels = await target.screenshot({ timeout: 10000 })
    const varied = await page.evaluate(async data => {
      const img = new Image()
      img.src = 'data:image/png;base64,' + data
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 64
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0, 64, 64)
      const rgba = ctx.getImageData(0, 0, 64, 64).data
      return rgba.some((v, i) => i % 4 !== 3 && Math.abs(v - rgba[i % 4]) > 4)
    }, pixels.toString('base64'))
    assert(varied, 'Uniform render at ' + name)
    await page.screenshot({ path: dir + '/' + name + '.png' })
    report.shots.push(name + '.png')
  }
  if (smoke) await capture('smoke')
  else {
    await page.waitForFunction(() => typeof window.__GAME_DEBUG__?.snapshot === 'function')
    const initial = await snapshot()
    report.snapshots.push({ initial })
    let view
    for (const [i, step] of stage.steps.entries()) {
      const [[action, value]] = Object.entries(step)
      if (action === 'down' || action === 'up') await page.keyboard[action](value)
      if (action === 'advance') await page.evaluate(n => window.__GAME_DEBUG__.advance(n), value)
      if (['down', 'up', 'advance'].includes(action)) report.inputs.push({ step: i + 1, [action]: value })
      if (action === 'view') {
        await page.evaluate(v => window.__GAME_DEBUG__.setView(v), value)
        view = value
      }
      if (action === 'shot') {
        await capture(value.name)
        report.captures.push({ file: value.name + '.png', step: i + 1, view, requirements: value.requirements })
      }
      if (action === 'assert') {
        const state = await snapshot()
        report.snapshots.push({ step: i + 1, assertion: value, state })
        const field = obj => value.path.split('.').reduce((v, k) => v?.[k], obj)
        const actual = field(state)
        const label = JSON.stringify({ step: i + 1, assertion: value, actual })
        assert.notEqual(actual, undefined, label)
        if (value.op === 'changed') assert(!isDeepStrictEqual(actual, field(initial)), label)
        if (value.op === 'eq') assert.deepEqual(actual, value.value, label)
        if (value.op === 'gt') assert(Number.isFinite(actual) && actual > value.value, label)
        if (value.op === 'lt') assert(Number.isFinite(actual) && actual < value.value, label)
      }
    }
  }
  assert.equal(report.errors.length, 0, report.errors.join('\n'))
  report.passed = true
} catch (e) {
  report.errors.push(e.message)
  throw e
} finally {
  try { await writeJson(path.join(dir, 'report.json'), report) }
  finally {
    try { await browser?.close() } finally { await server?.close() }
  }
}
console.log(dir + '/report.json OK')
