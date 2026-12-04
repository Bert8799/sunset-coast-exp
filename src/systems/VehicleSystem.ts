import * as THREE from 'three';
import type {
  AabbCollider,
  InputState,
  MinimapBlip,
  PlayerSnapshot,
  PropHit,
  PropId,
  VehicleAccess,
  VehicleBlockBox,
  VehicleCrash,
  VehicleEnterResult,
  VehicleId,
  VehicleLightInfo,
  VehicleSnapshot,
  VehicleThreat,
  WorldQuery,
} from '../types/protocol';
import { VehicleEntity } from '../entities/VehicleEntity';
import { VEHICLE_DIMENSIONS, type VehicleDimensions } from '../entities/vehicleSpecs';
import type { AssetLibrary } from '../world/AssetLibrary';
import { angleDelta, clamp, dampFactor } from '../world/math';

interface HandlingSpec {
  maxSpeed: number;
  reverseSpeed: number;
  acceleration: number;
  braking: number;
  reverseAcceleration: number;
  rollingResistance: number;
  handbrake: number;
  grip: number;
  driftGrip: number;
  steerRate: number;
  driftSteer: number;
  steerSmoothing: number;
  /** Fraction of pull lost at the top of the speed range (0..1). */
  accelerationFalloff: number;
  /** Fraction of steering authority lost at the top of the speed range (0..1). */
  steeringFalloff: number;
}

/**
 * Per-class feel: top speed, pull, grip and steering response in SI units.
 * The launch is deliberately punchy for the arcade brief, but the high-speed
 * pull and steering authority taper so Ocean Drive, the roundabout and the
 * open beach stay controllable at the top of the range.
 */
const HANDLING: Record<VehicleId, HandlingSpec> = {
  car_sport: {
    maxSpeed: 20,
    reverseSpeed: 7,
    acceleration: 15.5,
    braking: 30,
    reverseAcceleration: 7,
    rollingResistance: 3.8,
    handbrake: 4.5,
    grip: 10,
    driftGrip: 3,
    steerRate: 1.55,
    driftSteer: 1.6,
    steerSmoothing: 9.5,
    accelerationFalloff: 0.6,
    steeringFalloff: 0.48,
  },
  car_sedan: {
    maxSpeed: 21,
    reverseSpeed: 6.5,
    acceleration: 13.5,
    braking: 28,
    reverseAcceleration: 6.5,
    rollingResistance: 3.3,
    handbrake: 4.2,
    grip: 10.5,
    driftGrip: 3.4,
    steerRate: 0.8,
    driftSteer: 1.1,
    steerSmoothing: 8.5,
    accelerationFalloff: 0.55,
    steeringFalloff: 0.42,
  },
  car_suv: {
    maxSpeed: 18.5,
    reverseSpeed: 6,
    acceleration: 11.5,
    braking: 26,
    reverseAcceleration: 6,
    rollingResistance: 3.6,
    handbrake: 3.8,
    grip: 11,
    driftGrip: 3.8,
    steerRate: 1.3,
    driftSteer: 1.1,
    steerSmoothing: 8,
    accelerationFalloff: 0.5,
    steeringFalloff: 0.4,
  },
  car_police: {
    maxSpeed: 27,
    reverseSpeed: 8,
    acceleration: 17,
    braking: 31,
    reverseAcceleration: 7,
    rollingResistance: 3,
    handbrake: 4.5,
    grip: 10.5,
    driftGrip: 3.2,
    steerRate: 1.6,
    driftSteer: 1.3,
    steerSmoothing: 10,
    accelerationFalloff: 0.6,
    steeringFalloff: 0.45,
  },
};

type VehicleKind = 'parked' | 'traffic' | 'police';

interface VehiclePlacement {
  id: VehicleId;
  x: number;
  z: number;
  yaw: number;
  kind: VehicleKind;
  cruiseSpeed?: number;
  route?: Array<[number, number]>;
  /** Police dispatch candidate; hidden until Wanted stars are raised. */
  candidate?: boolean;
  flankOffset?: number;
  /** Delay before an ambient car streams in under the loading-card fade. */
  revealDelay?: number;
}

const PLACEMENTS: VehiclePlacement[] = [
  // M2's frozen approach walks south-east from spawn. Park the sport car in
  // the west kerb lane, just inside the 3.2m entry reach, so it streams in
  // under the loading-card fade while the frozen KeyF step still finds it.
  { id: 'car_sport', x: -0.8, z: 6.6, yaw: 0, kind: 'parked', revealDelay: 0.28 },
  // M4 delivery sedan: pulled in on the west kerb, clear of the crosswalk and
  // the camera-relative walking lane. Keeping it at x=-6.75 preserves the
  // 3.2m entry reach of the frozen M4 replay while the z offset opens the
  // spawn view; the offset also leaves the M2 stepping lane clear.
  { id: 'car_sedan', x: -6.75, z: 0.8, yaw: -1.5708, kind: 'parked' },
  // Ambient SUV stays on the Ocean Drive kerb bay, far south of the spawn.
  // Vehicles are only placed on the road fabric; the beach remains open for
  // the player's M2 ramp run without an ambient car parked in the sand.
  { id: 'car_suv', x: 0.5, z: 112.0, yaw: 0, kind: 'parked' },
  // The M3 carjack target: a moving sedan approaching the spawn crosswalk.
  // It starts far enough north to stay out of the opening frame, then cruises
  // in at a believable city speed so the frozen 65-frame approach still meets
  // it within the 3.2m entry reach. Once past the M2/M3 action it joins a
  // right-hand loop around the z=40..80 block so it never needs a road-wide
  // U-turn.
  {
    id: 'car_sedan',
    x: 1.8,
    z: -16.5,
    yaw: 0,
    kind: 'traffic',
    cruiseSpeed: 13.5,
    route: [
      [1.8, 76.5],
      [-2.5, 76.5],
      [-26.5, 76.5],
      [-26.5, 43.5],
      [-2.5, 43.5],
      [1.8, 43.5],
    ],
  },
  // Western avenues keep traffic away from the M2 beach run and M4 cross street.
  // These two ambient cars follow right-hand lane loops around city blocks.
  // A closed loop avoids the old end-of-route U-turn, which ran wide into the
  // kerb and then oscillated between forward and reverse.
  {
    id: 'car_suv',
    x: -33.5,
    z: 44.0,
    yaw: 0,
    kind: 'traffic',
    cruiseSpeed: 6.2,
    route: [
      [-33.5, 76.5],
      [-38.0, 76.5],
      [-54.5, 76.5],
      [-54.5, 43.5],
      [-38.0, 43.5],
      [-33.5, 43.5],
    ],
  },
  {
    id: 'car_sedan',
    x: -91.5,
    z: 44.0,
    yaw: 0,
    kind: 'traffic',
    cruiseSpeed: 5.4,
    route: [
      [-91.5, 76.5],
      [-96.0, 76.5],
      [-114.5, 76.5],
      [-114.5, 43.5],
      [-96.0, 43.5],
      [-91.5, 43.5],
    ],
  },
  // Police dispatch pool. Cruisers stay hidden on far Ocean Drive
  // intersections until Wanted stars are raised, then the two farthest
  // candidates respond. Southbound units sit in the west lane and northbound
  // units in the east lane so the reveal still reads as legal traffic.
  { id: 'car_police', x: 1.8, z: -80.0, yaw: 0, kind: 'police', candidate: true, flankOffset: -3 },
  { id: 'car_police', x: 8.2, z: 80.0, yaw: Math.PI, kind: 'police', candidate: true, flankOffset: 3 },
  { id: 'car_police', x: 1.8, z: -40.0, yaw: 0, kind: 'police', candidate: true, flankOffset: 2 },
  { id: 'car_police', x: 8.2, z: 40.0, yaw: Math.PI, kind: 'police', candidate: true, flankOffset: -2 },
];

