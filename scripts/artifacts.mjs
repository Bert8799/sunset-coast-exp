import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'

export const sha256 = data => createHash('sha256').update(data).digest('hex')

export async function writeJson(file, value) {
  const temp = file + '-' + randomUUID() + '.tmp'
  try {
    await fs.writeFile(temp, JSON.stringify(value, null, 2) + '\n', {flag: 'wx'})
    await fs.rename(temp, file)
  } finally { await fs.rm(temp, {force: true}) }
}

export async function fileDigests(directory, names, {optional = false} = {}) {
  const entries = names ?? await fs.readdir(directory, {recursive: true})
  const hashes = Object.create(null)
  for (const name of entries) {
    const file = path.join(directory, name)
    try {
      const stat = await fs.stat(file)
      if (stat.isFile()) hashes[name] = sha256(await fs.readFile(file))
    } catch (e) {
      if (!optional || e.code !== 'ENOENT') throw e
    }
  }
  return hashes
}

export function digestFiles(files) {
  const hash = createHash('sha256')
  for (const name of Object.keys(files).sort()) hash.update(name).update('\0').update(Buffer.from(files[name], 'hex'))
  return hash.digest('hex')
}

export async function treeDigest(directory) {
  return digestFiles(await fileDigests(directory))
}
