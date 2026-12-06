import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { type AssetLoader } from '../core/AssetLoader';
import { SIDEWALK_Y, getOceanDriveCenterX } from './WorldLayout';

export interface BuildingCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  name: string;
}

export interface ArtDecoBuildResult {
  group: THREE.Group;
  colliders: BuildingCollider[];
  setTwilightFactor: (t: number) => void;
}

interface BuildingSpec {
  cx: number;
  cz: number;
  width: number;
  depth: number;
  floors: number;
  facadeColor: string;
  trimColor: string;
  neonColor: string;
  awningColor: string;
  signText: string;
  faceDir: '+X' | '-X' | '+Z' | '-Z';
  hasCafe: boolean;
  isHero?: boolean;
}

const PALETTES = [
  { facade: '#f6f1e7', trim: '#a8d8c9', neon: '#ff2e63', awning: '#d64550' },
  { facade: '#a8d5e5', trim: '#f4dc8d', neon: '#38f2e6', awning: '#2a9d8f' },
  { facade: '#ef9b86', trim: '#f6f1e7', neon: '#ffd166', awning: '#e76f51' },
  { facade: '#a8d8c9', trim: '#f6f1e7', neon: '#ff2e63', awning: '#264653' },
  { facade: '#f4dc8d', trim: '#a8d5e5', neon: '#38f2e6', awning: '#3d5a80' },
] as const;

function createRoundedFootprint(w: number, d: number, r: number): THREE.Shape {
  const hw = w * 0.5;
  const hd = d * 0.5;
  const rad = Math.min(r, hw * 0.4, hd * 0.4);
  const shape = new THREE.Shape();
  shape.moveTo(-hw + rad, -hd);
  shape.lineTo(hw - rad, -hd);
  shape.quadraticCurveTo(hw, -hd, hw, -hd + rad);
  shape.lineTo(hw, hd - rad);
  shape.quadraticCurveTo(hw, hd, hw - rad, hd);
  shape.lineTo(-hw + rad, hd);
  shape.quadraticCurveTo(-hw, hd, -hw, hd - rad);
  shape.lineTo(-hw, -hd + rad);
  shape.quadraticCurveTo(-hw, -hd, -hw + rad, -hd);
  return shape;
}

function createExtrudedRoundedBox(
  w: number,
  h: number,
  d: number,
  radius: number,
): THREE.BufferGeometry {
  const shape = createRoundedFootprint(w, d, radius);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: h,
    bevelEnabled: false,
    curveSegments: 5,
  });
  geo.rotateX(-Math.PI / 2);
  const uv = geo.getAttribute('uv');
  const pos = geo.getAttribute('position');
  if (uv && pos) {
    for (let i = 0; i < pos.count; i++) {
      uv.setXY(i, (pos.getX(i) + pos.getZ(i)) * 0.1, pos.getY(i) * 0.1);
    }
    uv.needsUpdate = true;
  }
  return geo.toNonIndexed();
}

