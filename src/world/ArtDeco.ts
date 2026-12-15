import { SERVICES } from '../gameplay/Services';
import * as THREE from 'three';
import { type AssetLoader } from '../core/AssetLoader';
import { type BoxCollider, type SolidCollider } from './CollisionWorld';
import { createRoundedMass, mergeAll, nonIndexed } from './geom';
import { CITY_BLOCKS, SIDEWALK_Y, type Rect } from './WorldLayout';

export interface BuildingCollider extends BoxCollider {
  height: number;
  name: string;
}

export interface ArtDecoResult {
  group: THREE.Group;
  boxes: BoxCollider[];
  solids: SolidCollider[];
  setTwilightFactor: (factor: number) => void;
}

interface Palette {
  facade: string;
  trim: string;
  neon: string;
  awning: string;
}

interface BuildingSpec {
  cx: number;
  cz: number;
  depthX: number;
  widthZ: number;
  floors: number;
  palette: Palette;
  sign: string;
  front: 'east' | 'west' | 'north' | 'south';
  cafe: boolean;
  hero: boolean;
  portholes?: boolean;
  totalHeight?: number;
}

const PALETTES: readonly Palette[] = [
  { facade: '#f7f1e4', trim: '#a6d7c7', neon: '#ff3b6b', awning: '#e8897a' },
  { facade: '#a6d7c7', trim: '#f3d98c', neon: '#35e6d0', awning: '#3f8f83' },
  { facade: '#f3d98c', trim: '#fbf8ef', neon: '#ff3b6b', awning: '#d97c68' },
  { facade: '#ee9a85', trim: '#f7f1e4', neon: '#35e6d0', awning: '#2f6f76' },
  { facade: '#a8d4e4', trim: '#f7f1e4', neon: '#ff3b6b', awning: '#3a6f8d' },
  { facade: '#f2c3bd', trim: '#a6d7c7', neon: '#35e6d0', awning: '#b06070' },
];

const NAMES = [
  'MARLIN',
  'PENGUIN',
  'SHELBORNE',
  'ASTOR',
  'TIDES',
  'NASSAU',
  'STARLIGHT',
  'ESSEX',
  'IMPERIAL',
  'CENTURY',
  'WEBSTER',
  'VICTOR',
  'COLONY',
  'BEACON',
  'CAVALIER',
  'CLEVELAND',
  'CARDINAL',
  'BREAKWATER',
  'LESLIE',
  'AVALON',
  'SURFCOMBER',
  'PALM SUITES',
  'DECO INN',
  'SEABREEZE',
];

