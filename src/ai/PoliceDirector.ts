import * as THREE from 'three';
import { type CollisionWorld } from '../world/CollisionWorld';
import { type WantedSystem } from '../gameplay/WantedSystem';
import { type VehicleEntity } from '../vehicles/InteractionController';
import { type VehicleControlInput } from '../vehicles/VehiclePhysics';
import { type PoliceSpawnView, type RoadGraph } from './RoadGraph';
import {
  PLAY_MAX_X,
  RAMP_HALF_WIDTH,
  RAMP_START_X,
  RAMP_ZS,
  SEAWALL_X,
  getOceanDriveCenterX,
} from '../world/WorldLayout';

interface PoliceUnit {
  entity: VehicleEntity;
  role: number;
  stuckTimer: number;
  reverseTimer: number;
  reverseSteer: number;
  impactRecovery: number;
  idleTimer: number;
}

export interface PoliceHost {
  acquirePoliceUnit: (
    x: number,
    z: number,
    yaw: number,
    collision: CollisionWorld,
  ) => VehicleEntity | null;
  releasePoliceUnit: (entity: VehicleEntity) => void;
  getAllVehicles: () => readonly VehicleEntity[];
}

const SIGHT_RADIUS = 110;
const CLOSE_SIGHT = 28;
const RECYCLE_DISTANCE = 165;
const POST_IMPACT_RECOVERY = 0.75;
const SPAWN_MIN_DISTANCE = 92;
const SPAWN_MAX_DISTANCE = 138;
const FIRST_SPAWN_DELAY = 1.6;

function shortestAngleDifference(from: number, to: number): number {
  let difference = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (difference < -Math.PI) difference += Math.PI * 2;
  return difference;
}

export class PoliceDirector {
  private readonly graph: RoadGraph;
  private readonly host: PoliceHost;
  private readonly units: PoliceUnit[] = [];
  private spawnCooldown = 0;
  private roleCounter = 0;
  private wasWanted = false;
  private firstSpawnDelay = 0;
  private approachingCallback: (() => void) | null = null;
  private readonly origin = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();
  private readonly viewDirection = new THREE.Vector3();

  constructor(graph: RoadGraph, host: PoliceHost) {
    this.graph = graph;
    this.host = host;
  }

  public setApproachingCallback(callback: () => void): void {
    this.approachingCallback = callback;
  }

  public removeUnit(entity: VehicleEntity) {
    const index = this.units.findIndex(unit => unit.entity === entity);
    if (index >= 0) this.units.splice(index, 1);
  }

  public getUnits(): readonly VehicleEntity[] {
    return this.units.map((unit) => unit.entity);
  }

  public getActiveCount(): number {
    return this.units.length;
  }

  public notifyPlayerImpact(entity: VehicleEntity, impactSpeed: number): void {
    const unit = this.units.find((candidate) => candidate.entity === entity);
    if (!unit) return;
    unit.impactRecovery = Math.max(
      unit.impactRecovery,
      impactSpeed > 1.8 ? POST_IMPACT_RECOVERY : 0.5,
    );
  }

