import * as THREE from 'three';
import { type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { type AssetLoader } from '../core/AssetLoader';
import { type BoxCollider, type CircleCollider, type SolidCollider } from './CollisionWorld';
import { mergeAll, nonIndexed } from './geom';
import {
  BEACH_Y,
  PARK_Y,
  ROUNDABOUT_INNER_R,
  getGroundHeight,
} from './WorldLayout';

export interface Interactable {
  x: number;
  z: number;
  radius: number;
  label: string;
  prompt: string;
  detail: string;
}

export interface LandmarksResult {
  group: THREE.Group;
  boxes: BoxCollider[];
  circles: CircleCollider[];
  solids: SolidCollider[];
  interactables: Interactable[];
  update: (elapsed: number) => void;
  setTwilightFactor: (factor: number) => void;
}

const LIFEGUARD_POSITIONS = [
  { z: -120, accent: '#ff6b6b', cabin: '#ffb3a0', trim: '#fbf8ef', label: '6 ST' },
  { z: 0, accent: '#1fa896', cabin: '#8fe0cc', trim: '#fbf8ef', label: '10 ST' },
  { z: 120, accent: '#ff3b6b', cabin: '#f6d36a', trim: '#f7f1e4', label: '14 ST' },
] as const;

interface MaterialSet {
  cream: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial;
  metal: THREE.MeshStandardMaterial;
  water: THREE.MeshStandardMaterial;
  stone: THREE.MeshStandardMaterial;
  trim: THREE.MeshStandardMaterial;
}

function createMaterials(assets: AssetLoader): MaterialSet {
  return {
    cream: assets.trackMaterial(
      new THREE.MeshStandardMaterial({ color: 0xf7f1e4, roughness: 0.72 }),
    ),
    wood: assets.trackMaterial(
      new THREE.MeshStandardMaterial({ color: 0xa9684d, roughness: 0.78 }),
    ),
    glass: assets.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x21384a,
        roughness: 0.14,
        metalness: 0.55,
      }),
    ),
    metal: assets.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x2d3640,
        roughness: 0.4,
        metalness: 0.65,
      }),
    ),
    water: assets.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x3fa39b,
        emissive: 0x1b6b76,
        emissiveIntensity: 0.35,
        roughness: 0.12,
        metalness: 0.28,
        transparent: true,
        opacity: 0.9,
      }),
    ),
    stone: assets.trackMaterial(
      new THREE.MeshStandardMaterial({ color: 0xf1e8d8, roughness: 0.64 }),
    ),
    trim: assets.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xa6d7c7,
        roughness: 0.55,
        metalness: 0.05,
      }),
    ),
  };
}

function createGroundShadow(
  assets: AssetLoader,
  width: number,
  depth: number,
  opacity: number,
): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  if (context) {
    const gradient = context.createRadialGradient(64, 64, 4, 64, 64, 63);
    gradient.addColorStop(0, 'rgba(5, 8, 12, 0.75)');
    gradient.addColorStop(0.48, 'rgba(5, 8, 12, 0.38)');
    gradient.addColorStop(1, 'rgba(5, 8, 12, 0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = assets.trackMaterial(
    new THREE.MeshBasicMaterial({
      map: texture,
      color: 0x0a0d12,
      transparent: true,
      opacity,
      depthWrite: false,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -6,
    }),
  );
  const geometry = new THREE.PlaneGeometry(width, depth);
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.y = 0.02;
  mesh.renderOrder = 3;
  return mesh;
}

