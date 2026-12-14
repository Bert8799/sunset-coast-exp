import { type VehicleHudSnapshot } from '../vehicles/InteractionController';
import { type SurfaceType } from '../vehicles/VehiclePhysics';
import {
  CITY_BLOCKS,
  OCEAN_DRIVE_HALF_WIDTH,
  RAMP_ZS,
  ROUNDABOUT_INNER_R,
  ROUNDABOUT_OUTER_R,
  SEAWALL_X,
  getOceanDriveCenterX,
} from '../world/WorldLayout';

export interface S1HudState {
  playerX: number;
  playerZ: number;
  playerYaw: number;
  twilightMode: boolean;
  pointerLocked: boolean;
  driving: VehicleHudSnapshot;
  nearestInteractable: { label: string; prompt: string } | null;
}

const SURFACE_LABELS: Record<SurfaceType, string> = {
  asphalt: '柏油路面',
  cobble: '石板步道',
  grass: '海滨草坪',
  sand: '白沙海滩',
};

const MINIMAP_SPAN = 210;

const MINIMAP_LANDMARKS = [
  { x: 19, z: 60, color: '#f4c96b' },
  { x: 19, z: 128, color: '#ff6b7a' },
  { x: 110, z: 120, color: '#39e6d0' },
] as const;

export class S1Hud {
  private readonly root: HTMLElement;
  private readonly starsEl: HTMLElement;
  private readonly zoneEl: HTMLElement;
  private readonly modeEl: HTMLElement;
  private readonly promptEl: HTMLElement;
  private readonly lockHintEl: HTMLElement;
  private readonly controlHintEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly speedoEl: HTMLElement;
  private readonly speedNumEl: HTMLElement;
  private readonly gearEl: HTMLElement;
  private readonly surfaceEl: HTMLElement;
  private readonly driftEl: HTMLElement;
  private readonly minimapCanvas: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D | null;
  private toastTimer = 0;
  private controlHintTimer = 8.0;

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.id = 'sunset-hud';
    this.root.innerHTML = `
      <div class="hud-top-right">
        <div class="hud-stats-row">
          <span class="hud-stars" id="hud-stars" aria-label="通缉等级 0">☆☆☆</span>
          <span class="hud-cash">$ 0</span>
        </div>
        <div class="hud-zone-row">
          <span class="hud-zone" id="hud-zone">海洋大道 · 南滩</span>
          <span class="hud-mode" id="hud-mode">☀ 黄金落日</span>
        </div>
      </div>

      <div class="hud-minimap-wrap">
        <canvas id="hud-minimap" width="152" height="152"></canvas>
        <div class="hud-minimap-label">N</div>
      </div>

      <div class="hud-bottom-center">
        <div class="hud-toast hidden" id="hud-toast"></div>
        <div class="hud-prompt hidden" id="hud-prompt"></div>
        <div class="hud-control-hint" id="hud-control-hint">[WASD] 移动 · [Shift] 奔跑 · [鼠标] 视角 · [F] 互动 · [T] 氛围切换 · [Esc] 释放鼠标</div>
        <div class="hud-lock-hint hidden" id="hud-lock-hint">点击画面锁定视角</div>
      </div>

      <div class="hud-speedo hidden" id="hud-speedo">
        <div class="hud-speedo-main">
          <span class="hud-speed-num" id="hud-speed-num">0</span>
          <span class="hud-speed-unit">km/h</span>
          <span class="hud-speed-gear" id="hud-speed-gear">N</span>
        </div>
        <div class="hud-speedo-meta">
          <span class="hud-drift-badge hidden" id="hud-drift-badge">DRIFT 漂移</span>
          <span class="hud-surface-tag" id="hud-surface-tag">柏油路面</span>
        </div>
      </div>
    `;
    container.appendChild(this.root);

