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
  stuckCount: number;
  reverseTimer: number;
  reverseSteer: number;
  impactRecovery: number;
  idleTimer: number;
  bestDistance: number;
  progressTimer: number;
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
  refreshCollisionBoxes?: () => void;
}

const SIGHT_RADIUS = 64;
const CLOSE_SIGHT = 7.5;
const ARREST_CONTACT_RADIUS = 7.5;
const RECYCLE_DISTANCE = 165;
const POST_IMPACT_RECOVERY = 0.75;
const SPAWN_MIN_DISTANCE = 92;
const SPAWN_MAX_DISTANCE = 138;
const FIRST_SPAWN_DELAY = 0.85;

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
  private readonly knownPlayer = new THREE.Vector3();
  private hasKnownPlayer = false;
  private lostContactTimer = 0;
  private lastContact = false;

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
    footArrest = false,
  ): void {
    const step = Math.min(dt, 0.05);
    for (let i = this.units.length - 1; i >= 0; i--) {
      if (!this.units[i]!.entity.durability.points || this.units[i]!.entity.driverMode !== 'police') this.units.splice(i, 1);
    }
    const desiredCount = Math.min(3, wanted.stars);
    this.spawnCooldown = Math.max(0, this.spawnCooldown - step);

    if (wanted.stars > 0 && !this.wasWanted) {
      this.wasWanted = true;
      this.firstSpawnDelay = FIRST_SPAWN_DELAY;
      this.spawnCooldown = 0;
      this.knownPlayer.set(playerPosition.x, 0, playerPosition.z);
      this.hasKnownPlayer = true;
      this.lostContactTimer = 0;
      this.lastContact = false;
      this.approachingCallback?.();
    } else if (wanted.stars === 0) {
      this.wasWanted = false;
      this.firstSpawnDelay = 0;
      this.hasKnownPlayer = false;
      this.lostContactTimer = 0;
      this.lastContact = false;
    }
    this.firstSpawnDelay = Math.max(0, this.firstSpawnDelay - step);

    if (
      wanted.stars > 0 &&
      (wanted.state !== 'evading' || this.units.length === 0) &&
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
      this.spawnCooldown = this.units.length < 2 ? 0.45 : 1.3;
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
    if (this.lastContact) {
      this.knownPlayer.set(playerPosition.x, 0, playerPosition.z);
      this.hasKnownPlayer = true;
      this.lostContactTimer = 0;
    } else if (this.hasKnownPlayer) {
      this.lostContactTimer += step;
    } else {
      this.knownPlayer.set(playerPosition.x, 0, playerPosition.z);
      this.hasKnownPlayer = true;
      this.lostContactTimer = 0;
    }
    const tracking = this.lastContact || this.lostContactTimer < 2.0 || !this.hasKnownPlayer;
    const targetX = tracking ? playerPosition.x : this.knownPlayer.x;
    const targetZ = tracking ? playerPosition.z : this.knownPlayer.z;
    const targetVelocityX = tracking ? playerVelocity.vx : 0;
    const targetVelocityZ = tracking ? playerVelocity.vz : 0;
    const targetSpeed = Math.hypot(targetVelocityX, targetVelocityZ);
    const playerForwardX = targetSpeed > 1.2 ? targetVelocityX / targetSpeed : 0;
    const playerForwardZ = targetSpeed > 1.2 ? targetVelocityZ / targetSpeed : 1;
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

      if (distance + 12 < unit.bestDistance) {
        unit.bestDistance = distance;
        unit.progressTimer = 0;
      } else {
        unit.progressTimer += step;
      }
      if (tracking && unit.progressTimer > 12 && distance > 65) {
        // A car circling a far roundabout or wedged far off-route is recycled
        // rather than allowed to trail an active pursuit indefinitely.
        this.host.releasePoliceUnit(unit.entity);
        this.units.splice(i, 1);
        continue;
      }

      if (wanted.state === 'chased' && distance > RECYCLE_DISTANCE) {
        this.host.releasePoliceUnit(unit.entity);
        this.units.splice(i, 1);
        continue;
      }
      const targetDistance = Math.hypot(
        targetX - physics.position.x,
        targetZ - physics.position.z,
      );
      const control = this.computeControl(
        unit,
        step,
        allVehicles,
        { x: targetX, z: targetZ },
        { vx: targetVelocityX, vz: targetVelocityZ },
        targetSpeed,
        playerForwardX,
        playerForwardZ,
        playerRightX,
        playerRightZ,
        targetDistance,
        playerOnFoot && tracking,
        collision,
        footArrest,
      );
      physics.step(step, control, collision, unit.entity.id);
      if (unit.entity.durability.points) unit.entity.visuals.sync(physics, step, twilightFactor);
      this.host.refreshCollisionBoxes?.();
    }
  }

  // Sample after impact resolution so destroyed units cannot finish an arrest.
  public contact(position: THREE.Vector3, collision: CollisionWorld, playerOnFoot = true) {
    let minPoliceDistance = Infinity;
    let hasVisualContact = false;
    let arrestDistance = Infinity;
    for (const { entity } of this.units) {
      const { x, z } = entity.physics.position;
      const dx = position.x - x;
      const dz = position.z - z;
      const distance = Math.hypot(dx, dz);
      minPoliceDistance = Math.min(minPoliceDistance, distance);
      const forwardX = Math.sin(entity.physics.yaw);
      const forwardZ = Math.cos(entity.physics.yaw);
      const dot = distance > 0.001 ? (dx * forwardX + dz * forwardZ) / distance : 1;
      const inCone = distance <= 7.0 || dot > 0.28;
      const lineOfSight = distance <= CLOSE_SIGHT ||
        this.hasLineOfSight(x, z, position.x, position.z, collision, entity.id);
      const vehicleSight = !playerOnFoot && (distance <= CLOSE_SIGHT ||
        this.hasArrestSight(x, z, position.x, position.z, collision, entity.id));
      if (distance <= SIGHT_RADIUS && inCone && (lineOfSight || vehicleSight)) {
        hasVisualContact = true;
      }
      const arrestSight = distance <= CLOSE_SIGHT || (playerOnFoot
        ? lineOfSight
        : this.hasArrestSight(x, z, position.x, position.z, collision, entity.id));
      if (distance <= ARREST_CONTACT_RADIUS && (distance <= 4 || dot > -0.35) && arrestSight) {
        arrestDistance = Math.min(arrestDistance, distance);
      }
    }
    this.lastContact = hasVisualContact;
    if (hasVisualContact) {
      this.knownPlayer.set(position.x, 0, position.z);
      this.hasKnownPlayer = true;
      this.lostContactTimer = 0;
    }
    return { minPoliceDistance, hasVisualContact, arrestDistance };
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
      stuckCount: 0,
      reverseTimer: 0,
      reverseSteer: 1,
      impactRecovery: 0,
      idleTimer: 0,
      bestDistance: Infinity,
      progressTimer: 0,
    });
  }

  private hasLineOfSight(
    ax: number,
    az: number,
    bx: number,
    bz: number,
    collision: CollisionWorld,
    ownerId?: string,
    ignoreExtraId?: string,
  ): boolean {
    const dx = bx - ax;
    const dz = bz - az;
    const distance = Math.hypot(dx, dz);
    if (distance < 1) return true;
    this.origin.set(ax, 1.5, az);
    this.direction.set(dx / distance, 0, dz / distance);
    return collision.raycastCamera(
      this.origin,
      this.direction,
      distance - 1.2,
      ownerId,
      undefined,
      ignoreExtraId,
    ) === null;
  }

  /** Roof-height check used for the arrest ring so a driven car does not block itself. */
  private hasArrestSight(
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
    this.origin.set(ax, 2.25, az);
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
    footArrest: boolean,
  ): VehicleControlInput {
    const physics = unit.entity.physics;
    const playerVehicleId = allVehicles.find((vehicle) => vehicle.driverMode === 'player')?.id;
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
      if (unit.stuckTimer > 0.9) {
        unit.stuckTimer = 0;
        unit.stuckCount = Math.min(5, unit.stuckCount + 1);
        if (unit.stuckCount >= 3 && distance > 40) {
          // After repeated curb/ramp failures far from the player, snap back to
          // the nearest road so one wedged unit cannot freeze a whole pursuit.
          physics.recover(collision, unit.entity.id);
          unit.stuckCount = 0;
          unit.reverseTimer = 0;
          return { throttle: 0.55, steer: 0, handbrake: false };
        }
        unit.reverseTimer = unit.stuckCount >= 2 ? 1.35 : 0.9;
        const left = this.castWhisker(physics.position.x, physics.position.z, physics.yaw + 0.5, 8, collision, unit.entity.id);
        const right = this.castWhisker(physics.position.x, physics.position.z, physics.yaw - 0.5, 8, collision, unit.entity.id);
        unit.reverseSteer = left >= right ? -0.9 : 0.9;
        return { throttle: -0.9, steer: unit.reverseSteer, handbrake: false };
      }
    } else {
      unit.stuckTimer = Math.max(0, unit.stuckTimer - dt * 2.5);
      if (physics.totalSpeed > 3) {
        unit.stuckCount = Math.max(0, unit.stuckCount - dt * 2);
      }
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
      !this.hasLineOfSight(
        physics.position.x,
        physics.position.z,
        targetX,
        targetZ,
        collision,
        unit.entity.id,
        playerVehicleId,
      ) &&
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

    // A car entering the roundabout while the player is far east must leave on
    // the east exit; graph/routing targets can otherwise trap it in a loop.
    const fromCenter = Math.hypot(physics.position.x, physics.position.z);
    if (fromCenter > 6 && fromCenter < 32 && distance > 35 &&
        playerPosition.x > 50 && physics.position.x < 24) {
      const angle = Math.atan2(physics.position.z, physics.position.x);
      if (!(Math.abs(angle) < 0.45 && physics.position.x > 0)) {
        const nextAngle = Math.abs(angle) < 0.45 ? 0 : angle - Math.sign(angle) * 0.45;
        targetX = Math.cos(nextAngle) * 18;
        targetZ = Math.sin(nextAngle) * 18;
      }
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
    let blockerSpeed = 0;
    let blockerIsDirect = false;
    let friendlyDistance = Infinity;
    let friendlyRight = 0;
    for (const other of allVehicles) {
      if (other === unit.entity || other.driverMode === 'player') continue;
      const dx = other.physics.position.x - physics.position.x;
      const dz = other.physics.position.z - physics.position.z;
      const localForward = dx * forwardX + dz * forwardZ;
      const localRight = dx * rightX + dz * rightZ;
      const lateralLimit = 2.55;
      if (localForward > 0.4 && localForward < 17 && Math.abs(localRight) < lateralLimit) {
        if (localForward < vehicleBlockDistance) {
          vehicleBlockDistance = localForward;
          blockerRight = localRight;
          const otherDot = Math.sin(other.physics.yaw) * forwardX + Math.cos(other.physics.yaw) * forwardZ;
          blockerSpeed = Math.max(0, other.physics.forwardSpeed * otherDot);
          blockerIsDirect = Math.abs(localRight) < 2.15;
        }
      }
      if (other.driverMode === 'police' && localForward > 0.2 && localForward < 11 &&
          Math.abs(localRight) < 3.0) {
        if (localForward < friendlyDistance) {
          friendlyDistance = localForward;
          friendlyRight = localRight;
        }
      }
    }
    if (vehicleBlockDistance < 16) {
      const avoidDir = Math.abs(blockerRight) > 0.35
        ? (blockerRight > 0 ? 1 : -1)
        : (staticLeft >= staticRight ? 1 : -1);
      yawError += avoidDir * ((16 - vehicleBlockDistance) / 11) * 1.15;
    }
    if (friendlyDistance < 10) {
      yawError += (friendlyRight >= 0 ? 1 : -1) * ((10 - friendlyDistance) / 10) * 1.15;
    }

    const steer = THREE.MathUtils.clamp(yawError / 0.48, -1, 1);
    if (footArrest && playerOnFoot && distance < 12) {
      // Foot officers own the arrest now; cars hold a perimeter and stop
      // nose-to-tail ramming while the countdown runs.
      const holdSpeed = Math.max(0, Math.min(2.6, (distance - 7) * 0.8));
      if (physics.forwardSpeed > holdSpeed + 0.7) {
        return { throttle: -0.55, steer, handbrake: false };
      }
      return {
        throttle: physics.forwardSpeed < holdSpeed ? 0.22 : 0,
        steer,
        handbrake: false,
      };
    }
    if (friendlyDistance < 7.2 && physics.forwardSpeed > 3.5) {
      return { throttle: -0.55, steer, handbrake: false };
    }
    if (blockerIsDirect && vehicleBlockDistance < 11.5) {
      if (vehicleBlockDistance < 6.4) {
        return {
          throttle: physics.forwardSpeed > 1.2 ? -0.75 : 0,
          steer,
          handbrake: physics.forwardSpeed <= 1.2,
        };
      }
      const capSpeed = Math.max(2.5, blockerSpeed * 0.9);
      if (physics.forwardSpeed > capSpeed + 0.8) {
        return { throttle: -0.5, steer, handbrake: false };
      }
      if (physics.forwardSpeed > capSpeed) {
        return { throttle: 0.1, steer, handbrake: false };
      }
    }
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
