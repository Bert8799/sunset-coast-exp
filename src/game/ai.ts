import * as THREE from 'three';
import { groundHeightAt, type ColliderWorld } from './collision.ts';
import { PLAYER } from './constants.ts';
import { clamp, damp, dampAngle, wrapAngle } from './math.ts';
import type { Vehicle, VehicleInput } from './vehicles.ts';

/** Pure-pursuit driver used by traffic and police. */
export function driveTowards(
  vehicle: Vehicle,
  targetX: number,
  targetZ: number,
  aggressiveness = 1,
  /** Minimum throttle kept through a sharp corner (police corner recklessly). */
  cornerFloor = 0.12,
): VehicleInput {
  const dx = targetX - vehicle.pos.x;
  const dz = targetZ - vehicle.pos.z;
  const dist = Math.hypot(dx, dz);
  const desired = Math.atan2(dx, dz);
  const delta = wrapAngle(desired - vehicle.yaw);
  const steer = clamp(delta * 2.1, -1, 1);
  const sharp = clamp(1 - Math.abs(delta) / 1.25, cornerFloor, 1);
  let throttle = dist < 7 ? 0.32 : sharp * aggressiveness;
  if (Math.abs(delta) > 1.0 && vehicle.speed > 11) {
    throttle = Math.min(throttle, Math.max(cornerFloor, 0.15));
  }
  return { throttle, steer, handbrake: false };
}

export class TrafficCar {
  routeIndex = 0;
  stopped = false;

  constructor(
    public readonly vehicle: Vehicle,
    private loop: THREE.Vector2[],
  ) {}

  update(
    dt: number,
    playerPos: THREE.Vector3,
    playerOnFoot: boolean,
    colliders: ColliderWorld,
  ): void {
    const v = this.vehicle;
    const point = this.loop[this.routeIndex];
    if (!point) return;

    if (v.pos.distanceTo(new THREE.Vector3(point.x, v.pos.y, point.y)) < 6.5) {
      this.routeIndex = (this.routeIndex + 1) % this.loop.length;
    }

    // Keep to the right-hand lane of the loop.
    const next = this.loop[this.routeIndex] ?? point;
    const dirX = next.x - v.pos.x;
    const dirZ = next.y - v.pos.z;
    const len = Math.hypot(dirX, dirZ) || 1;
    const laneX = (dirZ / len) * 2.7;
    const laneZ = (-dirX / len) * 2.7;

    const targetX = next.x + laneX;
    const targetZ = next.y + laneZ;

    const nearPlayer = Math.hypot(v.pos.x - playerPos.x, v.pos.z - playerPos.z);
    this.stopped = playerOnFoot && nearPlayer < 5.5;
    if (this.stopped) {
      const input: VehicleInput = { throttle: 0, steer: 0, handbrake: true };
      v.update(dt, input, colliders, false);
      return;
    }

    const input = driveTowards(v, targetX, targetZ, 0.78);
    v.update(dt, input, colliders, false);
  }
}

export interface PedThreat {
  x: number;
  z: number;
  radius: number;
  strength: number;
}

export interface PedContext {
  threat: PedThreat | null;
  colliders?: ColliderWorld;
  player?: THREE.Vector3;
  /** Called when an armed NPC decides to fire at the player. */
  onShoot?: (fromX: number, fromZ: number) => void;
}

export type PedRole = 'civilian' | 'cop';

export class Pedestrian {
  readonly root = new THREE.Group();
  readonly pos = new THREE.Vector3();
  yaw = 0;
  fleeing = 0;
  role: PedRole;
  health = 100;
  dead = false;
  deadTimer = 0;
  hitFlash = 0;
  patrolling = false;
  private targetIndex = 0;
  private mixer: THREE.AnimationMixer;
  private readonly actions = new Map<string, THREE.AnimationAction>();
  private current = '';
  private speed = 1.5;
  private fireCooldown = 1.5;

