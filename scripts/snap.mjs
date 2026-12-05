#!/usr/bin/env node
/**
 * Playwright build verification & real-browser screenshot capture.
 * Serves dist/ via Vite preview on a free port, launches Headless Chromium
 * with SwiftShader WebGL flags, checks runtime/WebGL/asset errors and canvas
 * rendering, captures 3 action screenshots, and writes snap.json.
 */

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from 'playwright';

function parseArgs(argv) {
  const args = {
    out: path.resolve('.workflow/snap_out'),
    dist: path.resolve('dist'),
    urlPath: '/',
    timeoutMs: 45000,
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--out' && argv[i + 1]) {
      args.out = path.resolve(argv[++i]);
    } else if (flag === '--dist' && argv[i + 1]) {
      args.dist = path.resolve(argv[++i]);
    } else if (flag === '--path' && argv[i + 1]) {
      args.urlPath = argv[++i].startsWith('/') ? argv[i] : `/${argv[i]}`;
    } else if (flag === '--timeout-ms' && argv[i + 1]) {
      args.timeoutMs = Number(argv[++i]) || args.timeoutMs;
    } else if (flag === '--help' || flag === '-h') {
      console.log('Usage: node scripts/snap.mjs --out <dir> [--dist <dir>] [--path </url>] [--timeout-ms <ms>]');
      process.exit(0);
    }
  }
  return args;
}

function computeDistDigest(distDir) {
  if (!fs.existsSync(distDir)) return null;
  const files = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        files.push(full);
      }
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

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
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

async function stopChildProcess(child) {
  if (!child || !child.pid || child.exitCode !== null) return;
  killProcessGroup(child.pid, 'SIGTERM');
  const exited = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 2000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
  if (!exited) {
    killProcessGroup(child.pid, 'SIGKILL');
  }
}

async function waitForServer(url, child, getStderr, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Vite preview exited early (code ${child.exitCode}): ${getStderr()}`);
    }
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {
      // Retry until ready.
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Timed out waiting for Vite preview at ${url}`);
}

