import * as THREE from 'three';
import type { VehicleEntity } from '../entities/vehicle';
import type { PoliceSnapshot } from '../types/game';
import type { World } from '../world/world';

interface PoliceUnit {
  vehicle: VehicleEntity;
  lane: number;
  lost: boolean;
}

interface DispatchSpec {
  x: number;
  z: number;
  lane: number;
  distance: number;
  outsideView: boolean;
}

const LANES = [-3.8, 3.8];
const MAX_CHASE_SPEED = 58;
const EVASIVE_BREAK_SPEED = 30;
const LOST_RETREAT_SPEED = 42;
const LOSE_TRAIL_DISTANCE_M = 55;
const LOST_RETREAT_DISTANCE_M = 180;
const REACQUIRE_DISTANCE_M = 40;
const CLEAR_ROUTE_WIDTH_M = 3.2;
const SPAWN_DISTANCE_M = 72;

export class PoliceAI {
  private readonly units: PoliceUnit[] = [];
  private queue: DispatchSpec[] = [];
  private activePursuit = false;
  private initialSeparation = 0;
  private maxSpawnsPerStep = 0;
  private dispatchStepCount = 0;
  private minSpawnDistanceM = Number.POSITIVE_INFINITY;
  private spawnedOutsideViewAll = true;
  private maxFrameTimeMsDuringDispatch = 0;

  constructor(private readonly world: World) {}

  step(dt: number, wantedLevel: number, playerEvasive = false): void {
    if (wantedLevel < 1) {
      this.clear();
      return;
    }
    if (!this.activePursuit) {
      this.activePursuit = true;
      this.queue = this.planDispatch();
    }
    this.world.setSirenActive(true);
    if (this.queue.length > 0) this.dispatchOne();
    if (this.units.length === 0) return;

    const target = this.world.getDrivingVehicle();
    const px = target ? target.position.x : this.world.player.position.x;
    const pz = target ? target.position.z : this.world.player.position.z;
    const fx = target ? target.forwardX : Math.sin(this.world.player.heading);
    const fz = target ? target.forwardZ : Math.cos(this.world.player.heading);
    const rx = target ? target.rightX : Math.cos(this.world.player.heading);
    const rz = target ? target.rightZ : -Math.sin(this.world.player.heading);
    const playerSpeed = Math.abs(target ? target.speed : 0);

    for (const unit of this.units) {
      const car = unit.vehicle;
      const tx = px + rx * unit.lane - fx * 1.2;
      const tz = pz + rz * unit.lane - fz * 1.2;
      let dx = tx - car.position.x;
      let dz = tz - car.position.z;
      const distance = Math.hypot(dx, dz);

      if (unit.lost && distance < REACQUIRE_DISTANCE_M) unit.lost = false;
      if (playerEvasive && distance > LOSE_TRAIL_DISTANCE_M) unit.lost = true;

      if (unit.lost) {
        // A cruiser that has fallen this far behind loses the player. It peels
        // away from the last seen position instead of teleport-chasing the car,
        // which lets a real break-away hold its lead long enough to settle.
        if (distance < LOST_RETREAT_DISTANCE_M && distance > 0.001) {
          const retreatDx = car.position.x - px;
          const retreatDz = car.position.z - pz;
          const travel = LOST_RETREAT_SPEED * dt;
          car.position.x += (retreatDx / distance) * travel;
          car.position.z += (retreatDz / distance) * travel;
          car.heading = Math.atan2(retreatDx / distance, retreatDz / distance);
          car.root.rotation.y = car.heading;
          car.root.position.y = 0;
          car.speed = LOST_RETREAT_SPEED;
          car.vx = (retreatDx / distance) * LOST_RETREAT_SPEED;
          car.vz = (retreatDz / distance) * LOST_RETREAT_SPEED;
        } else {
          car.speed = 0;
          car.vx = 0;
          car.vz = 0;
        }
        continue;
      }

      const speed = playerEvasive
        ? EVASIVE_BREAK_SPEED
        : Math.min(MAX_CHASE_SPEED, Math.max(18, distance * 3.2, playerSpeed + 8));
      if (distance > 0.001) {
        dx /= distance;
        dz /= distance;
        if (playerEvasive) {
          dx = -dx;
          dz = -dz;
        }
        const travel = Math.min(distance, speed * dt);
        car.position.x += dx * travel;
        car.position.z += dz * travel;
        car.heading = Math.atan2(dx, dz);
        car.root.rotation.y = car.heading;
        car.root.position.y = 0;
        car.speed = speed;
        car.vx = dx * speed;
        car.vz = dz * speed;
      }
    }
  }

