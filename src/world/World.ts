import * as THREE from 'three';
import { type Engine } from '../core/Engine';
import { buildArtDecoDistrict } from './ArtDeco';
import { BeachDressing } from './BeachDressing';
import { CollisionWorld } from './CollisionWorld';
import { buildLandmarks, type Interactable } from './Landmarks';
import { createSunsetOcean, type OceanSystem } from './Ocean';
import { buildTerrain } from './Terrain';
import { buildVegetation } from './Vegetation';

export interface World {
  group: THREE.Group;
  collision: CollisionWorld;
  interactables: Interactable[];
  ocean: OceanSystem;
  beachDressing: BeachDressing;
  update: (elapsed: number, cameraPosition: THREE.Vector3, fogColor: THREE.Color) => void;
  setTwilightFactor: (factor: number) => void;
  setSunDirection: (direction: THREE.Vector3) => void;
  dispose: () => void;
}

export async function buildWorld(engine: Engine): Promise<World> {
  const group = new THREE.Group();
  group.name = 'SunsetCoastWorld';

  const terrain = buildTerrain(engine.assets);
  const artDeco = buildArtDecoDistrict(engine.assets);
  const vegetation = buildVegetation(engine.assets);
  const beachDressing = new BeachDressing(engine.assets);
  const landmarks = await buildLandmarks(engine.assets);

  const fog = engine.scene.fog as THREE.FogExp2;
  const ocean = createSunsetOcean(engine.sunDirection, fog.color, fog.density);

  group.add(
    terrain.group,
    artDeco.group,
    landmarks.group,
    vegetation.group,
    beachDressing.group,
    ocean.mesh,
  );
  engine.scene.add(group);

  const collision = new CollisionWorld({
    boxes: [...terrain.boxes, ...artDeco.boxes, ...landmarks.boxes, ...beachDressing.boxes],
    circles: [...vegetation.circles, ...landmarks.circles, ...beachDressing.circles],
    solids: [...terrain.solids, ...artDeco.solids, ...landmarks.solids],
  });

  const update = (
    elapsed: number,
    cameraPosition: THREE.Vector3,
    fogColor: THREE.Color,
  ): void => {
    ocean.update(elapsed, cameraPosition, fogColor);
    landmarks.update(elapsed);
  };

  const setTwilightFactor = (factor: number): void => {
    artDeco.setTwilightFactor(factor);
    vegetation.setTwilightFactor(factor);
    landmarks.setTwilightFactor(factor);
    ocean.setTwilightFactor(factor);
  };

  const setSunDirection = (direction: THREE.Vector3): void => {
    ocean.setSunDirection(direction);
  };

  return {
    group,
    collision,
    interactables: landmarks.interactables,
    ocean,
    beachDressing,
    update,
    setTwilightFactor,
    setSunDirection,
    dispose: () => {
      group.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
        }
      });
      engine.scene.remove(group);
    },
  };
}
