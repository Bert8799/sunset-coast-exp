import { SERVICES } from '../gameplay/Services';
import type { Combat } from '../gameplay/Combat';
import { type VehicleHudSnapshot } from '../vehicles/InteractionController';
import { type SurfaceType } from '../vehicles/VehiclePhysics';
import { type WantedSnapshot } from '../gameplay/WantedSystem';
import { type DeliveryHudSnapshot } from '../gameplay/DeliveryMission';
import { type AudioHudSnapshot } from '../audio/AudioManager';
import {
  CITY_BLOCKS,
  OCEAN_DRIVE_HALF_WIDTH,
  RAMP_ZS,
  RAMP_START_X,
  RAMP_HALF_WIDTH,
  ROUNDABOUT_INNER_R,
  ROUNDABOUT_OUTER_R,
  SEAWALL_X,
  SHORE_X,
  getOceanDriveCenterX,
  getShoreX,
} from '../world/WorldLayout';

export interface S1HudState {
  serviceHint: string | null;
  officers: readonly { x: number; z: number }[];
  bundles: readonly { x: number; z: number }[];
  playerX: number;
  playerZ: number;
  playerYaw: number;
  twilightMode: boolean;
  pointerLocked: boolean;
  driving: VehicleHudSnapshot;
  nearestInteractable: { label: string; prompt: string } | null;
  wanted: WantedSnapshot;
  mission: DeliveryHudSnapshot;
  audio: AudioHudSnapshot;
}

const SURFACE_LABELS: Record<SurfaceType, string> = {
  asphalt: '柏油路面',
  cobble: '石板步道',
  grass: '海滨草坪',
  sand: '白沙海滩',
};

const MINIMAP_SPAN = 320;

const MINIMAP_LANDMARKS = [
  { x: 19, z: 60, color: '#f4c96b' },
  { x: 19, z: 128, color: '#ff6b7a' },
  { x: 110, z: 120, color: '#39e6d0' },
] as const;

export class S1Hud {
  private readonly root: HTMLElement;
  private readonly starsEl: HTMLElement;
  private readonly cashEl: HTMLElement;
  private readonly wantedStatusEl: HTMLElement;
  private readonly wantedLabelEl: HTMLElement;
  private readonly wantedTimerEl: HTMLElement;
  private readonly wantedFillEl: HTMLElement;
  private readonly bannerEl: HTMLElement;
  private readonly bustedWrapEl: HTMLElement;
  private readonly bustedTextEl: HTMLElement;
  private readonly bustedFillEl: HTMLElement;
  private readonly zoneEl: HTMLElement;
  private readonly modeEl: HTMLElement;
  private readonly audioEl: HTMLElement;
  private readonly minimapModeEl: HTMLElement;
  private readonly missionEl: HTMLElement;
  private readonly missionTitleEl: HTMLElement;
  private readonly missionMetaEl: HTMLElement;
  private readonly promptEl: HTMLElement;
  private readonly lockHintEl: HTMLElement;
  private readonly controlHintEl: HTMLElement;
  private readonly damageVignetteEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly speedoEl: HTMLElement;
  private readonly speedNumEl: HTMLElement;
  private readonly gearEl: HTMLElement;
  private readonly surfaceEl: HTMLElement;
  private readonly driftEl: HTMLElement;
  private readonly minimapCanvas: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D | null;
  private readonly minimapLabelEl: HTMLElement;
  private readonly photoOverlayEl: HTMLElement;
  private readonly photoKickerEl: HTMLElement;
  private readonly photoStatusEl: HTMLElement;
  private toastTimer = 0;
  private controlHintTimer = 8.0;
  private bannerTimer = 0;
  private bannerText: string | null = null;
  private bannerTone: 'wanted' | 'busted' | 'escaped' | null = null;
  private minimapRotating = false;
  private elapsed = 0;
  private renderedStars = -1;

  private combatKey = '';

