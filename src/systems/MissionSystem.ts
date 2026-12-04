import type {
  InputState,
  MissionSnapshot,
  PlayerSnapshot,
} from '../types/protocol';

export interface MissionPoint {
  x: number;
  y: number;
  z: number;
}

/** Ocean Drive pickup ring and the roundabout drop-off from the contract. */
export const MISSION_PICKUP: MissionPoint = { x: -4.0, y: 0.15, z: -5.0 };
export const MISSION_DROPOFF: MissionPoint = { x: -56.0, y: 0.0, z: -14.0 };
export const MISSION_REWARD = 500;
export const MISSION_TIME_LIMIT = 45;
export const MISSION_PICKUP_RADIUS = 3.5;
/**
 * The drop-off is the south-west circulatory lane of the Central Palm
 * Roundabout. The zone is generous enough for a full-size sedan to pull in
 * from Sunset Cross St without threading the island palms.
 */
export const MISSION_DROPOFF_RADIUS = 15.5;

const PICKUP_LABEL = '接送任务';
const DROP_OFF_LABEL = '棕榈环岛送达点';

/**
 * Sole writer of the timed-delivery mission state. Rewards are surfaced as
 * one-shot events; `main` credits the player through the controller that owns
 * cash. All distances are horizontal metres on the same fixed simulation step
 * used by movement and driving.
 */
export class MissionSystem {
  private active = false;
  private timeLeft = 0;
  private completedCount = 0;
  private failedCount = 0;
  private startedThisFrame = false;
  private completedThisFrame = false;
  private failedThisFrame = false;

  get pickup(): MissionPoint {
    return MISSION_PICKUP;
  }

  get dropoff(): MissionPoint {
    return MISSION_DROPOFF;
  }

  get pickupRadius(): number {
    return MISSION_PICKUP_RADIUS;
  }

  get dropoffRadius(): number {
    return MISSION_DROPOFF_RADIUS;
  }

  get timeLimit(): number {
    return MISSION_TIME_LIMIT;
  }

  get isActive(): boolean {
    return this.active;
  }

  get remaining(): number {
    return this.timeLeft;
  }

  get label(): string {
    if (this.active) return `${PICKUP_LABEL} · 前往${DROP_OFF_LABEL}`;
    return PICKUP_LABEL;
  }

  get targetLabel(): string {
    return DROP_OFF_LABEL;
  }

  distanceToPickup(player: Pick<PlayerSnapshot, 'x' | 'z'>): number {
    return Math.hypot(player.x - MISSION_PICKUP.x, player.z - MISSION_PICKUP.z);
  }

  distanceToDropoff(player: Pick<PlayerSnapshot, 'x' | 'z'>): number {
    return Math.hypot(player.x - MISSION_DROPOFF.x, player.z - MISSION_DROPOFF.z);
  }

  insidePickup(player: Pick<PlayerSnapshot, 'x' | 'z'>): boolean {
    return !this.active && this.distanceToPickup(player) <= MISSION_PICKUP_RADIUS;
  }

  update(dt: number, input: InputState, player: PlayerSnapshot): void {
    this.startedThisFrame = false;
    this.completedThisFrame = false;
    this.failedThisFrame = false;

    if (!this.active) {
      if (input.consumePressed('KeyE') && this.insidePickup(player)) {
        this.active = true;
        this.timeLeft = MISSION_TIME_LIMIT;
        this.startedThisFrame = true;
      }
      return;
    }

    this.timeLeft = Math.max(0, this.timeLeft - dt);
    if (this.distanceToDropoff(player) <= MISSION_DROPOFF_RADIUS) {
      this.active = false;
      this.completedCount += 1;
      this.timeLeft = 0;
      this.completedThisFrame = true;
      return;
    }
    if (this.timeLeft <= 0) {
      this.active = false;
      this.failedCount += 1;
      this.failedThisFrame = true;
    }
  }

  /** One-shot events consumed by the composition root (main.ts). */
  get started(): boolean {
    return this.startedThisFrame;
  }

  get completed(): boolean {
    return this.completedThisFrame;
  }

  get failed(): boolean {
    return this.failedThisFrame;
  }

  get failures(): number {
    return this.failedCount;
  }

  snapshot(): MissionSnapshot {
    return {
      active: this.active,
      timeLeft: this.timeLeft,
      completedCount: this.completedCount,
    };
  }
}
