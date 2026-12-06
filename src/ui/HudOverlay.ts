import { type AudioHudSnapshot } from '../audio/AudioManager';
import { type DrivingHudSnapshot } from '../core/InteractionController';
import { type DeliveryHudSnapshot } from '../gameplay/DeliveryMission';
import { type WantedSnapshot } from '../gameplay/WantedSystem';
import { type SurfaceType } from '../vehicles/VehiclePhysics';
import {
  RAMP_ZS,
  ROUNDABOUT_OUTER_R,
  SEAWALL_X,
  getOceanDriveCenterX,
} from '../world/WorldLayout';
import { Minimap } from './Minimap';

export interface HudOverlayState {
  playerX: number;
  playerZ: number;
  playerYaw: number;
  twilightMode: boolean;
  pointerLocked: boolean;
  driving: DrivingHudSnapshot;
  wanted: WantedSnapshot;
  delivery: DeliveryHudSnapshot;
  audio: AudioHudSnapshot;
  hornActive: boolean;
  elapsed: number;
  fps: number;
}

const SURFACE_LABELS: Record<SurfaceType, string> = {
  asphalt: '柏油路面',
  cobble: '石板步道',
  grass: '海滨草坪',
  sand: '白沙海滩',
};

export class HudOverlay {
  private readonly root: HTMLElement;
  private readonly starsEl: HTMLElement;
  private readonly cashEl: HTMLElement;
  private readonly wantedStatusEl: HTMLElement;
  private readonly missionCardEl: HTMLElement;
  private readonly missionTitleEl: HTMLElement;
  private readonly missionMetaEl: HTMLElement;
  private readonly missionProgressEl: HTMLElement;
  private readonly bannerEl: HTMLElement;
  private readonly bustedWrapEl: HTMLElement;
  private readonly bustedTextEl: HTMLElement;
  private readonly bustedFillEl: HTMLElement;
  private readonly zoneEl: HTMLElement;
  private readonly modeEl: HTMLElement;
  private readonly audioEl: HTMLElement;
  private readonly promptEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly speedoEl: HTMLElement;
  private readonly speedNumEl: HTMLElement;
  private readonly gearEl: HTMLElement;
  private readonly surfaceEl: HTMLElement;
  private readonly driftEl: HTMLElement;
  private readonly minimap: Minimap;
  private readonly minimapModeTagEl: HTMLElement;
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
          <span class="hud-audio" id="hud-audio">♪ 点击开启音效</span>
        </div>
        <div class="hud-wanted-status hidden" id="hud-wanted-status"></div>
        <div class="hud-mission-card hidden" id="hud-mission-card">
          <div class="hud-mission-title" id="hud-mission-title"></div>
          <div class="hud-mission-meta" id="hud-mission-meta"></div>
          <div class="hud-mission-track"><div class="hud-mission-fill" id="hud-mission-fill"></div></div>
        </div>
      </div>

      <div class="hud-banner hidden" id="hud-banner"></div>

      <div class="hud-minimap-wrap">
        <canvas id="hud-minimap" width="156" height="156"></canvas>
        <div class="hud-minimap-label" id="hud-minimap-compass">N</div>
        <div class="hud-minimap-mode" id="hud-minimap-mode">北向</div>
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
    this.missionProgressEl = this.root.querySelector('#hud-mission-fill') as HTMLElement;
    this.bannerEl = this.root.querySelector('#hud-banner') as HTMLElement;
    this.bustedWrapEl = this.root.querySelector('#hud-busted-wrap') as HTMLElement;
    this.bustedTextEl = this.root.querySelector('#hud-busted-text') as HTMLElement;
    this.bustedFillEl = this.root.querySelector('#hud-busted-fill') as HTMLElement;
    this.zoneEl = this.root.querySelector('#hud-zone') as HTMLElement;
    this.modeEl = this.root.querySelector('#hud-mode') as HTMLElement;
    this.audioEl = this.root.querySelector('#hud-audio') as HTMLElement;
    this.promptEl = this.root.querySelector('#hud-prompt') as HTMLElement;
    this.toastEl = this.root.querySelector('#hud-toast') as HTMLElement;
    this.speedoEl = this.root.querySelector('#hud-speedo') as HTMLElement;
    this.speedNumEl = this.root.querySelector('#hud-speed-num') as HTMLElement;
    this.gearEl = this.root.querySelector('#hud-speed-gear') as HTMLElement;
    this.surfaceEl = this.root.querySelector('#hud-surface-tag') as HTMLElement;
    this.driftEl = this.root.querySelector('#hud-drift-badge') as HTMLElement;
    this.minimapModeTagEl = this.root.querySelector('#hud-minimap-mode') as HTMLElement;