  public update(
    dt: number,
    wanted: WantedSystem,
    playerPosition: { x: number; z: number },
    playerVelocity: { vx: number; vz: number },
    collision: CollisionWorld,
    playerOnFoot: boolean,
    camera?: THREE.PerspectiveCamera,
    twilightFactor = 0,
  ): void {
    const step = Math.min(dt, 0.05);
    for (let i = this.units.length - 1; i >= 0; i--) {
      if (!this.units[i]!.entity.durability.points || this.units[i]!.entity.driverMode !== 'police') this.units.splice(i, 1);
    }
    const desiredCount = wanted.stars === 0 ? 0 : wanted.stars === 1 ? 2 : wanted.stars === 2 ? 3 : 4;
    this.spawnCooldown = Math.max(0, this.spawnCooldown - step);

    if (wanted.stars > 0 && !this.wasWanted) {
      this.wasWanted = true;
      this.firstSpawnDelay = FIRST_SPAWN_DELAY;
      this.spawnCooldown = 0;
      this.approachingCallback?.();
    } else if (wanted.stars === 0) {
      this.wasWanted = false;
      this.firstSpawnDelay = 0;
    }
    this.firstSpawnDelay = Math.max(0, this.firstSpawnDelay - step);

    if (
      wanted.stars > 0 &&
      this.units.length < desiredCount &&
      this.spawnCooldown <= 0 &&
      this.firstSpawnDelay <= 0
    ) {
      let spawnView: PoliceSpawnView | undefined;
      if (camera) {
        camera.getWorldDirection(this.viewDirection);
        spawnView = {
          x: camera.position.x,
          z: camera.position.z,
          dirX: this.viewDirection.x,
          dirZ: this.viewDirection.z,
        };
      }
      this.spawnUnit(playerPosition, playerVelocity, collision, spawnView);
      this.spawnCooldown = this.units.length < 2 ? 0.5 : 1.6;
    }

    if (wanted.stars === 0) {
      for (const unit of this.units) {
        unit.entity.visuals.lightbarActive = false;
        unit.entity.physics.step(step, { throttle: 0, steer: 0, handbrake: true }, collision);
        unit.entity.visuals.sync(unit.entity.physics, step, 0);
        this.host.releasePoliceUnit(unit.entity);
      }
      this.units.length = 0;
      return;
    }

    const allVehicles = this.host.getAllVehicles();
    const playerSpeed = Math.hypot(playerVelocity.vx, playerVelocity.vz);
    const playerForwardX = playerSpeed > 1.2 ? playerVelocity.vx / playerSpeed : 0;
    const playerForwardZ = playerSpeed > 1.2 ? playerVelocity.vz / playerSpeed : 1;
    const playerRightX = -playerForwardZ;
    const playerRightZ = playerForwardX;

    for (let i = this.units.length - 1; i >= 0; i--) {
      const unit = this.units[i]!;
      if (!unit.entity.durability.points) continue;
      const physics = unit.entity.physics;
      unit.entity.visuals.lightsOn = true;
      unit.entity.visuals.lightbarActive = true;

      const dx = playerPosition.x - physics.position.x;
      const dz = playerPosition.z - physics.position.z;
      const distance = Math.hypot(dx, dz);

      if (wanted.state === 'chased' && distance > RECYCLE_DISTANCE) {
        this.host.releasePoliceUnit(unit.entity);
        this.units.splice(i, 1);
        continue;
      }
      const control = this.computeControl(
        unit,
        step,
        allVehicles,
        playerPosition,
        playerVelocity,
        playerSpeed,
        playerForwardX,
        playerForwardZ,
        playerRightX,
        playerRightZ,
        distance,
        playerOnFoot,
        collision,
      );
      physics.step(step, control, collision, unit.entity.id);
      if (unit.entity.durability.points) unit.entity.visuals.sync(physics, step, twilightFactor);
    }
  }

  // Sample after impact resolution so destroyed units cannot finish an arrest.
  public contact(position: THREE.Vector3, collision: CollisionWorld) {
    let minPoliceDistance = Infinity;
    let hasVisualContact = false;
    for (const { entity } of this.units) {
      const { x, z } = entity.physics.position;
      const distance = Math.hypot(position.x - x, position.z - z);
      minPoliceDistance = Math.min(minPoliceDistance, distance);
      if (distance <= SIGHT_RADIUS && (distance <= CLOSE_SIGHT ||
          this.hasLineOfSight(x, z, position.x, position.z, collision, entity.id))) {
        hasVisualContact = true;
      }
    }
    return { minPoliceDistance, hasVisualContact };
  }

  private spawnUnit(
    playerPosition: { x: number; z: number },
    playerVelocity: { vx: number; vz: number },
    collision: CollisionWorld,
    view?: PoliceSpawnView,
  ): void {
    const role = this.roleCounter++;
    let candidate = this.graph.findPoliceSpawnCandidate(
      playerPosition.x,
      playerPosition.z,
      playerVelocity.vx,
      playerVelocity.vz,
      SPAWN_MIN_DISTANCE,
      SPAWN_MAX_DISTANCE,
      role % 2 === 0,
      view,
    );
    const allVehicles = this.host.getAllVehicles();
    for (let retry = 0; retry < 5; retry++) {
      const overlaps = allVehicles.some(
        (vehicle) =>
          Math.hypot(
            vehicle.physics.position.x - candidate.x,
            vehicle.physics.position.z - candidate.z,
          ) < 9.5,
      );
      const dangerouslyClose = Math.hypot(
        candidate.x - playerPosition.x,
        candidate.z - playerPosition.z,
      ) < SPAWN_MIN_DISTANCE - 8;
      if (!overlaps && !dangerouslyClose) break;
      candidate = this.graph.findPoliceSpawnCandidate(
        playerPosition.x,
        playerPosition.z,
        playerVelocity.vx,
        playerVelocity.vz,
        SPAWN_MIN_DISTANCE + 6,
        SPAWN_MAX_DISTANCE + 18,
        role % 2 === 0,
        view,
      );
    }
    const yaw = Math.atan2(playerPosition.x - candidate.x, playerPosition.z - candidate.z);
    const entity = this.host.acquirePoliceUnit(candidate.x, candidate.z, yaw, collision);
    if (!entity) return;
    this.units.push({
      entity,
      role,
      stuckTimer: 0,
      reverseTimer: 0,
      reverseSteer: 1,
      impactRecovery: 0,
      idleTimer: 0,
    });
  }

