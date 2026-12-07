import * as THREE from 'three';
import { WORLD } from './constants.ts';

const MAP_SIZE = 176;
const MAP_SPAN = 232;

const STYLES = `
#hud { position: fixed; inset: 0; pointer-events: none; z-index: 20;
  font-family: "Trebuchet MS", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
  color: #fff6ea; user-select: none; }
#hud .panel { position: absolute; background: rgba(16, 20, 28, 0.62);
  border-radius: 14px; padding: 10px 14px; backdrop-filter: blur(7px);
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.28); }
#hud-cash { top: 16px; right: 18px; text-align: right; min-width: 128px; }
#hud-cash .cash { font-size: 30px; font-weight: 800; letter-spacing: 0.5px;
  color: #7df7b8; text-shadow: 0 0 14px rgba(80, 255, 170, 0.35); }
#hud-cash .stars { margin-top: 3px; font-size: 21px; letter-spacing: 3px; color: #3c4250; }
#hud-cash .stars .on { color: #ffd34d; text-shadow: 0 0 12px rgba(255, 200, 60, 0.6); }
#hud-cash.flash .stars .on { animation: starPulse 0.5s infinite alternate; }
@keyframes starPulse { from { opacity: 1; } to { opacity: 0.25; } }
#hud-timer { top: 16px; left: 50%; transform: translateX(-50%); font-size: 20px;
  font-weight: 700; letter-spacing: 1px; display: none; }
#hud-timer .label { color: #ffe066; }
#hud-timer.low { color: #ff6b6b; animation: starPulse 0.6s infinite alternate; }
#hud-weapons { position: absolute; right: 18px; bottom: 58px; display: flex; gap: 8px; }
#hud-weapons .slot { width: 62px; height: 38px; border-radius: 10px;
  background: rgba(16, 20, 28, 0.68); border: 1.5px solid rgba(255, 240, 218, 0.16);
  display: flex; align-items: center; justify-content: center; position: relative;
  color: rgba(255, 246, 234, 0.5); transition: all .12s ease; }
#hud-weapons .slot svg { width: 42px; height: 20px; }
#hud-weapons .slot b { position: absolute; right: 5px; bottom: 2px; font-size: 10px; font-weight: 700; opacity: .6; }
#hud-weapons .slot.active { border-color: #ffd166; color: #fff6ea;
  background: rgba(60, 48, 20, 0.85); box-shadow: 0 0 14px rgba(255, 209, 102, 0.35); }
#hud-weapons .slot.active b { opacity: 1; color: #ffd166; }
#hud-car { position: absolute; right: 18px; bottom: 80px; width: 176px; height: 8px;
  border-radius: 4px; background: rgba(12, 16, 22, 0.72); overflow: hidden; display: none; }
#hud-car.show { display: block; }
#hud-car i { display: block; height: 100%; width: 100%; background: linear-gradient(90deg, #f97316, #facc15); }
#hud-car.low i { background: linear-gradient(90deg, #ef4444, #f97316); }
#hud-ammo { position: absolute; right: 20px; bottom: 34px; font-size: 13px; letter-spacing: .5px;
  color: #ffe9cf; opacity: .85; text-align: right; }
#hud-escape { position: absolute; top: 58px; left: 50%; transform: translateX(-50%);
  font-size: 13px; letter-spacing: 1px; color: #ffd166; opacity: 0; transition: opacity .2s ease; }
#hud-escape.show { opacity: .92; }
#hud-escape b { color: #7df7b8; font-weight: 800; }
#hud-map { position: absolute; left: 18px; bottom: 18px; width: ${MAP_SIZE}px;
  height: ${MAP_SIZE}px; border-radius: 16px; background: rgba(10, 16, 22, 0.72);
  box-shadow: 0 8px 26px rgba(0, 0, 0, 0.35); }
#hud-speed { position: absolute; right: 18px; bottom: 20px; font-size: 15px;
  letter-spacing: 0.5px; color: #ffe9cf; opacity: 0.85; }
#hud-speed b { font-size: 26px; font-weight: 800; }
#hud-prompt { position: absolute; left: 50%; bottom: 128px; transform: translateX(-50%);
  font-size: 18px; font-weight: 700; padding: 9px 18px; border-radius: 999px;
  background: rgba(16, 20, 28, 0.72); opacity: 0; transition: opacity 0.18s ease;
  white-space: nowrap; }
#hud-prompt.show { opacity: 1; }
#hud-prompt kbd { display: inline-block; min-width: 26px; padding: 2px 7px; margin-right: 8px;
  border-radius: 7px; background: #ffd166; color: #20180c; font-weight: 800;
  font-family: inherit; font-size: 16px; }
#hud-toast { position: absolute; left: 50%; top: 22%; transform: translate(-50%, -8px);
  font-size: 34px; font-weight: 800; letter-spacing: 1px; opacity: 0;
  text-shadow: 0 4px 18px rgba(0, 0, 0, 0.5); transition: opacity 0.25s ease, transform 0.25s ease; }
#hud-toast.show { opacity: 1; transform: translate(-50%, 0); }
#hud-toast.good { color: #7df7b8; }
#hud-toast.bad { color: #ff7a7a; }
#hud-toast.info { color: #ffd166; }
#hud-sub { position: absolute; left: 50%; top: 30%; transform: translateX(-50%);
  font-size: 16px; color: #ffe9cf; opacity: 0; transition: opacity 0.25s ease; }
#hud-sub.show { opacity: 0.9; }
#hud-busted { position: absolute; inset: 0; display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 12px; opacity: 0;
  background: rgba(20, 6, 10, 0.55); transition: opacity 0.35s ease; }
#hud-busted.show { opacity: 1; }
#hud-busted span { font-size: 76px; font-weight: 900; letter-spacing: 8px; color: #ff4d5e;
  text-shadow: 0 0 34px rgba(255, 60, 80, 0.6); }
#hud-busted em { font-style: normal; font-size: 17px; color: #ffd9d9; letter-spacing: 2px; }
#hud-vitals { position: absolute; left: 18px; bottom: 204px; width: 176px; }
#hud-vitals .bar { height: 12px; border-radius: 6px; background: rgba(12, 16, 22, 0.72);
  overflow: hidden; box-shadow: 0 4px 14px rgba(0,0,0,.3); }
#hud-vitals .bar i { display: block; height: 100%; width: 100%;
  background: linear-gradient(90deg, #4ade80, #a3e635); transition: width .12s linear; }
#hud-vitals .bar.low i { background: linear-gradient(90deg, #f97316, #ef4444); }
#hud-vitals .ammo { margin-top: 6px; font-size: 13px; color: #ffe9cf; opacity: .85;
  letter-spacing: .5px; }
#hud-cross { position: absolute; left: 50%; top: 50%; width: 22px; height: 22px;
  transform: translate(-50%, -50%); opacity: .85; }
#hud-cross::before, #hud-cross::after { content: ''; position: absolute; background: rgba(255,255,255,.85);
  box-shadow: 0 0 4px rgba(0,0,0,.8); }
#hud-cross::before { left: 50%; top: 0; width: 2px; height: 100%; transform: translateX(-50%); }
#hud-cross::after { top: 50%; left: 0; height: 2px; width: 100%; transform: translateY(-50%); }
#hud-cross.hidden { display: none; }
#hud-wasted { position: absolute; inset: 0; display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 12px; opacity: 0;
  background: rgba(30, 6, 6, 0.6); transition: opacity .35s ease; }
#hud-wasted.show { opacity: 1; }
#hud-wasted span { font-size: 72px; font-weight: 900; letter-spacing: 9px; color: #ff5c6e;
  text-shadow: 0 0 34px rgba(255, 70, 90, .65); }
#hud-wasted em { font-style: normal; font-size: 17px; color: #ffd9d9; letter-spacing: 2px; }#hud-hint { position: absolute; left: 50%; bottom: 22px; transform: translateX(-50%);
  font-size: 13px; color: rgba(255, 246, 234, 0.55); letter-spacing: 1px; }
#hud-hint.hide { opacity: 0; }
`;

