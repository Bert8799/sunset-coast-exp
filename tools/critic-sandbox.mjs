import fs from 'node:fs/promises'
import { constants } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export async function withEvidence(root, milestone, review) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gca-evidence-'))
  try {
    const relative = 'qa_shots/' + milestone
    async function copy(name) {
      const source = path.join(root, name)
      if (await fs.realpath(source) !== source || !(await fs.stat(source)).isFile()) throw Error('Invalid evidence: ' + name)
      await fs.mkdir(path.dirname(path.join(dir, name)), { recursive: true })
      await fs.copyFile(source, path.join(dir, name))
    }
    await copy('docs/GAME_BRIEF.md')
    await copy(relative + '/report.json')
    const report = JSON.parse(await fs.readFile(path.join(dir, relative, 'report.json')))
    if (report.milestone !== milestone || report.passed !== true || !report.shots?.length) throw Error('Missing passing evidence')
    const images = []
    for (const name of report.shots) {
      if (!/^[\w-]+\.png$/.test(name)) throw Error('Invalid screenshot name')
      images.push(relative + '/' + name)
      await copy(images.at(-1))
    }
    return await review(dir, images)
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
