import * as THREE from 'three';
import { type AssetLoader } from '../core/AssetLoader';
import { type WorldCollider } from '../physics/WorldCollider';
import { type SkidAndSmoke } from '../vehicles/SkidAndSmoke';
import { type VehiclePhysics } from '../vehicles/VehiclePhysics';
import {
  OCEAN_DRIVE_HALF_WIDTH,
  SIDEWALK_Y,
  getGroundHeight,
  getOceanDriveCenterX,
} from './WorldLayout';

export type DestructibleKind = 'hydrant' | 'crate';

export interface DestructibleProp {
  id: string;
  kind: DestructibleKind;
  mesh: THREE.Object3D;
  intact: boolean;
  settled: boolean;
  originX: number;
  originY: number;
  originZ: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  angX: number;
  angY: number;
  angZ: number;
  radius: number;
  minY: number;
  geyserTimer: number;
  geyserTick: number;
}

export interface VehicleHitCandidate {
  physics: VehiclePhysics;
  isPlayerControlled: boolean;
}

export class DestructibleProps {
  public readonly group = new THREE.Group();
  public readonly items: DestructibleProp[] = [];

  private constructor(items: DestructibleProp[]) {
    this.group.name = 'DestructibleProps';
    for (const item of items) {
      this.group.add(item.mesh);
      this.items.push(item);
    }
  }