export interface MapState {
  playerX: number;
  playerZ: number;
  yaw: number;
  onFoot: boolean;
  police: { x: number; z: number }[];
  traffic: { x: number; z: number }[];
  pickup: { x: number; z: number };
  drop: { x: number; z: number } | null;
}

export class Hud {
  private readonly cashEl: HTMLDivElement;
  private readonly starsEl: HTMLDivElement;
  private readonly timerEl: HTMLDivElement;
  private readonly promptEl: HTMLDivElement;
  private readonly toastEl: HTMLDivElement;
  private readonly subEl: HTMLDivElement;
  private readonly bustedEl: HTMLDivElement;
  private readonly speedEl: HTMLDivElement;
  private readonly hintEl: HTMLDivElement;
  private readonly healthBar: HTMLDivElement;
  private readonly healthFill: HTMLElement;
  private readonly ammoEl: HTMLDivElement;
  private readonly carBar: HTMLDivElement;
  private readonly carFill: HTMLElement;
  private carPct = -1;
  private readonly weaponSlots: HTMLDivElement[];
  private readonly crossEl: HTMLDivElement;
  private readonly wastedEl: HTMLDivElement;
  private readonly escapeEl: HTMLDivElement;
  private health = -1;
  private ammoLabel = '';
  private weapon: 'fists' | 'pistol' | 'rifle' = 'pistol';
  private crossVisible = true;
  private readonly cashPanel: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private toastTimer = 0;
  private subTimer = 0;
  private stars = -1;
  private cash = -1;
  private flashPhase = 0;

