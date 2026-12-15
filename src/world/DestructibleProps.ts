import * as THREE from 'three';
import { type AssetLoader } from '../core/AssetLoader';
import { type CollisionWorld, type CircleCollider } from '../world/CollisionWorld';
import { type SkidAndSmoke } from '../vehicles/SkidAndSmoke';
import { type VehiclePhysics } from '../vehicles/VehiclePhysics';
import {
  OCEAN_DRIVE_HALF_WIDTH,
  SIDEWALK_Y,
  getGroundHeight,
  getOceanDriveCenterX,
} from '../world/WorldLayout';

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

export interface DestructibleHit {
  prop: DestructibleProp;
  byPlayer: boolean;
}

interface VehicleCandidate {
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
    const westCurb = (z: number): number => getOceanDriveCenterX(z) - OCEAN_DRIVE_HALF_WIDTH - 0.9;
    const eastCurb = (z: number): number => getOceanDriveCenterX(z) + OCEAN_DRIVE_HALF_WIDTH + 0.9;

    const hydrantSpots: Array<[number, number]> = [
      [westCurb(88), 88],
      [westCurb(34), 34],
      [westCurb(-34), -34],
      [westCurb(-88), -88],
      [westCurb(148), 148],
      [westCurb(-148), -148],
      [eastCurb(62), 62],
      [eastCurb(-62), -62],
      [-142, 12],
      [-142, -12],
      [-97.5, 16],
      [-97.5, -16],
      [-178, 12],
      [-178, -12],
    ];

