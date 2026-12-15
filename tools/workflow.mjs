#!/usr/bin/env node
/**
 * Lightweight, resumable 3D web game workflow runner (Node.js built-ins only).
 * Supports Antigravity CLI (`agy`), Codex CLI (`codex`), and OpenCode CLI (`opencode`).
 */

import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = process.cwd();
const WORKFLOW_DIR = path.join(ROOT, '.workflow');
const STATE_PATH = path.join(WORKFLOW_DIR, 'state.json');
const TELEMETRY_PATH = path.join(WORKFLOW_DIR, 'telemetry.json');
const LOCK_PATH = path.join(WORKFLOW_DIR, '.lock');
const CONFIG_PATH = path.join(ROOT, 'workflow.config.json');
const EXAMPLE_CONFIG_PATH = path.join(ROOT, 'workflow.config.example.json');
const PROMPTS_DIR = path.join(ROOT, 'tools', 'prompts');
const DESIGN_FILE = 'DESIGN.md';
const INCREMENT_DESIGN = 'DESIGN.increment.md';
const FALLBACK_STAGES = ['S1', 'S2', 'S3', 'S4'];
const STAGE_HEADING_RE = /^#{2,4}\s+(?:Stage\s+)?[*`]*?(S\d+)\b/gm;

/**
 * Stage IDs are project data, not a fixed list. They are declared by headings
 * such as "### `S1` — ..." in DESIGN.md / DESIGN.increment.md.
 */
function parseStageIds(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const text = fs.readFileSync(filePath, 'utf8');
  return parseStageIdsFromText(text);
}

function parseStageIdsFromText(text) {
  const ids = [];
  for (const match of String(text || '').matchAll(STAGE_HEADING_RE)) {
    const id = match[1];
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

function getBaseStageIds() {
  return parseStageIds(path.join(ROOT, DESIGN_FILE));
}

function getIncrementStageIds() {
  return parseStageIds(path.join(ROOT, INCREMENT_DESIGN));
}

function getStageIds() {
  const ids = [...new Set([...getBaseStageIds(), ...getIncrementStageIds()])];
  return ids.length > 0 ? ids : [...FALLBACK_STAGES];
}

function isIncrementStage(stage) {
  return Boolean(stage) && getIncrementStageIds().includes(stage);
}

function stageNumber(stage) {
  return Number(String(stage || '').slice(1)) || 0;
}

function getNextIncrementStartNumber({ fresh = false } = {}) {
  const baseIds = getBaseStageIds();
  const incIds = fresh ? [] : getIncrementStageIds();
  const maxExisting = [...baseIds, ...incIds].reduce((max, id) => Math.max(max, stageNumber(id)), 0);
  if (maxExisting > 0) return maxExisting + 1;
  return FALLBACK_STAGES.length + 1;
}
const VALID_HARNESSES = new Set(['agy', 'codex', 'opencode']);
const NET_QUOTA_RE = /\b(ECONNREFUSED|ETIMEDOUT|ENOTFOUND)\b|rate\s*limit|usage\s*limit/i;
const MAX_CAPTURED_LOG_BYTES = 256 * 1024;

function appendBoundedTail(current, chunk, maxBytes = MAX_CAPTURED_LOG_BYTES) {
  const combined = current + chunk;
  if (Buffer.byteLength(combined, 'utf8') <= maxBytes) return combined;
  const buf = Buffer.from(combined, 'utf8');
  return buf.subarray(buf.length - maxBytes).toString('utf8');
}

const DEFAULT_CONFIG = {
  planner: { harness: 'agy', model: '', extraArgs: [] },
  builder: { harness: 'agy', model: '', extraArgs: [] },
  critic: { harness: 'agy', model: '', extraArgs: [] },
  maxGateRepairs: 2,
  maxReviewRepairs: 1,
  idleTimeoutMs: 600000,
  maxWallClockMs: 2700000,
};

const activeChildren = new Map();
let ownedLock = false;

function logInfo(prefix, msg) {
  process.stderr.write(`[${prefix}] ${msg}\n`);
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function computeDistDigest(distDir = path.join(ROOT, 'dist')) {
  if (!fs.existsSync(distDir)) return null;
  const files = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) files.push(full);
    }
  }
  walk(distDir);
  files.sort();
  const hash = crypto.createHash('sha256');
  for (const file of files) {
    hash.update(path.relative(distDir, file));
    hash.update('\0');
    hash.update(fs.readFileSync(file));
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 16);
}

function getGitMetadata() {
  try {
    const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    const porcelain = execFileSync('git', ['status', '--porcelain'], {
      cwd: ROOT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return { gitCommit: commit || null, gitDirty: porcelain.length > 0 };
  } catch {
    return { gitCommit: null, gitDirty: false };
  }
}

function loadConfig() {
  const fileConfig = fs.existsSync(CONFIG_PATH)
    ? readJsonSafe(CONFIG_PATH, {})
    : readJsonSafe(EXAMPLE_CONFIG_PATH, {});
  const cfg = {
    planner: { ...DEFAULT_CONFIG.planner, ...(fileConfig.planner || {}) },
    builder: { ...DEFAULT_CONFIG.builder, ...(fileConfig.builder || {}) },
    critic: { ...DEFAULT_CONFIG.critic, ...(fileConfig.critic || {}) },
    maxGateRepairs: Number.isFinite(fileConfig.maxGateRepairs) ? fileConfig.maxGateRepairs : DEFAULT_CONFIG.maxGateRepairs,
    maxReviewRepairs: Number.isFinite(fileConfig.maxReviewRepairs) ? fileConfig.maxReviewRepairs : DEFAULT_CONFIG.maxReviewRepairs,
    idleTimeoutMs: Number.isFinite(fileConfig.idleTimeoutMs) ? fileConfig.idleTimeoutMs : DEFAULT_CONFIG.idleTimeoutMs,
    maxWallClockMs: Number.isFinite(fileConfig.maxWallClockMs) ? fileConfig.maxWallClockMs : DEFAULT_CONFIG.maxWallClockMs,
  };
  for (const role of ['planner', 'builder', 'critic']) {
    if (!VALID_HARNESSES.has(cfg[role].harness)) {
      throw new Error(`Invalid harness for ${role}: "${cfg[role].harness}". Expected "agy", "codex", or "opencode".`);
    }
    if (!Array.isArray(cfg[role].extraArgs)) cfg[role].extraArgs = [];
    cfg[role].model = cfg[role].model ? String(cfg[role].model) : '';
  }
  return cfg;
}

function loadState() {
  return readJsonSafe(STATE_PATH, {
    version: 1,
    activeStage: null,
    checkpoint: null,
    builderSessionId: null,
    builderHarness: null,
    currentRound: 0,
    lastRoundDir: null,
    lastFixDir: null,
    fixCount: 0,
    gitCommit: null,
    gitDirty: false,
    distDigest: null,
    updatedAt: null,
  });
}

function saveState(patch) {
  const prev = loadState();
  const git = getGitMetadata();
  const next = {
    ...prev,
    ...patch,
    gitCommit: git.gitCommit,
    gitDirty: git.gitDirty,
    distDigest: computeDistDigest(),
    updatedAt: new Date().toISOString(),
  };
  writeJsonAtomic(STATE_PATH, next);
  return next;
}

function appendTelemetry(entry) {
  const list = readJsonSafe(TELEMETRY_PATH, []);
  const arr = Array.isArray(list) ? list : [];
  arr.push({
    timestamp: new Date().toISOString(),
    ...entry,
  });
  writeJsonAtomic(TELEMETRY_PATH, arr);
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
  } catch (err) {
    return err?.code === 'EPERM';
  }
  // On Linux containers without an init reaper, defunct zombies still respond to kill(pid, 0).
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const rparen = stat.lastIndexOf(')');
    if (rparen !== -1) {
      const stateChar = stat.slice(rparen + 2, rparen + 3);
      if (stateChar === 'Z' || stateChar === 'X') return false;
    }
  } catch {
    // Non-Linux or /proc unavailable.
  }
  return true;
}

function acquireLock(commandLabel) {
  fs.mkdirSync(WORKFLOW_DIR, { recursive: true });
  const payload = `${JSON.stringify({ pid: process.pid, command: commandLabel, startedAt: new Date().toISOString() }, null, 2)}\n`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(LOCK_PATH, 'wx');
      fs.writeFileSync(fd, payload, 'utf8');
      fs.closeSync(fd);
      ownedLock = true;
      return;
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      const existing = readJsonSafe(LOCK_PATH, null);
      if (existing && existing.pid && !isPidAlive(existing.pid)) {
        logInfo('workflow', `Removing stale lock from dead PID ${existing.pid}`);
        try {
          fs.unlinkSync(LOCK_PATH);
          continue;
        } catch {
          // Retry or fail below.
        }
      }
      const holder = existing ? `PID ${existing.pid} (${existing.command || 'unknown'}) since ${existing.startedAt}` : 'unknown process';
      throw new Error(`Workflow lock active (${LOCK_PATH}) held by ${holder}`);
    }
  }
}

function releaseLock() {
  if (!ownedLock) return;
  ownedLock = false;
  try {
    const existing = readJsonSafe(LOCK_PATH, null);
    if (!existing || existing.pid === process.pid) {
      fs.unlinkSync(LOCK_PATH);
    }
  } catch {
    // Ignore missing lock on cleanup.
  }
}

function killProcessGroup(pid, signal = 'SIGTERM') {
  if (!pid) return;
  try {
    if (process.platform !== 'win32') {
      process.kill(-pid, signal);
    } else {
      process.kill(pid, signal);
    }
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
      // Already exited.
    }
  }
}

async function terminateAllChildren() {
  const entries = Array.from(activeChildren.entries());
  for (const [pid] of entries) {
    killProcessGroup(pid, 'SIGTERM');
  }
  if (entries.length > 0) {
    await new Promise((r) => setTimeout(r, 300));
    for (const [pid] of entries) {
      if (isPidAlive(pid)) {
        killProcessGroup(pid, 'SIGKILL');
      }
    }
  }
  activeChildren.clear();
}

