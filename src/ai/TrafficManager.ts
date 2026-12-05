import * as THREE from 'three';
import { type VehicleEntity } from '../core/InteractionController';
import { type WorldCollider } from '../physics/WorldCollider';
import { type VehicleTypeId } from '../vehicles/VehicleCatalog';
import { type VehicleControlInput } from '../vehicles/VehiclePhysics';
import { type RoadGraph, type RoadLane } from './RoadGraph';

export interface TrafficSpawnEntry {
  typeId: VehicleTypeId;
  x: number;
  z: number;
  yaw: number;
  paintHex: string;
  shirtHex: string;
  lane: RoadLane;
  wpIdx: number;
}

interface TrafficDriverState {
  entity: VehicleEntity;
  lane: RoadLane;
  wpIdx: number;
  shirtHex: string;
  desiredCruiseScale: number;
  yieldTimer: number;
  stuckTimer: number;
  reverseTimer: number;
  reverseSteer: number;
}

const TRAFFIC_CAR_COUNT = 14;
const TRAFFIC_PAINTS = [
  '#f6f1e7',
  '#a8d8c9',
  '#ef9b86',
  '#ffd166',
  '#38bdf8',
  '#f4dc8d',
  '#c084fc',
  '#e07a5f',
  '#a8d5e5',
] as const;
const DRIVER_SHIRTS = ['#ffd166', '#38bdf8', '#a8d8c9', '#ef9b86', '#c084fc', '#34d399'] as const;

function shortestAngleDiff(from: number, to: number): number {
  let diff = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function sampleLaneMidpoint(lane: RoadLane): { x: number; z: number; yaw: number; wpIdx: number } {
  const pts = lane.points;
  const targetDist = lane.length * 0.5;
  let accum = 0;

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const segLen = Math.hypot(b.x - a.x, b.z - a.z);
    if (segLen < 1e-4) continue;
    if (accum + segLen >= targetDist || i === pts.length - 2) {
      const t = Math.max(0, Math.min(1, (targetDist - accum) / segLen));
      const x = a.x + (b.x - a.x) * t;
      const z = a.z + (b.z - a.z) * t;
      const yaw = Math.atan2(b.x - a.x, b.z - a.z);
      const wpIdx = t > 0.92 && i + 2 < pts.length ? i + 2 : i + 1;
      return { x, z, yaw, wpIdx };
    }
    accum += segLen;
  }

  const p0 = pts[0]!;
  const p1 = pts[1] ?? p0;
  return {
    x: (p0.x + p1.x) * 0.5,
    z: (p0.z + p1.z) * 0.5,
    yaw: Math.atan2(p1.x - p0.x, p1.z - p0.z),
    wpIdx: Math.min(1, pts.length - 1),
  };
}

export class TrafficManager {
  private readonly roadGraph: RoadGraph;
  private readonly drivers: TrafficDriverState[] = [];
  private readonly entityToDriver = new Map<VehicleEntity, TrafficDriverState>();
  private readonly tmpOrigin = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();

  constructor(roadGraph: RoadGraph) {
    this.roadGraph = roadGraph;
  }

  public generateInitialSpawns(avoidPoints: readonly { x: number; z: number }[]): TrafficSpawnEntry[] {
    const types: readonly VehicleTypeId[] = ['car_sedan', 'car_sedan', 'car_suv', 'car_sport'];
    const spawns: TrafficSpawnEntry[] = [];
    const candidateLanes = this.roadGraph.laneList.filter(
      (l) => !l.isRoundabout && l.length > 34 && l.points.length >= 2,
    );
    if (candidateLanes.length === 0) return spawns;

    const intersectionNodes = [...this.roadGraph.nodes.values()].filter((n) => n.isIntersection);

    let attempt = 0;
    while (spawns.length < TRAFFIC_CAR_COUNT && attempt < candidateLanes.length * 4) {
      const lane = candidateLanes[(attempt * 7 + 3) % candidateLanes.length]!;
      attempt++;

      const { x, z, yaw, wpIdx } = sampleLaneMidpoint(lane);

      // Keep well clear of central roundabout & entry curves
      if (Math.hypot(x, z) < 36) continue;
      // Keep well clear of all intersections
      if (intersectionNodes.some((n) => Math.hypot(x - n.x, z - n.z) < 16)) continue;

      const tooCloseExisting = spawns.some((s) => Math.hypot(s.x - x, s.z - z) < 22);
      const tooCloseAvoid = avoidPoints.some((a) => Math.hypot(a.x - x, a.z - z) < 16);
      if (tooCloseExisting || tooCloseAvoid) continue;

      const idx = spawns.length;
      spawns.push({
        typeId: types[idx % types.length]!,
        x,
        z,
        yaw,
        paintHex: TRAFFIC_PAINTS[idx % TRAFFIC_PAINTS.length]!,
        shirtHex: DRIVER_SHIRTS[idx % DRIVER_SHIRTS.length]!,
        lane,
        wpIdx,
      });
    }

    return spawns;
  }