  updateCombat(combat: Combat, foot: boolean, locked: boolean) {
    const points = Math.ceil(combat.health.points);
    const key = [points, combat.equipment, foot, locked].join();
    if (key === this.combatKey) return;
    this.combatKey = key;
    this.root.querySelector<HTMLElement>('#aim')!.hidden = !foot || !locked;
    this.root.querySelector<HTMLMeterElement>('#health')!.value = points;
    this.root.querySelector('#points')!.textContent = String(points);
    const low = points > 0 && points <= 20;
    const intensity = low ? 0.16 + (1 - points / 20) * 0.34 : 0;
    this.damageVignetteEl.style.setProperty('--damage-opacity', intensity.toFixed(3));
    const index = ['rifle','pistol','fists'].indexOf(combat.equipment);
    this.root.querySelectorAll<SVGPathElement>('#equipment path').forEach((path,i) => {
      path.style.display = foot && i === index ? '' : 'none';
    });
  }

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.id = 'sunset-hud';
    this.root.innerHTML = `
      <div class="hud-damage-vignette" id="hud-damage-vignette" aria-hidden="true"></div>
      <div id="aim" style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:5px;height:5px;background:white;border:1px solid #172437;border-radius:50%;box-shadow:0 0 0 5px #14253444"></div>
      <div class="hud-top-right">
        <div class="hud-stats-row">
          <span class="hud-stars" id="hud-stars" aria-label="通缉等级 0">☆☆☆</span>
          <span class="hud-cash" id="hud-cash">$ 0</span>
        </div>
        <div class="hud-stats-row" style="gap:9px;color:#fff1ca">
          <svg id="equipment" width="46" height="24" viewBox="0 0 46 24" fill="currentColor">
            <path d="M1 6H32L45 10L32 12H26L29 20H23L20 12H14L11 20H6L9 11L1 14Z"/>
            <path d="M10 3H35L38 7L34 10H22L18 22H10L14 10H10Z"/>
            <path d="M14 5Q16 1 19 5Q22 0 25 4Q29 1 30 6Q35 4 34 10L31 17V22H17L11 13Q10 8 15 11Z"/>
          </svg>
          <span>生命</span><meter id="health" min="0" max="100" low="30" high="60" optimum="100" value="100"></meter>
          <span id="points">100</span>
        </div>
        <div class="hud-zone-row">
          <span class="hud-zone" id="hud-zone">海洋大道 · 南滩</span>
          <span class="hud-mode" id="hud-mode">☀ 黄金落日</span>
          <span class="hud-audio" id="hud-audio">♪ 点击开启音效</span>
        </div>
        <div class="hud-wanted-status hidden" id="hud-wanted-status">
          <div class="hud-wanted-head">
            <span id="hud-wanted-label">警方追捕</span>
            <span class="hud-wanted-timer" id="hud-wanted-timer"></span>
          </div>
          <div class="hud-wanted-track"><div class="hud-wanted-fill" id="hud-wanted-fill"></div></div>
        </div>
        <div class="hud-mission hidden" id="hud-mission">
          <span class="hud-mission-title" id="hud-mission-title">送达任务</span>
          <span class="hud-mission-meta" id="hud-mission-meta"></span>
        </div>
      </div>

      <div class="hud-banner hidden" id="hud-banner"></div>

      <div class="hud-minimap-wrap">
        <canvas id="hud-minimap" width="152" height="152"></canvas>
        <div class="hud-minimap-label">N</div>
        <div class="hud-minimap-mode" id="hud-minimap-mode">北向</div>
      </div>

      <div class="hud-photo-overlay hidden" id="hud-photo-overlay">
        <div class="hud-photo-kicker" id="hud-photo-kicker">落日海岸 · 黄金时刻 18:42</div>
        <div class="hud-photo-title">落日海岸 · 摄影模式</div>
        <div class="hud-photo-controls">[P/Esc] 退出 · [Enter] 保存照片 · [T] 氛围 · [WASD/Q/E] 移动 · 滚轮 缩放</div>
        <div class="hud-photo-status" id="hud-photo-status"></div>
      </div>

      <div class="hud-bottom-center">
        <div class="hud-busted-bar-wrap hidden" id="hud-busted-wrap">
          <div id="hud-busted-text">已被警方合围逼停！加速突围</div>
          <div class="hud-busted-track"><div class="hud-busted-fill" id="hud-busted-fill"></div></div>
        </div>
        <div class="hud-toast hidden" id="hud-toast"></div>
        <div class="hud-prompt hidden" id="hud-prompt"></div>
        <div class="hud-control-hint" id="hud-control-hint">[WASD] 移动 · [Shift] 奔跑 · [空格] 跳跃 · [1/2/3] 切换装备 · [左键] 攻击 · [F] 互动 · [H] 医疗包 $30/喇叭 · [T] 氛围 · [N] 雷达 · [M] 音效 · [P] 摄影 · [Esc] 释放鼠标</div>
        <div class="hud-lock-hint hidden" id="hud-lock-hint">点击画面锁定视角</div>
      </div>

      <div class="hud-speedo hidden" id="hud-speedo">
        <div class="hud-speedo-main">
          <span class="hud-speed-num" id="hud-speed-num">0</span>
          <span class="hud-speed-unit">km/h</span>
          <span class="hud-speed-gear" id="hud-speed-gear">N</span>
        </div>
        <div style="color:#ffedca;font-size:14px">车辆耐久 <meter id="car-life" min="0" max="100" low="30" high="60" optimum="100"></meter> <span id="car-percent"></span></div>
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
    this.wantedLabelEl = this.root.querySelector('#hud-wanted-label') as HTMLElement;
    this.wantedTimerEl = this.root.querySelector('#hud-wanted-timer') as HTMLElement;
    this.wantedFillEl = this.root.querySelector('#hud-wanted-fill') as HTMLElement;
    this.bannerEl = this.root.querySelector('#hud-banner') as HTMLElement;
    this.bustedWrapEl = this.root.querySelector('#hud-busted-wrap') as HTMLElement;
    this.bustedTextEl = this.root.querySelector('#hud-busted-text') as HTMLElement;
    this.bustedFillEl = this.root.querySelector('#hud-busted-fill') as HTMLElement;
    this.zoneEl = this.root.querySelector('#hud-zone') as HTMLElement;
    this.modeEl = this.root.querySelector('#hud-mode') as HTMLElement;
    this.audioEl = this.root.querySelector('#hud-audio') as HTMLElement;
    this.minimapModeEl = this.root.querySelector('#hud-minimap-mode') as HTMLElement;
    this.photoOverlayEl = this.root.querySelector('#hud-photo-overlay') as HTMLElement;
    this.photoKickerEl = this.root.querySelector('#hud-photo-kicker') as HTMLElement;
    this.photoStatusEl = this.root.querySelector('#hud-photo-status') as HTMLElement;
    this.missionEl = this.root.querySelector('#hud-mission') as HTMLElement;
    this.missionTitleEl = this.root.querySelector('#hud-mission-title') as HTMLElement;
    this.missionMetaEl = this.root.querySelector('#hud-mission-meta') as HTMLElement;
    this.promptEl = this.root.querySelector('#hud-prompt') as HTMLElement;
    this.lockHintEl = this.root.querySelector('#hud-lock-hint') as HTMLElement;
    this.controlHintEl = this.root.querySelector('#hud-control-hint') as HTMLElement;
    this.damageVignetteEl = this.root.querySelector('#hud-damage-vignette') as HTMLElement;
    this.toastEl = this.root.querySelector('#hud-toast') as HTMLElement;
    this.speedoEl = this.root.querySelector('#hud-speedo') as HTMLElement;
    this.speedNumEl = this.root.querySelector('#hud-speed-num') as HTMLElement;
    this.gearEl = this.root.querySelector('#hud-speed-gear') as HTMLElement;
    this.surfaceEl = this.root.querySelector('#hud-surface-tag') as HTMLElement;
    this.driftEl = this.root.querySelector('#hud-drift-badge') as HTMLElement;
    this.minimapCanvas = this.root.querySelector('#hud-minimap') as HTMLCanvasElement;
    this.minimapLabelEl = this.root.querySelector('.hud-minimap-label') as HTMLElement;
    this.minimapCtx = this.minimapCanvas.getContext('2d');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.minimapCanvas.width = Math.round(152 * dpr);
    this.minimapCanvas.height = Math.round(152 * dpr);
    this.minimapCanvas.style.width = '100%';
    this.minimapCanvas.style.height = '100%';
    this.minimapCanvas.style.display = 'block';
  }

  public toggleMinimapMode(): boolean {
    this.minimapRotating = !this.minimapRotating;
    this.minimapModeEl.textContent = this.minimapRotating ? '旋转' : '北向';
    return this.minimapRotating;
  }

  public setPhotoMode(active: boolean, twilight = false): void {
    this.root.classList.toggle('photo-mode', active);
    this.photoOverlayEl.classList.toggle('hidden', !active);
    this.setPhotoTwilight(twilight);
    if (!active) {
      this.photoStatusEl.textContent = '';
    }
  }

  public setPhotoTwilight(twilight: boolean): void {
    this.photoKickerEl.textContent = twilight
      ? '落日海岸 · 霓虹暮色 19:18'
      : '落日海岸 · 黄金时刻 18:42';
  }

  public showPhotoStatus(text: string): void {
    this.photoStatusEl.textContent = text;
  }

  public setAudioAction(action: () => void): void {
    this.audioEl.addEventListener('click', (event) => {
      event.stopPropagation();
      action();
    });
  }

  public showToast(text: string, duration = 4.0): void {
    this.toastEl.textContent = text;
    this.toastEl.classList.remove('hidden');
    this.toastTimer = duration;
  }

  public showBanner(
    text: string,
    duration = 2.6,
    tone: 'wanted' | 'busted' | 'escaped' | null = null,
  ): void {
    this.bannerText = text;
    this.bannerTimer = duration;
    this.bannerTone = tone;
  }

  public update(dt: number, state: S1HudState): void {
    this.elapsed += dt;
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.toastEl.classList.add('hidden');
      }
    }
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) {
        this.bannerText = null;
        this.bannerTone = null;
      }
    }

    this.zoneEl.textContent = this.resolveZoneName(state.playerX, state.playerZ);
    this.modeEl.textContent = state.twilightMode ? '☾ 霓虹暮色' : '☀ 黄金落日';
    this.modeEl.classList.toggle('twilight', state.twilightMode);
    if (state.audio.muted) {
      this.audioEl.textContent = '× 静音 [M]';
      this.audioEl.classList.add('muted');
    } else if (state.audio.unlocked) {
      this.audioEl.textContent = '♪ 音效 [M]';
      this.audioEl.classList.remove('muted');
    } else {
      this.audioEl.textContent = '♪ 点击开启音效';
      this.audioEl.classList.remove('muted');
    }

    const d = state.driving;
    const wantedLevel = Math.max(0, Math.min(3, state.wanted.stars));
    if (wantedLevel !== this.renderedStars) {
      this.renderedStars = wantedLevel;
      this.starsEl.innerHTML =
        '<span class="star-on">★</span>'.repeat(wantedLevel) +
        '<span class="star-off">☆</span>'.repeat(3 - wantedLevel);
      this.starsEl.setAttribute('aria-label', `通缉等级 ${wantedLevel}`);
    }
    this.starsEl.classList.toggle('wanted', wantedLevel > 0);
    this.starsEl.classList.toggle(
      'chased',
      wantedLevel > 0 && state.wanted.state === 'chased',
    );
    this.starsEl.classList.toggle(
      'evading',
      wantedLevel > 0 && state.wanted.state === 'evading',
    );
    this.cashEl.textContent = `$ ${state.wanted.cash}`;

    const bustedActive = wantedLevel > 0 && state.wanted.bustedProgress > 0.02;
    if (wantedLevel > 0) {
      const evading = !bustedActive && state.wanted.state === 'evading';
      const heatPct = Math.round(state.wanted.nextStarProgress * 100);
      this.wantedStatusEl.classList.remove('hidden', 'heat');
      this.wantedStatusEl.classList.toggle('evading', evading);
      this.wantedStatusEl.classList.toggle('busted', bustedActive);
      if (bustedActive) {
        this.wantedLabelEl.textContent = `合围逼停 · ${wantedLevel}★ 即将被捕`;
        this.wantedTimerEl.textContent = `${state.wanted.bustedSecondsLeft.toFixed(1)}s`;
        this.wantedFillEl.style.width = `${Math.round(state.wanted.bustedProgress * 100)}%`;
      } else if (evading) {
        const evadePct = state.wanted.cooldownTotal > 0
          ? Math.max(0, Math.min(100, (state.wanted.cooldownRemaining / state.wanted.cooldownTotal) * 100))
          : 0;
        this.wantedLabelEl.textContent = `已脱离视线 · ${wantedLevel}★ 摆脱中`;
        this.wantedTimerEl.textContent = `${state.wanted.cooldownRemaining.toFixed(1)}s`;
        this.wantedFillEl.style.width = `${evadePct.toFixed(1)}%`;
      } else {
        this.wantedLabelEl.textContent = wantedLevel < 3 ? `警方追捕 · 下星 ${heatPct}%` : '警方全力追捕 · 最高通缉';
        this.wantedTimerEl.textContent = `${wantedLevel}★`;
        this.wantedFillEl.style.width = `${wantedLevel < 3 ? heatPct : 100}%`;
      }
    } else if (state.wanted.heat > 0.05) {
      const heatPct = Math.round(state.wanted.nextStarProgress * 100);
      this.wantedStatusEl.classList.remove('hidden', 'evading', 'busted');
      this.wantedStatusEl.classList.add('heat');
      this.wantedLabelEl.textContent = '警戒热度 · 接近 1★';
      this.wantedTimerEl.textContent = `${heatPct}%`;
      this.wantedFillEl.style.width = `${heatPct}%`;
    } else {
      this.wantedStatusEl.classList.add('hidden');
      this.wantedStatusEl.classList.remove('evading', 'busted', 'heat');
    }

    this.bustedWrapEl.classList.toggle('hidden', !bustedActive);
    if (bustedActive) {
      this.bustedTextEl.textContent = `已被警方合围逼停！加速突围 (${state.wanted.bustedSecondsLeft.toFixed(1)}s)`;
      this.bustedFillEl.style.width = `${Math.round(state.wanted.bustedProgress * 100)}%`;
    }

    const forcedBanner = this.bannerTimer > 0 ? this.bannerText : null;
    const banner = state.wanted.bannerText ?? forcedBanner ?? state.mission.bannerText;
    if (banner) {
      this.bannerEl.textContent = banner;
      this.bannerEl.classList.remove('hidden');
      const busted = state.wanted.state === 'busted';
      const escaped =
        state.wanted.state === 'escaped' ||
        (!state.wanted.bannerText && this.bannerTone === 'escaped');
      const wanted = !busted && !escaped && this.bannerTone === 'wanted';
      this.bannerEl.classList.toggle('busted', busted);
      this.bannerEl.classList.toggle('escaped', escaped);
      this.bannerEl.classList.toggle('wanted', wanted);
    } else {
      this.bannerEl.classList.add('hidden');
    }

    if (state.mission.active) {
      this.missionEl.classList.remove('hidden');
      this.missionTitleEl.textContent = `送达 · ${state.mission.targetLabel ?? ''}`;
      const dist =
        state.mission.targetX !== null && state.mission.targetZ !== null
          ? Math.round(
              Math.hypot(
                state.mission.targetX - state.playerX,
                state.mission.targetZ - state.playerZ,
              ),
            )
          : null;
      this.missionMetaEl.textContent =
        dist !== null
          ? `${Math.ceil(state.mission.timeRemaining)}s · ${dist}m · $${state.mission.reward}`
          : `${Math.ceil(state.mission.timeRemaining)}s · $${state.mission.reward}`;
    } else {
      this.missionEl.classList.add('hidden');
    }

    if (this.controlHintTimer > 0) {
      this.controlHintTimer = Math.max(0, this.controlHintTimer - dt);
    }
    const showControls = this.controlHintTimer > 0 && !d.isDriving;
    this.controlHintEl.classList.toggle('hidden', !showControls);

    const missionHint = state.mission.nearbyPickup && !state.mission.active
      ? `[E] 接取送达任务 · ${state.mission.nearbyPickup.label}`
      : state.serviceHint;
    let showPrompt = true;
    this.promptEl.classList.remove('hidden');

    if (d.isDriving) {
      this.speedoEl.classList.remove('hidden');
      this.root.querySelector<HTMLMeterElement>('#car-life')!.value = d.durability;
      this.root.querySelector('#car-percent')!.textContent = d.durability + '%';
      this.speedNumEl.textContent = String(d.speedKmh);
      this.gearEl.textContent = d.gear;
      this.surfaceEl.textContent = d.surface ? SURFACE_LABELS[d.surface] : '';
      this.driftEl.classList.toggle('hidden', !d.isDrifting);

      const lightHint = d.lightsOn ? '关灯' : '开灯';
      this.promptEl.textContent = missionHint ? `[F] 下车 · ${missionHint}` : `[F] 下车 · [Space] 漂移 · [L] ${lightHint} · [T] 氛围 · [M] ${state.audio.muted ? '开音' : '静音'} · [N] 雷达`;
      this.promptEl.classList.toggle('highlight', !!missionHint);
    } else {
      this.speedoEl.classList.add('hidden');

      if (d.nearestVehicle) {
        const action = d.nearestVehicle.isCarjack ? '抢车' : '上车';
        this.promptEl.textContent = missionHint
          ? `[F] ${action} · ${d.nearestVehicle.label} · ${missionHint}`
          : `[F] ${action} · ${d.nearestVehicle.label}`;
        this.promptEl.classList.add('highlight');
      } else if (missionHint) {
        this.promptEl.textContent = missionHint;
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
    if (x >= 48) {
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

    const mapRotation = this.minimapRotating ? state.playerYaw - Math.PI : 0;
    ctx.save();
    if (mapRotation !== 0) {
      ctx.translate(half, half);
      ctx.rotate(mapRotation);
      ctx.translate(-half, -half);
    }

    ctx.fillStyle = '#070e19';
    ctx.fillRect(0, 0, size, size);

    const toX = (x: number): number => half + (x - state.playerX) * scale;
    const toY = (z: number): number => half + (z - state.playerZ) * scale;
    const band = (minX: number, maxX: number, color: string): void => {
      const left = Math.min(toX(minX), toX(maxX));
      const right = Math.max(toX(minX), toX(maxX));
      ctx.fillStyle = color;
      ctx.fillRect(left, 0, Math.max(1, right - left), size);
    };

    // City land, coastal park, white sand and ocean.
    band(-220, 18, '#121e31');
    for (const block of CITY_BLOCKS) {
      ctx.fillStyle = '#2b4164';
      ctx.fillRect(
        toX(block.minX),
        toY(block.minZ),
        (block.maxX - block.minX) * scale,
        (block.maxZ - block.minZ) * scale,
      );
      ctx.strokeStyle = '#6c83a8';
      ctx.lineWidth = 0.9;
      ctx.strokeRect(
        toX(block.minX),
        toY(block.minZ),
        (block.maxX - block.minX) * scale,
        (block.maxZ - block.minZ) * scale,
      );
    }
    band(18, 48, '#16253b');
    band(48, SEAWALL_X, '#2f6d4b');
    band(SEAWALL_X, SHORE_X, '#d8c39b');
    band(SHORE_X, 165, '#0e5c6d');
    band(165, 260, '#0a4656');

    // Foam/coast edge following curved shoreline.
    ctx.strokeStyle = 'rgba(248, 240, 220, 0.9)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let z = state.playerZ - 140; z <= state.playerZ + 140; z += 12) {
      const sx = toX(getShoreX(z));
      const sy = toY(z);
      if (z === state.playerZ - 140) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.stroke();

    const traceCoast = (offset: number, lineWidthWorld: number, color: string): void => {
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidthWorld * scale;
      ctx.beginPath();
      for (let z = state.playerZ - 130; z <= state.playerZ + 130; z += 5) {
        const x = getOceanDriveCenterX(z) + offset;
        if (z === state.playerZ - 130) ctx.moveTo(toX(x), toY(z));
        else ctx.lineTo(toX(x), toY(z));
      }
      ctx.stroke();
    };

    traceCoast(0, OCEAN_DRIVE_HALF_WIDTH * 2, '#7d8ca8');
    traceCoast(10.5, 4.0, '#9aa7bd');
    traceCoast(9.6, 2.5, '#49b077');

    // West avenue grid.
    ctx.strokeStyle = '#7d8ca8';
    for (const avenueX of [-150, -90]) {
      ctx.lineWidth = 8 * scale;
      ctx.beginPath();
      ctx.moveTo(toX(avenueX), toY(state.playerZ - 140));
      ctx.lineTo(toX(avenueX), toY(state.playerZ + 140));
      ctx.stroke();
      ctx.strokeStyle = 'rgba(247, 241, 228, 0.42)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(toX(avenueX), toY(state.playerZ - 140));
      ctx.lineTo(toX(avenueX), toY(state.playerZ + 140));
      ctx.stroke();
      ctx.strokeStyle = '#7d8ca8';
    }
    for (const avenueZ of [-130, 0, 130]) {
      const endX = avenueZ === 130 ? -18 : getOceanDriveCenterX(avenueZ) - 8;
      ctx.lineWidth = (avenueZ === 0 ? 9 : 7) * scale;
      ctx.beginPath();
      ctx.moveTo(toX(-220), toY(avenueZ));
      ctx.lineTo(toX(endX), toY(avenueZ));
      ctx.stroke();
      ctx.strokeStyle = 'rgba(247, 241, 228, 0.38)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(toX(-220), toY(avenueZ));
      ctx.lineTo(toX(endX), toY(avenueZ));
      ctx.stroke();
      ctx.strokeStyle = '#7d8ca8';
    }

    // Roundabout ring.
    const roundaboutX = toX(0);
    const roundaboutY = toY(0);
    ctx.strokeStyle = '#7d8ca8';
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
    ctx.strokeStyle = 'rgba(244, 201, 107, 0.8)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(roundaboutX, roundaboutY, ROUNDABOUT_INNER_R * scale, 0, Math.PI * 2);
    ctx.stroke();

    // Beach ramps and lifeguard towers.
    for (const rampZ of RAMP_ZS) {
      const midX = (RAMP_START_X + SEAWALL_X) * 0.5;
      const rx = toX(midX);
      const ry = toY(rampZ);
      if (Math.hypot(rx - half, ry - half) > half - 8) continue;
      ctx.strokeStyle = 'rgba(244, 201, 107, 0.85)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(toX(RAMP_START_X), toY(rampZ - RAMP_HALF_WIDTH));
      ctx.lineTo(toX(SEAWALL_X), toY(rampZ));
      ctx.lineTo(toX(RAMP_START_X), toY(rampZ + RAMP_HALF_WIDTH));
      ctx.stroke();
    }
    for (const lifeguardZ of [-120, 0, 120]) {
      const lx = toX(110);
      const ly = toY(lifeguardZ);
      if (Math.hypot(lx - half, ly - half) > half - 6) continue;
      ctx.fillStyle = '#fff1cf';
      ctx.strokeStyle = '#ff6b7a';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(lx, ly, 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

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
      if (vehicle.isCurrent || vehicle.driverMode === 'pool') continue;
      const vx = toX(vehicle.x);
      const vy = toY(vehicle.z);
      if (Math.hypot(vx - half, vy - half) > half - 5) continue;
      const flashing = Math.sin(this.elapsed * 11) > 0;
      ctx.fillStyle =
        vehicle.driverMode === 'police'
          ? flashing
            ? '#ff3b5c'
            : '#4da9ff'
          : vehicle.driverMode === 'traffic'
            ? '#ff8f70'
            : '#f4c96b';
      ctx.strokeStyle = '#0b111d';
      ctx.lineWidth = 1.2;
      const radius = vehicle.driverMode === 'police' ? 3.4 : 2.6;
      ctx.beginPath();
      ctx.arc(vx, vy, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    for (const site of SERVICES) {
      const dx = toX(site.x) - half;
      const dy = toY(site.z) - half;
      const k = Math.min(1, (half - 10) / Math.hypot(dx, dy));
      ctx.save();
      ctx.translate(half + dx * k, half + dy * k);
      ctx.fillStyle = '#132037';
      ctx.strokeStyle = site.color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = site.color;
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(site.kind === 'cafe' ? '咖' : '修', 0, 0);
      ctx.restore();
    }

    for (const officer of state.officers) {
      const x = toX(officer.x);
      const y = toY(officer.z);
      if (Math.hypot(x - half, y - half) > half - 6) continue;
      ctx.fillStyle = state.wanted.stars ? '#ff5066' : '#499cff';
      ctx.strokeStyle = '#fff4c6';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x - 4, y - 4);
      ctx.lineTo(x + 4, y - 4);
      ctx.lineTo(x + 3, y + 2);
      ctx.lineTo(x, y + 5);
      ctx.lineTo(x - 3, y + 2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    for (const bundle of state.bundles) {
      const x = toX(bundle.x);
      const y = toY(bundle.z);
      if (Math.hypot(x - half, y - half) > half - 6) continue;
      ctx.fillStyle = '#68ffc0';
      ctx.strokeStyle = '#083329';
      ctx.fillRect(x - 5, y - 3, 10, 6);
      ctx.strokeRect(x - 5, y - 3, 10, 6);
      ctx.fillStyle = '#083329';
      ctx.fillRect(x - 1, y - 2, 2, 4);
    }

    for (const pickup of state.mission.pickupBlips) {
      const px = toX(pickup.x);
      const py = toY(pickup.z);
      const distFromCenter = Math.hypot(px - half, py - half);
      const maxR = half - 6;
      const clampedX = distFromCenter > maxR ? half + ((px - half) / distFromCenter) * maxR : px;
      const clampedY = distFromCenter > maxR ? half + ((py - half) / distFromCenter) * maxR : py;
      ctx.fillStyle = '#ffd166';
      ctx.strokeStyle = '#0b111d';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(clampedX, clampedY, distFromCenter > maxR ? 2.4 : 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    if (state.mission.active && state.mission.targetX !== null && state.mission.targetZ !== null) {
      const dx = toX(state.mission.targetX);
      const dy = toY(state.mission.targetZ);
      const vx = dx - half;
      const vy = dy - half;
      const distFromCenter = Math.hypot(vx, vy);
      const maxR = half - 7;
      const pulse = 1 + Math.sin(this.elapsed * 6) * 0.22;
      if (distFromCenter <= maxR) {
        ctx.strokeStyle = 'rgba(53, 230, 208, 0.55)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(dx, dy, 6.2 * pulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = '#35e6d0';
        ctx.strokeStyle = '#0b111d';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(dx, dy, 4.0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        const angle = Math.atan2(vy, vx);
        const edgeX = half + Math.cos(angle) * maxR;
        const edgeY = half + Math.sin(angle) * maxR;
        ctx.save();
        ctx.translate(edgeX, edgeY);
        ctx.rotate(angle);
        ctx.fillStyle = '#35e6d0';
        ctx.strokeStyle = '#0b111d';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(5, 0);
        ctx.lineTo(-4, -3.5);
        ctx.lineTo(-4, 3.5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.restore();
    ctx.restore();

    // North-up player arrow.
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(this.minimapRotating ? Math.PI : -state.playerYaw);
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

    // Compass "N" follows true north when the radar rotates.
    const cssHalf = (this.minimapCanvas.clientWidth || 152) * 0.5;
    if (this.minimapRotating) {
      const theta = state.playerYaw - Math.PI;
      const radius = cssHalf - 9;
      this.minimapLabelEl.style.left = `${cssHalf + Math.sin(theta) * radius}px`;
      this.minimapLabelEl.style.top = `${cssHalf - Math.cos(theta) * radius}px`;
      this.minimapLabelEl.style.transform = 'translate(-50%, -50%)';
    } else {
      this.minimapLabelEl.style.left = '50%';
      this.minimapLabelEl.style.top = '5px';
      this.minimapLabelEl.style.transform = 'translateX(-50%)';
    }
  }
}
