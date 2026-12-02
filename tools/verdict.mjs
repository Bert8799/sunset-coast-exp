import assert from 'node:assert/strict'

export const axes = ['requirement_satisfaction', 'core_mechanics', 'visual_craft', 'spatial_layout', 'ui_clarity']
const owners = ['src/types/', 'src/world/', 'src/entities/', 'src/systems/', 'src/ui/', 'src/main.ts']
const hasText = v => typeof v === 'string' && v.trim().length > 0

function exactFields(value, expected) {
  assert(value && typeof value === 'object' && !Array.isArray(value), 'Expected a JSON object')
  assert.deepEqual(Object.keys(value).sort(), [...expected].sort(), 'Unexpected critic fields')
}

export function parseResponse(raw) {
  const fenced = raw.match(/^`{3}(?:json)?[ \t]*\r?\n([\s\S]*?)^`{3}[ \t]*$/im)
  const body = fenced?.[1] ?? raw
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  assert(start >= 0 && end > start, 'Critic returned no JSON object')
  return JSON.parse(body.slice(start, end + 1))
}

export function verdict(raw, requirements) {
  const obj = parseResponse(raw)
  exactFields(obj, ['ship', 'summary', 'scores', 'blockers'])
  assert(typeof obj.ship === 'boolean' && hasText(obj.summary) && Array.isArray(obj.blockers), 'Invalid critic verdict')
  exactFields(obj.scores, axes)
  for (const axis of axes) {
    const score = obj.scores[axis]
    assert(Number.isFinite(score) && score >= 0 && score <= 1, 'Invalid score: ' + axis)
    if (obj.ship) assert(score >= 0.7, 'Ship verdict below rubric floor: ' + axis)
  }
  assert.equal(obj.ship, obj.blockers.length === 0, 'Verdict conflicts with blockers')
  for (const b of obj.blockers) {
    exactFields(b, ['dimension', 'issue_category', 'requirement_id', 'symptom', 'owner_dir', 'fix_goal'])
    assert(Object.values(b).every(hasText) && owners.includes(b.owner_dir) && axes.includes(b.dimension), 'Invalid blocker')
    assert(Object.hasOwn(requirements, b.requirement_id), 'Blocker refers to an unknown requirement: ' + b.requirement_id)
  }
  return obj
}

export function objectSchema(properties) {
  return {type: 'object', properties, required: Object.keys(properties), additionalProperties: false}
}

export function verdictSchema(requirements) {
  const string = {type: 'string'}
  return objectSchema({
    ship: {type: 'boolean'}, summary: string,
    scores: objectSchema(Object.fromEntries(axes.map(axis => [axis, {type: 'number'}]))),
    blockers: {type: 'array', items: objectSchema({
      dimension: {type: 'string', enum: axes}, issue_category: string,
      requirement_id: {type: 'string', enum: Object.keys(requirements)}, symptom: string,
      owner_dir: {type: 'string', enum: owners}, fix_goal: string
    })}
  })
}
