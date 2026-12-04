import type { MinimapFrame } from '../types/protocol';

const STYLE_ID = 'sunset-coast-hud-style';

const CSS = `
.sc-hud { position: fixed; inset: 0; pointer-events: none; z-index: 20; font-family: "Futura", "Trebuchet MS", "Noto Sans SC", system-ui, sans-serif; color: #fff6e6; }
.sc-hud__vignette { position: absolute; inset: 0; background: radial-gradient(ellipse at 50% 48%, rgba(10,6,14,0) 48%, rgba(15,8,18,0.24) 82%, rgba(10,5,15,0.42) 100%); }
.sc-hud__status { position: absolute; left: 30px; top: 26px; display: grid; gap: 7px; text-shadow: 0 2px 14px rgba(18,9,20,0.7); }
.sc-hud__cash { display: flex; align-items: baseline; gap: 8px; font-family: Georgia, "Times New Roman", serif; font-size: 22px; letter-spacing: 0.1em; color: #ffe5ae; }
.sc-hud__cash-label { font-family: "Futura", "Trebuchet MS", "Noto Sans SC", sans-serif; font-size: 9px; letter-spacing: 0.3em; color: rgba(255, 232, 196, 0.64); }
.sc-hud__wanted { display: flex; align-items: center; gap: 8px; font-size: 10px; letter-spacing: 0.28em; color: rgba(255,238,213,0.72); }
.sc-hud__stars { display: inline-flex; gap: 3px; font-size: 17px; letter-spacing: 0; color: #45404d; }
.sc-hud__stars .is-on { color: #ffd166; text-shadow: 0 0 10px rgba(255,196,88,0.9); }
.sc-hud__mission { font-size: 10px; letter-spacing: 0.24em; color: rgba(199,244,235,0.82); max-width: 280px; }
.sc-hud__radio { display: flex; align-items: center; gap: 7px; font-size: 9px; letter-spacing: 0.2em; color: rgba(255, 232, 196, 0.62); }
.sc-hud__bars { display: inline-flex; align-items: flex-end; gap: 2px; height: 10px; }
.sc-hud__bars i { display: block; width: 2px; background: #ffd166; opacity: 0.85; animation: sc-eq 1.1s ease-in-out infinite; }
.sc-hud__bars i:nth-child(1) { height: 4px; animation-delay: -0.2s; }
.sc-hud__bars i:nth-child(2) { height: 8px; animation-delay: -0.6s; }
.sc-hud__bars i:nth-child(3) { height: 6px; animation-delay: -0.35s; }
.sc-hud__bars i:nth-child(4) { height: 9px; animation-delay: -0.8s; }
.sc-hud__radio.is-siren { color: #ffb1a2; }
.sc-hud__radio.is-siren .sc-hud__bars i { background: #ff6f61; animation-duration: 0.45s; }
.sc-hud__banner { position: absolute; left: 50%; top: 146px; transform: translate(-50%, -6px); padding: 8px 20px; border: 1px solid rgba(255, 214, 160, 0.4); border-radius: 6px; background: rgba(33, 17, 28, 0.62); box-shadow: 0 10px 30px rgba(20, 8, 20, 0.32); font-size: 12px; letter-spacing: 0.16em; color: #ffe6bc; opacity: 0; transition: opacity 160ms ease, transform 160ms ease; white-space: nowrap; }
.sc-hud__banner.is-visible { opacity: 1; transform: translate(-50%, 0); }
.sc-hud__banner.is-alert { border-color: rgba(255, 110, 104, 0.62); color: #ffd2c4; }
.sc-hud__arrest { position: absolute; left: 30px; top: 126px; width: 150px; height: 3px; background: rgba(255, 240, 215, 0.14); opacity: 0; transition: opacity 160ms ease; }
.sc-hud__arrest.is-visible { opacity: 1; }
.sc-hud__arrest-fill { height: 100%; width: 0%; background: linear-gradient(90deg, #ffb36b, #ff5c5c); }
.sc-hud__brand { position: absolute; left: 30px; bottom: 26px; text-shadow: 0 2px 16px rgba(18,9,20,0.64); }
.sc-hud__wordmark { font-family: Georgia, "Times New Roman", serif; font-size: 25px; line-height: 1; letter-spacing: 0.22em; color: #fff2dc; }
.sc-hud__subtitle { margin-top: 8px; font-size: 11px; letter-spacing: 0.34em; color: rgba(255,238,213,0.74); }
.sc-hud__hint { position: absolute; right: 30px; bottom: 28px; display: flex; align-items: center; gap: 10px; padding: 7px 11px; border: 1px solid rgba(255, 240, 215, 0.16); border-radius: 8px; background: rgba(26, 16, 30, 0.42); backdrop-filter: blur(6px); box-shadow: 0 6px 20px rgba(12,7,16,0.24); font-size: 12px; letter-spacing: 0.08em; color: rgba(255,247,232,0.86); text-shadow: 0 2px 12px rgba(18,9,20,0.8); }
.sc-hud__key { display: inline-flex; justify-content: center; align-items: center; min-width: 22px; height: 22px; padding: 0 6px; border: 1px solid rgba(255,240,215,0.46); border-radius: 4px; background: rgba(30,19,32,0.38); box-shadow: inset 0 0 0 1px rgba(255,255,255,0.06); font-size: 10px; letter-spacing: 0.04em; }
.sc-hud__hint-copy { opacity: 0.82; }
.sc-hud__prompt { position: absolute; left: 50%; bottom: 82px; display: flex; align-items: center; gap: 12px; padding: 9px 18px; border: 1px solid rgba(255, 238, 210, 0.22); border-radius: 9px; background: rgba(25, 16, 30, 0.46); box-shadow: 0 8px 28px rgba(15, 8, 20, 0.28); backdrop-filter: blur(7px); opacity: 0; transform: translate(-50%, 6px); transition: opacity 150ms ease, transform 150ms ease; }
.sc-hud__prompt.is-visible { opacity: 1; transform: translate(-50%, 0); }
.sc-hud__prompt-label { font-size: 9px; letter-spacing: 0.28em; color: #ffd49a; }
.sc-hud__prompt-hint { font-size: 12px; letter-spacing: 0.12em; color: #fff4e2; }
.sc-hud__minimap { position: absolute; right: 26px; top: 26px; width: 160px; height: 160px; border-radius: 50%; overflow: hidden; border: 1px solid rgba(255, 233, 198, 0.52); background: radial-gradient(circle at 50% 50%, #243231, #17201f 74%); box-shadow: 0 10px 34px rgba(12,8,18,0.5), inset 0 0 0 4px rgba(20,14,24,0.36), inset 0 0 32px rgba(0,0,0,0.36); }
.sc-hud__minimap canvas { width: 100%; height: 100%; display: block; }
.sc-hud__minimap::after { content: ""; position: absolute; inset: 5px; border-radius: 50%; border: 1px solid rgba(255, 241, 216, 0.16); pointer-events: none; }
.sc-hud__compass { position: absolute; left: 50%; top: 7px; transform: translateX(-50%); font-family: Georgia, serif; font-size: 10px; letter-spacing: 0.12em; color: rgba(255, 241, 216, 0.78); text-shadow: 0 1px 6px rgba(10,8,12,0.8); }
.sc-hud__minimap-caption { position: absolute; left: 50%; bottom: 9px; transform: translateX(-50%); font-size: 8px; letter-spacing: 0.22em; color: rgba(255, 240, 214, 0.66); text-shadow: 0 1px 5px rgba(10,8,12,0.9); white-space: nowrap; }
.sc-hud__timer { position: absolute; left: 50%; top: 26px; transform: translate(-50%, -8px); display: grid; justify-items: center; gap: 5px; padding: 8px 18px 9px; border: 1px solid rgba(255, 213, 153, 0.36); border-radius: 8px; background: rgba(26, 16, 28, 0.66); box-shadow: 0 10px 28px rgba(15,8,20,0.36); opacity: 0; transition: opacity 180ms ease, transform 180ms ease; }
.sc-hud__timer.is-visible { opacity: 1; transform: translate(-50%, 0); }
.sc-hud__timer-top { display: flex; align-items: baseline; gap: 10px; }
.sc-hud__timer-label { font-size: 9px; letter-spacing: 0.24em; color: #ffd49a; }
.sc-hud__timer-value { font-family: "Futura", "Trebuchet MS", monospace; font-size: 18px; letter-spacing: 0.12em; color: #fff1cf; }
.sc-hud__timer-track { width: 100%; height: 2px; background: rgba(255, 239, 213, 0.16); overflow: hidden; }
.sc-hud__timer-fill { height: 100%; width: 100%; background: linear-gradient(90deg, #7fe8d7, #ffd166 72%, #ff8a65); }
.sc-hud__timer-target { font-size: 10px; letter-spacing: 0.16em; color: rgba(255, 243, 224, 0.8); }
.sc-hud__loader { position: fixed; inset: 0; z-index: 40; display: grid; place-items: center; background: radial-gradient(ellipse at 50% 68%, #d58c79 0%, #7b5175 40%, #292d51 100%); transition: opacity 700ms ease, visibility 700ms ease; }
.sc-hud__loader.is-ready { opacity: 0; visibility: hidden; }
.sc-hud__loader-card { text-align: center; transform: translateY(-6vh); }
.sc-hud__loader-title { font-family: Georgia, "Times New Roman", serif; font-size: clamp(32px, 5vw, 64px); letter-spacing: 0.2em; color: #fff4df; text-shadow: 0 4px 32px rgba(34,12,30,0.55); }
.sc-hud__loader-sub { margin-top: 14px; font-size: 12px; letter-spacing: 0.42em; color: rgba(255,241,218,0.78); }
.sc-hud__loader-line { width: 132px; height: 1px; margin: 30px auto 0; background: linear-gradient(90deg, transparent, rgba(255,240,214,0.8), transparent); animation: sc-pulse 1.8s ease-in-out infinite; }
.sc-hud__loader-note { margin-top: 20px; font-size: 12px; letter-spacing: 0.18em; color: rgba(255,239,215,0.65); }
@keyframes sc-pulse { 0%,100% { opacity: 0.3; transform: scaleX(0.72); } 50% { opacity: 1; transform: scaleX(1); } }
@keyframes sc-eq { 0%,100% { transform: scaleY(0.45); } 50% { transform: scaleY(1); } }
@media (max-width: 860px) {
  .sc-hud__status { left: 18px; top: 18px; }
  .sc-hud__brand { left: 18px; bottom: 18px; }
  .sc-hud__wordmark { font-size: 20px; }
  .sc-hud__hint { right: 18px; bottom: 18px; font-size: 10px; gap: 6px; }
  .sc-hud__hint-copy { display: none; }
  .sc-hud__minimap { width: 130px; height: 130px; right: 18px; top: 18px; }
  .sc-hud__timer { top: 18px; padding: 6px 13px 7px; }
  .sc-hud__timer-value { font-size: 15px; }
  .sc-hud__banner { top: 132px; font-size: 11px; }
  .sc-hud__arrest { top: 114px; }
  .sc-hud__prompt { bottom: 70px; }
}
`;