    const minimapCanvas = this.root.querySelector('#hud-minimap') as HTMLCanvasElement;
    const compassEl = this.root.querySelector('#hud-minimap-compass') as HTMLElement;
    this.minimap = new Minimap(minimapCanvas, compassEl, 156);
  }

  public toggleMinimapMode(): boolean {
    const rotating = this.minimap.toggleMode();
    this.minimapModeTagEl.textContent = rotating ? '旋转' : '北向';
    return rotating;
  }

  public showToast(text: string, duration = 4.0): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.remove('hidden');
    this.toastTimer = duration;
  }

  public update(dt: number, state: HudOverlayState): void {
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
        this.wantedStatusEl.textContent = '警方追捕中 · 甩开并脱离视线即可逃脱';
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

    // Delivery mission card + countdown bar
    const m = state.delivery;
    if (m.active && m.targetLabel) {
      this.missionCardEl.classList.remove('hidden');
      this.missionTitleEl.textContent = `送达目标：${m.targetLabel}`;
      this.missionMetaEl.textContent = `剩余 ${Math.ceil(m.timeRemaining)}s · 赏金 $${m.reward}`;
      const ratio = m.timeTotal > 0 ? Math.max(0, Math.min(1, m.timeRemaining / m.timeTotal)) : 0;
      this.missionProgressEl.style.width = `${Math.round(ratio * 100)}%`;
      this.missionProgressEl.classList.toggle('urgent', m.timeRemaining <= 12);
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

    if (state.audio.muted) {
      this.audioEl.textContent = '🔇 静音 [M]';
      this.audioEl.classList.add('muted');
    } else if (state.audio.unlocked) {
      this.audioEl.textContent = '🔊 音效 [M]';
      this.audioEl.classList.remove('muted');
    } else {
      this.audioEl.textContent = '♪ 任意点击开启音效';
      this.audioEl.classList.remove('muted');
    }

    const lockHint = state.pointerLocked
      ? '已锁定视角 · ESC 释放'
      : '点击锁定视角';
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
      } else if (state.hornActive) {
        this.promptEl.textContent = `♪ 鸣笛中 · ${d.vehicleLabel ?? ''} · [Space] 漂移 · [F] 下车`;
        this.promptEl.classList.add('highlight');
      } else {
        this.promptEl.textContent = `[WASD] 驾驶 · [Space] 漂移 · [H] 鸣笛 · [L] ${lightHint} · [F] 下车 · [T] 氛围 · [N] 雷达`;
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
        const modeHint = state.twilightMode ? '黄金落日' : '霓虹暮色';
        this.promptEl.textContent = `[WASD] 步行 · [Shift] 奔跑 · [F] 上车/抢车 · [T] ${modeHint} · [N] 雷达 · ${lockHint}`;
        this.promptEl.classList.remove('highlight');
      }
    }

    this.minimap.render({
      playerX: state.playerX,
      playerZ: state.playerZ,
      playerYaw: state.playerYaw,
      isDriving: d.isDriving,
      elapsed: state.elapsed,
      delivery: state.delivery,
      vehicleBlips: d.vehicleBlips,
    });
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
}