/** Decode an 8-bit non-interlaced PNG buffer and sample a 16x16 grid for blank detection. */
function inspectPngBlankness(pngBuffer) {
  const sig = '89504e470d0a1a0a';
  if (pngBuffer.subarray(0, 8).toString('hex') !== sig) {
    return { nonBlank: false, uniqueSampledColors: 0, error: 'Invalid PNG signature' };
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks = [];
  while (offset + 8 <= pngBuffer.length) {
    const len = pngBuffer.readUInt32BE(offset);
    const type = pngBuffer.subarray(offset + 4, offset + 8).toString('ascii');
    const data = pngBuffer.subarray(offset + 8, offset + 8 + len);
    offset += 12 + len;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }
  if (!width || !height || bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    return {
      nonBlank: false,
      uniqueSampledColors: 0,
      error: `Unsupported PNG format (${width}x${height}, depth=${bitDepth}, colorType=${colorType})`,
    };
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const recon = Buffer.alloc(height * stride);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[rowIn + x];
      const left = x >= bpp ? recon[rowOut + x - bpp] : 0;
      const up = y > 0 ? recon[rowOut - stride + x] : 0;
      const upLeft = x >= bpp && y > 0 ? recon[rowOut - stride + x - bpp] : 0;
      let out = val;
      if (filter === 1) out = (val + left) & 0xff;
      else if (filter === 2) out = (val + up) & 0xff;
      else if (filter === 3) out = (val + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) out = (val + paeth(left, up, upLeft)) & 0xff;
      recon[rowOut + x] = out;
    }
  }

  const colors = new Set();
  const steps = 16;
  for (let gy = 0; gy < steps; gy++) {
    const py = Math.min(height - 1, Math.floor(((gy + 0.5) * height) / steps));
    for (let gx = 0; gx < steps; gx++) {
      const px = Math.min(width - 1, Math.floor(((gx + 0.5) * width) / steps));
      const idx = py * stride + px * bpp;
      // Quantize lightly (drop lowest 2 bits) to ignore subtle dither noise.
      const r = recon[idx] >> 2;
      const g = recon[idx + 1] >> 2;
      const b = recon[idx + 2] >> 2;
      colors.add((r << 12) | (g << 6) | b);
    }
  }
  return {
    nonBlank: colors.size >= 4,
    uniqueSampledColors: colors.size,
    error: colors.size >= 4 ? null : `Canvas appears blank or uniform (${colors.size} sampled colors)`,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(args.dist)) {
    console.error(`[snap] dist directory not found: ${args.dist}`);
    process.exit(1);
  }
  fs.mkdirSync(args.out, { recursive: true });

  const viteBin = path.resolve('node_modules/vite/bin/vite.js');
  if (!fs.existsSync(viteBin)) {
    console.error(`[snap] Vite binary not found at ${viteBin}`);
    process.exit(1);
  }

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const targetUrl = `${baseUrl}${args.urlPath}`;

  let viteStderr = '';
  const viteProc = spawn(
    process.execPath,
    [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    {
      cwd: process.cwd(),
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  viteProc.stderr.on('data', (chunk) => {
    viteStderr += chunk.toString();
  });

  let browser = null;
  const cleanup = async () => {
    if (browser) {
      await browser.close().catch(() => {});
      browser = null;
    }
    await stopChildProcess(viteProc);
  };

  const onSignal = async (sig) => {
    await cleanup();
    process.exit(sig === 'SIGINT' ? 130 : 143);
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  const errors = {
    consoleErrors: [],
    pageErrors: [],
    webglErrors: [],
    httpErrors: [],
    requestFailures: [],
  };
  const canvasInfo = {
    found: false,
    width: 0,
    height: 0,
    clientWidth: 0,
    clientHeight: 0,
    nonBlank: false,
    uniqueSampledColors: 0,
    error: null,
  };
  const screenshots = ['01_launch.png', '02_move.png', '03_interact.png'];

  try {
    await waitForServer(targetUrl, viteProc, () => viteStderr);

    browser = await chromium.launch({
      headless: true,
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
        '--no-sandbox',
      ],
    });

    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();

    await page.addInitScript(() => {
      window.__workflowWebGLErrors = [];
      window.__workflowWebGLContexts = [];

      const recordError = (msg) => {
        if (window.__workflowWebGLErrors.length < 50) {
          window.__workflowWebGLErrors.push(String(msg));
        }
      };

      window.addEventListener(
        'webglcontextcreationerror',
        (ev) => recordError(`webglcontextcreationerror: ${ev.statusMessage || 'unknown'}`),
        true,
      );
      window.addEventListener(
        'webglcontextlost',
        () => recordError('webglcontextlost'),
        true,
      );

      const origGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
        const ctx = origGetContext.call(this, type, ...rest);
        if (ctx && (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl')) {
          window.__workflowWebGLContexts.push(ctx);
        }
        return ctx;
      };

      for (const CtorName of ['WebGLRenderingContext', 'WebGL2RenderingContext']) {
        const Ctor = window[CtorName];
        if (Ctor && Ctor.prototype && typeof Ctor.prototype.getError === 'function') {
          const origGetError = Ctor.prototype.getError;
          Ctor.prototype.getError = function () {
            const err = origGetError.call(this);
            if (err && err !== 0) {
              recordError(`${CtorName}.getError() -> 0x${err.toString(16)}`);
            }
            return err;
          };
        }
      }
    });

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        errors.consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      errors.pageErrors.push(String(err?.stack || err));
    });
    page.on('response', (res) => {
      if (res.status() >= 400) {
        let pathname = '';
        try {
          pathname = new URL(res.url()).pathname;
        } catch {
          pathname = res.url();
        }
        if (pathname !== '/favicon.ico') {
          errors.httpErrors.push({ url: res.url(), status: res.status() });
        }
      }
    });
    page.on('requestfailed', (req) => {
      let pathname = '';
      try {
        pathname = new URL(req.url()).pathname;
      } catch {
        pathname = req.url();
      }
      if (pathname !== '/favicon.ico') {
        errors.requestFailures.push({
          url: req.url(),
          reason: req.failure()?.errorText || 'requestfailed',
        });
      }
    });

    await page.goto(targetUrl, { waitUntil: 'networkidle', timeout: args.timeoutMs });
    await page.waitForTimeout(1000);
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );

    // Poll up to 8s for a visible, non-blank <canvas> (allows SwiftShader HDRI/Draco async load).
    const canvasDeadline = Date.now() + 8000;
    let targetCanvas = null;
    while (true) {
      const canvases = await page.evaluate(() =>
        Array.from(document.querySelectorAll('canvas')).map((c, index) => {
          const r = c.getBoundingClientRect();
          return {
            index,
            width: c.width,
            height: c.height,
            clientWidth: Math.round(r.width),
            clientHeight: Math.round(r.height),
            cx: r.left + r.width / 2,
            cy: r.top + r.height / 2,
            area: Math.round(r.width * r.height),
          };
        }),
      );

      const visibleCanvases = canvases
        .filter((c) => c.width > 0 && c.height > 0 && c.clientWidth > 0 && c.clientHeight > 0)
        .sort((a, b) => b.area - a.area);

      if (visibleCanvases.length > 0) {
        const candidate = visibleCanvases[0];
        targetCanvas = candidate;
        canvasInfo.found = true;
        canvasInfo.width = candidate.width;
        canvasInfo.height = candidate.height;
        canvasInfo.clientWidth = candidate.clientWidth;
        canvasInfo.clientHeight = candidate.clientHeight;
        const canvasPng = await page.locator('canvas').nth(candidate.index).screenshot({ type: 'png' });
        const check = inspectPngBlankness(canvasPng);
        canvasInfo.nonBlank = check.nonBlank;
        canvasInfo.uniqueSampledColors = check.uniqueSampledColors;
        canvasInfo.error = check.error;
        if (check.nonBlank) break;
      } else {
        canvasInfo.error = canvases.length === 0 ? 'No <canvas> element found' : 'Canvas has zero dimensions';
      }

      if (Date.now() >= canvasDeadline) break;
      await page.waitForTimeout(300);
    }

    // 1. Capture initial settled scene.
    await page.screenshot({ path: path.join(args.out, '01_launch.png') });

    // Click canvas center before keyboard input so focus is guaranteed.
    if (targetCanvas) {
      await page.mouse.click(targetCanvas.cx, targetCanvas.cy);
      await page.waitForTimeout(100);
    }

    // 2. Movement capture: hold KeyW + KeyD for ~1.2s.
    await page.keyboard.down('KeyW');
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(1200);
    await page.keyboard.up('KeyD');
    await page.keyboard.up('KeyW');
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(args.out, '02_move.png') });

    // 3. Interaction capture: press KeyF, then hold Space + KeyW for ~1.2s.
    await page.keyboard.press('KeyF');
    await page.waitForTimeout(150);
    await page.keyboard.down('Space');
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(1200);
    await page.keyboard.up('KeyW');
    await page.keyboard.up('Space');
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(args.out, '03_interact.png') });

    // Collect recorded WebGL errors plus any unqueried context error flags.
    const webglCollected = await page.evaluate(() => {
      const errs = [...(window.__workflowWebGLErrors || [])];
      for (const ctx of window.__workflowWebGLContexts || []) {
        try {
          const code = ctx.getError();
          if (code && code !== 0) {
            errs.push(`unqueried gl.getError() -> 0x${code.toString(16)}`);
          }
        } catch {
          // Ignore destroyed contexts.
        }
      }
      return Array.from(new Set(errs));
    });
    errors.webglErrors.push(...webglCollected);
  } catch (err) {
    errors.pageErrors.push(`snap harness error: ${err?.stack || err}`);
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    await cleanup();
  }

  const pass =
    errors.consoleErrors.length === 0 &&
    errors.pageErrors.length === 0 &&
    errors.webglErrors.length === 0 &&
    errors.httpErrors.length === 0 &&
    errors.requestFailures.length === 0 &&
    canvasInfo.found &&
    canvasInfo.nonBlank;

  const report = {
    pass,
    url: targetUrl,
    timestamp: new Date().toISOString(),
    buildDigest: computeDistDigest(args.dist),
    canvas: canvasInfo,
    errors,
    screenshots,
  };

  fs.writeFileSync(path.join(args.out, 'snap.json'), `${JSON.stringify(report, null, 2)}\n`);
  console.log(`[snap] ${pass ? 'PASS' : 'FAIL'} -> ${path.join(args.out, 'snap.json')}`);
  if (!pass) {
    if (!canvasInfo.found || !canvasInfo.nonBlank) {
      console.error(`[snap] canvas check failed: ${canvasInfo.error}`);
    }
    for (const [k, list] of Object.entries(errors)) {
      if (list.length > 0) {
        console.error(`[snap] ${k} (${list.length}): ${JSON.stringify(list.slice(0, 3))}`);
      }
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`[snap] fatal: ${err?.stack || err}`);
  process.exit(1);
});
