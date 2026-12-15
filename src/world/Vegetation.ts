import * as THREE from 'three';
import { type AssetLoader } from '../core/AssetLoader';
import { type CircleCollider } from './CollisionWorld';
import { mergeAll, nonIndexed } from './geom';
import {
  ISLAND_Y,
  OCEAN_DRIVE_HALF_WIDTH,
  PARK_Y,
  SIDEWALK_Y,
  getGroundHeight,
  getOceanDriveCenterX,
  isOnRampSpan,
} from './WorldLayout';

export interface VegetationResult {
  group: THREE.Group;
  circles: CircleCollider[];
  setTwilightFactor: (factor: number) => void;
}

interface PalmPlacement {
  x: number;
  y: number;
  z: number;
  scale: number;
  yaw: number;
}

interface LightPlacement {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

function createPalmTrunk(): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.2, 2.6, 0.06),
    new THREE.Vector3(0.52, 5.4, 0.12),
    new THREE.Vector3(0.68, 8.0, 0.05),
    new THREE.Vector3(0.54, 10.0, 0),
  ]);
  const geometry = new THREE.TubeGeometry(curve, 16, 0.22, 8, false);
  const positions = geometry.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    const y = positions.getY(i);
    const t = Math.max(0, Math.min(1, y / 10.0));
    const scale = 1.12 - t * 0.54;
    const center = curve.getPointAt(t);
    positions.setX(i, center.x + (positions.getX(i) - center.x) * scale);
    positions.setZ(i, center.z + (positions.getZ(i) - center.z) * scale);
  }
  geometry.computeVertexNormals();
  return nonIndexed(geometry);
}

type LeafRow = [side: number, height: number, reach: number, width: number, slope?: number];

// Folded ribbons share a single instanced geometry per plant species.
class Foliage {
  private positions: number[] = [];
  private colors: number[] = [];
  private indices: number[] = [];

  strip(angle: number, x: number, z: number, rows: LeafRow[], base: string, tip: string) {
    const sin = Math.sin(angle);
    const cos = Math.cos(angle);
    const start = new THREE.Color(base);
    const end = new THREE.Color(tip);
    rows.forEach(([side, height, reach, width, fold = .32], i) => {
      const index = this.positions.length / 3;
      const color = start.clone().lerp(end, i / (rows.length - 1));
      for (const offset of [-width, width]) {
        this.positions.push(x + (side + offset) * cos + reach * sin,
          height + offset * fold, z + reach * cos - (side + offset) * sin);
        this.colors.push(color.r, color.g, color.b);
      }
      if (i) this.indices.push(index - 2, index, index - 1, index, index + 1, index - 1);
    });
  }

  geometry() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setIndex(this.indices);
    geometry.computeVertexNormals();
    return geometry;
  }
}

function createPalmCrown(): THREE.BufferGeometry {
  const crown = new Foliage();
  for (let i = 0; i < 21; i++) {
    const angle = i * 2.4;
    const tier = i / 20;
    const length = 3.35 - tier * 1.58 + .2 * Math.sin(i * 13);
    const height = (t: number) => 10 + (2.4 + tier) * t - (4.6 - tier * 3.1) * t * t;
    const tip = tier > .65 ? '#94b650' : i % 2 ? '#579645' : '#70a953';
    // Two curved vanes meet on the midrib. Shared edges keep the silhouette
    // continuous even when individual leaflets would be smaller than a pixel.
    for (const side of [-1, 1]) {
      const rows: LeafRow[] = [];
      for (let j = 0; j <= 24; j++) {
        const t = j / 24;
        const taper = Math.sin(Math.PI * t ** .86);
        const ripple = 1 + .055 * Math.sin(j * 2.5 + i + side);
        const width = (.022 + .49 * taper * ripple) * (1 - .29 * tier);
        const slope = .53 + .13 * Math.sin(i + t * 4);
        rows.push([side * width / 2, height(t) - slope * width / 2, length * t, width / 2, -side * slope]);
      }
      crown.strip(angle, .35, 0, rows, '#215739', tip);
    }
  }
  return crown.geometry();
}