for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => {
    logInfo('workflow', `Received ${sig}; terminating child process groups...`);
    terminateAllChildren().finally(() => {
      releaseLock();
      process.exit(sig === 'SIGINT' ? 130 : 143);
    });
  });
}

function filterCodexResumeExtraArgs(extraArgs) {
  const out = [];
  const skipWithVal = new Set(['-s', '--sandbox', '-C', '--cd']);
  for (let i = 0; i < extraArgs.length; i++) {
    const arg = extraArgs[i];
    if (skipWithVal.has(arg)) {
      i++;
      continue;
    }
    if (arg.startsWith('--sandbox=') || arg.startsWith('--cd=')) {
      continue;
    }
    out.push(arg);
  }
  return out;
}

function hasCodexSandboxFlag(extraArgs) {
  return extraArgs.some(
    (a) =>
      a === '-s' ||
      a === '--sandbox' ||
      a.startsWith('--sandbox=') ||
      a === '--dangerously-bypass-approvals-and-sandbox' ||
      a === '--approve-for-me',
  );
}

/**
 * Construct CLI binary, arguments, and optional stdin prompt for `agy`, `codex`, or `opencode`.
 */
function buildCliCommand({ role, roleConfig, prompt, sessionId = null, images = [] }) {
  const harness = roleConfig.harness;
  const model = roleConfig.model ? String(roleConfig.model).trim() : '';
  const extraArgs = Array.isArray(roleConfig.extraArgs) ? roleConfig.extraArgs.map(String) : [];
  const imageList = Array.isArray(images) ? images.filter(Boolean) : [];

  if (harness === 'agy') {
    const args = ['--output-format', 'stream-json'];
    if (model) args.push('--model', model);
    if (sessionId) args.push('--resume', sessionId);
    args.push(...extraArgs);
    const fullPrompt =
      imageList.length > 0 && !prompt.includes('@')
        ? `${prompt.trim()}\n\nAttached image files to inspect directly:\n${imageList.map((f) => `@${f}`).join('\n')}\n`
        : prompt;
    args.push(`-p=${fullPrompt}`);
    return {
      bin: 'agy',
      args,
      stdinText: null,
      harness,
      model: model || '(default)',
      resumed: Boolean(sessionId),
    };
  }

  if (harness === 'codex') {
    if (sessionId) {
      const args = ['exec', 'resume'];
      if (model) args.push('-m', model);
      for (const img of imageList) {
        args.push('-i', img);
      }
      args.push('--json', '--skip-git-repo-check', ...filterCodexResumeExtraArgs(extraArgs), '--', sessionId, '-');
      return {
        bin: 'codex',
        args,
        stdinText: prompt,
        harness,
        model: model || '(default)',
        resumed: true,
      };
    }

    const args = ['exec'];
    if (model) args.push('-m', model);
    if (!hasCodexSandboxFlag(extraArgs)) {
      args.push('-s', role === 'critic' ? 'read-only' : 'workspace-write');
    }
    for (const img of imageList) {
      args.push('-i', img);
    }
    args.push('--json', '--skip-git-repo-check', ...extraArgs, '--', '-');
    return {
      bin: 'codex',
      args,
      stdinText: prompt,
      harness,
      model: model || '(default)',
      resumed: false,
    };
  }

  if (harness === 'opencode') {
    const args = ['run', '--format', 'json', '--auto'];
    if (model) args.push('--model', model);
    if (sessionId) {
      args.push('--session', sessionId);
    } else {
      // Keep scripted sessions out of the user's session list.
      args.push('--archived');
    }
    for (const img of imageList) {
      args.push('--file', img);
    }
    args.push(...extraArgs);
    args.push(prompt);
    return {
      bin: 'opencode',
      args,
      stdinText: null,
      harness,
      model: model || '(default)',
      resumed: Boolean(sessionId),
    };
  }

  throw new Error(`Unsupported harness: ${harness}`);
}

function findSessionIdInObject(obj) {
  if (!obj || typeof obj !== 'object') return null;
  for (const key of ['conversation_id', 'session_id', 'thread_id', 'conversationId', 'sessionId', 'sessionID', 'threadId']) {
    if (typeof obj[key] === 'string' && obj[key].trim()) {
      return obj[key].trim();
    }
  }
  for (const nested of ['init', 'result', 'session', 'data', 'metadata']) {
    if (obj[nested] && typeof obj[nested] === 'object') {
      const found = findSessionIdInObject(obj[nested]);
      if (found) return found;
    }
  }
  return null;
}

function extractTextFromContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : typeof part?.text === 'string' ? part.text : ''))
      .filter(Boolean)
      .join('');
  }
  return '';
}

function extractStreamEventInfo(obj) {
  if (!obj || typeof obj !== 'object') return { sessionId: null, text: '', textAppend: false, summary: '', isError: false };
  const sessionId = findSessionIdInObject(obj);
  let text = '';
  let textAppend = false;
  let summary = '';
  let isError = false;

  // Codex JSONL events
  if (obj.type === 'thread.started' && obj.thread_id) {
    summary = `thread started (${obj.thread_id})`;
  } else if (obj.type === 'item.completed' && obj.item) {
    if (obj.item.type === 'agent_message' && typeof obj.item.text === 'string') {
      text = obj.item.text;
      summary = `message: ${text.replace(/\s+/g, ' ').slice(0, 120)}`;
    } else if (obj.item.type === 'command_execution') {
      summary = `cmd: ${String(obj.item.command || '').slice(0, 100)}`;
    } else if (obj.item.type) {
      summary = `item: ${obj.item.type}`;
    }
  } else if (obj.type === 'error' || obj.type === 'turn.failed') {
    isError = true;
    const msg = obj.message || obj.error?.message || JSON.stringify(obj);
    summary = `error: ${String(msg).slice(0, 160)}`;
  }

  // OpenCode JSONL events (`opencode run --format json`)
  if (obj.type === 'text' && obj.part && typeof obj.part.text === 'string') {
    // OpenCode streams text deltas, so callers must append rather than overwrite.
    text = obj.part.text;
    textAppend = true;
    summary = `text: ${text.replace(/\s+/g, ' ').slice(0, 120)}`;
  } else if (obj.type === 'tool_use' && obj.part) {
    const toolName = obj.part.tool || obj.part.state?.title || 'tool';
    const status = obj.part.state?.status;
    summary = `tool: ${toolName}${status ? ` (${status})` : ''}`;
  } else if (obj.type === 'step_finish' && obj.part?.reason) {
    summary = `step finish (${obj.part.reason})`;
  }

  // AGY stream-json / json events
  if (!text) {
    if (typeof obj.response === 'string') text = obj.response;
    else if (typeof obj.result === 'string') text = obj.result;
    else if (obj.result && typeof obj.result === 'object') {
      text = extractTextFromContent(obj.result.response || obj.result.text || obj.result.content);
    } else if (obj.type === 'assistant' || obj.type === 'message' || obj.type === 'result') {
      text = extractTextFromContent(obj.text || obj.content || obj.message?.content);
    }
  }

  if (!summary) {
    if (obj.status === 'ERROR' || obj.error) {
      isError = true;
      summary = `error: ${String(obj.error?.message || obj.error || obj.message || 'unknown').slice(0, 160)}`;
    } else if (obj.tool_info?.name || obj.tool?.name || obj.name) {
      summary = `tool: ${obj.tool_info?.name || obj.tool?.name || obj.name}`;
    } else if (text) {
      summary = `output: ${text.replace(/\s+/g, ' ').slice(0, 120)}`;
    } else if (obj.type) {
      summary = `event: ${obj.type}`;
    }
  }

  return { sessionId, text, textAppend, summary, isError };
}

/**
 * Parse critic output into { pass, summary, issues } resiliently across Markdown fences.
 */
function parseCriticVerdict(rawText) {
  const trimmed = String(rawText || '').trim();
  const candidates = [];

  if (trimmed) candidates.push(trimmed);

  // Extract fenced code blocks.
  const fenceRe = /```(?:json)?\s*([\s\S]*?)```/gi;
  let m;
  while ((m = fenceRe.exec(trimmed)) !== null) {
    if (m[1]) candidates.push(m[1].trim());
  }

  // Scan balanced {...} objects from text (last object preferred).
  const braceObjects = [];
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] !== '{') continue;
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let j = i; j < trimmed.length; j++) {
      const ch = trimmed[j];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
      } else {
        if (ch === '"') inStr = true;
        else if (ch === '{') depth++;
        else if (ch === '}') {
          depth--;
          if (depth === 0) {
            braceObjects.push(trimmed.slice(i, j + 1));
            break;
          }
        }
      }
    }
  }
  for (let k = braceObjects.length - 1; k >= 0; k--) {
    candidates.push(braceObjects[k]);
  }

  for (const cand of candidates) {
    try {
      const parsed = JSON.parse(cand);
      if (parsed && typeof parsed === 'object' && typeof parsed.pass === 'boolean') {
        const summary = typeof parsed.summary === 'string' ? parsed.summary.trim() : '';
        let issues = Array.isArray(parsed.issues)
          ? parsed.issues.map((x) => String(x).trim()).filter(Boolean).slice(0, 3)
          : [];
        if (!parsed.pass && issues.length === 0) {
          issues = [summary || 'Critic failed without listing specific issues'];
        }
        return { pass: parsed.pass, summary, issues };
      }
    } catch {
      // Try next candidate.
    }
  }

  return {
    pass: false,
    summary: 'Critic response was not valid JSON verdict',
    issues: ['Critic output could not be parsed as { pass, summary, issues }'],
    parseError: true,
  };
}

/**
 * Spawn a child process in its own process group with idle/wall-clock timeouts,
 * 30s heartbeats, prefixed progress streaming, and 5-line network/quota fast-fail.
 */
