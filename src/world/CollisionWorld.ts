import * as THREE from 'three';
import {
  OCEAN_Y,
  PLAY_MAX_X,
  PLAY_MAX_Z,
  PLAY_MIN_X,
  PLAY_MIN_Z,
  RAMP_START_X,
  getGroundHeight,
} from './WorldLayout';

export interface BoxCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface CircleCollider {
  x: number;
  z: number;
  radius: number;
}

export interface SolidCollider extends BoxCollider {
  minY: number;
  maxY: number;
}

export interface OrientedBoxCollider {
  x: number;
  z: number;
  halfWidth: number;
  halfLength: number;
  yaw: number;
  minY: number;
  maxY: number;
  ownerId?: string;
}

export interface CollisionInput {
  boxes: BoxCollider[];
  circles: CircleCollider[];
  solids: SolidCollider[];
  orientedBoxes?: OrientedBoxCollider[];
}

export interface ResolvedPosition {
  ownerId?: string;
  x: number;
  z: number;
  collided: boolean;
}

export class CollisionWorld {
  private readonly boxes: BoxCollider[];
  private readonly circles: CircleCollider[];
  private readonly solids: SolidCollider[];
  private readonly orientedBoxes: OrientedBoxCollider[];
  private dynamicOrientedBoxes: OrientedBoxCollider[] = [];

  constructor(input: CollisionInput) {
    this.boxes = input.boxes;
    this.circles = input.circles;
    this.solids = input.solids;
    this.orientedBoxes = input.orientedBoxes ?? [];
  }

  public setDynamicOrientedBoxes(boxes: OrientedBoxCollider[]): void {
    this.dynamicOrientedBoxes = boxes;
  }

  public getGroundHeight(x: number, z: number): number {
    return getGroundHeight(x, z);
  }

  public resolveHorizontalCircle(
    x: number,
    z: number,
    radius: number,
    ignoreOwnerId?: string,
    blockBeach = false,
  ): ResolvedPosition {
    let resolvedX = x;
    let resolvedZ = z;
    let collided = false;
    let ownerId: string | undefined;

    const maxX = blockBeach ? Math.min(PLAY_MAX_X, RAMP_START_X - 1.5) : PLAY_MAX_X;
    if (resolvedX < PLAY_MIN_X + radius) {
      resolvedX = PLAY_MIN_X + radius;
      collided = true;
    }
    if (resolvedX > maxX - radius) {
      resolvedX = maxX - radius;
      collided = true;
    }
    if (resolvedZ < PLAY_MIN_Z + radius) {
      resolvedZ = PLAY_MIN_Z + radius;
      collided = true;
    }
    if (resolvedZ > PLAY_MAX_Z - radius) {
      resolvedZ = PLAY_MAX_Z - radius;
      collided = true;
    }

    for (let pass = 0; pass < 2; pass++) {
      for (const box of this.boxes) {
        const closestX = Math.max(box.minX, Math.min(resolvedX, box.maxX));
        const closestZ = Math.max(box.minZ, Math.min(resolvedZ, box.maxZ));
        const dx = resolvedX - closestX;
        const dz = resolvedZ - closestZ;
        const distanceSq = dx * dx + dz * dz;
        if (distanceSq >= radius * radius) continue;

        collided = true;
        if (distanceSq > 1e-8) {
          const distance = Math.sqrt(distanceSq);
          const push = radius - distance;
          resolvedX += (dx / distance) * push;
          resolvedZ += (dz / distance) * push;
        } else {
          const left = Math.abs(resolvedX - box.minX);
          const right = Math.abs(box.maxX - resolvedX);
          const north = Math.abs(resolvedZ - box.minZ);
          const south = Math.abs(box.maxZ - resolvedZ);
          const minimum = Math.min(left, right, north, south);
          if (minimum === left) resolvedX = box.minX - radius;
          else if (minimum === right) resolvedX = box.maxX + radius;
          else if (minimum === north) resolvedZ = box.minZ - radius;
          else resolvedZ = box.maxZ + radius;
        }
      }

      for (const orientedSet of [this.orientedBoxes, this.dynamicOrientedBoxes]) {
        for (const box of orientedSet) {
          if (ignoreOwnerId && box.ownerId === ignoreOwnerId) continue;
          const dx = resolvedX - box.x;
          const dz = resolvedZ - box.z;
          const cos = Math.cos(box.yaw);
          const sin = Math.sin(box.yaw);
          let localX = dx * cos - dz * sin;
          let localZ = dx * sin + dz * cos;

          const closestX = Math.max(-box.halfWidth, Math.min(localX, box.halfWidth));
          const closestZ = Math.max(-box.halfLength, Math.min(localZ, box.halfLength));
          const offsetX = localX - closestX;
          const offsetZ = localZ - closestZ;
          const distanceSq = offsetX * offsetX + offsetZ * offsetZ;
          if (distanceSq >= radius * radius) continue;

          collided = true;
          ownerId = box.ownerId ?? ownerId;
          if (distanceSq > 1e-8) {
            const distance = Math.sqrt(distanceSq);
            localX = closestX + (offsetX / distance) * radius;
            localZ = closestZ + (offsetZ / distance) * radius;
          } else if (box.halfWidth - Math.abs(localX) < box.halfLength - Math.abs(localZ)) {
            localX = (localX >= 0 ? 1 : -1) * (box.halfWidth + radius);
          } else {
            localZ = (localZ >= 0 ? 1 : -1) * (box.halfLength + radius);
          }

          resolvedX = box.x + localX * cos + localZ * sin;
          resolvedZ = box.z - localX * sin + localZ * cos;
        }
      }

      for (const circle of this.circles) {
        const dx = resolvedX - circle.x;
        const dz = resolvedZ - circle.z;
        const minimumDistance = radius + circle.radius;
        const distanceSq = dx * dx + dz * dz;
        if (distanceSq >= minimumDistance * minimumDistance) continue;

        collided = true;
        const distance = Math.max(0.0001, Math.sqrt(distanceSq));
        const push = minimumDistance - distance;
        resolvedX += (dx / distance) * push;
        resolvedZ += (dz / distance) * push;
      }
    }

    return { x: resolvedX, z: resolvedZ, collided, ownerId };
  }