    this.starsEl = this.root.querySelector('#hud-stars') as HTMLElement;
    this.zoneEl = this.root.querySelector('#hud-zone') as HTMLElement;
    this.modeEl = this.root.querySelector('#hud-mode') as HTMLElement;
    this.promptEl = this.root.querySelector('#hud-prompt') as HTMLElement;
    this.lockHintEl = this.root.querySelector('#hud-lock-hint') as HTMLElement;
    this.controlHintEl = this.root.querySelector('#hud-control-hint') as HTMLElement;
    this.toastEl = this.root.querySelector('#hud-toast') as HTMLElement;
    this.speedoEl = this.root.querySelector('#hud-speedo') as HTMLElement;
    this.speedNumEl = this.root.querySelector('#hud-speed-num') as HTMLElement;
    this.gearEl = this.root.querySelector('#hud-speed-gear') as HTMLElement;
    this.surfaceEl = this.root.querySelector('#hud-surface-tag') as HTMLElement;
    this.driftEl = this.root.querySelector('#hud-drift-badge') as HTMLElement;
    this.minimapCanvas = this.root.querySelector('#hud-minimap') as HTMLCanvasElement;
    this.minimapCtx = this.minimapCanvas.getContext('2d');
  }

  public showToast(text: string, duration = 4.0): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.remove('hidden');
    this.toastTimer = duration;
  }

  public update(dt: number, state: S1HudState): void {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.toastEl.classList.add('hidden');
      }
    }

    this.zoneEl.textContent = this.resolveZoneName(state.playerX, state.playerZ);
    this.modeEl.textContent = state.twilightMode ? '☾ 霓虹暮色' : '☀ 黄金落日';
    this.modeEl.classList.toggle('twilight', state.twilightMode);

    const d = state.driving;
    const wantedLevel = Math.max(0, Math.min(3, d.wantedLevel));
    this.starsEl.textContent = '★'.repeat(wantedLevel) + '☆'.repeat(3 - wantedLevel);
    this.starsEl.classList.toggle('wanted', wantedLevel > 0);
    this.starsEl.setAttribute('aria-label', `通缉等级 ${wantedLevel}`);

    if (this.controlHintTimer > 0) {
      this.controlHintTimer = Math.max(0, this.controlHintTimer - dt);
    }
    const showControls = this.controlHintTimer > 0 && !d.isDriving;
    this.controlHintEl.classList.toggle('hidden', !showControls);

    let showPrompt = true;
    this.promptEl.classList.remove('hidden');

    if (d.isDriving) {
      this.speedoEl.classList.remove('hidden');
      this.speedNumEl.textContent = String(d.speedKmh);
      this.gearEl.textContent = d.gear;
      this.surfaceEl.textContent = d.surface ? SURFACE_LABELS[d.surface] : '';
      this.driftEl.classList.toggle('hidden', !d.isDrifting);

      const lightHint = d.lightsOn ? '关灯' : '开灯';
      this.promptEl.textContent = `[F] 下车 · [Space] 漂移 · [L] ${lightHint}`;
      this.promptEl.classList.remove('highlight');
    } else {
      this.speedoEl.classList.add('hidden');
      if (d.nearestVehicle) {
        this.promptEl.textContent = `[F] 上车 · ${d.nearestVehicle.label}`;
        this.promptEl.classList.add('highlight');
      } else if (state.nearestInteractable) {
        this.promptEl.textContent = `[F] ${state.nearestInteractable.prompt}`;
        this.promptEl.classList.add('highlight');
      } else {
        this.promptEl.classList.add('hidden');
        this.promptEl.classList.remove('highlight');
        showPrompt = false;
      }
    }

    this.lockHintEl.classList.toggle(
      'hidden',
      state.pointerLocked || d.isDriving || showPrompt || showControls,
    );

    this.renderMinimap(state);
  }

  private resolveZoneName(x: number, z: number): string {
    if (x >= SEAWALL_X) return '白沙海滩 · 大西洋岸';
    if (x >= 60) {
      for (const rz of RAMP_ZS) {
        if (Math.abs(z - rz) <= 8) return '海堤斜坡通道';
      }
      return '海滨草坪公园';
    }
    if (Math.hypot(x, z) <= ROUNDABOUT_OUTER_R + 4) return '中心棕榈环岛';
    if (Math.abs(x - getOceanDriveCenterX(z)) <= 16) return '海洋大道 · Art Deco 街区';
    return '装饰艺术西区大道';
  }

  private renderMinimap(state: S1HudState): void {
    const ctx = this.minimapCtx;
    if (!ctx) return;

    const size = this.minimapCanvas.width;
    const half = size * 0.5;
    const scale = size / MINIMAP_SPAN;

    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath();
    ctx.arc(half, half, half - 2, 0, Math.PI * 2);
    ctx.clip();

    ctx.fillStyle = '#0c1422';
    ctx.fillRect(0, 0, size, size);

    const toX = (x: number): number => half + (x - state.playerX) * scale;
    const toY = (z: number): number => half + (z - state.playerZ) * scale;
    const band = (minX: number, maxX: number, color: string): void => {
      const left = Math.min(toX(minX), toX(maxX));
      const right = Math.max(toX(minX), toX(maxX));
      ctx.fillStyle = color;
      ctx.fillRect(left, 0, Math.max(1, right - left), size);
    };

    // City blocks and coastal bands.
    band(-220, 18, '#111927');
    for (const block of CITY_BLOCKS) {
      ctx.fillStyle = '#1b2434';
      ctx.fillRect(
        toX(block.minX),
        toY(block.minZ),
        (block.maxX - block.minX) * scale,
        (block.maxZ - block.minZ) * scale,
      );
    }
    band(48, SEAWALL_X, '#2e5c43');
    band(SEAWALL_X, 148, '#cdb58f');
    band(148, 174, '#1c6a73');

    ctx.strokeStyle = 'rgba(255, 244, 224, 0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(toX(148), 0);
    ctx.lineTo(toX(148), size);
    ctx.stroke();

    const traceCoast = (offset: number, lineWidthWorld: number, color: string): void => {
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidthWorld * scale;
      ctx.beginPath();
      for (let z = state.playerZ - 120; z <= state.playerZ + 120; z += 5) {
        const x = getOceanDriveCenterX(z) + offset;
        if (z === state.playerZ - 120) ctx.moveTo(toX(x), toY(z));
        else ctx.lineTo(toX(x), toY(z));
      }
      ctx.stroke();
    };

    traceCoast(0, OCEAN_DRIVE_HALF_WIDTH * 2, '#3b4252');
    traceCoast(10.5, 4.0, '#4d5363');
    traceCoast(9.6, 2.5, '#4d8f62');

    // West avenues.
    ctx.strokeStyle = '#343b4b';
    for (const avenueX of [-150, -90]) {
      ctx.lineWidth = 12 * scale;
      ctx.beginPath();
      ctx.moveTo(toX(avenueX), toY(state.playerZ - 118));
      ctx.lineTo(toX(avenueX), toY(state.playerZ + 118));
      ctx.stroke();
    }
    for (const avenueZ of [0, 130]) {
      ctx.lineWidth = 14 * scale;
      ctx.beginPath();
      ctx.moveTo(toX(-220), toY(avenueZ));
      ctx.lineTo(toX(getOceanDriveCenterX(avenueZ) - 8), toY(avenueZ));
      ctx.stroke();
    }

    // Roundabout ring.
    const roundaboutX = toX(0);
    const roundaboutY = toY(0);
    ctx.strokeStyle = '#3b4252';
    ctx.lineWidth = (ROUNDABOUT_OUTER_R - ROUNDABOUT_INNER_R) * scale;
    ctx.beginPath();
    ctx.arc(
      roundaboutX,
      roundaboutY,
      ((ROUNDABOUT_OUTER_R + ROUNDABOUT_INNER_R) * 0.5) * scale,
      0,
      Math.PI * 2,
    );
    ctx.stroke();

    for (const blip of MINIMAP_LANDMARKS) {
      const bx = toX(blip.x);
      const by = toY(blip.z);
      if (Math.hypot(bx - half, by - half) > half - 6) continue;
      ctx.fillStyle = blip.color;
      ctx.strokeStyle = '#0b111d';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(bx, by, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    for (const vehicle of state.driving.vehicleBlips) {
      if (vehicle.isCurrent) continue;
      const vx = toX(vehicle.x);
      const vy = toY(vehicle.z);
      if (Math.hypot(vx - half, vy - half) > half - 5) continue;
      ctx.fillStyle = vehicle.typeId === 'car_police' ? '#4da9ff' : '#f4c96b';
      ctx.strokeStyle = '#0b111d';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(vx, vy, 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();

    // North-up player arrow.
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(-state.playerYaw);
    ctx.fillStyle = state.driving.isDriving ? '#39e6d0' : '#ff6b7a';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, 7);
    ctx.lineTo(-5, -5);
    ctx.lineTo(0, -2.5);
    ctx.lineTo(5, -5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    const vignette = ctx.createRadialGradient(half, half, half * 0.62, half, half, half);
    vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vignette.addColorStop(1, 'rgba(6, 10, 18, 0.5)');
    ctx.fillStyle = vignette;
    ctx.beginPath();
    ctx.arc(half, half, half, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(244, 201, 107, 0.18)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(half, half, half - 4, 0, Math.PI * 2);
    ctx.stroke();
  }
}
