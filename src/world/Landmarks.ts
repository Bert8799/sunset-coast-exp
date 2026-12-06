import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  BEACH_Y,
  BIKE_LANE_WIDTH,
  LIFEGUARD_TOWER_COORDS,
  OCEAN_DRIVE_HALF_WIDTH,
  OCEAN_Y,
  PARK_Y,
  ROUNDABOUT_ISLAND_Y,
  SIDEWALK_Y,
  getGroundHeight,
  getOceanDriveCenterX,
  isOnRampSpan,
} from './WorldLayout';

export interface CircleCollider {
  x: number;
  z: number;
  radius: number;
}

export interface BoxCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface LandmarksResult {
  group: THREE.Group;
  circleColliders: CircleCollider[];
  boxColliders: BoxCollider[];
  update: (elapsed: number) => void;
  setTwilightFactor: (t: number) => void;
}

function createPalmTrunkGeometry(): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.28, 2.2, 0.08),
    new THREE.Vector3(0.55, 4.6, 0.12),
    new THREE.Vector3(0.32, 7.1, 0.04),
    new THREE.Vector3(0.1, 8.6, 0),
  ]);
  const geo = new THREE.TubeGeometry(curve, 12, 0.22, 8, false);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = Math.max(0, Math.min(1, y / 8.6));
    const scale = 1.15 - t * 0.58;
    const center = curve.getPointAt(t);
    pos.setX(i, center.x + (pos.getX(i) - center.x) * scale);
    pos.setZ(i, center.z + (pos.getZ(i) - center.z) * scale);
  }
  geo.computeVertexNormals();
  return geo.toNonIndexed();
}