  public raycastCamera(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    maxDistance: number,
    ignoreOwnerId?: string,
    hitInfo?: { ownerId?: string },
    ignoreOwnerId2?: string,
  ): number | null {
    if (hitInfo) hitInfo.ownerId = undefined;
    const dirX = direction.x;
    const dirY = direction.y;
    const dirZ = direction.z;
    let nearest: number | null = null;

    for (const solid of this.solids) {
      const hit = this.rayBox(origin, dirX, dirY, dirZ, solid, maxDistance);
      if (hit === null) continue;
      if (nearest === null || hit < nearest) nearest = hit;
    }

    for (const orientedSet of [this.orientedBoxes, this.dynamicOrientedBoxes]) {
      for (const box of orientedSet) {
        if (ignoreOwnerId && box.ownerId === ignoreOwnerId) continue;
        if (ignoreOwnerId2 && box.ownerId === ignoreOwnerId2) continue;
        const hit = this.rayOrientedBox(origin, dirX, dirY, dirZ, box, maxDistance);
        if (hit === null) continue;
        if (nearest === null || hit < nearest) {
          nearest = hit;
          if (hitInfo) hitInfo.ownerId = box.ownerId;
        }
      }
    }

    return nearest;
  }

  public terrainFloorAt(x: number, z: number): number {
    return Math.max(OCEAN_Y, getGroundHeight(x, z));
  }