  public registerVehicle(entity: VehicleEntity, spawn: TrafficSpawnEntry): void {
    entity.driverMode = 'traffic';
    const state: TrafficDriverState = {
      entity,
      lane: spawn.lane,
      wpIdx: spawn.wpIdx,
      shirtHex: spawn.shirtHex,
      desiredCruiseScale: 0.85 + Math.random() * 0.2,
      yieldTimer: 0,
      stuckTimer: 0,
      reverseTimer: 0,
      reverseSteer: 0.75,
    };
    this.drivers.push(state);
    this.entityToDriver.set(entity, state);
  }

  /**
   * Releases an AI driver when the player carjacks this vehicle.
   * Returns the ejected driver's shirt color so a matching panicked NPC spawns.
   */
  public releaseCarjacked(entity: VehicleEntity): { shirtHex: string } {
    const state = this.entityToDriver.get(entity);
    const shirtHex = state?.shirtHex ?? '#ffd166';
    if (state) {
      this.entityToDriver.delete(entity);
      const idx = this.drivers.indexOf(state);
      if (idx !== -1) this.drivers.splice(idx, 1);
    }
    return { shirtHex };
  }

  public getActiveCount(): number {
    return this.drivers.length;
  }

  public update(
    dt: number,
    allVehicles: readonly VehicleEntity[],
    playerPos: { x: number; z: number },
    isPlayerOnFoot: boolean,
    collider: WorldCollider,
    twilightFactor: number,
  ): void {
    const clampedDt = Math.min(dt, 0.05);

    for (const d of this.drivers) {
      const v = d.entity;
      if (v.driverMode !== 'traffic') continue;

      v.visuals.lightsOn = twilightFactor > 0.35;

      const ctrl = this.computeControl(
        d,
        clampedDt,
        allVehicles,
        playerPos,
        isPlayerOnFoot,
        collider,
      );
      v.physics.step(clampedDt, ctrl, collider);
    }
  }

  private castObstacleRay(
    x: number,
    z: number,
    angle: number,
    maxDist: number,
    collider: WorldCollider,
  ): number {
    this.tmpOrigin.set(x, 1.35, z);
    this.tmpDir.set(Math.sin(angle), 0, Math.cos(angle));
    return collider.raycastObstacle(this.tmpOrigin, this.tmpDir, maxDist) ?? maxDist;
  }