function createStripeTexture(colorHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  if (context) {
    for (let i = 0; i < 8; i++) {
      context.fillStyle = i % 2 === 0 ? colorHex : '#f7f2e8';
      context.fillRect((i / 8) * 256, 0, 256 / 8, 128);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

function createCafeInteriorTexture(accentHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const context = canvas.getContext('2d');
  if (context) {
    const background = context.createLinearGradient(0, 0, 0, 256);
    background.addColorStop(0, '#3b2c28');
    background.addColorStop(0.5, '#6e4a36');
    background.addColorStop(1, '#241a1b');
    context.fillStyle = background;
    context.fillRect(0, 0, 512, 256);

    // Warm back-bar glow, shelves and bottles.
    const glow = context.createRadialGradient(250, 108, 10, 250, 120, 190);
    glow.addColorStop(0, 'rgba(255, 223, 150, 0.95)');
    glow.addColorStop(0.5, 'rgba(255, 174, 86, 0.35)');
    glow.addColorStop(1, 'rgba(255, 140, 60, 0)');
    context.fillStyle = glow;
    context.fillRect(0, 0, 512, 256);

    context.fillStyle = '#3c2a22';
    context.fillRect(34, 52, 444, 12);
    context.fillRect(34, 112, 444, 12);
    for (let i = 0; i < 14; i++) {
      const x = 52 + i * 30;
      const height = 26 + (i % 4) * 7;
      context.fillStyle = i % 3 === 0 ? accentHex : i % 3 === 1 ? '#f3d98c' : '#a6d7c7';
      context.fillRect(x, 104 - height, 12, height);
      context.fillStyle = '#e8d6bd';
      context.fillRect(x + 3, 96 - height, 6, 7);
    }

    // Counter, espresso machine and pendant lamps.
    context.fillStyle = '#c79a6e';
    context.fillRect(0, 176, 512, 28);
    context.fillStyle = '#7b543d';
    context.fillRect(0, 204, 512, 52);
    context.fillStyle = '#c8c9c7';
    context.fillRect(96, 134, 82, 42);
    context.fillStyle = '#626a70';
    context.fillRect(106, 143, 24, 24);
    context.fillStyle = '#2f2724';
    context.fillRect(142, 148, 22, 28);
    context.fillStyle = '#f6e4be';
    context.beginPath();
    context.arc(334, 78, 16, 0, Math.PI * 2);
    context.arc(416, 84, 14, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = '#d8b68a';
    context.lineWidth = 3;
    context.beginPath();
    context.moveTo(334, 0);
    context.lineTo(334, 62);
    context.moveTo(416, 0);
    context.lineTo(416, 70);
    context.stroke();

    // Menu board and small OPEN plaque.
    context.fillStyle = '#101820';
    context.fillRect(268, 28, 114, 116);
    context.strokeStyle = accentHex;
    context.lineWidth = 3;
    context.strokeRect(272, 32, 106, 108);
    context.fillStyle = '#f7f1e4';
    context.textAlign = 'center';
    context.font = '700 24px "PingFang SC", "Microsoft YaHei", sans-serif';
    context.fillText('咖啡 · 冰饮', 325, 66);
    context.font = '18px "PingFang SC", "Microsoft YaHei", sans-serif';
    context.fillStyle = '#f4c96b';
    context.fillText('小食 · 甜品', 325, 96);
    context.fillText('落日特调', 325, 124);
    context.fillStyle = accentHex;
    context.fillRect(392, 152, 76, 22);
    context.fillStyle = '#101820';
    context.font = '700 15px "DIN Condensed", sans-serif';
    context.fillText('OPEN', 430, 168);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function createMenuBoardTexture(accentHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 320;
  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = '#101820';
    context.fillRect(0, 0, 256, 320);
    context.strokeStyle = accentHex;
    context.lineWidth = 7;
    context.strokeRect(9, 9, 238, 302);
    context.fillStyle = '#f7f1e4';
    context.textAlign = 'center';
    context.font = '700 38px "PingFang SC", "Microsoft YaHei", sans-serif';
    context.fillText('海 滨 小 食', 128, 62);
    context.strokeStyle = 'rgba(244,201,107,0.6)';
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(34, 82);
    context.lineTo(222, 82);
    context.stroke();
    context.font = '22px "PingFang SC", "Microsoft YaHei", sans-serif';
    const lines = ['冰咖啡', '椰子水', '烤玉米', '鲜虾卷', '落日特调'];
    lines.forEach((line, index) => {
      context.fillStyle = index === 4 ? accentHex : '#f3ead8';
      context.textAlign = 'left';
      context.fillText(line, 38, 122 + index * 38);
      context.textAlign = 'right';
      context.fillText(index === 4 ? '¥ 28' : `¥ ${12 + index * 3}`, 218, 122 + index * 38);
    });
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function createNeonPanelTexture(
  text: string,
  neonHex: string,
  lines: string[] = [],
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = '#151b26';
    context.fillRect(0, 0, 512, 192);
    context.strokeStyle = '#f4c96b';
    context.lineWidth = 3;
    context.strokeRect(12, 12, 488, 168);
    context.strokeStyle = neonHex;
    context.lineWidth = 2;
    context.strokeRect(22, 22, 468, 148);

    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.font = '600 52px "DIN Condensed", "Bebas Neue", "PingFang SC", sans-serif';
    context.shadowColor = neonHex;
    context.shadowBlur = 22;
    context.fillStyle = neonHex;
    context.fillText(text, 256, 78);
    context.shadowBlur = 4;
    context.fillStyle = '#fff8ee';
    context.fillText(text, 256, 78);

    context.shadowBlur = 0;
    context.font = '24px "PingFang SC", "Microsoft YaHei", sans-serif';
    context.fillStyle = '#f4c96b';
    lines.forEach((line, index) => {
      context.fillText(line, 256, 124 + index * 28);
    });
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function createFlagTexture(label: string, accentHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 160;
  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = '#fbf8ef';
    context.fillRect(0, 0, 256, 160);
    context.fillStyle = accentHex;
    context.fillRect(0, 0, 256, 42);
    context.fillRect(0, 118, 256, 42);
    context.fillStyle = '#0e1626';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.font = '700 74px "DIN Condensed", "Bebas Neue", sans-serif';
    context.fillText(label, 128, 82);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  return texture;
}

function createTowerBoardTexture(label: string, accentHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = '#fbf8ef';
    context.fillRect(0, 0, 256, 256);
    context.fillStyle = accentHex;
    context.fillRect(0, 0, 256, 54);
    context.fillRect(0, 202, 256, 54);
    context.fillStyle = '#0e1626';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.font = '700 30px "DIN Condensed", "Bebas Neue", sans-serif';
    context.fillText('LIFEGUARD', 128, 76);
    context.fillStyle = accentHex;
    context.font = '700 92px "DIN Condensed", "Bebas Neue", sans-serif';
    context.fillText(label.replace(' ST', ''), 128, 139);
    context.fillStyle = '#0e1626';
    context.font = '600 22px "DIN Condensed", "Bebas Neue", sans-serif';
    context.fillText(`${label} · SOUTH BEACH`, 128, 187);
    for (let i = 0; i < 3; i++) {
      context.strokeStyle = accentHex;
      context.lineWidth = 5;
      context.beginPath();
      context.arc(56 + i * 72, 228, 13, Math.PI * 1.05, Math.PI * 1.95);
      context.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function addBox(
  list: THREE.BufferGeometry[],
  width: number,
  height: number,
  depth: number,
  x: number,
  y: number,
  z: number,
  rotationZ = 0,
): void {
  const geometry = new THREE.BoxGeometry(width, height, depth);
  if (rotationZ !== 0) geometry.rotateZ(rotationZ);
  geometry.translate(x, y, z);
  list.push(nonIndexed(geometry));
}

function addMesh(
  group: THREE.Group,
  geometries: THREE.BufferGeometry[],
  material: THREE.Material,
  cast = true,
): void {
  if (geometries.length === 0) return;
  const mesh = new THREE.Mesh(mergeAll(geometries), material);
  mesh.castShadow = cast;
  mesh.receiveShadow = true;
  group.add(mesh);
}

function buildLifeguardTower(
  z: number,
  accentHex: string,
  cabinHex: string,
  trimHex: string,
  label: string,
  materials: MaterialSet,
  assets: AssetLoader,
  flagWaves: THREE.Mesh[],
): { group: THREE.Group; boxes: BoxCollider[]; circle: CircleCollider } {
  const group = new THREE.Group();
  group.position.set(110, getGroundHeight(110, z), z);
  group.name = `Lifeguard_${label}`;

  const creamGeometries: THREE.BufferGeometry[] = [];
  const cabinGeometries: THREE.BufferGeometry[] = [];
  const accentGeometries: THREE.BufferGeometry[] = [];
  const trimGeometries: THREE.BufferGeometry[] = [];
  const woodGeometries: THREE.BufferGeometry[] = [];
  const roofGeometries: THREE.BufferGeometry[] = [];
  const glassGeometries: THREE.BufferGeometry[] = [];
  const metalGeometries: THREE.BufferGeometry[] = [];

  const stiltHeight = 1.8;
  for (const x of [-1.55, 1.55]) {
    for (const sideZ of [-1.55, 1.55]) {
      addBox(woodGeometries, 0.2, stiltHeight, 0.2, x, stiltHeight * 0.5, sideZ);
    }
  }
  for (const sideZ of [-1.55, 1.55]) {
    addBox(woodGeometries, 3.2, 0.1, 0.1, 0, stiltHeight * 0.45, sideZ, 0.55);
    addBox(woodGeometries, 3.2, 0.1, 0.1, 0, stiltHeight * 0.45, sideZ, -0.55);
  }

  addBox(creamGeometries, 3.1, 0.72, 3.1, 0, 1.0, 0);
  addBox(woodGeometries, 4.0, 0.18, 4.0, 0, stiltHeight, 0);
  addBox(accentGeometries, 4.02, 0.1, 0.22, 0, stiltHeight + 0.05, 1.92);

  const cabinHeight = 2.2;
  addBox(cabinGeometries, 2.4, cabinHeight, 2.4, 0, stiltHeight + cabinHeight * 0.5 + 0.06, 0);
  addBox(glassGeometries, 0.1, 0.74, 1.72, 1.23, stiltHeight + 1.35, 0);
  addBox(glassGeometries, 0.1, 0.74, 1.72, -1.23, stiltHeight + 1.35, 0);
  addBox(glassGeometries, 1.5, 0.74, 0.1, 0, stiltHeight + 1.35, -1.23);
  addBox(glassGeometries, 1.6, 0.74, 0.1, 0, stiltHeight + 1.35, 1.23);

  addBox(accentGeometries, 2.46, 0.22, 0.08, 0, stiltHeight + 2.32, 1.23);
  addBox(accentGeometries, 2.46, 0.14, 0.08, 0, stiltHeight + 0.26, 1.23);
  addBox(trimGeometries, 2.6, 0.1, 0.1, 0, stiltHeight + 0.12, 1.23);

  // Broad pastel bands and white corner boards on every cabin face.
  for (const sideZ of [-1.23, 1.23]) {
    addBox(accentGeometries, 2.46, 0.4, 0.08, 0, stiltHeight + 0.52, sideZ);
    addBox(accentGeometries, 2.46, 0.34, 0.08, 0, stiltHeight + 2.3, sideZ);
  }
  for (const sideX of [-1.23, 1.23]) {
    addBox(accentGeometries, 0.08, 0.4, 2.46, sideX, stiltHeight + 0.52, 0);
    addBox(accentGeometries, 0.08, 0.34, 2.46, sideX, stiltHeight + 2.3, 0);
  }
  for (const x of [-1.25, 1.25]) {
    for (const z of [-1.25, 1.25]) {
      addBox(trimGeometries, 0.14, 2.2, 0.14, x, stiltHeight + 1.12, z);
    }
  }

  addBox(accentGeometries, 0.72, 0.82, 0.06, -0.42, stiltHeight + 1.08, 1.23, 0.18);
  addBox(trimGeometries, 0.84, 0.62, 0.06, 0.45, stiltHeight + 1.2, 1.23, -0.12);
  addBox(trimGeometries, 0.62, 0.58, 0.06, 0.2, stiltHeight + 1.15, -1.23, 0.1);

  const railHeight = 0.78;
  for (const [width, depth, x, railZ] of [
    [3.8, 0.07, 0, -1.9],
    [3.8, 0.07, 0, 1.9],
    [0.07, 3.8, 1.9, 0],
    [0.07, 3.8, -1.9, 0],
  ] as const) {
    addBox(trimGeometries, width, 0.08, depth, x, stiltHeight + railHeight, railZ);
    addBox(accentGeometries, width, 0.06, depth, x, stiltHeight + railHeight * 0.5, railZ);
  }

  const roofBase = stiltHeight + cabinHeight + 0.06;
  addBox(accentGeometries, 3.18, 0.16, 3.18, 0, roofBase + 0.06, 0);
  const mainGable = new THREE.ConeGeometry(2.75, 1.2, 4);
  mainGable.rotateY(Math.PI / 4);
  mainGable.translate(0, roofBase + 0.6, 0);
  roofGeometries.push(nonIndexed(mainGable));
  const ridge = new THREE.BoxGeometry(0.12, 0.12, 3.9);
  ridge.rotateY(Math.PI / 4);
  ridge.translate(0, roofBase + 1.2, 0);
  trimGeometries.push(nonIndexed(ridge));
  const finial = new THREE.CylinderGeometry(0.03, 0.05, 0.42, 6);
  finial.translate(0, roofBase + 1.4, 0);
  metalGeometries.push(nonIndexed(finial));

  // Inclined access ramp toward the promenade.
  addBox(woodGeometries, 3.6, 0.14, 1.4, -3.35, 0.92, 0, 0.54);
  for (const sideZ of [-0.72, 0.72]) {
    addBox(trimGeometries, 3.5, 0.28, 0.06, -3.35, 1.25, sideZ, 0.54);
  }

  // Flag pole and waving flag.
  addBox(metalGeometries, 0.06, 3.6, 0.06, 1.8, stiltHeight + 1.8, 0);
  const flagTexture = createFlagTexture(label.replace(' ST', ''), accentHex);
  const flagMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      map: flagTexture,
      side: THREE.DoubleSide,
      roughness: 0.7,
      emissive: new THREE.Color(accentHex),
      emissiveIntensity: 0.12,
    }),
  );
  const flagGeometry = new THREE.PlaneGeometry(1.25, 0.78, 8, 1);
  const flag = new THREE.Mesh(flagGeometry, flagMaterial);
  flag.position.set(2.42, stiltHeight + 3.18, 0);
  flag.rotation.y = -Math.PI * 0.5;
  flag.castShadow = true;
  group.add(flag);
  flagWaves.push(flag);

  // Large pastel station board and striped awning facing the promenade.
  const boardTexture = createTowerBoardTexture(label, accentHex);
  const boardMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      map: boardTexture,
      emissiveMap: boardTexture,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.14,
      roughness: 0.54,
    }),
  );
  const boardBacking = new THREE.Mesh(
    new THREE.BoxGeometry(0.05, 0.9, 1.56),
    materials.metal,
  );
  boardBacking.position.set(-1.27, stiltHeight + 0.63, 0);
  boardBacking.castShadow = true;
  group.add(boardBacking);
  const board = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.84), boardMaterial);
  board.position.set(-1.3, stiltHeight + 0.63, 0);
  board.rotation.y = -Math.PI * 0.5;
  group.add(board);

  const awningMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      map: createStripeTexture(accentHex),
      side: THREE.DoubleSide,
      roughness: 0.78,
    }),
  );
  const awning = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.1, 2.85), awningMaterial);
  awning.rotation.z = 0.18;
  awning.position.set(-1.72, stiltHeight + 1.92, 0);
  awning.castShadow = true;
  group.add(awning);

  addMesh(group, creamGeometries, materials.cream);
  addMesh(
    group,
    cabinGeometries,
    assets.trackMaterial(
      new THREE.MeshStandardMaterial({ color: new THREE.Color(cabinHex), roughness: 0.7 }),
    ),
  );
  addMesh(
    group,
    accentGeometries,
    assets.trackMaterial(
      new THREE.MeshStandardMaterial({ color: new THREE.Color(accentHex), roughness: 0.55 }),
    ),
  );
  addMesh(
    group,
    trimGeometries,
    assets.trackMaterial(
      new THREE.MeshStandardMaterial({ color: new THREE.Color(trimHex), roughness: 0.5 }),
    ),
  );
  addMesh(group, woodGeometries, materials.wood);
  const roofColor = new THREE.Color(cabinHex).lerp(new THREE.Color(accentHex), 0.55);
  addMesh(
    group,
    roofGeometries,
    assets.trackMaterial(
      new THREE.MeshStandardMaterial({ color: roofColor, roughness: 0.6, metalness: 0.03 }),
    ),
  );
  addMesh(group, glassGeometries, materials.glass);
  addMesh(group, metalGeometries, materials.metal);
  group.add(createGroundShadow(assets, 5.4, 5.4, 0.55));

  const cabinBox: BoxCollider = {
    minX: 110 - 2.1,
    maxX: 110 + 2.1,
    minZ: z - 2.2,
    maxZ: z + 2.2,
  };
  const rampBox: BoxCollider = {
    minX: 110 - 4.95,
    maxX: 110 - 1.75,
    minZ: z - 0.82,
    maxZ: z + 0.82,
  };
  return {
    group,
    boxes: [cabinBox, rampBox],
    circle: { x: 110, z, radius: 2.4 },
  };
}

