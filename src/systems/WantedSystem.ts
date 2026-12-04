import type { WantedSnapshot } from '../types/protocol';

export interface WantedUpdate {
  playerSpeed: number;
  nearestPoliceDistance: number;
  activePursuers: number;
}

const ARREST_RADIUS = 12.0;
const ARREST_SPEED = 2.0;
const ARREST_SECONDS = 3.0;
const EVADE_RADIUS = 75.0;
const EVADE_SECONDS = 2.5;

/**
 * Sole writer of wanted stars and settlement timers. Arrest and evade
 * transitions are surfaced as one-shot events; `main` applies the cash fine
 * and respawn through the owning controllers.
 */
export class WantedSystem {
  private stars = 0;
  private arrestCount = 0;
  private evadeCount = 0;
  private arrestTimer = 0;
  private evadeTimer = 0;
  private arrestPending = false;
  private arrestedThisFrame = false;
  private evadedThisFrame = false;

  get wantedStars(): number {
    return this.stars;
  }

  addStars(amount: number): void {
    if (amount <= 0) return;
    this.stars = Math.min(3, this.stars + Math.floor(amount));
    this.evadeTimer = 0;
  }

  clear(): void {
    this.stars = 0;
    this.arrestTimer = 0;
    this.evadeTimer = 0;
  }

  update(dt: number, update: WantedUpdate): void {
    this.arrestedThisFrame = false;
    this.evadedThisFrame = false;
    if (this.stars <= 0 || update.activePursuers <= 0) {
      this.arrestTimer = 0;
      this.evadeTimer = 0;
      return;
    }

    if (
      update.playerSpeed < ARREST_SPEED &&
      update.nearestPoliceDistance < ARREST_RADIUS
    ) {
      this.arrestTimer += dt;
    } else {
      this.arrestTimer = Math.max(0, this.arrestTimer - dt * 1.5);
    }

    if (update.nearestPoliceDistance > EVADE_RADIUS) {
      this.evadeTimer += dt;
    } else {
      this.evadeTimer = 0;
    }

    if (this.arrestTimer >= ARREST_SECONDS) {
      this.stars = 0;
      this.arrestTimer = 0;
      this.evadeTimer = 0;
      this.arrestCount += 1;
      this.arrestedThisFrame = true;
      this.arrestPending = true;
      return;
    }

    if (this.evadeTimer >= EVADE_SECONDS) {
      this.stars = 0;
      this.arrestTimer = 0;
      this.evadeTimer = 0;
      this.evadeCount += 1;
      this.evadedThisFrame = true;
    }
  }

  /** True on the frame the arrest settlement fires. */
  get arrested(): boolean {
    return this.arrestedThisFrame;
  }

  get evaded(): boolean {
    return this.evadedThisFrame;
  }

  consumeArrest(): boolean {
    const pending = this.arrestPending;
    this.arrestPending = false;
    return pending;
  }

  get arrestProgress(): number {
    return Math.min(1, this.arrestTimer / ARREST_SECONDS);
  }

  snapshot(): WantedSnapshot {
    return {
      stars: this.stars,
      arrestCount: this.arrestCount,
      evadeCount: this.evadeCount,
    };
  }
}