function runManagedProcess({
  role,
  bin,
  args,
  cwd = ROOT,
  stdinText = null,
  idleTimeoutMs = 600000,
  maxWallClockMs = 2700000,
  parseStreamJson = false,
  heartbeatMs = 30000,
}) {
  return new Promise((resolve) => {
    const startTime = Date.now();
    let lastOutputAt = startTime;
    let sessionId = null;
    let lastAgentText = '';
    let rawStdout = '';
    let rawStderr = '';
    let stdoutBuf = '';
    let stderrBuf = '';
    let consecutiveNetErrors = 0;
    let terminationReason = null;
    let settled = false;

    const child = spawn(bin, args, {
      cwd,
      detached: process.platform !== 'win32',
      stdio: [stdinText !== null ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      env: process.env,
    });

    if (child.pid) {
      activeChildren.set(child.pid, { role, bin });
    }

    if (stdinText !== null && child.stdin) {
      child.stdin.write(stdinText);
      child.stdin.end();
    }

    let idleTimer = null;
    let wallTimer = null;
    let heartbeatTimer = null;

    const killSelf = (reason) => {
      if (!terminationReason) terminationReason = reason;
      if (child.pid) {
        killProcessGroup(child.pid, 'SIGTERM');
        const forceKill = setTimeout(() => {
          if (child.pid && isPidAlive(child.pid)) {
            killProcessGroup(child.pid, 'SIGKILL');
          }
        }, 1500);
        forceKill.unref();
      }
    };

    const resetIdleTimer = () => {
      lastOutputAt = Date.now();
      if (idleTimer) clearTimeout(idleTimer);
      if (idleTimeoutMs > 0) {
        idleTimer = setTimeout(() => {
          logInfo(role, `Idle timeout reached (${idleTimeoutMs}ms); terminating process group`);
          killSelf('idle_timeout');
        }, idleTimeoutMs);
        idleTimer.unref();
      }
    };

    resetIdleTimer();
    if (maxWallClockMs > 0) {
      wallTimer = setTimeout(() => {
        logInfo(role, `Wall-clock timeout reached (${maxWallClockMs}ms); terminating process group`);
        killSelf('wall_clock_timeout');
      }, maxWallClockMs);
      wallTimer.unref();
    }

    if (heartbeatMs > 0) {
      heartbeatTimer = setInterval(() => {
        const now = Date.now();
        const elapsedSec = Math.round((now - startTime) / 1000);
        const idleSec = Math.round((now - lastOutputAt) / 1000);
        logInfo(role, `heartbeat: elapsed=${elapsedSec}s idle=${idleSec}s`);
      }, heartbeatMs);
      heartbeatTimer.unref();
    }

    const inspectLineForNetError = (line, forceError = false) => {
      const clean = line.trim();
      if (!clean) return;
      if (NET_QUOTA_RE.test(clean)) {
        consecutiveNetErrors += 1;
        logInfo(role, `network/quota signal (${consecutiveNetErrors}/5): ${clean.slice(0, 140)}`);
        if (consecutiveNetErrors >= 5) {
          logInfo(role, '5+ consecutive network/quota errors detected; fast-failing');
          killSelf('network_or_quota_error');
        }
      } else if (!forceError) {
        consecutiveNetErrors = 0;
      }
    };

    const handleStdoutLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      if (parseStreamJson && trimmed.startsWith('{')) {
        try {
          const obj = JSON.parse(trimmed);
          const info = extractStreamEventInfo(obj);
          if (info.sessionId) sessionId = info.sessionId;
          if (info.text) {
            lastAgentText = info.textAppend ? appendBoundedTail(lastAgentText, info.text, 1024 * 1024) : info.text;
          }
          if (info.summary) logInfo(role, info.summary);
          inspectLineForNetError(info.isError ? info.summary : trimmed, info.isError);
          return;
        } catch {
          // Fall through as plain line.
        }
      }
      logInfo(role, trimmed.slice(0, 200));
      inspectLineForNetError(trimmed, false);
    };

    const handleStderrLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      logInfo(role, `stderr: ${trimmed.slice(0, 200)}`);
      inspectLineForNetError(trimmed, false);
    };

    child.stdout?.on('data', (chunk) => {
      resetIdleTimer();
      const s = chunk.toString();
      rawStdout = appendBoundedTail(rawStdout, s);
      stdoutBuf += s;
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() || '';
      for (const l of lines) handleStdoutLine(l);
    });

    child.stderr?.on('data', (chunk) => {
      resetIdleTimer();
      const s = chunk.toString();
      rawStderr = appendBoundedTail(rawStderr, s);
      stderrBuf += s;
      const lines = stderrBuf.split(/\r?\n/);
      stderrBuf = lines.pop() || '';
      for (const l of lines) handleStderrLine(l);
    });

    const finish = (exitCode, spawnErr = null) => {
      if (settled) return;
      settled = true;
      if (idleTimer) clearTimeout(idleTimer);
      if (wallTimer) clearTimeout(wallTimer);
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      if (child.pid) activeChildren.delete(child.pid);

      if (stdoutBuf.trim()) handleStdoutLine(stdoutBuf);
      if (stderrBuf.trim()) handleStderrLine(stderrBuf);

      const stdout = rawStdout;
      const stderr = rawStderr;
      const durationMs = Date.now() - startTime;

      if (!terminationReason) {
        if (spawnErr) terminationReason = 'spawn_error';
        else if (exitCode === 0) terminationReason = 'success';
        else terminationReason = 'nonzero_exit';
      }

      resolve({
        ok: exitCode === 0 && terminationReason === 'success',
        exitCode,
        terminationReason,
        durationMs,
        sessionId,
        finalText: lastAgentText || stdout.trim(),
        stdout,
        stderr,
        spawnError: spawnErr ? String(spawnErr.message || spawnErr) : null,
      });
    };

    child.on('error', (err) => finish(1, err));
    child.on('close', (code) => finish(code ?? 1, null));
  });
}

async function runAgent({ role, roleConfig, prompt, cwd = ROOT, sessionId = null, images = [], config }) {
  const cmd = buildCliCommand({ role, roleConfig, prompt, sessionId, images });
  logInfo(
    role,
    `Starting ${cmd.harness} (model=${cmd.model}${cmd.resumed ? `, resume=${sessionId}` : ', fresh'})`,
  );
  return runManagedProcess({
    role,
    bin: cmd.bin,
    args: cmd.args,
    cwd,
    stdinText: cmd.stdinText,
    idleTimeoutMs: config.idleTimeoutMs,
    maxWallClockMs: config.maxWallClockMs,
    parseStreamJson: true,
  });
}

async function runBuilderWithWarmSession({ prompt, state, config }) {
  const canResume =
    Boolean(state.builderSessionId) && state.builderHarness === config.builder.harness;

  if (canResume) {
    const res = await runAgent({
      role: 'builder',
      roleConfig: config.builder,
      prompt,
      cwd: ROOT,
      sessionId: state.builderSessionId,
      config,
    });
    if (res.ok) {
      const nextSessionId = res.sessionId || state.builderSessionId;
      saveState({ builderSessionId: nextSessionId, builderHarness: config.builder.harness });
      return { ...res, sessionId: nextSessionId };
    }
    if (res.terminationReason === 'network_or_quota_error' || res.terminationReason === 'wall_clock_timeout') {
      return res;
    }
    logInfo('builder', `Resume of session ${state.builderSessionId} failed (${res.terminationReason}); falling back to fresh session`);
  }

  const fresh = await runAgent({
    role: 'builder',
    roleConfig: config.builder,
    prompt,
    cwd: ROOT,
    sessionId: null,
    config,
  });
  if (fresh.sessionId) {
    saveState({ builderSessionId: fresh.sessionId, builderHarness: config.builder.harness });
  } else if (canResume) {
    saveState({ builderSessionId: null, builderHarness: config.builder.harness });
  }
  return fresh;
}

function npmBin() {
  return process.platform === 'win32' ? 'npm.cmd' : 'npm';
}

function tailText(text, maxLines = 60, maxChars = 4000) {
  const lines = String(text || '').trim().split(/\r?\n/);
  const sliced = lines.slice(-maxLines).join('\n');
  return sliced.length > maxChars ? sliced.slice(-maxChars) : sliced;
}

async function runGates(roundDir, config) {
  fs.mkdirSync(roundDir, { recursive: true });
  const gateResult = {
    roundDir: path.relative(ROOT, roundDir),
    typecheck: false,
    build: false,
    snap: false,
    errorText: '',
  };

  logInfo('gate', 'Running npm run typecheck');
  const tc = await runManagedProcess({
    role: 'gate',
    bin: npmBin(),
    args: ['run', 'typecheck'],
    cwd: ROOT,
    idleTimeoutMs: config.idleTimeoutMs,
    maxWallClockMs: config.maxWallClockMs,
  });
  gateResult.typecheck = tc.ok;
  if (!tc.ok) {
    gateResult.errorText = `Gate failed at \`npm run typecheck\` (exit ${tc.exitCode}, reason=${tc.terminationReason}):\n${tailText(`${tc.stdout}\n${tc.stderr}`)}`;
    return gateResult;
  }

  logInfo('gate', 'Running npm run build');
  const bld = await runManagedProcess({
    role: 'gate',
    bin: npmBin(),
    args: ['run', 'build'],
    cwd: ROOT,
    idleTimeoutMs: config.idleTimeoutMs,
    maxWallClockMs: config.maxWallClockMs,
  });
  gateResult.build = bld.ok;
  if (!bld.ok) {
    gateResult.errorText = `Gate failed at \`npm run build\` (exit ${bld.exitCode}, reason=${bld.terminationReason}):\n${tailText(`${bld.stdout}\n${bld.stderr}`)}`;
    return gateResult;
  }

  logInfo('gate', `Running node scripts/snap.mjs --out ${path.relative(ROOT, roundDir)}`);
  const snap = await runManagedProcess({
    role: 'gate',
    bin: process.execPath,
    args: [path.join(ROOT, 'scripts', 'snap.mjs'), '--out', roundDir],
    cwd: ROOT,
    idleTimeoutMs: config.idleTimeoutMs,
    maxWallClockMs: config.maxWallClockMs,
  });
  gateResult.snap = snap.ok;
  if (!snap.ok) {
    const snapJson = readJsonSafe(path.join(roundDir, 'snap.json'), null);
    const snapDetail = snapJson
      ? JSON.stringify({ canvas: snapJson.canvas, errors: snapJson.errors }, null, 2)
      : tailText(`${snap.stdout}\n${snap.stderr}`);
    gateResult.errorText = `Gate failed at \`node scripts/snap.mjs\` (exit ${snap.exitCode}, reason=${snap.terminationReason}):\n${snapDetail}`;
    return gateResult;
  }

  return gateResult;
}

