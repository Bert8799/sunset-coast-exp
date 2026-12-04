import * as THREE from 'three';
import type { PlayerAnim, VehicleAccess, VehicleThreat, WorldQuery } from '../types/protocol';
import type { AssetLibrary } from '../world/AssetLibrary';
import { createRng, dampFactor, angleDelta, clamp } from '../world/math';
import { contactShadowTexture } from '../render/proceduralTextures';
import { PedEntity } from '../entities/PedEntity';

interface PedSpawn {
  x: number;
  z: number;
  minZ: number;
  maxZ: number;
}

interface PedRuntime {
  entity: PedEntity;
  x: number;
  z: number;
  yaw: number;
  speed: number;
  targetX: number;
  targetZ: number;
  panicTimer: number;
  panicX: number;
  panicZ: number;
  direction: 1 | -1;
  stride: number;
}

const SHIRT_COLORS = [
  0xf4f1e7, 0x7fd4c8, 0xf6b3a2, 0xf4d06f, 0x9cc8f0, 0xe8a7d2, 0xa8d8a0,
  0xffd9a0, 0x8db9e8, 0xf5a7a7,
];

const PED_SPAWNS: PedSpawn[] = [
  { x: -5.0, z: -26, minZ: -34, maxZ: -18 },
  { x: -5.1, z: -12, minZ: -20, maxZ: -4 },
  { x: -5.0, z: 8, minZ: 4, maxZ: 16 },
  { x: -5.2, z: 15, minZ: 8, maxZ: 24 },
  { x: -5.0, z: 28, minZ: 20, maxZ: 36 },
  { x: -4.8, z: 41, minZ: 34, maxZ: 49 },
  { x: 13.1, z: -20, minZ: -28, maxZ: -12 },
  { x: 13.2, z: -5, minZ: -12, maxZ: 2 },
  { x: 13.0, z: 8, minZ: 2, maxZ: 16 },
  { x: 13.3, z: 21, minZ: 15, maxZ: 29 },
  { x: 13.1, z: 35, minZ: 28, maxZ: 43 },
  { x: 13.2, z: 50, minZ: 44, maxZ: 58 },
  { x: 20.1, z: -16, minZ: -24, maxZ: -8 },
  { x: 20.0, z: 18, minZ: 10, maxZ: 27 },
  { x: -5.0, z: -41, minZ: -49, maxZ: -33 },
];

const NON_BLOCKING = new Set(['prop_hydrant', 'prop_crate', 'umbrella']);
const PED_RADIUS = 0.34;
const WORLD_MIN_X = -128;
const WORLD_MAX_X = 98;
const WORLD_MIN_Z = -128;
const WORLD_MAX_Z = 128;

/**
 * Owns strolling pedestrians and their panic response. The system reads moving
 * vehicle threats and writes ped poses only; player and traffic state stay with
 * their owning systems.
 */
