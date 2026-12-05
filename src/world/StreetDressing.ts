import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { type AssetLoader } from '../core/AssetLoader';
import { type BoxCollider, type CircleCollider } from './Landmarks';
import {
  SIDEWALK_Y,
  getGroundHeight,
  getOceanDriveCenterX,
  OCEAN_DRIVE_HALF_WIDTH,
} from './WorldLayout';

export interface KnockablePropSpec {
  id: string;
  kind: 'hydrant' | 'crate';
  mesh: THREE.Object3D;
  x: number;
  y: number;
  z: number;
  yaw: number;
  radius: number;
  minY: number;
}

export interface StreetDressingResult {
  group: THREE.Group;
  boxColliders: BoxCollider[];
  circleColliders: CircleCollider[];
  knockableProps: KnockablePropSpec[];
  update: (dt: number) => void;
}

interface CitizenWalker {
  root: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  startX: number;
  startZ: number;
  endX: number;
  endZ: number;
  progress: number;
  speed: number;
  direction: 1 | -1;
}

export async function buildStreetDressing(assets: AssetLoader): Promise<StreetDressingResult> {
  const group = new THREE.Group();
  group.name = 'StreetDressing';
  const boxColliders: BoxCollider[] = [];
  const circleColliders: CircleCollider[] = [];
  const knockableProps: KnockablePropSpec[] = [];

  const [hydrantEntry, hydrantGltf, crateEntry, crateGltf, playerGltf] = await Promise.all([
    assets.getModelEntry('prop_hydrant'),
    assets.loadGltfById('prop_hydrant'),
    assets.getModelEntry('prop_crate'),
    assets.loadGltfById('prop_crate'),
    assets.loadGltfById('player'),
  ]);

  // 1. Curbside Hydrants & Crates from manifest.json (dynamic knockable props)
  const hydrantSpots: readonly [number, number][] = [
    [getOceanDriveCenterX(88) - OCEAN_DRIVE_HALF_WIDTH - 0.85, 88],
    [getOceanDriveCenterX(34) - OCEAN_DRIVE_HALF_WIDTH - 0.85, 34],
    [getOceanDriveCenterX(-34) - OCEAN_DRIVE_HALF_WIDTH - 0.85, -34],
    [-37.8, 12],
    [-37.8, -12],
    [-90.5, 16],
  ];
  hydrantSpots.forEach(([hx, hz], idx) => {
    const h = hydrantGltf.scene.clone(true);
    const y = SIDEWALK_Y - hydrantEntry.bounds.minY;
    h.position.set(hx, y, hz);
    h.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
    group.add(h);
    knockableProps.push({
      id: `hydrant_${idx}`,
      kind: 'hydrant',
      mesh: h,
      x: hx,
      y,
      z: hz,
      yaw: 0,
      radius: hydrantEntry.bounds.width * 0.55,
      minY: hydrantEntry.bounds.minY,
    });
  });

  const crateSpots: readonly [number, number, number][] = [
    [62.0, -51.0, 0.3],
    [62.0, 51.0, -0.25],
    [108.5, 4.5, 0.5],
    [-25.0, 60.0, 0.15],
    [54.5, 96.0, -0.4],
    [-42.0, -35.0, 0.2],
  ];
  crateSpots.forEach(([cx, cz, yaw], idx) => {
    const c = crateGltf.scene.clone(true);
    const cy = getGroundHeight(cx, cz) - crateEntry.bounds.minY;
    c.position.set(cx, cy, cz);
    c.rotation.y = yaw;
    c.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
    group.add(c);
    knockableProps.push({
      id: `crate_${idx}`,
      kind: 'crate',
      mesh: c,
      x: cx,
      y: cy,
      z: cz,
      yaw,
      radius: crateEntry.bounds.width * 0.65,
      minY: crateEntry.bounds.minY,
    });
  });

  // 2. Strolling & Idling Miami Beach Citizens (SkeletonUtils.clone of player.glb)
  const shirtColors = ['#38BDF8', '#ffd166', '#a8d8c9', '#ef9b86', '#c084fc', '#fb7185'];
  const walkers: CitizenWalker[] = [];
  const idleClip = playerGltf.animations.find((c) => c.name === 'Idle');
  const walkClip = playerGltf.animations.find((c) => c.name === 'Walk');

  const citizenPaths: readonly { x0: number; z0: number; x1: number; z1: number; idle: boolean }[] = [
    { x0: 27.2, z0: 84, x1: 25.0, z1: 42, idle: false },
    { x0: 25.0, z0: 36, x1: 27.5, z1: 76, idle: false },
    { x0: 51.5, z0: 66, x1: 47.0, z1: 24, idle: false },
    { x0: 25.8, z0: 71, x1: 25.8, z1: 71, idle: true },
    { x0: 107.0, z0: 3.0, x1: 107.0, z1: 3.0, idle: true },
    { x0: 109.0, z0: -4.0, x1: 109.0, z1: -4.0, idle: true },
  ];

  citizenPaths.forEach((cp, idx) => {
    const npc = SkeletonUtils.clone(playerGltf.scene);
    const shirtHex = shirtColors[idx % shirtColors.length]!;
    npc.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        const nextMats = mats.map((m) => {
          if (m instanceof THREE.MeshStandardMaterial && m.name.startsWith('Shirt')) {
            const cloned = m.clone();
            cloned.color.set(shirtHex);
            return cloned;
          }
          return m;
        });
        obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
      }
    });

    const y = getGroundHeight(cp.x0, cp.z0);
    npc.position.set(cp.x0, y, cp.z0);
    if (cp.idle) {
      npc.rotation.y = cp.x0 > 80 ? Math.PI * 0.5 : Math.PI * 0.35;
    }
    group.add(npc);

    const mixer = new THREE.AnimationMixer(npc);
    const clip = cp.idle ? idleClip : walkClip;
    if (clip) {
      const action = mixer.clipAction(clip);
      action.time = (idx * 0.7) % Math.max(0.5, clip.duration);
      action.play();
    }

    walkers.push({
      root: npc,
      mixer,
      startX: cp.x0,
      startZ: cp.z0,
      endX: cp.x1,
      endZ: cp.z1,
      progress: (idx * 0.25) % 1,
      speed: cp.idle ? 0 : 1.55,
      direction: 1,
    });
  });

  return {
    group,
    boxColliders,
    circleColliders,
    knockableProps,
    update: (dt: number) => {
      for (const w of walkers) {
        w.mixer.update(dt);
        if (w.speed <= 0) continue;
        const dist = Math.hypot(w.endX - w.startX, w.endZ - w.startZ);
        if (dist < 0.5) continue;
        w.progress += (w.speed * dt * w.direction) / dist;
        if (w.progress >= 1) {
          w.progress = 1;
          w.direction = -1;
        } else if (w.progress <= 0) {
          w.progress = 0;
          w.direction = 1;
        }
        const x = THREE.MathUtils.lerp(w.startX, w.endX, w.progress);
        const z = THREE.MathUtils.lerp(w.startZ, w.endZ, w.progress);
        const y = getGroundHeight(x, z);
        w.root.position.set(x, y, z);
        const tx = w.direction > 0 ? w.endX - w.startX : w.startX - w.endX;
        const tz = w.direction > 0 ? w.endZ - w.startZ : w.startZ - w.endZ;
        w.root.rotation.y = Math.atan2(tx, tz);
      }
    },
  };
}
