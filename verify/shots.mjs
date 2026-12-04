import { spawn } from 'node:child_process';
import fs from 'node:fs';

const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9334;
const url = process.argv[2] ?? 'http://localhost:5173/';
const outDir = process.argv[3] ?? './verify-shots';
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const proc = spawn(
  CHROME,
  [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${process.env.TEMP}\\gta-shot-${Date.now()}`,
    '--window-size=1280,800',
    '--enable-unsafe-swiftshader',
    '--use-angle=swiftshader',
    '--hide-scrollbars',
    '--mute-audio',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

async function getWs() {
  for (let i = 0; i < 100; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(250);
  }
  throw new Error('no devtools');
}

const ws = new WebSocket(await getWs());
await new Promise((res, rej) => {
  ws.addEventListener('open', res, { once: true });
  ws.addEventListener('error', rej, { once: true });
});

let nextId = 0;
const pending = new Map();
const exceptions = [];
const consoleLines = [];
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
    return;
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    exceptions.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
  }
  if (msg.method === 'Runtime.consoleAPICalled') {
    consoleLines.push(msg.params.args.map((a) => a.value ?? a.description ?? a.type).join(' '));
  }
});

const send = (method, params = {}) => {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
};

await send('Page.enable');
await send('Runtime.enable');
await send('Page.navigate', { url });

const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result?.value;
};

let ready = false;
for (let i = 0; i < 200; i++) {
  await sleep(250);
  try {
    ready = (await evaluate('!!window.__gameState && window.__gameState().ready')) === true;
    if (ready) break;
  } catch {}
}
console.log('ready', ready);

const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(`${outDir}/${name}.png`, Buffer.from(r.data, 'base64'));
  console.log('shot', name);
};

const looks = [
  { name: 'v3-beach', js: 'window.__game.teleport(96, 10, 1.42)' },
  { name: 'v3-skyline', js: 'window.__game.teleport(99, 2, -1.62)' },
  { name: 'v3-boulevard', js: 'window.__game.teleport(72, 58, 3.14)' },
  { name: 'v3-street', js: 'window.__game.teleport(36, 34, 3.6)' },
];

for (const look of looks) {
  await evaluate(look.js);
  await evaluate('window.__game.tick(0.4)');
  await sleep(2500);
  await shot(look.name);
}

// Driving shot: hijack the boulevard sedan and drift it.
await evaluate('window.__game.teleport(70.4, -14, 0)');
await evaluate('window.__game.enterNearest()');
await evaluate('window.__game.teleportCar(70, 30, 3.14)');
await evaluate('window.__game.setKey("KeyW", true)');
await evaluate('window.__game.tick(1.6)');
await evaluate('window.__game.setKey("Space", true)');
await evaluate('window.__game.setKey("KeyD", true)');
await evaluate('window.__game.tick(0.5)');
await sleep(2500);
await shot('v2-drift');
await evaluate('window.__game.setKey("KeyW", false)');
await evaluate('window.__game.setKey("Space", false)');
await evaluate('window.__game.setKey("KeyD", false)');

console.log('exceptions', JSON.stringify(exceptions.slice(-5)));
console.log('console', JSON.stringify(consoleLines.slice(-8)));

ws.close();
proc.kill();
process.exit(0);
