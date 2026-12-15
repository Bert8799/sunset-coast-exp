import { Box3, Camera, Ray, Vector3 } from 'three';
import type { Input } from '../core/Input';
import type { CollisionWorld } from '../world/CollisionWorld';

export type Equipment = 'rifle' | 'pistol' | 'fists';
export interface Damage {
  source: Health;
  target: Health;
  amount: number;
}

export const MAX_HEALTH = 100;

export class Health {
  points: number;
  reaction = 0;
  private incident = 0;

  constructor(public readonly maxPoints: number = MAX_HEALTH) {
    this.points = maxPoints;
  }

  tick(dt: number) {
    this.reaction = Math.max(0, this.reaction - dt * 4);
    this.incident = Math.max(0, this.incident - dt);
  }

  reset() {
    this.points = this.maxPoints;
    this.reaction = this.incident = 0;
  }

  /** Restore health up to the cap and return the amount actually healed. */
  heal(amount: number) {
    const before = this.points;
    this.points = Math.min(this.maxPoints, this.points + Math.max(0, amount));
    return this.points - before;
  }

  onDamage?: (event: Damage, fresh: boolean) => void;

  receive(event: Damage) {
    if (event.target !== this || !this.points || !(event.amount > 0)) return;
    this.points = Math.max(0, this.points - event.amount);
    this.reaction = 1;
    this.onDamage?.(event, this.incident === 0);
    this.incident = 2;
  }
}

interface Target {
  health: Health;
  root: { position: Vector3 };
}

const attacks = {
  rifle: { delay: .12, damage: 34, reach: 85 },
  pistol: { delay: .29, damage: 50, reach: 55 },
  fists: { delay: .38, damage: 35, reach: 1.85 },
};

export class Combat {
  readonly health = new Health();
  equipment: Equipment = 'fists';
  private cooldown = 0;
  private duration = 1;
  private readonly ray = new Ray();
  private readonly bounds = new Box3();
  private readonly point = new Vector3();
  private readonly origin = new Vector3();
  private readonly direction = new Vector3();

  get swing() { return this.cooldown / this.duration; }

  public cancelAction() {
    this.cooldown = 0;
  }

  update(dt: number, input: Input, onFoot: boolean) {
    this.health.tick(dt);
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (!onFoot) {
      input.clearAttack();
      return false;
    }
    if (input.consumePressed('Digit1')) this.equipment = 'rifle';
    if (input.consumePressed('Digit2')) this.equipment = 'pistol';
    if (input.consumePressed('Digit3')) this.equipment = 'fists';
    const pressed = input.consumePressed('Mouse0');
    if (this.cooldown || !input.isPointerLocked() ||
        !(pressed || (this.equipment === 'rifle' && input.isDown('Mouse0')))) return false;
    this.cooldown = this.duration = attacks[this.equipment].delay;
    return true;
  }

  strike(camera: Camera, position: Vector3, world: CollisionWorld, targets: Iterable<Target>, vehicleHealth?: (id: string) => Health | undefined) {
    const attack = attacks[this.equipment];
    const { origin, direction } = this.ray;
    camera.getWorldPosition(origin);
    camera.getWorldDirection(direction);
    this.origin.copy(position);
    this.origin.y += 1.25;
    let nearest = origin.distanceTo(this.origin) + attack.reach;
    const hit: { ownerId?: string } = {};
    nearest = world.raycastCamera(origin, direction, nearest, undefined, hit) ?? nearest;
    let victim: Health | undefined;
    if (hit.ownerId) {
      this.ray.at(nearest, this.point);
      this.direction.subVectors(this.point, this.origin);
      const reach = this.direction.length();
      if (reach <= attack.reach && this.direction.dot(direction) >= 0 &&
          world.raycastCamera(this.origin, this.direction.normalize(), reach, hit.ownerId) === null) {
        victim = vehicleHealth?.(hit.ownerId);
      }
    }
    for (const { root, health } of targets) {
      const p = root.position;
      this.bounds.min.set(p.x - .34, p.y, p.z - .34);
      this.bounds.max.set(p.x + .34, p.y + 1.75, p.z + .34);
      if (!this.ray.intersectBox(this.bounds, this.point)) continue;
      const distance = origin.distanceTo(this.point);
      this.direction.subVectors(this.point, this.origin);
      const reach = this.direction.length();
      if (distance >= nearest || reach > attack.reach || this.direction.dot(direction) < 0) continue;
      if (world.raycastCamera(this.origin, this.direction.normalize(), reach) !== null) continue;
      nearest = distance;
      victim = health;
    }
    if (victim) victim.receive({ source: this.health, target: victim, amount: attack.damage });
  }
}
