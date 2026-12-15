import * as THREE from 'three';
import { type CollisionWorld } from '../world/CollisionWorld';
import { type VehicleEntity } from '../vehicles/InteractionController';
import { type VehicleTypeId } from '../vehicles/VehicleCatalog';
import { type VehicleControlInput } from '../vehicles/VehiclePhysics';
import { type RoadGraph, type RoadLane } from './RoadGraph';
import { getOceanDriveEdges } from '../world/WorldLayout';

export interface TrafficSpawnEntry {
  typeId: VehicleTypeId;
  x: number;
  z: number;
  yaw: number;
  paintHex: string;
  shirtHex: string;
  lane: RoadLane;
  waypointIndex: number;
}

interface TrafficDriver {
  entity: VehicleEntity;
  lane: RoadLane;
  waypointIndex: number;
  shirtHex: string;
  cruiseScale: number;
  yieldTimer: number;
  stuckTimer: number;
  stuckCount: number;
  reverseTimer: number;
  reverseSteer: number;
}

const TRAFFIC_COUNT = 14;
const PAINTS = ['#f6f1e7', '#a8d8c9', '#ef9b86', '#ffd166', '#38bdf8', '#f4dc8d', '#c084fc', '#e07a5f'];
const SHIRTS = ['#ffd166', '#38bdf8', '#a8d8c9', '#ef9b86', '#c084fc', '#34d399'];

function shortestAngleDifference(from: number, to: number): number {
  let difference = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (difference < -Math.PI) difference += Math.PI * 2;
  return difference;
}

function laneSample(lane: RoadLane): { x: number; z: number; yaw: number; index: number } {
  const points = lane.points;
  const target = lane.length * 0.5;
  let accumulated = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const segment = Math.hypot(b.x - a.x, b.z - a.z);
    if (accumulated + segment >= target || i === points.length - 2) {
      const t = Math.max(0, Math.min(1, (target - accumulated) / Math.max(1e-4, segment)));
      return {
        x: a.x + (b.x - a.x) * t,
        z: a.z + (b.z - a.z) * t,
        yaw: Math.atan2(b.x - a.x, b.z - a.z),
        index: Math.min(points.length - 1, i + 1),
      };
    }
    accumulated += segment;
  }
  const p = points[0]!;
  return { x: p.x, z: p.z, yaw: 0, index: 0 };
}

export class TrafficManager {
  private readonly graph: RoadGraph;
  private readonly drivers: TrafficDriver[] = [];
  private readonly byEntity = new Map<VehicleEntity, TrafficDriver>();
  private readonly origin = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();

  constructor(graph: RoadGraph) {
    this.graph = graph;
  }

  public generateSpawns(avoid: readonly { x: number; z: number }[]): TrafficSpawnEntry[] {
    const candidates = this.graph.laneList.filter(
      (lane) =>
        !lane.isRoundabout &&
        !lane.id.startsWith('ramp_') &&
        lane.length > 32 &&
        lane.points.length >= 2,
    );
    const intersections = [...this.graph.nodes.values()].filter((node) => node.isIntersection);
    const entries: TrafficSpawnEntry[] = [];
    const types: VehicleTypeId[] = ['car_sedan', 'car_sedan', 'car_suv', 'car_sedan', 'car_suv', 'car_sport'];

    for (let attempt = 0; attempt < candidates.length * 5 && entries.length < TRAFFIC_COUNT; attempt++) {
      const lane = candidates[(attempt * 5 + 2) % candidates.length]!;
      const sample = laneSample(lane);
      if (Math.hypot(sample.x, sample.z) < 40) continue;
      if (intersections.some((node) => Math.hypot(node.x - sample.x, node.z - sample.z) < 17)) continue;
      if (entries.some((entry) => Math.hypot(entry.x - sample.x, entry.z - sample.z) < 23)) continue;
      if (avoid.some((point) => Math.hypot(point.x - sample.x, point.z - sample.z) < 15)) continue;
      const index = entries.length;
      entries.push({
        typeId: types[index % types.length]!,
        x: sample.x,
        z: sample.z,
        yaw: sample.yaw,
        paintHex: PAINTS[index % PAINTS.length]!,
        shirtHex: SHIRTS[index % SHIRTS.length]!,
        lane,
        waypointIndex: sample.index,
      });
    }
    return entries;
  }

