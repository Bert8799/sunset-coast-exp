import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { digestFiles, fileDigests, writeJson } from '../scripts/artifacts.mjs'

export const readJson = async file => JSON.parse(await fs.readFile(file, 'utf8'))
export const optionalJson = file => readJson(file).catch(e => {
  if (e.code !== 'ENOENT') throw e
})

export async function sourceSnapshot(root) {
  const names = (await fs.readdir(root)).filter(name => /^(?:[^/]+\.html|package(?:-lock)?\.json|vite\.config\..+|tsconfig(?:\.[^/]+)?\.json)$/.test(name))
  for (const dir of ['src', 'public']) {
    const entries = await fs.readdir(path.join(root, dir), {recursive: true}).catch(e => {
      if (e.code === 'ENOENT') return []
      throw e
    })
    names.push(...entries.map(name => path.join(dir, name)))
  }
  const files = await fileDigests(root, names, {optional: true})
  return {files, digest: digestFiles(files)}
}

export async function evidenceSnapshot(dir, milestone) {
  const report = await readJson(path.join(dir, 'report.json'))
  assert(report.milestone === milestone && report.passed === true && Array.isArray(report.shots) && report.shots.length,
    'No passing verification evidence for ' + milestone)
  assert(report.shots.every(name => typeof name === 'string' && /^[\w-]+\.png$/.test(name)), 'Invalid screenshot name in ' + dir)
  assert(typeof report.buildDigest === 'string' && report.buildDigest, 'Verification report has no build digest')
  const names = ['report.json', ...report.shots]
  const files = await fileDigests(dir, names)
  assert(names.every(name => Object.hasOwn(files, name)), 'Verification evidence must contain regular files')
  return {report, digest: digestFiles(files)}
}

const processStart = async pid => {
  if (process.platform !== 'linux') return undefined
  try {
    const stat = await fs.readFile('/proc/' + pid + '/stat', 'utf8')
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
    return fields[0] === 'Z' ? undefined : fields[19]
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
  }
}

// Match the runner's own child marker without exposing any other environment values.
export async function stopOwnedProcesses(token) {
  if (!token || process.platform !== 'linux') return
  const marker = '\0GCA_RUNNER_OWNER=' + token + '\0'
  for (const name of await fs.readdir('/proc')) {
    if (!/^\d+$/.test(name) || Number(name) === process.pid) continue
    try {
      const env = await fs.readFile('/proc/' + name + '/environ', 'utf8')
      if (('\0' + env).includes(marker)) process.kill(Number(name), 'SIGKILL')
    } catch (e) {
      if (!['ENOENT', 'ESRCH', 'EACCES', 'EPERM', 'EIO'].includes(e.code)) throw e
    }
  }
}

export async function runnerLockStatus(directory) {
  const lock = path.join(directory, '.runner-lock')
  const files = await fs.readdir(lock).catch(e => {
    if (e.code === 'ENOENT') return null
    throw e
  })
  if (!files) return null
  const entry = files.find(name => /^owner-[\da-f-]{36}\.json$/.test(name))
  if (!entry) return {active: null}
  const file = path.join(lock, entry)
  const owner = await optionalJson(file)
  if (!owner) return null
  assert(Number.isSafeInteger(owner.pid) && owner.pid > 0 && entry === 'owner-' + owner.token + '.json',
    'Invalid ownership record at ' + lock)
  if (owner.host !== os.hostname()) return {active: null, owner, file}
  let active = true
  try { process.kill(owner.pid, 0) } catch (e) {
    if (e.code === 'ESRCH') active = false
    else if (e.code !== 'EPERM') throw e
  }
  if (active && owner.start) active = (await processStart(owner.pid)) === owner.start
  return {active, owner, file}
}

export async function acquireRunnerLock(directory) {
  const lock = path.join(directory, '.runner-lock')
  const token = randomUUID()
  const filename = 'owner-' + token + '.json'
  const location = path.join(lock, filename)
  const owner = {pid: process.pid, host: os.hostname(), start: await processStart(process.pid), token}
  const staging = await fs.mkdtemp(path.join(directory, '.lock-'))
  try {
    await writeJson(path.join(staging, filename), owner)
    while (true) {
      const current = await runnerLockStatus(directory)
      if (current) {
        const {active, owner: previous, file} = current
        assert(active !== null, 'Runner lock has an unknown owner. Check for a running command before clearing ' + lock)
        assert(!active, 'Another runner is active (PID ' + previous.pid + ')')
        await stopOwnedProcesses(previous.token)
        try { await fs.unlink(file) } catch (e) {
          if (e.code === 'ENOENT') continue
          throw e
        }
        await fs.rmdir(lock).catch(e => {
          if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(e.code)) throw e
        })
      }
      try { await fs.rename(staging, lock); break } catch (e) {
        if (!['ENOTEMPTY', 'EEXIST'].includes(e.code)) throw e
      }
    }
  } finally { await fs.rm(staging, {recursive: true, force: true}) }
  return {token, async release() {
    try { await stopOwnedProcesses(token) } finally {
      await fs.unlink(location)
      await fs.rmdir(lock).catch(e => {
        if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(e.code)) throw e
      })
    }
  }}
}
