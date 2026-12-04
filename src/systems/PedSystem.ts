import * as THREE from 'three';
import type {
  PedAccess,
  PedImpact,
  PlayerAnim,
  VehicleAccess,
  VehicleThreat,
  WorldQuery,
} from '../types/protocol';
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
  minZ: number;
  maxZ: number;
  panicTimer: number;
  panicX: number;
  panicZ: number;
  direction: 1 | -1;
  stride: number;
  laneX: number;
  stuckTimer: number;
  lastX: number;
  lastZ: number;
  knockVx: number;
  knockVz: number;
  knockTimer: number;
  hitCooldown: number;
}

const SHIRT_COLORS = [
  0xf4f1e7, 0x7fd4c8, 0xf6b3a2, 0xf4d06f, 0x9cc8f0, 0xe8a7d2, 0xa8d8a0,
  0xffd9a0, 0x8db9e8, 0xf5a7a7,
];

/**
 * Sidewalk/park/beach lanes with long, spread-out patrol ranges. Pedestrians
 * legally walk anywhere the ground is walkable, so these sit on the Ocean
 * Drive promenade, the beach-park path, the palm park and the open sand.
 */
const PED_SPAWNS: PedSpawn[] = [
  { x: -5.0, z: -110, minZ: -124, maxZ: -96 },
  { x: -5.1, z: -70, minZ: -84, maxZ: -56 },
  { x: -5.0, z: -30, minZ: -44, maxZ: -16 },
  { x: -5.2, z: 10, minZ: -4, maxZ: 26 },
  { x: -5.0, z: 50, minZ: 36, maxZ: 64 },
  { x: -4.8, z: 90, minZ: 76, maxZ: 104 },
  { x: 13.1, z: -90, minZ: -104, maxZ: -76 },
  { x: 13.2, z: -50, minZ: -64, maxZ: -36 },
  { x: 13.0, z: -10, minZ: -24, maxZ: 4 },
  { x: 13.3, z: 30, minZ: 16, maxZ: 44 },
  { x: 13.1, z: 70, minZ: 56, maxZ: 84 },
  { x: 13.2, z: 110, minZ: 96, maxZ: 124 },
  { x: 22.0, z: -60, minZ: -74, maxZ: -46 },
  { x: 22.0, z: -20, minZ: -34, maxZ: -6 },
  { x: 21.8, z: 20, minZ: 6, maxZ: 34 },
  { x: 22.1, z: 60, minZ: 46, maxZ: 74 },
  { x: 48.0, z: -40, minZ: -56, maxZ: -24 },
  { x: 48.0, z: 20, minZ: 4, maxZ: 36 },
  { x: 80.0, z: -70, minZ: -86, maxZ: -54 },
  { x: 80.0, z: 50, minZ: 34, maxZ: 66 },
];

const NON_BLOCKING = new Set(['prop_hydrant', 'prop_crate', 'umbrella']);
const PED_RADIUS = 0.34;
const WORLD_MIN_X = -128;
const WORLD_MAX_X = 98;
const WORLD_MIN_Z = -128;
const WORLD_MAX_Z = 128;

/**
 * Owns strolling pedestrians, their panic response and vehicle knockback. The
 * system reads moving vehicle threats and writes ped poses only; player and
 * traffic state stay with their owning systems.
 */