  public register(entity: VehicleEntity, spawn: TrafficSpawnEntry): void {
    entity.driverMode = 'traffic';
    const driver: TrafficDriver = {
      entity,
      lane: spawn.lane,
      waypointIndex: spawn.waypointIndex,
      shirtHex: spawn.shirtHex,
      cruiseScale: 0.82 + Math.random() * 0.2,
      yieldTimer: 0,
      stuckTimer: 0,
      stuckCount: 0,
      reverseTimer: 0,
      reverseSteer: 0.8,
    };
    this.drivers.push(driver);
    this.byEntity.set(entity, driver);
  }

  public releaseCarjacked(entity: VehicleEntity): { shirtHex: string } {
    const driver = this.byEntity.get(entity);
    const shirtHex = driver?.shirtHex ?? '#ffd166';
    if (driver) {
      this.byEntity.delete(entity);
      const index = this.drivers.indexOf(driver);
      if (index >= 0) this.drivers.splice(index, 1);
    }
    return { shirtHex };
  }

  public replace(entity: VehicleEntity, vehicles: VehicleEntity[], focus: THREE.Vector3): boolean {
    const avoid = vehicles.filter(v => v.driverMode !== 'pool' && v.driverMode !== 'removed')
      .map(v => v.physics.position);
    const spawn = this.generateSpawns(avoid).find(s => Math.hypot(s.x - focus.x, s.z - focus.z) > 85);
    if (!spawn) return false;
    entity.physics.position.set(spawn.x, 0, spawn.z);
    entity.physics.yaw = spawn.yaw;
    entity.durability.reset();
    this.register(entity, spawn);
    return true;
  }

  public getActiveCount(): number {
    return this.drivers.length;
  }

  public getVehiclesDebug(): Array<{ x: number; z: number; laneId: string; isBeachRamp: boolean }> {
    return this.drivers.map((d) => ({
      x: d.entity.physics.position.x,
      z: d.entity.physics.position.z,
      laneId: d.lane.id,
      isBeachRamp: d.lane.isBeachRamp,
    }));
  }

  public update(
    dt: number,
    allVehicles: readonly VehicleEntity[],
    playerPosition: { x: number; z: number },
    playerOnFoot: boolean,
    collision: CollisionWorld,
    twilightFactor: number,
    refreshBoxes?: () => void,
  ): void {
    const step = Math.min(dt, 0.05);
    for (const driver of this.drivers) {
      if (!driver.entity.durability.points || driver.entity.driverMode !== 'traffic') continue;
      driver.entity.visuals.lightsOn = twilightFactor >= 0.35;
      const control = this.computeControl(
        driver,
        step,
        allVehicles,
        playerPosition,
        playerOnFoot,
        collision,
      );
      driver.entity.physics.step(step, control, collision, driver.entity.id, true);
      refreshBoxes?.();
      const distSq =
        (driver.entity.physics.position.x - playerPosition.x) ** 2 +
        (driver.entity.physics.position.z - playerPosition.z) ** 2;
      const visible = distSq < 155 * 155;
      driver.entity.visuals.root.visible = visible;
      driver.entity.visuals.shadow.visible = visible;
      if (visible) {
        driver.entity.visuals.sync(driver.entity.physics, step, twilightFactor);
      }
    }
  }

  private castRay(
    x: number,
    z: number,
    yaw: number,
    distance: number,
    collision: CollisionWorld,
    ownerId: string,
  ): number {
    this.origin.set(x, 1.35, z);
    this.direction.set(Math.sin(yaw), 0, Math.cos(yaw));
    return collision.raycastCamera(this.origin, this.direction, distance, ownerId) ?? distance;
  }