function listReferenceFiles(refDir) {
  if (!fs.existsSync(refDir)) return [];
  const exts = new Set(['.png', '.jpg', '.jpeg', '.webp']);
  return fs
    .readdirSync(refDir, { withFileTypes: true })
    .filter((d) => d.isFile() && exts.has(path.extname(d.name).toLowerCase()))
    .map((d) => path.join(refDir, d.name))
    .sort();
}

/**
 * Build critic prompt and aligned image attachment list (screenshots first, reference photos second).
 */
function buildCriticContextSpec({ stage, promptTemplate, hasBrief, hasSnap, hasIncrement, presentShots, refPaths }) {
  const images = [...presentShots, ...refPaths];
  const prompt = [
    promptTemplate,
    '',
    `Stage under review: ${stage}`,
    '',
    'Rendered game screenshots (inspect in attachment order):',
    ...(presentShots.length > 0 ? presentShots.map((s) => `- @${s}`) : ['- (none)']),
    '',
    'Ground-truth reference photos:',
    ...(refPaths.length > 0 ? refPaths.map((r) => `- @${r}`) : ['- (none)']),
    '',
    'Supporting context files in your current working directory:',
    hasBrief ? '- GAME_BRIEF.md' : '',
    hasSnap ? '- snap.json' : '',
    hasIncrement ? `- ${INCREMENT_DESIGN}` : '',
  ]
    .filter((line) => line !== '')
    .join('\n');
  return { images, prompt };
}

/**
 * Decide next action from Critic result without ever routing parse/CLI failures to Builder.
 */
function decideCriticAction({ verdict, agentResult, parseRetries = 0, maxParseRetries = 1 }) {
  if (!agentResult.ok) {
    const reason =
      agentResult.terminationReason && agentResult.terminationReason !== 'success'
        ? agentResult.terminationReason
        : 'critic_error';
    return {
      action: 'abort',
      terminationReason: reason,
      errorMessage: `Critic aborted (${reason}, exit=${agentResult.exitCode})`,
    };
  }
  if (verdict.parseError) {
    if (parseRetries < maxParseRetries) {
      return { action: 'retry_critic', terminationReason: null, errorMessage: null };
    }
    return {
      action: 'abort',
      terminationReason: 'critic_parse_error',
      errorMessage: `Critic returned malformed JSON verdict after ${parseRetries + 1} attempt(s): ${verdict.summary}`,
    };
  }
  if (verdict.pass) {
    return { action: 'pass', terminationReason: 'success', errorMessage: null };
  }
  return { action: 'repair', terminationReason: null, errorMessage: null };
}

async function runVisualCritic(stage, roundDir, config) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `workflow-critic-${stage}-`));
  try {
    const briefSrc = path.join(ROOT, 'docs', 'GAME_BRIEF.md');
    const hasBrief = fs.existsSync(briefSrc);
    if (hasBrief) {
      fs.copyFileSync(briefSrc, path.join(tmpDir, 'GAME_BRIEF.md'));
    }

    const snapSrc = path.join(roundDir, 'snap.json');
    const hasSnap = fs.existsSync(snapSrc);
    if (hasSnap) {
      fs.copyFileSync(snapSrc, path.join(tmpDir, 'snap.json'));
    }

    const incrementSrc = path.join(ROOT, INCREMENT_DESIGN);
    const hasIncrement = isIncrementStage(stage) && fs.existsSync(incrementSrc);
    if (hasIncrement) {
      fs.copyFileSync(incrementSrc, path.join(tmpDir, INCREMENT_DESIGN));
    }

    // 1. Copy rendered screenshots first so -i attachment order matches prompt sections.
    const shotNames = ['01_launch.png', '02_move.png', '03_interact.png'];
    const presentShots = [];
    for (const name of shotNames) {
      const src = path.join(roundDir, name);
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, path.join(tmpDir, name));
        presentShots.push(name);
      }
    }

    // 2. Copy ground-truth reference photos second.
    const refPaths = [];
    const refImages = listReferenceFiles(path.join(ROOT, 'docs', 'references'));
    if (refImages.length > 0) {
      fs.mkdirSync(path.join(tmpDir, 'references'), { recursive: true });
      for (const img of refImages) {
        const rel = path.join('references', path.basename(img));
        fs.copyFileSync(img, path.join(tmpDir, rel));
        refPaths.push(rel);
      }
    }

    const promptTemplate = fs.readFileSync(path.join(PROMPTS_DIR, 'review.md'), 'utf8').trim();
    const { images: copiedImages, prompt: criticPrompt } = buildCriticContextSpec({
      stage,
      promptTemplate,
      hasBrief,
      hasSnap,
      hasIncrement,
      presentShots,
      refPaths,
    });

    const res = await runAgent({
      role: 'critic',
      roleConfig: config.critic,
      prompt: criticPrompt,
      cwd: tmpDir,
      sessionId: null,
      images: copiedImages,
      config,
    });

    const verdict = res.ok
      ? parseCriticVerdict(res.finalText)
      : {
          pass: false,
          summary: `Critic process failed (${res.terminationReason})`,
          issues: [`Critic CLI exited with code ${res.exitCode} (${res.terminationReason})`],
          processError: true,
        };

    writeJsonAtomic(path.join(roundDir, 'review.json'), verdict);
    return { verdict, agentResult: res };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function readPrompt(name) {
  return fs.readFileSync(path.join(PROMPTS_DIR, name), 'utf8').trim();
}

function incrementContextLines(stage) {
  const hasIncrement = isIncrementStage(stage) || (!stage && getIncrementStageIds().length > 0);
  if (!hasIncrement) return [];
  const stageNum = stage ? stageNumber(stage) : 0;
  const priorStages = getStageIds().filter((id) => (stageNum > 0 ? stageNumber(id) < stageNum : true));
  const priorLabel = priorStages.length > 0 ? priorStages.join(', ') : 'existing';
  return [
    '',
    `Increment design: read ${INCREMENT_DESIGN} (base game design: ${DESIGN_FILE}).`,
    `This is an incremental addition on top of the existing ${priorLabel} build; do not regress existing systems.`,
  ];
}

function buildStagePrompt(stage, designExists) {
  const base = readPrompt('build.md');
  const increment = isIncrementStage(stage);
  const designName = increment ? INCREMENT_DESIGN : 'DESIGN.md';
  return [
    base,
    ...incrementContextLines(stage),
    '',
    `Task: Implement ${increment ? 'increment stage' : 'stage'} ${stage}${designExists || increment ? ` as defined in ${designName}` : ''}.`,
    'Keep changes focused on this stage and verify `npm run typecheck` and `npm run build` pass.',
  ].join('\n');
}

function buildGateRepairPrompt(stage, gateError) {
  const base = readPrompt('build.md');
  return [
    base,
    ...incrementContextLines(stage),
    '',
    `Task: Fix the verification gate failure for stage ${stage}.`,
    '',
    'Exact gate error:',
    gateError,
  ].join('\n');
}

function buildReviewRepairPrompt(stage, verdict, roundDir) {
  const base = readPrompt('build.md');
  const relDir = path.relative(ROOT, roundDir);
  return [
    base,
    ...incrementContextLines(stage),
    '',
    `Task: Fix the visual/functional critic issues reported for stage ${stage}.`,
    `Screenshots inspected by critic are in ${relDir}/ (01_launch.png, 02_move.png, 03_interact.png).`,
    `Critic summary: ${verdict.summary}`,
    'Reported issues:',
    ...verdict.issues.map((iss, idx) => `${idx + 1}. ${iss}`),
  ].join('\n');
}

async function cmdConfigure(args) {
  const roleValues = {};
  const overrides = {};
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag === '--planner' && args[i + 1]) roleValues.planner = args[++i];
    else if (flag === '--builder' && args[i + 1]) roleValues.builder = args[++i];
    else if (flag === '--critic' && args[i + 1]) roleValues.critic = args[++i];
    else if (flag === '--max-gate-repairs' && args[i + 1]) overrides.maxGateRepairs = Number(args[++i]);
    else if (flag === '--max-review-repairs' && args[i + 1]) overrides.maxReviewRepairs = Number(args[++i]);
    else if (flag === '--idle-timeout-ms' && args[i + 1]) overrides.idleTimeoutMs = Number(args[++i]);
    else if (flag === '--max-wall-clock-ms' && args[i + 1]) overrides.maxWallClockMs = Number(args[++i]);
    else throw new Error(`Unknown or incomplete configure flag: ${flag}`);
  }

  const base = loadConfig();
  for (const role of ['planner', 'builder', 'critic']) {
    const spec = roleValues[role];
    if (!spec) continue;
    const colonIdx = spec.indexOf(':');
    const harness = (colonIdx === -1 ? spec : spec.slice(0, colonIdx)).trim();
    const model = colonIdx === -1 ? '' : spec.slice(colonIdx + 1).trim();
    if (!VALID_HARNESSES.has(harness)) {
      throw new Error(`Invalid harness "${harness}" for --${role}. Must be "agy", "codex", or "opencode".`);
    }
    base[role] = { harness, model, extraArgs: base[role].extraArgs || [] };
  }
  Object.assign(base, overrides);
  writeJsonAtomic(CONFIG_PATH, base);
  console.log(`Wrote ${path.relative(ROOT, CONFIG_PATH)}:`);
  console.log(JSON.stringify(base, null, 2));
}