export class PedSystem implements PedAccess {
  private readonly peds: PedRuntime[] = [];
  private readonly ejected: PedRuntime[] = [];
  private readonly rng = createRng(4242);
  private readonly shadowMaterial: THREE.MeshBasicMaterial;
  private readonly shadowGeometry: THREE.PlaneGeometry;
  private readonly shadowTexture: THREE.Texture;
  private readonly gltf: { scene: THREE.Object3D; animations: THREE.AnimationClip[] } | null;
  private readonly pendingImpacts: PedImpact[] = [];
  private ejectedDrivers = 0;
  private hits = 0;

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
      const x = this.findFreeX(spawn.x, spawn.z);
      this.spawnPed(
        x,
        spawn.z,
        SHIRT_COLORS[index % SHIRT_COLORS.length] ?? 0xffffff,
        spawn.minZ,
        spawn.maxZ,
        x,
      );
    }
  }

  get panickingCount(): number {
    return this.peds.reduce((count, ped) => count + (ped.panicTimer > 0 ? 1 : 0), 0);
  }

  get pedestrianCount(): number {
    return this.peds.length;
  }

  get hitCount(): number {
    return this.hits;
  }

  update(dt: number, wantedStars: number, playerX: number, playerZ: number): void {
    const threats = this.vehicles.threats();
    this.detectVehicleHits(threats);
    for (const ped of this.peds) {
      ped.hitCooldown = Math.max(0, ped.hitCooldown - dt);
      if (ped.knockTimer > 0) {
        this.applyKnockback(ped, dt);
      } else {
        this.senseThreats(ped, threats, wantedStars);
        if (ped.panicTimer > 0) {
          ped.panicTimer = Math.max(0, ped.panicTimer - dt);
          this.movePanicked(ped, dt);
        } else {
          this.stroll(ped, dt);
        }
      }
      const ground = this.world.heightAt(ped.x, ped.z);
      ped.entity.applyPose({
        x: ped.x,
        z: ped.z,
        yaw: ped.yaw,
        speed: ped.speed,
        anim: this.animFor(ped),
      });
      // Far pedestrians keep walking (state) but skip skinning work off-screen.
      const animationDt =
        Math.hypot(ped.x - playerX, ped.z - playerZ) < 85 ? dt : 0;
      ped.entity.update(animationDt, ground);
    }
  }

  /** Carjack response: the ejected driver steps clear of the door and runs. */
  ejectDriver(x: number, z: number, yaw: number): void {
    const color =
      SHIRT_COLORS[(this.ejectedDrivers + 3) % SHIRT_COLORS.length] ?? 0xf6b3a2;
    const sideX = Math.cos(yaw);
    const sideZ = -Math.sin(yaw);
    const ped = this.spawnPed(
      x + sideX * 2.2,
      z + sideZ * 2.2,
      color,
      z - 24,
      z + 24,
      x + sideX * 2.2,
    );
    ped.panicTimer = 7.0;
    ped.panicX = x;
    ped.panicZ = z;
    ped.speed = 2.4;
    ped.yaw = Math.atan2(sideX, sideZ);
    ped.hitCooldown = 1.6;
    this.ejectedDrivers += 1;
    this.ejected.push(ped);
    if (this.ejected.length > 5) {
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

  /** On-foot separation: the player cannot walk through a pedestrian. */
  playerBlocked(x: number, z: number, radius: number): boolean {
    for (const ped of this.peds) {
      const dx = ped.x - x;
      const dz = ped.z - z;
      if (dx * dx + dz * dz < (radius + PED_RADIUS) * (radius + PED_RADIUS)) {
        return true;
      }
    }
    return false;
  }

  consumeImpacts(): PedImpact[] {
    if (this.pendingImpacts.length === 0) return [];
    const impacts = this.pendingImpacts.slice();
    this.pendingImpacts.length = 0;
    return impacts;
  }

  dispose(): void {
    for (const ped of this.peds) ped.entity.dispose();
    this.peds.length = 0;
    this.shadowGeometry.dispose();
    this.shadowMaterial.dispose();
    this.shadowTexture.dispose();
  }

  private spawnPed(
    x: number,
    z: number,
    shirtColor: number,
    minZ: number,
    maxZ: number,
    laneX: number,
  ): PedRuntime {
    const entity = new PedEntity(
      this.scene,
      this.gltf,
      shirtColor,
      this.shadowMaterial,
      this.shadowGeometry,
    );
    const direction: 1 | -1 = this.rng.chance(0.5) ? 1 : -1;
    const targetZ = clamp(z + direction * this.rng.range(8, 16), minZ, maxZ);
    const ped: PedRuntime = {
      entity,
      x,
      z,
      yaw: this.rng.range(0, Math.PI * 2),
      speed: this.rng.range(0, 0.6),
      targetX: laneX + this.rng.range(-0.25, 0.25),
      targetZ,
      minZ,
      maxZ,
      panicTimer: 0,
      panicX: x,
      panicZ: z,
      direction,
      stride: this.rng.range(1.0, 1.7),
      laneX,
      stuckTimer: 0,
      lastX: x,
      lastZ: z,
      knockVx: 0,
      knockVz: 0,
      knockTimer: 0,
      hitCooldown: 0,
    };
    entity.applyPose({ x, z, yaw: ped.yaw, speed: 0, anim: 'Idle' });
    entity.update(1, this.world.heightAt(x, z));
    this.peds.push(ped);
    return ped;
  }

  private findFreeX(startX: number, z: number): number {
    for (let offset = 0; offset <= 2.4; offset += 0.4) {
      for (const sign of offset === 0 ? [1] : [1, -1]) {
        const x = startX + offset * sign;
        if (this.spawnFree(x, z)) return x;
      }
    }
    return startX;
  }

  private spawnFree(x: number, z: number): boolean {
    if (this.blocked(x, z)) return false;
    if (this.vehicles.playerBlocked(x, z, PED_RADIUS * 1.5)) return false;
    for (const ped of this.peds) {
      if (Math.hypot(ped.x - x, ped.z - z) < 2.4) return false;
    }
    return true;
  }

  private detectVehicleHits(threats: readonly VehicleThreat[]): void {
    for (const ped of this.peds) {
      if (ped.hitCooldown > 0) continue;
      for (const threat of threats) {
        if (threat.speed < 1.2) continue;
        const dx = ped.x - threat.x;
        const dz = ped.z - threat.z;
        const cos = Math.cos(threat.yaw);
        const sin = Math.sin(threat.yaw);
        const localX = dx * -cos + dz * sin;
        const localZ = dx * sin + dz * cos;
        if (
          Math.abs(localX) > threat.width / 2 + PED_RADIUS ||
          Math.abs(localZ) > threat.length / 2 + PED_RADIUS
        ) {
          continue;
        }
        ped.hitCooldown = 1.1;
        ped.knockTimer = 0.55;
        this.hits += 1;
        ped.knockVx = threat.vx * 0.72 + (dx >= 0 ? 1.6 : -1.6);
        ped.knockVz = threat.vz * 0.72 + (dz >= 0 ? 1.6 : -1.6);
        ped.panicTimer = Math.max(ped.panicTimer, 6);
        ped.panicX = threat.x;
        ped.panicZ = threat.z;
        ped.speed = Math.max(ped.speed, 4.8);
        this.pendingImpacts.push({
          x: ped.x,
          z: ped.z,
          vx: threat.vx,
          vz: threat.vz,
          speed: threat.speed,
        });
        break;
      }
    }
  }

  private applyKnockback(ped: PedRuntime, dt: number): void {
    ped.knockTimer = Math.max(0, ped.knockTimer - dt);
    const stepX = ped.knockVx * dt;
    const stepZ = ped.knockVz * dt;
    if (!this.blockedByWorld(ped.x + stepX, ped.z + stepZ)) {
      ped.x += stepX;
      ped.z += stepZ;
    } else if (!this.blockedByWorld(ped.x + stepX, ped.z)) {
      ped.x += stepX;
      ped.knockVz = 0;
    } else if (!this.blockedByWorld(ped.x, ped.z + stepZ)) {
      ped.z += stepZ;
      ped.knockVx = 0;
    } else {
      ped.knockVx = 0;
      ped.knockVz = 0;
    }
    ped.knockVx *= Math.exp(-5.5 * dt);
    ped.knockVz *= Math.exp(-5.5 * dt);
    ped.x = clamp(ped.x, WORLD_MIN_X, WORLD_MAX_X);
    ped.z = clamp(ped.z, WORLD_MIN_Z, WORLD_MAX_Z);
    ped.yaw = Math.atan2(ped.knockVx, ped.knockVz);
    ped.speed = Math.hypot(ped.knockVx, ped.knockVz);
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
    if (distance < 0.8) {
      this.chooseTarget(ped);
    }
    const desiredSpeed = ped.stride;
    ped.speed += (desiredSpeed - ped.speed) * dampFactor(5.5, dt);
    this.turnToward(ped, dx, dz, dt, 8);
    this.integrate(ped, dt);
    this.trackStuck(ped, dt);
  }

  private chooseTarget(ped: PedRuntime): void {
    let next = ped.targetZ + ped.direction * this.rng.range(10, 20);
    if (next < ped.minZ || next > ped.maxZ) {
      ped.direction = ped.direction === 1 ? -1 : 1;
      next = ped.z + ped.direction * this.rng.range(10, 20);
    }
    ped.targetZ = clamp(next, ped.minZ, ped.maxZ);
    ped.targetX = ped.laneX + this.rng.range(-0.25, 0.25);
  }

  private trackStuck(ped: PedRuntime, dt: number): void {
    const moved = Math.hypot(ped.x - ped.lastX, ped.z - ped.lastZ);
    ped.lastX = ped.x;
    ped.lastZ = ped.z;
    if (ped.speed > 0.25 && moved < 0.02) {
      ped.stuckTimer += dt;
    } else {
      ped.stuckTimer = Math.max(0, ped.stuckTimer - dt * 2);
    }
    if (ped.stuckTimer < 1.2) return;
    ped.stuckTimer = 0;
    // Push clear of the obstacle, then pick a fresh target on the other side.
    const sideX = Math.cos(ped.yaw);
    const sideZ = -Math.sin(ped.yaw);
    for (const sign of [1, -1]) {
      const x = ped.x + sideX * 0.7 * sign;
      const z = ped.z + sideZ * 0.7 * sign;
      if (!this.blocked(x, z)) {
        ped.x = x;
        ped.z = z;
        break;
      }
    }
    ped.direction = ped.direction === 1 ? -1 : 1;
    ped.targetZ = clamp(ped.z + ped.direction * this.rng.range(8, 15), ped.minZ, ped.maxZ);
    ped.targetX = ped.laneX;
    ped.speed = Math.max(0.8, ped.speed);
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
      ped.direction = ped.direction === 1 ? -1 : 1;
      ped.targetZ = clamp(ped.z + ped.direction * 10, ped.minZ, ped.maxZ);
    }
    if (nextZ < WORLD_MIN_Z || nextZ > WORLD_MAX_Z) {
      nextZ = clamp(nextZ, WORLD_MIN_Z, WORLD_MAX_Z);
      ped.yaw += Math.PI;
      ped.direction = ped.direction === 1 ? -1 : 1;
      ped.targetZ = clamp(ped.z + ped.direction * 10, ped.minZ, ped.maxZ);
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
    ped.targetZ = clamp(ped.z + ped.direction * 9, ped.minZ, ped.maxZ);
  }

  private blocked(x: number, z: number): boolean {
    return this.blockedByWorld(x, z) || this.vehicles.playerBlocked(x, z, PED_RADIUS);
  }

  private blockedByWorld(x: number, z: number): boolean {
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
    if (ped.panicTimer > 0 || ped.knockTimer > 0) return 'Run';
    return ped.speed > 0.18 ? 'Walk' : 'Idle';
  }
}