  private computeControl(
    d: TrafficDriverState,
    dt: number,
    allVehicles: readonly VehicleEntity[],
    playerPos: { x: number; z: number },
    isPlayerOnFoot: boolean,
    collider: WorldCollider,
  ): VehicleControlInput {
    const p = d.entity.physics;

    // 1. Advance lane waypoints
    let targetPt = d.lane.points[d.wpIdx] ?? d.lane.points[d.lane.points.length - 1]!;
    if (Math.hypot(targetPt.x - p.position.x, targetPt.z - p.position.z) < 5.5) {
      if (d.wpIdx < d.lane.points.length - 1) {
        d.wpIdx++;
      } else {
        const choices = this.roadGraph.getNextLaneChoices(d.lane);
        if (choices.length > 0) {
          d.lane = choices[Math.floor(Math.random() * choices.length)]!;
          d.wpIdx = Math.min(1, d.lane.points.length - 1);
        }
      }
      targetPt = d.lane.points[d.wpIdx] ?? d.lane.points[d.lane.points.length - 1]!;
    }

    // 2. Steering toward waypoint
    const dx = targetPt.x - p.position.x;
    const dz = targetPt.z - p.position.z;
    const desiredYaw = Math.atan2(dx, dz);
    let yawErr = shortestAngleDiff(p.yaw, desiredYaw);

    // 3. Recovery reverse maneuver if wedged
    if (d.reverseTimer > 0) {
      d.reverseTimer -= dt;
      return {
        throttle: -0.75,
        steer: d.reverseSteer,
        handbrake: false,
      };
    }

    // 4. Car-following, left/right vehicle & static obstacle clearance scan
    const fwdX = Math.sin(p.yaw);
    const fwdZ = Math.cos(p.yaw);
    const rightX = -Math.cos(p.yaw);
    const rightZ = Math.sin(p.yaw);

    const whiskerLen = 11.0;
    const staticFwd = this.castObstacleRay(p.position.x, p.position.z, p.yaw, whiskerLen, collider);
    const staticLeft = this.castObstacleRay(
      p.position.x,
      p.position.z,
      p.yaw + 0.42,
      whiskerLen,
      collider,
    );
    const staticRight = this.castObstacleRay(
      p.position.x,
      p.position.z,
      p.yaw - 0.42,
      whiskerLen,
      collider,
    );

    let minFollowDist = Infinity;
    let minAvoidDist = Infinity;
    let blockerLocalRight = 0;
    let leftVehClear = whiskerLen;
    let rightVehClear = whiskerLen;

    for (const other of allVehicles) {
      if (other === d.entity) continue;
      const ox = other.physics.position.x - p.position.x;
      const oz = other.physics.position.z - p.position.z;
      const localFwd = ox * fwdX + oz * fwdZ;
      if (localFwd < -1.0 || localFwd > 16.5) continue;

      const localRight = ox * rightX + oz * rightZ;
      const absRight = Math.abs(localRight);

      // Left pass corridor (-right) and right pass corridor (+right)
      if (localFwd > -0.5 && localFwd < 13.0) {
        if (localRight < -1.4 && localRight > -5.0) {
          leftVehClear = Math.min(leftVehClear, Math.max(0.5, localFwd));
        } else if (localRight > 1.4 && localRight < 5.0) {
          rightVehClear = Math.min(rightVehClear, Math.max(0.5, localFwd));
        }
      }

      if (localFwd > 0.4 && absRight < 2.35) {
        const headingDot =
          Math.sin(other.physics.yaw) * fwdX + Math.cos(other.physics.yaw) * fwdZ;
        const isStoppedOrOncoming = other.physics.totalSpeed < 2.2 || headingDot < -0.45;
        if (isStoppedOrOncoming) {
          if (localFwd < minAvoidDist) {
            minAvoidDist = localFwd;
            blockerLocalRight = localRight;
          }
        } else {
          minFollowDist = Math.min(minFollowDist, localFwd);
        }
      }
    }

    let minPedDist = Infinity;
    if (isPlayerOnFoot) {
      const px = playerPos.x - p.position.x;
      const pz = playerPos.z - p.position.z;
      const localFwd = px * fwdX + pz * fwdZ;
      if (localFwd > 0.5 && localFwd < 9.5) {
        const localRight = Math.abs(px * rightX + pz * rightZ);
        if (localRight < 1.7) {
          minPedDist = Math.min(minPedDist, localFwd);
        }
      }
    }

    // Compute left/right avoidance steering around stopped cars, oncoming cars, or static obstacles
    const leftClearance = Math.min(staticLeft, leftVehClear);
    const rightClearance = Math.min(staticRight, rightVehClear);
    let avoidingObstacle = false;
    let canSteerAround = false;

    if (staticFwd < 8.5) {
      avoidingObstacle = true;
      const avoidDir = leftClearance >= rightClearance ? 1 : -1;
      const strength = ((8.5 - staticFwd) / 8.5) * 0.95;
      yawErr += avoidDir * strength;
      canSteerAround = Math.max(leftClearance, rightClearance) > 5.0;
    }

    if (minAvoidDist < 14.5) {
      avoidingObstacle = true;
      // Prefer steering left (+1) when blocker is centered/right, right (-1) when left,
      // unless that side is blocked by a wall or another vehicle
      let steerDir: 1 | -1 = blockerLocalRight >= -0.25 ? 1 : -1;
      if (steerDir === 1 && leftClearance < 4.5 && rightClearance > leftClearance + 1.2) {
        steerDir = -1;
      } else if (steerDir === -1 && rightClearance < 4.5 && leftClearance > rightClearance + 1.2) {
        steerDir = 1;
      }
      const bestSideClear = steerDir === 1 ? leftClearance : rightClearance;
      canSteerAround = bestSideClear > 4.8;
      const urgency = THREE.MathUtils.clamp((14.5 - minAvoidDist) / 10.5, 0.15, 1.0);
      yawErr += steerDir * urgency * 0.88;
    }

    const steer = THREE.MathUtils.clamp(yawErr / 0.48, -1, 1);

    // 5. Intersection yield check when approaching end of non-roundabout lane
    let shouldYield = false;
    const toNode = this.roadGraph.nodes.get(d.lane.toNodeId);
    if (toNode && !d.lane.isRoundabout && d.yieldTimer < 1.8) {
      const distNode = Math.hypot(toNode.x - p.position.x, toNode.z - p.position.z);
      if (distNode > 5.0 && distNode < 13.0) {
        for (const other of allVehicles) {
          if (other === d.entity) continue;
          const dOther = Math.hypot(
            other.physics.position.x - toNode.x,
            other.physics.position.z - toNode.z,
          );
          if (dOther < 8.5 && other.physics.totalSpeed > 1.2) {
            const dot =
              Math.sin(other.physics.yaw) * fwdX + Math.cos(other.physics.yaw) * fwdZ;
            if (dot < 0.72) {
              shouldYield = true;
              break;
            }
          }
        }
      }
    }
    if (shouldYield) {
      d.yieldTimer += dt;
    } else if (d.yieldTimer > 0) {
      d.yieldTimer = Math.max(0, d.yieldTimer - dt * 2.0);
    }

    // 6. Throttle / Brake & Stuck Reverse Recovery
    const hardStopDist = canSteerAround ? 3.6 : 5.8;
    const effectiveMinAhead = Math.min(minFollowDist, minPedDist, minAvoidDist);
    const blockedCritically =
      minPedDist < 6.0 ||
      minFollowDist < 6.2 ||
      minAvoidDist < hardStopDist ||
      staticFwd < 3.4 ||
      shouldYield;

    if (p.totalSpeed < 0.65 && !shouldYield) {
      d.stuckTimer += dt;
      if (d.stuckTimer > 1.35) {
        d.stuckTimer = 0;
        d.reverseTimer = 0.95;
        // Reverse-turn away from the blocked side toward greater clearance
        const clearerSide = leftClearance >= rightClearance ? 1 : -1;
        d.reverseSteer = -clearerSide * 0.85;
        return {
          throttle: -0.75,
          steer: d.reverseSteer,
          handbrake: false,
        };
      }
    } else if (!shouldYield) {
      d.stuckTimer = Math.max(0, d.stuckTimer - dt * 2.0);
    }

    if (blockedCritically) {
      if (p.forwardSpeed > 1.4) {
        return { throttle: -0.78, steer, handbrake: false };
      }
      return { throttle: 0, steer, handbrake: true };
    }

    const turnFactor = Math.abs(yawErr) > 0.4 ? 0.6 : Math.abs(yawErr) > 0.2 ? 0.8 : 1.0;
    let targetSpeed = d.lane.speedLimit * d.desiredCruiseScale * turnFactor;
    if (avoidingObstacle) {
      targetSpeed = Math.min(targetSpeed, 6.8);
    }
    if (effectiveMinAhead < 14.5) {
      const gapSpeed = ((effectiveMinAhead - hardStopDist) / 9.0) * d.lane.speedLimit;
      targetSpeed = Math.min(targetSpeed, Math.max(3.2, gapSpeed));
    }

    const speedDiff = targetSpeed - p.forwardSpeed;
    const throttle =
      speedDiff > 0.5 ? Math.min(0.8, speedDiff * 0.28) : speedDiff < -1.5 ? -0.45 : 0.14;

    return {
      throttle,
      steer,
      handbrake: false,
    };
  }
}