const MAP_MIN_X = -260;
const MAP_MAX_X = 200;
const MAP_MIN_Z = -240;
const MAP_MAX_Z = 240;
const MAP_PX = 1.6;
const MINIMAP_RANGE = 96;
const MINIMAP_SIZE = 320;

interface MapBlip {
  sx: number;
  sy: number;
  clamped: boolean;
}

/** Unified M4 chrome: status, timed mission readout, minimap and prompts. */
export class HudOverlay {
  private readonly root: HTMLDivElement;
  private readonly loader: HTMLDivElement;
  private readonly loaderNote: HTMLDivElement;
  private readonly hintRow: HTMLDivElement;
  private readonly prompt: HTMLDivElement;
  private readonly promptLabel: HTMLSpanElement;
  private readonly promptHint: HTMLSpanElement;
  private readonly cashValue: HTMLSpanElement;
  private readonly stars: HTMLSpanElement;
  private readonly mission: HTMLDivElement;
  private readonly banner: HTMLDivElement;
  private readonly arrest: HTMLDivElement;
  private readonly arrestFill: HTMLDivElement;
  private readonly radio: HTMLDivElement;
  private readonly radioCopy: HTMLSpanElement;
  private readonly minimapCanvas: HTMLCanvasElement;
  private readonly minimapContext: CanvasRenderingContext2D | null;
  private readonly staticMap: HTMLCanvasElement;
  private readonly timer: HTMLDivElement;
  private readonly timerValue: HTMLDivElement;
  private readonly timerFill: HTMLDivElement;
  private readonly timerTarget: HTMLDivElement;
  private lastPrompt: string | null = null;
  private lastLabel: string | null = null;
  private lastDriving: boolean | null = null;
  private lastCash: number | null = null;
  private lastStars = -1;
  private lastMission: string | null = null;
  private lastEngine: boolean | null = null;
  private lastSiren: boolean | null = null;
  private lastBanner: string | null = null;
  private bannerAlert = false;
  private arrestVisible = false;
  private lastArrestPercent = -1;
  private timerVisible = false;
  private lastTimerValue = '';
  private lastTimerFill = -1;
  private lastTimerTarget = '';
  private minimapTick = 0;

