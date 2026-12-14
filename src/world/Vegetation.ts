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

function createPalmCrown(): THREE.BufferGeometry {
  const fronds: THREE.BufferGeometry[] = [];
  const frondCount = 12;
  for (let i = 0; i < frondCount; i++) {
    const angle = (i / frondCount) * Math.PI * 2 + (i % 2) * 0.1;
    const tilt = i % 2 === 0 ? 0.18 : 0.52;
    const length = i % 2 === 0 ? 2.9 : 2.45;
    const segments = 6;
    const positions: number[] = [];
    const indices: number[] = [];

    for (let s = 0; s <= segments; s++) {
      const t = s / segments;
      const distance = t * length;
      const droop =
        Math.sin(t * Math.PI * 0.72) * 0.95 - t * t * (1.5 + tilt * 1.2);
      const halfWidth = Math.sin(t * Math.PI) * 0.62 + 0.05 * (1 - t);
      positions.push(-halfWidth, droop, distance, halfWidth, droop, distance);
    }
    for (let s = 0; s < segments; s++) {
      const a = s * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }

    const frond = new THREE.BufferGeometry();
    frond.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    frond.setIndex(indices);
    frond.computeVertexNormals();
    const nonIndexedFrond = nonIndexed(frond);
    nonIndexedFrond.rotateX(-0.22 + tilt * 0.2);
    nonIndexedFrond.rotateY(angle);
    nonIndexedFrond.translate(0.35, 10.0, 0);
    fronds.push(nonIndexedFrond);
  }

  const crown = mergeAll(fronds);
  const positions = crown.getAttribute('position');
  const colors: number[] = [];
  const dark = new THREE.Color('#2f5b40');
  const light = new THREE.Color('#4f8a5c');
  const color = new THREE.Color();
  for (let i = 0; i < positions.count; i++) {
    const distance = Math.hypot(positions.getX(i) - 0.35, positions.getZ(i));
    const t = Math.min(1, distance / 2.9);
    color.copy(dark).lerp(light, t * 0.85);
    colors.push(color.r, color.g, color.b);
  }
  crown.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return crown;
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
  const parts: THREE.BufferGeometry[] = [];
  const offsets: ReadonlyArray<readonly [number, number, number, number]> = [
    [0, 0, 0, 1.0],
    [0.6, -0.1, 0.15, 0.72],
    [-0.55, -0.15, -0.1, 0.66],
    [0.08, 0.2, -0.55, 0.62],
  ];
  for (const [x, y, z, scale] of offsets) {
    const lump = new THREE.IcosahedronGeometry(0.52, 1);
    lump.scale(scale, scale * 0.78, scale);
    lump.translate(x, 0.4 + y, z);
    parts.push(nonIndexed(lump));
  }
  return mergeAll(parts);
}

function createSeaOatGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 5; i++) {
    const angle = (i / 5) * Math.PI * 2;
    const blade = new THREE.ConeGeometry(0.07, 0.8, 4);
    blade.rotateZ(Math.sin(angle) * 0.35);
    blade.rotateX(Math.cos(angle) * 0.35);
    blade.translate(Math.cos(angle) * 0.14, 0.38, Math.sin(angle) * 0.14);
    parts.push(nonIndexed(blade));
  }
  return mergeAll(parts);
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

  // A few beach palms near the bar and dune line.
  const beachPalms: ReadonlyArray<readonly [number, number, number]> = [
    [80.5, 48, 1.06],
    [79.5, 74, 0.96],
    [92, 76, 1.02],
    [94, -78, 0.98],
  ];
  beachPalms.forEach(([x, z, scale]) => addPalm(x, z, scale, x + z));

  const trunkGeometry = createPalmTrunk();
  const crownGeometry = createPalmCrown();
  const trunkMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x7c6552, roughness: 0.9 }),
  );
  const crownMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.72,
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

  // Beach umbrellas, no taller than 2.2 m.
  const beachUmbrellas: ReadonlyArray<readonly [number, number, string]> = [
    [76, 66, '#f3d98c'],
    [80, 58, '#ee9a85'],
    [74, 80, '#a6d7c7'],
    [96, -42, '#ee9a85'],
    [104, -30, '#f3d98c'],
    [99, -8, '#a6d7c7'],
    [112, 18, '#f2c3bd'],
    [101, 34, '#f3d98c'],
    [118, 40, '#ee9a85'],
    [98, 48, '#a6d7c7'],
    [105, 8, '#fbf8ef'],
  ];
  const umbrellaPole = new THREE.CylinderGeometry(0.035, 0.05, 1.95, 8);
  umbrellaPole.translate(0, 0.975, 0);
  const umbrellaPoleMesh = new THREE.InstancedMesh(
    umbrellaPole,
    assets.trackMaterial(
      new THREE.MeshStandardMaterial({ color: 0xe9dfd0, roughness: 0.5 }),
    ),
    beachUmbrellas.length,
  );
  const umbrellaCanopy = new THREE.ConeGeometry(1.1, 0.38, 10, 1, true);
  umbrellaCanopy.translate(0, 1.93, 0);
  const umbrellaCanopyMesh = new THREE.InstancedMesh(
    umbrellaCanopy,
    assets.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.74,
        side: THREE.DoubleSide,
      }),
    ),
    beachUmbrellas.length,
  );
  umbrellaCanopyMesh.castShadow = true;
  umbrellaPoleMesh.castShadow = true;
  const color = new THREE.Color();
  beachUmbrellas.forEach(([x, z, hex], index) => {
    dummy.position.set(x, getGroundHeight(x, z), z);
    dummy.rotation.set(0, index * 0.7, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    umbrellaPoleMesh.setMatrixAt(index, dummy.matrix);
    umbrellaCanopyMesh.setMatrixAt(index, dummy.matrix);
    color.set(hex);
    umbrellaCanopyMesh.setColorAt(index, color);
    circles.push({ x, z, radius: 0.16 });
  });
  umbrellaPoleMesh.instanceMatrix.needsUpdate = true;
  umbrellaCanopyMesh.instanceMatrix.needsUpdate = true;
  if (umbrellaCanopyMesh.instanceColor) umbrellaCanopyMesh.instanceColor.needsUpdate = true;
  group.add(umbrellaPoleMesh, umbrellaCanopyMesh);

  // Low hedges and dune grass.
  const bushPlacements: Array<{ x: number; y: number; z: number; scale: number; yaw: number }> = [];
  for (let z = -194; z <= 194; z += 13) {
    if (isOnRampSpan(z, 4)) continue;
    bushPlacements.push({ x: 49.1, y: PARK_Y, z, scale: 0.8 + (Math.abs(z) % 5) * 0.06, yaw: z });
    bushPlacements.push({ x: 70.9, y: PARK_Y, z: z + 6, scale: 0.74 + (Math.abs(z) % 4) * 0.05, yaw: -z });
  }
  for (let z = -180; z <= 180; z += 24) {
    if (isOnRampSpan(z, 8)) continue;
    const bushX = 77.5 + (Math.abs(z) % 3);
    bushPlacements.push({
      x: bushX,
      y: getGroundHeight(bushX, z),
      z,
      scale: 0.5,
      yaw: z * 1.3,
    });
  }
  const bushGeometry = createBushGeometry();
  const bushMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x376b45, roughness: 0.86 }),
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
  });
  bushes.instanceMatrix.needsUpdate = true;
  group.add(bushes);

  const seaOatPlacements: Array<{ x: number; y: number; z: number; scale: number }> = [];
  for (let z = -200; z <= 200; z += 8) {
    if (isOnRampSpan(z, 3)) continue;
    seaOatPlacements.push({
      x: 75.6 + (Math.abs(z) % 3) * 0.9,
      y: getGroundHeight(76, z),
      z,
      scale: 0.8 + (Math.abs(z) % 4) * 0.08,
    });
  }
  const seaOatGeometry = createSeaOatGeometry();
  const seaOatMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x8fa56b, roughness: 0.9, side: THREE.DoubleSide }),
  );
  const seaOats = new THREE.InstancedMesh(seaOatGeometry, seaOatMaterial, seaOatPlacements.length);
  seaOats.castShadow = true;
  seaOatPlacements.forEach((oat, index) => {
    dummy.position.set(oat.x, oat.y, oat.z);
    dummy.rotation.set(0, oat.z * 0.4, 0);
    dummy.scale.setScalar(oat.scale);
    dummy.updateMatrix();
    seaOats.setMatrixAt(index, dummy.matrix);
  });
  seaOats.instanceMatrix.needsUpdate = true;
  group.add(seaOats);

  return {
    group,
    circles,
    setTwilightFactor: (factor: number) => {
      globeMaterial.emissiveIntensity = THREE.MathUtils.lerp(0.2, 2.4, factor);
    },
  };
}