function createStreetlightGeometry(): {
  pole: THREE.BufferGeometry;
  globe: THREE.BufferGeometry;
} {
  const base1 = new THREE.CylinderGeometry(0.22, 0.3, 0.24, 8);
  base1.translate(0, 0.12, 0);
  const base2 = new THREE.CylinderGeometry(0.14, 0.21, 0.3, 8);
  base2.translate(0, 0.39, 0);
  const shaft = new THREE.CylinderGeometry(0.055, 0.09, 3.65, 8);
  shaft.translate(0, 2.34, 0);
  const arm = new THREE.BoxGeometry(0.7, 0.07, 0.08);
  arm.translate(0.33, 4.14, 0);
  const collar = new THREE.CylinderGeometry(0.13, 0.13, 0.1, 8);
  collar.translate(0, 4.18, 0);
  const pole = mergeAll([
    nonIndexed(base1),
    nonIndexed(base2),
    nonIndexed(shaft),
    nonIndexed(arm),
    nonIndexed(collar),
  ]);

  const globe = new THREE.SphereGeometry(0.19, 12, 10);
  globe.translate(0.72, 4.04, 0);
  return { pole, globe };
}

function createSoftShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  if (context) {
    const gradient = context.createRadialGradient(64, 64, 4, 64, 64, 62);
    gradient.addColorStop(0, 'rgba(5, 8, 12, 0.66)');
    gradient.addColorStop(0.5, 'rgba(5, 8, 12, 0.3)');
    gradient.addColorStop(1, 'rgba(5, 8, 12, 0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createBenchGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const seat = new THREE.BoxGeometry(1.9, 0.1, 0.55);
  seat.translate(0, 0.48, 0);
  const back = new THREE.BoxGeometry(1.9, 0.42, 0.08);
  back.translate(0, 0.74, -0.24);
  parts.push(nonIndexed(seat), nonIndexed(back));
  for (const x of [-0.72, 0.72]) {
    const leg = new THREE.BoxGeometry(0.09, 0.46, 0.5);
    leg.translate(x, 0.23, 0);
    parts.push(nonIndexed(leg));
  }
  return mergeAll(parts);
}

function createBushGeometry(): THREE.BufferGeometry {
  const bush = new Foliage();
  for (const [x, z, size] of [[0, 0, 1], [.48, .13, .69], [-.46, -.11, .78], [.1, -.4, .61]] as const) {
    for (let i = 0; i < 38; i++) {
      const tier = i / 38;
      const reach = size * (.68 - .55 * tier + .08 * Math.sin(i * 13));
      const height = size * (.38 + tier * .64 + .08 * Math.cos(i * 7));
      const width = size * (.123 - tier * .05);
      bush.strip(i * 2.4 + x, x, z, [
        [0, 0, 0, .026],
        [0, height * .65, reach * .32, width * .78],
        [.035, height * .87, reach * .72, width],
        [.07, height * (.4 + tier * .6), reach, .003],
      ], '#123c31', i % 4 === 0 ? '#abc552' : tier > .55 ? '#78ab47' : '#448557');
    }
  }
  return bush.geometry();
}

export function buildVegetation(assets: AssetLoader): VegetationResult {
  const group = new THREE.Group();
  group.name = 'CoastalVegetation';
  const circles: CircleCollider[] = [];

  const palms: PalmPlacement[] = [];
  const addPalm = (x: number, z: number, scale: number, yaw: number): void => {
    if (Math.hypot(x - 50.6, z - 98) < 8.5) return;
    palms.push({ x, y: getGroundHeight(x, z), z, scale, yaw });
  };

  // Promenade palm row every 10 m, framing the beach and Ocean Drive.
  for (let z = -200; z <= 200; z += 10) {
    if (isOnRampSpan(z, 4) || Math.abs(z) < 18) continue;
    if (Math.abs(z - 80) < 6) continue;
    const center = getOceanDriveCenterX(z);
    addPalm(center + OCEAN_DRIVE_HALF_WIDTH + 3.3, z, 1.02 + ((Math.abs(z) % 5) * 0.035), z * 0.17);
  }

  // Park groves.
  for (let z = -196; z <= 196; z += 14) {
    if (isOnRampSpan(z, 5)) continue;
    if (Math.abs(Math.abs(z) - 55) < 6) continue;
    addPalm(52.6, z, 0.98 + ((Math.abs(z) % 7) * 0.025), z * 0.11);
    if (Math.abs(z + 6 - 76) > 5) {
      addPalm(67.6, z + 6, 1.03 + ((Math.abs(z) % 5) * 0.03), -z * 0.13);
    }
  }

  // City avenue rows.
  for (let z = -190; z <= 190; z += 26) {
    if (Math.abs(z) < 22 || Math.abs(Math.abs(z) - 130) < 12) continue;
    addPalm(-158.6, z, 0.95, z * 0.2);
    addPalm(-141.2, z + 9, 0.98, -z * 0.16);
    addPalm(-98.6, z + 4, 0.96, z * 0.14);
    addPalm(-81.4, z + 12, 0.99, -z * 0.19);
  }

  // Seven-palm crown on the roundabout island.
  for (let i = 0; i < 7; i++) {
    const angle = (i / 7) * Math.PI * 2 + 0.3;
    const x = Math.cos(angle) * 8.3;
    const z = Math.sin(angle) * 8.3;
    palms.push({ x, y: ISLAND_Y, z, scale: 1.0 + (i % 2) * 0.05, yaw: angle + 0.8 });
  }

  const trunkGeometry = createPalmTrunk();
  const crownGeometry = createPalmCrown();
  const trunkMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x7c6552, roughness: 0.9 }),
  );
  const crownMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      side: THREE.DoubleSide,
    }),
  );
  const trunkMesh = new THREE.InstancedMesh(trunkGeometry, trunkMaterial, palms.length);
  const crownMesh = new THREE.InstancedMesh(crownGeometry, crownMaterial, palms.length);
  trunkMesh.castShadow = true;
  trunkMesh.receiveShadow = true;
  crownMesh.castShadow = true;

  const dummy = new THREE.Object3D();
  palms.forEach((palm, index) => {
    dummy.position.set(palm.x, palm.y, palm.z);
    dummy.rotation.set(0, palm.yaw, 0);
    dummy.scale.setScalar(palm.scale);
    dummy.updateMatrix();
    trunkMesh.setMatrixAt(index, dummy.matrix);
    crownMesh.setMatrixAt(index, dummy.matrix);
    circles.push({ x: palm.x, z: palm.z, radius: 0.34 * palm.scale });
  });
  trunkMesh.instanceMatrix.needsUpdate = true;
  crownMesh.instanceMatrix.needsUpdate = true;
  group.add(trunkMesh, crownMesh);

  // Park and promenade benches.
  const benchPlacements: Array<{ x: number; y: number; z: number; yaw: number }> = [];
  for (let z = -180; z <= 180; z += 36) {
    if (isOnRampSpan(z, 5)) continue;
    benchPlacements.push({ x: 50.2, y: PARK_Y, z, yaw: -Math.PI * 0.5 });
    benchPlacements.push({ x: 69.4, y: PARK_Y, z: z + 16, yaw: Math.PI * 0.5 });
  }
  const benchGeometry = createBenchGeometry();
  const benchMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x6b4733, roughness: 0.85 }),
  );
  const benches = new THREE.InstancedMesh(benchGeometry, benchMaterial, benchPlacements.length);
  benches.castShadow = true;
  benches.receiveShadow = true;
  benchPlacements.forEach((bench, index) => {
    dummy.position.set(bench.x, bench.y, bench.z);
    dummy.rotation.set(0, bench.yaw, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    benches.setMatrixAt(index, dummy.matrix);
    circles.push({ x: bench.x, z: bench.z, radius: 0.75 });
  });
  benches.instanceMatrix.needsUpdate = true;
  group.add(benches);

  // Streetlights along the boulevard and avenues.
  const lights: LightPlacement[] = [];
  for (let z = -198; z <= 198; z += 22) {
    if (isOnRampSpan(z, 4) || Math.abs(z) < 16) continue;
    const center = getOceanDriveCenterX(z);
    const westLightX = center - OCEAN_DRIVE_HALF_WIDTH - 1.1;
    if (
      Math.hypot(westLightX - 24, z - 86) > 18 &&
      Math.hypot(westLightX - 50.6, z - 98) > 13
    ) {
      lights.push({ x: westLightX, y: SIDEWALK_Y, z, yaw: 0 });
    }
    if ((Math.abs(z) + 11) % 44 < 22) {
      const eastLightX = center + OCEAN_DRIVE_HALF_WIDTH + 1.0;
      const eastLightZ = z + 11;
      if (
        Math.hypot(eastLightX - 24, eastLightZ - 86) > 18 &&
        Math.hypot(eastLightX - 50.6, eastLightZ - 98) > 13
      ) {
        lights.push({
          x: eastLightX,
          y: SIDEWALK_Y,
          z: eastLightZ,
          yaw: Math.PI,
        });
      }
    }
  }
  for (const avenueX of [-150, -90]) {
    for (let z = -176; z <= 176; z += 44) {
      if (Math.abs(z) < 20 || Math.abs(Math.abs(z) - 130) < 10) continue;
      lights.push({ x: avenueX - 7.1, y: SIDEWALK_Y, z, yaw: 0 });
      lights.push({ x: avenueX + 7.1, y: SIDEWALK_Y, z: z + 22, yaw: Math.PI });
    }
  }

  const streetlight = createStreetlightGeometry();
  const poleMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x25313b, roughness: 0.4, metalness: 0.7 }),
  );
  const globeMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0xffe4a0,
      emissive: 0xffc864,
      emissiveIntensity: 0.2,
      roughness: 0.22,
      metalness: 0.05,
    }),
  );
  const poles = new THREE.InstancedMesh(streetlight.pole, poleMaterial, lights.length);
  const globes = new THREE.InstancedMesh(streetlight.globe, globeMaterial, lights.length);
  poles.castShadow = true;
  lights.forEach((light, index) => {
    dummy.position.set(light.x, light.y, light.z);
    dummy.rotation.set(0, light.yaw, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    poles.setMatrixAt(index, dummy.matrix);
    globes.setMatrixAt(index, dummy.matrix);
    circles.push({ x: light.x, z: light.z, radius: 0.26 });
  });
  poles.instanceMatrix.needsUpdate = true;
  globes.instanceMatrix.needsUpdate = true;
  group.add(poles, globes);

  // Low hedges define the park walks without spilling onto the open sand.
  const bushPlacements: Array<{ x: number; y: number; z: number; scale: number; yaw: number }> = [];
  for (let z = -194; z <= 194; z += 13) {
    if (isOnRampSpan(z, 4)) continue;
    bushPlacements.push({ x: 49.1, y: PARK_Y, z, scale: 0.8 + (Math.abs(z) % 5) * 0.06, yaw: z });
    bushPlacements.push({ x: 70.9, y: PARK_Y, z: z + 6, scale: 0.74 + (Math.abs(z) % 4) * 0.05, yaw: -z });
  }
  const bushGeometry = createBushGeometry();
  const bushMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.84 }),
  );
  const bushes = new THREE.InstancedMesh(bushGeometry, bushMaterial, bushPlacements.length);
  bushes.castShadow = true;
  bushes.receiveShadow = true;
  bushPlacements.forEach((bush, index) => {
    dummy.position.set(bush.x, bush.y, bush.z);
    dummy.rotation.set(0, bush.yaw, 0);
    dummy.scale.setScalar(bush.scale);
    dummy.updateMatrix();
    bushes.setMatrixAt(index, dummy.matrix);
    circles.push({ x: bush.x, z: bush.z, radius: 0.62 * bush.scale });
  });
  bushes.instanceMatrix.needsUpdate = true;
  group.add(bushes);

  const softShadowGeometry = new THREE.PlaneGeometry(1, 1);
  softShadowGeometry.rotateX(-Math.PI / 2);
  const softShadowMaterial = assets.trackMaterial(
    new THREE.MeshBasicMaterial({
      map: createSoftShadowTexture(),
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
    }),
  );
  const softShadows = new THREE.InstancedMesh(
    softShadowGeometry,
    softShadowMaterial,
    benchPlacements.length + bushPlacements.length + palms.length,
  );
  softShadows.renderOrder = 2;
  softShadows.frustumCulled = false;
  let shadowIndex = 0;
  for (const bench of benchPlacements) {
    dummy.position.set(bench.x, bench.y + 0.025, bench.z);
    dummy.rotation.set(0, bench.yaw, 0);
    dummy.scale.set(2.6, 1, 1.2);
    dummy.updateMatrix();
    softShadows.setMatrixAt(shadowIndex++, dummy.matrix);
  }
  for (const bush of bushPlacements) {
    dummy.position.set(bush.x, bush.y + 0.022, bush.z);
    dummy.rotation.set(0, bush.yaw, 0);
    dummy.scale.set(1.5 * bush.scale, 1, 1.5 * bush.scale);
    dummy.updateMatrix();
    softShadows.setMatrixAt(shadowIndex++, dummy.matrix);
  }
  for (const palm of palms) {
    dummy.position.set(palm.x, palm.y + 0.024, palm.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(1.35 * palm.scale, 1, 1.35 * palm.scale);
    dummy.updateMatrix();
    softShadows.setMatrixAt(shadowIndex++, dummy.matrix);
  }
  softShadows.instanceMatrix.needsUpdate = true;
  group.add(softShadows);

  return {
    group,
    circles,
    setTwilightFactor: (factor: number) => {
      globeMaterial.emissiveIntensity = THREE.MathUtils.lerp(0.16, 2.8, factor);
    },
  };
}