  private hasLineOfSight(
    ax: number,
    az: number,
    bx: number,
    bz: number,
    collision: CollisionWorld,
    ownerId?: string,
  ): boolean {
    const dx = bx - ax;
    const dz = bz - az;
    const distance = Math.hypot(dx, dz);
    if (distance < 1) return true;
    this.origin.set(ax, 1.5, az);
    this.direction.set(dx / distance, 0, dz / distance);
    return collision.raycastCamera(this.origin, this.direction, distance - 1.2, ownerId) === null;
  }

  private castWhisker(
    x: number,
    z: number,
    yaw: number,
    distance: number,
    collision: CollisionWorld,
    ownerId: string,
  ): number {
    this.origin.set(x, 1.4, z);
    this.direction.set(Math.sin(yaw), 0, Math.cos(yaw));
    return collision.raycastCamera(this.origin, this.direction, distance, ownerId) ?? distance;
  }

  private computeControl(
    unit: PoliceUnit,
    dt: number,
    allVehicles: readonly VehicleEntity[],
    playerPosition: { x: number; z: number },
    playerVelocity: { vx: number; vz: number },
    playerSpeed: number,
    playerForwardX: number,
    playerForwardZ: number,
    playerRightX: number,
    playerRightZ: number,
    distance: number,
    playerOnFoot: boolean,
    collision: CollisionWorld,
  ): VehicleControlInput {
    const physics = unit.entity.physics;
    if (unit.impactRecovery > 0) {
      unit.impactRecovery = Math.max(0, unit.impactRecovery - dt);
      return {
        throttle: physics.forwardSpeed > 1.2 ? -0.7 : 0,
        steer: 0,
        handbrake: true,
      };
    }

    if (unit.reverseTimer > 0) {
      unit.reverseTimer -= dt;
      return { throttle: -0.9, steer: unit.reverseSteer, handbrake: false };
    }

    const closeBoxIn = distance < 8.5 && (playerSpeed < 3.5 || playerOnFoot);
    if (!closeBoxIn && distance > 5.5 && physics.totalSpeed < 1.15) {
      unit.stuckTimer += dt;
      if (unit.stuckTimer > 0.8) {
        unit.stuckTimer = 0;
        unit.reverseTimer = 0.85;
        const left = this.castWhisker(physics.position.x, physics.position.z, physics.yaw + 0.5, 8, collision, unit.entity.id);
        const right = this.castWhisker(physics.position.x, physics.position.z, physics.yaw - 0.5, 8, collision, unit.entity.id);
        unit.reverseSteer = left >= right ? -0.9 : 0.9;
        return { throttle: -0.9, steer: unit.reverseSteer, handbrake: false };
      }
    } else {
      unit.stuckTimer = Math.max(0, unit.stuckTimer - dt * 2.5);
    }

    const role = unit.role % 4;
    let targetX: number;
    let targetZ: number;
    if (closeBoxIn) {
      let refForwardX = playerForwardX;
      let refForwardZ = playerForwardZ;
      if (playerSpeed <= 1.2) {
        const length = Math.max(0.5, distance);
        refForwardX = (playerPosition.x - physics.position.x) / length;
        refForwardZ = (playerPosition.z - physics.position.z) / length;
      }
      const refRightX = -refForwardZ;
      const refRightZ = refForwardX;
      const offset = role === 0 ? -3.6 : role === 1 ? 3.6 : role === 2 ? 1.4 : -1.4;
      targetX = playerPosition.x + refRightX * offset + refForwardX * (role >= 2 ? 4.2 : 0.5);
      targetZ = playerPosition.z + refRightZ * offset + refForwardZ * (role >= 2 ? 4.2 : 0.5);
    } else {
      const lead = THREE.MathUtils.clamp(distance / 24, 0, 1.4);
      targetX = playerPosition.x + playerVelocity.vx * lead;
      targetZ = playerPosition.z + playerVelocity.vz * lead;
      if (role === 1) {
        targetX += playerRightX * -4.5;
        targetZ += playerRightZ * -4.5;
      } else if (role === 2) {
        targetX += playerRightX * 4.5;
        targetZ += playerRightZ * 4.5;
      } else if (role === 3 && distance > 16) {
        targetX += playerForwardX * 7.5;
        targetZ += playerForwardZ * 7.5;
      }
    }
    targetX = Math.min(targetX, PLAY_MAX_X - 3);

    // Route across the nearest seawall ramp if player and police are on opposite sides.
    const policeOnBeach = physics.position.x >= SEAWALL_X - 0.5;
    const playerOnBeach = playerPosition.x >= SEAWALL_X - 0.5;
    if (policeOnBeach !== playerOnBeach) {
      let nearestRampZ: number = RAMP_ZS[1];
      let bestScore = Infinity;
      for (const rz of RAMP_ZS) {
        const score = Math.abs(physics.position.z - rz) * 0.7 + Math.abs(playerPosition.z - rz) * 0.3;
        if (score < bestScore) {
          bestScore = score;
          nearestRampZ = rz;
        }
      }
      const alignedWithRamp = Math.abs(physics.position.z - nearestRampZ) <= RAMP_HALF_WIDTH - 2.0;
      if (!alignedWithRamp) {
        if (!policeOnBeach && physics.position.x < 24) {
          const wp = this.graph.findNextWaypointToward(
            physics.position.x,
            physics.position.z,
            getOceanDriveCenterX(nearestRampZ) + 2,
            nearestRampZ,
          );
          targetX = wp.x;
          targetZ = wp.z;
        } else if (!policeOnBeach) {
          targetX = getOceanDriveCenterX(nearestRampZ) + 2;
          targetZ = nearestRampZ;
        } else {
          targetX = SEAWALL_X + 6.0;
          targetZ = nearestRampZ;
        }
      } else {
        targetX = playerOnBeach ? SEAWALL_X + 4 : RAMP_START_X - 5;
        targetZ = nearestRampZ;
      }
    } else if (
      !this.hasLineOfSight(physics.position.x, physics.position.z, targetX, targetZ, collision, unit.entity.id) &&
      distance > 16
    ) {
      const waypoint = this.graph.findNextWaypointToward(
        physics.position.x,
        physics.position.z,
        playerPosition.x,
        playerPosition.z,
      );
      targetX = waypoint.x;
      targetZ = waypoint.z;
    }

    const desiredYaw = Math.atan2(targetX - physics.position.x, targetZ - physics.position.z);
    let yawError = shortestAngleDifference(physics.yaw, desiredYaw);
    const forwardX = Math.sin(physics.yaw);
    const forwardZ = Math.cos(physics.yaw);
    const rightX = -Math.cos(physics.yaw);
    const rightZ = Math.sin(physics.yaw);

    const staticForward = this.castWhisker(physics.position.x, physics.position.z, physics.yaw, 10.5, collision, unit.entity.id);
    const staticLeft = this.castWhisker(physics.position.x, physics.position.z, physics.yaw + 0.45, 10.5, collision, unit.entity.id);
    const staticRight = this.castWhisker(physics.position.x, physics.position.z, physics.yaw - 0.45, 10.5, collision, unit.entity.id);
    if (staticForward < 8.5) {
      yawError += (staticLeft >= staticRight ? 1 : -1) * ((8.5 - staticForward) / 8.5) * 0.95;
    }

    let vehicleBlockDistance = Infinity;
    let blockerRight = 0;
    for (const other of allVehicles) {
      if (other === unit.entity || other.driverMode === 'player') continue;
      const dx = other.physics.position.x - physics.position.x;
      const dz = other.physics.position.z - physics.position.z;
      const localForward = dx * forwardX + dz * forwardZ;
      const localRight = dx * rightX + dz * rightZ;
      if (localForward > 0.4 && localForward < 12.5 && Math.abs(localRight) < 2.25) {
        vehicleBlockDistance = Math.min(vehicleBlockDistance, localForward);
        blockerRight = localRight;
      }
    }
    if (vehicleBlockDistance < 12.5) {
      yawError += (blockerRight >= -0.2 ? 1 : -1) * ((12.5 - vehicleBlockDistance) / 9.5) * 0.9;
    }

    const steer = THREE.MathUtils.clamp(yawError / 0.48, -1, 1);
    if (closeBoxIn) {
      if (distance < 3.6) {
        return {
          throttle: physics.forwardSpeed > 0.9 ? -0.85 : 0,
          steer,
          handbrake: true,
        };
      }
      const slotDistance = Math.hypot(targetX - physics.position.x, targetZ - physics.position.z);
      const desiredSpeed = slotDistance < 1.8 ? 0 : Math.min(5.8, slotDistance * 1.15);
      if (physics.forwardSpeed > desiredSpeed + 0.7) {
        return { throttle: -0.7, steer, handbrake: desiredSpeed === 0 };
      }
      return {
        throttle: physics.forwardSpeed < desiredSpeed ? 0.36 : 0.08,
        steer,
        handbrake: false,
      };
    }

    const sharpTurn = Math.abs(yawError) > 0.95;
    const throttle = sharpTurn && physics.forwardSpeed > 9 ? -0.35 : Math.abs(yawError) > 0.55 ? 0.72 : 1;
    return {
      throttle,
      steer,
      handbrake: sharpTurn && physics.forwardSpeed > 10.5,
    };
  }
}