function buildRoundaboutMonument(
  materials: MaterialSet,
  assets: AssetLoader,
): {
  group: THREE.Group;
  circles: CircleCollider[];
  neonMaterial: THREE.MeshStandardMaterial;
} {
  const group = new THREE.Group();
  group.position.set(0, PARK_Y + 0.24, 0);
  group.name = 'RoundaboutMonument';

  const stone = new THREE.Mesh(new THREE.CylinderGeometry(4.3, 4.5, 0.8, 40), materials.stone);
  stone.position.y = 0.4;
  stone.castShadow = true;
  stone.receiveShadow = true;
  group.add(stone);

  const water = new THREE.Mesh(new THREE.CylinderGeometry(3.95, 3.95, 0.12, 40), materials.water);
  water.position.y = 0.76;
  group.add(water);

  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(1.05, 1.35, 1.4, 16), materials.trim);
  pedestal.position.y = 1.38;
  pedestal.castShadow = true;
  group.add(pedestal);

  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(2.05, 1.15, 0.4, 28), materials.stone);
  bowl.position.y = 2.1;
  bowl.castShadow = true;
  group.add(bowl);

  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.66, 3.9, 10), materials.stone);
  spire.position.y = 4.15;
  spire.castShadow = true;
  group.add(spire);

  const crownMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0xffd166,
      emissive: 0xffb703,
      emissiveIntensity: 1.1,
      roughness: 0.26,
      metalness: 0.15,
    }),
  );
  const crown = new THREE.Mesh(new THREE.OctahedronGeometry(0.5, 0), crownMaterial);
  crown.position.y = 6.45;
  group.add(crown);

  // Neon gateway arch, readable from Ocean Drive.
  const archGeometries: THREE.BufferGeometry[] = [];
  const archNeonGeometries: THREE.BufferGeometry[] = [];
  for (const sideZ of [-5.2, 5.2]) {
    addBox(archGeometries, 0.8, 0.5, 0.8, 7.2, 0.25, sideZ);
    addBox(archGeometries, 0.55, 5.8, 0.55, 7.2, 3.15, sideZ);
  }
  addBox(archGeometries, 0.6, 0.7, 11.0, 7.2, 6.2, 0);
  addBox(archNeonGeometries, 0.18, 0.12, 9.4, 6.86, 6.06, 0);
  addBox(archNeonGeometries, 0.18, 0.12, 9.4, 7.54, 6.06, 0);

  const archMesh = new THREE.Mesh(mergeAll(archGeometries), materials.cream);
  archMesh.castShadow = true;
  archMesh.receiveShadow = true;
  group.add(archMesh);

  const neonMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0x35e6d0,
      emissive: 0x35e6d0,
      emissiveIntensity: 0.6,
      roughness: 0.28,
      metalness: 0.1,
    }),
  );
  const archNeon = new THREE.Mesh(mergeAll(archNeonGeometries), neonMaterial);
  group.add(archNeon);

  const archTexture = createNeonPanelTexture('SUNSET COAST', '#35e6d0', ['日落海岸 · 棕榈环岛']);
  const archSignMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      map: archTexture,
      emissiveMap: archTexture,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.75,
      roughness: 0.3,
    }),
  );
  for (const sideX of [6.78, 7.62]) {
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(9.6, 1.35), archSignMaterial);
    panel.position.set(sideX, 6.2, 0);
    panel.rotation.y = sideX < 7.2 ? -Math.PI / 2 : Math.PI / 2;
    group.add(panel);
  }

  // Basin uplights.
  const lightMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0x35e6d0,
      emissive: 0x35e6d0,
      emissiveIntensity: 0.8,
      roughness: 0.3,
    }),
  );
  const lightGeometry = new THREE.BoxGeometry(0.12, 0.06, 1.8);
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2;
    const light = new THREE.Mesh(lightGeometry, lightMaterial);
    light.position.set(Math.cos(angle) * 4.0, 0.82, Math.sin(angle) * 4.0);
    light.rotation.y = -angle;
    group.add(light);
  }

  return {
    group,
    circles: [
      { x: 0, z: 0, radius: ROUNDABOUT_INNER_R - 2.2 },
      { x: 7.2, z: -5.2, radius: 0.65 },
      { x: 7.2, z: 5.2, radius: 0.65 },
    ],
    neonMaterial,
  };
}

