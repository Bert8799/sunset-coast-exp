import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FACADE_COLORS, NEON_COLORS, TRIM_COLORS } from './constants.ts';
import { pick, randRange } from './math.ts';

const FLOOR_H = 3.35;
const SIGN_WORDS = ['HOTEL', 'CAFE', 'OCEAN', 'PALMS', 'DECO', 'SURF', 'LIDO', 'BAY'] as const;

const signTextures = new Map<string, THREE.Texture>();

function signTexture(text: string, color: string): THREE.Texture {
  const key = `${text}:${color}`;
  const cached = signTextures.get(key);
  if (cached) return cached;

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = '700 104px "Futura", "Trebuchet MS", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = color;
    ctx.shadowBlur = 26;
    ctx.fillStyle = '#fff7ee';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 4);
    ctx.shadowBlur = 10;
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.55;
    ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 4);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  signTextures.set(key, tex);
  return tex;
}

interface BuildOptions {
  cx: number;
  cz: number;
  width: number;
  depth: number;
  height: number;
  /** Which local face carries the sign: 0 = +X, 1 = -X, 2 = +Z, 3 = -Z. */
  facing: number;
  rng: () => number;
  seed: number;
}

function addBox(
  bucket: THREE.BufferGeometry[],
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  rotY = 0,
): void {
  const geo = new THREE.BoxGeometry(w, h, d);
  if (rotY !== 0) geo.rotateY(rotY);
  geo.translate(x, y, z);
  bucket.push(geo);
}

function addPlane(
  bucket: THREE.BufferGeometry[],
  w: number,
  h: number,
  x: number,
  y: number,
  z: number,
  rotY: number,
): void {
  const geo = new THREE.PlaneGeometry(w, h);
  geo.rotateY(rotY);
  geo.translate(x, y, z);
  bucket.push(geo);
}

/** Adds a grid of windows on one vertical face of a box. */
function addWindowGrid(
  lit: THREE.BufferGeometry[],
  dark: THREE.BufferGeometry[],
  opts: {
    faceW: number;
    baseY: number;
    h: number;
    faceX: number;
    faceZ: number;
    rotY: number;
    alongX: boolean;
    rng: () => number;
  },
): void {
  const { faceW, baseY, h, faceX, faceZ, rotY, alongX, rng } = opts;
  const cols = Math.max(1, Math.floor((faceW - 1.2) / 2.5));
  const rows = Math.max(1, Math.floor((h - 1.0) / FLOOR_H));
  const colStep = faceW / cols;
  const rowStep = h / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const offset = -faceW / 2 + colStep * (c + 0.5);
      const y = baseY + rowStep * (r + 0.5) + 0.15;
      const x = alongX ? faceX + offset : faceX;
      const z = alongX ? faceZ : faceZ + offset;
      const litChance = rng();
      const target = litChance > 0.62 ? lit : dark;
      addPlane(target, Math.min(1.45, colStep * 0.6), Math.min(1.8, rowStep * 0.52), x, y, z, rotY);
    }
  }
}

/**
 * Procedural Art Deco block: stepped massing, cream trim bands, pastel stucco,
 * corner tower with lit rings, warm windows and a neon hotel sign.
 */