  constructor(parent: HTMLElement) {
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = CSS;
      document.head.appendChild(style);
    }
    this.root = document.createElement('div');
    this.root.className = 'sc-hud';
    this.root.innerHTML = `
      <div class="sc-hud__vignette"></div>
      <div class="sc-hud__status">
        <div class="sc-hud__cash"><span class="sc-hud__cash-label">现金</span><span class="sc-hud__cash-value">$1,000</span></div>
        <div class="sc-hud__wanted"><span>通缉</span><span class="sc-hud__stars"></span></div>
        <div class="sc-hud__mission">自由漫步 · 海洋大道</div>
        <div class="sc-hud__radio"><span class="sc-hud__bars"><i></i><i></i><i></i><i></i></span><span class="sc-hud__radio-copy">海岸电台 · 落日 FM</span></div>
      </div>
      <div class="sc-hud__arrest"><div class="sc-hud__arrest-fill"></div></div>
      <div class="sc-hud__timer">
        <div class="sc-hud__timer-top"><span class="sc-hud__timer-label">限时送达</span><span class="sc-hud__timer-value">00:45</span></div>
        <div class="sc-hud__timer-track"><div class="sc-hud__timer-fill"></div></div>
        <div class="sc-hud__timer-target">目的地 · 棕榈环岛</div>
      </div>
      <div class="sc-hud__banner" aria-live="polite"></div>
      <div class="sc-hud__minimap">
        <canvas width="320" height="320" aria-label="实时小地图"></canvas>
        <span class="sc-hud__compass">N</span>
        <span class="sc-hud__minimap-caption">海岸地图 · 实时</span>
      </div>
      <div class="sc-hud__brand">
        <div class="sc-hud__wordmark">SUNSET COAST</div>
        <div class="sc-hud__subtitle">迈阿密南滩 · 黄金时刻</div>
      </div>
      <div class="sc-hud__hint">
        <span class="sc-hud__key">W</span><span class="sc-hud__key">A</span><span class="sc-hud__key">S</span><span class="sc-hud__key">D</span>
        <span class="sc-hud__hint-copy">行走</span>
        <span class="sc-hud__key">SHIFT</span><span class="sc-hud__hint-copy">奔跑</span>
        <span class="sc-hud__key">← →</span><span class="sc-hud__hint-copy">环视</span>
      </div>
      <div class="sc-hud__prompt" aria-live="polite">
        <span class="sc-hud__prompt-label"></span>
        <span class="sc-hud__prompt-hint"></span>
      </div>
    `;
    parent.appendChild(this.root);
    this.hintRow = this.root.querySelector('.sc-hud__hint') as HTMLDivElement;
    this.prompt = this.root.querySelector('.sc-hud__prompt') as HTMLDivElement;
    this.promptLabel = this.root.querySelector('.sc-hud__prompt-label') as HTMLSpanElement;
    this.promptHint = this.root.querySelector('.sc-hud__prompt-hint') as HTMLSpanElement;
    this.cashValue = this.root.querySelector('.sc-hud__cash-value') as HTMLSpanElement;
    this.stars = this.root.querySelector('.sc-hud__stars') as HTMLSpanElement;
    this.mission = this.root.querySelector('.sc-hud__mission') as HTMLDivElement;
    this.radio = this.root.querySelector('.sc-hud__radio') as HTMLDivElement;
    this.radioCopy = this.root.querySelector('.sc-hud__radio-copy') as HTMLSpanElement;
    this.banner = this.root.querySelector('.sc-hud__banner') as HTMLDivElement;
    this.arrest = this.root.querySelector('.sc-hud__arrest') as HTMLDivElement;
    this.arrestFill = this.root.querySelector('.sc-hud__arrest-fill') as HTMLDivElement;
    this.minimapCanvas = this.root.querySelector('.sc-hud__minimap canvas') as HTMLCanvasElement;
    this.minimapContext = this.minimapCanvas.getContext('2d');
    this.timer = this.root.querySelector('.sc-hud__timer') as HTMLDivElement;
    this.timerValue = this.root.querySelector('.sc-hud__timer-value') as HTMLDivElement;
    this.timerFill = this.root.querySelector('.sc-hud__timer-fill') as HTMLDivElement;
    this.timerTarget = this.root.querySelector('.sc-hud__timer-target') as HTMLDivElement;
    this.staticMap = this.buildStaticMap();