export class PedSystem {
  private readonly peds: PedRuntime[] = [];
  private readonly ejected: PedRuntime[] = [];
  private readonly rng = createRng(4242);
  private readonly shadowMaterial: THREE.MeshBasicMaterial;
  private readonly shadowGeometry: THREE.PlaneGeometry;
  private readonly shadowTexture: THREE.Texture;
  private readonly gltf: { scene: THREE.Object3D; animations: THREE.AnimationClip[] } | null;
  private ejectedDrivers = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly assets: AssetLibrary,
    private readonly world: WorldQuery,
    private readonly vehicles: VehicleAccess,
  ) {
    this.gltf = this.assets.model('player');
    this.shadowTexture = contactShadowTexture();
    this.shadowMaterial = new THREE.MeshBasicMaterial({
      map: this.shadowTexture,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    this.shadowGeometry = new THREE.PlaneGeometry(1, 1);
    for (const [index, spawn] of PED_SPAWNS.entries()) {
      this.spawnPed(
        spawn.x,
        spawn.z,
        SHIRT_COLORS[index % SHIRT_COLORS.length] ?? 0xffffff,
      );
    }
  }

  get panickingCount(): number {
    return this.peds.reduce((count, ped) => count + (ped.panicTimer > 0 ? 1 : 0), 0);
  }

  get pedestrianCount(): number {
    return this.peds.length;
  }

  update(dt: number, wantedStars: number): void {
    const threats = this.vehicles.threats();
    for (const ped of this.peds) {
      this.senseThreats(ped, threats, wantedStars);
      if (ped.panicTimer > 0) {
        ped.panicTimer = Math.max(0, ped.panicTimer - dt);
        this.movePanicked(ped, dt);
      } else {
        this.stroll(ped, dt);
      }
      const ground = this.world.heightAt(ped.x, ped.z);
      ped.entity.applyPose({
        x: ped.x,
        z: ped.z,
        yaw: ped.yaw,
        speed: ped.speed,
        anim: this.animFor(ped),
      });
      ped.entity.update(dt, ground);
    }
  }

  /** Carjack response: the ejected driver runs away from the stolen car. */
  ejectDriver(x: number, z: number, yaw: number): void {
    const color =
      SHIRT_COLORS[(this.ejectedDrivers + 3) % SHIRT_COLORS.length] ?? 0xf6b3a2;
    const ped = this.spawnPed(x, z, color);
    ped.panicTimer = 7.0;
    ped.panicX = x - Math.sin(yaw) * 2;
    ped.panicZ = z - Math.cos(yaw) * 2;
    ped.speed = 2.4;
    ped.yaw = Math.atan2(x - ped.panicX, z - ped.panicZ);
    this.ejectedDrivers += 1;
    this.ejected.push(ped);
    if (this.ejected.length > 4) {
      const oldest = this.ejected.shift()!;
      const index = this.peds.indexOf(oldest);
      if (index >= 0) this.peds.splice(index, 1);
      oldest.entity.dispose();
    }
  }

  /** Panics everyone close to a loud event (carjack, crash, siren). */
  panicNear(x: number, z: number, radius: number): void {
    for (const ped of this.peds) {
      const distance = Math.hypot(ped.x - x, ped.z - z);
      if (distance > radius) continue;
      ped.panicTimer = Math.max(ped.panicTimer, 5.2);
      ped.panicX = x;
      ped.panicZ = z;
    }
  }

  dispose(): void {
    for (const ped of this.peds) ped.entity.dispose();
    this.peds.length = 0;
    this.shadowGeometry.dispose();
    this.shadowMaterial.dispose();
    this.shadowTexture.dispose();
  }

  private spawnPed(x: number, z: number, shirtColor: number): PedRuntime {
    const entity = new PedEntity(
      this.scene,
      this.gltf,
      shirtColor,
      this.shadowMaterial,
      this.shadowGeometry,
    );
    const targetZ = z + (this.rng.chance(0.5) ? 8 : -8);
    const ped: PedRuntime = {
      entity,
      x,
      z,
      yaw: this.rng.range(0, Math.PI * 2),
      speed: this.rng.range(0, 0.6),
      targetX: x,
      targetZ: clamp(targetZ, -124, 124),
      panicTimer: 0,
      panicX: x,
      panicZ: z,
      direction: targetZ >= z ? 1 : -1,
      stride: this.rng.range(1.0, 1.7),
    };
    entity.applyPose({ x, z, yaw: ped.yaw, speed: 0, anim: 'Idle' });
    entity.update(1, this.world.heightAt(x, z));
    this.peds.push(ped);
    return ped;
  }

  private senseThreats(
    ped: PedRuntime,
    threats: readonly VehicleThreat[],
    wantedStars: number,
  ): void {
    if (ped.panicTimer > 2.5) return;
    for (const threat of threats) {
      const distance = Math.hypot(ped.x - threat.x, ped.z - threat.z);
      const policePanic = threat.police && wantedStars > 0 && distance < 24;
      const speedPanic = threat.speed > 7.5 && distance < 10.5;
      if (!policePanic && !speedPanic) continue;
      ped.panicTimer = Math.max(ped.panicTimer, policePanic ? 4.8 : 3.6);
      ped.panicX = threat.x;
      ped.panicZ = threat.z;
    }
  }

  private stroll(ped: PedRuntime, dt: number): void {
    const dx = ped.targetX - ped.x;
    const dz = ped.targetZ - ped.z;
    const distance = Math.hypot(dx, dz);
    if (distance < 0.7) {
      ped.direction = ped.direction === 1 ? -1 : 1;
      ped.targetZ = clamp(ped.z + ped.direction * this.rng.range(6, 11), -124, 124);
      ped.targetX = clamp(ped.x + this.rng.range(-0.35, 0.35), -8, 32);
    }
    const desiredSpeed = ped.stride;
    ped.speed += (desiredSpeed - ped.speed) * dampFactor(5.5, dt);
    this.turnToward(ped, dx, dz, dt, 8);
    this.integrate(ped, dt);
  }

  private movePanicked(ped: PedRuntime, dt: number): void {
    let dx = ped.x - ped.panicX;
    let dz = ped.z - ped.panicZ;
    const distance = Math.hypot(dx, dz);
    if (distance < 0.75) {
      dx = Math.sin(ped.yaw + Math.PI * 0.5);
      dz = Math.cos(ped.yaw + Math.PI * 0.5);
    }
    const desiredSpeed = 5.3;
    ped.speed += (desiredSpeed - ped.speed) * dampFactor(9, dt);
    this.turnToward(ped, dx, dz, dt, 12);
    this.integrate(ped, dt);
    if (ped.speed < 1.4) ped.speed += 2.4 * dt;
  }

  private turnToward(ped: PedRuntime, dx: number, dz: number, dt: number, rate: number): void {
    if (Math.abs(dx) + Math.abs(dz) < 0.0001) return;
    const desiredYaw = Math.atan2(dx, dz);
    ped.yaw += clamp(angleDelta(ped.yaw, desiredYaw), -rate * dt, rate * dt);
  }

  private integrate(ped: PedRuntime, dt: number): void {
    const vx = Math.sin(ped.yaw) * ped.speed;
    const vz = Math.cos(ped.yaw) * ped.speed;
    let nextX = ped.x + vx * dt;
    let nextZ = ped.z + vz * dt;
    if (nextX < WORLD_MIN_X || nextX > WORLD_MAX_X) {
      nextX = clamp(nextX, WORLD_MIN_X, WORLD_MAX_X);
      ped.yaw += Math.PI;
      ped.targetZ = clamp(ped.z + (ped.direction === 1 ? -8 : 8), -124, 124);
    }
    if (nextZ < WORLD_MIN_Z || nextZ > WORLD_MAX_Z) {
      nextZ = clamp(nextZ, WORLD_MIN_Z, WORLD_MAX_Z);
      ped.yaw += Math.PI;
      ped.direction = ped.direction === 1 ? -1 : 1;
      ped.targetZ = clamp(ped.z + ped.direction * 8, -124, 124);
    }
    if (!this.blocked(nextX, nextZ)) {
      ped.x = nextX;
      ped.z = nextZ;
      return;
    }
    if (!this.blocked(nextX, ped.z)) {
      ped.x = nextX;
      return;
    }
    if (!this.blocked(ped.x, nextZ)) {
      ped.z = nextZ;
      return;
    }
    ped.speed *= 0.4;
    ped.yaw += Math.PI * 0.75;
    ped.direction = ped.direction === 1 ? -1 : 1;
    ped.targetZ = clamp(ped.z + ped.direction * 7, -124, 124);
  }

  private blocked(x: number, z: number): boolean {
    const feet = this.world.heightAt(x, z);
    const head = feet + 1.72;
    for (const collider of this.world.colliders) {
      if (NON_BLOCKING.has(collider.tag ?? '')) continue;
      if (feet > collider.maxY - 0.05 || head < collider.minY) continue;
      if (
        x > collider.minX - PED_RADIUS &&
        x < collider.maxX + PED_RADIUS &&
        z > collider.minZ - PED_RADIUS &&
        z < collider.maxZ + PED_RADIUS
      ) {
        return true;
      }
    }
    return false;
  }

  private animFor(ped: PedRuntime): PlayerAnim {
    if (ped.panicTimer > 0) return 'Run';
    return ped.speed > 0.18 ? 'Walk' : 'Idle';
  }
}
