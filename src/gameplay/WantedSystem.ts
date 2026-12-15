export type WantedState = 'clear' | 'chased' | 'evading' | 'escaped' | 'busted';

export interface WantedSnapshot {
  stars: number;
  heat: number;
  maxHeat: number;
  nextStarProgress: number;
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
const PURSUIT_GRACE = 1.8;
const ESCAPE_SECONDS = 10;
const ARREST_BAIL = 500;
const MAX_HEAT = 5;
const STAR_THRESHOLDS = [1.0, 2.4, 4.0] as const;

/**
 * Centralized player-aggressor check for vehicle-vs-vehicle impacts.
 * Prevents police ramming or defensive braking collisions from blaming the player.
 */
export function isPlayerVehicleAggressor(
  playerSpeed: number,
  playerBraking: boolean,
  playerTowardSpeed: number,
  otherTowardSpeed: number,
  otherIsPolice: boolean,
): boolean {
  if (playerBraking || playerSpeed <= 5.0 || playerTowardSpeed <= 3.5) {
    return false;
  }
  const threshold = otherIsPolice ? 0.85 : 0.65;
  return playerTowardSpeed >= otherTowardSpeed * threshold;
}

export class WantedSystem {
  public stars = 0;
  public heat = 0;
  public cash = 0;
  public state: WantedState = 'clear';
  public cooldownRemaining = 0;
  public cooldownTotal = ESCAPE_SECONDS;
  public bustedTimer = 0;
  public arrestGrace = 0;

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

  clearPursuit(): void {
    this.stars = this.heat = this.bustedTimer = this.cooldownRemaining = 0;
    this.arrestGrace = 0;
    this.bannerTimer = this.pursuitGrace = 0;
    this.bannerText = null;
    this.state = 'clear';
  }

  public addCash(amount: number): void {
    this.cash = Math.max(0, this.cash + Math.round(amount));
  }

  public trySpend(amount: number): boolean {
    if (amount <= 0) return true;
    if (this.cash < amount) return false;
    this.cash -= amount;
    return true;
  }

  private applyPlayerHeat(delta: number, minHeat = 0, alwaysRefresh = false): boolean {
    const previousStars = this.stars;
    this.heat = Math.min(MAX_HEAT, Math.max(this.heat + delta, minHeat));
    this.syncStars();
    if (alwaysRefresh || this.stars > 0) {
      if (this.stars > 0) this.refreshPursuit();
    }
    return this.stars > previousStars;
  }

  public reportCarjack(byPlayer = true): void {
    if (!byPlayer) return;
    const upgraded = this.applyPlayerHeat(0.75, 1.15, true);
    if (upgraded) {
      this.toastCallback?.(`抢车触发 ${this.stars}★ 通缉！警方正在包抄拦截`, 3.2);
    }
  }

  public reportPropHit(kind: 'hydrant' | 'crate' | 'umbrella' | 'lounger', byPlayer = true): void {
    if (!byPlayer) return;
    const heat = kind === 'hydrant' ? 0.48
      : kind === 'umbrella' ? 0.34
        : kind === 'lounger' ? 0.28 : 0.22;
    this.applyPlayerHeat(heat);
  }

  public reportPedestrianHit(officer = false, byPlayer = true): void {
    if (!byPlayer) return;
    this.applyPlayerHeat(officer ? 1.45 : 0.68);
    if (officer) this.toastCallback?.('袭击巡警 · 通缉升级', 2.5);
  }

  public reportTrafficCrash(impactSpeed: number, byPlayer = true): void {
    if (!byPlayer || impactSpeed <= 5.0 || this.trafficCrashCooldown > 0) return;
    this.trafficCrashCooldown = 1.5;
    const t = Math.min(1, Math.max(0, (impactSpeed - 5.0) / 10.0));
    this.applyPlayerHeat(0.32 + 0.28 * t);
  }

  public reportSidewalkSpeeding(dt: number, speed: number, byPlayer = true): void {
    if (!byPlayer || speed <= 11.5 || dt <= 0 || this.sidewalkCooldown > 0) return;
    this.sidewalkCooldown = 0.85;
    const speedRatio = Math.min(1, (speed - 11.5) / 14.0);
    this.applyPlayerHeat(0.2 + 0.16 * speedRatio);
  }

  public reportPoliceRam(byPlayer = true): void {
    if (!byPlayer || this.ramCooldown > 0) return;
    this.ramCooldown = 1.6;
    this.applyPlayerHeat(0.9, 2.45, true);
    this.toastCallback?.(`袭警冲撞！通缉升级至 ${this.stars}★`, 3.0);
  }