function createWindowTexture(warmLit: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Deep frame border
    ctx.fillStyle = '#e7dfd2';
    ctx.fillRect(0, 0, 256, 192);

    const pad = 10;
    const gx = pad;
    const gy = pad;
    const gw = 256 - pad * 2;
    const gh = 192 - pad * 2;

    if (warmLit) {
      const grad = ctx.createLinearGradient(0, gy, 0, gy + gh);
      grad.addColorStop(0, '#ffd98e');
      grad.addColorStop(0.55, '#f2a65a');
      grad.addColorStop(1, '#9c5234');
      ctx.fillStyle = grad;
      ctx.fillRect(gx, gy, gw, gh);

      // Subtle warm interior ceiling pendant glow
      const rad = ctx.createRadialGradient(128, 62, 6, 128, 62, 70);
      rad.addColorStop(0, 'rgba(255, 252, 230, 0.95)');
      rad.addColorStop(1, 'rgba(255, 200, 110, 0)');
      ctx.fillStyle = rad;
      ctx.fillRect(gx, gy, gw, gh);
    } else {
      const grad = ctx.createLinearGradient(0, gy, 0, gy + gh);
      grad.addColorStop(0, '#1e3346');
      grad.addColorStop(0.55, '#2b475e');
      grad.addColorStop(1, '#162432');
      ctx.fillStyle = grad;
      ctx.fillRect(gx, gy, gw, gh);

      // Subtle sunset sky reflection slant
      ctx.fillStyle = 'rgba(255, 190, 140, 0.18)';
      ctx.beginPath();
      ctx.moveTo(gx, gy);
      ctx.lineTo(gx + gw * 0.65, gy);
      ctx.lineTo(gx + gw * 0.25, gy + gh);
      ctx.lineTo(gx, gy + gh);
      ctx.closePath();
      ctx.fill();
    }

    // Crisp Art Deco window mullions (3 columns × 2 rows)
    ctx.fillStyle = '#f2ece1';
    const vCols = [gx + gw * 0.33, gx + gw * 0.67];
    for (const vx of vCols) {
      ctx.fillRect(vx - 3, gy, 6, gh);
    }
    ctx.fillRect(gx, gy + gh * 0.48 - 3, gw, 6);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createStorefrontTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Dark warm cafe interior depth
    const bg = ctx.createLinearGradient(0, 0, 0, 192);
    bg.addColorStop(0, '#30232b');
    bg.addColorStop(0.45, '#593c35');
    bg.addColorStop(1, '#261b1e');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 512, 192);

    // Warm golden pendant lights & interior bar glow
    for (const lx of [64, 160, 256, 352, 448]) {
      const glow = ctx.createRadialGradient(lx, 56, 4, lx, 64, 58);
      glow.addColorStop(0, 'rgba(255, 232, 175, 0.95)');
      glow.addColorStop(0.45, 'rgba(255, 185, 95, 0.45)');
      glow.addColorStop(1, 'rgba(255, 160, 80, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(lx - 60, 10, 120, 130);
    }

    // Wainscot & café counter silhouette
    ctx.fillStyle = '#20181b';
    ctx.fillRect(0, 138, 512, 54);
    ctx.fillStyle = '#8b5e43';
    ctx.fillRect(0, 132, 512, 8);

    // Crisp cream-white storefront mullions & door frames
    ctx.fillStyle = '#ece5d8';
    ctx.fillRect(0, 0, 512, 10);
    ctx.fillRect(0, 44, 512, 7);
    for (let x = 0; x <= 512; x += 64) {
      ctx.fillRect(x - 4, 0, 8, 192);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createNeonSignTexture(text: string, neonHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#181422';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = neonHex;
    ctx.lineWidth = 4;
    ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'italic bold 54px Georgia, "Times New Roman", serif';
    ctx.shadowColor = neonHex;
    ctx.shadowBlur = 22;
    ctx.fillStyle = neonHex;
    ctx.fillText(text, canvas.width * 0.5, canvas.height * 0.52);

    ctx.shadowBlur = 6;
    ctx.fillStyle = '#fff9f2';
    ctx.fillText(text, canvas.width * 0.5, canvas.height * 0.52);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createStripedAwningTexture(stripeHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const stripes = 8;
    const sw = canvas.width / stripes;
    for (let i = 0; i < stripes; i++) {
      ctx.fillStyle = i % 2 === 0 ? stripeHex : '#f7f2e8';
      ctx.fillRect(i * sw, 0, sw, canvas.height);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function generateDistrictSpecs(): BuildingSpec[] {
  const specs: BuildingSpec[] = [];

  const heroRow: Omit<BuildingSpec, 'faceDir' | 'hasCafe' | 'isHero'>[] = [
    { cx: 1.5, cz: 46, width: 22, depth: 20, floors: 3, facadeColor: '#a8d5e5', trimColor: '#f4dc8d', neonColor: '#38f2e6', awningColor: '#2a9d8f', signText: 'CRESCENT' },
    { cx: 1.0, cz: 74, width: 24, depth: 24, floors: 4, facadeColor: '#f6f1e7', trimColor: '#a8d8c9', neonColor: '#ff2e63', awningColor: '#d64550', signText: 'The CARLYLE' },
    { cx: -2.0, cz: 94, width: 20, depth: 12, floors: 3, facadeColor: '#ef9b86', trimColor: '#f6f1e7', neonColor: '#ffd166', awningColor: '#e76f51', signText: 'BEACON' },

    { cx: 1.5, cz: -46, width: 22, depth: 20, floors: 3, facadeColor: '#a8d8c9', trimColor: '#f6f1e7', neonColor: '#ff2e63', awningColor: '#264653', signText: 'COLONY' },
    { cx: 1.0, cz: -74, width: 24, depth: 24, floors: 4, facadeColor: '#f4dc8d', trimColor: '#a8d5e5', neonColor: '#38f2e6', awningColor: '#3d5a80', signText: 'OCEAN PLAZA' },
    { cx: -2.0, cz: -94, width: 20, depth: 12, floors: 2, facadeColor: '#f6f1e7', trimColor: '#ef9b86', neonColor: '#ff2e63', awningColor: '#d64550', signText: 'LESLIE' },

    { cx: 1.0, cz: -140, width: 22, depth: 26, floors: 3, facadeColor: '#ef9b86', trimColor: '#f6f1e7', neonColor: '#ffd166', awningColor: '#e76f51', signText: 'BREAKWATER' },
    { cx: 1.0, cz: -168, width: 20, depth: 18, floors: 4, facadeColor: '#a8d5e5', trimColor: '#f4dc8d', neonColor: '#38f2e6', awningColor: '#2a9d8f', signText: 'CAVALIER' },
    { cx: 1.0, cz: 138, width: 22, depth: 24, floors: 3, facadeColor: '#f4dc8d', trimColor: '#a8d8c9', neonColor: '#ff2e63', awningColor: '#d64550', signText: 'CLEVELAND' },
    { cx: 1.0, cz: 168, width: 20, depth: 18, floors: 4, facadeColor: '#a8d8c9', trimColor: '#f6f1e7', neonColor: '#ffd166', awningColor: '#264653', signText: 'CARDINAL' },
  ];

  for (const h of heroRow) {
    const odWest = getOceanDriveCenterX(h.cz) - 7.0;
    const alignedCx = odWest - 6.8 - h.width * 0.5;
    specs.push({
      ...h,
      cx: alignedCx,
      faceDir: '+X',
      hasCafe: true,
      isHero: true,
    });
  }

  const backCentersZ = [-166, -138, -86, -54, 54, 86, 138, 166];
  backCentersZ.forEach((bz, idx) => {
    const p = PALETTES[(idx + 2) % PALETTES.length]!;
    specs.push({
      cx: -19,
      cz: bz,
      width: 11,
      depth: 20,
      floors: 2 + (idx % 3),
      facadeColor: p.facade,
      trimColor: p.trim,
      neonColor: p.neon,
      awningColor: p.awning,
      signText: idx % 2 === 0 ? 'PALM SUITES' : 'DECO INN',
      faceDir: '-X',
      hasCafe: false,
    });
  });

  const colBounds: readonly [number, number][] = [
    [-200, -150],
    [-140, -90],
    [-80, -37],
  ];
  const rowBounds: readonly [number, number][] = [
    [-180, -115],
    [-105, -7],
    [7, 105],
    [115, 180],
  ];

  const names = [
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
  ];

  let bIdx = 0;
  for (let c = 0; c < colBounds.length; c++) {
    const [bx0, bx1] = colBounds[c]!;
    const innerX0 = bx0 + 4.5;
    const innerX1 = bx1 - 4.5;
    const blockW = innerX1 - innerX0;

    for (let r = 0; r < rowBounds.length; r++) {
      const [bz0, bz1] = rowBounds[r]!;
      const innerZ0 = bz0 + 4.5;
      const innerZ1 = bz1 - 4.5;
      const blockD = innerZ1 - innerZ0;

      const splitZ = blockD > 62;
      const zParts: readonly [number, number][] = splitZ
        ? [
            [innerZ0, (innerZ0 + innerZ1) * 0.5 - 3.4],
            [(innerZ0 + innerZ1) * 0.5 + 3.4, innerZ1],
          ]
        : [[innerZ0, innerZ1]];

      const xParts: readonly [number, number][] =
        blockW > 36
          ? [
              [innerX0, (innerX0 + innerX1) * 0.5 - 3.4],
              [(innerX0 + innerX1) * 0.5 + 3.4, innerX1],
            ]
          : [[innerX0, innerX1]];

      for (const [px0, px1] of xParts) {
        for (const [pz0, pz1] of zParts) {
          const p = PALETTES[bIdx % PALETTES.length]!;
          const sign = names[bIdx % names.length]!;
          const w = px1 - px0;
          const d = pz1 - pz0;
          const cx = (px0 + px1) * 0.5;
          const cz = (pz0 + pz1) * 0.5;
          const floors = 2 + ((bIdx * 3 + c + r) % 4);
          const faceDir: BuildingSpec['faceDir'] =
            c === 2 ? '+X' : cz > 0 ? '-Z' : '+Z';

          specs.push({
            cx,
            cz,
            width: w,
            depth: d,
            floors,
            facadeColor: p.facade,
            trimColor: p.trim,
            neonColor: p.neon,
            awningColor: p.awning,
            signText: sign,
            faceDir,
            hasCafe: bIdx % 3 === 0,
          });
          bIdx++;
        }
      }
    }
  }

  return specs;
}

export function buildArtDecoDistrict(assets: AssetLoader): ArtDecoBuildResult {
  const group = new THREE.Group();
  group.name = 'ArtDecoDistrict';
  const colliders: BuildingCollider[] = [];

  const specs = generateDistrictSpecs();

  const facadeByColor = new Map<string, THREE.BufferGeometry[]>();
  const trimByColor = new Map<string, THREE.BufferGeometry[]>();
  const glassGeos: THREE.BufferGeometry[] = [];
  const warmWindowGeos: THREE.BufferGeometry[] = [];
  const storefrontGeos: THREE.BufferGeometry[] = [];
  const darkMetalGeos: THREE.BufferGeometry[] = [];
  const umbrellaTransforms: { x: number; y: number; z: number; color: string }[] = [];

  const pushBucket = (map: Map<string, THREE.BufferGeometry[]>, key: string, geo: THREE.BufferGeometry): void => {
    let list = map.get(key);
    if (!list) {
      list = [];
      map.set(key, list);
    }
    list.push(geo);
  };

  const awningTexCache = new Map<string, THREE.CanvasTexture>();
  const neonMatCache = new Map<string, THREE.MeshStandardMaterial>();
  const floorHeight = 3.85;

  specs.forEach((spec, idx) => {
    const baseY = SIDEWALK_Y;
    const totalH = spec.floors * floorHeight + 1.2;
    const cornerR = Math.min(1.6, spec.width * 0.14, spec.depth * 0.14);

    const rotY =
      spec.faceDir === '+X'
        ? Math.PI * 0.5
        : spec.faceDir === '-X'
          ? -Math.PI * 0.5
          : spec.faceDir === '+Z'
            ? 0
            : Math.PI;
    const localW = spec.faceDir === '+X' || spec.faceDir === '-X' ? spec.depth : spec.width;
    const localD = spec.faceDir === '+X' || spec.faceDir === '-X' ? spec.width : spec.depth;

    const placeLocal = (geo: THREE.BufferGeometry, lx: number, ly: number, lz: number): THREE.BufferGeometry => {
      const g = geo.index ? geo.toNonIndexed() : geo;
      g.translate(lx, ly, lz);
      g.rotateY(rotY);
      g.translate(spec.cx, baseY, spec.cz);
      return g;
    };

    // 1. Main sculpted Art Deco mass (rounded corners)
    const bodyGeo = createExtrudedRoundedBox(localW, totalH, localD, cornerR);
    pushBucket(facadeByColor, spec.facadeColor, placeLocal(bodyGeo, 0, 0, 0));

    // 2. Stepped central Art Deco parapet fin + vertical pilasters
    const finW = Math.min(localW * 0.34, 7.6);
    const finH = totalH + 2.4;
    const finGeo = createExtrudedRoundedBox(finW, finH, 0.7, 0.28);
    pushBucket(facadeByColor, spec.facadeColor, placeLocal(finGeo, 0, 0, localD * 0.5 + 0.15));

    const capGeo = createExtrudedRoundedBox(finW * 0.62, finH + 1.1, 0.85, 0.22);
    pushBucket(trimByColor, spec.trimColor, placeLocal(capGeo, 0, 0, localD * 0.5 + 0.2));

    for (const side of [-1, 1] as const) {
      const pilGeo = new THREE.BoxGeometry(0.48, totalH + 0.8, 0.45);
      pushBucket(
        trimByColor,
        spec.trimColor,
        placeLocal(pilGeo, side * (finW * 0.5 + 0.4), (totalH + 0.8) * 0.5, localD * 0.5 + 0.22),
      );
    }

    for (const px of [-localW * 0.28, 0, localW * 0.28]) {
      const ringGeo = new THREE.CylinderGeometry(0.55, 0.55, 0.26, 16);
      ringGeo.rotateX(Math.PI / 2);
      pushBucket(
        trimByColor,
        spec.trimColor,
        placeLocal(ringGeo, px, totalH - 0.5, localD * 0.5 + 0.25),
      );
    }

    if (spec.isHero || idx % 2 === 0) {
      for (const sx of [-finW * 0.3, 0, finW * 0.3]) {
        const spire = new THREE.CylinderGeometry(0.04, 0.08, 4.6, 6);
        darkMetalGeos.push(placeLocal(spire, sx, finH + 2.3, localD * 0.5 + 0.2));
      }
    }

    // 3. Horizontal eyebrow sunshades & mullioned window bays
    for (let f = 1; f <= spec.floors; f++) {
      const floorBase = (f - 1) * floorHeight;
      const browY = f * floorHeight - 0.15;

      const browGeo = createExtrudedRoundedBox(localW + 1.3, 0.22, localD + 1.3, cornerR + 0.3);
      pushBucket(trimByColor, spec.trimColor, placeLocal(browGeo, 0, browY, 0));

      if (f === 1) {
        // Textured glass café storefront + arcade pillars + low terrace balustrade
        const winH = floorHeight - 0.85;
        const frontWin = new THREE.BoxGeometry(localW * 0.8, winH, 0.22);
        storefrontGeos.push(placeLocal(frontWin, 0, winH * 0.5 + 0.15, localD * 0.5 + 0.04));

        for (let p = -2; p <= 2; p++) {
          const px = (p / 2) * (localW * 0.42);
          const col = new THREE.CylinderGeometry(0.24, 0.28, floorHeight - 0.2, 10);
          pushBucket(trimByColor, spec.trimColor, placeLocal(col, px, (floorHeight - 0.2) * 0.5, localD * 0.5 + 0.45));
        }

        if (spec.hasCafe || spec.isHero) {
          // Low Art Deco patio railing wall around terrace (leaving center entry gap)
          for (const side of [-1, 1] as const) {
            const railW = localW * 0.32;
            const rail = new THREE.BoxGeometry(railW, 0.58, 0.24);
            pushBucket(
              trimByColor,
              spec.trimColor,
              placeLocal(rail, side * (localW * 0.28), 0.29, localD * 0.5 + 3.95),
            );
          }
        }
      } else {
        const winY = floorBase + floorHeight * 0.52;
        const winH = 1.68;
        const segs = 4;
        const segW = (localW * 0.78) / segs;
        for (let s = 0; s < segs; s++) {
          const wx = -localW * 0.39 + segW * (s + 0.5);
          const wBox = new THREE.BoxGeometry(segW * 0.82, winH, 0.18);
          const isLit = (idx + f * 3 + s * 7) % 4 === 0;
          const targetList = isLit ? warmWindowGeos : glassGeos;
          targetList.push(placeLocal(wBox, wx, winY, localD * 0.5 + 0.04));

          // Protruding 3D window sill
          const sill = new THREE.BoxGeometry(segW * 0.88, 0.12, 0.28);
          pushBucket(trimByColor, spec.trimColor, placeLocal(sill, wx, winY - winH * 0.5 - 0.04, localD * 0.5 + 0.1));
        }

        for (const side of [-1, 1] as const) {
          const sWin = new THREE.BoxGeometry(0.18, winH, localD * 0.65);
          glassGeos.push(placeLocal(sWin, side * (localW * 0.5 + 0.03), winY, 0));
        }
      }
    }

    // 4. Striped Canvas Café Awning + Outdoor Bistro Tables/Chairs/Umbrellas
    if (spec.hasCafe || spec.isHero) {
      let awningTex = awningTexCache.get(spec.awningColor);
      if (!awningTex) {
        awningTex = createStripedAwningTexture(spec.awningColor);
        awningTexCache.set(spec.awningColor, awningTex);
      }
      const awningMat = new THREE.MeshStandardMaterial({
        map: awningTex,
        roughness: 0.82,
        side: THREE.DoubleSide,
      });
      const awningW = localW * 0.82;
      const awningGeo = new THREE.BoxGeometry(awningW, 0.14, 2.6);
      awningGeo.rotateX(0.24);
      const awningMesh = new THREE.Mesh(
        placeLocal(awningGeo, 0, floorHeight - 0.65, localD * 0.5 + 1.38),
        awningMat,
      );
      awningMesh.castShadow = true;
      awningMesh.receiveShadow = true;
      group.add(awningMesh);

      const count = spec.isHero ? 4 : 2;
      for (let u = 0; u < count; u++) {
        const lx = (-0.34 + (u / Math.max(1, count - 1)) * 0.68) * localW;
        const lz = localD * 0.5 + 2.75;
        const pt = new THREE.Vector3(lx, 0, lz).applyAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
        umbrellaTransforms.push({
          x: spec.cx + pt.x,
          y: baseY,
          z: spec.cz + pt.z,
          color: spec.awningColor,
        });
      }
    }

    // 5. Glowing Neon Marquee Sign on front canopy
    const signKey = `${spec.signText}:${spec.neonColor}`;
    let signMat = neonMatCache.get(signKey);
    if (!signMat) {
      const signTex = createNeonSignTexture(spec.signText, spec.neonColor);
      signMat = new THREE.MeshStandardMaterial({
        map: signTex,
        emissiveMap: signTex,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.25,
        roughness: 0.35,
      });
      neonMatCache.set(signKey, signMat);
    }
    const signW = Math.min(localW * 0.56, spec.isHero ? 8.8 : 6.2);
    const signH = spec.isHero ? 1.8 : 1.35;
    const signGeo = new THREE.BoxGeometry(signW, signH, 0.28);
    const signMesh = new THREE.Mesh(
      placeLocal(signGeo, 0, floorHeight + 0.55, localD * 0.5 + 0.62),
      signMat,
    );
    group.add(signMesh);

    colliders.push({
      minX: spec.cx - spec.width * 0.5 - 0.3,
      maxX: spec.cx + spec.width * 0.5 + 0.3,
      minZ: spec.cz - spec.depth * 0.5 - 0.3,
      maxZ: spec.cz + spec.depth * 0.5 + 0.3,
      height: totalH,
      name: spec.signText,
    });
  });

  // Smooth Miami stucco facades (subtle normal scale)
  for (const [hex, geos] of facadeByColor.entries()) {
    const mat = assets.loadPbrMaterial({
      folder: 'blue_plaster_wall',
      repeatX: 1,
      repeatY: 1,
      tintHex: hex,
      roughness: 0.82,
      normalScale: 0.16,
    });
    const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  for (const [hex, geos] of trimByColor.entries()) {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(hex),
      roughness: 0.65,
      metalness: 0.05,
    });
    const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  const coolWindowTex = createWindowTexture(false);
  const warmWindowTex = createWindowTexture(true);
  const storefrontTex = createStorefrontTexture();

  const glassMat = new THREE.MeshStandardMaterial({
    map: coolWindowTex,
    roughness: 0.18,
    metalness: 0.65,
  });
  if (glassGeos.length > 0) {
    group.add(new THREE.Mesh(mergeGeometries(glassGeos), glassMat));
  }

  const warmWindowMat = new THREE.MeshStandardMaterial({
    map: warmWindowTex,
    emissiveMap: warmWindowTex,
    emissive: new THREE.Color(0xffc971),
    emissiveIntensity: 0.04,
    roughness: 0.25,
  });
  if (warmWindowGeos.length > 0) {
    group.add(new THREE.Mesh(mergeGeometries(warmWindowGeos), warmWindowMat));
  }

  const storefrontMat = new THREE.MeshStandardMaterial({
    map: storefrontTex,
    emissiveMap: storefrontTex,
    emissive: new THREE.Color(0xffb860),
    emissiveIntensity: 0.06,
    roughness: 0.28,
  });
  if (storefrontGeos.length > 0) {
    group.add(new THREE.Mesh(mergeGeometries(storefrontGeos), storefrontMat));
  }

  if (darkMetalGeos.length > 0) {
    const metalMat = new THREE.MeshStandardMaterial({
      color: 0x2b303a,
      roughness: 0.4,
      metalness: 0.75,
    });
    group.add(new THREE.Mesh(mergeGeometries(darkMetalGeos), metalMat));
  }

  // Instanced outdoor café umbrellas + bistro tables & chairs
  if (umbrellaTransforms.length > 0) {
    const poleGeo = new THREE.CylinderGeometry(0.05, 0.06, 2.35, 8);
    poleGeo.translate(0, 1.175, 0);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xe6dfd2, roughness: 0.5 });
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, umbrellaTransforms.length);
    poles.castShadow = true;

    const canopyGeo = new THREE.ConeGeometry(1.48, 0.62, 8);
    canopyGeo.translate(0, 2.38, 0);
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.78 });
    const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, umbrellaTransforms.length);
    canopies.castShadow = true;

    // Bistro table (round top + pedestal) + 2 chairs
    const tableTopGeo = new THREE.CylinderGeometry(0.48, 0.48, 0.05, 12);
    tableTopGeo.translate(0, 0.76, 0);
    const tableLegGeo = new THREE.CylinderGeometry(0.05, 0.16, 0.74, 8);
    tableLegGeo.translate(0, 0.37, 0);
    const tableGeo = mergeGeometries([tableTopGeo.toNonIndexed(), tableLegGeo.toNonIndexed()]);
    const tableMat = new THREE.MeshStandardMaterial({ color: 0xf0e8da, roughness: 0.55 });
    const tables = new THREE.InstancedMesh(tableGeo, tableMat, umbrellaTransforms.length);
    tables.castShadow = true;
    tables.receiveShadow = true;

    const chairParts: THREE.BufferGeometry[] = [];
    for (const side of [-0.66, 0.66]) {
      const seat = new THREE.BoxGeometry(0.38, 0.06, 0.38);
      seat.translate(0, 0.45, side);
      const back = new THREE.BoxGeometry(0.38, 0.42, 0.06);
      back.translate(0, 0.68, side + Math.sign(side) * 0.17);
      const leg = new THREE.CylinderGeometry(0.04, 0.06, 0.44, 6);
      leg.translate(0, 0.22, side);
      chairParts.push(seat.toNonIndexed(), back.toNonIndexed(), leg.toNonIndexed());
    }
    const chairsGeo = mergeGeometries(chairParts);
    const chairMat = new THREE.MeshStandardMaterial({ color: 0x2c353d, roughness: 0.65 });
    const chairs = new THREE.InstancedMesh(chairsGeo, chairMat, umbrellaTransforms.length);
    chairs.castShadow = true;

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    umbrellaTransforms.forEach((u, i) => {
      dummy.position.set(u.x, u.y, u.z);
      dummy.rotation.set(0, (i * 1.1) % Math.PI, 0);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);
      canopies.setMatrixAt(i, dummy.matrix);
      tables.setMatrixAt(i, dummy.matrix);
      chairs.setMatrixAt(i, dummy.matrix);
      color.set(i % 2 === 0 ? u.color : '#f6f1e7');
      canopies.setColorAt(i, color);
    });
    poles.instanceMatrix.needsUpdate = true;
    canopies.instanceMatrix.needsUpdate = true;
    tables.instanceMatrix.needsUpdate = true;
    chairs.instanceMatrix.needsUpdate = true;
    if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
    group.add(poles, canopies, tables, chairs);
  }

  return {
    group,
    colliders,
    setTwilightFactor: (t: number) => {
      warmWindowMat.emissiveIntensity = THREE.MathUtils.lerp(0.04, 1.7, t);
      storefrontMat.emissiveIntensity = THREE.MathUtils.lerp(0.06, 1.4, t);
      for (const mat of neonMatCache.values()) {
        mat.emissiveIntensity = THREE.MathUtils.lerp(0.25, 2.4, t);
      }
    },
  };
}