function buildBeachBar(
  assets: AssetLoader,
  materials: MaterialSet,
): { group: THREE.Group; box: BoxCollider; interactable: Interactable } {
  const group = new THREE.Group();
  group.position.set(86, getGroundHeight(86, 58), 58);
  group.name = 'BeachBar';

  const coral = assets.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xee9a85, roughness: 0.72 }),
  );
  const seafoam = assets.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xa6d7c7, roughness: 0.68 }),
  );
  const warm = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0xffc873,
      emissive: 0xffb45c,
      emissiveIntensity: 0.75,
      roughness: 0.3,
    }),
  );
  const bodyMaterial = assets.loadPbrMaterial({
    folder: 'blue_plaster_wall',
    tintHex: '#efdcc4',
    roughness: 0.84,
    metalness: 0,
    normalScale: 0.3,
  });

  const body = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.7, 3.4), bodyMaterial);
  body.position.y = 1.35;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  const baseSkirt = new THREE.Mesh(new THREE.BoxGeometry(4.36, 0.46, 3.56), coral);
  baseSkirt.position.y = 0.23;
  baseSkirt.castShadow = true;
  baseSkirt.receiveShadow = true;
  group.add(baseSkirt);

  const windowFrame = new THREE.Mesh(new THREE.BoxGeometry(2.75, 1.85, 0.08), seafoam);
  windowFrame.position.set(0, 1.8, 1.72);
  group.add(windowFrame);
  const barInteriorTexture = createCafeInteriorTexture('#ee9a85');
  const barMenuTexture = createMenuBoardTexture('#ee9a85');
  const southWindow = new THREE.Mesh(
    new THREE.BoxGeometry(2.4, 1.52, 0.1),
    assets.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: barInteriorTexture,
        emissiveMap: barInteriorTexture,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.34,
        roughness: 0.3,
        metalness: 0.12,
      }),
    ),
  );
  southWindow.position.set(0, 1.8, 1.79);
  group.add(southWindow);

  const barMenu = new THREE.Mesh(
    new THREE.PlaneGeometry(0.72, 0.96),
    assets.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: barMenuTexture,
        emissiveMap: barMenuTexture,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.2,
        roughness: 0.45,
      }),
    ),
  );
  barMenu.position.set(1.55, 1.82, 1.82);
  group.add(barMenu);

  for (const x of [-2.0, 2.0]) {
    for (const z of [-1.6, 1.6]) {
      const column = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.19, 3.0, 10), seafoam);
      column.position.set(x, 1.5, z);
      column.castShadow = true;
      group.add(column);
    }
  }

  const counter = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.35, 2.6), warm);
  counter.position.set(-2.13, 1.55, 0);
  group.add(counter);
  const counterShelf = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.12, 2.8), materials.wood);
  counterShelf.position.set(-2.32, 1.1, 0);
  counterShelf.castShadow = true;
  group.add(counterShelf);

  const eyebrow = new THREE.Mesh(new THREE.BoxGeometry(5.0, 0.18, 4.1), seafoam);
  eyebrow.position.y = 3.02;
  eyebrow.castShadow = true;
  group.add(eyebrow);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.32, 3.8), coral);
  roof.position.y = 3.26;
  roof.castShadow = true;
  group.add(roof);

  const awning = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.1, 3.6), coral);
  awning.rotation.z = -0.18;
  awning.position.set(-3.1, 2.7, 0);
  awning.castShadow = true;
  group.add(awning);

  const signTexture = createNeonPanelTexture('BEACH BAR', '#ff3b6b', ['海滩酒吧 · 冰饮']);
  const signMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      map: signTexture,
      emissiveMap: signTexture,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.75,
      roughness: 0.32,
      metalness: 0.08,
    }),
  );
  const signBacking = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.72, 0.1), materials.metal);
  signBacking.position.set(0, 3.55, 2.2);
  group.add(signBacking);
  const southSign = new THREE.Mesh(new THREE.PlaneGeometry(2.76, 0.62), signMaterial);
  southSign.position.set(0, 3.55, 2.26);
  group.add(southSign);

  const awningTexture = createStripeTexture('#ee9a85');
  const awningMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      map: awningTexture,
      side: THREE.DoubleSide,
      roughness: 0.8,
    }),
  );
  const southAwning = new THREE.Mesh(new THREE.BoxGeometry(3.05, 0.1, 1.5), awningMaterial);
  southAwning.rotation.x = 0.2;
  southAwning.position.set(0, 2.72, 2.32);
  southAwning.castShadow = true;
  group.add(southAwning);

  const fascia = new THREE.Mesh(new THREE.BoxGeometry(4.62, 0.22, 3.82), materials.trim);
  fascia.position.y = 3.12;
  fascia.castShadow = true;
  group.add(fascia);

  for (let i = 0; i < 4; i++) {
    const stool = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.26, 0.08, 12), coral);
    stool.position.set(-3.1, 0.85, -1.5 + i);
    stool.castShadow = true;
    group.add(stool);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.06, 0.82, 6), materials.metal);
    leg.position.set(-3.1, 0.42, -1.5 + i);
    group.add(leg);
  }

  const bulbMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0xffe2a8,
      emissive: 0xffc36a,
      emissiveIntensity: 1.8,
      roughness: 0.3,
    }),
  );
  const bulbs = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.055, 8, 6),
    bulbMaterial,
    6,
  );
  const bulbDummy = new THREE.Object3D();
  for (let i = 0; i < 6; i++) {
    bulbDummy.position.set(-1.75 + i * 0.7, 2.58, 1.88);
    bulbDummy.updateMatrix();
    bulbs.setMatrixAt(i, bulbDummy.matrix);
  }
  bulbs.instanceMatrix.needsUpdate = true;
  group.add(bulbs);
  group.add(createGroundShadow(assets, 5.6, 4.4, 0.55));

  return {
    group,
    box: { minX: 86 - 2.5, maxX: 86 + 2.5, minZ: 58 - 2.0, maxZ: 58 + 2.0 },
    interactable: {
      x: 86,
      z: 58,
      radius: 4.4,
      label: '海滩酒吧',
      prompt: '查看海滩酒吧',
      detail: '海滩酒吧 · 冰饮与落日，外卖取餐点',
    },
  };
}

