import { spawn } from 'node:child_process';
import fs from 'node:fs';

const CHROME = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9333;
const url = process.argv[2] ?? 'http://localhost:5173/?lowfx=1';
const outDir = process.argv[3] ?? './verify-shots';
fs.mkdirSync(outDir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const proc = spawn(
  CHROME,
  [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${process.env.TEMP}\\gta-cdp-${Date.now()}`,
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
const consoleLines = [];
const exceptions = [];
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
    return;
  }
  if (msg.method === 'Runtime.consoleAPICalled') {
    consoleLines.push(
      `[${msg.params.type}] ${msg.params.args.map((a) => a.value ?? a.description ?? a.type).join(' ')}`,
    );
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    exceptions.push(
      msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text,
    );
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

async function evaluate(expression) {
  const r = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.exceptionDetails) {
    throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  }
  return r.result?.value;
}

const state = async () => JSON.parse(await evaluate('JSON.stringify(window.__gameState())'));
const tick = (s) => evaluate(`window.__game.tick(${s})`);
const key = (c, d) => evaluate(`window.__game.setKey('${c}',${d})`);
const shot = async (name) => {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(`${outDir}/${name}.png`, Buffer.from(r.data, 'base64'));
};

let ready = false;
for (let i = 0; i < 240; i++) {
  await sleep(250);
  try {
    ready = (await evaluate('!!window.__gameState && window.__gameState().ready')) === true;
    if (ready) break;
  } catch {}
}

const checks = [];
const check = (name, ok, detail) => { checks.push({ name, ok: !!ok, detail }); console.log(ok ? 'PASS' : 'FAIL', name, JSON.stringify(detail ?? '')); };

const s0 = await state();
const hudText = await evaluate("document.getElementById('hud') ? document.getElementById('hud').innerText : ''");
check('hud shows cash + stars + speed', /\$0/.test(hudText) && hudText.includes('★') && hudText.includes('km/h'), hudText.slice(0, 120));
const canvasInfo = await evaluate("JSON.stringify([...document.querySelectorAll('canvas')].map(c => [c.width, c.height]))");
check('webgl canvas present', JSON.parse(canvasInfo).some(([w, h]) => w > 300 && h > 200), canvasInfo);
check('loaded', ready && s0.mode === 'walk', s0);
check('spawn on boulevard', Math.abs(s0.player.x - 74) < 1 && Math.abs(s0.player.z - 14) < 1, s0.player);

// 1. walk
await key('KeyW', true);
await tick(1.5);
await key('KeyW', false);
await tick(0.2);
const s1 = await state();
const walked = Math.hypot(s1.player.x - s0.player.x, s1.player.z - s0.player.z);
check('walk moves player', walked > 2, { walked, from: s0.player, to: s1.player });

// 2. enter car
await evaluate('window.__game.teleport(71.2,-14,0)');
await tick(0.3);
await key('KeyF', true);
await tick(0.05);
await key('KeyF', false);
await tick(0.2);
const s2 = await state();
check('F enters car', s2.mode === 'drive' && s2.car?.id === 'sedan', s2.car);

// 3. drive + steer on the open beach
await evaluate('window.__game.teleportCar(106, -80, 0)');
await key('KeyW', true);
await tick(2.2);
const s3 = await state();
await key('KeyD', true);
await tick(0.6);
await key('KeyD', false);
const s4 = await state();
check('car accelerates', (s3.car?.speed ?? 0) > 8, s3.car);
check('steering changes yaw', Math.abs((s4.car?.yaw ?? 0) - (s3.car?.yaw ?? 0)) > 0.15, {
  before: s3.car?.yaw,
  after: s4.car?.yaw,
});

// 4. handbrake drift on open sand
await evaluate('window.__game.teleportCar(106, -70, 0)');
await tick(2.4);
const beforeDrift = await state();
await key('Space', true);
await key('KeyD', true);
await tick(0.45);
const s5 = await state();
await tick(0.3);
const s5b = await state();
await evaluate('window.__game.setKey("Space", false)');
await evaluate('window.__game.setKey("KeyD", false)');
await key('KeyW', false);
const slip = Math.max(s5.car?.lateral ?? 0, s5b.car?.lateral ?? 0);
check('handbrake produces slip', slip > 1.2, { slip, before: beforeDrift.car, during: s5.car, later: s5b.car });

// 4b. traffic + pedestrians keep moving
const t0 = JSON.parse(await evaluate('JSON.stringify(window.__game.trafficPos())'));
const ped0 = (await state()).peds;
await tick(6);
const t1 = JSON.parse(await evaluate('JSON.stringify(window.__game.trafficPos())'));
const moved = t0.map((p, i) => Math.hypot((t1[i]?.x ?? p.x) - p.x, (t1[i]?.z ?? p.z) - p.z));
check('traffic cars drive their loops', moved.filter((d) => d > 12).length >= t0.length - 1, { moved: moved.map(Math.round), count: t0.length, peds: ped0 });

// 4c. exit the car, then carjack a cruising car
const parkedNow = JSON.parse(await evaluate('JSON.stringify(window.__game.parkedPos())'));
const parkedTarget = parkedNow.find((q) => q.id !== 'police') ?? parkedNow[0] ?? { x: 71.2, z: -14 };
await evaluate(`window.__game.teleport(${parkedTarget.x + 1.4}, ${parkedTarget.z}, 0)`);
await tick(0.2);
await evaluate('window.__game.enterNearest()');
await tick(0.15);
const inCarAgain = await state();
await evaluate('window.__game.setKey("KeyF", true)');
await tick(0.05);
await evaluate('window.__game.setKey("KeyF", false)');
await tick(0.3);
const afterExit = await state();
check(
  'F exits the car on foot',
  inCarAgain.mode === 'drive' && afterExit.mode === 'walk' && afterExit.car === null,
  { entered: inCarAgain.mode, afterExit: afterExit.mode },
);

/**
 * Guarantees a car is being driven, then teleports it.
 */
async function ensureDriving(x, z, yaw) {
  let s = await state();
  if (s.mode !== 'drive') {
    await evaluate('window.__game.teleport(71.2, -14, 0)');
    await tick(0.3);
    await evaluate('window.__game.enterNearest()');
    await tick(0.2);
    s = await state();
  }
  await evaluate(`window.__game.teleportCar(${x}, ${z}, ${yaw})`);
  return s.mode === 'drive';
}

const liveTraffic = JSON.parse(await evaluate('JSON.stringify(window.__game.trafficPos())'));
const cruise = liveTraffic[0] ?? { x: 72, z: 0 };
await evaluate(`window.__game.teleport(${cruise.x - 1.6}, ${cruise.z}, 0)`);
await tick(0.05);
const wantedBefore = (await state()).wanted;
const pedBefore = (await state()).peds;
await evaluate('window.__game.setKey("KeyF", true)');
await tick(0.05);
await evaluate('window.__game.setKey("KeyF", false)');
await tick(0.25);
const jacked = await state();
check(
  'carjack steals a moving car',
  jacked.mode === 'drive' && jacked.wanted > wantedBefore && jacked.peds > pedBefore,
  { mode: jacked.mode, wanted: [wantedBefore, jacked.wanted], peds: [pedBefore, jacked.peds], cruise },
);

// 5. destroy props by driving down the boulevard clutter
const props = JSON.parse(await evaluate('JSON.stringify(window.__game.props())'));
const crates = props.filter((q) => q.kind === 'crate' && q.z > -60 && q.z < 60).sort((a, b) => a.z - b.z);
const target = crates[0] ?? props[0];
const drivingReady = await ensureDriving(66.6, target.z - 26, 0);
const destroyedBefore = (await state()).propsDestroyed;
await key('KeyW', true);
await tick(4.5);
await key('KeyW', false);
await tick(0.2);
const s6 = await state();
check('props get destroyed', s6.propsDestroyed - destroyedBefore >= 2, {
  destroyed: [destroyedBefore, s6.propsDestroyed],
  target,
  drivingReady,
});
check('destruction raises wanted', s6.wanted > 0, { wanted: s6.wanted });

// 6. police pursuit
await evaluate('window.__game.wanted(0)');
await tick(0.2);
await evaluate('window.__game.wanted(3)');
await tick(0.5);
const p0 = JSON.parse(await evaluate('JSON.stringify(window.__game.policePos())'));
const me0 = await state();
const dist0 = p0.map((q) => Math.hypot(q.x - me0.player.x, q.z - me0.player.z));
await tick(4);
const p1 = JSON.parse(await evaluate('JSON.stringify(window.__game.policePos())'));
const me1 = await state();
const dist1 = p1.map((q) => Math.hypot(q.x - me1.player.x, q.z - me1.player.z));
check('three cruisers spawn for 3 stars', p0.length === 3, { units: p0.length });
check('police close the distance', Math.min(...dist1) < Math.min(...dist0) - 3, {
  before: dist0.map(Math.round),
  after: dist1.map(Math.round),
});

// 7. busted: stay pinned next to a cruiser for 4 seconds
for (let i = 0; i < 20; i++) {
  const ps = JSON.parse(await evaluate('JSON.stringify(window.__game.policePos())'));
  const me = await state();
  if (ps.length === 0 || me.mode !== 'drive') break;
  const nearest = ps
    .map((q) => ({ ...q, d: Math.hypot(q.x - me.player.x, q.z - me.player.z) }))
    .sort((a, b) => a.d - b.d)[0];
  await evaluate(`window.__game.teleportCar(${nearest.x + 1.5}, ${nearest.z}, 0)`);
  await tick(0.22);
}
const s7 = await state();
check('busted resets to spawn', s7.busts > 0 && s7.mode === 'walk' && s7.wanted === 0, {
  busts: s7.busts,
  mode: s7.mode,
  wanted: s7.wanted,
  player: s7.player,
});


// 8. delivery mission
await evaluate('window.__game.teleport(0,18,0)');
await tick(0.4);
const s8 = await state();
check('pickup starts mission', s8.missionActive === true, { mission: s8.missionActive, time: s8.missionTime });
const drop = JSON.parse(await evaluate('JSON.stringify(window.__game.missionDrop())')) ?? { x: 36, z: 36 };
await evaluate(`window.__game.teleport(${drop.x}, ${drop.z}, 0)`);
await tick(0.4);
const s9 = await state();
check('delivery pays $500', s9.cash === 500 && s9.missionActive === false, {
  cash: s9.cash,
  mission: s9.missionActive,
  drop,
});

// 9. hero screenshots
await evaluate('window.__game.teleport(96, 8, 1.35)');
await tick(0.5);
await shot('shot-beach');
await evaluate('window.__game.teleport(58, 40, 3.3)');
await tick(0.5);
await shot('shot-city');
await evaluate('window.__game.teleport(71.2,-14,0)');
await tick(0.2);
await evaluate('window.__game.enterNearest()');
await tick(0.2);
await evaluate('window.__game.teleportCar(70, 44, 3.14)');
await key('KeyW', true);
await tick(1.2);
await shot('shot-drive');
await key('KeyW', false);

const finalState = await state();
const errors = exceptions.slice(-6);
console.log(
  JSON.stringify(
    {
      checks,
      passed: checks.filter((c) => c.ok).length,
      total: checks.length,
      final: finalState,
      exceptions: errors,
      console: consoleLines.filter((l) => !l.includes('[debug]')).slice(-20),
    },
    null,
    1,
  ),
);

ws.close();
proc.kill();
process.exit(checks.every((c) => c.ok) ? 0 : 1);
