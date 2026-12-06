export type WantedState = 'clear' | 'chased' | 'evading' | 'escaped' | 'busted';

export interface WantedSnapshot {
  stars: number;
  heat: number;
  cash: number;
  state: WantedState;
  cooldownRemaining: number;
  cooldownTotal: number;
  bustedProgress: number;
  bustedSecondsLeft: number;
  bannerText: string | null;
}

const BUSTED_PIN_RADIUS = 7.0;
const BUSTED_MAX_SPEED = 1.5;
const BUSTED_DURATION = 3.0;

export class WantedSystem {
  public stars = 0;
  public heat = 0;
  public cash = 0;
  public state: WantedState = 'clear';
  public cooldownRemaining = 0;
  public cooldownTotal = 10;
  public bustedTimer = 0;

  private bannerTimer = 0;
  private bannerText: string | null = null;
  private ramCooldown = 0;
  private trafficCrashCooldown = 0;
  private toastCallback: ((msg: string, dur?: number) => void) | null = null;

  public setToastCallback(cb: (msg: string, dur?: number) => void): void {
    this.toastCallback = cb;
  }

  public addCash(amount: number): void {
    this.cash = Math.max(0, this.cash + Math.round(amount));
  }

  public reportCarjack(): void {
    const prevStars = this.stars;
    this.heat = Math.max(this.heat + 0.6, 1.2);
    this.syncStarsFromHeat();
    this.refreshPursuitState();
    if (this.stars > prevStars) {
      this.toastCallback?.(`抢劫车辆触发 ${this.stars}★ 通缉！警方正在包抄拦截`, 3.4);
    } else {
      this.toastCallback?.('抢夺行驶车辆！通缉热度上升', 2.6);
    }
  }

  public reportPropHit(kind: 'hydrant' | 'crate'): void {
    const prevStars = this.stars;
    this.heat = Math.min(5.0, this.heat + (kind === 'hydrant' ? 0.72 : 0.52));
    this.syncStarsFromHeat();
    if (this.stars > 0) {
      this.refreshPursuitState();
      if (this.stars > prevStars) {
        this.toastCallback?.(`破坏市政设施触发 ${this.stars}★ 通缉！`, 3.0);
      }
    }
  }

  public reportPedestrianHit(): void {
    const prevStars = this.stars;
    this.heat = Math.min(5.0, this.heat + 1.1);
    this.syncStarsFromHeat();
    if (this.stars > 0) {
      this.refreshPursuitState();
      if (this.stars > prevStars) {
        this.toastCallback?.(`危险驾驶伤人触发 ${this.stars}★ 通缉！`, 3.0);
      }
    }
  }

  public reportTrafficCrash(impactSpeed: number): void {
    if (impactSpeed <= 5.0 || this.trafficCrashCooldown > 0) return;
    this.trafficCrashCooldown = 1.5;
    const prevStars = this.stars;
    const t = Math.max(0, Math.min(1, (impactSpeed - 5.0) / 10.0));
    const heatGain = 0.65 + 0.4 * t;
    this.heat = Math.min(5.0, this.heat + heatGain);
    this.syncStarsFromHeat();
    if (this.stars > 0) {
      this.refreshPursuitState();
      if (this.stars > prevStars) {
        this.toastCallback?.(`恶意撞车肇事触发 ${this.stars}★ 通缉！`, 3.0);
      }
    }
  }

  public reportSidewalkSpeeding(dt: number, speed: number): void {
    if (speed <= 11.0 || dt <= 0) return;
    const clampedDt = Math.min(dt, 0.05);
    const prevStars = this.stars;
    const speedRatio = Math.min(1, (speed - 11.0) / 14.0);
    const heatRate = 0.55 + 0.35 * speedRatio;
    this.heat = Math.min(5.0, this.heat + heatRate * clampedDt);
    this.syncStarsFromHeat();
    if (this.stars > prevStars) {
      this.refreshPursuitState();
      this.toastCallback?.(`人行道危险飙车触发 ${this.stars}★ 通缉！`, 3.0);
    }
  }

