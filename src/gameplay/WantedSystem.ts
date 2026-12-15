export type WantedState = 'clear' | 'chased' | 'evading' | 'escaped' | 'busted';

export interface WantedSnapshot {
  stars: number;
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
const PURSUIT_GRACE = 4.0;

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
  private sidewalkCooldown = 0;
  private pursuitGrace = 0;
  private toastCallback: ((message: string, duration?: number) => void) | null = null;

  public setToastCallback(callback: (message: string, duration?: number) => void): void {
    this.toastCallback = callback;
  }

  clearPursuit() {
    this.stars = this.heat = this.bustedTimer = this.cooldownRemaining = 0;
    this.bannerTimer = this.pursuitGrace = 0;
    this.bannerText = null;
    this.state = 'clear';
  }

  public addCash(amount: number): void {
    this.cash = Math.max(0, this.cash + Math.round(amount));
  }

  public reportCarjack(): void {
    const previous = this.stars;
    this.heat = Math.max(this.heat + 0.7, 1.2);
    this.syncStars();
    this.refreshPursuit();
    if (this.stars > previous) {
      this.toastCallback?.(`抢车触发 ${this.stars}★ 通缉！警方正在包抄拦截`, 3.2);
    }
  }

  public reportPropHit(kind: 'hydrant' | 'crate'): void {
    this.heat = Math.min(5, this.heat + (kind === 'hydrant' ? 0.72 : 0.52));
    this.syncStars();
    if (this.stars > 0) this.refreshPursuit();
  }

  public reportPedestrianHit(officer = false): void {
    this.heat = Math.min(5, this.heat + (officer ? 2.5 : 1.10));
    if (officer) this.toastCallback?.('袭击巡警 · 通缉升级', 2.5);
    this.syncStars();
    if (this.stars > 0) this.refreshPursuit();
  }

  public reportTrafficCrash(impactSpeed: number): void {
    if (impactSpeed <= 5.0 || this.trafficCrashCooldown > 0) return;
    this.trafficCrashCooldown = 1.5;
    const t = Math.min(1, Math.max(0, (impactSpeed - 5.0) / 10.0));
    this.heat = Math.min(5, this.heat + 0.65 + 0.4 * t);
    this.syncStars();
    if (this.stars > 0) this.refreshPursuit();
  }

  public reportSidewalkSpeeding(dt: number, speed: number): void {
    if (speed <= 11.0 || dt <= 0 || this.sidewalkCooldown > 0) return;
    this.sidewalkCooldown = 0.6;
    const speedRatio = Math.min(1, (speed - 11.0) / 14.0);
    this.heat = Math.min(5, this.heat + (0.55 + 0.35 * speedRatio) * 0.6);
    this.syncStars();
    if (this.stars > 0) this.refreshPursuit();
  }

  public reportPoliceRam(): void {
    if (this.ramCooldown > 0) return;
    this.ramCooldown = 1.6;
    this.heat = Math.max(this.heat + 0.85, 2.45);
    this.syncStars();
    this.refreshPursuit();
    this.toastCallback?.(`袭警冲撞！通缉升级至 ${this.stars}★`, 3.0);
  }

  private syncStars(): void {
    this.stars = this.heat >= 4 ? 3 : this.heat >= 2.4 ? 2 : this.heat >= 1 ? 1 : 0;
  }

  private refreshPursuit(): void {
    this.state = 'chased';
    this.cooldownTotal = this.stars === 1 ? 10 : this.stars === 2 ? 14 : 18;
    this.cooldownRemaining = this.cooldownTotal;
    this.pursuitGrace = PURSUIT_GRACE;
    this.bannerTimer = 0;
    this.bannerText = null;
  }

  public update(
    dt: number,
    playerSpeed: number,
    minPoliceDistance: number,
    hasVisualContact: boolean,
    callbacks?: { onEscaped?: () => void; onBusted?: (fine: number) => void },
    nearestOfficer = Infinity,
  ): void {
    const step = Math.min(dt, 0.05);
    this.ramCooldown = Math.max(0, this.ramCooldown - step);
    this.trafficCrashCooldown = Math.max(0, this.trafficCrashCooldown - step);
    this.sidewalkCooldown = Math.max(0, this.sidewalkCooldown - step);
    this.pursuitGrace = Math.max(0, this.pursuitGrace - step);

    if (this.bannerTimer > 0) {
      this.bannerTimer -= step;
      if (this.bannerTimer <= 0 && (this.state === 'escaped' || this.state === 'busted')) {
        this.state = 'clear';
        this.bannerText = null;
      }
    }

    if (this.stars === 0) {
      this.heat = Math.max(0, this.heat - step * 0.08);
      return;
    }

    if (minPoliceDistance < BUSTED_PIN_RADIUS && playerSpeed < BUSTED_MAX_SPEED) {
      this.bustedTimer += step;
      if (this.bustedTimer >= BUSTED_DURATION) {
        const fine = Math.min(this.cash, 100 * this.stars);
        this.cash -= fine;
        this.stars = 0;
        this.heat = 0;
        this.bustedTimer = 0;
        this.pursuitGrace = 0;
        this.state = 'busted';
        this.bannerTimer = 3.2;
        this.bannerText = fine > 0 ? `已被逮捕！缴纳保释金 $${fine}` : '已被逮捕！';
        this.toastCallback?.(this.bannerText, 3.2);
        callbacks?.onBusted?.(fine);
        return;
      }
    } else {
      this.bustedTimer = Math.max(0, this.bustedTimer - step * 1.8);
    }

    if (hasVisualContact) {
      this.pursuitGrace = 0;
      this.state = 'chased';
      this.cooldownTotal = this.stars === 1 ? 10 : this.stars === 2 ? 14 : 18;
      this.cooldownRemaining = this.cooldownTotal;
    } else if (this.pursuitGrace > 0) {
      this.state = 'chased';
      this.cooldownRemaining = this.cooldownTotal;
    } else {
      this.state = 'evading';
      this.cooldownRemaining = Math.max(
        0,
        this.cooldownRemaining - step * (Math.min(minPoliceDistance, nearestOfficer) > 110 ? 1.5 : 1),
      );
      if (this.cooldownRemaining <= 0) {
        this.stars = 0;
        this.heat = 0;
        this.bustedTimer = 0;
        this.pursuitGrace = 0;
        this.state = 'escaped';
        this.bannerTimer = 3;
        this.bannerText = '成功摆脱通缉！';
        this.toastCallback?.(this.bannerText, 3);
        callbacks?.onEscaped?.();
      }
    }
  }

  public getSnapshot(): WantedSnapshot {
    return {
      stars: this.stars,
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
