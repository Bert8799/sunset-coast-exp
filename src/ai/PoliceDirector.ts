import * as THREE from 'three';
import { type VehicleEntity } from '../core/InteractionController';
import { type WorldCollider } from '../physics/WorldCollider';
import { type VehicleControlInput } from '../vehicles/VehiclePhysics';
import { type WantedSystem } from '../gameplay/WantedSystem';
import { type RoadGraph } from './RoadGraph';

interface PoliceUnit {
  entity: VehicleEntity;
  roleIdx: number;
  stuckTimer: number;
  reverseTimer: number;
  reverseSteer: number;
  impactRecoveryTimer: number;
  idleDespawnTimer: number;
}

export interface PoliceDirectorHost {
  spawnDynamicVehicle: (
    typeId: 'car_police',
    x: number,
    z: number,
    yaw: number,
    driverMode: 'police',
  ) => VehicleEntity;
  removeDynamicVehicle: (entity: VehicleEntity) => void;
  getAllVehicles: () => readonly VehicleEntity[];
}

const PURSUIT_SIGHT_RADIUS = 110;
const CLOSE_SIGHT_OVERRIDE = 28;
const RECYCLE_DISTANCE = 165;
const POST_IMPACT_COOLDOWN_SEC = 0.75;

function shortestAngleDiff(from: number, to: number): number {
  let diff = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export class PoliceDirector {
  private readonly roadGraph: RoadGraph;
  private readonly host: PoliceDirectorHost;
  private readonly units: PoliceUnit[] = [];
  private spawnCooldown = 0;
  private unitCounter = 0;

  private readonly tmpOrigin = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();

  constructor(roadGraph: RoadGraph, host: PoliceDirectorHost) {
    this.roadGraph = roadGraph;
    this.host = host;
  }

  public getActiveCount(): number {
    return this.units.length;
  }

  public isPursuitUnit(entity: VehicleEntity): boolean {
    return this.units.some((u) => u.entity === entity);
  }

  /**
   * Notifies PoliceDirector that a police cruiser collided with the player vehicle,
   * triggering a brief post-impact brake/recovery cooldown so it loses momentum instead of bulldozing.
   */
  public notifyPlayerImpact(entity: VehicleEntity, impactSpeed: number): void {
    const unit = this.units.find((u) => u.entity === entity);
    if (!unit) return;
    const cooldown = impactSpeed > 1.8 ? POST_IMPACT_COOLDOWN_SEC : 0.55;
    unit.impactRecoveryTimer = Math.max(unit.impactRecoveryTimer, cooldown);
  }

  public clearAllUnits(): void {
    for (const u of this.units) {
      this.host.removeDynamicVehicle(u.entity);
    }
    this.units.length = 0;
    this.spawnCooldown = 0;
  }

  public update(
    dt: number,
    wanted: WantedSystem,
    playerPos: { x: number; z: number },
    playerVel: { vx: number; vz: number },
    collider: WorldCollider,
    isPlayerOnFoot = false,
  ): { minPoliceDist: number; hasAnyVisualContact: boolean } {
    const clampedDt = Math.min(dt, 0.05);

    // Prune any unit that the player somehow hijacked
    for (let i = this.units.length - 1; i >= 0; i--) {
      if (this.units[i]!.entity.driverMode !== 'police') {
        this.units.splice(i, 1);
      }
    }

    const desiredCount =
      wanted.stars === 0 ? 0 : wanted.stars === 1 ? 2 : wanted.stars === 2 ? 3 : 4;

    if (this.spawnCooldown > 0) {
      this.spawnCooldown -= clampedDt;
    }

    // 1. Spawn pursuing police cruisers ahead/flanking on road graph
    if (wanted.stars > 0 && this.units.length < desiredCount && this.spawnCooldown <= 0) {
      this.spawnPursuitUnit(playerPos, playerVel, collider);
      this.spawnCooldown = this.units.length < 2 ? 0.6 : 1.8;
    }

    // 2. Despawn or cruise down when Wanted cleared
    if (wanted.stars === 0) {
      for (let i = this.units.length - 1; i >= 0; i--) {
        const u = this.units[i]!;
        u.entity.visuals.lightbarActive = false;
        u.idleDespawnTimer += clampedDt;
        const dist = Math.hypot(
          u.entity.physics.position.x - playerPos.x,
          u.entity.physics.position.z - playerPos.z,
        );
        u.entity.physics.step(clampedDt, { throttle: 0, steer: 0, handbrake: true }, collider);
        if (dist > 95 || u.idleDespawnTimer > 3.5) {
          this.host.removeDynamicVehicle(u.entity);
          this.units.splice(i, 1);
        }
      }
      return { minPoliceDist: Infinity, hasAnyVisualContact: false };
    }

    // 3. Step active pursuit units: LOS check, lead-point interception, pincer flanking & box-in
    let minPoliceDist = Infinity;
    let hasAnyVisualContact = false;
    const allVehicles = this.host.getAllVehicles();

    const pSpeed = Math.hypot(playerVel.vx, playerVel.vz);
    const pFwdX = pSpeed > 1.2 ? playerVel.vx / pSpeed : 0;
    const pFwdZ = pSpeed > 1.2 ? playerVel.vz / pSpeed : 1;
    const pRightX = -pFwdZ;
    const pRightZ = pFwdX;

    for (let i = this.units.length - 1; i >= 0; i--) {
      const u = this.units[i]!;
      const vp = u.entity.physics;
      u.entity.visuals.lightsOn = true;
      u.entity.visuals.lightbarActive = true;

      const dx = playerPos.x - vp.position.x;
      const dz = playerPos.z - vp.position.z;
      const dist = Math.hypot(dx, dz);
      minPoliceDist = Math.min(minPoliceDist, dist);

      // Recycle units only when actively chased and left far behind (never when evading!)
      if (wanted.state === 'chased' && dist > RECYCLE_DISTANCE) {
        this.host.removeDynamicVehicle(u.entity);
        this.units.splice(i, 1);
        continue;
      }

      // Line-of-sight check for WantedSystem pursuit/escape state machine
      if (dist <= PURSUIT_SIGHT_RADIUS) {
        if (
          dist <= CLOSE_SIGHT_OVERRIDE ||
          this.hasLineOfSight(vp.position.x, vp.position.z, playerPos.x, playerPos.z, collider)
        ) {
          hasAnyVisualContact = true;
        }
      }

      const ctrl = this.computePursuitControl(
        u,
        clampedDt,
        allVehicles,
        playerPos,
        playerVel,
        pSpeed,
        pFwdX,
        pFwdZ,
        pRightX,
        pRightZ,
        dist,
        isPlayerOnFoot,
        collider,
      );

      // Give pursuing police a subtle pursuit intercept boost only when closing from medium/long range
      const savedMax = vp.def.tuning.maxSpeed;
      if (dist > 16 && u.impactRecoveryTimer <= 0) {
        vp.def.tuning.maxSpeed = savedMax * 1.16;
      }
      vp.step(clampedDt, ctrl, collider);
      vp.def.tuning.maxSpeed = savedMax;
    }

    return { minPoliceDist, hasAnyVisualContact };
  }

  private spawnPursuitUnit(
    playerPos: { x: number; z: number },
    playerVel: { vx: number; vz: number },
    collider: WorldCollider,
  ): void {
    const roleIdx = this.unitCounter++;
    const preferAhead = roleIdx % 2 === 0;
    const allVehicles = this.host.getAllVehicles();

    let candidate = this.roadGraph.findPoliceSpawnCandidate(
      playerPos.x,
      playerPos.z,
      playerVel.vx,
      playerVel.vz,
      48,
      92,
      preferAhead,
    );

    // Ensure spawn doesn't overlap another vehicle or static obstacle
    for (let retry = 0; retry < 5; retry++) {
      const overlaps = allVehicles.some(
        (v) => Math.hypot(v.physics.position.x - candidate.x, v.physics.position.z - candidate.z) < 9.5,
      );
      if (!overlaps) break;
      candidate = this.roadGraph.findPoliceSpawnCandidate(
        playerPos.x,
        playerPos.z,
        playerVel.vx,
        playerVel.vz,
        45,
        102,
        !preferAhead,
      );
    }

    const resolved = collider.resolveHorizontalCircle(candidate.x, candidate.z, 1.4);
    const yawToPlayer = Math.atan2(playerPos.x - resolved.x, playerPos.z - resolved.z);
    const entity = this.host.spawnDynamicVehicle(
      'car_police',
      resolved.x,
      resolved.z,
      yawToPlayer,
      'police',
    );
    entity.visuals.lightsOn = true;
    entity.visuals.lightbarActive = true;

    this.units.push({
      entity,
      roleIdx,
      stuckTimer: 0,
      reverseTimer: 0,
      reverseSteer: 1,
      impactRecoveryTimer: 0,
      idleDespawnTimer: 0,
    });
  }

  private hasLineOfSight(
    ax: number,
    az: number,
    bx: number,
    bz: number,
    collider: WorldCollider,
  ): boolean {
    const dx = bx - ax;
    const dz = bz - az;
    const dist = Math.hypot(dx, dz);
    if (dist < 1.0) return true;
    this.tmpOrigin.set(ax, 1.5, az);
    this.tmpDir.set(dx / dist, 0, dz / dist);
    const hit = collider.raycastObstacle(this.tmpOrigin, this.tmpDir, dist - 1.2);
    return hit === null;
  }

  private castWhisker(
    x: number,
    z: number,
    angle: number,
    maxLen: number,
    collider: WorldCollider,
  ): number {
    this.tmpOrigin.set(x, 1.4, z);
    this.tmpDir.set(Math.sin(angle), 0, Math.cos(angle));
    return collider.raycastObstacle(this.tmpOrigin, this.tmpDir, maxLen) ?? maxLen;
  }

  private computePursuitControl(
    u: PoliceUnit,
    dt: number,
    allVehicles: readonly VehicleEntity[],
    playerPos: { x: number; z: number },
    playerVel: { vx: number; vz: number },
    pSpeed: number,
    pFwdX: number,
    pFwdZ: number,
    pRightX: number,
    pRightZ: number,
    dist: number,
    isPlayerOnFoot: boolean,
    collider: WorldCollider,
  ): VehicleControlInput {
    const vp = u.entity.physics;

    // 0. Post-impact brake & recovery cooldown after hitting the player
    if (u.impactRecoveryTimer > 0) {
      u.impactRecoveryTimer = Math.max(0, u.impactRecoveryTimer - dt);
      u.stuckTimer = 0;
      const toPlayerYaw = Math.atan2(playerPos.x - vp.position.x, playerPos.z - vp.position.z);
      const err = shortestAngleDiff(vp.yaw, toPlayerYaw);
      const recoverySteer = THREE.MathUtils.clamp(err / 0.55, -0.7, 0.7);
      if (vp.forwardSpeed > 1.2) {
        return { throttle: -0.7, steer: recoverySteer, handbrake: true };
      }
      return { throttle: 0, steer: recoverySteer, handbrake: true };
    }

    // 1. Stuck reverse + turn recovery
    if (u.reverseTimer > 0) {
      u.reverseTimer -= dt;
      return {
        throttle: -0.92,
        steer: u.reverseSteer,
        handbrake: false,
      };
    }

    const closeBoxIn = dist < 8.5 && (pSpeed < 3.5 || isPlayerOnFoot);
    if (!closeBoxIn && dist > 5.5 && vp.totalSpeed < 1.15) {
      u.stuckTimer += dt;
      if (u.stuckTimer > 0.75) {
        u.stuckTimer = 0;
        u.reverseTimer = 0.85;
        const leftStatic = this.castWhisker(vp.position.x, vp.position.z, vp.yaw + 0.5, 8.0, collider);
        const rightStatic = this.castWhisker(vp.position.x, vp.position.z, vp.yaw - 0.5, 8.0, collider);
        if (Math.abs(leftStatic - rightStatic) > 1.2) {
          u.reverseSteer = leftStatic >= rightStatic ? -0.9 : 0.9;
        } else {
          const toPlayerYaw = Math.atan2(playerPos.x - vp.position.x, playerPos.z - vp.position.z);
          const err = shortestAngleDiff(vp.yaw, toPlayerYaw);
          u.reverseSteer = err >= 0 ? -0.9 : 0.9;
        }
        return { throttle: -0.92, steer: u.reverseSteer, handbrake: false };
      }
    } else {
      u.stuckTimer = Math.max(0, u.stuckTimer - dt * 2.5);
    }

    // 2. Multi-unit pincer flanking, lead-point interception, or close box-in beside player
    const role = u.roleIdx % 4;
    let targetX: number;
    let targetZ: number;

    if (closeBoxIn) {
      // Establish reference frame from player motion (or approach direction if stationary)
      let refFwdX = pFwdX;
      let refFwdZ = pFwdZ;
      if (pSpeed <= 1.2) {
        const dLen = Math.max(0.5, dist);
        refFwdX = (playerPos.x - vp.position.x) / dLen;
        refFwdZ = (playerPos.z - vp.position.z) / dLen;
      }
      const refRightX = -refFwdZ;
      const refRightZ = refFwdX;

      if (role === 0) {
        targetX = playerPos.x - refRightX * 3.6 + refFwdX * 0.5;
        targetZ = playerPos.z - refRightZ * 3.6 + refFwdZ * 0.5;
      } else if (role === 1) {
        targetX = playerPos.x + refRightX * 3.6 + refFwdX * 0.5;
        targetZ = playerPos.z + refRightZ * 3.6 + refFwdZ * 0.5;
      } else if (role === 2) {
        targetX = playerPos.x + refFwdX * 4.2 + refRightX * 1.4;
        targetZ = playerPos.z + refFwdZ * 4.2 + refRightZ * 1.4;
      } else {
        targetX = playerPos.x - refFwdX * 4.2 - refRightX * 1.4;
        targetZ = playerPos.z - refFwdZ * 4.2 - refRightZ * 1.4;
      }
    } else {
      const leadSec = THREE.MathUtils.clamp(dist / 24, 0, 1.4);
      targetX = playerPos.x + playerVel.vx * leadSec;
      targetZ = playerPos.z + playerVel.vz * leadSec;

      if (role === 1) {
        const offset = dist > 15 ? -4.5 : -2.6;
        targetX += pRightX * offset;
        targetZ += pRightZ * offset;
      } else if (role === 2) {
        const offset = dist > 15 ? 4.5 : 2.6;
        targetX += pRightX * offset;
        targetZ += pRightZ * offset;
      } else if (role === 3 && dist > 16) {
        targetX += pFwdX * 7.5;
        targetZ += pFwdZ * 7.5;
      }
    }

    // Keep beach targets out of ocean bounce wall
    targetX = Math.min(targetX, 150);

    // 3. Road-graph routing around Art Deco blocks when LOS to target is obstructed
    const clearLOS = this.hasLineOfSight(vp.position.x, vp.position.z, targetX, targetZ, collider);
    if (!clearLOS && dist > 16) {
      const wp = this.roadGraph.findNextWaypointToward(
        vp.position.x,
        vp.position.z,
        playerPos.x,
        playerPos.z,
      );
      targetX = wp.x;
      targetZ = wp.z;
    }

    // 4. Desired heading + static whisker & dynamic vehicle left/right obstacle avoidance
    const desiredYaw = Math.atan2(targetX - vp.position.x, targetZ - vp.position.z);
    let yawErr = shortestAngleDiff(vp.yaw, desiredYaw);

    const fwdX = Math.sin(vp.yaw);
    const fwdZ = Math.cos(vp.yaw);
    const rightX = -Math.cos(vp.yaw);
    const rightZ = Math.sin(vp.yaw);

    const feelerLen = 10.5;
    const staticFwd = this.castWhisker(vp.position.x, vp.position.z, vp.yaw, feelerLen, collider);
    const staticLeft = this.castWhisker(vp.position.x, vp.position.z, vp.yaw + 0.45, feelerLen, collider);
    const staticRight = this.castWhisker(vp.position.x, vp.position.z, vp.yaw - 0.45, feelerLen, collider);

    let minVehBlockDist = Infinity;
    let blockerLocalRight = 0;
    let leftVehClear = feelerLen;
    let rightVehClear = feelerLen;

    for (const other of allVehicles) {
      if (other === u.entity || other.driverMode === 'player') continue;
      const ox = other.physics.position.x - vp.position.x;
      const oz = other.physics.position.z - vp.position.z;
      const localFwd = ox * fwdX + oz * fwdZ;
      if (localFwd < -0.5 || localFwd > 14.0) continue;

      const localRight = ox * rightX + oz * rightZ;
      if (localFwd > -0.2 && localFwd < 11.5) {
        if (localRight < -1.4 && localRight > -4.8) {
          leftVehClear = Math.min(leftVehClear, Math.max(0.5, localFwd));
        } else if (localRight > 1.4 && localRight < 4.8) {
          rightVehClear = Math.min(rightVehClear, Math.max(0.5, localFwd));
        }
      }

      if (localFwd > 0.4 && Math.abs(localRight) < 2.25 && localFwd < minVehBlockDist) {
        minVehBlockDist = localFwd;
        blockerLocalRight = localRight;
      }
    }

    const leftClear = Math.min(staticLeft, leftVehClear);
    const rightClear = Math.min(staticRight, rightVehClear);

    if (staticFwd < 8.5 && (dist > 5.0 || staticFwd < 5.5)) {
      const avoidStrength = ((8.5 - staticFwd) / 8.5) * 0.95;
      yawErr += (leftClear >= rightClear ? 1 : -1) * avoidStrength;
    }

    if (minVehBlockDist < 12.5) {
      let steerDir: 1 | -1 = blockerLocalRight >= -0.2 ? 1 : -1;
      if (steerDir === 1 && leftClear < 4.2 && rightClear > leftClear + 1.0) {
        steerDir = -1;
      } else if (steerDir === -1 && rightClear < 4.2 && leftClear > rightClear + 1.0) {
        steerDir = 1;
      }
      const strength = THREE.MathUtils.clamp((12.5 - minVehBlockDist) / 9.5, 0.2, 1.0) * 0.9;
      yawErr += steerDir * strength;
    }

    const steer = THREE.MathUtils.clamp(yawErr / 0.48, -1, 1);

    // 5. Close-range box-in & braking when player is slow (< 3.5 m/s) or on foot (< 8.5m)
    if (closeBoxIn) {
      if (dist < 3.6) {
        if (vp.forwardSpeed > 0.9) {
          return { throttle: -0.85, steer, handbrake: true };
        }
        return { throttle: 0, steer, handbrake: true };
      }

      const slotDist = Math.hypot(targetX - vp.position.x, targetZ - vp.position.z);
      const desiredSpeed = slotDist < 1.8 ? 0 : Math.min(5.8, slotDist * 1.15);
      if (vp.forwardSpeed > desiredSpeed + 0.7) {
        return {
          throttle: -0.7,
          steer,
          handbrake: desiredSpeed === 0,
        };
      }
      if (desiredSpeed === 0) {
        return { throttle: 0, steer, handbrake: true };
      }
      return {
        throttle: vp.forwardSpeed < desiredSpeed ? 0.36 : 0.08,
        steer,
        handbrake: false,
      };
    }

    // 6. Aggressive pursuit acceleration, easing briefly if avoiding a close traffic blockage or hairpin
    const tightAvoid = minVehBlockDist < 4.2 && vp.forwardSpeed > 7.5;
    if (tightAvoid) {
      return { throttle: -0.3, steer, handbrake: false };
    }

    const sharpTurn = Math.abs(yawErr) > 0.95;
    const throttle = sharpTurn && vp.forwardSpeed > 9.0 ? -0.35 : Math.abs(yawErr) > 0.55 ? 0.72 : 1.0;
    const handbrake = sharpTurn && vp.forwardSpeed > 10.5;

    return {
      throttle,
      steer,
      handbrake,
    };
  }
}
