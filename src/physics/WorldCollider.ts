import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { type BuildingCollider } from '../world/ArtDecoBuilder';
import { type BoxCollider, type CircleCollider } from '../world/Landmarks';
import { type SeawallSegment } from '../world/TerrainBuilder';
import {
  OCEAN_BOUNCE_X,
  PARK_Y,
  PLAY_MAX_Z,
  PLAY_MIN_X,
  PLAY_MIN_Z,
  SIDEWALK_Y,
  getGroundHeight,
} from '../world/WorldLayout';

export interface WorldColliderInput {
  buildings: BuildingCollider[];
  seawalls: SeawallSegment[];
  landmarkBoxes: BoxCollider[];
  landmarkCircles: CircleCollider[];
}

export interface HorizontalResolveResult {
  x: number;
  z: number;
  collided: boolean;
}

export class WorldCollider {
  private readonly boxes: BoxCollider[] = [];
  private readonly circles: CircleCollider[] = [];
  private readonly bvh: MeshBVH | null = null;
  private readonly tmpRay = new THREE.Ray();

  constructor(input: WorldColliderInput) {
    const bvhGeos: THREE.BufferGeometry[] = [];

    for (const b of input.buildings) {
      this.boxes.push({ minX: b.minX, maxX: b.maxX, minZ: b.minZ, maxZ: b.maxZ });
      const w = b.maxX - b.minX;
      const d = b.maxZ - b.minZ;
      const geo = new THREE.BoxGeometry(w, b.height, d);
      geo.translate((b.minX + b.maxX) * 0.5, SIDEWALK_Y + b.height * 0.5, (b.minZ + b.maxZ) * 0.5);
      bvhGeos.push(geo.toNonIndexed());
    }

    for (const sw of input.seawalls) {
      this.boxes.push({ minX: sw.minX, maxX: sw.maxX, minZ: sw.minZ, maxZ: sw.maxZ });
      const w = sw.maxX - sw.minX;
      const d = sw.maxZ - sw.minZ;
      const geo = new THREE.BoxGeometry(w, 1.8, d);
      geo.translate((sw.minX + sw.maxX) * 0.5, PARK_Y + 0.1, (sw.minZ + sw.maxZ) * 0.5);
      bvhGeos.push(geo.toNonIndexed());
    }

    for (const lb of input.landmarkBoxes) {
      this.boxes.push(lb);
      const w = lb.maxX - lb.minX;
      const d = lb.maxZ - lb.minZ;
      const geo = new THREE.BoxGeometry(w, 4.0, d);
      geo.translate((lb.minX + lb.maxX) * 0.5, 2.0, (lb.minZ + lb.maxZ) * 0.5);
      bvhGeos.push(geo.toNonIndexed());
    }

    for (const lc of input.landmarkCircles) {
      this.circles.push(lc);
    }

    if (bvhGeos.length > 0) {
      const merged = mergeGeometries(bvhGeos, false);
      this.bvh = new MeshBVH(merged);
    }
  }

  public getGroundHeight(x: number, z: number): number {
    return getGroundHeight(x, z);
  }

  public resolveHorizontalCircle(x: number, z: number, radius: number): HorizontalResolveResult {
    let rx = x;
    let rz = z;
    let collided = false;

    // World outer boundaries (west/north/south walls + east shallow surf pushback)
    if (rx < PLAY_MIN_X + radius) {
      rx = PLAY_MIN_X + radius;
      collided = true;
    }
    if (rx > OCEAN_BOUNCE_X - radius) {
      rx = OCEAN_BOUNCE_X - radius;
      collided = true;
    }
    if (rz < PLAY_MIN_Z + radius) {
      rz = PLAY_MIN_Z + radius;
      collided = true;
    }
    if (rz > PLAY_MAX_Z - radius) {
      rz = PLAY_MAX_Z - radius;
      collided = true;
    }

    // Two solver passes for clean corner sliding
    for (let pass = 0; pass < 2; pass++) {
      for (const box of this.boxes) {
        const closestX = Math.max(box.minX, Math.min(rx, box.maxX));
        const closestZ = Math.max(box.minZ, Math.min(rz, box.maxZ));
        const dx = rx - closestX;
        const dz = rz - closestZ;
        const distSq = dx * dx + dz * dz;

        if (distSq < radius * radius) {
          collided = true;
          if (distSq > 1e-8) {
            const dist = Math.sqrt(distSq);
            const push = radius - dist;
            rx += (dx / dist) * push;
            rz += (dz / dist) * push;
          } else {
            // Center inside AABB: push out along nearest face
            const penLeft = Math.abs(rx - box.minX);
            const penRight = Math.abs(box.maxX - rx);
            const penTop = Math.abs(rz - box.minZ);
            const penBottom = Math.abs(box.maxZ - rz);
            const minPen = Math.min(penLeft, penRight, penTop, penBottom);
            if (minPen === penLeft) rx = box.minX - radius;
            else if (minPen === penRight) rx = box.maxX + radius;
            else if (minPen === penTop) rz = box.minZ - radius;
            else rz = box.maxZ + radius;
          }
        }
      }

      for (const c of this.circles) {
        const dx = rx - c.x;
        const dz = rz - c.z;
        const minDist = radius + c.radius;
        const distSq = dx * dx + dz * dz;
        if (distSq < minDist * minDist) {
          collided = true;
          const dist = Math.max(1e-4, Math.sqrt(distSq));
          const push = minDist - dist;
          rx += (dx / dist) * push;
          rz += (dz / dist) * push;
        }
      }
    }

    return { x: rx, z: rz, collided };
  }

  public raycastObstacle(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    maxDistance: number,
  ): number | null {
    if (!this.bvh) return null;
    this.tmpRay.origin.copy(origin);
    this.tmpRay.direction.copy(direction).normalize();
    const hit = this.bvh.raycastFirst(this.tmpRay, THREE.DoubleSide, 0.1, maxDistance);
    return hit ? hit.distance : null;
  }
}