function createPalmCrownGeometry(): THREE.BufferGeometry {
  const fronds: THREE.BufferGeometry[] = [];
  const frondCount = 14;

  for (let i = 0; i < frondCount; i++) {
    const angle = (i / frondCount) * Math.PI * 2 + (i % 2) * 0.12;
    const tilt = i % 2 === 0 ? 0.28 : 0.68;
    const length = i % 2 === 0 ? 4.3 : 3.6;

    const segs = 5;
    const positions: number[] = [];
    const indices: number[] = [];
    for (let s = 0; s <= segs; s++) {
      const f = s / segs;
      const dist = f * length;
      const droop = Math.sin(f * Math.PI * 0.7) * 1.15 - f * f * (1.45 + tilt);
      const halfW = Math.sin(f * Math.PI) * 0.64 + 0.08 * (1 - f);
      positions.push(-halfW, droop, dist, halfW, droop, dist);
    }
    for (let s = 0; s < segs; s++) {
      const a = s * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const frondGeo = new THREE.BufferGeometry();
    frondGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    frondGeo.setIndex(indices);
    frondGeo.computeVertexNormals();
    const nonIdx = frondGeo.toNonIndexed();
    nonIdx.rotateX(-0.24 + tilt * 0.16);
    nonIdx.rotateY(angle);
    nonIdx.translate(0.1, 8.6, 0);
    fronds.push(nonIdx);
  }

  return mergeGeometries(fronds);
}

function createLifeguardTower(
  x: number,
  z: number,
  label: string,
  accentHex: string,
): THREE.Group {
  const tower = new THREE.Group();
  tower.position.set(x, BEACH_Y, z);
  tower.name = `LifeguardTower_${label}`;

  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.72 });
  const redWoodMat = new THREE.MeshStandardMaterial({ color: 0x9b2c2c, roughness: 0.78 });
  const deckMat = new THREE.MeshStandardMaterial({ color: 0xc2a383, roughness: 0.85 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x3b3d42, roughness: 0.82 });
  const accentMat = new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.55 });
  const tealMat = new THREE.MeshStandardMaterial({ color: 0x2ec4b6, roughness: 0.55 });
  const yellowMat = new THREE.MeshStandardMaterial({ color: 0xffbe0b, roughness: 0.55 });
  const cobaltMat = new THREE.MeshStandardMaterial({ color: 0x3a86ff, roughness: 0.55 });
  const darkWindowMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.25, metalness: 0.6 });

  const stiltH = 1.85;
  const stiltPositions: readonly [number, number][] = [
    [-1.25, -1.25],
    [1.25, -1.25],
    [-1.25, 1.25],
    [1.25, 1.25],
  ];
  for (const [sx, sz] of stiltPositions) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, stiltH, 0.18), redWoodMat);
    post.position.set(sx, stiltH * 0.5, sz);
    post.castShadow = true;
    post.receiveShadow = true;
    tower.add(post);
  }

  for (const zSide of [-1.2, 1.2]) {
    for (const dir of [-1, 1]) {
      const brace = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.1, 0.08), redWoodMat);
      brace.position.set(0, stiltH * 0.5, zSide);
      brace.rotation.z = dir * 0.62;
      tower.add(brace);
    }
  }

  const skirt = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.72, 2.7), whiteMat);
  skirt.position.set(0, 1.0, 0);
  skirt.castShadow = true;
  tower.add(skirt);

  const deck = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.16, 3.6), deckMat);
  deck.position.set(0, stiltH, 0);
  deck.castShadow = true;
  deck.receiveShadow = true;
  tower.add(deck);

  for (let s = 0; s < 5; s++) {
    const step = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.12, 1.2), deckMat);
    step.position.set(-2.05 - (4 - s) * 0.34, 0.3 + s * 0.35, 0);
    step.castShadow = true;
    tower.add(step);
  }

  const railH = 0.75;
  const railSides: readonly [number, number, number, number][] = [
    [0, -1.72, 3.5, 0.08],
    [0, 1.72, 3.5, 0.08],
    [1.72, 0, 0.08, 3.5],
  ];
  for (const [rx, rz, rw, rd] of railSides) {
    const topBar = new THREE.Mesh(new THREE.BoxGeometry(rw, 0.08, rd), tealMat);
    topBar.position.set(rx, stiltH + railH, rz);
    tower.add(topBar);
    const midBar = new THREE.Mesh(new THREE.BoxGeometry(rw, 0.06, rd), yellowMat);
    midBar.position.set(rx, stiltH + railH * 0.5, rz);
    tower.add(midBar);
  }

  const cabinH = 2.15;
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(2.3, cabinH, 2.3), whiteMat);
  cabin.position.set(0, stiltH + cabinH * 0.5 + 0.08, 0);
  cabin.castShadow = true;
  cabin.receiveShadow = true;
  tower.add(cabin);

  const eastWin = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.72, 1.7), darkWindowMat);
  eastWin.position.set(1.16, stiltH + 1.38, 0);
  tower.add(eastWin);

  const panel1 = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.75, 0.06), accentMat);
  panel1.position.set(-0.35, stiltH + 1.1, 1.18);
  panel1.rotation.z = 0.25;
  tower.add(panel1);

  const panel2 = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.06, 3), cobaltMat);
  panel2.rotation.x = Math.PI / 2;
  panel2.position.set(0.5, stiltH + 1.4, 1.18);
  tower.add(panel2);

  const panel3 = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.55, 0.06), yellowMat);
  panel3.position.set(-0.2, stiltH + 1.1, -1.18);
  panel3.rotation.z = -0.18;
  tower.add(panel3);

  const roofBaseY = stiltH + cabinH + 0.08;
  const mainGable = new THREE.Mesh(new THREE.ConeGeometry(1.95, 1.15, 4), roofMat);
  mainGable.rotation.y = Math.PI / 4;
  mainGable.position.set(0, roofBaseY + 0.55, 0);
  mainGable.castShadow = true;
  tower.add(mainGable);

  for (const gz of [-0.95, 0.95]) {
    const sideGable = new THREE.Mesh(new THREE.ConeGeometry(0.85, 0.75, 4), roofMat);
    sideGable.rotation.y = Math.PI / 4;
    sideGable.position.set(0, roofBaseY + 0.35, gz);
    sideGable.castShadow = true;
    tower.add(sideGable);
  }

  const finial = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.03, 0.45, 6), whiteMat);
  finial.position.set(0, roofBaseY + 1.25, 0);
  tower.add(finial);

  return tower;
}