interface VehicleRuntime {
  id: VehicleId;
  kind: VehicleKind;
  entity: VehicleEntity;
  dimensions: VehicleDimensions;
  handling: HandlingSpec;
  x: number;
  y: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  pitch: number;
  roll: number;
  steer: number;
  forwardSpeed: number;
  previousForwardSpeed: number;
  turnRate: number;
  driftActive: boolean;
  onSand: boolean;
  wheelContactError: number;
  headlightsOn: boolean;
  headlightsEnabled: boolean;
  brakeLightsOn: boolean;
  occupied: boolean;
  /** False only for police cruisers waiting in the dispatch pool. */
  active: boolean;
  cruiseSpeed: number;
  route: Array<[number, number]>;
  routeIndex: number;
  pursuit: boolean;
  candidate: boolean;
  flankOffset: number;
  stuckTimer: number;
  stuckCount: number;
  reverseTimer: number;
  crashCooldown: number;
  homeX: number;
  homeZ: number;
  homeYaw: number;
  revealDelay: number;
}

const WORLD_MIN_X = -130;
const WORLD_MAX_X = 100;
const WORLD_MIN_Z = -130;
const WORLD_MAX_Z = 130;
const ROUNDABOUT_X = -56;
const ROUNDABOUT_Z = 0;
const ROUNDABOUT_ISLAND_RADIUS = 9.0;
const FOOT_CLEARANCE = 0.05;
const DISPATCH_DELAY = 1.2;
const ACTIVE_POLICE = 2;

const isPropHitTag = (tag: string | undefined): boolean =>
  Boolean(tag && tag.startsWith('prop_'));

const isNonBlocking = (tag: string | undefined): boolean =>
  isPropHitTag(tag) || tag === 'umbrella';

/**
 * Sole writer of vehicle physics, occupancy, traffic and police pursuit.
 * Handling is integrated at the fixed simulation step; the visual entities
 * only receive poses, wheel state and lamp state.
 */
export class VehicleSystem implements VehicleAccess {
  readonly vehicles: VehicleEntity[] = [];
  private readonly runtimes: VehicleRuntime[] = [];
  private active: VehicleRuntime | null = null;
  private nearestRuntime: VehicleRuntime | null = null;
  private outOfWorldCount = 0;
  private dispatchTimer = 0;
  private elapsed = 0;
  private readonly pendingReveals: VehicleRuntime[] = [];
  private ejectedDrivers = 0;
  private pendingCarjack: VehicleEnterResult | null = null;
  private readonly pendingPropHits: PropHit[] = [];
  private readonly pendingCrashes: VehicleCrash[] = [];
  private readonly reportedProps = new Set<string>();
  private pendingLightToggle: boolean | null = null;
  private readonly threatCache: VehicleThreat[] = [];
  private readonly lightCache: VehicleLightInfo[] = [];
  private readonly blipCache: MinimapBlip[] = [];
  private readonly snapshotCache: VehicleSnapshot = {
    activeId: '',
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    speed: 0,
    pitch: 0,
    roll: 0,
    driftActive: false,
    skidMarkCount: 0,
    smokeCount: 0,
    sandSprayCount: 0,
    onSand: false,
    headlightsOn: false,
    brakeLightsOn: false,
    wheelContactError: 0,
  };

  constructor(
    scene: THREE.Scene,
    private readonly assets: AssetLibrary,
    private readonly world: WorldQuery,
  ) {
    for (const placement of PLACEMENTS) {
      const dimensions = VEHICLE_DIMENSIONS[placement.id];
      const entity = new VehicleEntity(
        scene,
        placement.id,
        this.assets.model(placement.id),
      );
      const ground = this.world.heightAt(placement.x, placement.z);
      entity.setPose({
        x: placement.x,
        y: ground,
        z: placement.z,
        yaw: placement.yaw,
        pitch: 0,
        roll: 0,
      });
      const runtime: VehicleRuntime = {
        id: placement.id,
        kind: placement.kind,
        entity,
        dimensions,
        handling: HANDLING[placement.id],
        x: placement.x,
        y: ground,
        z: placement.z,
        yaw: placement.yaw,
        vx: 0,
        vz: 0,
        pitch: 0,
        roll: 0,
        steer: 0,
        forwardSpeed: 0,
        previousForwardSpeed: 0,
        turnRate: 0,
        driftActive: false,
        onSand: this.world.isOnSand(placement.x, placement.z),
        wheelContactError: 0,
        headlightsOn: false,
        headlightsEnabled: placement.kind !== 'police',
        brakeLightsOn: false,
        occupied: false,
        active: !placement.candidate && !placement.revealDelay,
        cruiseSpeed: placement.cruiseSpeed ?? 0,
        route: placement.route ?? [],
        routeIndex: 0,
        pursuit: false,
        candidate: placement.candidate ?? false,
        flankOffset: placement.flankOffset ?? 0,
        stuckTimer: 0,
        stuckCount: 0,
        reverseTimer: 0,
        crashCooldown: 0,
        homeX: placement.x,
        homeZ: placement.z,
        homeYaw: placement.yaw,
        revealDelay: placement.revealDelay ?? 0,
      };
      if (!runtime.active) entity.setVisible(false);
      if (runtime.revealDelay > 0) this.pendingReveals.push(runtime);
      this.runtimes.push(runtime);
      this.vehicles.push(entity);
      if (runtime.kind === 'traffic' && runtime.cruiseSpeed > 0) {
        runtime.vx = Math.sin(runtime.yaw) * runtime.cruiseSpeed;
        runtime.vz = Math.cos(runtime.yaw) * runtime.cruiseSpeed;
        runtime.forwardSpeed = runtime.cruiseSpeed;
      }
    }
  }

