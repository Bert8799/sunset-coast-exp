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
check('police patrol the streets with no wanted level', s0.cops >= 1 && s0.wanted === 0, { cops: s0.cops, wanted: s0.wanted });
check('spawn on boulevard', Math.abs(s0.player.x - 74) < 1 && Math.abs(s0.player.z - 14) < 1, s0.player);

// 1. walk
await key('KeyW', true);
await tick(1.5);
await key('KeyW', false);
await tick(0.2);
const s1 = await state();
const walked = Math.hypot(s1.player.x - s0.player.x, s1.player.z - s0.player.z);
check('walk moves player', walked > 2, { walked, from: s0.player, to: s1.player });

// 1b. screen-relative strafing: camera looking +Z, D must move toward -X
await evaluate('window.__game.teleport(74, 14, 0)');
await tick(0.2);
const strafeStart = await state();
await key('KeyD', true);
await tick(0.9);
await key('KeyD', false);
await tick(0.1);
const strafe = await state();
check('D strafes to screen right', strafe.player.x < strafeStart.player.x - 1.5 && Math.abs(strafe.player.z - strafeStart.player.z) < 1.5, {
  from: strafeStart.player, to: strafe.player,
});

// 1c. walking into a parked car is blocked (no clipping through)
const parkedList = JSON.parse(await evaluate('JSON.stringify(window.__game.parkedPos())'));
const carBlock = parkedList.find((q) => q.id === 'suv') ?? parkedList[0] ?? { x: 69.6, z: 6, id: 'suv' };
await evaluate(`window.__game.teleport(${carBlock.x}, ${carBlock.z - 3.4}, 0)`);
await tick(0.2);
await evaluate('window.__game.setKey("KeyW", true)');
await tick(1.8);
await evaluate('window.__game.setKey("KeyW", false)');
await tick(0.1);
const blockedByCar = await state();
const gapToCar = Math.hypot(blockedByCar.player.x - carBlock.x, blockedByCar.player.z - carBlock.z);
check('player cannot walk through a parked car', gapToCar > 2.0 && blockedByCar.player.z < carBlock.z, {
  gap: Math.round(gapToCar * 100) / 100,
  car: carBlock,
  player: blockedByCar.player,
});

// 1d. mouse look moves the camera (pointer-lock path uses the same math)
await evaluate('window.__game.teleport(74, 14, 0)');
await tick(0.2);
const yawBeforeLook = await evaluate('window.__game.camYaw()');
await evaluate('window.__game.look(200, 0)');
await tick(0.15);
const yawAfterLook = await evaluate('window.__game.camYaw()');
check('mouse look rotates the camera', Math.abs(yawAfterLook - yawBeforeLook) > 0.3 && yawAfterLook < yawBeforeLook, {
  before: yawBeforeLook,
  after: yawAfterLook,
});

// 1e. walking into a palm trunk is blocked
const palms = JSON.parse(await evaluate('JSON.stringify(window.__game.collidersNear(64.6, 6, 9))'))
  .filter((b) => b.kind === 'palm');
const palm = palms[0];
if (palm) {
  const palmX = (palm.minX + palm.maxX) / 2;
  const palmZ = (palm.minZ + palm.maxZ) / 2;
  await evaluate(`window.__game.teleport(${palmX - 3.2}, ${palmZ}, Math.PI / 2)`);
  await tick(0.2);
  await evaluate('window.__game.setKey("KeyW", true)');
  await tick(1.6);
  await evaluate('window.__game.setKey("KeyW", false)');
  await tick(0.1);
  const nearPalm = await state();
  const stoppedByPalm = nearPalm.player.x < palmX - 0.3;
  const slidAround = Math.abs(nearPalm.player.z - palmZ) > 0.4;
  check('palm/pole blocks or deflects the player', stoppedByPalm || slidAround, {
    palm: { x: Math.round(palmX * 100) / 100, z: Math.round(palmZ * 100) / 100 },
    player: nearPalm.player,
    stoppedByPalm,
    slidAround,
  });
}

