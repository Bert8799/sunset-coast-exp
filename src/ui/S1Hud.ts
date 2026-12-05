import { type DrivingHudSnapshot } from '../core/InteractionController';
import { type DeliveryHudSnapshot } from '../gameplay/DeliveryMission';
import { type WantedSnapshot } from '../gameplay/WantedSystem';
import { type SurfaceType } from '../vehicles/VehiclePhysics';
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
  driving: DrivingHudSnapshot;
  wanted: WantedSnapshot;
  delivery: DeliveryHudSnapshot;
  elapsed: number;
  fps: number;
}

const SURFACE_LABELS: Record<SurfaceType, string> = {
  asphalt: '柏油路面',
  cobble: '石板步道',
  grass: '海滨草坪',
  sand: '白沙海滩',
};

export class S1Hud {
  private readonly root: HTMLElement;
  private readonly starsEl: HTMLElement;
  private readonly cashEl: HTMLElement;
  private readonly wantedStatusEl: HTMLElement;
  private readonly missionCardEl: HTMLElement;
  private readonly missionTitleEl: HTMLElement;
  private readonly missionMetaEl: HTMLElement;
  private readonly bannerEl: HTMLElement;
  private readonly bustedWrapEl: HTMLElement;
  private readonly bustedTextEl: HTMLElement;
  private readonly bustedFillEl: HTMLElement;
  private readonly zoneEl: HTMLElement;
  private readonly modeEl: HTMLElement;
  private readonly promptEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly speedoEl: HTMLElement;
  private readonly speedNumEl: HTMLElement;
  private readonly gearEl: HTMLElement;
  private readonly surfaceEl: HTMLElement;
  private readonly driftEl: HTMLElement;
  private readonly minimapCanvas: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D | null;
  private toastTimer = 0;

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.id = 'sunset-hud';
    this.root.innerHTML = `
      <div class="hud-top-right">
        <div class="hud-stats-row">
          <span class="hud-stars" id="hud-stars" title="通缉等级">☆☆☆</span>
          <span class="hud-cash" id="hud-cash">$ 0</span>
        </div>
        <div class="hud-zone-row">
          <span class="hud-zone" id="hud-zone">海洋大道 · 南滩</span>
          <span class="hud-mode" id="hud-mode">☀ 黄金落日</span>
        </div>
        <div class="hud-wanted-status hidden" id="hud-wanted-status"></div>
        <div class="hud-mission-card hidden" id="hud-mission-card">
          <div class="hud-mission-title" id="hud-mission-title"></div>
          <div class="hud-mission-meta" id="hud-mission-meta"></div>
        </div>
      </div>

      <div class="hud-banner hidden" id="hud-banner"></div>

      <div class="hud-minimap-wrap">
        <canvas id="hud-minimap" width="152" height="152"></canvas>
        <div class="hud-minimap-label">N</div>
      </div>

      <div class="hud-bottom-center">
        <div class="hud-busted-bar-wrap hidden" id="hud-busted-wrap">
          <div id="hud-busted-text">正在被警方围堵逮捕…</div>
          <div class="hud-busted-track"><div class="hud-busted-fill" id="hud-busted-fill"></div></div>
        </div>
        <div class="hud-toast hidden" id="hud-toast"></div>
        <div class="hud-prompt" id="hud-prompt">[WASD] 步行 · [Shift] 奔跑 · [F] 上车 · [T] 氛围切换</div>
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
    this.cashEl = this.root.querySelector('#hud-cash') as HTMLElement;
    this.wantedStatusEl = this.root.querySelector('#hud-wanted-status') as HTMLElement;
    this.missionCardEl = this.root.querySelector('#hud-mission-card') as HTMLElement;
    this.missionTitleEl = this.root.querySelector('#hud-mission-title') as HTMLElement;
    this.missionMetaEl = this.root.querySelector('#hud-mission-meta') as HTMLElement;
    this.bannerEl = this.root.querySelector('#hud-banner') as HTMLElement;
    this.bustedWrapEl = this.root.querySelector('#hud-busted-wrap') as HTMLElement;
    this.bustedTextEl = this.root.querySelector('#hud-busted-text') as HTMLElement;
    this.bustedFillEl = this.root.querySelector('#hud-busted-fill') as HTMLElement;
    this.zoneEl = this.root.querySelector('#hud-zone') as HTMLElement;
    this.modeEl = this.root.querySelector('#hud-mode') as HTMLElement;
    this.promptEl = this.root.querySelector('#hud-prompt') as HTMLElement;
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

    // Top-right Wanted & Cash
    const w = state.wanted;
    const filledStars = '★'.repeat(w.stars);
    const emptyStars = '☆'.repeat(Math.max(0, 3 - w.stars));
    this.starsEl.textContent = filledStars + emptyStars;
    this.starsEl.classList.toggle('chased', w.stars > 0 && w.state === 'chased');
    this.starsEl.classList.toggle('evading', w.stars > 0 && w.state === 'evading');
    this.cashEl.textContent = `$ ${w.cash}`;

    if (w.stars > 0) {
      this.wantedStatusEl.classList.remove('hidden');
      this.wantedStatusEl.classList.toggle('evading', w.state === 'evading');
      if (w.state === 'evading') {
        this.wantedStatusEl.textContent = `已脱离视线 · 摆脱倒计时 ${w.cooldownRemaining.toFixed(1)}s`;
      } else {
        this.wantedStatusEl.textContent = `警方追捕中 · 甩开并脱离视线即可逃脱`;
      }
    } else {
      this.wantedStatusEl.classList.add('hidden');
    }

    // Busted progress warning bar
    if (w.bustedProgress > 0.02) {
      this.bustedWrapEl.classList.remove('hidden');
      this.bustedTextEl.textContent = `已被警方合围逼停！加速突围 (${w.bustedSecondsLeft.toFixed(1)}s)`;
      this.bustedFillEl.style.width = `${Math.round(w.bustedProgress * 100)}%`;
    } else {
      this.bustedWrapEl.classList.add('hidden');
    }

    // Delivery mission card
    const m = state.delivery;
    if (m.active && m.targetLabel) {
      this.missionCardEl.classList.remove('hidden');
      this.missionTitleEl.textContent = `送达目标：${m.targetLabel}`;
      this.missionMetaEl.textContent = `剩余 ${Math.ceil(m.timeRemaining)}s · 赏金 $${m.reward}`;
    } else {
      this.missionCardEl.classList.add('hidden');
    }

    // Center Banner (Wanted Escaped / Busted / Mission Result)
    const banner = w.bannerText ?? m.bannerText;
    if (banner) {
      this.bannerEl.classList.remove('hidden');
      this.bannerEl.textContent = banner;
      this.bannerEl.classList.toggle('busted', w.state === 'busted');
      this.bannerEl.classList.toggle('escaped', w.state === 'escaped');
    } else {
      this.bannerEl.classList.add('hidden');
    }

    this.zoneEl.textContent = this.resolveZoneName(state.playerX, state.playerZ);
    this.modeEl.textContent = state.twilightMode ? '☾ 霓虹暮色' : '☀ 黄金落日';
    this.modeEl.classList.toggle('twilight', state.twilightMode);

    const lockHint = state.pointerLocked
      ? '已锁定视角 · ESC 释放鼠标'
      : '点击画面锁定视角 / ESC 释放鼠标';
    const d = state.driving;

    const pickupHint = m.nearbyPickup
      ? `[E] 接取送达任务 · ${m.nearbyPickup.label} (${m.nearbyPickup.rewardPreview})`
      : null;

    if (d.isDriving) {
      this.speedoEl.classList.remove('hidden');
      this.speedNumEl.textContent = String(d.speedKmh);
      this.gearEl.textContent = d.gear;
      this.surfaceEl.textContent = d.surface ? SURFACE_LABELS[d.surface] : '';
      this.driftEl.classList.toggle('hidden', !d.isDrifting);

      const lightHint = d.lightsOn ? '关灯' : '开灯';
      if (pickupHint) {
        this.promptEl.textContent = `${pickupHint} · [F] 下车`;
        this.promptEl.classList.add('highlight');
      } else {
        this.promptEl.textContent = `[WASD] 驾驶 · [Space] 手刹漂移 · [F] 下车 · [L] ${lightHint} · [T] 氛围切换 · ${d.vehicleLabel ?? ''}`;
        this.promptEl.classList.remove('highlight');
      }
    } else {
      this.speedoEl.classList.add('hidden');
      if (d.nearestEnterable && pickupHint) {
        const actionLabel = d.nearestEnterable.isCarjack ? '抢车' : '上车';
        this.promptEl.textContent = `${pickupHint} · [F] ${actionLabel} (${d.nearestEnterable.label})`;
        this.promptEl.classList.add('highlight');
      } else if (pickupHint) {
        this.promptEl.textContent = `${pickupHint} · [F] 上车/抢车 · ${lockHint}`;
        this.promptEl.classList.add('highlight');
      } else if (d.nearestEnterable) {
        const actionLabel = d.nearestEnterable.isCarjack ? '抢车' : '上车';
        this.promptEl.textContent = `[F] ${actionLabel} · ${d.nearestEnterable.label} · [WASD] 步行 · ${lockHint}`;
        this.promptEl.classList.add('highlight');
      } else {
        const modeHint = state.twilightMode ? '切回黄金落日' : '切至霓虹暮色';
        this.promptEl.textContent = `[WASD] 步行 · [Shift] 奔跑 · [F] 上车/抢车 · [T] 氛围切换(${modeHint}) · ${lockHint}`;
        this.promptEl.classList.remove('highlight');
      }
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
    const scale = 0.72;

    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath();
    ctx.arc(half, half, half - 2, 0, Math.PI * 2);
    ctx.clip();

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

    // Delivery pickup beacons (gold)
    for (const p of state.delivery.pickupBlips) {
      const [px, py] = toMap(p.x, p.z);
      ctx.fillStyle = '#ffd166';
      ctx.strokeStyle = '#181422';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(px, py, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Active delivery dropoff target (cyan/gold beacon + edge clamp if off-radar)
    if (
      state.delivery.active &&
      state.delivery.targetX !== null &&
      state.delivery.targetZ !== null
    ) {
      let [tx, ty] = toMap(state.delivery.targetX, state.delivery.targetZ);
      const dx = tx - half;
      const dy = ty - half;
      const dist = Math.hypot(dx, dy);
      const maxR = half - 8;
      if (dist > maxR) {
        tx = half + (dx / dist) * maxR;
        ty = half + (dy / dist) * maxR;
      }
      ctx.fillStyle = '#38f2e6';
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(tx, ty, 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Vehicles (flashing red/blue for active pursuing police)
    const sirenFlash = Math.floor(state.elapsed * 7) % 2 === 0;
    for (const v of state.driving.vehicleBlips) {
      if (v.isCurrent) continue;
      const [vx, vy] = toMap(v.x, v.z);
      if (v.driverMode === 'police') {
        ctx.fillStyle = v.lightbarActive ? (sirenFlash ? '#ff2e63' : '#38bdf8') : '#38bdf8';
        ctx.beginPath();
        ctx.arc(vx, vy, v.lightbarActive ? 4.0 : 3.0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = v.driverMode === 'traffic' ? '#f4dc8d' : '#ffd166';
        ctx.beginPath();
        ctx.arc(vx, vy, 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Player / Driven Vehicle heading arrow at center
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(-state.playerYaw);
    ctx.fillStyle = state.driving.isDriving ? '#38f2e6' : '#ff2e63';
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
