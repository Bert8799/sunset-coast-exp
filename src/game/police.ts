import * as THREE from 'three';
import { driveTowards, findNodePath, nearestNodeIndex } from './ai.ts';
import type { ColliderWorld } from './collision.ts';
import type { Vehicle } from './vehicles.ts';
import type { RoadNode } from './world.ts';

/**
 * A police cruiser that paths through the street graph and then closes in.
 * Police corner recklessly and relocate when wedged, so they actually arrive.
 */
export class PoliceUnit {
  path: number[] = [];
  stuck = 0;
  farTime = 0;
  relocateRequest = false;
  private repath = 0;
  private waypoint = 0;

  constructor(public readonly vehicle: Vehicle) {
    vehicle.sirenOn = true;
    vehicle.driver = 'police';
  }

  /** Forget the current route (used after being teleported closer). */
  resetRoute(): void {
    this.path = [];
    this.waypoint = 0;
    this.repath = 0;
    this.stuck = 0;
    this.farTime = 0;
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

    this.stuck = v.speed < 1.6 ? this.stuck + dt : 0;
    if (this.stuck > 2.2 && dist < 70) {
      this.stuck = 0;
      this.relocateRequest = true;
      return;
    }

    const fwdX = Math.sin(v.yaw);
    const fwdZ = Math.cos(v.yaw);

    this.repath -= dt;
    if (this.repath <= 0) {
      this.repath = 0.7;
      const from = nearestNodeIndex(nodes, v.pos.x, v.pos.z);
      const to = nearestNodeIndex(nodes, target.x, target.z);
      const path = findNodePath(nodes, from, to);
      // Skip nodes that are already behind the bumper.
      let start = 0;
      while (start < path.length - 1) {
        const n = nodes[path[start] ?? 0];
        if (!n) break;
        const dx = n.x - v.pos.x;
        const dz = n.z - v.pos.z;
        if (dx * fwdX + dz * fwdZ > -3) break;
        start++;
      }
      this.path = path;
      this.waypoint = start;
    }

    let aimX = target.x;
    let aimZ = target.z;

    if (dist > 24) {
      while (this.waypoint < this.path.length - 1) {
        const n = nodes[this.path[this.waypoint] ?? 0];
        if (!n) break;
        const dx = n.x - v.pos.x;
        const dz = n.z - v.pos.z;
        const d = Math.hypot(dx, dz);
        const ahead = dx * fwdX + dz * fwdZ;
        if (d < 9.5 || ahead < 0) this.waypoint++;
        else break;
      }
      const n = nodes[this.path[this.waypoint] ?? 0];
      if (n) {
        aimX = n.x;
        aimZ = n.z;
      }
    } else {
      // Close range: lead the target so intercepts feel deliberate.
      const lead = Math.min(1, dist / 30);
      aimX = target.x + (target.x - v.pos.x) * 0.12 * lead;
      aimZ = target.z + (target.z - v.pos.z) * 0.12 * lead;
    }

    const aggression = dist < 45 ? 1.25 : 1.1 + Math.min(0.15, targetSpeed / 220);
    const input = driveTowards(v, aimX, aimZ, aggression, 0.7);
    if (dist < 12) input.throttle = Math.min(input.throttle, 0.6);
    if (dist < 5.5) {
      input.throttle = 0;
      input.handbrake = true;
    }
    v.update(dt, input, colliders, false);
  }
}