    this.loader = document.createElement('div');
    this.loader.className = 'sc-hud__loader';
    this.loader.innerHTML = `
      <div class="sc-hud__loader-card">
        <div class="sc-hud__loader-title">SUNSET COAST</div>
        <div class="sc-hud__loader-sub">阳光海岸 · 落日街区</div>
        <div class="sc-hud__loader-line"></div>
        <div class="sc-hud__loader-note">正在加载海岸与街区…</div>
      </div>
    `;
    document.body.appendChild(this.loader);
    this.loaderNote = this.loader.querySelector('.sc-hud__loader-note') as HTMLDivElement;
    this.renderStars(0);
  }

  setLoadingNote(note: string): void {
    this.loaderNote.textContent = note;
  }

  /** Context prompt and driving-mode control legend. */
  setPrompt(label: string | null, hint: string | null, driving: boolean): void {
    if (driving !== this.lastDriving) {
      this.lastDriving = driving;
      this.hintRow.innerHTML = driving
        ? `<span class="sc-hud__key">W</span><span class="sc-hud__key">A</span><span class="sc-hud__key">S</span><span class="sc-hud__key">D</span><span class="sc-hud__hint-copy">驾驶</span><span class="sc-hud__key">SPACE</span><span class="sc-hud__hint-copy">手刹漂移</span><span class="sc-hud__key">L</span><span class="sc-hud__hint-copy">车灯</span><span class="sc-hud__key">H</span><span class="sc-hud__hint-copy">喇叭</span><span class="sc-hud__key">F</span><span class="sc-hud__hint-copy">下车</span>`
        : `<span class="sc-hud__key">W</span><span class="sc-hud__key">A</span><span class="sc-hud__key">S</span><span class="sc-hud__key">D</span><span class="sc-hud__hint-copy">行走</span><span class="sc-hud__key">SHIFT</span><span class="sc-hud__hint-copy">奔跑</span><span class="sc-hud__key">F</span><span class="sc-hud__hint-copy">上车 / 抢车</span><span class="sc-hud__key">E</span><span class="sc-hud__hint-copy">接送任务</span><span class="sc-hud__key">← →</span><span class="sc-hud__hint-copy">环视</span>`;
    }
    if (label === this.lastLabel && hint === this.lastPrompt) return;
    this.lastLabel = label;
    this.lastPrompt = hint;
    this.prompt.classList.toggle('is-visible', Boolean(hint));
    this.promptLabel.textContent = label ?? '';
    this.promptHint.textContent = hint ?? '';
  }

  setStatus(cash: number, stars: number, missionLabel: string): void {
    if (cash !== this.lastCash) {
      this.lastCash = cash;
      this.cashValue.textContent = `$${Math.round(cash).toLocaleString('en-US')}`;
    }
    if (stars !== this.lastStars) this.renderStars(stars);
    if (missionLabel !== this.lastMission) {
      this.lastMission = missionLabel;
      this.mission.textContent = missionLabel;
    }
  }

  /** Shows which procedural/tracked layer of the soundscape is leading. */
  setAudioStatus(engineActive: boolean, siren: boolean): void {
    if (engineActive === this.lastEngine && siren === this.lastSiren) return;
    this.lastEngine = engineActive;
    this.lastSiren = siren;
    this.radio.classList.toggle('is-siren', siren);
    this.radioCopy.textContent = siren
      ? '警笛逼近 · 落日 FM'
      : engineActive
        ? '引擎低鸣 · 落日 FM'
        : '海岸电台 · 落日 FM';
  }

  /** Top-centre countdown; hidden whenever no delivery is in progress. */
  setMissionTimer(
    active: boolean,
    timeLeft: number,
    timeLimit: number,
    targetLabel: string,
  ): void {
    if (active !== this.timerVisible) {
      this.timerVisible = active;
      this.timer.classList.toggle('is-visible', active);
    }
    if (!active) return;
    const safe = Math.max(0, Math.ceil(timeLeft));
    const minutes = Math.floor(safe / 60);
    const seconds = safe % 60;
    const text = `${minutes.toString().padStart(2, '0')}:${seconds
      .toString()
      .padStart(2, '0')}`;
    if (text !== this.lastTimerValue) {
      this.lastTimerValue = text;
      this.timerValue.textContent = text;
    }
    const fill = Math.round(Math.max(0, Math.min(1, timeLeft / timeLimit)) * 1000) / 10;
    if (fill !== this.lastTimerFill) {
      this.lastTimerFill = fill;
      this.timerFill.style.width = `${fill}%`;
    }
    if (targetLabel !== this.lastTimerTarget) {
      this.lastTimerTarget = targetLabel;
      this.timerTarget.textContent = `目的地 · ${targetLabel}`;
    }
  }

  /** Draws the live circular minimap from a read-only simulation frame. */
  updateMinimap(frame: MinimapFrame): void {
    const ctx = this.minimapContext;
    if (!ctx) return;
    this.minimapTick += 1;
    const size = MINIMAP_SIZE;
    const center = size / 2;
    const scale = size / (MINIMAP_RANGE * 2);
    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath();
    ctx.arc(center, center, center - 3, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#1d2a29';
    ctx.fillRect(0, 0, size, size);

    const source = MINIMAP_RANGE * 2 * MAP_PX;
    const sourceX = (frame.playerX - MAP_MIN_X) * MAP_PX - source / 2;
    const sourceY = (frame.playerZ - MAP_MIN_Z) * MAP_PX - source / 2;
    ctx.drawImage(this.staticMap, sourceX, sourceY, source, source, 0, 0, size, size);

    const toMap = (x: number, z: number): MapBlip => {
      let sx = center + (x - frame.playerX) * scale;
      let sy = center + (z - frame.playerZ) * scale;
      const dx = sx - center;
      const dy = sy - center;
      const distance = Math.hypot(dx, dy);
      const limit = center - 13;
      let clamped = false;
      if (distance > limit) {
        const factor = limit / distance;
        sx = center + dx * factor;
        sy = center + dy * factor;
        clamped = true;
      }
      return { sx, sy, clamped };
    };

    const target = frame.missionActive ? toMap(frame.dropoffX, frame.dropoffZ) : null;
    if (target) {
      ctx.save();
      ctx.strokeStyle = 'rgba(127, 232, 215, 0.5)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 6]);
      ctx.beginPath();
      ctx.moveTo(center, center);
      ctx.lineTo(target.sx, target.sy);
      ctx.stroke();
      ctx.restore();
    }

    for (const vehicle of frame.vehicles) {
      const blip = toMap(vehicle.x, vehicle.z);
      if (blip.clamped) continue;
      if (vehicle.police) {
        const flash = (Math.sin(this.minimapTick * 0.28) + 1) / 2;
        ctx.fillStyle = vehicle.pursuing
          ? flash > 0.5
            ? '#ff5a4a'
            : '#5a9bff'
          : '#9aa7c0';
        ctx.beginPath();
        ctx.arc(blip.sx, blip.sy, vehicle.pursuing ? 4.4 : 3.1, 0, Math.PI * 2);
        ctx.fill();
        if (vehicle.pursuing) {
          ctx.strokeStyle = 'rgba(255, 214, 160, 0.55)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(blip.sx, blip.sy, 7.4, 0, Math.PI * 2);
          ctx.stroke();
        }
      } else {
        ctx.fillStyle = vehicle.active ? '#ffe0a0' : 'rgba(238, 232, 218, 0.82)';
        ctx.beginPath();
        ctx.arc(blip.sx, blip.sy, vehicle.active ? 4 : 2.7, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    const pulse = 0.5 + 0.5 * Math.sin(this.minimapTick * 0.18);
    if (!frame.missionActive) {
      const pickup = toMap(frame.pickupX, frame.pickupZ);
      ctx.save();
      ctx.translate(pickup.sx, pickup.sy);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#ffc46b';
      ctx.shadowColor = 'rgba(255, 196, 107, 0.9)';
      ctx.shadowBlur = 9 + pulse * 5;
      const size = 6.5 + pulse * 1.3;
      ctx.fillRect(-size / 2, -size / 2, size, size);
      ctx.restore();
    } else if (target) {
      ctx.save();
      ctx.translate(target.sx, target.sy);
      ctx.strokeStyle = '#7fe8d7';
      ctx.fillStyle = 'rgba(127, 232, 215, 0.2)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 7 + pulse * 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#d8fff6';
      ctx.beginPath();
      ctx.arc(0, 0, 3.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Player arrow points along the simulation yaw (+Z is south on screen).
    ctx.save();
    ctx.translate(center, center);
    ctx.rotate(Math.PI - frame.playerYaw);
    ctx.fillStyle = '#fff4de';
    ctx.strokeStyle = 'rgba(28, 18, 24, 0.75)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(6.2, 7);
    ctx.lineTo(0, 3.6);
    ctx.lineTo(-6.2, 7);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
    ctx.restore();
    ctx.restore();

    // Compass ring and north marker.
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 242, 219, 0.22)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(center, center, center - 6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  setBanner(text: string | null, alert = false): void {
    if (text === this.lastBanner && alert === this.bannerAlert) return;
    this.lastBanner = text;
    this.bannerAlert = alert;
    this.banner.textContent = text ?? '';
    this.banner.classList.toggle('is-visible', Boolean(text));
    this.banner.classList.toggle('is-alert', alert);
  }

  setArrestProgress(progress: number): void {
    const visible = progress > 0.001;
    if (visible !== this.arrestVisible) {
      this.arrestVisible = visible;
      this.arrest.classList.toggle('is-visible', visible);
    }
    const percent = Math.round(Math.min(1, progress) * 100);
    if (percent !== this.lastArrestPercent) {
      this.lastArrestPercent = percent;
      this.arrestFill.style.width = `${percent}%`;
    }
  }

  setReady(immediate = false): void {
    if (immediate) {
      this.loader.remove();
      return;
    }
    this.loader.classList.add('is-ready');
  }

  dispose(): void {
    this.root.remove();
    this.loader.remove();
  }

  private renderStars(stars: number): void {
    this.lastStars = stars;
    const clamped = Math.max(0, Math.min(3, stars));
    let html = '';
    for (let index = 0; index < 3; index += 1) {
      html += `<span class="${index < clamped ? 'is-on' : ''}">★</span>`;
    }
    this.stars.innerHTML = html;
  }

  /** Static top-down city fabric drawn once; the live map only pans it. */
  private buildStaticMap(): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round((MAP_MAX_X - MAP_MIN_X) * MAP_PX);
    canvas.height = Math.round((MAP_MAX_Z - MAP_MIN_Z) * MAP_PX);
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;
    const x = (value: number): number => (value - MAP_MIN_X) * MAP_PX;
    const y = (value: number): number => (value - MAP_MIN_Z) * MAP_PX;
    const rect = (minX: number, maxX: number, minZ: number, maxZ: number): void => {
      ctx.fillRect(x(minX), y(minZ), (maxX - minX) * MAP_PX, (maxZ - minZ) * MAP_PX);
    };

    ctx.fillStyle = '#9d9382';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Sand, park and ocean bands on the east side.
    ctx.fillStyle = '#e6d5b2';
    rect(34, 120, MAP_MIN_Z, MAP_MAX_Z);
    ctx.fillStyle = '#55704c';
    rect(14, 34, MAP_MIN_Z, MAP_MAX_Z);
    const ocean = ctx.createLinearGradient(x(96), 0, x(MAP_MAX_X), 0);
    ocean.addColorStop(0, '#4f8f92');
    ocean.addColorStop(0.35, '#2d6571');
    ocean.addColorStop(1, '#173f4d');
    ctx.fillStyle = ocean;
    rect(96, MAP_MAX_X, MAP_MIN_Z, MAP_MAX_Z);
    ctx.fillStyle = 'rgba(244, 238, 216, 0.7)';
    rect(95, 98, MAP_MIN_Z, MAP_MAX_Z);

    // City block pads with simple pastel building masses.
    const xBlocks: Array<[number, number]> = [
      [-23, -8],
      [-51, -37],
      [-81, -65],
      [-111, -95],
      [-141, -125],
      [-171, -155],
    ];
    const zBlocks: Array<[number, number]> = [
      [-132, -87],
      [-73, -47],
      [-33, -7],
      [7, 33],
      [47, 73],
      [87, 132],
    ];
    const palette = ['#d8c7ad', '#c6b79f', '#ddd0ba', '#cbb89e'];
    let blockIndex = 0;
    for (const [minX, maxX] of xBlocks) {
      for (const [minZ, maxZ] of zBlocks) {
        const intersectsRoundabout =
          minX < -35 && maxX > -78 && minZ < 22 && maxZ > -22;
        const intersectsLoop = minX < -93 && maxX > -139 && minZ < 27 && maxZ > -27;
        if (intersectsRoundabout || intersectsLoop) continue;
        ctx.fillStyle = '#c4b8a5';
        rect(minX, maxX, minZ, maxZ);
        const inset = 1.2;
        ctx.fillStyle = palette[blockIndex % palette.length]!;
        rect(
          minX + inset,
          maxX - inset,
          minZ + inset,
          maxZ - inset,
        );
        blockIndex += 1;
      }
    }

    // Road fabric.
    ctx.fillStyle = '#706b62';
    rect(5 - 7, 5 + 7, MAP_MIN_Z, MAP_MAX_Z);
    for (const roadX of [-30, -58, -88, -118, -148]) {
      rect(roadX - 7, roadX + 7, MAP_MIN_Z, MAP_MAX_Z);
    }
    for (const roadZ of [-80, -40, 0, 40, 80]) {
      rect(MAP_MIN_X, 14, roadZ - 7, roadZ + 7);
    }
    ctx.fillStyle = '#7f786d';
    for (const roadX of [5, -30, -58, -88, -118, -148]) {
      const width = roadX === 5 ? 2 : 1;
      ctx.fillRect(x(roadX) - width / 2, 0, width, canvas.height);
    }
    for (const roadZ of [-80, -40, 0, 40, 80]) {
      ctx.fillRect(0, y(roadZ) - 0.7, x(14), 1.4);
    }

    // Central Palm Roundabout and the western loop.
    ctx.fillStyle = '#706b62';
    ctx.beginPath();
    ctx.arc(x(-56), y(0), 20 * MAP_PX, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#4f6b47';
    ctx.beginPath();
    ctx.arc(x(-56), y(0), 9 * MAP_PX, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(247, 233, 204, 0.75)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(x(-56), y(0), 20 * MAP_PX, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#706b62';
    ctx.beginPath();
    ctx.arc(x(-110), y(0), 23 * MAP_PX, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#4f6b47';
    ctx.beginPath();
    ctx.arc(x(-110), y(0), 10 * MAP_PX, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(247, 233, 204, 0.7)';
    ctx.beginPath();
    ctx.arc(x(-110), y(0), 23 * MAP_PX, 0, Math.PI * 2);
    ctx.stroke();

    // Palm park hatch and walkway.
    ctx.strokeStyle = 'rgba(255, 241, 206, 0.42)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x(18), 0);
    ctx.lineTo(x(18), canvas.height);
    ctx.stroke();
    for (let index = 0; index < 26; index += 1) {
      const palmZ = MAP_MIN_Z + 8 + index * 17;
      const palmX = 23 + (index % 3) * 3.2;
      ctx.fillStyle = index % 2 === 0 ? '#6d8b58' : '#416243';
      ctx.beginPath();
      ctx.arc(x(palmX), y(palmZ), 1.7, 0, Math.PI * 2);
      ctx.fill();
    }

    // Beach access ramps and surf line.
    ctx.fillStyle = 'rgba(126, 108, 84, 0.75)';
    for (const rampZ of [-48, 0, 48]) {
      rect(14, 34, rampZ - 6, rampZ + 6);
    }
    ctx.strokeStyle = 'rgba(246, 242, 228, 0.7)';
    ctx.lineWidth = 1;
    for (let index = 0; index < 5; index += 1) {
      ctx.beginPath();
      ctx.moveTo(x(97.5 + index * 2.2), 0);
      ctx.lineTo(x(96 + index * 2.2), canvas.height);
      ctx.stroke();
    }

    // Subdued map lettering.
    ctx.save();
    ctx.translate(x(5), y(-118));
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = 'rgba(255, 243, 218, 0.48)';
    ctx.font = '600 8px "Trebuchet MS", sans-serif';
    ctx.letterSpacing = '1.6px';
    ctx.fillText('OCEAN DRIVE', 0, 0);
    ctx.restore();
    return canvas;
  }
}