  constructor(
    model: THREE.Object3D,
    private loop: THREE.Vector2[],
    startIndex: number,
    role: PedRole = 'civilian',
  ) {
    this.role = role;
    this.health = role === 'cop' ? 120 : 70;
    this.root.rotation.order = 'YXZ';
    this.root.add(model);
    this.mixer = new THREE.AnimationMixer(model);
    const clips = (model.userData.clips as THREE.AnimationClip[] | undefined) ?? [];
    for (const clip of clips) this.actions.set(clip.name, this.mixer.clipAction(clip));
    this.play('Walk');

    const p = this.loop[startIndex] ?? new THREE.Vector2();
    this.pos.set(p.x, 0, p.y);
    this.targetIndex = (startIndex + 1) % this.loop.length;
    this.yaw = Math.atan2(
      (this.loop[this.targetIndex]?.x ?? p.x) - p.x,
      (this.loop[this.targetIndex]?.y ?? p.y) - p.y,
    );
    this.sync();
  }

  private play(name: string): void {
    if (this.current === name) return;
    const next = this.actions.get(name);
    if (!next) return;
    const prev = this.actions.get(this.current);
    next.reset().setEffectiveWeight(1).play();
    if (prev) prev.crossFadeTo(next, 0.22, false);
    this.current = name;
  }

  /** Damage from bullets or vehicles. Returns true when this kills the NPC. */
  hurt(dmg: number, fromX: number, fromZ: number): boolean {
    if (this.dead) return false;
    this.health -= dmg;
    this.hitFlash = 0.16;
    const dx = this.pos.x - fromX;
    const dz = this.pos.z - fromZ;
    if (this.role === 'civilian') this.fleeing = Math.max(this.fleeing, 2.2);
    // Shove them a little so hits read.
    const len = Math.hypot(dx, dz) || 1;
    this.pos.x += (dx / len) * Math.min(0.45, dmg * 0.012);
    this.pos.z += (dz / len) * Math.min(0.45, dmg * 0.012);
    if (this.health <= 0) {
      this.die();
      return true;
    }
    return false;
  }

  private die(): void {
    this.dead = true;
    this.deadTimer = 14;
    this.root.rotation.set(-Math.PI / 2, this.yaw, 0);
    this.root.position.y = 0.22;
    this.mixer.stopAllAction();
  }

  update(dt: number, ctx: PedContext): void {
    if (this.dead) {
      this.deadTimer -= dt;
      return;
    }
    this.hitFlash = Math.max(0, this.hitFlash - dt);
    if (this.role === 'cop') {
      this.updateCop(dt, ctx);
      return;
    }

    const target = this.loop[this.targetIndex];
    if (!target) return;

    const threat = ctx.threat;
    const threatened =
      threat !== null &&
      threat.strength > 0.5 &&
      Math.hypot(threat.x - this.pos.x, threat.z - this.pos.z) < threat.radius;

    if (threatened) this.fleeing = 2.2;
    this.fleeing = Math.max(0, this.fleeing - dt);

    if (this.fleeing > 0 && threat) {
      const dx = this.pos.x - threat.x;
      const dz = this.pos.z - threat.z;
      const len = Math.hypot(dx, dz) || 1;
      this.speed = 5.4;
      this.move(dt, this.pos.x + (dx / len) * 6, this.pos.z + (dz / len) * 6);
      this.play('Run');
    } else {
      this.speed = 1.55;
      const dist = Math.hypot(target.x - this.pos.x, target.y - this.pos.z);
      if (dist < 1.4) this.targetIndex = (this.targetIndex + 1) % this.loop.length;
      this.move(dt, target.x, target.y);
      this.play('Walk');
    }

    this.finishFrame(dt, ctx);
  }

  /** Go back to walking the beat (sirens off, no chasing). */
  startPatrol(loop: THREE.Vector2[]): void {
    this.patrolling = true;
    this.loop = loop;
    this.targetIndex = 0;
    this.fleeing = 0;
  }

