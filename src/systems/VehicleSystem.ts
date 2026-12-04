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
}

/** Per-class feel: top speed, pull, grip and steering response in SI units. */
const HANDLING: Record<VehicleId, HandlingSpec> = {
  car_sport: {
    maxSpeed: 27,
    reverseSpeed: 8,
    acceleration: 14,
    braking: 28,
    reverseAcceleration: 8,
    rollingResistance: 3,
    handbrake: 4,
    grip: 8,
    driftGrip: 2.2,
    steerRate: 2.0,
    driftSteer: 1.5,
    steerSmoothing: 10,
  },
  car_sedan: {
    maxSpeed: 23,
    reverseSpeed: 7,
    acceleration: 10.5,
    braking: 26,
    reverseAcceleration: 7,
    rollingResistance: 3.2,
    handbrake: 4,
    grip: 9.5,
    driftGrip: 2.6,
    steerRate: 0.6,
    driftSteer: 1.2,
    steerSmoothing: 8.5,
  },
  car_suv: {
    maxSpeed: 20,
    reverseSpeed: 6.5,
    acceleration: 8.5,
    braking: 24,
    reverseAcceleration: 6.5,
    rollingResistance: 3.6,
    handbrake: 3.6,
    grip: 10,
    driftGrip: 3.2,
    steerRate: 1.6,
    driftSteer: 1.2,
    steerSmoothing: 8,
  },
  car_police: {
    maxSpeed: 32,
    reverseSpeed: 9,
    acceleration: 15,
    braking: 30,
    reverseAcceleration: 8,
    rollingResistance: 2.8,
    handbrake: 4,
    grip: 9.5,
    driftGrip: 2.8,
    steerRate: 2.1,
    driftSteer: 1.4,
    steerSmoothing: 10,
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
  responder?: boolean;
  flankOffset?: number;
}

const PLACEMENTS: VehiclePlacement[] = [
  { id: 'car_sport', x: -0.8, z: 4.0, yaw: 0, kind: 'parked' },
  // M4 delivery sedan: parked nose-west on Sunset Cross St beside the spawn,
  // clear of the crosswalk and the camera-relative walking lane.
  { id: 'car_sedan', x: -6.75, z: 0.75, yaw: -1.5708, kind: 'parked' },
  { id: 'car_suv', x: 45.0, z: 62.0, yaw: 0.35, kind: 'parked' },
  {
    id: 'car_sedan',
    x: 1.8,
    z: -6.5,
    yaw: 0,
    kind: 'traffic',
    cruiseSpeed: 3.8,
    route: [
      [1.8, 130],
      [1.8, -130],
    ],
  },
  {
    id: 'car_suv',
    x: 8.6,
    z: 70.0,
    yaw: Math.PI,
    kind: 'traffic',
    cruiseSpeed: 4.6,
    route: [
      [8.6, -130],
      [8.6, 130],
    ],
  },
  {
    id: 'car_sedan',
    x: -88.0,
    z: 100.0,
    yaw: Math.PI,
    kind: 'traffic',
    cruiseSpeed: 5.2,
    route: [
      [-88, -130],
      [-88, 130],
    ],
  },
  {
    id: 'car_police',
    x: 4.0,
    z: 75.0,
    yaw: Math.PI,
    kind: 'police',
    responder: true,
    flankOffset: -3,
  },
  {
    id: 'car_police',
    x: -56.0,
    z: 40.0,
    yaw: Math.PI,
    kind: 'police',
    responder: false,
    flankOffset: 0,
  },
  {
    id: 'car_police',
    x: 4.0,
    z: -45.0,
    yaw: 0,
    kind: 'police',
    responder: true,
    flankOffset: 3,
  },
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
  brakeLightsOn: boolean;
  occupied: boolean;
  cruiseSpeed: number;
  route: Array<[number, number]>;
  routeIndex: number;
  pursuit: boolean;
  responder: boolean;
  flankOffset: number;
  stuckTimer: number;
  reverseTimer: number;
}

const WORLD_MIN_X = -130;
const WORLD_MAX_X = 100;
const WORLD_MIN_Z = -130;
const WORLD_MAX_Z = 130;
const FOOT_CLEARANCE = 0.05;
const DISPATCH_DELAY = 1.2;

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
  private ejectedDrivers = 0;
  private pendingCarjack: VehicleEnterResult | null = null;
  private readonly pendingPropHits: PropHit[] = [];
  private readonly reportedProps = new Set<string>();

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
        brakeLightsOn: false,
        occupied: false,
        cruiseSpeed: placement.cruiseSpeed ?? 0,
        route: placement.route ?? [],
        routeIndex: 0,
        pursuit: false,
        responder: placement.responder ?? false,
        flankOffset: placement.flankOffset ?? 0,
        stuckTimer: 0,
        reverseTimer: 0,
      };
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
    this.updateDispatch(dt, wantedStars);
    for (const runtime of this.runtimes) {
      if (runtime === this.active) {
        this.drive(runtime, dt, this.inputThrottle(input), this.inputSteer(input), input.isDown('Space'));
        runtime.headlightsOn = true;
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
    runtime.headlightsOn = true;
    runtime.brakeLightsOn = false;
    runtime.steer = 0;
    runtime.pursuit = false;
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
    if (!runtime) {
      return {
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
    }
    return {
      activeId: runtime.id,
      x: runtime.x,
      y: runtime.y,
      z: runtime.z,
      yaw: runtime.yaw,
      speed: Math.hypot(runtime.vx, runtime.vz),
      pitch: runtime.pitch,
      roll: runtime.roll,
      driftActive: runtime.driftActive,
      skidMarkCount: 0,
      smokeCount: 0,
      sandSprayCount: 0,
      onSand: runtime.onSand,
      headlightsOn: runtime.headlightsOn,
      brakeLightsOn: runtime.brakeLightsOn,
      wheelContactError: runtime.wheelContactError,
    };
  }

  playerBlockers(): readonly VehicleBlockBox[] {
    return this.runtimes.map((runtime) => ({
      x: runtime.x,
      z: runtime.z,
      yaw: runtime.yaw,
      width: runtime.dimensions.width,
      length: runtime.dimensions.length,
    }));
  }

  playerBlocked(x: number, z: number, radius: number): boolean {
    for (const runtime of this.runtimes) {
      const dx = x - runtime.x;
      const dz = z - runtime.z;
      const cos = Math.cos(runtime.yaw);
      const sin = Math.sin(runtime.yaw);
      const localX = dx * -cos + dz * sin;
      const localZ = dx * sin + dz * cos;
      if (
        Math.abs(localX) < runtime.dimensions.width / 2 + radius &&
        Math.abs(localZ) < runtime.dimensions.length / 2 + radius
      ) {
        return true;
      }
    }
    return false;
  }

  threats(): readonly VehicleThreat[] {
    const threats: VehicleThreat[] = [];
    for (const runtime of this.runtimes) {
      const speed = Math.hypot(runtime.vx, runtime.vz);
      if (speed < 0.5) continue;
      threats.push({
        x: runtime.x,
        z: runtime.z,
        speed,
        police: runtime.kind === 'police',
      });
    }
    return threats;
  }

  lightInfo(): readonly VehicleLightInfo[] {
    return this.runtimes.map((runtime) => ({
      id: runtime.id,
      headlights: runtime.headlightsOn,
      brake: runtime.brakeLightsOn,
      pursuing: runtime.kind === 'police' && runtime.pursuit,
    }));
  }

  /** Read-only top-down blips for the HUD minimap. */
  blips(): readonly MinimapBlip[] {
    return this.runtimes.map((runtime) => ({
      x: runtime.x,
      z: runtime.z,
      police: runtime.kind === 'police',
      pursuing: runtime.kind === 'police' && runtime.pursuit,
      active: runtime === this.active,
    }));
  }

  nearestPoliceDistance(x: number, z: number): number {
    let best = Number.POSITIVE_INFINITY;
    let pursuingBest = Number.POSITIVE_INFINITY;
    for (const runtime of this.runtimes) {
      if (runtime.kind !== 'police') continue;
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
        count + (runtime.kind === 'police' && runtime.pursuit ? 1 : 0),
      0,
    );
  }

  dispose(): void {
    for (const runtime of this.runtimes) runtime.entity.dispose();
    this.runtimes.length = 0;
    this.vehicles.length = 0;
  }

  private activeRuntime(): VehicleRuntime | null {
    return this.active;
  }

  private findNearest(x: number, z: number, maxDistance: number): VehicleRuntime | null {
    let best: VehicleRuntime | null = null;
    let bestDistance = maxDistance;
    for (const runtime of this.runtimes) {
      if (runtime.occupied) continue;
      const distance = Math.hypot(runtime.x - x, runtime.z - z);
      if (distance <= bestDistance) {
        best = runtime;
        bestDistance = distance;
      }
    }
    return best;
  }

  private updateDispatch(dt: number, wantedStars: number): void {
    if (wantedStars > 0) {
      this.dispatchTimer += dt;
      if (this.dispatchTimer >= DISPATCH_DELAY) {
        for (const runtime of this.runtimes) {
          if (runtime.kind === 'police' && runtime.responder) runtime.pursuit = true;
        }
      }
      return;
    }
    this.dispatchTimer = 0;
    for (const runtime of this.runtimes) {
      if (runtime.kind === 'police') runtime.pursuit = false;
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
    if (distance < 5) {
      runtime.routeIndex = (runtime.routeIndex + 1) % runtime.route.length;
      [targetX, targetZ] = runtime.route[runtime.routeIndex]!;
      distance = Math.hypot(targetX - runtime.x, targetZ - runtime.z);
    }
    const desiredYaw = Math.atan2(targetX - runtime.x, targetZ - runtime.z);
    let steer = clamp(angleDelta(runtime.yaw, desiredYaw) * 1.9, -1, 1);
    const forward =
      runtime.vx * Math.sin(runtime.yaw) + runtime.vz * Math.cos(runtime.yaw);
    let throttle = forward < runtime.cruiseSpeed - 0.15 ? 0.7 : 0;
    // Civilian drivers brake for the player on foot in their path.
    if (player.mode === 'foot') {
      const dx = player.x - runtime.x;
      const dz = player.z - runtime.z;
      const ahead = dx * Math.sin(runtime.yaw) + dz * Math.cos(runtime.yaw);
      const lateral = dx * -Math.cos(runtime.yaw) + dz * Math.sin(runtime.yaw);
      if (ahead > 0 && ahead < 3.6 && Math.abs(lateral) < 1.9) {
        throttle = -0.5;
        if (Math.abs(lateral) > 0.5) steer = lateral > 0 ? -0.55 : 0.55;
      }
    }
    this.handleStuck(runtime, dt, throttle > 0, steer);
    if (runtime.reverseTimer > 0) {
      throttle = -1;
      steer = -steer;
    }
    this.drive(runtime, dt, throttle, steer, false, runtime.cruiseSpeed);
    runtime.headlightsOn = true;
    runtime.brakeLightsOn = throttle < 0 || (throttle === 0 && forward > 0.5);
  }

  private updatePursuit(dt: number, runtime: VehicleRuntime, player: PlayerSnapshot): void {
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
        runtime.reverseTimer = 0.85;
        runtime.steer = -steer;
      }
    } else {
      runtime.stuckTimer = 0;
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
    const direction = forward0 >= 0 ? 1 : -1;
    const turnRate =
      runtime.steer *
      handling.steerRate *
      (0.55 + 0.45 * speedFactor) *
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
      forward += handling.acceleration * throttle * dt;
    } else if (throttle < 0) {
      if (forward > 0.4) forward -= handling.braking * -throttle * dt;
      else forward -= handling.reverseAcceleration * -throttle * dt;
    } else {
      forward -= Math.sign(forward) * Math.min(Math.abs(forward), handling.rollingResistance * dt);
    }
    if (handbrake) {
      forward -= Math.sign(forward) * Math.min(Math.abs(forward), handling.handbrake * dt);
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

    runtime.headlightsOn = true;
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
    const localX = dx * cos - dz * sin;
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
      if (other === active) continue;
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