  private computeControl(
    driver: TrafficDriver,
    dt: number,
    allVehicles: readonly VehicleEntity[],
    playerPosition: { x: number; z: number },
    playerOnFoot: boolean,
    collision: CollisionWorld,
  ): VehicleControlInput {
    const physics = driver.entity.physics;
    let target = driver.lane.points[driver.waypointIndex] ?? driver.lane.points[driver.lane.points.length - 1]!;
    if (Math.hypot(target.x - physics.position.x, target.z - physics.position.z) < 5.5) {
      if (driver.waypointIndex < driver.lane.points.length - 1) {
        driver.waypointIndex++;
      } else {
        const choices = this.graph.getNextLaneChoices(driver.lane);
        if (choices.length > 0) {
          driver.lane = choices[Math.floor(Math.random() * choices.length)]!;
          driver.waypointIndex = Math.min(1, driver.lane.points.length - 1);
        }
      }
      target = driver.lane.points[driver.waypointIndex] ?? driver.lane.points[driver.lane.points.length - 1]!;
    }

    if (driver.reverseTimer > 0) {
      driver.reverseTimer -= dt;
      return { throttle: -0.7, steer: driver.reverseSteer, handbrake: false };
    }

    const desiredYaw = Math.atan2(target.x - physics.position.x, target.z - physics.position.z);
    let yawError = shortestAngleDifference(physics.yaw, desiredYaw);
    const forwardX = Math.sin(physics.yaw);
    const forwardZ = Math.cos(physics.yaw);
    const rightX = -Math.cos(physics.yaw);
    const rightZ = Math.sin(physics.yaw);

    const whisker = 10.5;
    const staticForward = this.castRay(physics.position.x, physics.position.z, physics.yaw, whisker, collision, driver.entity.id);
    const staticLeft = this.castRay(physics.position.x, physics.position.z, physics.yaw + 0.4, whisker, collision, driver.entity.id);
    const staticRight = this.castRay(physics.position.x, physics.position.z, physics.yaw - 0.4, whisker, collision, driver.entity.id);

    let followDistance = Infinity;
    let avoidDistance = Infinity;
    let blockerRight = 0;
    let minPedestrianDistance = Infinity;

    for (const other of allVehicles) {
      if (other === driver.entity || other.driverMode === 'pool' || other.driverMode === 'removed') continue;
      const dx = other.physics.position.x - physics.position.x;
      const dz = other.physics.position.z - physics.position.z;
      const localForward = dx * forwardX + dz * forwardZ;
      const localRight = dx * rightX + dz * rightZ;
      if (localForward < -0.5 || localForward > 19) continue;
      if (localForward > 0.3 && Math.abs(localRight) < 2.55) {
        const headingDot =
          Math.sin(other.physics.yaw) * forwardX + Math.cos(other.physics.yaw) * forwardZ;
        if (other.physics.totalSpeed < 2.3 || headingDot < -0.45) {
          if (localForward < avoidDistance) {
            avoidDistance = localForward;
            blockerRight = localRight;
          }
        } else {
          followDistance = Math.min(followDistance, localForward);
        }
      }
      if (
        other.driverMode === 'police' &&
        other.visuals.lightbarActive &&
        localForward > 0 &&
        localForward < 14 &&
        Math.abs(localRight) < 5.5
      ) {
        avoidDistance = Math.min(avoidDistance, localForward);
        blockerRight = localRight;
      }
    }

    if (playerOnFoot) {
      const dx = playerPosition.x - physics.position.x;
      const dz = playerPosition.z - physics.position.z;
      const localForward = dx * forwardX + dz * forwardZ;
      if (localForward > 0.5 && localForward < 9.5 && Math.abs(dx * rightX + dz * rightZ) < 1.7) {
        minPedestrianDistance = localForward;
      }
    }

    if (avoidDistance < 13.5) {
      const steerDirection = blockerRight >= -0.2 ? 1 : -1;
      yawError += steerDirection * (13.5 - avoidDistance) / 12;
    }
    if (staticForward < 8.0) {
      const steerDirection = staticLeft >= staticRight ? 1 : -1;
      yawError += steerDirection * ((8 - staticForward) / 8) * 0.9;
    }

    // Keep civilian traffic off the east promenade/park/beach ramps.
    const oceanEast = getOceanDriveEdges(physics.position.z).east;
    if (physics.position.x > oceanEast + 0.5) {
      const westYaw = -Math.PI * 0.5;
      const backToRoadError = shortestAngleDifference(physics.yaw, westYaw);
      yawError = THREE.MathUtils.lerp(yawError, backToRoadError, 0.65);
    }

    let shouldYield = false;
    const endNode = this.graph.nodes.get(driver.lane.toNodeId);
    if (endNode && !driver.lane.isRoundabout && driver.yieldTimer < 1.8) {
      const nodeDistance = Math.hypot(endNode.x - physics.position.x, endNode.z - physics.position.z);
      if (nodeDistance > 5 && nodeDistance < 13) {
        for (const other of allVehicles) {
          if (other === driver.entity || other.driverMode === 'pool' || other.driverMode === 'removed') continue;
          if (
            Math.hypot(other.physics.position.x - endNode.x, other.physics.position.z - endNode.z) < 8 &&
            other.physics.totalSpeed > 1.2
          ) {
            shouldYield = true;
            break;
          }
        }
      }
    }
    if (shouldYield) driver.yieldTimer += dt;
    else driver.yieldTimer = Math.max(0, driver.yieldTimer - dt * 2);

    if (physics.totalSpeed < 0.65 && !shouldYield) {
      driver.stuckTimer += dt;
      if (driver.stuckTimer > 1.4) {
        driver.stuckTimer = 0;
        driver.stuckCount = Math.min(5, driver.stuckCount + 1);
        driver.reverseTimer = driver.stuckCount >= 3 ? 1.75 : 1.1;
        driver.reverseSteer = staticLeft >= staticRight ? -0.85 : 0.85;
        if (driver.stuckCount >= 3) {
          const choices = this.graph.getNextLaneChoices(driver.lane);
          if (choices.length > 0) {
            driver.lane = choices[Math.floor(Math.random() * choices.length)]!;
            driver.waypointIndex = Math.min(1, driver.lane.points.length - 1);
          }
        }
        return { throttle: -0.72, steer: driver.reverseSteer, handbrake: false };
      }
    } else if (!shouldYield) {
      driver.stuckTimer = Math.max(0, driver.stuckTimer - dt * 2);
      if (physics.totalSpeed > 2.5) driver.stuckCount = Math.max(0, driver.stuckCount - dt * 1.5);
    }

    const hardStop = avoidDistance < 6.6 || followDistance < 6.8 ||
      minPedestrianDistance < 6.5 || staticForward < 3.4 || shouldYield;
    const steer = THREE.MathUtils.clamp(yawError / 0.5, -1, 1);
    if (hardStop) {
      if (physics.forwardSpeed > 1.2) return { throttle: -0.82, steer, handbrake: false };
      return { throttle: 0, steer, handbrake: true };
    }

    let targetSpeed = driver.lane.speedLimit * driver.cruiseScale;
    if (Math.abs(yawError) > 0.4) targetSpeed *= 0.62;
    if (avoidDistance < 16) targetSpeed = Math.min(targetSpeed, Math.max(2.4, (avoidDistance - 6.6) * 0.95));
    if (followDistance < 18) {
      targetSpeed = Math.min(targetSpeed, Math.max(2.2, (followDistance - 6.8) * 0.85));
    }
    if (minPedestrianDistance < 11) {
      targetSpeed = Math.min(targetSpeed, Math.max(1.8, (minPedestrianDistance - 5.8) * 0.9));
    }
    const difference = targetSpeed - physics.forwardSpeed;
    const throttle = difference > 0.5 ? Math.min(0.8, difference * 0.3) : difference < -1.4 ? -0.42 : 0.15;
    return { throttle, steer, handbrake: false };
  }
}