  private updateCop(dt: number, ctx: PedContext): void {
    if (this.patrolling) {
      const target = this.loop[this.targetIndex];
      if (target) {
        this.speed = 1.55;
        const dist = Math.hypot(target.x - this.pos.x, target.y - this.pos.z);
        if (dist < 1.4) this.targetIndex = (this.targetIndex + 1) % this.loop.length;
        this.move(dt, target.x, target.y);
        this.play('Walk');
      }
      this.finishFrame(dt, ctx);
      return;
    }
    const player = ctx.player;
    if (!player) return;
    const dx = player.x - this.pos.x;
    const dz = player.z - this.pos.z;
    const dist = Math.hypot(dx, dz);

    this.fireCooldown -= dt;
    if (dist > 8.5) {
      this.speed = 3.9;
      this.move(dt, player.x, player.z);
      this.play('Run');
    } else {
      this.speed = 0;
      this.yaw = dampAngle(this.yaw, Math.atan2(dx, dz), 9, dt);
      this.play('Idle');
    }

    if (dist < 22 && dist > 2 && this.fireCooldown <= 0) {
      this.fireCooldown = 1.05 + Math.random() * 0.35;
      ctx.onShoot?.(this.pos.x, this.pos.z);
    }

    this.finishFrame(dt, ctx);
  }

  private finishFrame(dt: number, ctx: PedContext): void {
    this.pos.x = clamp(this.pos.x, -92, 104);
    this.pos.z = clamp(this.pos.z, -100, 100);
    if (ctx.colliders) {
      const hit = ctx.colliders.resolveCircle(this.pos.x, this.pos.z, PLAYER.radius * 0.8);
      this.pos.x = hit.x;
      this.pos.z = hit.z;
    }
    this.sync();
    this.mixer.update(dt);
  }

  private move(dt: number, tx: number, tz: number): void {
    const dx = tx - this.pos.x;
    const dz = tz - this.pos.z;
    const len = Math.hypot(dx, dz) || 1;
    this.pos.x += (dx / len) * this.speed * dt;
    this.pos.z += (dz / len) * this.speed * dt;
    const targetYaw = Math.atan2(dx, dz);
    this.yaw = dampAngle(this.yaw, targetYaw, 8, dt);
  }

  private sync(): void {
    this.root.position.set(this.pos.x, groundHeightAt(this.pos.x, this.pos.z), this.pos.z);
    this.root.rotation.y = this.yaw;
  }
}


/** Small A* over the 5x5 intersection graph. */
export function findNodePath(
  nodes: { x: number; z: number; next: number[] }[],
  from: number,
  to: number,
): number[] {
  if (from === to) return [from];
  const open: number[] = [from];
  const cameFrom = new Map<number, number>();
  const g = new Map<number, number>([[from, 0]]);
  const h = (id: number): number => {
    const a = nodes[id];
    const b = nodes[to];
    if (!a || !b) return 0;
    return Math.hypot(a.x - b.x, a.z - b.z);
  };
  const f = new Map<number, number>([[from, h(from)]]);

  while (open.length > 0) {
    open.sort((a, b) => (f.get(a) ?? 0) - (f.get(b) ?? 0));
    const current = open.shift();
    if (current === undefined) break;
    if (current === to) {
      const path = [current];
      let step = current;
      while (cameFrom.has(step)) {
        step = cameFrom.get(step) ?? step;
        path.unshift(step);
      }
      return path;
    }
    const node = nodes[current];
    if (!node) continue;
    for (const nb of node.next) {
      const tentative = (g.get(current) ?? 0) + 1;
      if (tentative < (g.get(nb) ?? Infinity)) {
        cameFrom.set(nb, current);
        g.set(nb, tentative);
        f.set(nb, tentative + h(nb));
        if (!open.includes(nb)) open.push(nb);
      }
    }
  }
  return [from];
}

export function nearestNodeIndex(
  nodes: { x: number; z: number; next: number[] }[],
  x: number,
  z: number,
): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (!n) continue;
    const d = (n.x - x) ** 2 + (n.z - z) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

export { PLAYER, damp };