  get outOfWorlds(): number {
    return this.outOfWorldCount;
  }

  get ejectedCount(): number {
    return this.ejectedDrivers;
  }

  update(dt: number, input: InputState, player: PlayerSnapshot, wantedStars: number): void {
    this.elapsed += dt;
    this.updateReveals();
    if (this.active && input.consumePressed('KeyL')) {
      this.active.headlightsEnabled = !this.active.headlightsEnabled;
      this.pendingLightToggle = this.active.headlightsEnabled;
    }
    this.updateDispatch(dt, wantedStars, player);
    for (const runtime of this.runtimes) {
      if (!runtime.active) continue;
      runtime.crashCooldown = Math.max(0, runtime.crashCooldown - dt);
      if (runtime === this.active) {
        this.drive(runtime, dt, this.inputThrottle(input), this.inputSteer(input), input.isDown('Space'));
        runtime.headlightsOn = runtime.headlightsEnabled;
        continue;
      }
      if (runtime.kind === 'traffic' && !runtime.occupied) {
        this.updateTraffic(dt, runtime, player);
        continue;
      }
      if (runtime.kind === 'police' && runtime.pursuit) {
        this.updatePursuit(dt, runtime, player);
        continue;
      }
      if (runtime.kind === 'police' && Math.hypot(runtime.vx, runtime.vz) > 0.15) {
        this.drive(runtime, dt, 0, 0, true);
        runtime.headlightsOn = false;
        continue;
      }
      runtime.headlightsOn = false;
      runtime.brakeLightsOn = false;
    }
    this.resolveVehicleCollisions();
  }

  nearestEnterable(x: number, z: number, maxDistance: number): VehicleId | null {
    const runtime = this.findNearest(x, z, maxDistance);
    this.nearestRuntime = runtime;
    return runtime?.id ?? null;
  }

  isMovingCivilian(vehicleId: VehicleId): boolean {
    const runtime = this.nearestRuntime;
    if (!runtime || runtime.id !== vehicleId) return false;
    return runtime.kind === 'traffic' && Math.hypot(runtime.vx, runtime.vz) > 0.35;
  }

  enterNearest(
    x: number,
    z: number,
    maxDistance: number,
  ): VehicleEnterResult | null {
    if (this.active) return null;
    const runtime = this.findNearest(x, z, maxDistance);
    if (!runtime) return null;
    const speed = Math.hypot(runtime.vx, runtime.vz);
    const moving = runtime.kind === 'traffic' && speed > 0.35;
    runtime.occupied = true;
    runtime.active = true;
    runtime.headlightsEnabled = true;
    runtime.headlightsOn = true;
    runtime.brakeLightsOn = false;
    runtime.steer = 0;
    runtime.pursuit = false;
    runtime.entity.setVisible(true);
    this.active = runtime;
    this.nearestRuntime = null;
    const result: VehicleEnterResult = {
      id: runtime.id,
      moving,
      x: runtime.x,
      z: runtime.z,
      yaw: runtime.yaw,
      speed,
    };
    if (moving) {
      this.ejectedDrivers += 1;
      this.pendingCarjack = result;
    }
    return result;
  }

  exit(): void {
    if (!this.active) return;
    const runtime = this.active;
    runtime.occupied = false;
    runtime.headlightsOn = false;
    runtime.headlightsEnabled = false;
    runtime.brakeLightsOn = false;
    runtime.driftActive = false;
    runtime.steer = 0;
    runtime.pursuit = false;
    if (runtime.kind === 'traffic') runtime.kind = 'parked';
    // A parked car relaxes onto its wheels: settle the brake-dive pitch and
    // keep the tyres planted so the exit view shows a grounded, straight car.
    const ground = this.measureGround(runtime);
    runtime.y = ground.y;
    runtime.pitch = ground.pitch;
    runtime.roll = ground.roll;
    runtime.wheelContactError = ground.error;
    runtime.entity.setPose({
      x: runtime.x,
      y: runtime.y,
      z: runtime.z,
      yaw: runtime.yaw,
      pitch: runtime.pitch,
      roll: runtime.roll,
    });
    runtime.entity.updateWheels(0, 0, 0);
    this.active = null;
  }

  consumeCarjack(): VehicleEnterResult | null {
    const pending = this.pendingCarjack;
    this.pendingCarjack = null;
    return pending;
  }

  consumePropHits(): PropHit[] {
    if (this.pendingPropHits.length === 0) return [];
    const hits = this.pendingPropHits.slice();
    this.pendingPropHits.length = 0;
    return hits;
  }

  consumeCrashes(): VehicleCrash[] {
    if (this.pendingCrashes.length === 0) return [];
    const crashes = this.pendingCrashes.slice();
    this.pendingCrashes.length = 0;
    return crashes;
  }

  consumeLightToggle(): boolean | null {
    const state = this.pendingLightToggle;
    this.pendingLightToggle = null;
    return state;
  }

  exitPoint(): { x: number; z: number; yaw: number } | null {
    const runtime = this.activeRuntime();
    if (!runtime) return null;
    const side = runtime.dimensions.width / 2 + 0.58;
    const rear = runtime.dimensions.length / 2 + 0.42;
    const cos = Math.cos(runtime.yaw);
    const sin = Math.sin(runtime.yaw);
    const candidates: Array<[number, number]> = [
      [runtime.x + cos * side, runtime.z - sin * side],
      [runtime.x - cos * side, runtime.z + sin * side],
      [runtime.x - sin * rear, runtime.z - cos * rear],
    ];
    for (const [x, z] of candidates) {
      if (this.isFreeSpot(x, z, runtime)) return { x, z, yaw: runtime.yaw };
    }
    const [x, z] = candidates[0]!;
    return { x, z, yaw: runtime.yaw };
  }