  public static async create(assets: AssetLoader): Promise<DestructibleProps> {
    const [hydrantEntry, hydrantGltf, crateEntry, crateGltf] = await Promise.all([
      assets.getModelEntry('prop_hydrant'),
      assets.loadGltfById('prop_hydrant'),
      assets.getModelEntry('prop_crate'),
      assets.loadGltfById('prop_crate'),
    ]);

    const items: DestructibleProp[] = [];

    // Curbside fire hydrants across Ocean Drive, Roundabout approaches, and West District
    const hydrantSpots: readonly [number, number][] = [
      [getOceanDriveCenterX(88) - OCEAN_DRIVE_HALF_WIDTH - 0.85, 88],
      [getOceanDriveCenterX(34) - OCEAN_DRIVE_HALF_WIDTH - 0.85, 34],
      [getOceanDriveCenterX(-34) - OCEAN_DRIVE_HALF_WIDTH - 0.85, -34],
      [getOceanDriveCenterX(-88) - OCEAN_DRIVE_HALF_WIDTH - 0.85, -88],
      [getOceanDriveCenterX(148) - OCEAN_DRIVE_HALF_WIDTH - 0.85, 148],
      [getOceanDriveCenterX(-148) - OCEAN_DRIVE_HALF_WIDTH - 0.85, -148],
      [getOceanDriveCenterX(62) + OCEAN_DRIVE_HALF_WIDTH + 0.85, 62],
      [getOceanDriveCenterX(-62) + OCEAN_DRIVE_HALF_WIDTH + 0.85, -62],
      [-37.8, 12],
      [-37.8, -12],
      [-90.5, 16],
      [-90.5, -16],
      [-150.5, 18],
      [-150.5, -96],
    ];

    hydrantSpots.forEach(([hx, hz], idx) => {
      const mesh = hydrantGltf.scene.clone(true);
      const y = SIDEWALK_Y - hydrantEntry.bounds.minY;
      mesh.position.set(hx, y, hz);
      mesh.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });
      items.push({
        id: `hydrant_${idx}`,
        kind: 'hydrant',
        mesh,
        intact: true,
        settled: false,
        originX: hx,
        originY: y,
        originZ: hz,
        x: hx,
        y,
        z: hz,
        vx: 0,
        vy: 0,
        vz: 0,
        rotX: 0,
        rotY: 0,
        rotZ: 0,
        angX: 0,
        angY: 0,
        angZ: 0,
        radius: hydrantEntry.bounds.width * 0.55,
        minY: hydrantEntry.bounds.minY,
        geyserTimer: 0,
        geyserTick: 0,
      });
    });

    // Wooden crates near alleys, café service curbs, beach kiosks & lifeguard stations
    const crateSpots: readonly [number, number, number][] = [
      [62.0, -51.0, 0.3],
      [62.0, 51.0, -0.25],
      [108.5, 4.5, 0.5],
      [108.5, -121.0, -0.35],
      [108.5, 121.0, 0.25],
      [-25.0, 60.0, 0.15],
      [-25.0, -60.0, -0.2],
      [54.5, 96.0, -0.4],
      [54.5, -96.0, 0.45],
      [-42.0, -35.0, 0.2],
      [-60.0, 56.0, 0.1],
      [-60.0, -56.0, -0.3],
      [-115.0, 56.0, 0.4],
      [-115.0, -56.0, -0.15],
      [-175.0, 56.0, 0.25],
      [getOceanDriveCenterX(80) - OCEAN_DRIVE_HALF_WIDTH - 1.3, 80, 0.12],
    ];

    crateSpots.forEach(([cx, cz, yaw], idx) => {
      const mesh = crateGltf.scene.clone(true);
      const y = getGroundHeight(cx, cz) - crateEntry.bounds.minY;
      mesh.position.set(cx, y, cz);
      mesh.rotation.y = yaw;
      mesh.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });
      items.push({
        id: `crate_${idx}`,
        kind: 'crate',
        mesh,
        intact: true,
        settled: false,
        originX: cx,
        originY: y,
        originZ: cz,
        x: cx,
        y,
        z: cz,
        vx: 0,
        vy: 0,
        vz: 0,
        rotX: 0,
        rotY: yaw,
        rotZ: 0,
        angX: 0,
        angY: 0,
        angZ: 0,
        radius: crateEntry.bounds.width * 0.65,
        minY: crateEntry.bounds.minY,
        geyserTimer: 0,
        geyserTick: 0,
      });
    });

    return new DestructibleProps(items);
  }

  public resolvePlayerCollision(x: number, z: number, radius: number): { x: number; z: number } {
    let rx = x;
    let rz = z;
    for (const p of this.items) {
      if (!p.intact) continue;
      const dx = rx - p.x;
      const dz = rz - p.z;
      const minDist = radius + p.radius;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist) {
        const dist = Math.max(1e-4, Math.sqrt(distSq));
        const push = minDist - dist;
        rx += (dx / dist) * push;
        rz += (dz / dist) * push;
      }
    }
    return { x: rx, z: rz };
  }

  public getIntactCount(): number {
    let count = 0;
    for (const p of this.items) {
      if (p.intact) count++;
    }
    return count;
  }

  public step(
    dt: number,
    vehicles: readonly VehicleHitCandidate[],
    collider: WorldCollider,
    skidAndSmoke: SkidAndSmoke,
    onPropHit?: (prop: DestructibleProp, byPlayer: boolean) => void,
  ): void {
    for (const p of this.items) {
      if (p.intact) {
        for (const vc of vehicles) {
          const v = vc.physics;
          if (v.totalSpeed < 1.0) continue;
          const fwdX = Math.sin(v.yaw);
          const fwdZ = Math.cos(v.yaw);
          const halfSpan = v.getAxleHalfSpan();
          const hitRadius = v.getAxleRadius() + p.radius;

          let hit = false;
          for (const sign of [1, -1] as const) {
            const ax = v.position.x + fwdX * halfSpan * sign;
            const az = v.position.z + fwdZ * halfSpan * sign;
            if (Math.hypot(p.x - ax, p.z - az) < hitRadius) {
              hit = true;
              break;
            }
          }
          if (!hit) continue;

          p.intact = false;
          const outX = p.x - v.position.x;
          const outZ = p.z - v.position.z;
          const outLen = Math.max(0.1, Math.hypot(outX, outZ));
          const speed = v.totalSpeed;

          p.vx = v.velX * 1.18 + (outX / outLen) * (3.6 + speed * 0.22);
          p.vz = v.velZ * 1.18 + (outZ / outLen) * (3.6 + speed * 0.22);
          p.vy = 4.0 + Math.min(5.8, speed * 0.28);
          p.angX = (Math.random() - 0.5) * 12;
          p.angY = (Math.random() - 0.5) * 10;
          p.angZ = (Math.random() - 0.5) * 12;

          const scrub = p.kind === 'hydrant' ? 0.9 : 0.95;
          v.velX *= scrub;
          v.velZ *= scrub;

          if (p.kind === 'hydrant') {
            p.geyserTimer = 2.6;
            skidAndSmoke.emitWaterBurst(p.originX, p.originY, p.originZ);
          } else {
            skidAndSmoke.emitImpactDust(p.x, p.y, p.z, 1.05);
          }

          onPropHit?.(p, vc.isPlayerControlled);
          break;
        }
        continue;
      }

      if (p.geyserTimer > 0) {
        p.geyserTimer -= dt;
        p.geyserTick += dt;
        if (p.geyserTick >= 0.13) {
          p.geyserTick = 0;
          skidAndSmoke.emitWaterBurst(p.originX, p.originY, p.originZ);
        }
      }

      if (p.settled) continue;

      p.vy -= 18.5 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rotX += p.angX * dt;
      p.rotY += p.angY * dt;
      p.rotZ += p.angZ * dt;

      const resolved = collider.resolveHorizontalCircle(p.x, p.z, p.radius);
      if (resolved.collided) {
        p.vx *= -0.35;
        p.vz *= -0.35;
        p.x = resolved.x;
        p.z = resolved.z;
      }

      const groundY = getGroundHeight(p.x, p.z) - p.minY + 0.15;
      if (p.y <= groundY) {
        p.y = groundY;
        if (Math.abs(p.vy) > 2.2) {
          p.vy = -p.vy * 0.34;
          p.vx *= 0.65;
          p.vz *= 0.65;
          p.angX *= 0.6;
          p.angY *= 0.6;
          p.angZ *= 0.6;
        } else {
          p.vy = 0;
          p.vx *= Math.exp(-7.5 * dt);
          p.vz *= Math.exp(-7.5 * dt);
          p.angX *= Math.exp(-8.0 * dt);
          p.angY *= Math.exp(-8.0 * dt);
          p.angZ *= Math.exp(-8.0 * dt);
          if (Math.hypot(p.vx, p.vz) < 0.12) {
            p.settled = true;
          }
        }
      }

      p.mesh.position.set(p.x, p.y, p.z);
      p.mesh.rotation.set(p.rotX, p.rotY, p.rotZ);
    }
  }
}