function createRoundaboutFountain(): THREE.Group {
  const fountain = new THREE.Group();
  fountain.position.set(0, ROUNDABOUT_ISLAND_Y, 0);
  fountain.name = 'RoundaboutFountain';

  const stoneMat = new THREE.MeshStandardMaterial({ color: 0xf4ede0, roughness: 0.65 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0xa8d8c9, roughness: 0.55 });
  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x2ec4b6,
    emissive: 0x1a7f78,
    emissiveIntensity: 0.55,
    roughness: 0.12,
    metalness: 0.35,
  });
  const glowCrownMat = new THREE.MeshStandardMaterial({
    color: 0xffd166,
    emissive: 0xffb703,
    emissiveIntensity: 1.8,
    roughness: 0.25,
  });

  const basinOuter = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.4, 0.72, 32), stoneMat);
  basinOuter.position.y = 0.36;
  basinOuter.castShadow = true;
  basinOuter.receiveShadow = true;
  fountain.add(basinOuter);

  const pool = new THREE.Mesh(new THREE.CylinderGeometry(3.85, 3.85, 0.12, 32), waterMat);
  pool.position.y = 0.7;
  fountain.add(pool);

  const ped1 = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.4, 1.35, 16), trimMat);
  ped1.position.y = 1.3;
  ped1.castShadow = true;
  fountain.add(ped1);

  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 1.2, 0.42, 24), stoneMat);
  bowl.position.y = 2.05;
  bowl.castShadow = true;
  fountain.add(bowl);

  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.72, 4.0, 8), stoneMat);
  spire.position.y = 4.15;
  spire.castShadow = true;
  fountain.add(spire);

  const crown = new THREE.Mesh(new THREE.OctahedronGeometry(0.45, 0), glowCrownMat);
  crown.position.y = 6.45;
  fountain.add(crown);

  return fountain;
}

function createSkylineTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#4f4a68';
    ctx.fillRect(0, 0, 256, 512);
    for (let y = 24; y < 488; y += 22) {
      for (let x = 14; x < 240; x += 28) {
        const lit = ((x * 13 + y * 7) % 11) < 4;
        ctx.fillStyle = lit ? 'rgba(255, 212, 138, 0.65)' : 'rgba(38, 35, 56, 0.7)';
        ctx.fillRect(x, y, 18, 12);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function createBeachPavilion(kx: number, kz: number): THREE.Group {
  const kiosk = new THREE.Group();
  kiosk.position.set(kx, PARK_Y, kz);

  const plasterMat = new THREE.MeshStandardMaterial({ color: 0xf6efe2, roughness: 0.78 });
  const mintMat = new THREE.MeshStandardMaterial({ color: 0xa8d8c9, roughness: 0.62 });
  const coralMat = new THREE.MeshStandardMaterial({ color: 0xef9b86, roughness: 0.65 });
  const counterGlassMat = new THREE.MeshStandardMaterial({
    color: 0xffcf77,
    emissive: 0xffb347,
    emissiveIntensity: 0.85,
    roughness: 0.25,
  });
  const darkWoodMat = new THREE.MeshStandardMaterial({ color: 0x5c3c2e, roughness: 0.75 });

  // Stepped terrace plinth
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.24, 6.4), mintMat);
  plinth.position.y = 0.12;
  plinth.receiveShadow = true;
  kiosk.add(plinth);

  // Main pavilion body
  const body = new THREE.Mesh(new THREE.BoxGeometry(4.0, 2.9, 4.8), plasterMat);
  body.position.y = 1.68;
  body.castShadow = true;
  body.receiveShadow = true;
  kiosk.add(body);

  // Corner Art Deco pilasters
  for (const sx of [-1.95, 1.95]) {
    for (const sz of [-2.35, 2.35]) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 3.0, 10), mintMat);
      col.position.set(sx, 1.72, sz);
      col.castShadow = true;
      kiosk.add(col);
    }
  }

  // Serving counters on West (-X) & East (+X) sides with wood ledge
  for (const dir of [-1, 1] as const) {
    const win = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.2, 3.2), counterGlassMat);
    win.position.set(dir * 2.02, 1.9, 0);
    const ledge = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.12, 3.4), darkWoodMat);
    ledge.position.set(dir * 2.22, 1.25, 0);
    ledge.castShadow = true;
    kiosk.add(win, ledge);
  }

  // Wrapping eyebrow sunshade + coral overhang awning + stepped Art Deco roof fin
  const eyebrow = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.18, 6.6), mintMat);
  eyebrow.position.y = 3.15;
  eyebrow.castShadow = true;
  const roof = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.38, 5.4), coralMat);
  roof.position.y = 3.42;
  roof.castShadow = true;
  const fin = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.1, 2.4), mintMat);
  fin.position.y = 4.05;
  fin.castShadow = true;
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 1.5, 6), darkWoodMat);
  spire.position.y = 5.1;
  kiosk.add(eyebrow, roof, fin, spire);

  // Two park benches beside the pavilion
  for (const bz of [-3.9, 3.9]) {
    const seat = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.1, 0.55), darkWoodMat);
    seat.position.set(0, 0.5, bz);
    seat.castShadow = true;
    const back = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.45, 0.08), darkWoodMat);
    back.position.set(0, 0.76, bz + Math.sign(bz) * 0.24);
    kiosk.add(seat, back);
  }

  return kiosk;
}