  private planDispatch(): DispatchSpec[] {
    const target = this.world.getDrivingVehicle();
    const px = target ? target.position.x : this.world.player.position.x;
    const pz = target ? target.position.z : this.world.player.position.z;
    const camera = this.world.getActiveCamera();
    const cameraPosition = new THREE.Vector3();
    camera.getWorldPosition(cameraPosition);

    let dirX = px - cameraPosition.x;
    let dirZ = pz - cameraPosition.z;
    const length = Math.hypot(dirX, dirZ) || 1;
    dirX /= length;
    dirZ /= length;
    const sideX = -dirZ;
    const sideZ = dirX;

    const candidates = [
      { x: px + sideX * SPAWN_DISTANCE_M, z: pz + sideZ * SPAWN_DISTANCE_M, lane: LANES[0]! },
      { x: px - sideX * (SPAWN_DISTANCE_M + 6), z: pz - sideZ * (SPAWN_DISTANCE_M + 6), lane: LANES[1]! },
      { x: cameraPosition.x - dirX * 88 + sideX * 24, z: cameraPosition.z - dirZ * 88 + sideZ * 24, lane: LANES[0]! },
      { x: cameraPosition.x - dirX * 88 - sideX * 24, z: cameraPosition.z - dirZ * 88 - sideZ * 24, lane: LANES[1]! },
    ];

    const specs: DispatchSpec[] = [];
    for (const candidate of candidates) {
      if (specs.length >= 2) break;
      const distance = Math.hypot(candidate.x - px, candidate.z - pz);
      if (distance <= 60) continue;
      const outsideView = !this.world.isPointVisible(candidate.x, 1, candidate.z);
      if (!outsideView) continue;
      if (specs.some(spec => Math.hypot(spec.x - candidate.x, spec.z - candidate.z) < 12)) continue;
      specs.push({ ...candidate, distance, outsideView });
    }

    if (specs.length < 2) {
      specs.length = 0;
      for (let index = 0; index < 2; index += 1) {
        const sign = index === 0 ? 1 : -1;
        const x = cameraPosition.x - dirX * 92 + sideX * 26 * sign;
        const z = cameraPosition.z - dirZ * 92 + sideZ * 26 * sign;
        specs.push({
          x,
          z,
          lane: LANES[index]!,
          distance: Math.hypot(x - px, z - pz),
          outsideView: !this.world.isPointVisible(x, 1, z),
        });
      }
    }
    return specs;
  }

  private dispatchOne(): void {
    const spec = this.queue.shift();
    if (!spec) return;
    const heading = Math.atan2(
      (this.world.getDrivingVehicle()?.position.x ?? this.world.player.position.x) - spec.x,
      (this.world.getDrivingVehicle()?.position.z ?? this.world.player.position.z) - spec.z,
    );
    const start = performance.now();
    const vehicle = this.world.spawnPoliceCar(spec.x, spec.z, heading);
    const elapsed = performance.now() - start;
    this.maxFrameTimeMsDuringDispatch = Math.max(this.maxFrameTimeMsDuringDispatch, elapsed);
    this.dispatchStepCount += 1;
    this.maxSpawnsPerStep = Math.max(this.maxSpawnsPerStep, 1);
    this.minSpawnDistanceM = Math.min(this.minSpawnDistanceM, spec.distance);
    this.spawnedOutsideViewAll = this.spawnedOutsideViewAll && spec.outsideView;
    if (!vehicle) return;
    this.units.push({ vehicle, lane: spec.lane, lost: false });
    this.initialSeparation = this.initialSeparation === 0
      ? spec.distance
      : Math.min(this.initialSeparation, spec.distance);
  }

  private clear(): void {
    if (this.units.length > 0) this.world.clearPoliceCars();
    this.world.setSirenActive(false);
    this.units.length = 0;
    this.queue = [];
    this.activePursuit = false;
    this.initialSeparation = 0;
    this.maxSpawnsPerStep = 0;
    this.dispatchStepCount = 0;
    this.minSpawnDistanceM = Number.POSITIVE_INFINITY;
    this.spawnedOutsideViewAll = true;
    this.maxFrameTimeMsDuringDispatch = 0;
  }

  snapshot(): PoliceSnapshot {
    const target = this.world.getDrivingVehicle();
    const px = target ? target.position.x : this.world.player.position.x;
    const pz = target ? target.position.z : this.world.player.position.z;
    let currentSeparation = Number.POSITIVE_INFINITY;
    const lanes = new Set<number>();
    for (const unit of this.units) {
      currentSeparation = Math.min(
        currentSeparation,
        Math.hypot(unit.vehicle.position.x - px, unit.vehicle.position.z - pz),
      );
      lanes.add(unit.lane);
    }
    return {
      activeCount: this.units.length,
      initialSeparation: this.initialSeparation,
      currentSeparation: Number.isFinite(currentSeparation) ? currentSeparation : 0,
      approachLaneCount: lanes.size,
      clearRouteWidthM: CLEAR_ROUTE_WIDTH_M,
      maxSpawnsPerStep: this.maxSpawnsPerStep,
      dispatchStepCount: this.dispatchStepCount,
      minSpawnDistanceM: Number.isFinite(this.minSpawnDistanceM) ? this.minSpawnDistanceM : 0,
      spawnedOutsideViewAll: this.spawnedOutsideViewAll,
      maxFrameTimeMsDuringDispatch: this.maxFrameTimeMsDuringDispatch,
    };
  }
}