  constructor(container: HTMLElement) {
    const style = document.createElement('style');
    style.textContent = STYLES;
    document.head.appendChild(style);

    const root = document.createElement('div');
    root.id = 'hud';
    root.innerHTML = `
      <div id="hud-cash" class="panel"><div class="cash">$0</div><div class="stars"></div></div>
      <div id="hud-timer" class="panel"><span class="label">送货</span> <span class="time">00:35</span></div>
      <canvas id="hud-map" width="${MAP_SIZE}" height="${MAP_SIZE}"></canvas>
      <div id="hud-speed"><b>0</b> km/h</div>
      <div id="hud-escape">甩开中 <b>0%</b></div>
      <div id="hud-prompt"></div>
      <div id="hud-toast"></div>
      <div id="hud-sub"></div>
      <div id="hud-vitals"><div class="bar"><i></i></div></div>
      <div id="hud-weapons">
        <div class="slot" data-weapon="rifle"><svg viewBox="0 0 64 24" fill="currentColor"><path d="M1 14h9l3-4h7l2 4h9v3h-9l-2 4h-6l-1-4H8v3H1z"/><rect x="30" y="10" width="10" height="3"/></svg><b>1</b></div>
        <div class="slot active" data-weapon="pistol"><svg viewBox="0 0 64 24" fill="currentColor"><path d="M14 8h22v5h-6l-2 7h-6l2-7H14z"/><rect x="34" y="10" width="8" height="3"/></svg><b>2</b></div>
        <div class="slot" data-weapon="fists"><svg viewBox="0 0 64 24" fill="currentColor"><path d="M18 9h22a5 5 0 0 1 5 5v2a7 7 0 0 1-7 7H22a7 7 0 0 1-7-7v-3a4 4 0 0 1 3-4z"/><rect x="22" y="11" width="2" height="10" fill="#1a1d24" opacity=".55"/><rect x="28" y="11" width="2" height="10" fill="#1a1d24" opacity=".55"/><rect x="34" y="11" width="2" height="10" fill="#1a1d24" opacity=".55"/></svg><b>3</b></div>
      </div>
      <div id="hud-car"><i></i></div>
      <div id="hud-ammo"></div>
      <div id="hud-cross"></div>
      <div id="hud-busted"><span>BUSTED</span><em>罚款 $150 · 已送回海滨大道</em></div>
      <div id="hud-wasted"><span>WASTED</span><em>医疗费 20% · 已送回海滨大道</em></div>
      <div id="hud-hint">点击画面：锁定视角 + 开启声音 · Esc 释放鼠标</div>
    `;
    container.appendChild(root);

    this.cashEl = root.querySelector('.cash') as HTMLDivElement;
    this.starsEl = root.querySelector('.stars') as HTMLDivElement;
    this.cashPanel = root.querySelector('#hud-cash') as HTMLDivElement;
    this.timerEl = root.querySelector('#hud-timer') as HTMLDivElement;
    this.promptEl = root.querySelector('#hud-prompt') as HTMLDivElement;
    this.toastEl = root.querySelector('#hud-toast') as HTMLDivElement;
    this.subEl = root.querySelector('#hud-sub') as HTMLDivElement;
    this.bustedEl = root.querySelector('#hud-busted') as HTMLDivElement;
    this.speedEl = root.querySelector('#hud-speed') as HTMLDivElement;
    this.hintEl = root.querySelector('#hud-hint') as HTMLDivElement;
    this.healthBar = root.querySelector('#hud-vitals .bar') as HTMLDivElement;
    this.healthFill = root.querySelector('#hud-vitals .bar i') as HTMLElement;
    this.ammoEl = root.querySelector('#hud-ammo') as HTMLDivElement;
    this.carBar = root.querySelector('#hud-car') as HTMLDivElement;
    this.carFill = root.querySelector('#hud-car i') as HTMLElement;
    this.weaponSlots = Array.from(root.querySelectorAll('#hud-weapons .slot')) as HTMLDivElement[];
    this.crossEl = root.querySelector('#hud-cross') as HTMLDivElement;
    this.wastedEl = root.querySelector('#hud-wasted') as HTMLDivElement;
    this.escapeEl = root.querySelector('#hud-escape') as HTMLDivElement;
    this.canvas = root.querySelector('#hud-map') as HTMLCanvasElement;
    this.ctx = this.canvas.getContext('2d');

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = MAP_SIZE * dpr;
    this.canvas.height = MAP_SIZE * dpr;
    this.ctx?.scale(dpr, dpr);

    this.setStars(0);
  }

