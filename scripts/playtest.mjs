import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

export const milestones = ['M1', 'M2', 'M3', 'M4']
const nonempty = value => typeof value === 'string' && value.trim().length > 0

export function validatePlan(plan) {
  assert.equal(plan.version, 2, 'Expected traceable playtest version 2. Run project to regenerate older contracts.')
  assert(Array.isArray(plan.assets), 'Expected an array of manifest bindings')
  assert.deepEqual(Object.keys(plan.milestones).sort(), milestones, 'Expected M1 through M4')
  const registry = new Map()
  for (const id of milestones) {
    const { objective, requirements, steps } = plan.milestones[id]
    assert(nonempty(objective) && Array.isArray(steps), id + ': missing objective or steps')
    const ids = Object.keys(requirements ?? {})
    assert(ids.length > 0, id + ': missing requirements')
    for (const req of ids) {
      assert(/^REQ-\d{2,}$/.test(req) && nonempty(requirements[req]), id + ': invalid requirement ' + req)
      if (registry.has(req)) assert.equal(registry.get(req), requirements[req], 'Requirement changed meaning: ' + req)
      registry.set(req, requirements[req])
    }

    const shots = new Set(), views = new Set(), covered = new Set()
    let checks = 0, view
    for (const [index, step] of steps.entries()) {
      const where = id + ' step ' + (index + 1)
      assert.equal(Object.keys(step).length, 1, where)
      const [[action, value]] = Object.entries(step)
      function cover(req) {
        assert(ids.includes(req), where + ': unknown requirement ' + req)
        covered.add(req)
      }
      switch (action) {
        case 'view': case 'down': case 'up':
          assert(nonempty(value), where)
          if (action === 'view') view = value
          break
        case 'advance':
          assert(Number.isSafeInteger(value) && value > 0, where)
          break
        case 'shot':
          assert(nonempty(value.name) && /^[\w-]+$/.test(value.name) && !shots.has(value.name) && view, where)
          assert(Array.isArray(value.requirements) && value.requirements.length, where + ': unlinked capture')
          value.requirements.forEach(cover)
          shots.add(value.name)
          views.add(view)
          break
        case 'assert':
          cover(value.requirement_id)
          assert(nonempty(value.path) && ['changed', 'eq', 'gt', 'lt'].includes(value.op), where)
          if (value.op === 'eq') assert(Object.hasOwn(value, 'value'), where)
          if (['gt', 'lt'].includes(value.op)) assert(Number.isFinite(value.value), where)
          checks++
          break
        default: throw Error(where + ': unknown action ' + action)
      }
    }
    assert(checks && views.size >= 2, id + ': need assertions and screenshots from two distinct views')
    assert.deepEqual(covered, new Set(ids), id + ': each requirement needs evidence')
  }
  return plan
}

export function sharedRequirementIds(plan, id) {
  const otherMilestones = Object.entries(plan.milestones).filter(([milestone]) => milestone !== id)
  return Object.keys(plan.milestones[id].requirements).filter(requirement =>
    otherMilestones.some(([, milestone]) => Object.hasOwn(milestone.requirements, requirement)))
}

// Validate the same bindings during projection and before production.
export function validateProjection(design, plan, manifest) {
  validatePlan(plan)
  const planned = milestones.flatMap(id => Object.keys(plan.milestones[id].requirements))
  assert.deepEqual(new Set(design.match(/\bREQ-\d{2,}\b/g)), new Set(planned), 'Design and playtest requirement IDs differ')
  const bound = new Set()
  for (const asset of plan.assets) {
    const entry = manifest.models.find(model => model.id === asset.id)
    assert(entry && !bound.has(asset.id), 'Unknown or duplicate asset: ' + asset.id)
    bound.add(asset.id)
    assert.equal(asset.path, entry.path, asset.id + ': manifest path')
    assert.deepEqual(asset.bounds, entry.bounds, asset.id + ': measured bounds')
    assert(design.includes(entry.path), 'Missing asset path in design: ' + entry.path)
  }
  for (const entry of manifest.models) {
    if (design.includes(entry.path)) assert(bound.has(entry.id), 'Design asset has no measured binding: ' + entry.id)
  }
  return plan
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    assert(process.argv.length === 3, 'Usage: node scripts/playtest.mjs <path-to-playtest.json>')
    validatePlan(JSON.parse(await readFile(process.argv[2], 'utf8')))
    console.log('Playtest valid')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
