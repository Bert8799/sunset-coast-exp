import * as THREE from 'three';
import { driveTowards, findNodePath, nearestNodeIndex } from './ai.ts';
import type { ColliderWorld } from './collision.ts';
import type { Vehicle } from './vehicles.ts';
import type { RoadNode } from './world.ts';

/** A police cruiser that paths through the street graph and then closes in. */
export class PoliceUnit {
  path: number[] = [];
  private repath = 0;
  private waypoint = 0;

  constructor(public readonly vehicle: Vehicle) {
    vehicle.sirenOn = true;
    vehicle.driver = 'police';
  }

  update(
    dt: number,
    target: THREE.Vector3,
    targetSpeed: number,
    nodes: RoadNode[],
    colliders: ColliderWorld,
  ): void {
    const v = this.vehicle;
    const dist = Math.hypot(v.pos.x - target.x, v.pos.z - target.z);

    this.repath -= dt;
    if (this.repath <= 0) {
      this.repath = 0.85;
      const from = nearestNodeIndex(nodes, v.pos.x, v.pos.z);
      const to = nearestNodeIndex(nodes, target.x, target.z);
      this.path = findNodePath(nodes, from, to);
      this.waypoint = 0;
    }

    let aimX = target.x;
    let aimZ = target.z;

    if (dist > 26 && this.path.length > 0) {
      while (this.waypoint < this.path.length - 1) {
        const node = nodes[this.path[this.waypoint] ?? 0];
        if (!node) break;
        if (Math.hypot(node.x - v.pos.x, node.z - v.pos.z) < 7.5) this.waypoint++;
        else break;
      }
      const node = nodes[this.path[this.waypoint] ?? 0];
      if (node) {
        aimX = node.x;
        aimZ = node.z;
      }
    } else if (dist < 26) {
      // Intercept: lead the target a little at speed.
      aimX = target.x + (target.x - v.pos.x) * 0.08;
      aimZ = target.z + (target.z - v.pos.z) * 0.08;
    }

    const aggression = dist < 30 ? 1 : 0.9 + Math.min(0.1, targetSpeed / 300);
    const input = driveTowards(v, aimX, aimZ, aggression);
    if (dist < 12) {
      // Ease off and box the target in instead of ramming it into the ocean.
      input.throttle = Math.min(input.throttle, 0.34);
      input.steer *= 0.85;
    }
    if (dist < 6) {
      input.throttle = 0;
      input.handbrake = true;
    }
    v.update(dt, input, colliders, false);
  }
}