export function buildLandmarks(): LandmarksResult {
  const group = new THREE.Group();
  group.name = 'WorldLandmarks';
  const circleColliders: CircleCollider[] = [];
  const boxColliders: BoxCollider[] = [];

  // 1. Central Roundabout Fountain Monument
  group.add(createRoundaboutFountain());
  circleColliders.push({ x: 0, z: 0, radius: 4.5 });

  // 2. Three Beach Lifeguard Towers
  for (const spec of LIFEGUARD_TOWER_COORDS) {
    group.add(createLifeguardTower(spec.x, spec.z, spec.label, spec.accent));
    boxColliders.push({
      minX: spec.x - 1.75,
      maxX: spec.x + 1.75,
      minZ: spec.z - 1.75,
      maxZ: spec.z + 1.75,
    });
  }

  // 3. Instanced Palm Trees + Grounded Stone Tree Pits
  const palmPlacements: { x: number; y: number; z: number; scale: number; yaw: number; hasPit: boolean }[] = [];

  for (let z = -200; z <= 200; z += 18) {
    if (isOnRampSpan(z) || Math.abs(z) < 28) continue;
    const odX = getOceanDriveCenterX(z);
    const eastX = odX + OCEAN_DRIVE_HALF_WIDTH + BIKE_LANE_WIDTH + 2.5;
    palmPlacements.push({
      x: eastX,
      y: getGroundHeight(eastX, z),
      z,
      scale: 0.92 + ((Math.abs(z) * 7) % 5) * 0.06,
      yaw: z * 0.7,
      hasPit: true,
    });
    if (Math.abs(z) % 36 < 18) {
      const westX = odX - OCEAN_DRIVE_HALF_WIDTH - 2.3;
      palmPlacements.push({
        x: westX,
        y: getGroundHeight(westX, z),
        z: z + 6,
        scale: 0.88 + ((Math.abs(z) * 3) % 4) * 0.06,
        yaw: -z * 0.5,
        hasPit: true,
      });
    }
  }

  for (let z = -195; z <= 195; z += 26) {
    if (isOnRampSpan(z)) continue;
    const px = 64 + ((Math.abs(z) * 13) % 7);
    palmPlacements.push({
      x: px,
      y: PARK_Y,
      z,
      scale: 0.96 + ((Math.abs(z) * 5) % 4) * 0.07,
      yaw: z * 1.3,
      hasPit: false,
    });
  }

  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.2;
    const px = Math.cos(a) * 8.6;
    const pz = Math.sin(a) * 8.6;
    palmPlacements.push({
      x: px,
      y: ROUNDABOUT_ISLAND_Y,
      z: pz,
      scale: 0.98,
      yaw: a + 1.2,
      hasPit: false,
    });
  }

  for (const ax of [-145, -85, -32]) {
    for (let z = -170; z <= 170; z += 36) {
      if (Math.abs(z) < 28 || Math.abs(Math.abs(z) - 110) < 12) continue;
      const px = ax + (z % 72 === 0 ? -6.8 : 6.8);
      palmPlacements.push({
        x: px,
        y: SIDEWALK_Y,
        z,
        scale: 0.9,
        yaw: px + z,
        hasPit: true,
      });
    }
  }

  const trunkGeo = createPalmTrunkGeometry();
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x7d6552, roughness: 0.9 });
  const crownGeo = createPalmCrownGeometry();
  const crownMat = new THREE.MeshStandardMaterial({
    color: 0x3b7a47,
    roughness: 0.72,
    side: THREE.DoubleSide,
  });

  const trunkMesh = new THREE.InstancedMesh(trunkGeo, trunkMat, palmPlacements.length);
  const crownMesh = new THREE.InstancedMesh(crownGeo, crownMat, palmPlacements.length);
  trunkMesh.castShadow = true;
  trunkMesh.receiveShadow = true;
  crownMesh.castShadow = true;

  const pitPalms = palmPlacements.filter((p) => p.hasPit);
  const pitCurbGeo = new THREE.BoxGeometry(1.55, 0.14, 1.55);
  pitCurbGeo.translate(0, 0.07, 0);
  const pitCurbMat = new THREE.MeshStandardMaterial({ color: 0xd8cebd, roughness: 0.8 });
  const pitCurbs = new THREE.InstancedMesh(pitCurbGeo, pitCurbMat, pitPalms.length);
  pitCurbs.castShadow = true;
  pitCurbs.receiveShadow = true;

  const pitSoilGeo = new THREE.BoxGeometry(1.22, 0.15, 1.22);
  pitSoilGeo.translate(0, 0.08, 0);
  const pitSoilMat = new THREE.MeshStandardMaterial({ color: 0x4b3a2e, roughness: 0.95 });
  const pitSoils = new THREE.InstancedMesh(pitSoilGeo, pitSoilMat, pitPalms.length);
  pitSoils.receiveShadow = true;

  const dummy = new THREE.Object3D();
  palmPlacements.forEach((p, idx) => {
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(0, p.yaw, 0);
    dummy.scale.setScalar(p.scale);
    dummy.updateMatrix();
    trunkMesh.setMatrixAt(idx, dummy.matrix);
    crownMesh.setMatrixAt(idx, dummy.matrix);
    circleColliders.push({ x: p.x, z: p.z, radius: 0.32 * p.scale });
  });
  pitPalms.forEach((p, idx) => {
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    pitCurbs.setMatrixAt(idx, dummy.matrix);
    pitSoils.setMatrixAt(idx, dummy.matrix);
  });
  trunkMesh.instanceMatrix.needsUpdate = true;
  crownMesh.instanceMatrix.needsUpdate = true;
  pitCurbs.instanceMatrix.needsUpdate = true;
  pitSoils.instanceMatrix.needsUpdate = true;
  group.add(trunkMesh, crownMesh, pitCurbs, pitSoils);

  // 4. Instanced Art Deco Streetlights (stepped pedestal + tapered pole + gooseneck + warm globe)
  const lightSpots: { x: number; y: number; z: number; yaw: number }[] = [];
  for (let z = -198; z <= 198; z += 22) {
    if (isOnRampSpan(z) || Math.abs(z) < 26) continue;
    const odX = getOceanDriveCenterX(z);
    const lx = odX - OCEAN_DRIVE_HALF_WIDTH - 0.9;
    lightSpots.push({ x: lx, y: SIDEWALK_Y, z, yaw: 0 });
    // Keep foreground right behind player launch camera (Z=70..108) clear
    const rz = z + 11;
    if ((rz < 70 || rz > 108) && !isOnRampSpan(rz)) {
      const rx = odX + OCEAN_DRIVE_HALF_WIDTH + BIKE_LANE_WIDTH + 0.7;
      lightSpots.push({ x: rx, y: SIDEWALK_Y, z: rz, yaw: Math.PI });
    }
  }
  for (const ax of [-145, -85, -32]) {
    for (let z = -165; z <= 165; z += 44) {
      if (Math.abs(z) < 26 || Math.abs(Math.abs(z) - 110) < 12) continue;
      lightSpots.push({ x: ax - 5.8, y: SIDEWALK_Y, z, yaw: 0 });
    }
  }

  const baseStep1 = new THREE.CylinderGeometry(0.24, 0.3, 0.22, 8);
  baseStep1.translate(0, 0.11, 0);
  const baseStep2 = new THREE.CylinderGeometry(0.16, 0.22, 0.28, 8);
  baseStep2.translate(0, 0.36, 0);
  const shaft = new THREE.CylinderGeometry(0.06, 0.1, 4.9, 8);
  shaft.translate(0, 2.9, 0);
  const arm = new THREE.BoxGeometry(0.55, 0.07, 0.07);
  arm.translate(0.24, 5.3, 0);
  const poleGeo = mergeGeometries([
    baseStep1.toNonIndexed(),
    baseStep2.toNonIndexed(),
    shaft.toNonIndexed(),
    arm.toNonIndexed(),
  ]);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x26323d, roughness: 0.4, metalness: 0.7 });
  const polesInst = new THREE.InstancedMesh(poleGeo, poleMat, lightSpots.length);
  polesInst.castShadow = true;

  const globeGeo = new THREE.SphereGeometry(0.26, 12, 10);
  globeGeo.translate(0.52, 5.35, 0);
  const globeMat = new THREE.MeshStandardMaterial({
    color: 0xffe4a0,
    emissive: 0xffc864,
    emissiveIntensity: 0.08,
    roughness: 0.2,
  });
  const globesInst = new THREE.InstancedMesh(globeGeo, globeMat, lightSpots.length);

  lightSpots.forEach((l, idx) => {
    dummy.position.set(l.x, l.y, l.z);
    dummy.rotation.set(0, l.yaw, 0);
    dummy.scale.setScalar(1);
    dummy.updateMatrix();
    polesInst.setMatrixAt(idx, dummy.matrix);
    globesInst.setMatrixAt(idx, dummy.matrix);
    circleColliders.push({ x: l.x, z: l.z, radius: 0.28 });
  });
  polesInst.instanceMatrix.needsUpdate = true;
  globesInst.instanceMatrix.needsUpdate = true;
  group.add(polesInst, globesInst);

  // 5. Art Deco Seawall Beach Café Pavilions
  for (const kz of [-55, 55]) {
    const kx = 64;
    group.add(createBeachPavilion(kx, kz));
    boxColliders.push({ minX: kx - 2.3, maxX: kx + 2.3, minZ: kz - 2.7, maxZ: kz + 2.7 });
  }

  // 6. Floating Ocean Buoys near shallow-water pushback X = 158
  const buoyMeshes: { mesh: THREE.Group; baseZ: number; phase: number }[] = [];
  const buoyRedMat = new THREE.MeshStandardMaterial({ color: 0xff3b5c, roughness: 0.45 });
  const buoyWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf8f9fa, roughness: 0.45 });
  for (let i = 0; i < 6; i++) {
    const bz = -150 + i * 60;
    const buoy = new THREE.Group();
    const floatBase = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.38, 0.85, 12), buoyRedMat);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.55, 12), buoyWhiteMat);
    cap.position.y = 0.68;
    buoy.add(floatBase, cap);
    buoy.position.set(159, OCEAN_Y + 0.15, bz);
    group.add(buoy);
    buoyMeshes.push({ mesh: buoy, baseZ: bz, phase: i * 1.1 });
  }

  // 7. Detailed Stepped Art Deco Distant Skyline + Ocean Cargo Ship
  const skylineGeos: THREE.BufferGeometry[] = [];
  const towerPositions: readonly [number, number, number, number, number][] = [
    [-280, -160, 26, 48, 24],
    [-290, -90, 22, 62, 22],
    [-285, 40, 28, 54, 24],
    [-295, 130, 24, 68, 22],
    [-160, -280, 26, 52, 24],
    [-70, -285, 22, 64, 22],
    [10, -280, 24, 46, 22],
    [-140, 280, 26, 56, 24],
    [-40, 285, 24, 48, 22],
  ];
  for (const [tx, tz, tw, th, td] of towerPositions) {
    // Stepped Art Deco silhouette (main shaft + upper setback + penthouse crown + spire)
    const lower = new THREE.BoxGeometry(tw, th * 0.72, td);
    lower.translate(tx, th * 0.36 - 1, tz);
    const upper = new THREE.BoxGeometry(tw * 0.72, th * 0.28, td * 0.72);
    upper.translate(tx, th * 0.72 + th * 0.14 - 1, tz);
    const crown = new THREE.BoxGeometry(tw * 0.38, th * 0.12, td * 0.38);
    crown.translate(tx, th + th * 0.06 - 1, tz);
    const spire = new THREE.CylinderGeometry(0.25, 0.5, 9, 6);
    spire.translate(tx, th + th * 0.12 + 3.5, tz);
    skylineGeos.push(
      lower.toNonIndexed(),
      upper.toNonIndexed(),
      crown.toNonIndexed(),
      spire.toNonIndexed(),
    );
  }
  const skylineTex = createSkylineTexture();
  const skylineMat = new THREE.MeshStandardMaterial({
    map: skylineTex,
    emissiveMap: skylineTex,
    emissive: new THREE.Color(0xffc988),
    emissiveIntensity: 0.05,
    roughness: 0.85,
  });
  group.add(new THREE.Mesh(mergeGeometries(skylineGeos), skylineMat));

  const ship = new THREE.Group();
  const shipMat = new THREE.MeshStandardMaterial({ color: 0x2d3242, roughness: 0.8 });
  const hull = new THREE.Mesh(new THREE.BoxGeometry(7, 2.8, 26), shipMat);
  hull.position.y = 1.0;
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(5.5, 4.2, 5.5), shipMat);
  bridge.position.set(0, 4.0, -7);
  ship.add(hull, bridge);
  ship.position.set(345, OCEAN_Y, -95);
  ship.rotation.y = 0.22;
  group.add(ship);

  return {
    group,
    circleColliders,
    boxColliders,
    update: (elapsed: number) => {
      for (const b of buoyMeshes) {
        b.mesh.position.y = OCEAN_Y + 0.12 + Math.sin(elapsed * 2.1 + b.phase) * 0.16;
        b.mesh.rotation.z = Math.sin(elapsed * 1.6 + b.phase) * 0.14;
        b.mesh.rotation.x = Math.cos(elapsed * 1.3 + b.phase) * 0.1;
      }
    },
    setTwilightFactor: (t: number) => {
      globeMat.emissiveIntensity = THREE.MathUtils.lerp(0.08, 2.2, t);
      skylineMat.emissiveIntensity = THREE.MathUtils.lerp(0.05, 1.1, t);
    },
  };
}