function buildParkKiosk(
  z: number,
  accent: number,
  assets: AssetLoader,
  materials: MaterialSet,
): { group: THREE.Group; box: BoxCollider; interactable: Interactable } {
  const group = new THREE.Group();
  group.position.set(62, PARK_Y + 0.04, z);
  group.name = `ParkKiosk_${z}`;

  const accentMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({ color: accent, roughness: 0.68 }),
  );
  const bodyTint = new THREE.Color(accent).lerp(new THREE.Color('#fbf8ef'), 0.58).getHex();
  const bodyMaterial = assets.loadPbrMaterial({
    folder: 'blue_plaster_wall',
    tintHex: bodyTint,
    roughness: 0.82,
    metalness: 0,
    normalScale: 0.3,
  });
  const cream = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.8, 3.6), bodyMaterial);
  cream.position.y = 1.44;
  cream.castShadow = true;
  cream.receiveShadow = true;
  group.add(cream);

  const plinth = new THREE.Mesh(new THREE.BoxGeometry(4.58, 0.32, 3.8), accentMaterial);
  plinth.position.y = 0.16;
  plinth.castShadow = true;
  group.add(plinth);

  const interiorTexture = createCafeInteriorTexture(`#${new THREE.Color(accent).getHexString()}`);
  const menuTexture = createMenuBoardTexture(`#${new THREE.Color(accent).getHexString()}`);
  const interiorMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      map: interiorTexture,
      emissiveMap: interiorTexture,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.32,
      roughness: 0.32,
      metalness: 0.12,
    }),
  );
  const southWindow = new THREE.Mesh(
    new THREE.BoxGeometry(2.5, 1.45, 0.1),
    interiorMaterial,
  );
  southWindow.position.set(0, 1.7, 1.83);
  group.add(southWindow);
  const westWindow = new THREE.Mesh(
    new THREE.BoxGeometry(0.1, 1.4, 2.2),
    interiorMaterial,
  );
  westWindow.position.set(-2.23, 1.7, 0);
  group.add(westWindow);

  const serviceCounter = new THREE.Mesh(
    new THREE.BoxGeometry(2.8, 0.16, 0.42),
    materials.wood,
  );
  serviceCounter.position.set(0, 0.95, 2.01);
  serviceCounter.castShadow = true;
  group.add(serviceCounter);

  const menuBoard = new THREE.Mesh(
    new THREE.PlaneGeometry(0.64, 0.96),
    assets.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: menuTexture,
        emissiveMap: menuTexture,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.22,
        roughness: 0.42,
      }),
    ),
  );
  menuBoard.position.set(1.62, 1.52, 1.86);
  group.add(menuBoard);

  const windowTrim = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.7, 0.06), materials.trim);
  windowTrim.position.set(0, 1.72, 1.79);
  group.add(windowTrim);
  const sideTrim = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.65, 2.5), materials.trim);
  sideTrim.position.set(-2.2, 1.72, 0);
  group.add(sideTrim);

  const awningTexture = createStripeTexture(`#${new THREE.Color(accent).getHexString()}`);
  const awningMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      map: awningTexture,
      side: THREE.DoubleSide,
      roughness: 0.8,
    }),
  );
  const awning = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.1, 1.35), awningMaterial);
  awning.rotation.x = 0.2;
  awning.position.set(0, 2.6, 2.4);
  awning.castShadow = true;
  group.add(awning);

  const signTexture = createNeonPanelTexture('CAFE', `#${new THREE.Color(accent).getHexString()}`, [
    '海滨咖啡',
  ]);
  const signMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      map: signTexture,
      emissiveMap: signTexture,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.75,
      roughness: 0.32,
    }),
  );
  const signBacking = new THREE.Mesh(new THREE.BoxGeometry(3.25, 0.94, 0.1), materials.metal);
  signBacking.position.set(0, 3.62, 2.16);
  group.add(signBacking);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.08, 0.82), signMaterial);
  sign.position.set(0, 3.62, 2.22);
  group.add(sign);

  const roof = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.24, 4.3), accentMaterial);
  roof.position.y = 3.0;
  roof.castShadow = true;
  group.add(roof);

  const eyebrow = new THREE.Mesh(new THREE.BoxGeometry(5.5, 0.16, 4.6), materials.trim);
  eyebrow.position.y = 3.16;
  group.add(eyebrow);

  const glow = new THREE.Mesh(
    new THREE.BoxGeometry(0.16, 1.2, 2.9),
    assets.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffc873,
        emissive: 0xffb45c,
        emissiveIntensity: 0.7,
        roughness: 0.3,
      }),
    ),
  );
  glow.position.set(2.22, 1.7, 0);
  group.add(glow);

  for (let i = 0; i < 3; i++) {
    const stool = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.25, 0.08, 12), accentMaterial);
    stool.position.set(3.2, 0.82, -1.0 + i);
    stool.castShadow = true;
    group.add(stool);
  }

  group.add(createGroundShadow(assets, 5.2, 4.3, 0.5));

  return {
    group,
    box: { minX: 62 - 2.4, maxX: 62 + 2.4, minZ: z - 2.0, maxZ: z + 2.0 },
    interactable: {
      x: 62,
      z,
      radius: 4.2,
      label: '海滨咖啡亭',
      prompt: '查看咖啡亭',
      detail: '海滨咖啡亭 · 冰咖啡与海景露台',
    },
  };
}