  setCash(value: number): void {
    if (value === this.cash) return;
    this.cash = value;
    this.cashEl.textContent = `$${value}`;
  }

  setStars(count: number): void {
    if (count === this.stars) return;
    this.stars = count;
    let html = '';
    for (let i = 0; i < 3; i++) html += `<span class="${i < count ? 'on' : ''}">★</span>`;
    this.starsEl.innerHTML = html;
    this.cashPanel.classList.toggle('flash', count > 0);
  }

  setPrompt(text: string | null, key = 'F'): void {
    if (!text) {
      this.promptEl.classList.remove('show');
      return;
    }
    const html = `<kbd>${key}</kbd>${text}`;
    if (this.promptEl.innerHTML !== html) this.promptEl.innerHTML = html;
    this.promptEl.classList.add('show');
  }

  setTimer(seconds: number | null): void {
    if (seconds === null) {
      this.timerEl.style.display = 'none';
      return;
    }
    this.timerEl.style.display = 'block';
    const s = Math.max(0, Math.ceil(seconds));
    const t = this.timerEl.querySelector('.time');
    if (t) t.textContent = `00:${String(s).padStart(2, '0')}`;
    this.timerEl.classList.toggle('low', s <= 8);
  }

  setHealth(current: number, max: number): void {
    const pct = Math.max(0, Math.min(100, (current / max) * 100));
    if (Math.abs(pct - this.health) < 0.4) return;
    this.health = pct;
    this.healthFill.style.width = `${pct}%`;
    this.healthBar.classList.toggle('low', pct <= 32);
  }

  /** Vehicle condition while driving; null hides the bar. */
  setCarHealth(pct: number | null): void {
    if (pct === null) {
      this.carBar.classList.remove('show');
      this.carPct = -1;
      return;
    }
    const clamped = Math.max(0, Math.min(100, pct));
    if (Math.abs(clamped - this.carPct) < 0.5) return;
    this.carPct = clamped;
    this.carBar.classList.add('show');
    this.carBar.classList.toggle('low', clamped <= 30);
    this.carFill.style.width = clamped + '%';
  }

  setWeapon(weapon: 'fists' | 'pistol' | 'rifle'): void {
    if (weapon === this.weapon) return;
    this.weapon = weapon;
    this.ammoLabel = '';
    for (const slot of this.weaponSlots) {
      slot.classList.toggle('active', slot.dataset.weapon === weapon);
    }
  }

  setAmmo(magazine: number, reserve: number): void {
    const label =
      this.weapon === 'fists' ? '近战' : `${magazine} / ${reserve}`;
    if (label === this.ammoLabel) return;
    this.ammoLabel = label;
    this.ammoEl.textContent = label;
  }

  setCrosshair(visible: boolean): void {
    if (visible === this.crossVisible) return;
    this.crossVisible = visible;
    this.crossEl.classList.toggle('hidden', !visible);
  }

  /** 0..1 progress while losing the cops, or null to hide. */
  setEscape(progress: number | null): void {
    if (progress === null) {
      this.escapeEl.classList.remove('show');
      return;
    }
    this.escapeEl.classList.add('show');
    this.escapeEl.innerHTML = '甩开中 <b>' + Math.round(Math.min(1, progress) * 100) + '%</b>';
  }

  showWasted(): void {
    this.wastedEl.classList.add('show');
  }

  hideWasted(): void {
    this.wastedEl.classList.remove('show');
  }

  setSpeed(kmh: number, driving: boolean): void {
    this.speedEl.style.opacity = driving ? '0.9' : '0.35';
    this.speedEl.innerHTML = `<b>${Math.round(kmh)}</b> km/h`;
  }

  toast(text: string, kind: 'good' | 'bad' | 'info' = 'info'): void {
    this.toastEl.textContent = text;
    this.toastEl.className = `show ${kind}`;
    this.toastTimer = 1.8;
  }