async function cmdPlan() {
  const config = loadConfig();
  const startedAt = Date.now();
  acquireLock('plan');
  let terminationReason = 'error';
  try {
    saveState({ activeStage: 'plan', checkpoint: null, currentRound: 0, lastRoundDir: null });
    const basePrompt = readPrompt('plan.md');
    const refImages = listReferenceFiles(path.join(ROOT, 'docs', 'references')).map((p) => path.relative(ROOT, p));
    const hasManifest = fs.existsSync(path.join(ROOT, 'public', 'models', 'manifest.json'));
    const prompt = [
      basePrompt,
      '',
      'Available project inputs:',
      '- docs/GAME_BRIEF.md',
      hasManifest ? '- public/models/manifest.json' : '',
      ...refImages.map((r) => `- @${r}`),
    ]
      .filter(Boolean)
      .join('\n');

    const res = await runAgent({
      role: 'planner',
      roleConfig: config.planner,
      prompt,
      cwd: ROOT,
      sessionId: null,
      images: refImages,
      config,
    });

    terminationReason = res.terminationReason;
    if (!res.ok) {
      throw new Error(`Planner failed (${res.terminationReason}, exit=${res.exitCode})`);
    }
    const designPath = path.join(ROOT, 'DESIGN.md');
    if (!fs.existsSync(designPath) || !fs.readFileSync(designPath, 'utf8').trim()) {
      throw new Error('Planner completed but DESIGN.md was not created or is empty');
    }

    saveState({ activeStage: 'plan', checkpoint: 'planned' });
    logInfo('workflow', 'Plan complete: DESIGN.md generated (checkpoint=planned)');
  } finally {
    appendTelemetry({
      command: 'plan',
      stage: 'plan',
      cli: config.planner.harness,
      model: config.planner.model || '(default)',
      durationMs: Date.now() - startedAt,
      gateResults: [],
      criticVerdict: null,
      terminationReason,
    });
    releaseLock();
  }
}

async function cmdPlanIncrement(incrementDoc, { fresh = false } = {}) {
  const config = loadConfig();
  const startedAt = Date.now();
  const incrementPath = path.resolve(ROOT, incrementDoc);
  if (!fs.existsSync(incrementPath)) {
    throw new Error(`Increment requirement not found: ${incrementDoc}`);
  }
  const baseDesignPath = path.join(ROOT, DESIGN_FILE);
  if (!fs.existsSync(baseDesignPath) || !fs.readFileSync(baseDesignPath, 'utf8').trim()) {
    throw new Error(`Base ${DESIGN_FILE} is missing or empty; cannot plan an increment`);
  }

  const incrementDesignPath = path.join(ROOT, INCREMENT_DESIGN);
  const hadExistingIncrement = fs.existsSync(incrementDesignPath) && fs.readFileSync(incrementDesignPath, 'utf8').trim().length > 0;
  const prevIncrementText = hadExistingIncrement ? fs.readFileSync(incrementDesignPath, 'utf8') : '';
  const prevIncrementIds = fresh ? [] : parseStageIdsFromText(prevIncrementText);
  const baseIds = getBaseStageIds();
  const existingIds = [...new Set([...baseIds, ...prevIncrementIds])];
  const existingSet = new Set(existingIds);
  const nextStartNum = getNextIncrementStartNumber({ fresh });
  const nextStartStage = `S${nextStartNum}`;
  const relDoc = path.relative(ROOT, incrementPath);

  acquireLock('plan-increment');
  let terminationReason = 'error';
  try {
    saveState({
      activeStage: 'plan-increment',
      checkpoint: null,
      currentRound: 0,
      lastRoundDir: null,
      pendingIncrementDoc: relDoc,
      pendingIncrementFresh: fresh,
    });

    const basePrompt = readPrompt('plan-increment.md');
    const refImages = listReferenceFiles(path.join(ROOT, 'docs', 'references')).map((p) =>
      path.relative(ROOT, p),
    );
    const hasManifest = fs.existsSync(path.join(ROOT, 'public', 'models', 'manifest.json'));
    const appendMode = !fresh && prevIncrementIds.length > 0;

    const prompt = [
      basePrompt,
      '',
      'Increment requirement:',
      `- ${relDoc}`,
      '',
      'Stage numbering & file mode:',
      `- Start numbering the new increment stages at \`${nextStartStage}\` (use headings like \`### \\\`${nextStartStage}\\\` — <Stage Title>\`).`,
      appendMode
        ? `- ${INCREMENT_DESIGN} already exists and defines ${prevIncrementIds.join(', ')}. APPEND a new increment section for \`${nextStartStage}\` onward to ${INCREMENT_DESIGN} without removing or altering existing stages.`
        : `- Create or overwrite ${INCREMENT_DESIGN} with the new increment stages starting at \`${nextStartStage}\`.`,
      '',
      'Available project inputs:',
      `- ${DESIGN_FILE}`,
      appendMode ? `- ${INCREMENT_DESIGN}` : '',
      '- docs/GAME_BRIEF.md',
      hasManifest ? '- public/models/manifest.json' : '',
      ...refImages.map((r) => `- @${r}`),
    ]
      .filter(Boolean)
      .join('\n');

    const res = await runAgent({
      role: 'planner',
      roleConfig: config.planner,
      prompt,
      cwd: ROOT,
      sessionId: null,
      images: refImages,
      config,
    });

    terminationReason = res.terminationReason;
    if (!res.ok) {
      throw new Error(`Increment planner failed (${res.terminationReason}, exit=${res.exitCode})`);
    }
    if (
      !fs.existsSync(incrementDesignPath) ||
      !fs.readFileSync(incrementDesignPath, 'utf8').trim()
    ) {
      throw new Error(`Planner completed but ${INCREMENT_DESIGN} was not created or is empty`);
    }

    let designText = fs.readFileSync(incrementDesignPath, 'utf8');
    let afterIds = parseStageIdsFromText(designText);
    const newStageIds = afterIds.filter((id) => !existingSet.has(id) && stageNumber(id) >= nextStartNum);
    if (newStageIds.length === 0) {
      throw new Error(
        `Increment design must define at least one new stage starting at ${nextStartStage} (e.g. "### \\\`${nextStartStage}\\\` — ...")`,
      );
    }

    // Guard against accidental overwrite when appending a subsequent increment round.
    if (appendMode) {
      const missingPrev = prevIncrementIds.filter((id) => !afterIds.includes(id));
      if (missingPrev.length > 0) {
        designText = `${prevIncrementText.trimEnd()}\n\n${designText.trimStart()}`;
        fs.writeFileSync(incrementDesignPath, designText, 'utf8');
        afterIds = parseStageIdsFromText(designText);
      }
    }

    saveState({
      activeStage: newStageIds[0],
      checkpoint: null,
      currentRound: 1,
      lastRoundDir: null,
      builderSessionId: null,
      builderHarness: null,
      incrementDoc: relDoc,
      incrementDesign: INCREMENT_DESIGN,
      incrementStages: afterIds,
      pendingIncrementDoc: null,
      pendingIncrementFresh: false,
    });
    terminationReason = 'success';
    logInfo(
      'workflow',
      `Increment plan complete: ${INCREMENT_DESIGN} updated with ${newStageIds.join(', ')}; next stage ${newStageIds[0]}`,
    );
  } catch (err) {
    if (hadExistingIncrement) {
      fs.writeFileSync(incrementDesignPath, prevIncrementText, 'utf8');
    }
    throw err;
  } finally {
    appendTelemetry({
      command: 'plan',
      stage: 'increment-plan',
      cli: config.planner.harness,
      model: config.planner.model || '(default)',
      durationMs: Date.now() - startedAt,
      gateResults: [],
      criticVerdict: null,
      terminationReason,
    });
    releaseLock();
  }
}

/**
 * Determine which phase `resume` should enter for a persisted state object.
 */
function resolveResumePlan(state, validStages = getStageIds()) {
  if (!state || !state.activeStage) {
    return { action: 'none', reason: 'No active stage in .workflow/state.json' };
  }
  if (state.activeStage === 'plan') {
    if (state.checkpoint === 'planned') {
      return { action: 'done', stage: 'plan', reason: 'Planning already completed (checkpoint=planned)' };
    }
    return { action: 'plan', stage: 'plan', reason: 'Interrupted during planning; re-running plan' };
  }
  if (state.activeStage === 'plan-increment') {
    const doc = state.pendingIncrementDoc || state.incrementDoc;
    if (!doc) {
      return { action: 'none', reason: 'Interrupted during plan-increment, but incrementDoc is missing in state.json' };
    }
    return {
      action: 'plan-increment',
      stage: 'plan-increment',
      incrementDoc: doc,
      fresh: Boolean(state.pendingIncrementFresh),
      reason: `Interrupted during increment planning; re-running plan --increment ${doc}`,
    };
  }
  if (!validStages.includes(state.activeStage)) {
    return { action: 'none', reason: `Unrecognized activeStage: ${state.activeStage}` };
  }
  if (state.checkpoint === 'reviewed') {
    return { action: 'done', stage: state.activeStage, reason: `Stage ${state.activeStage} already reviewed` };
  }
  if (state.checkpoint === 'verified' && state.lastRoundDir) {
    return { action: 'step', stage: state.activeStage, startPhase: 'review', round: state.currentRound || 1 };
  }
  if (state.checkpoint === 'built') {
    return { action: 'step', stage: state.activeStage, startPhase: 'gates', round: Math.max(1, state.currentRound || 1) };
  }
  return { action: 'step', stage: state.activeStage, startPhase: 'build', round: 1 };
}