  snapshot(): VehicleSnapshot {
    const runtime = this.activeRuntime();
    const snapshot = this.snapshotCache;
    if (!runtime) {
      snapshot.activeId = '';
      snapshot.x = 0;
      snapshot.y = 0;
      snapshot.z = 0;
      snapshot.yaw = 0;
      snapshot.speed = 0;
      snapshot.pitch = 0;
      snapshot.roll = 0;
      snapshot.driftActive = false;
      snapshot.skidMarkCount = 0;
      snapshot.smokeCount = 0;
      snapshot.sandSprayCount = 0;
      snapshot.onSand = false;
      snapshot.headlightsOn = false;
      snapshot.brakeLightsOn = false;
      snapshot.wheelContactError = 0;
      return snapshot;
    }
    snapshot.activeId = runtime.id;
    snapshot.x = runtime.x;
    snapshot.y = runtime.y;
    snapshot.z = runtime.z;
    snapshot.yaw = runtime.yaw;
    snapshot.speed = Math.hypot(runtime.vx, runtime.vz);
    snapshot.pitch = runtime.pitch;
    snapshot.roll = runtime.roll;
    snapshot.driftActive = runtime.driftActive;
    snapshot.skidMarkCount = 0;
    snapshot.smokeCount = 0;
    snapshot.sandSprayCount = 0;
    snapshot.onSand = runtime.onSand;
    snapshot.headlightsOn = runtime.headlightsOn;
    snapshot.brakeLightsOn = runtime.brakeLightsOn;
    snapshot.wheelContactError = runtime.wheelContactError;
    return snapshot;
  }

  playerBlockers(): readonly VehicleBlockBox[] {
    return this.runtimes
      .filter((runtime) => runtime.active)
      .map((runtime) => ({
        x: runtime.x,
        z: runtime.z,
        yaw: runtime.yaw,
        width: runtime.dimensions.width,
        length: runtime.dimensions.length,
      }));
  }

  playerBlocked(x: number, z: number, radius: number): boolean {
    for (const runtime of this.runtimes) {
      if (!runtime.active) continue;
      if (this.pointInVehicle(runtime, x, z, radius)) return true;
    }
    return false;
  }

  threats(): readonly VehicleThreat[] {
    this.threatCache.length = 0;
    for (const runtime of this.runtimes) {
      if (!runtime.active) continue;
      const speed = Math.hypot(runtime.vx, runtime.vz);
      if (speed < 0.5) continue;
      this.threatCache.push({
        x: runtime.x,
        z: runtime.z,
        yaw: runtime.yaw,
        width: runtime.dimensions.width,
        length: runtime.dimensions.length,
        vx: runtime.vx,
        vz: runtime.vz,
        speed,
        police: runtime.kind === 'police',
      });
    }
    return this.threatCache;
  }

  lightInfo(): readonly VehicleLightInfo[] {
    this.lightCache.length = 0;
    for (const runtime of this.runtimes) {
      this.lightCache.push({
        id: runtime.id,
        headlights: runtime.headlightsOn,
        brake: runtime.brakeLightsOn,
        pursuing: runtime.kind === 'police' && runtime.pursuit,
      });
    }
    return this.lightCache;
  }

  /** Read-only top-down blips for the HUD minimap. */
  blips(): readonly MinimapBlip[] {
    this.blipCache.length = 0;
    for (const runtime of this.runtimes) {
      if (!runtime.active) continue;
      this.blipCache.push({
        x: runtime.x,
        z: runtime.z,
        police: runtime.kind === 'police',
        pursuing: runtime.kind === 'police' && runtime.pursuit,
        active: runtime === this.active,
      });
    }
    return this.blipCache;
  }

  nearestPoliceDistance(x: number, z: number): number {
    let best = Number.POSITIVE_INFINITY;
    let pursuingBest = Number.POSITIVE_INFINITY;
    for (const runtime of this.runtimes) {
      if (!runtime.active || runtime.kind !== 'police') continue;
      const distance = Math.hypot(runtime.x - x, runtime.z - z);
      best = Math.min(best, distance);
      if (runtime.pursuit) pursuingBest = Math.min(pursuingBest, distance);
    }
    if (Number.isFinite(pursuingBest)) return pursuingBest;
    return Number.isFinite(best) ? best : 9999;
  }

  activePursuers(): number {
    return this.runtimes.reduce(
      (count, runtime) =>
        count + (runtime.active && runtime.kind === 'police' && runtime.pursuit ? 1 : 0),
      0,
    );
  }

  dispose(): void {
    for (const runtime of this.runtimes) runtime.entity.dispose();
    this.runtimes.length = 0;
    this.vehicles.length = 0;
    this.pendingReveals.length = 0;
  }

  private activeRuntime(): VehicleRuntime | null {
    return this.active;
  }

  /**
   * Ambient cars near the spawn stream in on the first few simulation ticks,
   * while the loading card is still fading. Keeping them inactive until then
   * avoids an invisible collider and keeps the first rendered frame focused on
   * the mission sedan.
   */
  private updateReveals(): void {
    if (this.pendingReveals.length === 0) return;
    for (let index = this.pendingReveals.length - 1; index >= 0; index -= 1) {
      const runtime = this.pendingReveals[index]!;
      if (this.elapsed < runtime.revealDelay) continue;
      this.pendingReveals.splice(index, 1);
      runtime.active = true;
      runtime.entity.setVisible(true);
      const ground = this.measureGround(runtime);
      runtime.y = ground.y;
      runtime.pitch = ground.pitch;
      runtime.roll = ground.roll;
      runtime.wheelContactError = ground.error;
      runtime.entity.setPose({
        x: runtime.x,
        y: runtime.y,
        z: runtime.z,
        yaw: runtime.yaw,
        pitch: runtime.pitch,
        roll: runtime.roll,
      });
      runtime.entity.updateWheels(0, 0, 0);
    }
  }

  private findNearest(x: number, z: number, maxDistance: number): VehicleRuntime | null {
    let best: VehicleRuntime | null = null;
    let bestDistance = maxDistance;
    for (const runtime of this.runtimes) {
      if (!runtime.active || runtime.occupied) continue;
      const distance = Math.hypot(runtime.x - x, runtime.z - z);
      if (distance <= bestDistance) {
        best = runtime;
        bestDistance = distance;
      }
    }
    return best;
  }

  private updateDispatch(dt: number, wantedStars: number, player: PlayerSnapshot): void {
    if (wantedStars > 0) {
      this.dispatchTimer += dt;
      if (this.dispatchTimer >= DISPATCH_DELAY && this.activePursuers() === 0) {
        this.dispatchPolice(player);
      }
      return;
    }
    this.dispatchTimer = 0;
    for (const runtime of this.runtimes) {
      if (runtime.kind !== 'police') continue;
      runtime.pursuit = false;
      runtime.active = false;
      runtime.headlightsOn = false;
      runtime.brakeLightsOn = false;
      runtime.vx = 0;
      runtime.vz = 0;
      runtime.entity.setVisible(false);
    }
  }