    hydrantSpots.forEach(([x, z], index) => {
      const mesh = hydrantGltf.scene.clone(true);
      const y = SIDEWALK_Y - hydrantEntry.bounds.minY;
      mesh.position.set(x, y, z);
      mesh.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.castShadow = true;
          object.receiveShadow = true;
        }
      });
      items.push({
        id: `hydrant_${index}`,
        kind: 'hydrant',
        mesh,
        intact: true,
        settled: false,
        originX: x,
        originY: y,
        originZ: z,
        x,
        y,
        z,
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

    const crateSpots: Array<[number, number, number]> = [
      [58, -50, 0.3],
      [58, 50, -0.25],
      [24, 70, 0.2],
      [24, 50, -0.4],
      [24, -50, 0.35],
      [24, -70, -0.15],
      [-140, 30, 0.3],
      [-140, -30, -0.2],
      [-96, 30, 0.4],
      [-96, -30, -0.35],
      [-176, 60, 0.2],
      [-176, -60, -0.4],
      [22, 8, 0.15],
      [-22, -8, -0.3],
      [-116, 56, 0.5],
      [-116, -56, -0.1],
    ];

    crateSpots.forEach(([x, z, yaw], index) => {
      const mesh = crateGltf.scene.clone(true);
      const y = getGroundHeight(x, z) - crateEntry.bounds.minY;
      mesh.position.set(x, y, z);
      mesh.rotation.y = yaw;
      mesh.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.castShadow = true;
          object.receiveShadow = true;
        }
      });
      items.push({
        id: `crate_${index}`,
        kind: 'crate',
        mesh,
        intact: true,
        settled: false,
        originX: x,
        originY: y,
        originZ: z,
        x,
        y,
        z,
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
    let resolvedX = x;
    let resolvedZ = z;
    for (const prop of this.items) {
      if (!prop.intact) continue;
      const dx = resolvedX - prop.x;
      const dz = resolvedZ - prop.z;
      const minimum = radius + prop.radius;
      const distanceSq = dx * dx + dz * dz;
      if (distanceSq >= minimum * minimum) continue;
      const distance = Math.max(0.0001, Math.sqrt(distanceSq));
      const push = minimum - distance;
      resolvedX += (dx / distance) * push;
      resolvedZ += (dz / distance) * push;
    }
    return { x: resolvedX, z: resolvedZ };
  }

  public getCircleColliders(): CircleCollider[] {
    return this.items
      .filter((prop) => prop.intact)
      .map((prop) => ({ x: prop.x, z: prop.z, radius: prop.radius }));
  }

  public step(
    dt: number,
    vehicles: readonly VehicleCandidate[],
    collision: CollisionWorld,
    skidAndSmoke: SkidAndSmoke,
    onHit?: (hit: DestructibleHit) => void,
  ): void {
    for (const prop of this.items) {
      if (prop.intact) {
        for (const candidate of vehicles) {
          const physics = candidate.physics;
          if (physics.totalSpeed < 1) continue;
          const forwardX = Math.sin(physics.yaw);
          const forwardZ = Math.cos(physics.yaw);
          const halfSpan = physics.getAxleHalfSpan();
          const hitRadius = physics.getAxleRadius() + prop.radius;
          let hit = false;
          for (const sign of [1, -1] as const) {
            const axleX = physics.position.x + forwardX * halfSpan * sign;
            const axleZ = physics.position.z + forwardZ * halfSpan * sign;
            if (Math.hypot(prop.x - axleX, prop.z - axleZ) < hitRadius) {
              hit = true;
              break;
            }
          }
          if (!hit) continue;

          prop.intact = false;
          const outX = prop.x - physics.position.x;
          const outZ = prop.z - physics.position.z;
          const length = Math.max(0.1, Math.hypot(outX, outZ));
          const speed = physics.totalSpeed;
          prop.vx = physics.velX * 1.15 + (outX / length) * (3.5 + speed * 0.2);
          prop.vz = physics.velZ * 1.15 + (outZ / length) * (3.5 + speed * 0.2);
          prop.vy = 4 + Math.min(5.8, speed * 0.28);
          prop.angX = (Math.random() - 0.5) * 12;
          prop.angY = (Math.random() - 0.5) * 10;
          prop.angZ = (Math.random() - 0.5) * 12;
          const scrub = prop.kind === 'hydrant' ? 0.9 : 0.95;
          physics.velX *= scrub;
          physics.velZ *= scrub;
          if (prop.kind === 'hydrant') {
            prop.geyserTimer = 2.4;
            skidAndSmoke.emitWaterBurst(prop.originX, prop.originY, prop.originZ);
          } else {
            skidAndSmoke.emitImpactDust(prop.x, prop.y, prop.z, 1.0);
          }
          onHit?.({ prop, byPlayer: candidate.isPlayerControlled && speed >= 2.0 });
          break;
        }
        continue;
      }

      if (prop.geyserTimer > 0) {
        prop.geyserTimer -= dt;
        prop.geyserTick += dt;
        if (prop.geyserTick >= 0.14) {
          prop.geyserTick = 0;
          skidAndSmoke.emitWaterBurst(prop.originX, prop.originY, prop.originZ);
        }
      }
      if (prop.settled) continue;

      prop.vy -= 18.5 * dt;
      prop.x += prop.vx * dt;
      prop.y += prop.vy * dt;
      prop.z += prop.vz * dt;
      prop.rotX += prop.angX * dt;
      prop.rotY += prop.angY * dt;
      prop.rotZ += prop.angZ * dt;

      const resolved = collision.resolveHorizontalCircle(prop.x, prop.z, prop.radius);
      if (resolved.collided) {
        prop.vx *= -0.3;
        prop.vz *= -0.3;
        prop.x = resolved.x;
        prop.z = resolved.z;
      }

      const ground = getGroundHeight(prop.x, prop.z) - prop.minY + 0.02;
      if (prop.y <= ground) {
        prop.y = ground;
        if (Math.abs(prop.vy) > 2.2) {
          prop.vy = -prop.vy * 0.32;
          prop.vx *= 0.65;
          prop.vz *= 0.65;
          prop.angX *= 0.6;
          prop.angY *= 0.6;
          prop.angZ *= 0.6;
        } else {
          prop.vy = 0;
          prop.vx *= Math.exp(-7.5 * dt);
          prop.vz *= Math.exp(-7.5 * dt);
          prop.angX *= Math.exp(-8 * dt);
          prop.angY *= Math.exp(-8 * dt);
          prop.angZ *= Math.exp(-8 * dt);
          if (Math.hypot(prop.vx, prop.vz) < 0.12) prop.settled = true;
        }
      }
      prop.mesh.position.set(prop.x, prop.y, prop.z);
      prop.mesh.rotation.set(prop.rotX, prop.rotY, prop.rotZ);
    }
  }
}