function buildWayfindingPylon(
  assets: AssetLoader,
  materials: MaterialSet,
): { group: THREE.Group; circle: CircleCollider; interactable: Interactable } {
  const group = new THREE.Group();
  group.position.set(53.0, PARK_Y, 91.5);
  group.rotation.y = -1.1;
  group.name = 'OceanDriveWayfinding';

  const stoneMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x6d6256, roughness: 0.88, metalness: 0.04 }),
  );
  const brassMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xb98b4a, roughness: 0.34, metalness: 0.7 }),
  );
  const panelTexture = createNeonPanelTexture('OCEAN DRIVE', '#35e6d0', ['海洋大道 · 落日海岸']);
  const panelMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      map: panelTexture,
      emissiveMap: panelTexture,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.72,
      roughness: 0.4,
      metalness: 0.08,
    }),
  );

  const plinth = new THREE.Mesh(
    new THREE.CylinderGeometry(0.5, 0.64, 0.2, 12),
    stoneMaterial,
  );
  plinth.position.y = 0.1;
  plinth.castShadow = true;
  plinth.receiveShadow = true;
  group.add(plinth);

  const bevel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.42, 0.5, 0.14, 12),
    stoneMaterial,
  );
  bevel.position.y = 0.27;
  bevel.castShadow = true;
  bevel.receiveShadow = true;
  group.add(bevel);

  const collar = new THREE.Mesh(
    new THREE.CylinderGeometry(0.2, 0.24, 0.16, 12),
    brassMaterial,
  );
  collar.position.y = 0.42;
  collar.castShadow = true;
  group.add(collar);

  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.12, 1.75, 10),
    materials.metal,
  );
  shaft.position.y = 1.33;
  shaft.castShadow = true;
  group.add(shaft);

  const backing = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.96, 1.9), brassMaterial);
  backing.position.y = 2.68;
  backing.castShadow = true;
  group.add(backing);

  for (const side of [-1, 1] as const) {
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(1.68, 0.82), panelMaterial);
    panel.position.set(side * 0.053, 2.68, 0);
    panel.rotation.y = side < 0 ? -Math.PI * 0.5 : Math.PI * 0.5;
    group.add(panel);
  }

  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.28, 0.12, 8), brassMaterial);
  cap.position.y = 3.22;
  cap.castShadow = true;
  group.add(cap);
  const finial = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), brassMaterial);
  finial.position.y = 3.36;
  finial.castShadow = true;
  group.add(finial);

  const contactShadow = createGroundShadow(assets, 2.0, 2.0, 0.45);
  group.add(contactShadow);

  return {
    group,
    circle: { x: 53.0, z: 91.5, radius: 0.62 },
    interactable: {
      x: 53.0,
      z: 91.5,
      radius: 8.0,
      label: '海洋大道',
      prompt: '查看路牌',
      detail: '海洋大道 · 黄金时刻 18:42，西侧酒店群，东侧白沙滩',
    },
  };
}

