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

export interface MissionCheckpoint {
  x: number;
  z: number;
  radius: number;
  label: string;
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
export const MISSION_DROPOFF_RADIUS = 16.5;

/**
 * Two broad route gates between Ocean Drive and the roundabout. They sit on
 * the natural driving line, so the 45 second contract replay keeps working
 * while normal play gets an explicit multi-stage delivery with a readable
 * route instead of a single short hop.
 */
export const MISSION_CHECKPOINTS: MissionCheckpoint[] = [
  { x: -30.0, z: -6.5, radius: 8.5, label: '海洋大道中段' },
  { x: -46.0, z: -9.5, radius: 10.5, label: '棕榈环岛北口' },
];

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
  private checkpointIndex = 0;
  private startedThisFrame = false;
  private completedThisFrame = false;
  private failedThisFrame = false;
  private checkpointThisFrame = false;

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

  get checkpoints(): readonly MissionCheckpoint[] {
    return MISSION_CHECKPOINTS;
  }

  get nextCheckpoint(): MissionCheckpoint | null {
    return MISSION_CHECKPOINTS[this.checkpointIndex] ?? null;
  }

  get routeProgress(): { index: number; total: number } {
    return { index: this.checkpointIndex, total: MISSION_CHECKPOINTS.length };
  }

  get label(): string {
    if (this.active) return `${PICKUP_LABEL} · 前往${this.targetLabel}`;
    return PICKUP_LABEL;
  }

  get targetLabel(): string {
    return this.nextCheckpoint?.label ?? DROP_OFF_LABEL;
  }

  distanceToPickup(player: Pick<PlayerSnapshot, 'x' | 'z'>): number {
    return Math.hypot(player.x - MISSION_PICKUP.x, player.z - MISSION_PICKUP.z);
  }

  distanceToDropoff(player: Pick<PlayerSnapshot, 'x' | 'z'>): number {
    return Math.hypot(player.x - MISSION_DROPOFF.x, player.z - MISSION_DROPOFF.z);
  }

  /** HUD distance to the current route target (checkpoint or drop-off). */
  distanceToTarget(player: Pick<PlayerSnapshot, 'x' | 'z'>): number {
    const checkpoint = this.nextCheckpoint;
    if (checkpoint) {
      return Math.hypot(player.x - checkpoint.x, player.z - checkpoint.z);
    }
    return this.distanceToDropoff(player);
  }

  insidePickup(player: Pick<PlayerSnapshot, 'x' | 'z'>): boolean {
    return !this.active && this.distanceToPickup(player) <= MISSION_PICKUP_RADIUS;
  }

  /** Mission acceptance is reserved for a pedestrian inside the Ocean Drive ring. */
  canAccept(player: Pick<PlayerSnapshot, 'x' | 'z' | 'mode'>): boolean {
    return this.insidePickup(player) && player.mode === 'foot';
  }

  update(dt: number, input: InputState, player: PlayerSnapshot): void {
    this.startedThisFrame = false;
    this.completedThisFrame = false;
    this.failedThisFrame = false;
    this.checkpointThisFrame = false;

    if (!this.active) {
      if (input.consumePressed('KeyE') && this.canAccept(player)) {
        this.active = true;
        this.timeLeft = MISSION_TIME_LIMIT;
        this.checkpointIndex = 0;
        this.startedThisFrame = true;
      }
      return;
    }

    this.timeLeft = Math.max(0, this.timeLeft - dt);

    if (this.timeLeft <= 0) {
      this.active = false;
      this.failedCount += 1;
      this.failedThisFrame = true;
      return;
    }

    const checkpoint = this.nextCheckpoint;
    if (checkpoint) {
      const distance = Math.hypot(player.x - checkpoint.x, player.z - checkpoint.z);
      if (distance <= checkpoint.radius) {
        this.checkpointIndex += 1;
        this.checkpointThisFrame = true;
      }
      return;
    }

    if (this.distanceToDropoff(player) <= MISSION_DROPOFF_RADIUS) {
      this.active = false;
      this.completedCount += 1;
      this.timeLeft = 0;
      this.completedThisFrame = true;
      return;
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

  get reachedCheckpoint(): boolean {
    return this.checkpointThisFrame;
  }

  get failures(): number {
    return this.failedCount;
  }

  snapshot(): MissionSnapshot {
    return {
      active: this.active,
      timeLeft: this.timeLeft,
      completedCount: this.completedCount,
      checkpointIndex: this.checkpointIndex,
      checkpointTotal: MISSION_CHECKPOINTS.length,
    };
  }
}