  /**
   * Picks the two road intersections farthest from the player, places the
   * pre-created cruisers there while hidden, then reveals them. This avoids
   * the old pop-in next to the player and keeps Ocean Drive clear at 0 stars.
   */
  private dispatchPolice(player: PlayerSnapshot): void {
    const px = player.x;
    const pz = player.z;
    const candidates = this.runtimes
      .filter((runtime) => runtime.kind === 'police' && runtime.candidate)
      .map((runtime) => ({
        runtime,
        distance: Math.hypot(runtime.homeX - px, runtime.homeZ - pz),
      }))
      .sort((a, b) => b.distance - a.distance)
      .slice(0, ACTIVE_POLICE);
    for (const { runtime } of candidates) {
      runtime.active = true;
      runtime.pursuit = true;
      runtime.x = runtime.homeX;
      runtime.z = runtime.homeZ;
      runtime.yaw = runtime.homeYaw;
      runtime.vx = 0;
      runtime.vz = 0;
      runtime.forwardSpeed = 0;
      runtime.steer = 0;
      runtime.pitch = 0;
      runtime.roll = 0;
      runtime.headlightsEnabled = true;
      runtime.headlightsOn = true;
      runtime.brakeLightsOn = false;
      runtime.entity.setVisible(true);
      const ground = this.measureGround(runtime);
      runtime.y = ground.y;
      runtime.entity.setPose({
        x: runtime.x,
        y: runtime.y,
        z: runtime.z,
        yaw: runtime.yaw,
        pitch: 0,
        roll: 0,
      });
    }
  }

  private inputThrottle(input: InputState): number {
    return (input.isDown('KeyW') ? 1 : 0) - (input.isDown('KeyS') ? 1 : 0);
  }

  private inputSteer(input: InputState): number {
    return (input.isDown('KeyA') ? 1 : 0) - (input.isDown('KeyD') ? 1 : 0);
  }

  private updateTraffic(dt: number, runtime: VehicleRuntime, player: PlayerSnapshot): void {
    if (runtime.route.length === 0) return;
    let [targetX, targetZ] = runtime.route[runtime.routeIndex]!;
    let distance = Math.hypot(targetX - runtime.x, targetZ - runtime.z);
    if (distance < 6) {
      runtime.routeIndex = (runtime.routeIndex + 1) % runtime.route.length;
      [targetX, targetZ] = runtime.route[runtime.routeIndex]!;
      distance = Math.hypot(targetX - runtime.x, targetZ - runtime.z);
    }
    const desiredYaw = Math.atan2(targetX - runtime.x, targetZ - runtime.z);
    const headingError = Math.abs(angleDelta(runtime.yaw, desiredYaw));
    let steer = clamp(angleDelta(runtime.yaw, desiredYaw) * 1.9, -1, 1);
    const forward =
      runtime.vx * Math.sin(runtime.yaw) + runtime.vz * Math.cos(runtime.yaw);
    let throttle = forward < runtime.cruiseSpeed - 0.15 ? 0.7 : 0;
    let cornerSpeed = runtime.cruiseSpeed;
    if (headingError > 0.4) {
      // A car that carries cruise speed into a 90-degree lane change or a
      // route-end turn runs wide into the kerb, then oscillates in reverse.
      // Shed speed first so the steering radius fits inside the 14m road.
      cornerSpeed = clamp(
        runtime.cruiseSpeed * (1 - (headingError / Math.PI) * 0.78),
        1.9,
        runtime.cruiseSpeed,
      );
      steer = clamp(angleDelta(runtime.yaw, desiredYaw) * 2.4, -1, 1);
      if (forward > cornerSpeed + 0.25) throttle = -0.8;
      else if (forward < cornerSpeed - 0.1) throttle = 0.5;
      else throttle = 0.2;
    }
    // Civilian drivers brake for the player on foot directly in their path.
    if (player.mode === 'foot') {
      const dx = player.x - runtime.x;
      const dz = player.z - runtime.z;
      const ahead = dx * Math.sin(runtime.yaw) + dz * Math.cos(runtime.yaw);
      const lateral = dx * -Math.cos(runtime.yaw) + dz * Math.sin(runtime.yaw);
      if (ahead > 0 && ahead < 3.2 && Math.abs(lateral) < 1.6) {
        throttle = -0.5;
        if (Math.abs(lateral) > 0.45) steer = lateral > 0 ? -0.55 : 0.55;
      }
    }
    // Keep a safe following distance behind the car ahead in the same lane.
    const aheadCar = this.nearestAhead(runtime);
    if (aheadCar !== null && aheadCar < 9) {
      throttle = aheadCar < 5.5 ? -0.65 : Math.min(throttle, 0);
    }
    this.handleStuck(runtime, dt, throttle > 0, steer);
    if (runtime.reverseTimer > 0) {
      throttle = -1;
      steer = -steer;
    }
    this.drive(
      runtime,
      dt,
      throttle,
      steer,
      false,
      Math.min(runtime.cruiseSpeed, cornerSpeed),
    );
    runtime.headlightsOn = true;
    runtime.brakeLightsOn = throttle < 0 || (throttle === 0 && forward > 0.5);
  }

  /** Distance to the closest solid car ahead inside a narrow lane corridor. */
  private nearestAhead(runtime: VehicleRuntime): number | null {
    const forwardX = Math.sin(runtime.yaw);
    const forwardZ = Math.cos(runtime.yaw);
    const rightX = -Math.cos(runtime.yaw);
    const rightZ = Math.sin(runtime.yaw);
    let best: number | null = null;
    for (const other of this.runtimes) {
      if (other === runtime || !other.active) continue;
      const dx = other.x - runtime.x;
      const dz = other.z - runtime.z;
      const ahead = dx * forwardX + dz * forwardZ;
      const lateral = dx * rightX + dz * rightZ;
      if (ahead <= 0.5 || ahead > 11 || Math.abs(lateral) > 1.9) continue;
      if (best === null || ahead < best) best = ahead;
    }
    return best;
  }

  private updatePursuit(dt: number, runtime: VehicleRuntime, player: PlayerSnapshot): void {
    // Ocean Drive is the pursuit spine; flanking offsets make the two cruisers
    // approach from opposite ends instead of stacking on the same point.
    const targetX = 1.5;
    const targetZ = player.z + runtime.flankOffset;
    const dx = targetX - runtime.x;
    const dz = targetZ - runtime.z;
    const distance = Math.hypot(dx, dz);
    const desiredYaw = Math.atan2(dx, dz);
    let steer = clamp(angleDelta(runtime.yaw, desiredYaw) * 2.0, -1, 1);
    const forward =
      runtime.vx * Math.sin(runtime.yaw) + runtime.vz * Math.cos(runtime.yaw);
    // Approach fast, then shed speed so the cruiser holds a blocking distance
    // instead of overshooting the stopped player.
    const desiredSpeed = clamp((distance - 5.5) * 2.1, 0, 30);
    let throttle = 0;
    if (forward > desiredSpeed + 1.2) throttle = -1;
    else if (forward < desiredSpeed - 1.2) throttle = 1;
    const aheadCar = this.nearestAhead(runtime);
    if (aheadCar !== null && aheadCar < 7) {
      throttle = aheadCar < 4.5 ? -0.7 : Math.min(throttle, 0);
    }
    this.handleStuck(runtime, dt, throttle > 0, steer);
    if (runtime.reverseTimer > 0) {
      throttle = -1;
      steer = -steer;
    }
    this.drive(runtime, dt, throttle, steer, false);
    runtime.headlightsOn = true;
    runtime.brakeLightsOn = throttle < 0 || (distance < 8 && forward > 1);
  }