function buildDistantSkyline(
  assets: AssetLoader,
): { mesh: THREE.Mesh; material: THREE.MeshStandardMaterial } {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = '#5a5670';
    context.fillRect(0, 0, 256, 512);
    for (let y = 20; y < 500; y += 22) {
      for (let x = 12; x < 246; x += 26) {
        const lit = (x * 13 + y * 7) % 13 < 3;
        context.fillStyle = lit ? 'rgba(255, 214, 148, 0.45)' : 'rgba(42, 40, 58, 0.55)';
        context.fillRect(x, y, 12, 7);
      }
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;

  const towerPositions: ReadonlyArray<readonly [number, number, number, number, number]> = [
    [-254, -175, 26, 48, 24],
    [-268, -96, 22, 64, 22],
    [-260, -18, 28, 56, 24],
    [-274, 62, 24, 70, 22],
    [-256, 144, 24, 52, 22],
    [-248, 206, 22, 42, 20],
    [-190, -264, 24, 50, 22],
    [-112, -268, 22, 56, 22],
    [-142, 266, 26, 54, 22],
    [-72, 262, 22, 44, 20],
  ];

  const geometries: THREE.BufferGeometry[] = [];
  for (const [x, z, width, height, depth] of towerPositions) {
    const lower = new THREE.BoxGeometry(width, height * 0.7, depth);
    lower.translate(x, height * 0.35 - 0.5, z);
    const upper = new THREE.BoxGeometry(width * 0.7, height * 0.3, depth * 0.7);
    upper.translate(x, height * 0.7 + height * 0.15 - 0.5, z);
    const crown = new THREE.BoxGeometry(width * 0.36, height * 0.13, depth * 0.36);
    crown.translate(x, height + height * 0.065 - 0.5, z);
    const spire = new THREE.CylinderGeometry(0.2, 0.44, 8, 6);
    spire.translate(x, height + height * 0.12 + 3, z);
    geometries.push(nonIndexed(lower), nonIndexed(upper), nonIndexed(crown), nonIndexed(spire));
  }

  const material = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      map: texture,
      emissiveMap: texture,
      emissive: new THREE.Color(0xffc988),
      emissiveIntensity: 0.05,
      roughness: 0.86,
      metalness: 0.05,
    }),
  );
  const mesh = new THREE.Mesh(mergeAll(geometries), material);
  mesh.name = 'DistantSkyline';
  return { mesh, material };
}