  /**
   * Returns a normalized horizontal direction deflected smoothly around nearby
   * static/dynamic obstacles (tree trunks, benches, kiosks, vehicles).
   */
  public steerAroundObstacles(
    x: number,
    z: number,
    dirX: number,
    dirZ: number,
    radius: number,
    preferredSign: 1 | -1,
  ): { x: number; z: number; blocked: boolean } {
    const lookAhead = 3.0;
    const rightX = -dirZ;
    const rightZ = dirX;
    let nearestForward = lookAhead;
    let nearestLateral = 0;
    let nearestClear = 0;
    let found = false;

    const consider = (obsX: number, obsZ: number, obsRadius: number): void => {
      const dx = obsX - x;
      const dz = obsZ - z;
      const forward = dx * dirX + dz * dirZ;
      if (forward <= -0.2 || forward >= nearestForward) return;
      const lateral = dx * rightX + dz * rightZ;
      const clearance = obsRadius + radius + 0.5;
      if (Math.abs(lateral) < clearance) {
        nearestForward = forward;
        nearestLateral = lateral;
        nearestClear = clearance;
        found = true;
      }
    };

    for (const circle of this.circles) {
      if (circle.radius <= 0.01) continue;
      consider(circle.x, circle.z, circle.radius);
    }
    for (const box of this.boxes) {
      const cx = (box.minX + box.maxX) * 0.5;
      const cz = (box.minZ + box.maxZ) * 0.5;
      if (Math.abs(cx - x) > 8 && Math.abs(cz - z) > 8) continue;
      const closestX = Math.max(box.minX, Math.min(x + dirX * 1.1, box.maxX));
      const closestZ = Math.max(box.minZ, Math.min(z + dirZ * 1.1, box.maxZ));
      consider(closestX, closestZ, 0.25);
    }
    for (const ob of this.dynamicOrientedBoxes) {
      consider(ob.x, ob.z, Math.max(ob.halfWidth, ob.halfLength));
    }

    if (!found) {
      return { x: dirX, z: dirZ, blocked: false };
    }

    const avoidSign =
      Math.abs(nearestLateral) > 0.12 ? (nearestLateral >= 0 ? -1 : 1) : preferredSign;
    const urgency = 1 - Math.max(0, nearestForward) / lookAhead;
    const sideWeight = (0.75 + urgency * 1.45) * (1 + Math.min(1, nearestClear * 0.25));
    const sx = dirX * (1 - urgency * 0.55) + rightX * avoidSign * sideWeight;
    const sz = dirZ * (1 - urgency * 0.55) + rightZ * avoidSign * sideWeight;
    const len = Math.max(1e-4, Math.hypot(sx, sz));
    return { x: sx / len, z: sz / len, blocked: true };
  }

  private rayOrientedBox(
    origin: THREE.Vector3,
    dirX: number,
    dirY: number,
    dirZ: number,
    box: OrientedBoxCollider,
    maxDistance: number,
  ): number | null {
    const cos = Math.cos(box.yaw);
    const sin = Math.sin(box.yaw);
    const dx = origin.x - box.x;
    const dz = origin.z - box.z;

    const localOriginX = dx * cos - dz * sin;
    const localOriginZ = dx * sin + dz * cos;
    const localDirX = dirX * cos - dirZ * sin;
    const localDirZ = dirX * sin + dirZ * cos;

    let tMin = 0;
    let tMax = maxDistance;

    const axis = (
      originValue: number,
      directionValue: number,
      minValue: number,
      maxValue: number,
    ): boolean => {
      if (Math.abs(directionValue) < 1e-7) {
        return originValue >= minValue && originValue <= maxValue;
      }
      const inverse = 1 / directionValue;
      let t1 = (minValue - originValue) * inverse;
      let t2 = (maxValue - originValue) * inverse;
      if (t1 > t2) {
        const swap = t1;
        t1 = t2;
        t2 = swap;
      }
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      return tMin <= tMax;
    };

    if (!axis(localOriginX, localDirX, -box.halfWidth, box.halfWidth)) return null;
    if (!axis(origin.y, dirY, box.minY, box.maxY)) return null;
    if (!axis(localOriginZ, localDirZ, -box.halfLength, box.halfLength)) return null;
    if (tMin < 0 || tMin > maxDistance) return null;
    return tMin;
  }

  private rayBox(
    origin: THREE.Vector3,
    dirX: number,
    dirY: number,
    dirZ: number,
    box: SolidCollider,
    maxDistance: number,
  ): number | null {
    let tMin = 0;
    let tMax = maxDistance;

    const axis = (
      originValue: number,
      directionValue: number,
      minValue: number,
      maxValue: number,
    ): boolean => {
      if (Math.abs(directionValue) < 1e-7) {
        return originValue >= minValue && originValue <= maxValue;
      }
      const inverse = 1 / directionValue;
      let t1 = (minValue - originValue) * inverse;
      let t2 = (maxValue - originValue) * inverse;
      if (t1 > t2) {
        const swap = t1;
        t1 = t2;
        t2 = swap;
      }
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      return tMin <= tMax;
    };

    if (!axis(origin.x, dirX, box.minX, box.maxX)) return null;
    if (!axis(origin.y, dirY, box.minY, box.maxY)) return null;
    if (!axis(origin.z, dirZ, box.minZ, box.maxZ)) return null;
    if (tMin < 0 || tMin > maxDistance) return null;
    return tMin;
  }
}