  private handleStuck(
    runtime: VehicleRuntime,
    dt: number,
    driving: boolean,
    steer: number,
  ): void {
    runtime.reverseTimer = Math.max(0, runtime.reverseTimer - dt);
    if (runtime.reverseTimer > 0) return;
    const speed = Math.hypot(runtime.vx, runtime.vz);
    if (driving && speed < 0.65) {
      runtime.stuckTimer += dt;
      if (runtime.stuckTimer > 1.0) {
        runtime.stuckTimer = 0;
        runtime.stuckCount += 1;
        runtime.reverseTimer = runtime.stuckCount > 1 ? 1.8 : 1.1;
        runtime.steer = -steer;
        if (runtime.stuckCount > 1 && runtime.route.length > 1) {
          // Repeated kerb contact means the current waypoint is not reachable
          // from this pose. Keep the car visible (no teleport or yaw snap) but
          // reverse toward the next waypoint instead of grinding the same
          // corner forever.
          runtime.stuckCount = 0;
          runtime.reverseTimer = 1.8;
          runtime.routeIndex = (runtime.routeIndex + 1) % runtime.route.length;
        }
      }
    } else {
      runtime.stuckTimer = 0;
      if (speed > 1.5) runtime.stuckCount = 0;
    }
  }

  private drive(
    runtime: VehicleRuntime,
    dt: number,
    throttle: number,
    steerTarget: number,
    handbrake: boolean,
    speedLimit = Number.POSITIVE_INFINITY,
  ): void {
    const handling = runtime.handling;
    const forwardX = Math.sin(runtime.yaw);
    const forwardZ = Math.cos(runtime.yaw);
    const forward0 = runtime.vx * forwardX + runtime.vz * forwardZ;
    const speed0 = Math.abs(forward0);
    runtime.steer += (steerTarget - runtime.steer) * dampFactor(handling.steerSmoothing, dt);
    const drifting =
      handbrake && Math.abs(steerTarget) > 0.1 && speed0 > 5;
    const speedFactor = clamp(speed0 / 14, 0, 1);
    const highSpeed = clamp((speed0 - 8) / 15, 0, 1);
    const steeringAuthority = 1 - handling.steeringFalloff * highSpeed * highSpeed;
    const direction = forward0 >= 0 ? 1 : -1;
    const turnRate =
      runtime.steer *
      handling.steerRate *
      (0.55 + 0.45 * speedFactor) *
      steeringAuthority *
      (drifting ? handling.driftSteer : 1) *
      clamp(speed0 / 3.5, 0, 1) *
      direction;
    runtime.turnRate = turnRate;
    runtime.yaw += turnRate * dt;

    const newForwardX = Math.sin(runtime.yaw);
    const newForwardZ = Math.cos(runtime.yaw);
    const newRightX = -Math.cos(runtime.yaw);
    const newRightZ = Math.sin(runtime.yaw);
    let forward = runtime.vx * newForwardX + runtime.vz * newForwardZ;
    let lateral = runtime.vx * newRightX + runtime.vz * newRightZ;

    if (throttle > 0) {
      const speedRatio = clamp(Math.abs(forward) / handling.maxSpeed, 0, 1);
      const pull = handling.acceleration * (1 - handling.accelerationFalloff * speedRatio * speedRatio);
      forward += pull * throttle * dt;
    } else if (throttle < 0) {
      if (forward > 0.4) forward -= handling.braking * -throttle * dt;
      else forward -= handling.reverseAcceleration * -throttle * dt;
    } else {
      forward -= Math.sign(forward) * Math.min(Math.abs(forward), handling.rollingResistance * dt);
    }
    if (handbrake) {
      forward -= Math.sign(forward) * Math.min(Math.abs(forward), handling.handbrake * dt);
    }
    // Stability assist: hard steering at speed sheds a little longitudinal
    // speed, so the roundabout and beach don't demand perfect precision.
    // Handbrake drifts keep their authored momentum, so the smoke/skid feel is
    // not cut short.
    const steerLoad = Math.abs(steerTarget);
    if (!handbrake && steerLoad > 0.15 && speed0 > 8) {
      const cornerDrag = 5.5 * steerLoad * clamp((speed0 - 8) / 14, 0, 1);
      forward -= Math.sign(forward) * Math.min(Math.abs(forward), cornerDrag * dt);
    }
    forward = clamp(forward, -handling.reverseSpeed, Math.min(handling.maxSpeed, speedLimit));
    lateral *= Math.exp(-(drifting ? handling.driftGrip : handling.grip) * dt);

    runtime.vx = newForwardX * forward + newRightX * lateral;
    runtime.vz = newForwardZ * forward + newRightZ * lateral;
    runtime.previousForwardSpeed = runtime.forwardSpeed;
    runtime.forwardSpeed = forward;

    const nextX = runtime.x + runtime.vx * dt;
    const nextZ = runtime.z + runtime.vz * dt;
    this.integrate(runtime, nextX, nextZ);

    const ground = this.measureGround(runtime);
    runtime.y = ground.y;
    runtime.wheelContactError = ground.error;
    runtime.onSand = this.world.isOnSand(runtime.x, runtime.z);
    runtime.driftActive = drifting || Math.abs(lateral) > 4.2;
    if (runtime === this.active) this.detectPropHits(runtime);

    const longitudinalAcceleration =
      (runtime.forwardSpeed - runtime.previousForwardSpeed) / Math.max(dt, 0.0001);
    const lateralAcceleration = runtime.turnRate * runtime.forwardSpeed;
    const pitchTarget =
      ground.pitch -
      clamp(longitudinalAcceleration, -32, 32) * 0.0032 -
      Math.max(0, runtime.forwardSpeed) * 0.0008;
    const rollTarget = ground.roll + clamp(lateralAcceleration, -26, 26) * 0.0035;
    runtime.pitch += (pitchTarget - runtime.pitch) * dampFactor(7.5, dt);
    runtime.roll += (rollTarget - runtime.roll) * dampFactor(7.5, dt);

    runtime.headlightsOn = runtime.kind === 'parked' ? runtime.headlightsOn : runtime.headlightsEnabled;
    runtime.brakeLightsOn = throttle < 0 || handbrake;
    runtime.entity.setPose({
      x: runtime.x,
      y: runtime.y,
      z: runtime.z,
      yaw: runtime.yaw,
      pitch: runtime.pitch,
      roll: runtime.roll,
    });
    runtime.entity.updateWheels(dt, runtime.forwardSpeed, runtime.steer * 0.46);
  }