  subtitle(text: string, seconds = 2.4): void {
    this.subEl.textContent = text;
    this.subEl.classList.add('show');
    this.subTimer = seconds;
  }

  showBusted(): void {
    this.bustedEl.classList.add('show');
    this.toastTimer = 0;
  }

  hideBusted(): void {
    this.bustedEl.classList.remove('show');
  }

  hideHint(): void {
    this.hintEl.classList.add('hide');
  }

  setHint(text: string): void {
    this.hintEl.textContent = text;
    this.hintEl.classList.remove('hide');
  }

  update(dt: number): void {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.remove('show');
    }
    if (this.subTimer > 0) {
      this.subTimer -= dt;
      if (this.subTimer <= 0) this.subEl.classList.remove('show');
    }
    this.flashPhase += dt;
  }

  drawMap(state: MapState): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const size = MAP_SIZE;
    const scale = size / MAP_SPAN;
    const toMap = (wx: number, wz: number): [number, number] => [
      (wx + MAP_SPAN / 2) * scale,
      (wz + MAP_SPAN / 2) * scale,
    ];

    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(0, 0, size, size, 14);
    ctx.clip();

    // Sea.
    const [, seaY] = toMap(0, -MAP_SPAN / 2);
    const [seaX] = toMap(WORLD.waterlineX, 0);
    const grad = ctx.createLinearGradient(seaX, 0, size, 0);
    grad.addColorStop(0, '#1d5677');
    grad.addColorStop(1, '#123b56');
    ctx.fillStyle = grad;
    ctx.fillRect(seaX, 0, size - seaX, size);
    void seaY;

    // Sand.
    const [sandX0] = toMap(WORLD.beachStartX, 0);
    ctx.fillStyle = '#c9b184';
    ctx.fillRect(sandX0, 0, seaX - sandX0, size);

    // City ground.
    ctx.fillStyle = '#191d26';
    ctx.fillRect(0, 0, sandX0, size);

    // Blocks.
    ctx.fillStyle = '#2c333f';
    for (const bx of [-54, -18, 18, 54]) {
      for (const bz of [-54, -18, 18, 54]) {
        const [mx, my] = toMap(bx - 12, bz - 12);
        ctx.fillRect(mx, my, 24 * scale, 24 * scale);
      }
    }

    // Roads.
    ctx.strokeStyle = '#454b57';
    ctx.lineWidth = 12 * scale;
    for (const c of WORLD.roadCoords) {
      const [vx] = toMap(c, 0);
      ctx.beginPath();
      ctx.moveTo(vx, 0);
      ctx.lineTo(vx, size);
      ctx.stroke();
      const [, hz] = toMap(0, c);
      ctx.beginPath();
      ctx.moveTo(0, hz);
      ctx.lineTo(size, hz);
      ctx.stroke();
    }

    // Mission markers.
    const dot = (wx: number, wz: number, color: string, r: number, pulse: boolean): void => {
      const [x, y] = toMap(wx, wz);
      ctx.beginPath();
      ctx.fillStyle = color;
      const rr = pulse ? r + Math.sin(this.flashPhase * 5) * 1.6 : r;
      ctx.arc(x, y, rr, 0, Math.PI * 2);
      ctx.fill();
    };
    dot(state.pickup.x, state.pickup.z, '#ffe600', 4, true);
    if (state.drop) dot(state.drop.x, state.drop.z, '#00f5d4', 4.5, true);

    // Traffic.
    for (const c of state.traffic) dot(c.x, c.z, '#9aa2ad', 2.2, false);

    // Police: alternating red / blue.
    state.police.forEach((c, i) => {
      const [x, y] = toMap(c.x, c.z);
      ctx.beginPath();
      ctx.fillStyle = Math.floor(this.flashPhase * 6) % 2 === 0 ? (i % 2 ? '#4d8bff' : '#ff3b48') : i % 2 ? '#ff3b48' : '#4d8bff';
      ctx.arc(x, y, 3.4, 0, Math.PI * 2);
      ctx.fill();
    });

    // Player arrow.
    const [px, py] = toMap(state.playerX, state.playerZ);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(Math.PI - state.yaw);
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(5, 5);
    ctx.lineTo(0, 2.4);
    ctx.lineTo(-5, 5);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = '#ffb703';
    ctx.shadowBlur = 8;
    ctx.fill();
    ctx.restore();

    ctx.restore();
  }

  get starCount(): number {
    return this.stars;
  }
}

export function worldVector(x: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x, 0, z);
}