function createWindowTexture(lit: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 192;
  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = '#f1eadf';
    context.fillRect(0, 0, 256, 192);
    const inset = 9;
    const glassX = inset;
    const glassY = inset;
    const glassW = 256 - inset * 2;
    const glassH = 192 - inset * 2;

    const gradient = context.createLinearGradient(0, glassY, 0, glassY + glassH);
    if (lit) {
      gradient.addColorStop(0, '#ffd98e');
      gradient.addColorStop(0.52, '#f0a25c');
      gradient.addColorStop(1, '#7f432f');
    } else {
      gradient.addColorStop(0, '#26455c');
      gradient.addColorStop(0.55, '#31586f');
      gradient.addColorStop(1, '#172b3b');
    }
    context.fillStyle = gradient;
    context.fillRect(glassX, glassY, glassW, glassH);

    if (!lit) {
      context.fillStyle = 'rgba(255, 196, 148, 0.22)';
      context.beginPath();
      context.moveTo(glassX, glassY);
      context.lineTo(glassX + glassW * 0.62, glassY);
      context.lineTo(glassX + glassW * 0.22, glassY + glassH);
      context.lineTo(glassX, glassY + glassH);
      context.closePath();
      context.fill();
    } else {
      const glow = context.createRadialGradient(128, 58, 4, 128, 62, 82);
      glow.addColorStop(0, 'rgba(255, 248, 218, 0.9)');
      glow.addColorStop(1, 'rgba(255, 190, 100, 0)');
      context.fillStyle = glow;
      context.fillRect(glassX, glassY, glassW, glassH);
    }

    context.fillStyle = '#f7f1e6';
    context.fillRect(glassX + glassW / 3 - 3, glassY, 6, glassH);
    context.fillRect(glassX + (glassW * 2) / 3 - 3, glassY, 6, glassH);
    context.fillRect(glassX, glassY + glassH * 0.48 - 3, glassW, 6);
    context.fillRect(0, 0, 256, 7);
    context.fillRect(0, 185, 256, 7);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function createStorefrontTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const context = canvas.getContext('2d');
  if (context) {
    const background = context.createLinearGradient(0, 0, 0, 192);
    background.addColorStop(0, '#182430');
    background.addColorStop(0.52, '#3d2c26');
    background.addColorStop(1, '#141118');
    context.fillStyle = background;
    context.fillRect(0, 0, 512, 192);

    for (const x of [54, 148, 256, 364, 458]) {
      const glow = context.createRadialGradient(x, 68, 4, x, 72, 54);
      glow.addColorStop(0, 'rgba(255, 224, 165, 0.72)');
      glow.addColorStop(0.45, 'rgba(255, 174, 88, 0.28)');
      glow.addColorStop(1, 'rgba(255, 150, 70, 0)');
      context.fillStyle = glow;
      context.fillRect(x - 58, 12, 116, 132);
      context.fillStyle = '#382129';
      context.fillRect(x - 1, 0, 2, 61);
      context.fillStyle = '#fff2af';
      context.beginPath();
      context.arc(x, 70, 10, 0, Math.PI * 2);
      context.fill();
    }

    context.fillStyle = '#141016';
    context.fillRect(0, 142, 512, 50);
    context.fillStyle = '#735340';
    context.fillRect(0, 134, 512, 8);
    context.fillStyle = '#ece5d8';
    context.fillRect(0, 0, 512, 10);
    context.fillRect(0, 42, 512, 7);
    for (let x = 0; x <= 512; x += 64) {
      context.fillRect(x - 4, 0, 8, 192);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function createSignTexture(text: string, neonHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = '#151222';
    context.fillRect(0, 0, 512, 128);
    context.strokeStyle = neonHex;
    context.lineWidth = 5;
    context.strokeRect(8, 8, 496, 112);
    context.strokeStyle = 'rgba(244, 201, 107, 0.65)';
    context.lineWidth = 1.5;
    context.strokeRect(16, 16, 480, 96);

    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.font = '700 52px "Arial Narrow", "DIN Condensed", "Bebas Neue", sans-serif';
    context.shadowColor = neonHex;
    context.shadowBlur = 14;
    context.fillStyle = neonHex;
    context.fillText(text, 256, 64);
    context.shadowBlur = 0;
    context.fillStyle = '#fff8ef';
    context.fillText(text, 256, 64);

    context.fillStyle = neonHex;
    context.fillRect(46, 98, 420, 2);
    context.beginPath();
    context.arc(34, 99, 4, 0, Math.PI * 2);
    context.arc(478, 99, 4, 0, Math.PI * 2);
    context.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function createAwningTexture(stripeHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  if (context) {
    const stripes = 8;
    const width = 256 / stripes;
    for (let i = 0; i < stripes; i++) {
      context.fillStyle = i % 2 === 0 ? stripeHex : '#f7f2e8';
      context.fillRect(i * width, 0, width, 128);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

function insetRect(block: Rect, amount: number): Rect {
  return {
    minX: block.minX + amount,
    maxX: block.maxX - amount,
    minZ: block.minZ + amount,
    maxZ: block.maxZ - amount,
  };
}

function buildSpecs(): BuildingSpec[] {
  const specs: BuildingSpec[] = [];

  const heroes: BuildingSpec[] = [
    {
      cx: 9,
      cz: 60,
      depthX: 20,
      widthZ: 32,
      floors: 4,
      palette: PALETTES[0]!,
      sign: 'CARLYLE',
      front: 'east',
      cafe: true,
      hero: true,
      totalHeight: 15.2,
    },
    {
      cx: 10,
      cz: -62,
      depthX: 18,
      widthZ: 30,
      floors: 3,
      palette: PALETTES[1]!,
      sign: 'CRESCENT',
      front: 'east',
      cafe: true,
      hero: true,
      portholes: true,
      totalHeight: 11.8,
    },
    {
      cx: 1,
      cz: 128,
      depthX: 36,
      widthZ: 24,
      floors: 5,
      palette: PALETTES[3]!,
      sign: 'OCEAN PLAZA',
      front: 'east',
      cafe: true,
      hero: true,
      totalHeight: 18.2,
    },
  ];
  specs.push(...heroes);

  const eastRow: Array<{
    cz: number;
    widthZ: number;
    depthX: number;
    floors: number;
    paletteIndex: number;
    name: string;
    cafe: boolean;
  }> = [
    { cz: -184, widthZ: 22, depthX: 18, floors: 4, paletteIndex: 5, name: 'BREAKWATER', cafe: true },
    { cz: -156, widthZ: 26, depthX: 20, floors: 5, paletteIndex: 4, name: 'CAVALIER', cafe: true },
    { cz: -105, widthZ: 22, depthX: 18, floors: 3, paletteIndex: 2, name: 'COLONY', cafe: true },
    { cz: -85, widthZ: 12, depthX: 17, floors: 3, paletteIndex: 1, name: 'BEACON', cafe: false },
    { cz: -40, widthZ: 12, depthX: 17, floors: 3, paletteIndex: 1, name: 'AVALON', cafe: true },
    { cz: 39, widthZ: 9, depthX: 17, floors: 4, paletteIndex: 0, name: 'SEABREEZE', cafe: true },
    { cz: 81, widthZ: 8, depthX: 16, floors: 3, paletteIndex: 2, name: 'SURFCOMBER', cafe: true },
    { cz: 100, widthZ: 28, depthX: 20, floors: 4, paletteIndex: 5, name: 'STARLIGHT', cafe: true },
    { cz: 152, widthZ: 22, depthX: 18, floors: 3, paletteIndex: 2, name: 'CLEVELAND', cafe: true },
    { cz: 182, widthZ: 26, depthX: 20, floors: 4, paletteIndex: 0, name: 'CARDINAL', cafe: true },
  ];
  eastRow.forEach((row) => {
    specs.push({
      cx: 9,
      cz: row.cz,
      depthX: row.depthX,
      widthZ: row.widthZ,
      floors: row.floors,
      palette: PALETTES[row.paletteIndex % PALETTES.length]!,
      sign: row.name,
      front: 'east',
      cafe: row.cafe,
      hero: false,
    });
  });

  const innerBuildings: BuildingSpec[] = [
    { cx: -59, cz: -100, depthX: 38, widthZ: 34, floors: 3, palette: PALETTES[4]!, sign: 'PENGUIN', front: 'east', cafe: false, hero: false },
    { cx: -59, cz: -50, depthX: 38, widthZ: 38, floors: 4, palette: PALETTES[1]!, sign: 'ASTOR', front: 'east', cafe: false, hero: false },
    { cx: -59, cz: 50, depthX: 38, widthZ: 38, floors: 5, palette: PALETTES[2]!, sign: 'NASSAU', front: 'east', cafe: false, hero: false },
    { cx: -59, cz: 100, depthX: 38, widthZ: 34, floors: 3, palette: PALETTES[5]!, sign: 'ESSEX', front: 'east', cafe: false, hero: false },
    { cx: -44, cz: -181, depthX: 28, widthZ: 18, floors: 4, palette: PALETTES[3]!, sign: 'IMPERIAL', front: 'west', cafe: false, hero: false },
    { cx: -44, cz: -158, depthX: 28, widthZ: 21, floors: 3, palette: PALETTES[5]!, sign: 'VICTOR', front: 'west', cafe: false, hero: false },
    { cx: -44, cz: 158, depthX: 28, widthZ: 21, floors: 5, palette: PALETTES[1]!, sign: 'CENTURY', front: 'west', cafe: false, hero: false },
    { cx: -44, cz: 180, depthX: 28, widthZ: 17, floors: 4, palette: PALETTES[0]!, sign: 'WEBSTER', front: 'west', cafe: false, hero: false },
  ];
  specs.push(...innerBuildings);

  const genericBlocks = CITY_BLOCKS.filter((block) => block.maxX <= -96);
  let nameIndex = 0;
  let paletteIndex = 0;
  genericBlocks.forEach((block, blockIndex) => {
    const inner = insetRect(block, 5);
    const span = inner.maxZ - inner.minZ;
    const gap = 3;
    const third = span / 3;
    const parts: ReadonlyArray<readonly [number, number]> = [
      [inner.minZ, inner.minZ + third - gap * 0.5],
      [inner.minZ + third + gap * 0.5, inner.minZ + third * 2 - gap * 0.5],
      [inner.minZ + third * 2 + gap * 0.5, inner.maxZ],
    ];
    const front: BuildingSpec['front'] = block.minX <= -156 ? 'east' : 'west';
    parts.forEach(([z0, z1], partIndex) => {
      const widthZ = z1 - z0;
      if (widthZ < 10) return;
      const palette = PALETTES[(paletteIndex + blockIndex + partIndex) % PALETTES.length]!;
      specs.push({
        cx: (inner.minX + inner.maxX) * 0.5,
        cz: (z0 + z1) * 0.5,
        depthX: inner.maxX - inner.minX,
        widthZ,
        floors: 3 + ((blockIndex + partIndex) % 3),
        palette,
        sign: NAMES[nameIndex % NAMES.length]!,
        front,
        cafe: partIndex === 0 && (blockIndex + partIndex) % 2 === 0,
        hero: false,
      });
      nameIndex++;
      paletteIndex++;
    });
  });

  return specs;
}

export function buildArtDecoDistrict(assets: AssetLoader): ArtDecoResult {
  const group = new THREE.Group();
  group.name = 'ArtDecoWestDistrict';
  const boxes: BoxCollider[] = [];
  const solids: SolidCollider[] = [];

  const specs = buildSpecs();

  const facadeBuckets = new Map<string, THREE.BufferGeometry[]>();
  const trimBuckets = new Map<string, THREE.BufferGeometry[]>();
  const glassGeometries: THREE.BufferGeometry[] = [];
  const warmWindowGeometries: THREE.BufferGeometry[] = [];
  const storefrontGeometries: THREE.BufferGeometry[] = [];
  const metalGeometries: THREE.BufferGeometry[] = [];
  const awningBuckets = new Map<string, THREE.BufferGeometry[]>();
  const neonStripBuckets = new Map<string, THREE.BufferGeometry[]>();
  const signMeshes: THREE.Mesh[] = [];
  const neonMaterials: THREE.MeshStandardMaterial[] = [];
  const bulbPositions: THREE.Vector3[] = [];

  interface UmbrellaPlacement {
    x: number;
    y: number;
    z: number;
    color: string;
    yaw: number;
  }
  const umbrellaPlacements: UmbrellaPlacement[] = [];

  const push = (
    map: Map<string, THREE.BufferGeometry[]>,
    key: string,
    geometry: THREE.BufferGeometry,
  ): void => {
    const list = map.get(key);
    if (list) list.push(geometry);
    else map.set(key, [geometry]);
  };

  const addPanel = (
    list: THREE.BufferGeometry[],
    width: number,
    height: number,
    depth: number,
    x: number,
    y: number,
    z: number,
  ): void => {
    const geometry = new THREE.BoxGeometry(width, height, depth);
    geometry.translate(x, y, z);
    list.push(nonIndexed(geometry));
  };

  const awningTextures = new Map<string, THREE.CanvasTexture>();
  const signTextureCache = new Map<string, THREE.CanvasTexture>();

  const createFaceSign = (
    texture: THREE.CanvasTexture,
    width: number,
    height: number,
    thickness: number,
    faceIndex: number,
    intensity: number,
    axis: 'x' | 'z' = 'x',
    posX = 0,
    posY = 0,
    posZ = 0,
  ): { mesh: THREE.Mesh; material: THREE.MeshStandardMaterial } => {
    const signMaterial = assets.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: texture,
        emissiveMap: texture,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.25,
        roughness: 0.3,
        metalness: 0.08,
      }),
    );
    signMaterial.userData.sunsetBase = 0.35;
    signMaterial.userData.sunsetDusk = Math.min(3.4, intensity * 1.15);
    neonMaterials.push(signMaterial);

    const backingGeo =
      axis === 'x'
        ? new THREE.BoxGeometry(thickness, height, width)
        : new THREE.BoxGeometry(width, height, thickness);
    backingGeo.translate(posX, posY, posZ);
    metalGeometries.push(nonIndexed(backingGeo));

    const faceGeo = new THREE.PlaneGeometry(width, height);
    const halfT = thickness * 0.5 + 0.006;
    if (faceIndex === 0) {
      faceGeo.rotateY(Math.PI * 0.5);
      faceGeo.translate(posX + halfT, posY, posZ);
    } else if (faceIndex === 1) {
      faceGeo.rotateY(-Math.PI * 0.5);
      faceGeo.translate(posX - halfT, posY, posZ);
    } else if (faceIndex === 4) {
      faceGeo.translate(posX, posY, posZ + halfT);
    } else {
      faceGeo.rotateY(Math.PI);
      faceGeo.translate(posX, posY, posZ - halfT);
    }
    const mesh = new THREE.Mesh(faceGeo, signMaterial);
    return { mesh, material: signMaterial };
  };

  specs.forEach((spec, index) => {
    const baseY = SIDEWALK_Y;
    const groundHeight = 4.2;
    const upperHeight = 3.2;
    const massHeight =
      spec.totalHeight !== undefined
        ? spec.floors === 4
          ? 13.8
          : spec.floors === 3
            ? 10.6
            : 17.0
        : groundHeight + (spec.floors - 1) * upperHeight;
    const totalHeight =
      spec.totalHeight ?? massHeight + (spec.hero ? 2.0 : 1.25);
    const facetRadius = THREE.MathUtils.clamp(
      Math.min(spec.widthZ * 0.14, spec.depthX * 0.16),
      1.5,
      2.5,
    );

    const minX = spec.cx - spec.depthX * 0.5;
    const maxX = spec.cx + spec.depthX * 0.5;
    const minZ = spec.cz - spec.widthZ * 0.5;
    const maxZ = spec.cz + spec.widthZ * 0.5;

    const body = createRoundedMass(spec.depthX, massHeight, spec.widthZ, facetRadius, 6);
    body.translate(spec.cx, baseY, spec.cz);
    push(facadeBuckets, spec.palette.facade, body);

    const plinth = createRoundedMass(spec.depthX + 0.34, 0.62, spec.widthZ + 0.34, facetRadius + 0.1, 4);
    plinth.translate(spec.cx, baseY, spec.cz);
    push(trimBuckets, spec.palette.trim, plinth);

    // Horizontal eyebrows wrap each floor and throw the long sunset shadows.
    for (let floor = 0; floor < spec.floors; floor++) {
      const eyebrowY = baseY + groundHeight + floor * upperHeight - 0.16;
      const projection = spec.hero ? (floor === 0 ? 2.54 : 1.32 + index * .14) : .7;
      const eyebrow = createRoundedMass(
        spec.depthX + projection * 2,
        spec.hero ? .29 : .2,
        spec.widthZ + projection * 2,
        facetRadius + projection - .3,
        5,
      );
      eyebrow.translate(spec.cx, eyebrowY, spec.cz);
      push(trimBuckets, spec.palette.trim, eyebrow);
      if (spec.hero) {
        const reveal = createRoundedMass(spec.depthX + projection * 2 + .06, .085,
          spec.widthZ + projection * 2 + .06, facetRadius + projection - .27);
        reveal.translate(spec.cx, eyebrowY + .10, spec.cz);
        if (floor === 0) push(neonStripBuckets, spec.palette.neon, reveal);
        else push(facadeBuckets, spec.palette.facade, reveal);
      }
    }

    const roofCap = createRoundedMass(
      spec.depthX + 0.5,
      0.34,
      spec.widthZ + 0.5,
      facetRadius + 0.2,
      5,
    );
    roofCap.translate(spec.cx, baseY + massHeight - 0.12, spec.cz);
    push(trimBuckets, spec.palette.trim, roofCap);

    // Central stepped parapet fin.
    const finWidth = spec.hero ? Math.min(3.2, spec.widthZ * 0.16) : Math.min(2.4, spec.widthZ * 0.14);
    const finHeight = totalHeight - massHeight;
    const finDepth = 1.5;
    const fin = new THREE.BoxGeometry(finDepth, finHeight, finWidth);
    fin.translate(maxX - finDepth * 0.5 - 0.1, baseY + massHeight + finHeight * 0.5, spec.cz);
    push(facadeBuckets, spec.palette.facade, nonIndexed(fin));

    // Layered cornice plus stepped side parapets break up the roofline.
    for (let layer = 0; layer < 2; layer++) {
      const cornice = createRoundedMass(
        spec.depthX + 1.0 - layer * 0.3,
        0.16,
        spec.widthZ + 1.0 - layer * 0.3,
        Math.max(facetRadius - layer * 0.12, 1.0),
        4,
      );
      cornice.translate(spec.cx, baseY + massHeight - 0.34 - layer * 0.22, spec.cz);
      push(trimBuckets, spec.palette.trim, cornice);
    }

    const parapetHeight = 0.34 + (index % 4) * 0.15;
    const parapetWidth = Math.min(1.7, spec.widthZ * 0.14);
    for (const direction of [-1, 1]) {
      const stepZ = spec.cz + direction * (finWidth * 0.5 + parapetWidth * 0.5 + 0.55);
      const step = new THREE.BoxGeometry(1.25, parapetHeight, parapetWidth);
      step.translate(maxX - 0.62, baseY + massHeight + parapetHeight * 0.5, stepZ);
      push(facadeBuckets, spec.palette.facade, nonIndexed(step));
      const stepCap = new THREE.BoxGeometry(1.45, 0.12, parapetWidth + 0.18);
      stepCap.translate(
        maxX - 0.62,
        baseY + massHeight + parapetHeight + 0.03,
        stepZ,
      );
      push(trimBuckets, spec.palette.trim, nonIndexed(stepCap));
    }

    // Occasional setback roof tier adds block-to-block height variation.
    if (!spec.hero && index % 4 === 1) {
      const tierHeight = 0.9 + (index % 3) * 0.22;
      const tier = createRoundedMass(
        spec.depthX * 0.62,
        tierHeight,
        spec.widthZ * 0.56,
        Math.max(facetRadius * 0.6, 1.0),
        4,
      );
      tier.translate(
        spec.cx - spec.depthX * 0.12,
        baseY + massHeight + tierHeight * 0.5,
        spec.cz,
      );
      push(facadeBuckets, spec.palette.facade, tier);
      const tierCap = createRoundedMass(
        spec.depthX * 0.64,
        0.14,
        spec.widthZ * 0.58,
        Math.max(facetRadius * 0.62, 1.0),
        4,
      );
      tierCap.translate(
        spec.cx - spec.depthX * 0.12,
        baseY + massHeight + tierHeight + 0.05,
        spec.cz,
      );
      push(trimBuckets, spec.palette.trim, tierCap);
    }

    const finCap = new THREE.BoxGeometry(finDepth + 0.4, 0.28, finWidth + 0.6);
    finCap.translate(maxX - finDepth * 0.5 - 0.1, baseY + massHeight + finHeight + 0.02, spec.cz);
    push(trimBuckets, spec.palette.trim, nonIndexed(finCap));
    const spire = new THREE.CylinderGeometry(0.035, 0.06, 2.6, 6);
    spire.translate(maxX - finDepth * 0.5 - 0.1, baseY + massHeight + finHeight + 1.3, spec.cz);
    metalGeometries.push(nonIndexed(spire));

    if (spec.hero) {
      const finStep = new THREE.BoxGeometry(finDepth * 0.72, 0.34, finWidth * 0.68);
      finStep.translate(
        maxX - finDepth * 0.5 - 0.1,
        baseY + massHeight + finHeight + 0.22,
        spec.cz,
      );
      push(trimBuckets, spec.palette.trim, nonIndexed(finStep));
    }

    if (!spec.hero && (spec.cafe || index % 3 === 1)) {
      const crownWidth = spec.widthZ * (index % 2 === 0 ? 0.44 : 0.56);
      const crownBand = new THREE.BoxGeometry(0.16, 0.12, crownWidth);
      crownBand.translate(maxX + 0.08, baseY + massHeight + 0.12, spec.cz);
      push(neonStripBuckets, spec.palette.neon, nonIndexed(crownBand));
      const crownReturn = new THREE.BoxGeometry(0.16, 0.1, 0.16);
      crownReturn.translate(maxX + 0.08, baseY + massHeight + 0.12, spec.cz - crownWidth * 0.5);
      push(neonStripBuckets, spec.palette.neon, nonIndexed(crownReturn));
    }

    // Rooftop equipment: antennas, water tanks and compact HVAC boxes.
    if (index % 3 === 0 || spec.hero) {
      const antenna = new THREE.CylinderGeometry(0.035, 0.055, 4.2, 6);
      antenna.translate(minX + spec.depthX * 0.24, baseY + massHeight + 2.1, spec.cz + spec.widthZ * 0.12);
      metalGeometries.push(nonIndexed(antenna));
      const crossbar = new THREE.BoxGeometry(1.4, 0.04, 0.04);
      crossbar.translate(minX + spec.depthX * 0.24, baseY + massHeight + 3.55, spec.cz + spec.widthZ * 0.12);
      metalGeometries.push(nonIndexed(crossbar));
    }
    if (index % 4 === 0) {
      const tankX = minX + spec.depthX * 0.32;
      const tankZ = spec.cz - spec.widthZ * 0.26;
      const tank = new THREE.CylinderGeometry(1.05, 1.05, 1.55, 14);
      tank.translate(tankX, baseY + massHeight + 0.86, tankZ);
      metalGeometries.push(nonIndexed(tank));
      for (const legX of [-0.62, 0.62]) {
        const leg = new THREE.BoxGeometry(0.08, 0.85, 0.08);
        leg.translate(tankX + legX, baseY + massHeight + 0.42, tankZ);
        metalGeometries.push(nonIndexed(leg));
      }
    }
    if (index % 5 === 0) {
      const hvac = new THREE.BoxGeometry(1.9, 0.62, 1.3);
      hvac.translate(
        spec.cx + spec.depthX * 0.18,
        baseY + massHeight + 0.34,
        spec.cz + spec.widthZ * 0.24,
      );
      metalGeometries.push(nonIndexed(hvac));
    }

    // Fluted central tower rises from the marquee to the stepped parapet.
    if (spec.hero) {
      for (let rib = -2; rib <= 2; rib++) {
        const top = totalHeight - Math.abs(rib) * .46;
        const height = top - 6.24;
        const flute = createRoundedMass(1.95, height, .48, .23);
        flute.translate(maxX + .76, baseY + 6.24, spec.cz + rib * .58);
        push(trimBuckets, spec.palette.trim, flute);
        const inlay = new THREE.CylinderGeometry(.058, .058, height - .32, 8);
        inlay.translate(maxX + 1.74, baseY + 6.24 + height / 2, spec.cz + rib * .58);
        push(neonStripBuckets, spec.palette.neon, nonIndexed(inlay));
      }
    }

    // Upper-floor windows on all four facades.
    const upperFloors = spec.floors - 1;
    const addWindowGrid = (
      face: 'east' | 'west' | 'north' | 'south',
      facadeLength: number,
      facePosition: (y: number, along: number) => [number, number, number],
    ): void => {
      const count = Math.max(2, Math.min(8, Math.floor((facadeLength - 2) / 3.1)));
      for (let floor = 0; floor < upperFloors; floor++) {
        const floorY = baseY + groundHeight + floor * upperHeight + 1.72;
        for (let bay = 0; bay < count; bay++) {
          const along = -facadeLength * 0.5 + ((bay + 0.5) / count) * facadeLength;
          const [wx, wy, wz] = facePosition(floorY, along);
          const lit = (index * 7 + floor * 3 + bay * 5) % 4 === 0;
          const target = lit ? warmWindowGeometries : glassGeometries;
          if (spec.hero && face === 'east') {
            if (floor === 0 && Math.abs(along) < 4) continue;
            if (spec.portholes || bay === 0 || bay === count - 1) {
              const disc = new THREE.CylinderGeometry(.76, .76, .16, 32);
              disc.rotateZ(Math.PI / 2);
              disc.translate(wx, wy, wz);
              target.push(nonIndexed(disc));
              const rim = new THREE.TorusGeometry(.79, .115, 8, 32);
              rim.rotateY(Math.PI / 2);
              rim.translate(wx + .12, wy, wz);
              push(trimBuckets, spec.palette.trim, nonIndexed(rim));
              continue;
            }
          }
          if (face === 'east' || face === 'west') {
            addPanel(target, 0.13, 1.76, 1.36, wx, wy, wz);
            const outward = face === 'east' ? 0.14 : -0.14;
            const sill = new THREE.BoxGeometry(0.42, 0.1, 1.5);
            sill.translate(wx + outward, wy - 0.94, wz);
            push(trimBuckets, spec.palette.trim, nonIndexed(sill));
            const lintel = new THREE.BoxGeometry(0.38, 0.08, 1.5);
            lintel.translate(wx + outward * 0.86, wy + 0.94, wz);
            push(trimBuckets, spec.palette.trim, nonIndexed(lintel));
            const mullion = new THREE.BoxGeometry(0.07, 1.72, 0.07);
            mullion.translate(wx + outward, wy, wz);
            push(trimBuckets, spec.palette.trim, nonIndexed(mullion));
            for (const side of [-0.72, 0.72]) {
              const jamb = new THREE.BoxGeometry(0.11, 1.84, 0.08);
              jamb.translate(wx + outward, wy, wz + side);
              push(trimBuckets, spec.palette.trim, nonIndexed(jamb));
            }
          } else {
            addPanel(target, 1.36, 1.76, 0.13, wx, wy, wz);
            const outward = face === 'south' ? 0.14 : -0.14;
            const sill = new THREE.BoxGeometry(1.5, 0.1, 0.42);
            sill.translate(wx, wy - 0.94, wz + outward);
            push(trimBuckets, spec.palette.trim, nonIndexed(sill));
            const lintel = new THREE.BoxGeometry(1.5, 0.08, 0.38);
            lintel.translate(wx, wy + 0.94, wz + outward * 0.86);
            push(trimBuckets, spec.palette.trim, nonIndexed(lintel));
            const mullion = new THREE.BoxGeometry(0.07, 1.72, 0.07);
            mullion.translate(wx, wy, wz + outward);
            push(trimBuckets, spec.palette.trim, nonIndexed(mullion));
            for (const side of [-0.72, 0.72]) {
              const jamb = new THREE.BoxGeometry(0.08, 1.84, 0.11);
              jamb.translate(wx + side, wy, wz + outward);
              push(trimBuckets, spec.palette.trim, nonIndexed(jamb));
            }
          }
        }
      }
    };

    addWindowGrid('east', spec.widthZ, (y, along) => [maxX + 0.07, y, spec.cz + along]);
    addWindowGrid('west', spec.widthZ, (y, along) => [minX - 0.07, y, spec.cz + along]);
    addWindowGrid('north', spec.depthX, (y, along) => [spec.cx + along, y, minZ - 0.07]);
    addWindowGrid('south', spec.depthX, (y, along) => [spec.cx + along, y, maxZ + 0.07]);

    // Ground-floor display windows keep side walls from reading as blank slabs.
    const sideDisplayCount = Math.max(2, Math.min(4, Math.floor((spec.depthX - 3) / 5)));
    for (const sideZ of [minZ - 0.075, maxZ + 0.075]) {
      for (let bay = 0; bay < sideDisplayCount; bay++) {
        const x =
          spec.cx - spec.depthX * 0.3 + (bay / Math.max(1, sideDisplayCount - 1)) * spec.depthX * 0.6;
        addPanel(storefrontGeometries, 2.2, 2.15, 0.15, x, baseY + 1.58, sideZ);
      }
    }

    const service = SERVICES.find(site => site.z === spec.cz &&
      Math.min(Math.abs(site.x - minX), Math.abs(site.x - maxX)) < 6);
    if (service) {
      const cafe = service.kind === 'cafe';
      const face = cafe ? maxX : minX;
      const out = cafe ? 1 : -1;
      const span = cafe ? 5.2 : 7.4;
      const reach = cafe ? 2.7 : 4.1;
      const slab = (depth: number, height: number, width: number, offset: number, y: number) => {
        const shape = createRoundedMass(depth, height, width, Math.min(depth * .22, .9));
        shape.translate(face + out * offset, baseY + y, spec.cz);
        return shape;
      };
      push(trimBuckets, spec.palette.trim, slab(reach, .26, span, reach / 2, 3.32));
      push(neonStripBuckets, service.color, slab(reach + .04, .09, span + .05, reach / 2, 3.39));
      const label = createFaceSign(createSignTexture(service.name + '  $' + service.price, service.color),
        span * .79, .96, .14, cafe ? 0 : 1, 2.8, 'x', face + out * (reach - .16),
        baseY + 2.83, spec.cz);
      label.material.userData.sunsetBase = 1.25;
      signMeshes.push(label.mesh);
      if (cafe) {
        push(facadeBuckets, '#21655d', slab(.94, .94, 3.9, .78, 0));
        push(trimBuckets, '#fff1d3', slab(1.12, .1, 4.1, .78, .94));
        push(neonStripBuckets, service.color, slab(.98, .07, 3.95, .78, .79));
        const counter = { minX: face, maxX: face + 1.34, minZ: spec.cz - 2, maxZ: spec.cz + 2 };
        boxes.push(counter);
        solids.push({ ...counter, minY: baseY, maxY: baseY + 1.04 });
        for (const offset of [-.85, -.55, .75]) {
          const cup = new THREE.CylinderGeometry(.085, .058, .19, 16);
          cup.translate(face + .95, baseY + 1.135, spec.cz + offset);
          push(trimBuckets, '#fff1d3', nonIndexed(cup));
        }
      } else {
        addPanel(metalGeometries, .14, 3.18, 5.6, face - .15, baseY + 1.59, spec.cz);
        for (let row = 1; row < 13; row++) {
          addPanel(metalGeometries, .09, .045, 5.56, face - .24, baseY + row * .24, spec.cz);
        }
        for (const side of [-1, 1]) {
          const jamb = new THREE.CylinderGeometry(.105, .105, 3.32, 12);
          jamb.translate(face - .29, baseY + 1.66, spec.cz + side * 2.85);
          push(neonStripBuckets, service.color, nonIndexed(jamb));
          const stripe = new THREE.PlaneGeometry(5.1, .13);
          stripe.rotateX(-Math.PI / 2);
          stripe.translate(face - 3.1, baseY + .024, spec.cz + side * 2.75);
          push(neonStripBuckets, service.color, nonIndexed(stripe));
        }
      }
    }

    // Street-level storefront, columns and awning on the primary facade.
    const frontWidth = spec.front === 'east' || spec.front === 'west' ? spec.widthZ : spec.depthX;
    const storefrontWidth = frontWidth * 0.7;
    const storefrontHeight = 2.75;
    const awningWidth = frontWidth * 0.76;
    let awningCenterX = spec.cx;
    let awningCenterZ = spec.cz;
    let awningRotation = 0;
    let awningIsEastWest = true;

    if (spec.front === 'east' || spec.front === 'west') {
      const faceX = spec.front === 'east' ? maxX + 0.05 : minX - 0.05;
      addPanel(storefrontGeometries, 0.16, storefrontHeight, storefrontWidth, faceX, baseY + storefrontHeight * 0.5 + 0.26, spec.cz);
      for (let bay = -3; bay <= 3; bay++) {
        if (service?.kind === 'cafe' && Math.abs(bay) < 2) continue;
        const colZ = spec.cz + (bay / 3) * storefrontWidth * 0.5;
        const column = new THREE.CylinderGeometry(0.19, 0.24, groundHeight - 0.12, 10);
        column.translate(
          faceX + (spec.front === 'east' ? 0.5 : -0.5),
          baseY + (groundHeight - 0.12) * 0.5,
          colZ,
        );
        push(trimBuckets, spec.palette.trim, nonIndexed(column));
      }
      awningCenterX = spec.front === 'east' ? maxX + 1.12 : minX - 1.12;
      awningRotation = spec.front === 'east' ? -0.19 : 0.19;

      const signWidth = Math.min(frontWidth * 0.5, spec.hero ? 8.0 : 5.6);
      const signHeight = spec.hero ? 1.45 : 1.1;
      const signKey = `${spec.sign}:${spec.palette.neon}`;
      let signTexture = signTextureCache.get(signKey);
      if (!signTexture) {
        signTexture = createSignTexture(spec.sign, spec.palette.neon);
        signTextureCache.set(signKey, signTexture);
      }
      const eastFace = spec.front === 'east';
      const signFaceX = eastFace ? maxX : minX;
      const direction = eastFace ? 1 : -1;
      const signY = baseY + groundHeight + 1.18;
      const { mesh: signMesh } = createFaceSign(
        signTexture,
        signWidth,
        signHeight,
        0.18,
        eastFace ? 0 : 1,
        spec.hero ? 3.1 : 2.5,
        'x',
        signFaceX + direction * 0.86,
        signY,
        spec.cz,
      );
      signMeshes.push(signMesh);

      const backing = new THREE.BoxGeometry(0.12, signHeight + 0.24, signWidth + 0.26);
      backing.translate(signFaceX + direction * 0.74, signY, spec.cz);
      metalGeometries.push(nonIndexed(backing));

      for (const zOffset of [-signWidth * 0.32, signWidth * 0.32]) {
        const rod = new THREE.BoxGeometry(0.64, 0.05, 0.05);
        rod.translate(signFaceX + direction * 0.44, signY, spec.cz + zOffset);
        metalGeometries.push(nonIndexed(rod));
      }
      for (const yOffset of [-1, 1]) {
        const lip = new THREE.BoxGeometry(0.06, 0.05, signWidth * 0.94);
        lip.translate(
          signFaceX + direction * 0.98,
          signY + yOffset * (signHeight * 0.5 + 0.06),
          spec.cz,
        );
        push(neonStripBuckets, spec.palette.neon, nonIndexed(lip));
      }

      if (eastFace) {
        const sideSignWidth = Math.min(spec.widthZ * 0.4, 5.0);
        const sideSignHeight = Math.min(1.15, sideSignWidth / 4.2);
        const sideZ = maxZ + 0.86;
        const { mesh: sideSign } = createFaceSign(
          signTexture,
          sideSignWidth,
          sideSignHeight,
          0.18,
          4,
          spec.hero ? 2.9 : 2.3,
          'z',
          spec.cx,
          baseY + groundHeight + 1.0,
          sideZ,
        );
        signMeshes.push(sideSign);

        const sideBacking = new THREE.BoxGeometry(sideSignWidth + 0.26, sideSignHeight + 0.24, 0.12);
        sideBacking.translate(spec.cx, baseY + groundHeight + 1.0, maxZ + 0.74);
        metalGeometries.push(nonIndexed(sideBacking));

        for (const xOffset of [-sideSignWidth * 0.32, sideSignWidth * 0.32]) {
          const rod = new THREE.BoxGeometry(0.05, 0.05, 0.64);
          rod.translate(spec.cx + xOffset, baseY + groundHeight + 1.0, maxZ + 0.44);
          metalGeometries.push(nonIndexed(rod));
        }
        for (const yOffset of [-1, 1]) {
          const lip = new THREE.BoxGeometry(sideSignWidth * 0.94, 0.05, 0.06);
          lip.translate(
            spec.cx,
            baseY + groundHeight + 1.0 + yOffset * (sideSignHeight * 0.5 + 0.06),
            maxZ + 0.98,
          );
          push(neonStripBuckets, spec.palette.neon, nonIndexed(lip));
        }
      }
    } else {
      const faceZ = spec.front === 'south' ? maxZ + 0.05 : minZ - 0.05;
      addPanel(storefrontGeometries, storefrontWidth, storefrontHeight, 0.16, spec.cx, baseY + storefrontHeight * 0.5 + 0.26, faceZ);
      for (let bay = -3; bay <= 3; bay++) {
        const colX = spec.cx + (bay / 3) * storefrontWidth * 0.5;
        const column = new THREE.CylinderGeometry(0.19, 0.24, groundHeight - 0.12, 10);
        column.translate(
          colX,
          baseY + (groundHeight - 0.12) * 0.5,
          faceZ + (spec.front === 'south' ? 0.5 : -0.5),
        );
        push(trimBuckets, spec.palette.trim, nonIndexed(column));
      }
      awningCenterZ = spec.front === 'south' ? maxZ + 1.12 : minZ - 1.12;
      awningRotation = spec.front === 'south' ? 0.19 : -0.19;
      awningIsEastWest = false;

      const signWidth = Math.min(frontWidth * 0.5, spec.hero ? 8.0 : 5.6);
      const signHeight = spec.hero ? 1.45 : 1.1;
      const signKey = `${spec.sign}:${spec.palette.neon}`;
      let signTexture = signTextureCache.get(signKey);
      if (!signTexture) {
        signTexture = createSignTexture(spec.sign, spec.palette.neon);
        signTextureCache.set(signKey, signTexture);
      }
      const southFace = spec.front === 'south';
      const signFaceZ = southFace ? maxZ : minZ;
      const direction = southFace ? 1 : -1;
      const signY = baseY + groundHeight + 1.18;
      const { mesh: signMesh } = createFaceSign(
        signTexture,
        signWidth,
        signHeight,
        0.18,
        southFace ? 4 : 5,
        spec.hero ? 3.1 : 2.5,
        'z',
        spec.cx,
        signY,
        signFaceZ + direction * 0.86,
      );
      signMeshes.push(signMesh);

      const backing = new THREE.BoxGeometry(signWidth + 0.26, signHeight + 0.24, 0.12);
      backing.translate(spec.cx, signY, signFaceZ + direction * 0.74);
      metalGeometries.push(nonIndexed(backing));

      for (const xOffset of [-signWidth * 0.32, signWidth * 0.32]) {
        const rod = new THREE.BoxGeometry(0.05, 0.05, 0.64);
        rod.translate(spec.cx + xOffset, signY, signFaceZ + direction * 0.44);
        metalGeometries.push(nonIndexed(rod));
      }
      for (const yOffset of [-1, 1]) {
        const lip = new THREE.BoxGeometry(signWidth * 0.94, 0.05, 0.06);
        lip.translate(
          spec.cx,
          signY + yOffset * (signHeight * 0.5 + 0.06),
          signFaceZ + direction * 0.98,
        );
        push(neonStripBuckets, spec.palette.neon, nonIndexed(lip));
      }
    }

    if (spec.hero || spec.cafe) {
      const awningGeometry = awningIsEastWest
        ? new THREE.BoxGeometry(2.35, 0.12, awningWidth)
        : new THREE.BoxGeometry(awningWidth, 0.12, 2.35);
      if (awningIsEastWest) {
        awningGeometry.rotateZ(awningRotation);
        awningGeometry.translate(awningCenterX, baseY + 3.52, awningCenterZ);
      } else {
        awningGeometry.rotateX(awningRotation);
        awningGeometry.translate(awningCenterX, baseY + 3.52, awningCenterZ);
      }
      push(awningBuckets, spec.palette.awning, nonIndexed(awningGeometry));

      for (let rib = -1; rib <= 1; rib++) {
        const ribGeometry = awningIsEastWest
          ? new THREE.BoxGeometry(2.2, 0.04, 0.05)
          : new THREE.BoxGeometry(0.05, 0.04, 2.2);
        ribGeometry.translate(
          awningCenterX,
          baseY + 3.44,
          awningCenterZ + (awningIsEastWest ? rib * awningWidth * 0.27 : 0),
        );
        if (!awningIsEastWest) {
          ribGeometry.translate(
            (spec.cx - awningCenterX) * 0 + rib * awningWidth * 0.27,
            0,
            0,
          );
        }
        metalGeometries.push(nonIndexed(ribGeometry));
      }
    }

    // Side-wall pilasters and cornices keep flanking street faces from reading blank.
    if (spec.front === 'east' || spec.front === 'west') {
      for (const sideZ of [minZ - 0.08, maxZ + 0.08]) {
        const cornice = new THREE.BoxGeometry(spec.depthX + 0.5, 0.34, 0.2);
        cornice.translate(spec.cx, baseY + massHeight - 0.12, sideZ);
        push(trimBuckets, spec.palette.trim, nonIndexed(cornice));

        const midBand = new THREE.BoxGeometry(spec.depthX + 0.24, 0.1, 0.12);
        midBand.translate(spec.cx, baseY + groundHeight - 0.2, sideZ);
        push(trimBuckets, spec.palette.trim, nonIndexed(midBand));

        for (let bay = 0; bay < 5; bay++) {
          const pilasterX = minX + ((bay + 0.5) / 5) * spec.depthX;
          const pilaster = new THREE.BoxGeometry(0.22, groundHeight, 0.16);
          pilaster.translate(pilasterX, baseY + groundHeight * 0.5, sideZ);
          push(trimBuckets, spec.palette.trim, nonIndexed(pilaster));
        }
      }
    }

    if ((spec.front === 'east' || spec.front === 'west') && (spec.hero || spec.cafe)) {
      const sideAwningWidth = Math.min(spec.depthX * 0.62, 11);
      for (const [sideZ, rotation] of [
        [maxZ + 0.9, 0.18],
        [minZ - 0.9, -0.18],
      ] as const) {
        const sideAwning = new THREE.BoxGeometry(sideAwningWidth, 0.12, 1.7);
        sideAwning.rotateX(rotation);
        sideAwning.translate(spec.cx, baseY + 3.34, sideZ);
        push(awningBuckets, spec.palette.awning, nonIndexed(sideAwning));
      }

      const sideCafeColor = spec.hero ? '#fbf8ef' : spec.palette.awning;
      umbrellaPlacements.push(
        {
          x: spec.cx - 4,
          y: baseY,
          z: maxZ + 2.35,
          color: sideCafeColor,
          yaw: index * 0.4,
        },
        {
          x: spec.cx + 4,
          y: baseY,
          z: minZ - 2.35,
          color: sideCafeColor,
          yaw: index * 0.4 + 1.2,
        },
      );
    }

    // Rooftop neon crown for hero hotels.
    if (spec.hero) {
      const neonBand = new THREE.BoxGeometry(0.22, 0.16, spec.widthZ * 0.72);
      neonBand.translate(maxX + 0.15, baseY + massHeight + 0.42, spec.cz);
      push(neonStripBuckets, spec.palette.neon, nonIndexed(neonBand));
      const sideBand = new THREE.BoxGeometry(spec.depthX * 0.5, 0.14, 0.22);
      sideBand.translate(spec.cx, baseY + massHeight + 0.3, minZ - 0.1);
      push(neonStripBuckets, spec.palette.neon, nonIndexed(sideBand));

      const roofSignWidth = Math.min(spec.widthZ * 0.6, 10);
      const roofSignTexture = createSignTexture(spec.sign, spec.palette.neon);
      const { mesh: roofSign } = createFaceSign(
        roofSignTexture,
        roofSignWidth,
        1.3,
        0.24,
        0,
        3.3,
        'x',
        maxX + 0.2,
        baseY + massHeight + 1.1,
        spec.cz,
      );
      signMeshes.push(roofSign);
    }

    // Café umbrellas, bistro tables and warm bulb strings.
    if (spec.cafe || spec.hero) {
      const cafeColor = spec.hero ? '#fbf8ef' : spec.palette.awning;
      const count =
        spec.hero && spec.sign === 'CARLYLE'
          ? 8
          : spec.hero
            ? 4
            : 2;
      const rows = count > 2 ? 2 : 1;
      for (let i = 0; i < count; i++) {
        const column = i % Math.ceil(count / rows);
        const row = Math.floor(i / Math.ceil(count / rows));
        const spread = spec.widthZ * 0.28;
        const along = -spread + ((column + 0.5) / Math.ceil(count / rows)) * spread * 2;
        if (spec.front === 'east') {
          umbrellaPlacements.push({
            x: maxX + 2.6 + row * 2.4,
            y: SIDEWALK_Y,
            z: spec.cz + along,
            color: cafeColor,
            yaw: index * 0.7 + row,
          });
        } else if (spec.front === 'west') {
          umbrellaPlacements.push({
            x: minX - 2.6 - row * 2.4,
            y: SIDEWALK_Y,
            z: spec.cz + along,
            color: cafeColor,
            yaw: index * 0.7 + row,
          });
        } else if (spec.front === 'south') {
          umbrellaPlacements.push({
            x: spec.cx + along,
            y: SIDEWALK_Y,
            z: maxZ + 2.6 + row * 2.4,
            color: cafeColor,
            yaw: index * 0.7 + row,
          });
        } else {
          umbrellaPlacements.push({
            x: spec.cx + along,
            y: SIDEWALK_Y,
            z: minZ - 2.6 - row * 2.4,
            color: cafeColor,
            yaw: index * 0.7 + row,
          });
        }
      }

      const bulbCount = spec.hero ? 19 : 5;
      for (let i = 0; i < bulbCount; i++) {
        const along = -awningWidth * 0.44 + (i / Math.max(1, bulbCount - 1)) * awningWidth * 0.88;
        if (spec.front === 'east') {
          bulbPositions.push(new THREE.Vector3(maxX + 2.2, baseY + 3.15, spec.cz + along));
        } else if (spec.front === 'west') {
          bulbPositions.push(new THREE.Vector3(minX - 2.2, baseY + 3.15, spec.cz + along));
        } else if (spec.front === 'south') {
          bulbPositions.push(new THREE.Vector3(spec.cx + along, baseY + 3.15, maxZ + 2.2));
        } else {
          bulbPositions.push(new THREE.Vector3(spec.cx + along, baseY + 3.15, minZ - 2.2));
        }
      }
    }

    boxes.push({
      minX: minX - 0.3,
      maxX: maxX + 0.3,
      minZ: minZ - 0.3,
      maxZ: maxZ + 0.3,
    });
    solids.push({
      minX: minX - 0.3,
      maxX: maxX + 0.3,
      minY: baseY,
      maxY: baseY + totalHeight,
      minZ: minZ - 0.3,
      maxZ: maxZ + 0.3,
    });
  });

  for (const [hex, geometries] of facadeBuckets) {
    const material = assets.loadPbrMaterial({
      folder: 'blue_plaster_wall',
      tintHex: hex,
      roughness: 0.75,
      metalness: 0,
      normalScale: 0.22,
    });
    const mesh = new THREE.Mesh(mergeAll(geometries), material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  for (const [hex, geometries] of trimBuckets) {
    const material = assets.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(hex),
        roughness: 0.66,
        metalness: 0.02,
      }),
    );
    const mesh = new THREE.Mesh(mergeAll(geometries), material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  const coolWindowTexture = createWindowTexture(false);
  const warmWindowTexture = createWindowTexture(true);
  const storefrontTexture = createStorefrontTexture();

  const glassMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      map: coolWindowTexture,
      roughness: 0.12,
      metalness: 0.25,
    }),
  );
  if (glassGeometries.length > 0) {
    group.add(new THREE.Mesh(mergeAll(glassGeometries), glassMaterial));
  }

  const warmWindowMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      map: warmWindowTexture,
      emissiveMap: warmWindowTexture,
      emissive: new THREE.Color(0xffc873),
      emissiveIntensity: 0.03,
      roughness: 0.2,
      metalness: 0.1,
    }),
  );
  const storefrontMaterial = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      map: storefrontTexture,
      emissiveMap: storefrontTexture,
      emissive: new THREE.Color(0xffb860),
      emissiveIntensity: 0.66,
      roughness: 0.24,
      metalness: 0.18,
    }),
  );
  // Keep interiors dark in golden hour, then lift the warm maps at dusk.
  const applyInteriorDaylight = (factor: number): void => {
    warmWindowMaterial.color.setScalar(THREE.MathUtils.lerp(0.24, 1.0, factor));
    storefrontMaterial.color.setScalar(THREE.MathUtils.lerp(0.20, 1.0, factor));
  };
  applyInteriorDaylight(0);
  if (warmWindowGeometries.length > 0) {
    group.add(new THREE.Mesh(mergeAll(warmWindowGeometries), warmWindowMaterial));
  }
  if (storefrontGeometries.length > 0) {
    group.add(new THREE.Mesh(mergeAll(storefrontGeometries), storefrontMaterial));
  }

  if (metalGeometries.length > 0) {
    const metalMaterial = assets.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x2a3038,
        roughness: 0.4,
        metalness: 0.7,
      }),
    );
    group.add(new THREE.Mesh(mergeAll(metalGeometries), metalMaterial));
  }

  for (const [hex, geometries] of neonStripBuckets) {
    const material = assets.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: new THREE.Color(hex),
        emissive: new THREE.Color(hex),
        emissiveIntensity: 0.25,
        roughness: 0.3,
        metalness: 0.1,
      }),
    );
    material.userData.sunsetBase = 0.35;
    material.userData.sunsetDusk = 3.0;
    neonMaterials.push(material);
    group.add(new THREE.Mesh(mergeAll(geometries), material));
  }

  for (const [hex, geometries] of awningBuckets) {
    let texture = awningTextures.get(hex);
    if (!texture) {
      texture = createAwningTexture(hex);
      awningTextures.set(hex, texture);
    }
    const material = assets.trackMaterial(
      new THREE.MeshStandardMaterial({
        map: texture,
        side: THREE.DoubleSide,
        roughness: 0.82,
      }),
    );
    const mesh = new THREE.Mesh(mergeAll(geometries), material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  signMeshes.forEach((mesh) => group.add(mesh));

  if (umbrellaPlacements.length > 0) {
    const poleGeometry = new THREE.CylinderGeometry(0.045, 0.06, 2.35, 8);
    poleGeometry.translate(0, 1.175, 0);
    const poleMaterial = assets.trackMaterial(
      new THREE.MeshStandardMaterial({ color: 0xe8dfd0, roughness: 0.48, metalness: 0.05 }),
    );
    const poles = new THREE.InstancedMesh(poleGeometry, poleMaterial, umbrellaPlacements.length);
    poles.castShadow = true;

    const canopyGeometry = new THREE.ConeGeometry(1.3, 0.44, 8, 1, true);
    canopyGeometry.translate(0, 2.33, 0);
    const canopyMaterial = assets.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.72,
        side: THREE.DoubleSide,
      }),
    );
    const canopies = new THREE.InstancedMesh(
      canopyGeometry,
      canopyMaterial,
      umbrellaPlacements.length,
    );
    canopies.castShadow = true;

    const tableTop = new THREE.CylinderGeometry(0.44, 0.44, 0.05, 14);
    tableTop.translate(0, 0.75, 0);
    const tableStem = new THREE.CylinderGeometry(0.045, 0.16, 0.72, 8);
    tableStem.translate(0, 0.36, 0);
    const tableGeometry = mergeAll([nonIndexed(tableTop), nonIndexed(tableStem)]);
    const tableMaterial = assets.trackMaterial(
      new THREE.MeshStandardMaterial({ color: 0xf2eadc, roughness: 0.52 }),
    );
    const tables = new THREE.InstancedMesh(tableGeometry, tableMaterial, umbrellaPlacements.length);
    tables.castShadow = true;
    tables.receiveShadow = true;

    const chairParts: THREE.BufferGeometry[] = [];
    for (const side of [-0.72, 0.72]) {
      const seat = new THREE.BoxGeometry(0.38, 0.06, 0.38);
      seat.translate(0, 0.45, side);
      const back = new THREE.BoxGeometry(0.38, 0.4, 0.06);
      back.translate(0, 0.67, side + Math.sign(side) * 0.17);
      const leg = new THREE.CylinderGeometry(0.035, 0.05, 0.44, 6);
      leg.translate(0, 0.22, side);
      chairParts.push(nonIndexed(seat), nonIndexed(back), nonIndexed(leg));
    }
    const chairGeometry = mergeAll(chairParts);
    const chairMaterial = assets.trackMaterial(
      new THREE.MeshStandardMaterial({ color: 0x2d343b, roughness: 0.62, metalness: 0.1 }),
    );
    const chairs = new THREE.InstancedMesh(chairGeometry, chairMaterial, umbrellaPlacements.length);
    chairs.castShadow = true;

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    umbrellaPlacements.forEach((placement, index) => {
      dummy.position.set(placement.x, placement.y, placement.z);
      dummy.rotation.set(0, placement.yaw, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      poles.setMatrixAt(index, dummy.matrix);
      canopies.setMatrixAt(index, dummy.matrix);
      tables.setMatrixAt(index, dummy.matrix);
      chairs.setMatrixAt(index, dummy.matrix);
      color.set(placement.color);
      canopies.setColorAt(index, color);
    });
    poles.instanceMatrix.needsUpdate = true;
    canopies.instanceMatrix.needsUpdate = true;
    tables.instanceMatrix.needsUpdate = true;
    chairs.instanceMatrix.needsUpdate = true;
    if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
    group.add(poles, canopies, tables, chairs);
  }

  if (bulbPositions.length > 0) {
    const bulbGeometry = new THREE.SphereGeometry(0.09, 8, 6);
    const bulbMaterial = assets.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffe0a0,
        emissive: 0xffc36a,
        emissiveIntensity: 0.25,
        roughness: 0.3,
      }),
    );
    bulbMaterial.userData.sunsetBase = 1.5;
    bulbMaterial.userData.sunsetDusk = 2.4;
    neonMaterials.push(bulbMaterial);
    const bulbs = new THREE.InstancedMesh(bulbGeometry, bulbMaterial, bulbPositions.length);
    const dummy = new THREE.Object3D();
    bulbPositions.forEach((position, index) => {
      dummy.position.copy(position);
      dummy.updateMatrix();
      bulbs.setMatrixAt(index, dummy.matrix);
    });
    bulbs.instanceMatrix.needsUpdate = true;
    group.add(bulbs);
  }

  const setTwilightFactor = (factor: number): void => {
    warmWindowMaterial.emissiveIntensity = THREE.MathUtils.lerp(0.03, 2.1, factor);
    storefrontMaterial.emissiveIntensity = THREE.MathUtils.lerp(0.66, 1.65, factor);
    applyInteriorDaylight(factor);
    for (const material of neonMaterials) {
      const base = (material.userData.sunsetBase as number | undefined) ?? 0.35;
      const dusk = (material.userData.sunsetDusk as number | undefined) ?? 3.0;
      material.emissiveIntensity = THREE.MathUtils.lerp(base, dusk, factor);
    }
  };

  return { group, boxes, solids, setTwilightFactor };
}
