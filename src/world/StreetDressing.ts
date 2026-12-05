import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { type AssetLoader } from '../core/AssetLoader';
import { type BoxCollider, type CircleCollider } from './Landmarks';
import {
  BEACH_Y,
  CITY_ROAD_Y,
  OCEAN_DRIVE_HALF_WIDTH,
  SIDEWALK_Y,
  getGroundHeight,
  getOceanDriveCenterX,
} from './WorldLayout';

export interface ParkedVehicleInfo {
  id: string;
  label: string;
  x: number;
  z: number;
  yaw: number;
  lightsOn: boolean;
  lightMeshes: THREE.Mesh[];
}

export interface StreetDressingResult {
  group: THREE.Group;
  boxColliders: BoxCollider[];
  circleColliders: CircleCollider[];
  parkedVehicles: ParkedVehicleInfo[];
  toggleNearestVehicleLights: (px: number, pz: number, maxRange?: number) => ParkedVehicleInfo | null;
  findNearestVehicle: (px: number, pz: number, maxRange?: number) => ParkedVehicleInfo | null;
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

const VEHICLE_LABELS: Record<string, string> = {
  car_sport: '落日超跑 (Sport)',
  car_sedan: '复古轿车 (Sedan)',
  car_suv: '海岸越野 (SUV)',
  car_police: '南滩警车 (Police)',
};

function createHeadlightBeamTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 118, 4, 64, 64, 62);
    grad.addColorStop(0, 'rgba(255, 244, 196, 0.95)');
    grad.addColorStop(0.5, 'rgba(255, 232, 165, 0.45)');
    grad.addColorStop(1, 'rgba(255, 224, 140, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export async function buildStreetDressing(assets: AssetLoader): Promise<StreetDressingResult> {
  const group = new THREE.Group();
  group.name = 'StreetDressing';
  const boxColliders: BoxCollider[] = [];
  const circleColliders: CircleCollider[] = [];
  const parkedVehicles: ParkedVehicleInfo[] = [];

  // 1. Load & place parked vehicles along Ocean Drive & Roundabout using manifest bounds
  const vehicleSpecs: readonly { id: string; x: number; z: number; yaw: number }[] = [
    // Right beside the player's promenade route on Ocean Drive
    { id: 'car_sport', x: getOceanDriveCenterX(92) + OCEAN_DRIVE_HALF_WIDTH - 2.0, z: 92, yaw: Math.PI + 0.08 },
    // Parked outside The CARLYLE & CRESCENT
    { id: 'car_sedan', x: getOceanDriveCenterX(64) - OCEAN_DRIVE_HALF_WIDTH + 2.0, z: 64, yaw: 0.04 },
    { id: 'car_suv', x: getOceanDriveCenterX(40) - OCEAN_DRIVE_HALF_WIDTH + 2.0, z: 40, yaw: -0.05 },
    // Parked near Roundabout & Colony / Ocean Plaza
    { id: 'car_police', x: 24.5, z: -16.0, yaw: Math.PI * 0.88 },
    { id: 'car_sedan', x: getOceanDriveCenterX(-48) - OCEAN_DRIVE_HALF_WIDTH + 2.0, z: -48, yaw: 0.02 },
    { id: 'car_sport', x: getOceanDriveCenterX(-74) + OCEAN_DRIVE_HALF_WIDTH - 2.0, z: -74, yaw: Math.PI - 0.04 },
  ];

  const uniqueIds = Array.from(new Set(vehicleSpecs.map((v) => v.id)));
  const [entries, gltfs, hydrantEntry, hydrantGltf, crateEntry, crateGltf, playerGltf] = await Promise.all([
    Promise.all(uniqueIds.map((id) => assets.getModelEntry(id))),
    Promise.all(uniqueIds.map((id) => assets.loadGltfById(id))),
    assets.getModelEntry('prop_hydrant'),
    assets.loadGltfById('prop_hydrant'),
    assets.getModelEntry('prop_crate'),
    assets.loadGltfById('prop_crate'),
    assets.loadGltfById('player'),
  ]);

  const entryMap = new Map(entries.map((e) => [e.id, e]));
  const gltfMap = new Map(uniqueIds.map((id, i) => [id, gltfs[i]!]));

  const beamTexture = createHeadlightBeamTexture();
  const headlightMatOff = new THREE.MeshStandardMaterial({
    color: 0xfff6d6,
    emissive: 0xffe49e,
    emissiveIntensity: 0.35,
  });
  const taillightMatOff = new THREE.MeshStandardMaterial({
    color: 0xff3b4d,
    emissive: 0xff1e38,
    emissiveIntensity: 0.45,
  });

  for (const spec of vehicleSpecs) {
    const entry = entryMap.get(spec.id)!;
    const gltf = gltfMap.get(spec.id)!;
    const carRoot = gltf.scene.clone(true);
    const y = getGroundHeight(spec.x, spec.z) - entry.bounds.minY;

    carRoot.position.set(spec.x, y, spec.z);
    carRoot.rotation.y = spec.yaw;
    carRoot.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });

    // Ground headlight beam projection + recessed lamp lenses positioned from manifest bounds
    const halfW = entry.bounds.width * 0.28;
    const halfL = entry.bounds.length * 0.43;
    const lampY = Math.max(0.45, entry.bounds.height * 0.42);
    const lightMeshes: THREE.Mesh[] = [];
    for (const sx of [-halfW, halfW]) {
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.1, 0.08), headlightMatOff.clone());
      head.position.set(sx, lampY, halfL);
      carRoot.add(head);
      lightMeshes.push(head);

      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.1, 0.08), taillightMatOff.clone());
      tail.position.set(sx, lampY, -halfL);
      carRoot.add(tail);
      lightMeshes.push(tail);
    }

    // Soft ground headlight beam cone on road when lights are toggled on
    const beamMat = new THREE.MeshBasicMaterial({
      map: beamTexture,
      color: 0xfff0b8,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const beamGeo = new THREE.PlaneGeometry(entry.bounds.width * 1.5, 8.0);
    beamGeo.rotateX(-Math.PI / 2);
    const beamMesh = new THREE.Mesh(beamGeo, beamMat);
    beamMesh.position.set(0, 0.04, halfL + 4.1);
    carRoot.add(beamMesh);
    lightMeshes.push(beamMesh);

    group.add(carRoot);
    parkedVehicles.push({
      id: spec.id,
      label: VEHICLE_LABELS[spec.id] ?? spec.id,
      x: spec.x,
      z: spec.z,
      yaw: spec.yaw,
      lightsOn: false,
      lightMeshes,
    });

    // Axis-aligned footprint collider approximation based on manifest width/length
    const cosY = Math.abs(Math.cos(spec.yaw));
    const sinY = Math.abs(Math.sin(spec.yaw));
    const spanX = (entry.bounds.width * cosY + entry.bounds.length * sinY) * 0.5;
    const spanZ = (entry.bounds.width * sinY + entry.bounds.length * cosY) * 0.5;
    boxColliders.push({
      minX: spec.x - spanX,
      maxX: spec.x + spanX,
      minZ: spec.z - spanZ,
      maxZ: spec.z + spanZ,
    });
  }

  // 2. Curbside Hydrants & Crates from manifest.json
  const hydrantSpots: readonly [number, number][] = [
    [getOceanDriveCenterX(88) - OCEAN_DRIVE_HALF_WIDTH - 0.85, 88],
    [getOceanDriveCenterX(34) - OCEAN_DRIVE_HALF_WIDTH - 0.85, 34],
    [getOceanDriveCenterX(-34) - OCEAN_DRIVE_HALF_WIDTH - 0.85, -34],
    [-37.8, 12],
    [-37.8, -12],
  ];
  for (const [hx, hz] of hydrantSpots) {
    const h = hydrantGltf.scene.clone(true);
    h.position.set(hx, SIDEWALK_Y - hydrantEntry.bounds.minY, hz);
    h.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
    group.add(h);
    circleColliders.push({ x: hx, z: hz, radius: hydrantEntry.bounds.width * 0.55 });
  }

  const crateSpots: readonly [number, number, number][] = [
    [62.0, -51.0, 0.3],
    [62.0, 51.0, -0.25],
    [108.5, 4.5, 0.5],
    [-25.0, 60.0, 0.15],
  ];
  for (const [cx, cz, yaw] of crateSpots) {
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
    circleColliders.push({ x: cx, z: cz, radius: crateEntry.bounds.width * 0.65 });
  }

  // 3. Strolling & Idling Miami Beach Citizens (SkeletonUtils.clone of player.glb)
  const shirtColors = ['#38BDF8', '#ffd166', '#a8d8c9', '#ef9b86', '#c084fc', '#fb7185'];
  const walkers: CitizenWalker[] = [];
  const idleClip = playerGltf.animations.find((c) => c.name === 'Idle');
  const walkClip = playerGltf.animations.find((c) => c.name === 'Walk');

  const citizenPaths: readonly { x0: number; z0: number; x1: number; z1: number; idle: boolean }[] = [
    // Strolling on Ocean Drive West sidewalk past The Carlyle & Crescent
    { x0: 27.2, z0: 84, x1: 25.0, z1: 42, idle: false },
    { x0: 25.0, z0: 36, x1: 27.5, z1: 76, idle: false },
    // Strolling on East Promenade
    { x0: 51.5, z0: 66, x1: 47.0, z1: 24, idle: false },
    // Idling by Café / Roundabout / Beach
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

  // Unused CITY_ROAD_Y / BEACH_Y silence guard if needed — wait: let's verify imports are all used!
  void CITY_ROAD_Y;
  void BEACH_Y;

  const findNearestVehicle = (
    px: number,
    pz: number,
    maxRange = 9.5,
  ): ParkedVehicleInfo | null => {
    let best: ParkedVehicleInfo | null = null;
    let bestDistSq = maxRange * maxRange;
    for (const v of parkedVehicles) {
      const dx = v.x - px;
      const dz = v.z - pz;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        best = v;
      }
    }
    return best;
  };

  const toggleNearestVehicleLights = (
    px: number,
    pz: number,
    maxRange = 9.5,
  ): ParkedVehicleInfo | null => {
    const nearest = findNearestVehicle(px, pz, maxRange);
    if (!nearest) return null;
    nearest.lightsOn = !nearest.lightsOn;
    for (const m of nearest.lightMeshes) {
      if (m.material instanceof THREE.MeshStandardMaterial) {
        m.material.emissiveIntensity = nearest.lightsOn ? 3.2 : 0.4;
      } else if (m.material instanceof THREE.MeshBasicMaterial) {
        m.material.opacity = nearest.lightsOn ? 0.34 : 0.0;
      }
    }
    return nearest;
  };

  return {
    group,
    boxColliders,
    circleColliders,
    parkedVehicles,
    findNearestVehicle,
    toggleNearestVehicleLights,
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