async function executeStage(stage, { startPhase = 'build', initialRound = 1, commandName = 'step' } = {}) {
  const validStages = getStageIds();
  if (!validStages.includes(stage)) {
    throw new Error(
      `Invalid stage "${stage}". Expected one of: ${validStages.join(', ')}`,
    );
  }
  const config = loadConfig();
  const startedAt = Date.now();
  const gateResults = [];
  let criticVerdict = null;
  let terminationReason = 'error';

  acquireLock(`${commandName}:${stage}`);
  try {
    let state = loadState();
    const designExists = fs.existsSync(path.join(ROOT, 'DESIGN.md'));
    if (isIncrementStage(stage) && !fs.existsSync(path.join(ROOT, INCREMENT_DESIGN))) {
      throw new Error(
        `Increment design ${INCREMENT_DESIGN} is missing. Run "node tools/workflow.mjs plan --increment <path>" first.`,
      );
    }
    let round = initialRound;
    let gateRepairs = 0;
    let reviewRepairs = 0;
    let phase = startPhase;

    if (phase === 'build') {
      saveState({ activeStage: stage, checkpoint: state.activeStage === stage ? state.checkpoint : null, currentRound: round });
      state = loadState();
      const res = await runBuilderWithWarmSession({
        prompt: buildStagePrompt(stage, designExists),
        state,
        config,
      });
      if (!res.ok) {
        terminationReason = res.terminationReason;
        throw new Error(`Builder failed on ${stage} (${res.terminationReason})`);
      }
      state = saveState({ activeStage: stage, checkpoint: 'built', currentRound: round });
      phase = 'gates';
    }

    while (true) {
      let roundDir =
        phase === 'review' && state.lastRoundDir
          ? path.resolve(ROOT, state.lastRoundDir)
          : path.join(WORKFLOW_DIR, 'runs', stage, `round_${round}`);

      if (phase === 'gates') {
        saveState({ activeStage: stage, currentRound: round, lastRoundDir: path.relative(ROOT, roundDir) });
        const gate = await runGates(roundDir, config);
        gateResults.push({
          round,
          typecheck: gate.typecheck,
          build: gate.build,
          snap: gate.snap,
          error: gate.errorText || null,
        });

        if (!gate.typecheck || !gate.build || !gate.snap) {
          if (gateRepairs >= config.maxGateRepairs) {
            terminationReason = 'gate_failed';
            throw new Error(`Gates failed after ${gateRepairs} repair(s):\n${gate.errorText}`);
          }
          gateRepairs += 1;
          logInfo('workflow', `Gate failed; invoking Builder repair ${gateRepairs}/${config.maxGateRepairs}`);
          state = loadState();
          const repairRes = await runBuilderWithWarmSession({
            prompt: buildGateRepairPrompt(stage, gate.errorText),
            state,
            config,
          });
          if (!repairRes.ok) {
            terminationReason = repairRes.terminationReason;
            throw new Error(`Builder gate-repair failed (${repairRes.terminationReason})`);
          }
          round += 1;
          state = saveState({ activeStage: stage, checkpoint: 'built', currentRound: round });
          continue;
        }

        state = saveState({
          activeStage: stage,
          checkpoint: 'verified',
          currentRound: round,
          lastRoundDir: path.relative(ROOT, roundDir),
        });
        phase = 'review';
      }

      if (phase === 'review') {
        let parseRetries = 0;
        let decision;
        let verdict;
        while (true) {
          const out = await runVisualCritic(stage, roundDir, config);
          verdict = out.verdict;
          criticVerdict = verdict;
          decision = decideCriticAction({
            verdict,
            agentResult: out.agentResult,
            parseRetries,
            maxParseRetries: 1,
          });
          if (decision.action === 'retry_critic') {
            parseRetries += 1;
            logInfo('workflow', `Critic verdict parse failed; retrying Critic (${parseRetries}/1) without invoking Builder`);
            continue;
          }
          break;
        }

        if (decision.action === 'abort') {
          terminationReason = decision.terminationReason;
          throw new Error(decision.errorMessage);
        }

        if (decision.action === 'pass') {
          saveState({
            activeStage: stage,
            checkpoint: 'reviewed',
            currentRound: round,
            lastRoundDir: path.relative(ROOT, roundDir),
          });
          terminationReason = 'success';
          logInfo('workflow', `Stage ${stage} PASSED visual review (${path.relative(ROOT, roundDir)})`);
          console.log(`\nStage ${stage} complete!`);
          console.log(`- Summary: ${verdict.summary}`);
          console.log(`- Screenshots: ${path.relative(ROOT, roundDir)}/{01_launch.png,02_move.png,03_interact.png}`);
          console.log(`- Playtest with: npm run dev`);
          return;
        }

        if (reviewRepairs >= config.maxReviewRepairs) {
          terminationReason = 'review_failed';
          throw new Error(
            `Visual review failed after ${reviewRepairs} repair(s): ${verdict.summary}\nIssues:\n- ${verdict.issues.join('\n- ')}`,
          );
        }

        reviewRepairs += 1;
        logInfo('workflow', `Critic rejected (${verdict.issues.length} issue(s)); Builder repair ${reviewRepairs}/${config.maxReviewRepairs}`);
        state = loadState();
        const repairRes = await runBuilderWithWarmSession({
          prompt: buildReviewRepairPrompt(stage, verdict, roundDir),
          state,
          config,
        });
        if (!repairRes.ok) {
          terminationReason = repairRes.terminationReason;
          throw new Error(`Builder review-repair failed (${repairRes.terminationReason})`);
        }
        round += 1;
        state = saveState({ activeStage: stage, checkpoint: 'built', currentRound: round });
        phase = 'gates';
      }
    }
  } finally {
    appendTelemetry({
      command: commandName,
      stage,
      cli: `builder:${config.builder.harness},critic:${config.critic.harness}`,
      model: `builder:${config.builder.model || 'default'},critic:${config.critic.model || 'default'}`,
      durationMs: Date.now() - startedAt,
      gateResults,
      criticVerdict,
      terminationReason,
    });
    releaseLock();
  }
}

async function cmdFix(note) {
  if (!note || !note.trim()) {
    throw new Error('Usage: node tools/workflow.mjs fix "<human playtest note>"');
  }
  const config = loadConfig();
  const startedAt = Date.now();
  const gateResults = [];
  let terminationReason = 'error';
  let stageLabel = 'fix';

  acquireLock('fix');
  try {
    let state = loadState();
    const fixIndex = (state.fixCount || 0) + 1;
    stageLabel = `fix_${fixIndex}`;
    const fixDir = path.join(WORKFLOW_DIR, 'runs', stageLabel);

    const prompt = [
      readPrompt('build.md'),
      ...incrementContextLines(isIncrementStage(state.activeStage) ? state.activeStage : null),
      '',
      'Task: Address the following human playtest feedback cleanly without regressing existing mechanics:',
      note.trim(),
    ].join('\n');

    const res = await runBuilderWithWarmSession({ prompt, state, config });
    if (!res.ok) {
      terminationReason = res.terminationReason;
      throw new Error(`Builder fix failed (${res.terminationReason})`);
    }

    let gateRepairs = 0;
    while (true) {
      const gate = await runGates(fixDir, config);
      gateResults.push({
        round: gateRepairs + 1,
        typecheck: gate.typecheck,
        build: gate.build,
        snap: gate.snap,
        error: gate.errorText || null,
      });

      if (gate.typecheck && gate.build && gate.snap) {
        break;
      }

      if (gateRepairs >= config.maxGateRepairs) {
        saveState({
          fixCount: fixIndex,
          lastFixDir: path.relative(ROOT, fixDir),
        });
        terminationReason = 'gate_failed';
        throw new Error(`Fix verification failed after ${gateRepairs} repair(s):\n${gate.errorText}`);
      }

      gateRepairs += 1;
      logInfo('workflow', `Fix gate failed; invoking Builder repair ${gateRepairs}/${config.maxGateRepairs}`);
      state = loadState();
      const repairRes = await runBuilderWithWarmSession({
        prompt: buildGateRepairPrompt(stageLabel, gate.errorText),
        state,
        config,
      });
      if (!repairRes.ok) {
        terminationReason = repairRes.terminationReason;
        throw new Error(`Builder fix gate-repair failed (${repairRes.terminationReason})`);
      }
    }

    saveState({
      fixCount: fixIndex,
      lastFixDir: path.relative(ROOT, fixDir),
    });

    terminationReason = 'success';
    console.log(`\nFix #${fixIndex} verified!`);
    console.log(`- Results: ${path.relative(ROOT, path.join(fixDir, 'snap.json'))}`);
    console.log(`- Screenshots: ${path.relative(ROOT, fixDir)}/{01_launch.png,02_move.png,03_interact.png}`);
  } finally {
    appendTelemetry({
      command: 'fix',
      stage: stageLabel,
      cli: config.builder.harness,
      model: config.builder.model || '(default)',
      durationMs: Date.now() - startedAt,
      gateResults,
      criticVerdict: null,
      terminationReason,
    });
    releaseLock();
  }
}

function cmdStatus() {
  const state = loadState();
  const lock = readJsonSafe(LOCK_PATH, null);
  const telemetry = readJsonSafe(TELEMETRY_PATH, []);
  const lockAlive = lock && lock.pid ? isPidAlive(lock.pid) : false;

  console.log('=== Workflow Status ===');
  console.log(`Active stage     : ${state.activeStage || '(none)'}`);
  console.log(`Last checkpoint  : ${state.checkpoint || '(none)'}`);
  console.log(`Builder session  : ${state.builderSessionId || '(none)'} (${state.builderHarness || 'n/a'})`);
  console.log(`Current round    : ${state.currentRound || 0}`);
  console.log(`Last round dir   : ${state.lastRoundDir || '(none)'}`);
  if (state.incrementDesign) {
    console.log(`Increment        : ${state.incrementDesign} (${state.incrementDoc || 'doc n/a'})`);
  }
  console.log(`Git              : ${state.gitCommit || 'n/a'}${state.gitDirty ? ' (dirty)' : ''}`);
  console.log(`Dist digest      : ${state.distDigest || '(no dist)'}`);
  console.log(
    `Lock             : ${
      lock ? `LOCKED by PID ${lock.pid} (${lockAlive ? 'alive' : 'stale'}, cmd=${lock.command})` : 'unlocked'
    }`,
  );

  const recent = Array.isArray(telemetry) ? telemetry.slice(-5) : [];
  console.log(`Recent telemetry : ${recent.length} of ${Array.isArray(telemetry) ? telemetry.length : 0} entries`);
  for (const item of recent) {
    const verdict = item.criticVerdict ? (item.criticVerdict.pass ? 'critic=PASS' : 'critic=FAIL') : 'critic=n/a';
    console.log(
      `  - ${item.timestamp} | ${item.command} ${item.stage} | ${item.cli} | ${Math.round((item.durationMs || 0) / 1000)}s | ${verdict} | ${item.terminationReason}`,
    );
  }
}