export function buildArtDecoBuilding(opts: BuildOptions): THREE.Group {
  const { cx, cz, width, depth, height, facing, rng, seed } = opts;
  const group = new THREE.Group();
  group.position.set(cx, 0, cz);

  const wallColor = FACADE_COLORS[seed % FACADE_COLORS.length] ?? 0xfdf3e3;
  const trimColor = pick(rng, TRIM_COLORS);
  const neon = pick(rng, NEON_COLORS);

  const wallGeos: THREE.BufferGeometry[] = [];
  const trimGeos: THREE.BufferGeometry[] = [];
  const litGeos: THREE.BufferGeometry[] = [];
  const darkGeos: THREE.BufferGeometry[] = [];
  const awningGeos: THREE.BufferGeometry[] = [];

  const tiers = [
    { w: width, d: depth, h: height * 0.56, y: 0 },
    { w: width * 0.84, d: depth * 0.84, h: height * 0.3, y: height * 0.56 },
    { w: width * 0.52, d: depth * 0.52, h: height * 0.14, y: height * 0.86 },
  ];

  for (const tier of tiers) {
    addBox(wallGeos, tier.w, tier.h, tier.d, 0, tier.y + tier.h / 2, 0);
    // Trim band capping the tier.
    addBox(trimGeos, tier.w + 0.25, 0.32, tier.d + 0.25, 0, tier.y + tier.h - 0.1, 0);

    const halfW = tier.w / 2;
    const halfD = tier.d / 2;
    addWindowGrid(litGeos, darkGeos, {
      faceW: tier.w,
      baseY: tier.y,
      h: tier.h,
      faceX: 0,
      faceZ: halfD + 0.05,
      rotY: 0,
      alongX: true,
      rng,
    });
    addWindowGrid(litGeos, darkGeos, {
      faceW: tier.w,
      baseY: tier.y,
      h: tier.h,
      faceX: 0,
      faceZ: -halfD - 0.05,
      rotY: Math.PI,
      alongX: true,
      rng,
    });
    addWindowGrid(litGeos, darkGeos, {
      faceW: tier.d,
      baseY: tier.y,
      h: tier.h,
      faceX: halfW + 0.05,
      faceZ: 0,
      rotY: Math.PI / 2,
      alongX: false,
      rng,
    });
    addWindowGrid(litGeos, darkGeos, {
      faceW: tier.d,
      baseY: tier.y,
      h: tier.h,
      faceX: -halfW - 0.05,
      faceZ: 0,
      rotY: -Math.PI / 2,
      alongX: false,
      rng,
    });
  }

  // Vertical deco fins on the street facing side.
  const finCount = Math.max(3, Math.round(width / 3.2));
  const finFace = facing;
  for (let i = 0; i < finCount; i++) {
    const t = (i + 0.5) / finCount - 0.5;
    const offset = t * (width - 1.4);
    const finH = height * 0.5;
    if (finFace === 0 || finFace === 1) {
      const x = (finFace === 0 ? 1 : -1) * (width / 2 + 0.02);
      addBox(trimGeos, 0.34, finH, 0.5, x, finH / 2 + height * 0.05, offset);
    } else {
      const z = (finFace === 2 ? 1 : -1) * (depth / 2 + 0.02);
      addBox(trimGeos, 0.5, finH, 0.34, offset, finH / 2 + height * 0.05, z);
    }
  }

  // Ground floor awnings facing the street.
  const awningColor = new THREE.Color(neon).lerp(new THREE.Color(0xffffff), 0.25);
  const awningCount = Math.max(2, Math.round(width / 4.5));
  for (let i = 0; i < awningCount; i++) {
    const t = (i + 0.5) / awningCount - 0.5;
    const offset = t * (width - 2.2);
    if (finFace === 0 || finFace === 1) {
      const x = (finFace === 0 ? 1 : -1) * (width / 2 + 0.62);
      addBox(awningGeos, 1.3, 0.14, 2.0, x, 3.15, offset);
    } else {
      const z = (finFace === 2 ? 1 : -1) * (depth / 2 + 0.62);
      addBox(awningGeos, 2.0, 0.14, 1.3, offset, 3.15, z);
    }
  }

  // Rooftop clutter (added before merging so it lands in the trim batch).
  if (rng() > 0.4) {
    addBox(trimGeos, 1.6, 1.1, 1.6, width * 0.14, height * 0.86 + 0.6, -depth * 0.12);
  }

  // Portholes (舷窗): brass rings + glass portholes on the street facade.
  const ringGeos: THREE.BufferGeometry[] = [];
  const glassGeos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const py = 4.4 + i * 3.6;
    if (py > height * 0.6) break;
    const along = (i - 1) * width * 0.2;
    const ring = new THREE.TorusGeometry(0.46, 0.09, 6, 16);
    const glass = new THREE.CircleGeometry(0.38, 16);
    if (facing === 0) {
      ring.rotateY(Math.PI / 2);
      glass.rotateY(Math.PI / 2);
      ring.translate(width / 2 + 0.07, py, along);
      glass.translate(width / 2 + 0.03, py, along);
    } else if (facing === 1) {
      ring.rotateY(-Math.PI / 2);
      glass.rotateY(-Math.PI / 2);
      ring.translate(-width / 2 - 0.07, py, along);
      glass.translate(-width / 2 - 0.03, py, along);
    } else if (facing === 2) {
      ring.translate(along, py, depth / 2 + 0.07);
      glass.translate(along, py, depth / 2 + 0.03);
    } else {
      ring.rotateY(Math.PI);
      glass.rotateY(Math.PI);
      ring.translate(along, py, -depth / 2 - 0.07);
      glass.translate(along, py, -depth / 2 - 0.03);
    }
    ringGeos.push(ring);
    glassGeos.push(glass);
  }

  const wallMat = new THREE.MeshStandardMaterial({ color: wallColor, roughness: 0.88 });
  const trimMat = new THREE.MeshStandardMaterial({ color: trimColor, roughness: 0.7 });
  const litMat = new THREE.MeshStandardMaterial({
    color: 0xffd9a0,
    emissive: 0xffb56b,
    emissiveIntensity: 1.35,
    roughness: 0.35,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x22303f,
    roughness: 0.22,
    metalness: 0.55,
  });
  const awningMat = new THREE.MeshStandardMaterial({ color: awningColor, roughness: 0.75 });

  const addMerged = (
    geos: THREE.BufferGeometry[],
    mat: THREE.Material,
    shadow = true,
  ): void => {
    if (geos.length === 0) return;
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    group.add(mesh);
  };

  addMerged(wallGeos, wallMat);
  addMerged(trimGeos, trimMat);
  addMerged(darkGeos, darkMat, false);
  addMerged(litGeos, litMat, false);
  addMerged(awningGeos, awningMat);
  addMerged(
    ringGeos,
    new THREE.MeshStandardMaterial({ color: 0xc9a86a, roughness: 0.35, metalness: 0.7 }),
    false,
  );
  addMerged(
    glassGeos,
    new THREE.MeshStandardMaterial({
      color: 0x9fd6e8,
      emissive: 0x2c6b7a,
      emissiveIntensity: 0.7,
      roughness: 0.15,
      metalness: 0.4,
      side: THREE.DoubleSide,
    }),
    false,
  );

  // Rounded corner tower for the taller beach-facing blocks.
  if (height > 12 && rng() > 0.35) {
    const radius = Math.min(width, depth) * 0.13;
    const towerH = height * 1.06;
    const tx = width / 2 - radius * 0.55;
    const tz = depth / 2 - radius * 0.55;
    const tower = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius, towerH, 18),
      new THREE.MeshStandardMaterial({ color: trimColor, roughness: 0.72 }),
    );
    tower.position.set(tx, towerH / 2, tz);
    tower.castShadow = true;
    tower.receiveShadow = true;
    group.add(tower);

    const ringMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xffcf9a,
      emissiveIntensity: 1.6,
    });
    for (let i = 1; i <= 5; i++) {
      const ring = new THREE.Mesh(
        new THREE.CylinderGeometry(radius + 0.06, radius + 0.06, 0.16, 18),
        ringMat,
      );
      ring.position.set(tx, (towerH / 6) * i, tz);
      group.add(ring);
    }
    group.userData.tower = { x: tx, z: tz, r: radius };
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(radius * 0.42, radius * 0.95, radius * 0.7, 18),
      new THREE.MeshStandardMaterial({ color: wallColor, roughness: 0.8 }),
    );
    cap.position.set(tx, towerH + radius * 0.34, tz);
    cap.castShadow = true;
    group.add(cap);
  }

  // Neon sign on the street facing facade.
  const word = SIGN_WORDS[seed % SIGN_WORDS.length] ?? 'HOTEL';
  const tex = signTexture(word, `#${new THREE.Color(neon).getHexString()}`);
  const signW = Math.min(width * 0.62, 7.2);
  const signH = signW * 0.2;
  const signMat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    toneMapped: false,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(signW, signH), signMat);
  const signY = height * 0.72;
  if (finFace === 0) {
    sign.position.set(width / 2 + 0.14, signY, 0);
    sign.rotation.y = Math.PI / 2;
  } else if (finFace === 1) {
    sign.position.set(-width / 2 - 0.14, signY, 0);
    sign.rotation.y = -Math.PI / 2;
  } else if (finFace === 2) {
    sign.position.set(0, signY, depth / 2 + 0.14);
  } else {
    sign.position.set(0, signY, -depth / 2 - 0.14);
    sign.rotation.y = Math.PI;
  }
  group.add(sign);

  group.position.set(cx, 0, cz);
  group.userData.height = height;
  group.userData.portholes = ringGeos.length;
  return group;
}

/** Cheap prop-style street furniture: lamp posts, benches, planters. */
export function buildStreetFurniture(): THREE.Group {
  const group = new THREE.Group();
  return group;
}

export function makeNeonColor(rng: () => number): THREE.Color {
  return new THREE.Color(pick(rng, NEON_COLORS));
}

export function randomSignWord(rng: () => number): string {
  return pick(rng, SIGN_WORDS);
}

export { randRange };