  /**
   * Pairwise OBB separation. Vehicles are solid to each other, so impacts
   * visibly slow the player, shove traffic and prevent pass-through.
   */
  private resolveVehicleCollisions(): void {
    for (let aIndex = 0; aIndex < this.runtimes.length; aIndex += 1) {
      const a = this.runtimes[aIndex]!;
      if (!a.active) continue;
      for (let bIndex = aIndex + 1; bIndex < this.runtimes.length; bIndex += 1) {
        const b = this.runtimes[bIndex]!;
        if (!b.active) continue;
        const contact = this.vehicleContact(a, b);
        if (!contact) continue;
        const { normalX, normalZ, depth } = contact;
        const push = depth * 0.5 + 0.01;
        a.x -= normalX * push;
        a.z -= normalZ * push;
        b.x += normalX * push;
        b.z += normalZ * push;
        const closing = (b.vx - a.vx) * normalX + (b.vz - a.vz) * normalZ;
        if (closing < 0) {
          const impulse = Math.min(8, -closing) * 0.45;
          a.vx -= normalX * impulse;
          a.vz -= normalZ * impulse;
          b.vx += normalX * impulse;
          b.vz += normalZ * impulse;
          if (
            (a === this.active || b === this.active) &&
            -closing > 2.4 &&
            a.crashCooldown <= 0 &&
            b.crashCooldown <= 0
          ) {
            const impactSpeed = -closing;
            a.crashCooldown = 0.45;
            b.crashCooldown = 0.45;
            this.pendingCrashes.push({
              x: (a.x + b.x) / 2,
              z: (a.z + b.z) / 2,
              impactSpeed,
            });
          }
        }
        a.entity.setPose({
          x: a.x,
          y: a.y,
          z: a.z,
          yaw: a.yaw,
          pitch: a.pitch,
          roll: a.roll,
        });
        b.entity.setPose({
          x: b.x,
          y: b.y,
          z: b.z,
          yaw: b.yaw,
          pitch: b.pitch,
          roll: b.roll,
        });
      }
    }
  }

  /** Separating-axis test for two ground vehicle rectangles. */
  private vehicleContact(
    a: VehicleRuntime,
    b: VehicleRuntime,
  ): { normalX: number; normalZ: number; depth: number } | null {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const aForwardX = Math.sin(a.yaw);
    const aForwardZ = Math.cos(a.yaw);
    const aRightX = -Math.cos(a.yaw);
    const aRightZ = Math.sin(a.yaw);
    const bForwardX = Math.sin(b.yaw);
    const bForwardZ = Math.cos(b.yaw);
    const bRightX = -Math.cos(b.yaw);
    const bRightZ = Math.sin(b.yaw);
    const axes: Array<[number, number]> = [
      [aForwardX, aForwardZ],
      [aRightX, aRightZ],
      [bForwardX, bForwardZ],
      [bRightX, bRightZ],
    ];
    let bestDepth = Number.POSITIVE_INFINITY;
    let bestX = 0;
    let bestZ = 0;
    for (const [axisX, axisZ] of axes) {
      const projectedA =
        a.dimensions.length / 2 * Math.abs(aForwardX * axisX + aForwardZ * axisZ) +
        a.dimensions.width / 2 * Math.abs(aRightX * axisX + aRightZ * axisZ);
      const projectedB =
        b.dimensions.length / 2 * Math.abs(bForwardX * axisX + bForwardZ * axisZ) +
        b.dimensions.width / 2 * Math.abs(bRightX * axisX + bRightZ * axisZ);
      const overlap = projectedA + projectedB - Math.abs(dx * axisX + dz * axisZ);
      if (overlap <= 0) return null;
      if (overlap < bestDepth) {
        bestDepth = overlap;
        const sign = dx * axisX + dz * axisZ >= 0 ? 1 : -1;
        bestX = axisX * sign;
        bestZ = axisZ * sign;
      }
    }
    return { normalX: bestX, normalZ: bestZ, depth: bestDepth };
  }

  private detectPropHits(runtime: VehicleRuntime): void {
    for (const collider of this.world.colliders) {
      if (!isPropHitTag(collider.tag)) continue;
      const tag = collider.tag!;
      if (this.reportedProps.has(tag)) continue;
      if (!this.overlapsBoxCollider(runtime, collider)) continue;
      this.reportedProps.add(tag);
      const id: PropId =
        collider.tag === 'prop_hydrant:0' ? 'prop_hydrant' : 'prop_crate';
      this.pendingPropHits.push({
        id,
        tag,
        x: (collider.minX + collider.maxX) / 2,
        z: (collider.minZ + collider.maxZ) / 2,
        impactSpeed: Math.abs(runtime.forwardSpeed),
        vx: runtime.vx,
        vz: runtime.vz,
      });
    }
  }

  private integrate(runtime: VehicleRuntime, nextX: number, nextZ: number): void {
    let x = clamp(nextX, WORLD_MIN_X, WORLD_MAX_X);
    let z = clamp(nextZ, WORLD_MIN_Z, WORLD_MAX_Z);
    if (x !== nextX || z !== nextZ) {
      this.outOfWorldCount += 1;
      runtime.vx = x === nextX ? runtime.vx : 0;
      runtime.vz = z === nextZ ? runtime.vz : 0;
    }
    // The roundabout planter is a raised island. Resolve against its kerb as a
    // circle so a car glances along the rim instead of cutting across the
    // palms; the fixed replay still slides into the south-east delivery lane.
    const islandRadius = ROUNDABOUT_ISLAND_RADIUS + runtime.dimensions.width * 0.5;
    const dx = x - ROUNDABOUT_X;
    const dz = z - ROUNDABOUT_Z;
    const islandDistance = Math.hypot(dx, dz);
    if (islandDistance < islandRadius) {
      if (islandDistance > 0.0001) {
        const scale = islandRadius / islandDistance;
        x = ROUNDABOUT_X + dx * scale;
        z = ROUNDABOUT_Z + dz * scale;
      } else {
        x = ROUNDABOUT_X + islandRadius;
        z = ROUNDABOUT_Z;
      }
    }
    if (!this.blocked(runtime, x, z)) {
      runtime.x = x;
      runtime.z = z;
      return;
    }
    if (!this.blocked(runtime, x, runtime.z)) {
      runtime.x = x;
      runtime.vz = 0;
      return;
    }
    if (!this.blocked(runtime, runtime.x, z)) {
      runtime.z = z;
      runtime.vx = 0;
      return;
    }
    runtime.vx = 0;
    runtime.vz = 0;
  }

