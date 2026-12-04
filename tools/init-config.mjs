import fs from 'node:fs/promises'
import { constants } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { isolated } from './critic-sandbox.mjs'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline/promises'

const presets = ['codex', 'agy', 'opencode', 'dsh']
const roles = ['projector', 'builder', 'critic']
export const budgets = [
  ['maxGateRepairs', 'max-gate-repairs', 2, 5],
  ['maxCriticRepairs', 'max-critic-repairs', 1, 3],
  ['maxRoleRetries', 'max-role-retries', 1, 3]
]
// Node timers coerce delays above this limit to 1 ms.
const maxTimerDelayMs = 2_147_483_647
export const timeouts = [
  ['idleTimeoutMs', 'idle-timeout-ms', 600_000, maxTimerDelayMs],
  ['maxWallClockMs', 'max-wall-clock-ms', 2_700_000, maxTimerDelayMs]
]
export const polishSettings = [
  ...timeouts.map(([key, option, , limit]) => [key, 'polish-' + option, config => Math.ceil(config[key] / 2), limit]),
  ['maxRepairs', 'max-polish-repairs', () => 1, 5]
]
export const setupHint = 'Run "node tools/gca-runner.mjs configure" with --projector, --builder and --critic, or run "node tools/gca-runner.mjs init".'

async function onPath(command) {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    const file = path.resolve(dir, command)
    try {
      await fs.access(file, constants.X_OK)
      if ((await fs.stat(file)).isFile()) return true
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR', 'EACCES'].includes(error.code)) throw error
    }
  }
  return false
}

async function detectClis() {
  const entries = await Promise.all(presets.map(async name => [name, await onPath(name)]))
  return Object.fromEntries(entries)
}

export async function detect() {
  const clis = await detectClis()
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'gca-probe-'))
  try {
    const {cmd, args, cwd, env} = await isolated('/bin/true', [], dir)
    const probe = spawnSync(cmd, args, {cwd, env, stdio: 'ignore', timeout: 3000, killSignal: 'SIGKILL'})
    return {clis, bwrap: probe.status === 0 && !probe.error}
  } catch {
    return {clis, bwrap: false}
  } finally { await fs.rmdir(dir) }
}

const defaultIsolation = command => command === 'codex' ? 'bwrap' : 'tmpdir'
const validInteger = (text, limit) => /^\d+$/.test(text) && Number(text) <= limit

function preset(command, role, model) {
  const critic = role === 'critic'
  const modelArgs = model ? [command === 'agy' ? '--model' : '-m', model] : []
  switch (command) {
    case 'codex': {
      const args = ['exec', ...modelArgs]
      if (role !== 'builder') args.push('--skip-git-repo-check')
      if (critic) args.push('--ephemeral', '{images}')
      else args.push('-s', 'workspace-write')
      return {command, args: [...args, '-'], stdin: true, ...(critic && {imageFlag: '-i'})}
    }
    case 'agy':
      return {command, args: [...(critic ? [] : ['--mode', 'accept-edits']), ...modelArgs, '-p', '{prompt}']}
    case 'opencode':
      return {command, args: ['--standalone', 'run', ...modelArgs, ...(critic ? ['{images}'] : []), '{prompt}'], ...(critic && {imageFlag: '-f'})}
    case 'dsh':
      return {command, args: [...(model ? ['--patch', '{modelPatch}'] : []), '--profile', 'headless',
        ...(critic ? [] : ['--permission-mode', 'workspace-write']), '-'], stdin: true, ...(model && {dshModel: model})}
  }
}

async function customPreset(ask, model) {
  const command = await ask('Executable', '', Boolean)
  const hint = model ? 'include {model} as an argument' : 'use {prompt} or omit it for stdin'
  const validArgs = text => {
    try {
      const args = JSON.parse(text)
      return Array.isArray(args) && args.every(a => typeof a === 'string') &&
        args.filter(a => a === '{prompt}').length <= 1 && args.includes('{model}') === Boolean(model)
    } catch { return false }
  }
  const raw = await ask('Arguments as a JSON string array (' + hint + ')', model ? '' : '[]', validArgs)
  const args = JSON.parse(raw).map(arg => arg === '{model}' ? model : arg)
  const spec = {command, args}
  if (!args.includes('{prompt}')) spec.stdin = true
  if (args.includes('{images}')) spec.imageFlag = await ask('Image attachment flag', '', Boolean)
  return spec
}

