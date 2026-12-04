import * as THREE from 'three';
import type { AabbCollider, WorldQuery } from '../types/protocol';
import { AssetLibrary } from './AssetLibrary';
import { CityBuilder } from './CityBuilder';
import { CoastBuilder } from './CoastBuilder';
import { WorldLighting } from './Lighting';
import { buildPalmForest, type PalmMeshes, type PalmPlacement } from './palms';
import { createRng } from './math';

const CITY_X_BLOCKS: Array<[number, number]> = [
  [-23, -8],
  [-51, -37],
  [-81, -65],
  [-111, -95],
  [-141, -125],
  [-171, -155],
];
const CITY_Z_BLOCKS: Array<[number, number]> = [
  [-132, -87],
  [-73, -47],
  [-33, -7],
  [7, 33],
  [47, 73],
  [87, 132],
];

/**
 * Owns the static world construction and the shared ground-query surface.
 * Dynamic entities (vehicles, pedestrians, props) live in their own systems.
 */
export class World implements WorldQuery {
  readonly scene = new THREE.Scene();
  readonly colliders: AabbCollider[] = [];
  readonly lighting: WorldLighting;
  private readonly city: CityBuilder;
  private readonly coast: CoastBuilder;
  private readonly palms: PalmMeshes;

  constructor(private readonly assets: AssetLibrary) {
    const rng = createRng(42);
    this.lighting = new WorldLighting(this.scene, assets);
    const palmPlacements: PalmPlacement[] = [];
    this.city = new CityBuilder(
      this.scene,
      assets,
      this.colliders,
      palmPlacements,
      rng,
    );
    this.city.build();
    this.coast = new CoastBuilder(
      this.scene,
      assets,
      this.colliders,
      palmPlacements,
      rng,
    );
    this.coast.build();
    this.coast.setSunDirection(this.lighting.sunDirection);
    this.palms = buildPalmForest(this.scene, palmPlacements);
  }

  heightAt(x: number, z: number): number {
    if (x >= 14 && x < 34) {
      for (const centerZ of [-48, 0, 48]) {
        if (Math.abs(z - centerZ) <= 6) {
          return THREE.MathUtils.lerp(0.15, -0.35, (x - 14) / 20);
        }
      }
      return 0.15;
    }
    if (x >= 34 && x < 96) return -0.35;
    if (x >= 96) {
      const distance = Math.max(0, x - 96);
      return -0.45 - Math.min(0.08, distance * 0.002);
    }
    if (x >= 12 && x <= 14) return 0.15;
    if (x >= -8 && x <= -2) return 0.15;
    if (Math.hypot(x + 56, z) < 9) return 0.15;
    if (Math.hypot(x + 110, z) < 10) return 0.15;
    for (const [minX, maxX] of CITY_X_BLOCKS) {
      for (const [minZ, maxZ] of CITY_Z_BLOCKS) {
        const intersectsRoundabout =
          minX < -35 && maxX > -78 && minZ < 22 && maxZ > -22;
        const intersectsLoop =
          minX < -93 && maxX > -139 && minZ < 27 && maxZ > -27;
        if (intersectsRoundabout || intersectsLoop) continue;
        if (x >= minX && x <= maxX && z >= minZ && z <= maxZ) return 0.15;
      }
    }
    return 0;
  }

  isOnSand(x: number, z: number): boolean {
    return x >= 34 && x < 96 && z >= -132 && z <= 132;
  }

  update(dt: number, focus: THREE.Vector3, cameraPosition: THREE.Vector3): void {
    this.coast.update(dt);
    this.lighting.update(focus, cameraPosition);
  }

  dispose(): void {
    this.city.dispose();
    this.coast.dispose();
    this.lighting.dispose();
    this.palms.materials.forEach((material) => material.dispose());
    this.palms.geometries.forEach((geometry) => geometry.dispose());
    this.assets.dispose();
    this.scene.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose();
      }
    });
  }
}
