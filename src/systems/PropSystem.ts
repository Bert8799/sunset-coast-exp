import * as THREE from 'three';
import type { AabbCollider, PropHit, PropId, WorldQuery } from '../types/protocol';
import type { AssetLibrary } from '../world/AssetLibrary';
import { clamp } from '../world/math';
import { PropEntity } from '../entities/PropEntity';
import { DebrisEntity } from '../entities/DebrisEntity';

interface PropPlacement {
  id: PropId;
  tag: string;
  x: number;
  z: number;
  yaw: number;
}

interface PropRuntime {
  id: PropId;
  tag: string;
  entity: PropEntity;
  collider: AabbCollider;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
  vx: number;
  vy: number;
  vz: number;
  wx: number;
  wy: number;
  wz: number;
  groundY: number;
  state: 'intact' | 'flying' | 'settled';
}

const PLACEMENTS: PropPlacement[] = [
  { id: 'prop_hydrant', tag: 'prop_hydrant:0', x: -2.2, z: 12.0, yaw: 0 },
  { id: 'prop_crate', tag: 'prop_crate:0', x: -2.2, z: 16.0, yaw: 0.4 },
  // Cafe delivery crate on the Ocean Drive kerb; the carjacking escape run
  // clips it, which gives the chase a second physical beat.
  { id: 'prop_crate', tag: 'prop_crate:1', x: -4.6, z: 14.5, yaw: 0.9 },
];

const DEBRIS_COLORS: Record<PropId, number[]> = {
  prop_hydrant: [0xe8eef0, 0xcfe8ef, 0xb84036, 0xd9d2c4, 0xfff4e6],
  prop_crate: [0xb98a52, 0x8f6234, 0xd9b678, 0xe6c892, 0x6f4a28],
};

/**
 * Sole writer of destructible prop state. Props start as static curb dressing,
 * then become small rigid bodies with pooled debris when a vehicle clips them.
 */
export class PropSystem {
  private readonly props: PropRuntime[] = [];
  private readonly debris: DebrisEntity;
  private destroyed = 0;

  constructor(
    scene: THREE.Scene,
    assets: AssetLibrary,
    private readonly world: WorldQuery,
    private readonly colliders: AabbCollider[],
  ) {
    this.debris = new DebrisEntity(scene);
    for (const placement of PLACEMENTS) {
      const ground = this.world.heightAt(placement.x, placement.z);
      const entity = new PropEntity(
        scene,
        placement.id,
        assets.model(placement.id),
        placement.x,
        placement.z,
        placement.yaw,
        ground,
      );
      entity.setShadow(placement.x, ground, placement.z);
      const half = placement.id === 'prop_hydrant' ? 0.38 : 0.55;
      const collider: AabbCollider = {
        minX: placement.x - half,
        maxX: placement.x + half,
        minZ: placement.z - half,
        maxZ: placement.z + half,
        minY: ground,
        maxY: ground + (placement.id === 'prop_hydrant' ? 0.95 : 0.85),
        tag: placement.tag,
      };
      this.colliders.push(collider);
      this.props.push({
        id: placement.id,
        tag: placement.tag,
        entity,
        collider,
        x: placement.x,
        y: ground,
        z: placement.z,
        yaw: placement.yaw,
        pitch: 0,
        roll: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        wx: 0,
        wy: 0,
        wz: 0,
        groundY: ground,
        state: 'intact',
      });
    }
  }

  get destroyedCount(): number {
    return this.destroyed;
  }

  /** Launches the first intact prop with the given unique tag. */
  hit(hit: PropHit): { x: number; y: number; z: number } | null {
    const prop = this.props.find(
      (candidate) => candidate.tag === hit.tag && candidate.state === 'intact',
    );
    if (!prop) return null;
    prop.state = 'flying';
    prop.vx = hit.vx * 0.5;
    prop.vz = hit.vz * 0.5;
    prop.vy = 3.4 + Math.min(22, Math.abs(hit.impactSpeed)) * 0.16;
    prop.wx = 6.5 + Math.abs(hit.vz) * 0.4;
    prop.wy = 3.5;
    prop.wz = 8.5 + Math.abs(hit.vx) * 0.45;
    const index = this.colliders.indexOf(prop.collider);
    if (index >= 0) this.colliders.splice(index, 1);
    this.destroyed += 1;
    this.debris.burst(
      prop.x,
      prop.groundY,
      prop.z,
      hit.vx,
      hit.vz,
      prop.id === 'prop_hydrant' ? 16 : 12,
      DEBRIS_COLORS[prop.id],
    );
    return { x: prop.x, y: prop.groundY, z: prop.z };
  }

  update(dt: number): void {
    for (const prop of this.props) {
      if (prop.state !== 'flying') continue;
      prop.vy -= 18 * dt;
      prop.x += prop.vx * dt;
      prop.y += prop.vy * dt;
      prop.z += prop.vz * dt;
      prop.pitch += prop.wx * dt;
      prop.yaw += prop.wy * dt;
      prop.roll += prop.wz * dt;
      const ground = this.world.heightAt(prop.x, prop.z);
      prop.groundY = ground;
      if (prop.y <= ground) {
        prop.y = ground;
        prop.vy = Math.abs(prop.vy) * 0.28;
        prop.vx *= 0.66;
        prop.vz *= 0.66;
        prop.wx *= 0.55;
        prop.wy *= 0.6;
        prop.wz *= 0.55;
        if (prop.vy < 0.55) {
          prop.vy = 0;
          prop.state = 'settled';
          prop.roll = clamp(prop.roll, -Math.PI / 2, Math.PI / 2);
          prop.pitch = clamp(prop.pitch, -Math.PI / 2, Math.PI / 2);
        }
      }
      prop.entity.setPose(
        prop.x,
        prop.y,
        prop.z,
        prop.yaw,
        prop.pitch,
        prop.roll,
      );
      prop.entity.setShadow(prop.x, ground, prop.z);
    }
    this.debris.update(dt);
  }

  dispose(): void {
    for (const prop of this.props) prop.entity.dispose();
    this.props.length = 0;
    this.debris.dispose();
  }
}
