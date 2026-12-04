import fs from 'node:fs/promises'
import { constants } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export async function listReferenceImages(docsRoot) {
  const relative = 'docs/references'
  const directory = path.join(docsRoot, relative)
  let entries
  try { entries = await fs.readdir(directory, {withFileTypes: true}) }
  catch (e) { if (e.code === 'ENOENT') return []; throw e }
  return entries.filter(entry => entry.isFile() && /\.(?:jpe?g|png|webp)$/i.test(entry.name))
    .map(entry => relative + '/' + entry.name).sort()
}

export async function withEvidence(root, milestone, review, docsRoot = root, polish, {source, handoff} = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gca-evidence-'))
  try {
    const relative = 'qa_shots/' + milestone
    const evidenceRoot = path.join(root, source ?? relative)
    const files = []
    async function copy(name, {base = root, target = name, optional = false} = {}) {
      const source = path.join(base, name)
      try {
        if (await fs.realpath(source) !== source || !(await fs.stat(source)).isFile()) throw Error('Invalid evidence: ' + name)
        await fs.mkdir(path.dirname(path.join(dir, target)), {recursive: true})
        await fs.copyFile(source, path.join(dir, target))
      } catch (e) {
        if (optional && e.code === 'ENOENT') return false
        throw e
      }
      files.push(target)
      return true
    }
    await copy('docs/GAME_BRIEF.md', {base: docsRoot})
    await copy('docs/ART_AND_ASSET_SPEC.md', {base: docsRoot, optional: true})
    const referenceImages = await listReferenceImages(docsRoot)
    for (const name of referenceImages) await copy(name, {base: docsRoot})
    await copy('report.json', {base: evidenceRoot, target: relative + '/report.json'})
    const report = JSON.parse(await fs.readFile(path.join(dir, relative, 'report.json')))
    if (report.milestone !== milestone || report.passed !== true || !report.shots?.length) throw Error('Missing passing evidence')
    const shots = []
    for (const name of report.shots) {
      if (!/^[\w-]+\.png$/.test(name)) throw Error('Invalid screenshot name')
      const file = relative + '/' + name
      shots.push(file)
      await copy(name, {base: evidenceRoot, target: file})
    }
    const indexFile = relative + '/review_index.json'
    files.push(indexFile)
    const requirements = Object.fromEntries(Object.entries(report.requirements).map(([id, criterion]) =>
      [id, {criterion, assertions: [], shots: []}]))
    const initial = report.snapshots.find(snapshot => snapshot.initial)?.initial
    for (const {step, assertion, state} of report.snapshots) {
      if (!assertion) continue
      const {requirement_id, path: field, op, value} = assertion
      const extract = snapshot => field.split('.').reduce((obj, key) => obj?.[key], snapshot)
      const compact = value => {
        const encoded = JSON.stringify(value)
        return encoded?.length > 256 ? {details: 'See report.json at this step and path'} : value
      }
      requirements[requirement_id].assertions.push({step, path: field, op, expected: compact(value),
        initial: op === 'changed' ? compact(extract(initial)) : undefined, actual: compact(extract(state)), passed: true})
    }
    for (const capture of report.captures) {
      for (const id of capture.requirements) requirements[id].shots.push(capture.file)
    }
    const sharedRequirements = (report.sharedRequirements ?? []).filter(id => Object.hasOwn(requirements, id))
    const index = {milestone, files, shots, referenceImages, requirements, sharedRequirements}
    if (handoff) {
      index.handoff = 'handoff.json'
      await copy(handoff, {target: index.handoff})
    }
    const baselineImages = []
    if (polish) {
      const {feedback, baselineRound} = polish
      const feedbackFile = relative + '/feedback.json'
      await fs.writeFile(path.join(dir, feedbackFile), JSON.stringify(feedback, null, 2) + '\n')
      files.push(feedbackFile)
      index.polish = {feedbackFile, baselineRound, runId: polish.runId, evidence: [...shots, ...report.snapshots
        .filter(snapshot => snapshot.assertion).map(snapshot => 'assertion:' + snapshot.step)]}

      const requestedShots = new Set(feedback.items.flatMap(item => item.evidence?.shots ?? []))
      const compare = requestedShots.size || feedback.items.some(item => item.evidence?.assertionSteps?.length)
      if (compare && baselineRound !== undefined) {
        const archive = relative + '/round_' + baselineRound
        const baselineReportFile = 'baseline/report.json'
        if (await copy(archive + '/report.json', {target: baselineReportFile, optional: true})) {
          const baselineReport = JSON.parse(await fs.readFile(path.join(dir, baselineReportFile)))
          for (const name of requestedShots) {
            const file = 'baseline/' + name
            if (baselineReport.shots?.includes(name) && await copy(archive + '/' + name, {target: file, optional: true})) baselineImages.push(file)
          }
          index.polish.baseline = {archive, report: baselineReportFile, shots: baselineImages}
        }
      }
    }
    await fs.writeFile(path.join(dir, indexFile), JSON.stringify(index) + '\n')
    return await review(dir, [...shots, ...referenceImages, ...baselineImages], indexFile)
  } finally { await fs.rm(dir, { recursive: true, force: true }) }
}

