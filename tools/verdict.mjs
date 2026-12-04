import assert from 'node:assert/strict'

export const axes = ['requirement_satisfaction', 'core_mechanics', 'visual_craft', 'spatial_layout', 'ui_clarity']
const owners = ['src/types/', 'src/world/', 'src/entities/', 'src/systems/', 'src/ui/', 'src/main.ts']
const hasText = v => typeof v === 'string' && v.trim().length > 0
const isRecord = value => value && typeof value === 'object' && !Array.isArray(value)
const feedbackStatuses = ['resolved', 'unresolved', 'needs_playtest']

function exactFields(value, expected) {
  assert(isRecord(value), 'Expected a JSON object')
  assert.deepEqual(Object.keys(value).sort(), [...expected].sort(), 'Unexpected critic fields')
}

export function validateFeedback(feedback) {
  assert(isRecord(feedback) && Object.keys(feedback).length === 1 && Array.isArray(feedback.items) && feedback.items.length,
    'Expected feedback.json with a nonempty items array')
  const ids = new Set()
  for (const item of feedback.items) {
    assert(isRecord(item) && typeof item.id === 'string' && /^FB-(?:0[1-9]|[1-9]\d+)$/.test(item.id),
      'Expected feedback IDs such as FB-01')
    const {id, note, expected, repro, evidence, updateContract} = item
    assert(!ids.has(id), 'Duplicate feedback ID: ' + id)
    ids.add(id)
    assert(Object.keys(item).every(key => ['id', 'note', 'expected', 'repro', 'evidence', 'updateContract'].includes(key)),
      id + ': unexpected feedback field')
    assert(hasText(note) && hasText(expected), id + ': note and expected are required')
    assert(updateContract === undefined || typeof updateContract === 'boolean', id + ': updateContract must be a boolean')
    assert(repro === undefined || hasText(repro), id + ': repro must be nonempty text')
    if (evidence === undefined) continue
    assert(isRecord(evidence) && Object.keys(evidence).every(key => ['shots', 'assertionSteps'].includes(key)),
      id + ': evidence accepts shots and assertionSteps')
    if (evidence.shots !== undefined) assert(Array.isArray(evidence.shots) && evidence.shots.every(name =>
      typeof name === 'string' && /^[\w-]+\.png$/.test(name)), id + ': expected screenshot filenames')
    if (evidence.assertionSteps !== undefined) assert(Array.isArray(evidence.assertionSteps) && evidence.assertionSteps.every(step =>
      Number.isSafeInteger(step) && step > 0), id + ': expected positive assertion step numbers')
  }
  return feedback
}

export function parseResponse(raw) {
  const fenced = raw.match(/^`{3}(?:json)?[ \t]*\r?\n([\s\S]*?)^`{3}[ \t]*$/im)
  const body = fenced?.[1] ?? raw
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  assert(start >= 0 && end > start, 'Critic returned no JSON object')
  return JSON.parse(body.slice(start, end + 1))
}

export function verdict(raw, requirements, polish) {
  const obj = parseResponse(raw)
  exactFields(obj, ['ship', 'summary', 'scores', 'blockers', ...(polish ? ['feedback'] : [])])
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
  if (polish) {
    const pending = new Set(polish.ids)
    const evidence = new Set(polish.evidence)
    assert(Array.isArray(obj.feedback), 'Expected feedback results')
    for (const item of obj.feedback) {
      exactFields(item, ['id', 'status', 'evidence', 'detail'])
      assert(pending.delete(item.id), 'Unknown or duplicate feedback result: ' + item.id)
      assert(feedbackStatuses.includes(item.status) && hasText(item.detail), 'Invalid feedback result: ' + item.id)
      assert(Array.isArray(item.evidence) && item.evidence.every(ref => evidence.has(ref)), 'Unknown evidence for ' + item.id)
      assert(item.status === 'needs_playtest' || item.evidence.length, 'Expected observable evidence for ' + item.id)
    }
    assert(!pending.size, 'Missing feedback results: ' + [...pending].join(', '))
  }
  return obj
}

export function objectSchema(properties) {
  return {type: 'object', properties, required: Object.keys(properties), additionalProperties: false}
}

export function verdictSchema(requirements, polish) {
  const string = {type: 'string'}
  const properties = {
    ship: {type: 'boolean'}, summary: string,
    scores: objectSchema(Object.fromEntries(axes.map(axis => [axis, {type: 'number'}]))),
    blockers: {type: 'array', items: objectSchema({
      dimension: {type: 'string', enum: axes}, issue_category: string,
      requirement_id: {type: 'string', enum: Object.keys(requirements)}, symptom: string,
      owner_dir: {type: 'string', enum: owners}, fix_goal: string
    })}
  }
  if (polish) properties.feedback = {type: 'array', items: objectSchema({
    id: {type: 'string', enum: polish.ids},
    status: {type: 'string', enum: feedbackStatuses},
    evidence: {type: 'array', items: {type: 'string', enum: polish.evidence}},
    detail: string
  })}
  return objectSchema(properties)
}