  public reportPoliceRam(): void {
    if (this.ramCooldown > 0) return;
    this.ramCooldown = 1.6;
    const prevStars = this.stars;
    this.heat = Math.max(this.heat + 0.85, 2.45);
    this.syncStarsFromHeat();
    this.refreshPursuitState();
    if (this.stars > prevStars) {
      this.toastCallback?.(`袭警冲撞！通缉升级至 ${this.stars}★`, 3.2);
    }
  }

  private syncStarsFromHeat(): void {
    if (this.heat >= 4.0) {
      this.stars = 3;
    } else if (this.heat >= 2.4) {
      this.stars = 2;
    } else if (this.heat >= 1.0) {
      this.stars = 1;
    } else {
      this.stars = 0;
    }
  }

  private refreshPursuitState(): void {
    this.state = 'chased';
    this.cooldownTotal = this.stars === 1 ? 10 : this.stars === 2 ? 14 : 18;
    this.cooldownRemaining = this.cooldownTotal;
    this.bannerTimer = 0;
    this.bannerText = null;
  }

  public update(
    dt: number,
    playerSpeed: number,
    minPoliceDist: number,
    hasAnyVisualContact: boolean,
    callbacks?: {
      onEscaped?: () => void;
      onBusted?: (fine: number) => void;
    },
  ): void {
    const clampedDt = Math.min(dt, 0.05);
    if (this.ramCooldown > 0) {
      this.ramCooldown = Math.max(0, this.ramCooldown - clampedDt);
    }
    if (this.trafficCrashCooldown > 0) {
      this.trafficCrashCooldown = Math.max(0, this.trafficCrashCooldown - clampedDt);
    }

    if (this.stars === 0) {
      // Gentle decay of sub-1★ property damage heat
      if (this.heat > 0) {
        this.heat = Math.max(0, this.heat - clampedDt * 0.08);
      }
      if (this.bannerTimer > 0) {
        this.bannerTimer -= clampedDt;
        if (this.bannerTimer <= 0) {
          this.state = 'clear';
          this.bannerText = null;
        }
      }
      return;
    }

    // Check Busted condition: pinned at < 1.5 m/s for 3.0s while police within < 7.0m
    if (minPoliceDist < BUSTED_PIN_RADIUS && playerSpeed < BUSTED_MAX_SPEED) {
      this.bustedTimer += clampedDt;
      if (this.bustedTimer >= BUSTED_DURATION) {
        const fine = Math.min(this.cash, 100 * this.stars);
        this.cash -= fine;
        this.stars = 0;
        this.heat = 0;
        this.bustedTimer = 0;
        this.cooldownRemaining = 0;
        this.state = 'busted';
        this.bannerTimer = 3.2;
        this.bannerText = fine > 0 ? `已被逮捕！缴纳保释金 $${fine}` : '已被逮捕！警方将你押送回街区';
        callbacks?.onBusted?.(fine);
        return;
      }
    } else {
      this.bustedTimer = Math.max(0, this.bustedTimer - clampedDt * 1.8);
    }

    // Check Chased vs Evading cooldown
    if (hasAnyVisualContact) {
      this.state = 'chased';
      this.cooldownTotal = this.stars === 1 ? 10 : this.stars === 2 ? 14 : 18;
      this.cooldownRemaining = this.cooldownTotal;
    } else {
      this.state = 'evading';
      const coolRate = minPoliceDist > 110 ? 1.5 : 1.0;
      this.cooldownRemaining = Math.max(0, this.cooldownRemaining - clampedDt * coolRate);
      if (this.cooldownRemaining <= 0) {
        this.stars = 0;
        this.heat = 0;
        this.bustedTimer = 0;
        this.state = 'escaped';
        this.bannerTimer = 3.0;
        this.bannerText = '成功摆脱通缉！';
        callbacks?.onEscaped?.();
      }
    }
  }

  public getSnapshot(): WantedSnapshot {
    return {
      stars: this.stars,
      heat: this.heat,
      cash: this.cash,
      state: this.state,
      cooldownRemaining: this.cooldownRemaining,
      cooldownTotal: this.cooldownTotal,
      bustedProgress: this.stars > 0 ? Math.min(1, this.bustedTimer / BUSTED_DURATION) : 0,
      bustedSecondsLeft: Math.max(0, BUSTED_DURATION - this.bustedTimer),
      bannerText: this.bannerText,
    };
  }
}