  private blocked(runtime: VehicleRuntime, x: number, z: number): boolean {
    const ground = this.world.heightAt(x, z);
    const halfWidth = runtime.dimensions.width / 2 + FOOT_CLEARANCE;
    const halfLength = runtime.dimensions.length / 2 + FOOT_CLEARANCE;
    const cos = Math.cos(runtime.yaw);
    const sin = Math.sin(runtime.yaw);
    const points: Array<[number, number]> = [
      [-halfWidth, -halfLength],
      [halfWidth, -halfLength],
      [-halfWidth, halfLength],
      [halfWidth, halfLength],
      [0, -halfLength],
      [0, halfLength],
      [-halfWidth, 0],
      [halfWidth, 0],
    ];
    const top = ground + runtime.dimensions.height;
    for (const collider of this.world.colliders) {
      if (isNonBlocking(collider.tag)) continue;
      if (top < collider.minY + 0.02 || ground > collider.maxY - 0.02) continue;
      if (!this.overlapsBox(x, z, cos, sin, points, collider)) continue;
      return true;
    }
    return false;
  }

  private pointInVehicle(
    runtime: VehicleRuntime,
    x: number,
    z: number,
    radius: number,
  ): boolean {
    const dx = x - runtime.x;
    const dz = z - runtime.z;
    const cos = Math.cos(runtime.yaw);
    const sin = Math.sin(runtime.yaw);
    const localX = dx * -cos + dz * sin;
    const localZ = dx * sin + dz * cos;
    return (
      Math.abs(localX) < runtime.dimensions.width / 2 + radius &&
      Math.abs(localZ) < runtime.dimensions.length / 2 + radius
    );
  }

  private overlapsBoxCollider(runtime: VehicleRuntime, collider: AabbCollider): boolean {
    const halfWidth = runtime.dimensions.width / 2 + FOOT_CLEARANCE;
    const halfLength = runtime.dimensions.length / 2 + FOOT_CLEARANCE;
    const cos = Math.cos(runtime.yaw);
    const sin = Math.sin(runtime.yaw);
    // A small prop can sit entirely under the chassis centre without any
    // footprint corner crossing its AABB; test the prop centre in the car's
    // local frame as well.
    const dx = (collider.minX + collider.maxX) / 2 - runtime.x;
    const dz = (collider.minZ + collider.maxZ) / 2 - runtime.z;
    const localX = dx * -cos + dz * sin;
    const localZ = dx * sin + dz * cos;
    if (Math.abs(localX) <= halfWidth && Math.abs(localZ) <= halfLength) {
      return true;
    }
    const points: Array<[number, number]> = [
      [-halfWidth, -halfLength],
      [halfWidth, -halfLength],
      [-halfWidth, halfLength],
      [halfWidth, halfLength],
    ];
    return this.overlapsBox(runtime.x, runtime.z, cos, sin, points, collider);
  }

  private overlapsBox(
    x: number,
    z: number,
    cos: number,
    sin: number,
    points: readonly [number, number][],
    collider: AabbCollider,
  ): boolean {
    for (const [localX, localZ] of points) {
      const worldX = x + localX * cos + localZ * sin;
      const worldZ = z - localX * sin + localZ * cos;
      if (
        worldX > collider.minX &&
        worldX < collider.maxX &&
        worldZ > collider.minZ &&
        worldZ < collider.maxZ
      ) {
        return true;
      }
    }
    return false;
  }

  private measureGround(runtime: VehicleRuntime): {
    y: number;
    pitch: number;
    roll: number;
    error: number;
  } {
    const { track, wheelbase } = runtime.dimensions;
    const halfTrack = track / 2;
    const halfBase = wheelbase / 2;
    const cos = Math.cos(runtime.yaw);
    const sin = Math.sin(runtime.yaw);
    const sample = (localX: number, localZ: number): number =>
      this.world.heightAt(
        runtime.x + localX * cos + localZ * sin,
        runtime.z - localX * sin + localZ * cos,
      );
    const frontLeft = sample(halfTrack, halfBase);
    const frontRight = sample(-halfTrack, halfBase);
    const rearLeft = sample(halfTrack, -halfBase);
    const rearRight = sample(-halfTrack, -halfBase);
    const y = (frontLeft + frontRight + rearLeft + rearRight) / 4;
    const slopeX = (frontLeft + rearLeft - frontRight - rearRight) / (2 * track);
    const slopeZ = (frontLeft + frontRight - rearLeft - rearRight) / (2 * wheelbase);
    const pitch = -Math.atan(slopeZ);
    const roll = Math.atan(slopeX);
    const errors = [
      Math.abs(y + slopeX * halfTrack + slopeZ * halfBase - frontLeft),
      Math.abs(y - slopeX * halfTrack + slopeZ * halfBase - frontRight),
      Math.abs(y + slopeX * halfTrack - slopeZ * halfBase - rearLeft),
      Math.abs(y - slopeX * halfTrack - slopeZ * halfBase - rearRight),
    ];
    return { y, pitch, roll, error: Math.max(...errors) };
  }

  private isFreeSpot(x: number, z: number, active: VehicleRuntime): boolean {
    if (x < WORLD_MIN_X + 0.6 || x > WORLD_MAX_X - 0.6) return false;
    if (z < WORLD_MIN_Z + 0.6 || z > WORLD_MAX_Z - 0.6) return false;
    const ground = this.world.heightAt(x, z);
    for (const collider of this.world.colliders) {
      if (isNonBlocking(collider.tag)) continue;
      if (ground + 1.75 < collider.minY || ground > collider.maxY) continue;
      if (
        x > collider.minX - 0.45 &&
        x < collider.maxX + 0.45 &&
        z > collider.minZ - 0.45 &&
        z < collider.maxZ + 0.45
      ) {
        return false;
      }
    }
    for (const other of this.runtimes) {
      if (other === active || !other.active) continue;
      const dx = x - other.x;
      const dz = z - other.z;
      const cos = Math.cos(other.yaw);
      const sin = Math.sin(other.yaw);
      const localX = dx * -cos + dz * sin;
      const localZ = dx * sin + dz * cos;
      if (
        Math.abs(localX) < other.dimensions.width / 2 + 0.42 &&
        Math.abs(localZ) < other.dimensions.length / 2 + 0.42
      ) {
        return false;
      }
    }
    return true;
  }
}