  private syncStars(): void {
    this.stars = this.heat >= STAR_THRESHOLDS[2]
      ? 3
      : this.heat >= STAR_THRESHOLDS[1]
        ? 2
        : this.heat >= STAR_THRESHOLDS[0]
          ? 1
          : 0;
  }

  private refreshPursuit(): void {
    this.state = 'chased';
    this.cooldownTotal = ESCAPE_SECONDS;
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
    footArrest = false,
    policeArrestDistance = Infinity,
  ): void {
    const step = Math.min(dt, 0.05);
    this.ramCooldown = Math.max(0, this.ramCooldown - step);
    this.trafficCrashCooldown = Math.max(0, this.trafficCrashCooldown - step);
    this.sidewalkCooldown = Math.max(0, this.sidewalkCooldown - step);
    this.pursuitGrace = Math.max(0, this.pursuitGrace - step);
    this.arrestGrace = Math.max(0, this.arrestGrace - step);

    if (this.bannerTimer > 0) {
      this.bannerTimer -= step;
      if (this.bannerTimer <= 0 && (this.state === 'escaped' || this.state === 'busted')) {
        this.state = 'clear';
        this.bannerText = null;
      }
    }

    if (this.stars === 0) {
      this.bustedTimer = 0;
      this.heat = Math.max(0, this.heat - step * 0.05);
      return;
    }

    const carArrest = policeArrestDistance < BUSTED_PIN_RADIUS && playerSpeed < BUSTED_MAX_SPEED;
    if (this.arrestGrace <= 0 && (carArrest || footArrest)) {
      this.bustedTimer += step;
      if (this.bustedTimer >= BUSTED_DURATION) {
        const paid = Math.min(this.cash, ARREST_BAIL);
        this.cash = Math.max(0, this.cash - ARREST_BAIL);
        this.stars = 0;
        this.heat = 0;
        this.bustedTimer = 0;
        this.pursuitGrace = 0;
        this.cooldownRemaining = 0;
        this.arrestGrace = 3.0;
        this.state = 'busted';
        this.bannerTimer = 3.2;
        this.bannerText = paid >= ARREST_BAIL
          ? `已被逮捕！缴纳保释金 $${ARREST_BAIL}`
          : paid > 0
            ? `已被逮捕！保释金 $${ARREST_BAIL} · 已扣 $${paid}，现金清零`
            : `已被逮捕！保释金 $${ARREST_BAIL} · 现金不足，余额已清零`;
        // Move the player home before the bail toast so vehicle-exit messages
        // cannot overwrite the arrest feedback.
        callbacks?.onBusted?.(paid);
        this.toastCallback?.(this.bannerText, 3.2);
        return;
      }
    } else {
      this.bustedTimer = Math.max(0, this.bustedTimer - step * 1.8);
    }

    if (hasVisualContact) {
      this.pursuitGrace = 0;
      this.state = 'chased';
      this.cooldownTotal = ESCAPE_SECONDS;
      this.cooldownRemaining = this.cooldownTotal;
    } else if (this.pursuitGrace > 0) {
      this.state = 'chased';
      this.cooldownRemaining = this.cooldownTotal;
    } else {
      this.state = 'evading';
      const farBonus = Math.min(minPoliceDistance, nearestOfficer) > 120 ? 1.15 : 1.0;
      this.cooldownRemaining = Math.max(0, this.cooldownRemaining - step * farBonus);
      if (this.cooldownRemaining <= 0) {
        this.stars = 0;
        this.heat = 0;
        this.bustedTimer = 0;
        this.pursuitGrace = 0;
        this.state = 'escaped';
        this.bannerTimer = 3.0;
        this.bannerText = '成功摆脱通缉！';
        this.toastCallback?.(this.bannerText, 3.0);
        callbacks?.onEscaped?.();
      }
    }
  }

  private getNextStarProgress(): number {
    if (this.stars === 0) return Math.min(1, Math.max(0, this.heat / STAR_THRESHOLDS[0]));
    if (this.stars === 1) {
      return Math.min(1, Math.max(0, (this.heat - STAR_THRESHOLDS[0]) / (STAR_THRESHOLDS[1] - STAR_THRESHOLDS[0])));
    }
    if (this.stars === 2) {
      return Math.min(1, Math.max(0, (this.heat - STAR_THRESHOLDS[1]) / (STAR_THRESHOLDS[2] - STAR_THRESHOLDS[1])));
    }
    return 1;
  }

  public getSnapshot(): WantedSnapshot {
    return {
      stars: this.stars,
      heat: this.heat,
      maxHeat: MAX_HEAT,
      nextStarProgress: this.getNextStarProgress(),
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