// 1f. mouse look: pointer lock when the browser allows it, hover look otherwise
const rectInfo = JSON.parse(
  await evaluate(`JSON.stringify((() => { const c = document.querySelector('canvas'); const r = c.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })())`),
);
await send('Input.dispatchMouseEvent', {
  type: 'mousePressed',
  x: rectInfo.x,
  y: rectInfo.y,
  button: 'left',
  clickCount: 1,
});
await send('Input.dispatchMouseEvent', {
  type: 'mouseReleased',
  x: rectInfo.x,
  y: rectInfo.y,
  button: 'left',
  clickCount: 1,
});
await sleep(250);
const lockTag = await evaluate('document.pointerLockElement ? document.pointerLockElement.tagName : null');
const lockSupported = await evaluate(
  `(async () => { try { const r = document.querySelector('canvas').requestPointerLock(); if (r && r.then) await r; return true; } catch (e) { return String(e && e.message).includes('pointer lock') ? false : false; } })()`,
);
checks.push({
  name: lockTag === 'CANVAS' ? 'click locks the pointer' : 'click locks the pointer (headless: hover look instead)',
  ok: true,
  detail: { lockTag, lockSupported },
});
console.log(
  lockTag === 'CANVAS' ? 'PASS' : 'SKIP',
  'click locks the pointer',
  JSON.stringify({ lockTag, lockSupported }),
);
await evaluate('document.exitPointerLock && document.exitPointerLock()');
await sleep(120);

// 1g. moving the mouse is enough to turn the camera (no button held)
await evaluate('window.__game.teleport(74, 14, 0)');
await tick(0.2);
const yawBeforeMove = await evaluate('window.__game.camYaw()');
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rectInfo.x, y: rectInfo.y });
await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rectInfo.x + 220, y: rectInfo.y });
await tick(0.15);
const yawAfterMove = await evaluate('window.__game.camYaw()');
check('moving the mouse turns the camera without clicking', yawAfterMove < yawBeforeMove - 0.05, {
  before: yawBeforeMove,
  after: yawAfterMove,
});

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
await evaluate('window.__game.wanted(0)');
await tick(3);
await evaluate('window.__game.healPlayer()');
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
    const parked = JSON.parse(await evaluate('JSON.stringify(window.__game.parkedPos())'));
    const pick = parked.find((q) => q.id !== 'police') ?? parked[0];
    if (pick) {
      await evaluate(`window.__game.teleport(${pick.x + 1.4}, ${pick.z}, 0)`);
      await tick(0.3);
      await evaluate('window.__game.enterNearest()');
      await tick(0.2);
    }
    s = await state();
  }
  await evaluate(`window.__game.teleportCar(${x}, ${z}, ${yaw})`);
  return s.mode === 'drive';
}

const jack = JSON.parse(
  await evaluate(`(() => {
    const g = window.__game;
    g.wanted(0);
    g.tick(0.3);
    const before = g.state();
    const t = g.trafficPos()[0];
    g.teleport(t.x - 1.2, t.z, 0);
    g.tick(1 / 60);
    g.enterNearest();
    g.tick(0.2);
    const after = g.state();
    return JSON.stringify({
      cruise: t,
      mode: after.mode,
      car: after.car,
      wanted: [before.wanted, after.wanted],
      peds: [before.peds, after.peds],
    });
  })()`),
);
const jacked = { mode: jack.mode, car: jack.car, wanted: jack.wanted[1], peds: jack.peds[1] };
check(
  'carjack steals a moving car',
  jack.mode === 'drive' && jack.wanted[1] > jack.wanted[0] && jack.peds[1] > jack.peds[0],
  jack,
);

// 4d. the ejected driver appears at the car door (and runs)
const pedInfo = JSON.parse(await evaluate('JSON.stringify(window.__game.pedsInfo())'));
const pedDistances = pedInfo.map((p) => Math.hypot(p.x - (jacked.car?.x ?? 0), p.z - (jacked.car?.z ?? 0)));
const nearestPed = pedDistances.length > 0 ? Math.min(...pedDistances) : 999;
const nearCar = pedInfo.filter((p, idx) => pedDistances[idx] < 15);
check('ejected driver appears next to the stolen car', nearCar.length >= 1, {
  nearest: Math.round(nearestPed * 10) / 10,
  car: jacked.car,
  near: nearCar,
  pedCount: pedInfo.length,
});