async function saveConfig(config) {
  const summary = JSON.stringify(config, null, 2) + '\n'
  console.log('\n' + summary)
  const temp = '.gca.config-' + randomUUID() + '.tmp'
  try {
    await fs.writeFile(temp, summary, {flag: 'wx', mode: 0o600})
    await fs.rename(temp, 'gca.config.json')
  } finally { await fs.rm(temp, {force: true}) }
  console.log('Saved gca.config.json')
  return config
}

export async function configure(args) {
  const settings = [...budgets, ...timeouts]
  const names = [...roles, 'critic-isolation', ...[...settings, ...polishSettings].map(([, option]) => option)]
  const options = Object.fromEntries(names.map(name => [name, {type: 'string'}]))
  const {values} = parseArgs({args, options, strict: true, allowPositionals: false})
  const config = {}
  for (const role of roles) {
    const match = /^([^:]+)(?::(.+))?$/.exec(values[role] ?? '')
    if (!match || !presets.includes(match[1])) {
      throw Error('--' + role + ' requires HARNESS[:MODEL], with HARNESS one of ' + presets.join(', '))
    }
    config[role] = preset(match[1], role, match[2])
  }
  const isolation = values['critic-isolation'] ?? defaultIsolation(config.critic.command)
  if (!['bwrap', 'tmpdir'].includes(isolation)) throw Error('--critic-isolation must be bwrap or tmpdir')
  config.critic.isolation = isolation
  for (const [key, option, initial, limit] of settings) {
    const value = values[option] ?? String(initial)
    if (!validInteger(value, limit)) throw Error('--' + option + ' must be an integer from 0 to ' + limit)
    config[key] = Number(value)
  }
  for (const [key, option, , limit] of polishSettings) {
    const value = values[option]
    if (value === undefined) continue
    if (!validInteger(value, limit)) throw Error('--' + option + ' must be an integer from 0 to ' + limit)
    config.polish ??= {}
    config.polish[key] = Number(value)
  }
  return saveConfig(config)
}

export async function initConfig({offer = false} = {}) {
  const rl = createInterface({input: process.stdin, output: process.stdout, crlfDelay: Infinity})
  // One iterator buffers complete lines even when a pipe supplies all answers at once.
  const lines = rl[Symbol.asyncIterator]()
  async function ask(label, fallback = '', valid = () => true) {
    while (true) {
      process.stdout.write(label + (fallback ? ' [' + fallback + ']' : '') + '> ')
      const line = await lines.next()
      if (line.done) throw Error('Setup cancelled before saving.')
      const answer = line.value.trim() || fallback
      if (valid(answer)) return answer
      console.log('Invalid choice. ' + label)
    }
  }

  try {
    if (offer) {
      const yes = await ask('No local config. Run setup now? (y/n)', 'n', s => /^(y(es)?|no?)$/i.test(s))
      if (!/^y/i.test(yes)) throw Error(setupHint)
    }
    const detected = await detectClis()
    console.log('Available on PATH: ' + (presets.filter(name => detected[name]).join(', ') || 'none'))
    const config = {}
    const choices = [...presets, 'custom']
    for (const role of roles) {
      console.log('\n' + role)
      const name = await ask('Harness (' + choices.join('/') + ')', '', s => choices.includes(s))
      const label = name === 'dsh' ? 'Model slug or provider/model' : 'Model name or slug'
      const model = await ask(label + ' (Enter for CLI default)')
      const spec = name === 'custom' ? await customPreset(ask, model) : preset(name, role, model)
      if (role === 'critic') {
        spec.isolation = await ask('Isolation (bwrap/tmpdir)', defaultIsolation(name), s => ['bwrap', 'tmpdir'].includes(s))
      }
      config[role] = spec
    }
    for (const [key, , initial, max] of budgets) {
      config[key] = Number(await ask(key + ' (0..' + max + ')', String(initial), s => validInteger(s, max)))
    }
    for (const [key, , initial, max] of timeouts) {
      config[key] = Number(await ask(key + ' (ms, 0 disables)', String(initial), s => validInteger(s, max)))
    }
    return await saveConfig(config)
  } finally { rl.close() }
}