export async function buildLandmarks(assets: AssetLoader): Promise<LandmarksResult> {
  const group = new THREE.Group();
  group.name = 'Landmarks';
  const boxes: BoxCollider[] = [];
  const circles: CircleCollider[] = [];
  const solids: SolidCollider[] = [];
  const interactables: Interactable[] = [];
  const flagWaves: THREE.Mesh[] = [];

  const materials = createMaterials(assets);

  const neonPanels: THREE.MeshStandardMaterial[] = [];

  const monument = buildRoundaboutMonument(materials, assets);
  group.add(monument.group);
  circles.push(...monument.circles);
  interactables.push({
    x: 0,
    z: 0,
    radius: 9.5,
    label: '棕榈环岛',
    prompt: '查看环岛纪念碑',
    detail: '棕榈环岛 · 落日海岸霓虹拱门与七棕榈喷泉',
  });

  for (const tower of LIFEGUARD_POSITIONS) {
    const result = buildLifeguardTower(
      tower.z,
      tower.accent,
      tower.cabin,
      tower.trim,
      tower.label,
      materials,
      assets,
      flagWaves,
    );
    group.add(result.group);
    for (const box of result.boxes) {
      boxes.push(box);
      solids.push({
        minX: box.minX,
        maxX: box.maxX,
        minY: BEACH_Y,
        maxY: BEACH_Y + (box.minX < 107.5 ? 2.2 : 5.4),
        minZ: box.minZ,
        maxZ: box.maxZ,
      });
    }
    interactables.push({
      x: 110,
      z: tower.z,
      radius: 6,
      label: `救生塔 ${tower.label}`,
      prompt: '查看救生塔',
      detail: `救生塔 ${tower.label} · 珊瑚色救生高脚屋与海景瞭望台`,
    });
  }

  const [crateGltf, hydrantGltf, crateEntry, hydrantEntry] = await Promise.all([
    assets.loadGltfById('prop_crate'),
    assets.loadGltfById('prop_hydrant'),
    assets.getModelEntry('prop_crate'),
    assets.getModelEntry('prop_hydrant'),
  ]);

  const bar = buildBeachBar(assets, materials);
  group.add(bar.group);
  boxes.push(bar.box);
  solids.push({
    minX: bar.box.minX,
    maxX: bar.box.maxX,
    minY: BEACH_Y,
    maxY: BEACH_Y + 3.6,
    minZ: bar.box.minZ,
    maxZ: bar.box.maxZ,
  });
  interactables.push(bar.interactable);

  const kioskA = buildParkKiosk(-55, 0xf3d98c, assets, materials);
  const kioskB = buildParkKiosk(55, 0xee9a85, assets, materials);
  group.add(kioskA.group, kioskB.group);
  boxes.push(kioskA.box, kioskB.box);
  solids.push(
    {
      minX: kioskA.box.minX,
      maxX: kioskA.box.maxX,
      minY: PARK_Y,
      maxY: PARK_Y + 3.4,
      minZ: kioskA.box.minZ,
      maxZ: kioskA.box.maxZ,
    },
    {
      minX: kioskB.box.minX,
      maxX: kioskB.box.maxX,
      minY: PARK_Y,
      maxY: PARK_Y + 3.4,
      minZ: kioskB.box.minZ,
      maxZ: kioskB.box.maxZ,
    },
  );
  interactables.push(kioskA.interactable, kioskB.interactable);

  const addPropClone = (
    gltf: GLTF,
    entry: { bounds: { minY: number } },
    x: number,
    z: number,
    yaw: number,
    lift = 0,
  ): void => {
    const prop = gltf.scene.clone(true);
    const ground = getGroundHeight(x, z);
    prop.position.set(x, ground - entry.bounds.minY + lift, z);
    prop.rotation.y = yaw;
    prop.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.castShadow = true;
        object.receiveShadow = true;
      }
    });
    group.add(prop);
    const shadow = createGroundShadow(assets, 1.2, 1.2, 0.38);
    shadow.position.set(x, ground + 0.022, z);
    group.add(shadow);
  };

  addPropClone(hydrantGltf, hydrantEntry, -142.0, -22.0, 0.3);
  addPropClone(hydrantGltf, hydrantEntry, -97.5, 40.0, -0.4);
  circles.push({ x: -142.0, z: -22.0, radius: 0.38 }, { x: -97.5, z: 40.0, radius: 0.38 });

  addPropClone(crateGltf, crateEntry, -140.5, -118.0, 0.25);
  addPropClone(crateGltf, crateEntry, -140.0, -117.2, -0.35);
  addPropClone(crateGltf, crateEntry, -140.5, -118.0, 0.45, 0.8);
  circles.push({ x: -140.3, z: -117.6, radius: 0.62 });

  const pylon = buildWayfindingPylon(assets, materials);
  group.add(pylon.group);
  circles.push(pylon.circle);
  interactables.push(pylon.interactable);

  const skyline = buildDistantSkyline(assets);
  group.add(skyline.mesh);

  neonPanels.push(monument.neonMaterial);
  let landmarkTwilight = 0;

  const twilightMaterials = new Set<THREE.MeshStandardMaterial>();
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (
        material instanceof THREE.MeshStandardMaterial &&
        material.emissiveMap &&
        material.emissiveIntensity >= 0.5
      ) {
        twilightMaterials.add(material);
      }
    }
  });

  return {
    group,
    boxes,
    circles,
    solids,
    interactables,
    update: (elapsed: number) => {
      for (let index = 0; index < flagWaves.length; index++) {
        const flag = flagWaves[index];
        if (!flag) continue;
        const positions = flag.geometry.getAttribute('position');
        for (let i = 0; i < positions.count; i++) {
          const x = positions.getX(i);
          const t = (x + 0.625) / 1.25;
          positions.setZ(i, Math.sin(elapsed * 4.2 + t * 4.5 + index) * 0.12 * t);
        }
        positions.needsUpdate = true;
        flag.geometry.computeVertexNormals();
      }
      for (const material of neonPanels) {
        material.emissiveIntensity =
          THREE.MathUtils.lerp(0.25, 2.4, landmarkTwilight) + Math.sin(elapsed * 1.4) * 0.04;
      }
    },
    setTwilightFactor: (factor: number) => {
      const t = THREE.MathUtils.clamp(factor, 0, 1);
      landmarkTwilight = t;
      skyline.material.emissiveIntensity = THREE.MathUtils.lerp(0.05, 1.1, t);
      for (const material of twilightMaterials) {
        material.emissiveIntensity = THREE.MathUtils.lerp(0.25, 2.4, t);
      }
    },
  };
}