async function cmdStop(lockPath = LOCK_PATH) {
  if (!fs.existsSync(lockPath)) {
    console.log('No active workflow run (lock not found).');
    return { status: 'not_running' };
  }
  const lock = readJsonSafe(lockPath, null);
  const pid = lock && Number.isInteger(lock.pid) ? lock.pid : null;
  if (!pid) {
    fs.rmSync(lockPath, { force: true });
    console.log('Removed invalid workflow lock file.');
    return { status: 'cleaned_invalid' };
  }
  if (!isPidAlive(pid)) {
    fs.rmSync(lockPath, { force: true });
    console.log(`Removed stale lock from dead PID ${pid} (${lock.command || 'unknown'}).`);
    return { status: 'cleaned_stale', pid };
  }
  if (pid === process.pid) {
    throw new Error('Refusing to stop current process.');
  }

  logInfo('workflow', `Sending SIGTERM to active runner PID ${pid} (${lock.command || 'unknown'})...`);
  try {
    process.kill(pid, 'SIGTERM');
  } catch (err) {
    if (err?.code === 'ESRCH') {
      fs.rmSync(lockPath, { force: true });
      console.log(`Removed stale lock from dead PID ${pid}.`);
      return { status: 'cleaned_stale', pid };
    }
    throw err;
  }

  const deadline = Date.now() + 2000;
  while (Date.now() < deadline && isPidAlive(pid)) {
    await new Promise((r) => setTimeout(r, 100));
  }

  let forced = false;
  if (isPidAlive(pid)) {
    forced = true;
    logInfo('workflow', `Runner PID ${pid} still alive after 2s; sending SIGKILL...`);
    try {
      process.kill(pid, 'SIGKILL');
    } catch (err) {
      if (err?.code !== 'ESRCH') throw err;
    }
    const killDeadline = Date.now() + 500;
    while (Date.now() < killDeadline && isPidAlive(pid)) {
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  const remaining = readJsonSafe(lockPath, null);
  if (remaining && remaining.pid === pid) {
    fs.rmSync(lockPath, { force: true });
  }
  console.log(`Stopped workflow runner PID ${pid}${forced ? ' (SIGKILL)' : ' (SIGTERM)'}.`);
  return { status: forced ? 'killed' : 'terminated', pid };
}

async function cmdResume() {
  const state = loadState();
  const plan = resolveResumePlan(state);
  logInfo('workflow', `Resume plan: ${JSON.stringify(plan)}`);
  if (plan.action === 'none') {
    throw new Error(plan.reason);
  }
  if (plan.action === 'done') {
    console.log(plan.reason);
    return;
  }
  if (plan.action === 'plan') {
    await cmdPlan();
    return;
  }
  if (plan.action === 'plan-increment') {
    await cmdPlanIncrement(plan.incrementDoc, { fresh: plan.fresh });
    return;
  }
  await executeStage(plan.stage, {
    startPhase: plan.startPhase,
    initialRound: plan.round,
    commandName: 'resume',
  });
}

async function cmdDryRun() {
  console.log('=== Workflow --dry-run Verification ===');

  // 1. CLI command construction for codex, agy, and opencode (fresh + session resume + critic images).
  const agyFresh = buildCliCommand({
    role: 'builder',
    roleConfig: { harness: 'agy', model: 'gemini-test', extraArgs: [] },
    prompt: 'Implement S1',
  });
  assert.equal(agyFresh.bin, 'agy');
  assert.deepEqual(agyFresh.args, ['--output-format', 'stream-json', '--model', 'gemini-test', '-p=Implement S1']);
  assert.equal(agyFresh.stdinText, null);

  const agyResume = buildCliCommand({
    role: 'builder',
    roleConfig: { harness: 'agy', model: '', extraArgs: [] },
    prompt: 'Fix typecheck error',
    sessionId: 'conv-1234',
  });
  assert.equal(agyResume.bin, 'agy');
  assert.deepEqual(agyResume.args, ['--output-format', 'stream-json', '--resume', 'conv-1234', '-p=Fix typecheck error']);

  const agyCritic = buildCliCommand({
    role: 'critic',
    roleConfig: { harness: 'agy', model: '', extraArgs: [] },
    prompt: 'Review screenshots',
    images: ['01_launch.png', 'references/ref.jpg'],
  });
  assert.ok(agyCritic.args.at(-1).includes('@01_launch.png'));
  assert.ok(agyCritic.args.at(-1).includes('@references/ref.jpg'));

  const codexFresh = buildCliCommand({
    role: 'builder',
    roleConfig: { harness: 'codex', model: 'o3', extraArgs: [] },
    prompt: 'Implement S1',
  });
  assert.equal(codexFresh.bin, 'codex');
  assert.deepEqual(codexFresh.args, [
    'exec',
    '-m',
    'o3',
    '-s',
    'workspace-write',
    '--json',
    '--skip-git-repo-check',
    '--',
    '-',
  ]);
  assert.equal(codexFresh.stdinText, 'Implement S1');

  const codexCritic = buildCliCommand({
    role: 'critic',
    roleConfig: { harness: 'codex', model: 'gpt-5', extraArgs: [] },
    prompt: 'Review',
    images: ['01_launch.png', '02_move.png'],
  });
  assert.deepEqual(codexCritic.args, [
    'exec',
    '-m',
    'gpt-5',
    '-s',
    'read-only',
    '-i',
    '01_launch.png',
    '-i',
    '02_move.png',
    '--json',
    '--skip-git-repo-check',
    '--',
    '-',
  ]);

  const codexResume = buildCliCommand({
    role: 'builder',
    roleConfig: { harness: 'codex', model: 'o3', extraArgs: ['-s', 'workspace-write', '-C', '/tmp'] },
    prompt: 'Repair gate',
    sessionId: '0199a213-81c0-7800-8aa1-bbab2a035a53',
  });
  assert.deepEqual(codexResume.args, [
    'exec',
    'resume',
    '-m',
    'o3',
    '--json',
    '--skip-git-repo-check',
    '--',
    '0199a213-81c0-7800-8aa1-bbab2a035a53',
    '-',
  ]);
  assert.equal(codexResume.stdinText, 'Repair gate');

  const opencodeFresh = buildCliCommand({
    role: 'builder',
    roleConfig: { harness: 'opencode', model: 'anthropic/claude-sonnet-5-5', extraArgs: [] },
    prompt: 'Implement S1',
  });
  assert.equal(opencodeFresh.bin, 'opencode');
  assert.deepEqual(opencodeFresh.args, [
    'run',
    '--format',
    'json',
    '--auto',
    '--model',
    'anthropic/claude-sonnet-5-5',
    '--archived',
    'Implement S1',
  ]);
  assert.equal(opencodeFresh.stdinText, null);

  const opencodeCritic = buildCliCommand({
    role: 'critic',
    roleConfig: { harness: 'opencode', model: '', extraArgs: [] },
    prompt: 'Review',
    images: ['01_launch.png', 'references/ref.jpg'],
  });
  assert.deepEqual(opencodeCritic.args, [
    'run',
    '--format',
    'json',
    '--auto',
    '--archived',
    '--file',
    '01_launch.png',
    '--file',
    'references/ref.jpg',
    'Review',
  ]);

  const opencodeResume = buildCliCommand({
    role: 'builder',
    roleConfig: { harness: 'opencode', model: 'anthropic/claude-sonnet-5-5', extraArgs: ['--title', 'wf'] },
    prompt: 'Repair gate',
    sessionId: 'ses_abc123',
  });
  assert.deepEqual(opencodeResume.args, [
    'run',
    '--format',
    'json',
    '--auto',
    '--model',
    'anthropic/claude-sonnet-5-5',
    '--session',
    'ses_abc123',
    '--title',
    'wf',
    'Repair gate',
  ]);
  assert.equal(opencodeResume.stdinText, null);

  // Verify JSON stream parsing & resilient critic fence parsing.
  assert.equal(extractStreamEventInfo({ type: 'thread.started', thread_id: 'tid-99' }).sessionId, 'tid-99');
  assert.equal(extractStreamEventInfo({ conversation_id: 'cid-42', response: 'ok' }).sessionId, 'cid-42');
  const opencodeTextEvent = extractStreamEventInfo({
    type: 'text',
    sessionID: 'ses_abc123',
    part: { type: 'text', text: 'OK' },
  });
  assert.equal(opencodeTextEvent.sessionId, 'ses_abc123');
  assert.equal(opencodeTextEvent.text, 'OK');
  assert.equal(opencodeTextEvent.textAppend, true);
  assert.equal(
    extractStreamEventInfo({
      type: 'tool_use',
      sessionID: 'ses_abc123',
      part: { tool: 'bash', state: { status: 'completed' } },
    }).summary,
    'tool: bash (completed)',
  );
  const fencedVerdict = parseCriticVerdict(
    'Some preamble\n```json\n{"pass":false,"summary":"Floating car","issues":["a","b","c","d"]}\n```',
  );
  assert.equal(fencedVerdict.pass, false);
  assert.equal(fencedVerdict.issues.length, 3);

  // Verify Critic image attachment ordering (screenshots first, references second) & prompt labels.
  const criticSpec = buildCriticContextSpec({
    stage: 'S1',
    promptTemplate: 'Review instructions',
    hasBrief: true,
    hasSnap: true,
    presentShots: ['01_launch.png', '02_move.png', '03_interact.png'],
    refPaths: ['references/ref_art_deco.jpg', 'references/ref_beach_sunset.jpg'],
  });
  assert.deepEqual(criticSpec.images, [
    '01_launch.png',
    '02_move.png',
    '03_interact.png',
    'references/ref_art_deco.jpg',
    'references/ref_beach_sunset.jpg',
  ]);
  const shotPos = criticSpec.prompt.indexOf('Rendered game screenshots');
  const refPos = criticSpec.prompt.indexOf('Ground-truth reference photos');
  assert.ok(shotPos !== -1 && refPos !== -1 && shotPos < refPos, 'Screenshots section should precede references');
  assert.ok(criticSpec.prompt.indexOf('@01_launch.png') < criticSpec.prompt.indexOf('@references/ref_art_deco.jpg'));

  // Verify Critic parseError / CLI failure routing (retry once, then abort with critic_parse_error; never Builder repair).
  const badVerdict = parseCriticVerdict('Not JSON at all');
  assert.equal(badVerdict.parseError, true);
  assert.equal(
    decideCriticAction({ verdict: badVerdict, agentResult: { ok: true, exitCode: 0, terminationReason: 'success' }, parseRetries: 0 }).action,
    'retry_critic',
  );
  const secondParseFail = decideCriticAction({
    verdict: badVerdict,
    agentResult: { ok: true, exitCode: 0, terminationReason: 'success' },
    parseRetries: 1,
  });
  assert.equal(secondParseFail.action, 'abort');
  assert.equal(secondParseFail.terminationReason, 'critic_parse_error');
  const cliCrash = decideCriticAction({
    verdict: { pass: false, summary: 'failed', issues: ['crashed'], processError: true },
    agentResult: { ok: false, exitCode: 1, terminationReason: 'nonzero_exit' },
    parseRetries: 0,
  });
  assert.equal(cliCrash.action, 'abort');
  assert.equal(cliCrash.terminationReason, 'nonzero_exit');

  // Verify bounded log tailing.
  const tailSample = appendBoundedTail('A'.repeat(100), 'B'.repeat(50), 80);
  assert.equal(tailSample.length, 80);
  assert.ok(tailSample.endsWith('B'.repeat(50)));
  console.log('[dry-run] PASS: CLI command construction (codex, agy & opencode + resume + images), critic ordering & parseError routing, bounded logs');

  // 2. Timeout & process-group cleanup check (spawn child + grandchild and kill via idleTimeoutMs).
  const pgTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'workflow-pg-test-'));
  const pidFile = path.join(pgTmp, 'grandchild.pid');
  const spawnScript = `
    const { spawn } = require('node:child_process');
    const fs = require('node:fs');
    const gc = spawn(process.execPath, ['-e', 'setInterval(() => {}, 5000)'], { stdio: 'ignore' });
    fs.writeFileSync(${JSON.stringify(pidFile)}, String(gc.pid));
    setInterval(() => {}, 5000);
  `;
  const timeoutRes = await runManagedProcess({
    role: 'dry-run-pg',
    bin: process.execPath,
    args: ['-e', spawnScript],
    idleTimeoutMs: 700,
    maxWallClockMs: 5000,
    heartbeatMs: 0,
  });
  assert.equal(timeoutRes.terminationReason, 'idle_timeout');
  await new Promise((r) => setTimeout(r, 200));
  const grandchildPid = Number(fs.readFileSync(pidFile, 'utf8').trim());
  assert.ok(grandchildPid > 0, 'Grandchild PID should have been recorded');
  assert.equal(isPidAlive(grandchildPid), false, 'Grandchild process should be dead after process-group kill');
  fs.rmSync(pgTmp, { recursive: true, force: true });
  console.log(`[dry-run] PASS: idleTimeout + process-group cleanup killed grandchild PID ${grandchildPid}`);

  // 3. Fast-fail on 5+ consecutive network/quota error lines.
  const netRes = await runManagedProcess({
    role: 'dry-run-net',
    bin: process.execPath,
    args: [
      '-e',
      'for (let i = 0; i < 6; i++) console.error("ECONNREFUSED 127.0.0.1:443"); setInterval(() => {}, 5000);',
    ],
    idleTimeoutMs: 5000,
    maxWallClockMs: 10000,
    heartbeatMs: 0,
  });
  assert.equal(netRes.terminationReason, 'network_or_quota_error');
  console.log('[dry-run] PASS: 5+ consecutive network/quota error fast-fail');

  // 4. Checkpoint resume & dynamic stage parsing logic verification.
  assert.deepEqual(
    parseStageIdsFromText('### `S1` — Base\n### `S2` — Next\n### **S5** — Inc\n#### Stage S6 — More\n'),
    ['S1', 'S2', 'S5', 'S6'],
  );
  assert.equal(stageNumber('S12'), 12);
  assert.deepEqual(resolveResumePlan({ activeStage: 'S2', checkpoint: 'built', currentRound: 2 }, ['S1', 'S2', 'S5']), {
    action: 'step',
    stage: 'S2',
    startPhase: 'gates',
    round: 2,
  });
  assert.deepEqual(
    resolveResumePlan({ activeStage: 'S5', checkpoint: 'verified', currentRound: 2, lastRoundDir: '.workflow/runs/S5/round_2' }, ['S1', 'S2', 'S5']),
    { action: 'step', stage: 'S5', startPhase: 'review', round: 2 },
  );
  assert.equal(resolveResumePlan({ activeStage: 'S2', checkpoint: 'reviewed' }, ['S1', 'S2']).action, 'done');
  assert.equal(resolveResumePlan({ activeStage: 'plan', checkpoint: null }, ['S1']).action, 'plan');
  assert.deepEqual(
    resolveResumePlan({ activeStage: 'plan-increment', checkpoint: null, pendingIncrementDoc: 'docs/increment.md', pendingIncrementFresh: false }, ['S1']),
    {
      action: 'plan-increment',
      stage: 'plan-increment',
      incrementDoc: 'docs/increment.md',
      fresh: false,
      reason: 'Interrupted during increment planning; re-running plan --increment docs/increment.md',
    },
  );
  const incCriticSpec = buildCriticContextSpec({
    stage: 'S5',
    promptTemplate: 'Review',
    hasBrief: true,
    hasSnap: true,
    hasIncrement: true,
    presentShots: ['01_launch.png'],
    refPaths: [],
  });
  assert.ok(incCriticSpec.prompt.includes(INCREMENT_DESIGN));
  console.log('[dry-run] PASS: checkpoint resume & dynamic increment stage logic');

  // 4b. Stop subcommand: stale lock cleanup and SIGTERM on active runner PID.
  const stopTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'workflow-stop-dryrun-'));
  try {
    const testLock = path.join(stopTmp, '.lock');
    assert.equal((await cmdStop(testLock)).status, 'not_running');

    fs.writeFileSync(testLock, JSON.stringify({ pid: 999999, command: 'stale-test' }));
    assert.equal((await cmdStop(testLock)).status, 'cleaned_stale');
    assert.equal(fs.existsSync(testLock), false, 'Stale lock should be removed');

    const { spawn } = await import('node:child_process');
    const sleeper = spawn(process.execPath, ['-e', 'process.on("SIGTERM", () => process.exit(0)); setInterval(() => {}, 5000);'], {
      stdio: 'ignore',
    });
    fs.writeFileSync(testLock, JSON.stringify({ pid: sleeper.pid, command: 'dry-run-stop' }));
    const stopRes = await cmdStop(testLock);
    assert.equal(stopRes.status, 'terminated');
    assert.equal(isPidAlive(sleeper.pid), false, 'Stopped PID should no longer be alive');
    assert.equal(fs.existsSync(testLock), false, 'Stopped runner lock should be removed');
    console.log(`[dry-run] PASS: stop subcommand cleaned stale lock and terminated PID ${sleeper.pid}`);
  } finally {
    fs.rmSync(stopTmp, { recursive: true, force: true });
  }

  // 5. Run scripts/snap.mjs on the current starter build.
  const snapTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'workflow-snap-dryrun-'));
  try {
    const snapRun = await runManagedProcess({
      role: 'dry-run-snap',
      bin: process.execPath,
      args: [path.join(ROOT, 'scripts', 'snap.mjs'), '--out', snapTmp],
      cwd: ROOT,
      idleTimeoutMs: 45000,
      maxWallClockMs: 60000,
      heartbeatMs: 0,
    });
    const snapReport = readJsonSafe(path.join(snapTmp, 'snap.json'), null);
    assert.ok(snapReport, 'snap.json should be written');
    assert.ok(snapReport.buildDigest, 'snap.json should contain buildDigest');
    for (const shot of ['01_launch.png', '02_move.png', '03_interact.png']) {
      const p = path.join(snapTmp, shot);
      assert.ok(fs.existsSync(p) && fs.statSync(p).size > 0, `Screenshot missing or empty: ${shot}`);
    }
    assert.equal(snapReport.errors.consoleErrors.length, 0, 'Starter build should have 0 consoleErrors');
    assert.equal(snapReport.errors.pageErrors.length, 0, 'Starter build should have 0 pageErrors');
    assert.equal(snapReport.errors.httpErrors.length, 0, 'Starter build should have 0 httpErrors');
    console.log(
      `[dry-run] PASS: scripts/snap.mjs on starter build (exit=${snapRun.exitCode}, canvas.found=${snapReport.canvas.found}, digest=${snapReport.buildDigest}, errors=0)`,
    );
  } finally {
    fs.rmSync(snapTmp, { recursive: true, force: true });
  }

  console.log('=== All --dry-run checks passed ===');
}

