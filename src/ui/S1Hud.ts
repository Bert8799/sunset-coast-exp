import { type ParkedVehicleInfo } from '../world/StreetDressing';
import {
  LIFEGUARD_TOWER_COORDS,
  RAMP_ZS,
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
  nearestVehicle: ParkedVehicleInfo | null;
  parkedVehicles: readonly ParkedVehicleInfo[];
  fps: number;
}

export class S1Hud {
  private readonly root: HTMLElement;
  private readonly zoneEl: HTMLElement;
  private readonly modeEl: HTMLElement;
  private readonly promptEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly minimapCanvas: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D | null;
  private toastTimer = 0;

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.id = 'sunset-hud';
    this.root.innerHTML = `
      <div class="hud-top-right">
        <div class="hud-stats-row">
          <span class="hud-stars" title="通缉等级">☆☆☆☆☆</span>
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
        <div class="hud-prompt" id="hud-prompt">[WASD] 步行 · [Shift] 奔跑 · [T] 氛围切换 · [F] 车辆互动/上车(S2) · 点击画面锁定视角 / ESC 释放鼠标</div>
      </div>
    `;
    container.appendChild(this.root);

    this.zoneEl = this.root.querySelector('#hud-zone') as HTMLElement;
    this.modeEl = this.root.querySelector('#hud-mode') as HTMLElement;
    this.promptEl = this.root.querySelector('#hud-prompt') as HTMLElement;
    this.toastEl = this.root.querySelector('#hud-toast') as HTMLElement;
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

    const lockHint = state.pointerLocked
      ? '已锁定视角 · ESC 释放鼠标'
      : '点击画面锁定视角 / ESC 释放鼠标';

    if (state.nearestVehicle) {
      const action = state.nearestVehicle.lightsOn ? '关闭车灯' : '开启车灯检视';
      this.promptEl.textContent = `[F] 车辆互动/上车(S2)（${state.nearestVehicle.label} · ${action}）· [T] 氛围切换 · ${lockHint}`;
      this.promptEl.classList.add('highlight');
    } else {
      const modeHint = state.twilightMode ? '切回黄金落日' : '切至霓虹暮色';
      this.promptEl.textContent = `[WASD] 步行 · [Shift] 奔跑 · [T] 氛围切换(${modeHint}) · [F] 车辆互动/上车(S2) · ${lockHint}`;
      this.promptEl.classList.remove('highlight');
    }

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
    const scale = 0.72; // pixels per meter (covers ~210m diameter)

    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath();
    ctx.arc(half, half, half - 2, 0, Math.PI * 2);
    ctx.clip();

    // Base city block fill
    ctx.fillStyle = '#25293a';
    ctx.fillRect(0, 0, size, size);

    const toMap = (wx: number, wz: number): [number, number] => [
      half + (wx - state.playerX) * scale,
      half + (wz - state.playerZ) * scale,
    ];

    // Beach & Ocean
    const [beachX] = toMap(SEAWALL_X, 0);
    const [oceanX] = toMap(152, 0);
    ctx.fillStyle = '#d9c5a0';
    ctx.fillRect(beachX, 0, Math.max(0, oceanX - beachX), size);
    ctx.fillStyle = '#1b5f6e';
    ctx.fillRect(oceanX, 0, size - oceanX, size);

    // Coastal park strip
    const [parkLeft] = toMap(50, 0);
    ctx.fillStyle = '#386647';
    ctx.fillRect(parkLeft, 0, Math.max(0, beachX - parkLeft), size);

    // West N-S avenues
    ctx.strokeStyle = '#585f78';
    ctx.lineWidth = 10 * scale;
    for (const ax of [-205, -145, -85, -32]) {
      const [mx, my0] = toMap(ax, -190);
      const [, my1] = toMap(ax, 190);
      ctx.beginPath();
      ctx.moveTo(mx, my0);
      ctx.lineTo(mx, my1);
      ctx.stroke();
    }

    // West E-W avenues & ramp connectors
    for (const az of [-185, -110, 0, 110, 185]) {
      const [mx0, my] = toMap(-210, az);
      const isRamp = az === -110 || az === 0 || az === 110;
      const [mx1] = toMap(isRamp ? SEAWALL_X : 42, az);
      ctx.lineWidth = (az === 0 ? 14 : 10) * scale;
      ctx.beginPath();
      ctx.moveTo(mx0, my);
      ctx.lineTo(mx1, my);
      ctx.stroke();
    }

    // Winding Ocean Drive
    ctx.strokeStyle = '#737b96';
    ctx.lineWidth = 14 * scale;
    ctx.beginPath();
    for (let z = -210; z <= 210; z += 10) {
      const [mx, my] = toMap(getOceanDriveCenterX(z), z);
      if (z === -210) ctx.moveTo(mx, my);
      else ctx.lineTo(mx, my);
    }
    ctx.stroke();

    // Central Palm Roundabout
    const [rx, ry] = toMap(0, 0);
    ctx.beginPath();
    ctx.arc(rx, ry, 19 * scale, 0, Math.PI * 2);
    ctx.lineWidth = 14 * scale;
    ctx.stroke();

    // Lifeguard towers
    ctx.fillStyle = '#38f2e6';
    for (const lt of LIFEGUARD_TOWER_COORDS) {
      const [lx, ly] = toMap(lt.x, lt.z);
      ctx.fillRect(lx - 2.5, ly - 2.5, 5, 5);
    }

    // Parked vehicles
    for (const v of state.parkedVehicles) {
      const [vx, vy] = toMap(v.x, v.z);
      ctx.fillStyle = v.lightsOn ? '#ff2e63' : '#ffd166';
      ctx.beginPath();
      ctx.arc(vx, vy, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Player heading arrow at center (yaw=0 -> +Z down, +X right)
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(-state.playerYaw);
    ctx.fillStyle = '#ff2e63';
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

    ctx.restore();
  }
}