// Build an allowlisted mount namespace. A changed cwd alone permits absolute-path reads.
export async function isolated(command, args, dir, mode = 'bwrap', modelPatch) {
  if (mode === 'tmpdir') return { cmd: command, args, cwd: dir, env: { ...process.env, PWD: dir } }
  if (mode !== 'bwrap') throw Error('Unknown critic isolation: ' + mode)
  let executable
  for (const folder of (process.env.PATH ?? '').split(path.delimiter)) {
    const candidate = path.resolve(folder, command)
    try { await fs.access(candidate, constants.X_OK); executable = await fs.realpath(candidate); break }
    catch (e) { if (!['ENOENT', 'EACCES', 'ENOTDIR'].includes(e.code)) throw e }
  }
  if (!executable) throw Error('Missing critic executable: ' + command)
  const mounts = []
  for (const name of ['/usr', '/bin', '/lib', '/lib64', '/etc/ssl', '/etc/resolv.conf', '/etc/hosts', '/etc/nsswitch.conf']) {
    try {
      const target = await fs.realpath(name)
      if (process.cwd().startsWith(target + '/') || target === process.cwd()) throw Error('Repository inside runtime mount ' + target)
      mounts.push('--ro-bind', target, name)
    } catch (e) { if (e.code !== 'ENOENT') throw e }
  }
  const env = { PATH: '/cli:/usr/local/bin:/usr/bin:/bin', HOME: '/home/reviewer', TMPDIR: '/tmp' }
  for (const key of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'DEEPSEEK_API_KEY', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY']) {
    if (process.env[key]) env[key] = process.env[key]
  }
  if (path.basename(command) === 'codex') {
    for (const helper of ['codex-code-mode-host', 'codex-exec-server']) {
      const file = path.join(path.dirname(executable), helper)
      try { await fs.access(file, constants.X_OK); mounts.push('--ro-bind', file, '/cli/' + helper) }
      catch (e) { if (e.code !== 'ENOENT') throw e }
    }
    const auth = path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'auth.json')
    try { await fs.access(auth); mounts.push('--ro-bind', auth, env.HOME + '/.codex/auth.json') }
    catch (e) { if (e.code !== 'ENOENT') throw e }
  }
  const binary = '/cli/' + path.basename(command)
  return { cmd: '/usr/bin/bwrap', args: ['--die-with-parent', '--new-session', '--unshare-pid',
    '--unshare-ipc', '--unshare-uts', '--tmpfs', '/', '--dir', env.HOME, ...mounts,
    '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--ro-bind', executable, binary,
    ...(modelPatch ? ['--ro-bind', modelPatch, modelPatch] : []),
    '--ro-bind', dir, '/evidence', '--chdir', '/evidence', '--', binary, ...args], env, cwd: dir }
}