function printHelp() {
  const stages = getStageIds();
  console.log(`Usage: node tools/workflow.mjs <command> [options]

Commands:
  configure --planner <h[:m]> --builder <h[:m]> --critic <h[:m]>
  plan [--increment <path> [--fresh]]
  step <stage>   (available: ${stages.join(', ')})
  fix "<human playtest note>"
  status
  resume
  stop
  --dry-run`);
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    printHelp();
    return;
  }
  if (argv.includes('--dry-run')) {
    await cmdDryRun();
    return;
  }

  const [cmd, ...rest] = argv;
  if (cmd === 'configure') {
    await cmdConfigure(rest);
  } else if (cmd === 'plan') {
    const incrementIdx = rest.indexOf('--increment');
    if (incrementIdx !== -1) {
      const incrementDoc = rest[incrementIdx + 1];
      if (!incrementDoc || incrementDoc.startsWith('--')) {
        throw new Error('Usage: node tools/workflow.mjs plan --increment <path> [--fresh]');
      }
      const fresh = rest.includes('--fresh');
      await cmdPlanIncrement(incrementDoc, { fresh });
    } else {
      await cmdPlan();
    }
  } else if (cmd === 'step') {
    await executeStage(rest[0], { startPhase: 'build', initialRound: 1, commandName: 'step' });
  } else if (cmd === 'fix') {
    await cmdFix(rest.join(' '));
  } else if (cmd === 'status') {
    cmdStatus();
  } else if (cmd === 'resume') {
    await cmdResume();
  } else if (cmd === 'stop') {
    await cmdStop();
  } else {
    throw new Error(`Unknown command: ${cmd}`);
  }
}

main().catch((err) => {
  console.error(`[workflow] ERROR: ${err?.message || err}`);
  process.exit(1);
});
