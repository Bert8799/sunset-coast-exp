import { clamp } from './math.ts';

export type ColliderKind = 'building' | 'prop' | 'palm' | 'tower' | 'barrier' | 'vehicle';

export interface BoxCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  kind: ColliderKind;
  /** Optional owner handle (prop bodies, cars...). */
  owner?: object;
  /** Disabled colliders stay in the list but are skipped. */
  enabled: boolean;
}

export interface CircleHit {
  hit: boolean;
  x: number;
  z: number;
  nx: number;
  nz: number;
  collider: BoxCollider | null;
}

export interface ResolveOptions {
  /** Collider owner to ignore (e.g. the prop that spawned it). */
  skipOwner?: object;
  /** Collider kinds to ignore (cars ignore destructible props). */
  skipKinds?: ColliderKind[];
}

/**
 * Flat XZ collider world. Everything is axis aligned; a few hundred boxes are
 * cheap enough to scan linearly each frame for the dozen or so movers.
 */
export class ColliderWorld {
  readonly boxes: BoxCollider[] = [];

  add(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    kind: ColliderKind,
    owner?: object,
  ): BoxCollider {
    const box: BoxCollider = { minX, maxX, minZ, maxZ, kind, owner, enabled: true };
    this.boxes.push(box);
    return box;
  }

  addSquare(cx: number, cz: number, half: number, kind: ColliderKind, owner?: object): BoxCollider {
    return this.add(cx - half, cx + half, cz - half, cz + half, kind, owner);
  }

  /**
   * Push a circle out of every overlapping box. Returns the correction plus the
   * dominant surface normal so callers can bounce / kill velocity.
   */
  resolveCircle(x: number, z: number, radius: number, opts: ResolveOptions = {}): CircleHit {
    const { skipOwner, skipKinds } = opts;
    let px = x;
    let pz = z;
    let hit = false;
    let bestNX = 0;
    let bestNZ = 0;
    let bestDepth = 0;
    let bestBox: BoxCollider | null = null;

    for (const box of this.boxes) {
      if (!box.enabled) continue;
      if (skipOwner && box.owner === skipOwner) continue;
      if (skipKinds && skipKinds.includes(box.kind)) continue;
      const nearestX = clamp(px, box.minX, box.maxX);
      const nearestZ = clamp(pz, box.minZ, box.maxZ);
      const dx = px - nearestX;
      const dz = pz - nearestZ;
      const d2 = dx * dx + dz * dz;
      if (d2 > radius * radius) continue;

      let nx: number;
      let nz: number;
      let depth: number;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        nx = dx / d;
        nz = dz / d;
        depth = radius - d;
      } else {
        // Centre is inside the box: exit through the shallowest face.
        const left = px - box.minX;
        const right = box.maxX - px;
        const top = pz - box.minZ;
        const bottom = box.maxZ - pz;
        const m = Math.min(left, right, top, bottom);
        if (m === left) {
          nx = -1;
          nz = 0;
          depth = left + radius;
        } else if (m === right) {
          nx = 1;
          nz = 0;
          depth = right + radius;
        } else if (m === top) {
          nx = 0;
          nz = -1;
          depth = top + radius;
        } else {
          nx = 0;
          nz = 1;
          depth = bottom + radius;
        }
      }

      px += nx * depth;
      pz += nz * depth;
      hit = true;
      if (depth > bestDepth) {
        bestDepth = depth;
        bestNX = nx;
        bestNZ = nz;
        bestBox = box;
      }
    }

    return { hit, x: px, z: pz, nx: bestNX, nz: bestNZ, collider: bestBox };
  }

  /** True when a point sits inside any enabled collider (inflated by `pad`). */
  blocked(x: number, z: number, pad = 0, skipKinds?: ColliderKind[]): boolean {
    for (const box of this.boxes) {
      if (!box.enabled) continue;
      if (skipKinds && skipKinds.includes(box.kind)) continue;
      if (
        x > box.minX - pad &&
        x < box.maxX + pad &&
        z > box.minZ - pad &&
        z < box.maxZ + pad
      ) {
        return true;
      }
    }
    return false;
  }

  /** All boxes whose centre-ish region is within `radius` of the point. */
  near(x: number, z: number, radius: number): BoxCollider[] {
    const out: BoxCollider[] = [];
    for (const box of this.boxes) {
      if (!box.enabled) continue;
      const cx = (box.minX + box.maxX) * 0.5;
      const cz = (box.minZ + box.maxZ) * 0.5;
      if (Math.abs(cx - x) <= radius && Math.abs(cz - z) <= radius) out.push(box);
    }
    return out;
  }
}

/** Ground query: flat city, raised block plinths, water slightly below the sand. */
export function groundHeightAt(x: number, z = 0): number {
  if (x > 104) return -0.3 * Math.min(1, (x - 104) / 6);
  for (const cx of [-54, -18, 18, 54] as const) {
    if (Math.abs(x - cx) > 12) continue;
    for (const cz of [-54, -18, 18, 54] as const) {
      if (Math.abs(z - cz) <= 12) return 0.14;
    }
  }
  return 0;
}