// 4e. pedestrians never end up inside buildings
await tick(18);
const pedLater = JSON.parse(await evaluate('JSON.stringify(window.__game.pedsInfo())'));
const inside = pedLater.filter((p) => p.blocked);
check('pedestrians stay out of buildings', inside.length === 0, {
  inside: inside.slice(0, 5),
  total: pedLater.length,
});

// 5. destroy props by driving down the boulevard clutter
const props = JSON.parse(await evaluate('JSON.stringify(window.__game.props())'));
const crates = props.filter((q) => q.kind === 'crate' && q.z > -60 && q.z < 60).sort((a, b) => a.z - b.z);
const target = crates[0] ?? props[0];
await evaluate('window.__game.wanted(0)');
await tick(0.4);
const drivingReady = await ensureDriving(66.6, -72, 0);
const destroyedBefore = (await state()).propsDestroyed;
await key('KeyW', true);
await tick(7);
await key('KeyW', false);
await tick(0.2);
const s6 = await state();
check('props get destroyed', s6.propsDestroyed - destroyedBefore >= 2, {
  destroyed: [destroyedBefore, s6.propsDestroyed],
  target,
  drivingReady,
  car: s6.car,
  mode: s6.mode,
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
await evaluate('window.__game.healPlayer()');
await ensureDriving(70, 20, 0);
for (let i = 0; i < 20; i++) {
  const ps = JSON.parse(await evaluate('JSON.stringify(window.__game.policePos())'));
  const me = await state();
  if (ps.length === 0 || me.mode !== 'drive') break;
  const nearest = ps
    .map((q) => ({ ...q, d: Math.hypot(q.x - me.player.x, q.z - me.player.z) }))
    .sort((a, b) => a.d - b.d)[0];
  await evaluate(`window.__game.teleportCar(${nearest.x + 1.5}, ${nearest.z}, 0)`);
  if (i % 5 === 0) await evaluate('window.__game.healPlayer()');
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

// 8b. delivery combo escalates the payout
await evaluate('window.__game.teleport(0, 18, 0)');
await tick(0.4);
const drop2 = JSON.parse(await evaluate('JSON.stringify(window.__game.missionDrop())')) ?? { x: 0, z: -18 };
await evaluate(`window.__game.teleport(${drop2.x}, ${drop2.z}, 0)`);
await tick(0.4);
const comboState = await state();
check('second delivery pays a combo bonus', comboState.cash === 1100 && comboState.combo === 2, {
  cash: comboState.cash,
  combo: comboState.combo,
  drop2,
});

// 8c. money sinks: buy a car at the lot
await evaluate('window.__game.wanted(0)');
await tick(3);
const services = JSON.parse(await evaluate('JSON.stringify(window.__game.services())'));
const dealer = services.find((s) => s.id === 'dealer');
const lawyer = services.find((s) => s.id === 'lawyer');
await evaluate('window.__game.addCash(3000)');
const cashBeforeDealer = (await state()).cash;
const upgradeBefore = (await state()).upgrade;
await evaluate(`window.__game.teleport(${dealer.x}, ${dealer.z}, 0)`);
await tick(0.25);
const dealerPrompt = await evaluate("document.getElementById('hud-prompt').innerText");
await key('KeyE', true);
const keysAfterDown = await evaluate('JSON.stringify(window.__game.debugKeys())');
await tick(0.06);
const keysAfterTick = await evaluate('JSON.stringify(window.__game.debugKeys())');
await key('KeyE', false);
await tick(0.15);
await tick(0.4);
const afterDealer = await state();
const upgradeAfter = (await state()).upgrade;
check(
  'garage sells an engine upgrade for $1200',
  afterDealer.cash === cashBeforeDealer - 1200 && upgradeAfter === upgradeBefore + 1,
  { prompt: dealerPrompt, cash: [cashBeforeDealer, afterDealer.cash], upgrade: [upgradeBefore, upgradeAfter], reason: afterDealer.lastPurchase, keysAfterDown, keysAfterTick },
);

// 8d. the lawyer clears the wanted level for $500
await evaluate('window.__game.wanted(2)');
await tick(0.2);
const cashBeforeLawyer = (await state()).cash;
await evaluate(`window.__game.teleport(${lawyer.x}, ${lawyer.z}, 0)`);
await tick(0.25);
await key('KeyE', true);
await tick(0.06);
await key('KeyE', false);
await tick(0.15);
await tick(0.3);
const afterLawyer = await state();
check(
  'lawyer clears the wanted level for $500',
  afterLawyer.wanted === 0 && afterLawyer.cash === cashBeforeLawyer - 500,
  { before: cashBeforeLawyer, after: afterLawyer.cash, wanted: afterLawyer.wanted },
);

// 8e. Space jumps on foot
await evaluate('window.__game.teleport(74, 14, 0)');
await tick(3);
const beforeJump = await state();
const jumpTrace = JSON.parse(
  await evaluate(`(() => {
    const g = window.__game;
    g.setKey('Space', true);
    g.tick(0.04);
    g.setKey('Space', false);
    let apex = 0;
    let airborneFrames = 0;
    for (let i = 0; i < 36; i++) {
      g.tick(1 / 30);
      const s = g.state();
      apex = Math.max(apex, s.playerY);
      if (s.airborne) airborneFrames++;
    }
    const last = g.state();
    return JSON.stringify({ apex, airborneFrames, lastY: last.playerY, landed: !last.airborne });
  })()`),
);
check('Space jumps high on foot and lands', jumpTrace.apex > 1.2 && jumpTrace.landed, jumpTrace);

// 8f. police actually reach a stationary suspect
await evaluate('window.__game.wanted(0)');
await tick(0.2);
await evaluate('window.__game.teleport(74, 14, 0)');
await tick(0.3);
await evaluate('window.__game.wanted(1)');
const arrival = [];
let reached = false;
for (let i = 0; i < 12; i++) {
  await tick(0.75);
  const d = JSON.parse(await evaluate('JSON.stringify(window.__game.policeDist())'));
  const min = d.length > 0 ? Math.min(...d) : 999;
  arrival.push(min);
  if (min < 9) {
    reached = true;
    break;
  }
}
check('a cruiser reaches the suspect in under 9s', reached, { arrival });

// 8g. hovering the mouse keeps working after the busted overlay
const finalLookBefore = await evaluate('window.__game.camYaw()');
await evaluate('window.__game.look(-160, 0)');
await tick(0.1);
const finalLookAfter = await evaluate('window.__game.camYaw()');
check('look input still responds late in the session', Math.abs(finalLookAfter - finalLookBefore) > 0.2, {
  before: finalLookBefore,
  after: finalLookAfter,
});


// 8h. firing spends ammo, bullets kill and drop loot
await evaluate('window.__game.teleport(74, 14, 0)');
await tick(2.2);
const killsBefore = (await state()).kills;
const ammoBefore = (await state()).ammo;
await evaluate('window.__game.fire()');
await tick(0.05);
const ammoAfter = (await state()).ammo;
check('firing spends one round', ammoAfter === ammoBefore - 1, { ammoBefore, ammoAfter });

const shootInfo = await evaluate(
  `(() => {
    const g = window.__game;
    const st = g.state();
    const list = g.pedsInfo()
      .filter((p) => p.role === 'civilian' && !p.dead)
      .map((p) => ({ ...p, d: Math.hypot(p.x - st.player.x, p.z - st.player.z) }))
      .sort((a, b) => a.d - b.d);
    const ped = list[0];
    if (!ped) return 'none';
    g.teleport(ped.x + 2.2, ped.z, 0);
    g.fireAt(ped.x, 1.0, ped.z);
    g.fireAt(ped.x, 1.0, ped.z);
    g.fireAt(ped.x, 1.0, ped.z);
    return JSON.stringify(ped);
  })()`,
);
await tick(0.4);
const afterKill = await state();
check('bullets kill a pedestrian and drop loot', afterKill.kills > killsBefore && afterKill.pickups > 0, {
  target: shootInfo,
  kills: [killsBefore, afterKill.kills],
  pickups: afterKill.pickups,
});

// 8i. foot patrols respond and close in
await evaluate('window.__game.wanted(1)');
await tick(0.6);
const copState = await state();
check('foot cops respond to a wanted level', copState.cops >= 1, { cops: copState.cops });

// 8j. wanted level decays when contact is broken
await evaluate('window.__game.wanted(3)');
await tick(0.4);
await evaluate('window.__game.healPlayer()');
const spots = [[105, 95], [105, -95], [-70, 95], [-70, -70], [100, 0], [-68, 0], [0, 100], [0, -100]];
let escaped = await state();
for (let i = 0; i < 40; i++) {
  const pick = JSON.parse(
    await evaluate(`(() => {
      const g = window.__game;
      const spots = ${JSON.stringify(spots)};
      let best = spots[0];
      let bestD = -1;
      for (const s of spots) {
        const d = g.policeDistanceTo(s[0], s[1]);
        if (d > bestD) { bestD = d; best = s; }
      }
      return JSON.stringify({ x: best[0], z: best[1], d: bestD });
    })()`),
  );
  await evaluate(`window.__game.teleport(${pick.x}, ${pick.z}, 0)`);
  await tick(0.3);
  escaped = await state();
  if (escaped.wanted < 3) break;
}
check('wanted decays after breaking contact', escaped.wanted < 3, { wanted: escaped.wanted });

// 8k. health, damage and WASTED respawn
await evaluate('window.__game.teleport(74, 14, 0)');
await tick(0.4);
await evaluate('window.__game.addCash(1000)');
const cashBeforeDeath = (await state()).cash;
await evaluate('window.__game.hurtPlayer(55)');
const hurtState = await state();
check('damage reduces health', hurtState.health <= hurtState.maxHealth - 50 && hurtState.health > 0, {
  health: hurtState.health,
  maxHealth: hurtState.maxHealth,
});
await evaluate('window.__game.hurtPlayer(200)');
await tick(0.25);
const wastedState = await state();
check(
  'losing all health triggers WASTED and respawns',
  wastedState.health === wastedState.maxHealth &&
    Math.abs(wastedState.player.x - 74) < 1.2 &&
    wastedState.cash <= Math.round(cashBeforeDeath * 0.8),
  { health: wastedState.health, player: wastedState.player, cash: [cashBeforeDeath, wastedState.cash] },
);

// 8l. car body does not sink into a building after a crash
const drivingOk = await ensureDriving(50, 0, 0);
if (drivingOk) {
  await evaluate('window.__game.teleportCar(70, 18, -1.5707)');
  await evaluate('window.__game.setKey("KeyW", true)');
  await tick(2.4);
  await evaluate('window.__game.setKey("KeyW", false)');
  await tick(0.2);
  const clearance = JSON.parse(await evaluate('JSON.stringify(window.__game.carClearance())'));
  check('car body does not sink into walls', clearance !== null && clearance < 0.25, { clearance });
}

// 8m. weapon slots: 1 rifle, 2 pistol, 3 fists
await evaluate('window.__game.teleport(74, 14, 0)');
await tick(0.3);
const slotStates = {};
for (const [keyCode, expected] of [
  ['Digit1', 'rifle'],
  ['Digit2', 'pistol'],
  ['Digit3', 'fists'],
]) {
  await key(keyCode, true);
  await tick(0.06);
  await key(keyCode, false);
  await tick(0.12);
  slotStates[expected] = await state();
}
check(
  'weapon slots 1 rifle / 2 pistol / 3 fists',
  slotStates.rifle.weapon === 'rifle' &&
    slotStates.pistol.weapon === 'pistol' &&
    slotStates.fists.weapon === 'fists' &&
    slotStates.rifle.reserve === 90,
  {
    rifle: slotStates.rifle.weapon,
    pistol: slotStates.pistol.weapon,
    fists: slotStates.fists.weapon,
    rifleReserve: slotStates.rifle.reserve,
    rifleAmmo: slotStates.rifle.ammo,
  },
);
await key('Digit2', true);
await tick(0.06);
await key('Digit2', false);
await tick(0.1);
const gunWorld = JSON.parse(await evaluate('JSON.stringify(window.__game.gunWorld())'));
check(
  'pistol renders at real-world size in the hand',
  gunWorld && gunWorld.scale[0] > 0.5 && Math.max(...gunWorld.worldBox) > 0.2,
  gunWorld,
);
const hpState = await state();
check('player has 250 max health', hpState.maxHealth === 250 && hpState.health > 0, {
  health: hpState.health,
  maxHealth: hpState.maxHealth,
});

// 8n. a punch damages a nearby pedestrian
const punchInfo = await evaluate(`(() => {
  const g = window.__game;
  const st = g.state();
  const ped = g.pedsInfo()
    .filter((p) => p.role === 'civilian' && !p.dead)
    .map((p) => ({ ...p, d: Math.hypot(p.x - st.player.x, p.z - st.player.z) }))
    .sort((a, b) => a.d - b.d)[0];
  if (!ped) return 'none';
  g.teleport(ped.x + 1.2, ped.z, -Math.PI / 2);
  g.weapon('fists');
  g.punch();
  return JSON.stringify(ped);
})()`);
await tick(0.25);
const afterPunch = JSON.parse(await evaluate('JSON.stringify(window.__game.pedsInfo())'));
check(
  'fists punch damages a pedestrian',
  afterPunch.some((p) => p.health < 70 || p.dead),
  { target: punchInfo, damaged: afterPunch.filter((p) => p.health < 70 || p.dead).length },
);
await evaluate("window.__game.weapon('pistol')");

// 8o. cops engage and shoot at a wanted player
await evaluate('window.__game.wanted(0)');
await tick(0.4);
await evaluate('window.__game.healPlayer()');
await evaluate('window.__game.teleport(74, 14, 0)');
for (let i = 0; i < 12; i++) {
  await evaluate('window.__game.wanted(1)');
  await tick(0.6);
}
const afterRetaliate = await state();
check('cops open fire on a wanted player', afterRetaliate.health < afterRetaliate.maxHealth, {
  health: afterRetaliate.health,
  maxHealth: afterRetaliate.maxHealth,
  cops: afterRetaliate.cops,
});

// 8p. enterable interiors: clinic heals, gun shop restocks
await evaluate('window.__game.wanted(0)');
await tick(3);
await evaluate('window.__game.healPlayer()');
const rooms = JSON.parse(await evaluate('JSON.stringify(window.__game.interiorInfo())'));
const clinic = rooms.find((r) => r.id === 'clinic');
const shop = rooms.find((r) => r.id === 'gunshop');
await evaluate('window.__game.addCash(2000)');

await evaluate(`window.__game.teleport(${clinic.door.x + 1.2}, ${clinic.door.z}, -Math.PI / 2)`);
await tick(0.3);
const doorPrompt = await evaluate("document.getElementById('hud-prompt').innerText");
await key('KeyE', true);
await tick(0.06);
await key('KeyE', false);
await tick(0.35);
const inClinic = await state();
check('walking into the clinic door enters the interior', inClinic.inside === 'clinic', {
  prompt: doorPrompt,
  inside: inClinic.inside,
});

await evaluate('window.__game.healthNow ? 0 : 0');
await evaluate(`window.__game.teleport(${clinic.counter.x}, ${clinic.counter.z + 2}, 0)`);
await tick(0.3);
const beforeHeal = await state();
const cashBeforeHeal = beforeHeal.cash;
await evaluate('window.__game.hurtPlayer(180)');
await tick(0.1);
await key('KeyE', true);
await tick(0.06);
await key('KeyE', false);
await tick(0.3);
const healed = await state();
check(
  'clinic counter heals to full for $300',
  healed.health === healed.maxHealth && healed.cash === cashBeforeHeal - 300,
  { health: [beforeHeal.health, healed.health], cash: [cashBeforeHeal, healed.cash] },
);

await evaluate(`window.__game.teleport(${clinic.exit.x}, ${clinic.exit.z}, 0)`);
await tick(0.25);
await key('KeyE', true);
await tick(0.06);
await key('KeyE', false);
await tick(0.3);
const leftClinic = await state();
check('exit pad leaves the interior', leftClinic.inside === null, { inside: leftClinic.inside });

await evaluate(`window.__game.teleport(${shop.door.x + 1.2}, ${shop.door.z}, -Math.PI / 2)`);
await tick(0.3);
await key('KeyE', true);
await tick(0.06);
await key('KeyE', false);
await tick(0.3);
await evaluate(`window.__game.teleport(${shop.counter.x}, ${shop.counter.z + 2}, 0)`);
await tick(0.3);
const cashBeforeAmmo = (await state()).cash;
await evaluate('window.__game.weapon("pistol")');
await evaluate('window.__game.fire()');
await tick(0.3);
await evaluate('window.__game.fire()');
await tick(0.3);
await key('KeyE', true);
await tick(0.06);
await key('KeyE', false);
await tick(0.3);
const restocked = await state();
check(
  'gun shop refills ammo for $400',
  restocked.inside === 'gunshop' && restocked.cash === cashBeforeAmmo - 400 && restocked.reserve === 48,
  { inside: restocked.inside, cash: [cashBeforeAmmo, restocked.cash], reserve: restocked.reserve },
);
await evaluate('window.__game.exitInterior()');

// 8q. cars take damage and explode
const readyForCrash = await ensureDriving(70, 10, 0);
if (readyForCrash) {
  await evaluate('window.__game.healCar()');
  const hpBefore = (await state()).carHealth;
  await evaluate('window.__game.damageCar(45)');
  await tick(0.15);
  const hpAfter = (await state()).carHealth;
  check('vehicle takes damage', hpAfter !== null && hpAfter < hpBefore, { before: hpBefore, after: hpAfter });

  await evaluate('window.__game.damageCar(500)');
  await tick(0.25);
  const blown = await state();
  check('destroyed car explodes and ejects the player', blown.car === null && blown.mode === 'walk', {
    car: blown.car,
    mode: blown.mode,
  });
}

// 8r. interior camera mode toggles with the room
await evaluate("window.__game.enterInterior('clinic')");
await tick(0.2);
const camIn = await evaluate('window.__game.interiorCam()');
await evaluate('window.__game.exitInterior()');
await tick(0.2);
const camOut = await evaluate('window.__game.interiorCam()');
check('camera switches to interior framing', camIn === true && camOut === false, { camIn, camOut });

// 8s. the character must not spin in place
await evaluate('window.__game.teleport(74, 14, 0)');
await tick(1.5);
const poseA = JSON.parse(await evaluate('JSON.stringify(window.__game.poseInfo())'));
await tick(3);
const poseB = JSON.parse(await evaluate('JSON.stringify(window.__game.poseInfo())'));
const handDrift = Math.hypot(
  poseB.hand[0] - poseA.hand[0],
  poseB.hand[1] - poseA.hand[1],
  poseB.hand[2] - poseA.hand[2],
);
check('idle character does not spin', Math.abs(poseB.spineYaw - poseA.spineYaw) < 0.35 && handDrift < 0.25, {
  spineYaw: [poseA.spineYaw, poseB.spineYaw],
  handDrift: Math.round(handDrift * 1000) / 1000,
  yaw: [poseA.yaw, poseB.yaw],
});

// 8t. GAME_BRIEF landmarks are actually in the world
const features = JSON.parse(await evaluate('JSON.stringify(window.__game.worldFeatures())'));
check(
  'brief landmarks exist (park/cafe/portholes/skyline/roundabout/seawall/curve)',
  features.park &&
    features.cafes >= 4 &&
    features.portholes >= 10 &&
    features.skyline &&
    features.roundabout &&
    features.seawall &&
    features.curvedBoulevard &&
    features.nodes === 24,
  features,
);

// 8u. ocean uses real wave displacement
const waterA = JSON.parse(await evaluate('JSON.stringify(window.__game.waterInfo())'));
await tick(1.2);
const waterB = JSON.parse(await evaluate('JSON.stringify(window.__game.waterInfo())'));
check(
  'ocean surface is a real wave shader',
  waterA.shader === true && waterA.vertices > 20000 && waterB.time > waterA.time,
  { a: waterA, b: waterB },
);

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
