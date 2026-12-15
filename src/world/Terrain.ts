import * as THREE from 'three';
import { type AssetLoader } from '../core/AssetLoader';
import { type BoxCollider, type SolidCollider } from './CollisionWorld';
import {
  makeBox,
  makeQuad,
  makeRibbon,
  mergeAll,
  nonIndexed,
} from './geom';
import {
  BEACH_Y,
  CITY_BLOCKS,
  OCEAN_Y,
  PARK_Y,
  RAMP_HALF_WIDTH,
  RAMP_START_X,
  RAMP_ZS,
  ROAD_Y,
  ROUNDABOUT_CLEAR_R,
  ROUNDABOUT_INNER_R,
  ROUNDABOUT_OUTER_R,
  SEAWALL_X,
  SIDEWALK_Y,
  getGroundHeight,
  getOceanDriveCenterX,
  getOceanDriveEdges,
  getShoreX,
  isOnRampSpan,
} from './WorldLayout';

export interface TerrainResult {
  group: THREE.Group;
  boxes: BoxCollider[];
  solids: SolidCollider[];
}

const WEST_SIDEWALK_SEGMENTS: readonly (readonly [number, number])[] = [
  [-211, -137.5],
  [-122.5, -8.5],
  [8.5, 122.5],
  [137.5, 211],
];

const PROMENADE_SEGMENTS: readonly (readonly [number, number])[] = [
  [-211, -118.02],
  [-101.98, -8.02],
  [8.02, 101.98],
  [118.02, 211],
];

const FORECOURT_SEGMENTS: readonly (readonly [number, number])[] = [
  [-200, -137.5],
  [-122.5, -35],
  [35, 122.5],
  [137.5, 200],
];

function createGrassTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = '#4f7f4d';
    context.fillRect(0, 0, 512, 512);
    for (let band = 0; band < 8; band++) {
      context.fillStyle =
        band % 2 === 0 ? 'rgba(247, 239, 224, 0.04)' : 'rgba(22, 54, 28, 0.05)';
      context.fillRect((band / 8) * 512, 0, 512 / 8, 512);
    }
    for (let i = 0; i < 36; i++) {
      const x = (i * 149 + 37) % 512;
      const y = (i * 211 + 73) % 512;
      const radius = 28 + ((i * 31) % 54);
      const gradient = context.createRadialGradient(x, y, 2, x, y, radius);
      gradient.addColorStop(0, i % 3 === 0 ? 'rgba(143, 176, 102, 0.22)' : 'rgba(35, 73, 38, 0.2)');
      gradient.addColorStop(1, 'rgba(35, 73, 38, 0)');
      context.fillStyle = gradient;
      context.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }
    for (let i = 0; i < 7600; i++) {
      const x = (i * 73) % 512;
      const y = (i * 137 + Math.floor(i / 512) * 31) % 512;
      context.fillStyle =
        i % 5 === 0 ? 'rgba(171, 199, 116, 0.28)' : 'rgba(28, 62, 33, 0.24)';
      context.fillRect(x, y, 2, 3);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

function createFoamTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 512;
  const context = canvas.getContext('2d');
  if (context) {
    context.clearRect(0, 0, 128, 512);
    for (let i = 0; i < 180; i++) {
      const x = (i * 53) % 128;
      const y = (i * 197 + Math.floor(i / 7) * 41) % 512;
      const radius = 3 + ((i * 17) % 14);
      const gradient = context.createRadialGradient(x, y, 1, x, y, radius);
      gradient.addColorStop(0, 'rgba(255, 250, 236, 0.9)');
      gradient.addColorStop(0.55, 'rgba(255, 244, 220, 0.42)');
      gradient.addColorStop(1, 'rgba(255, 244, 220, 0)');
      context.fillStyle = gradient;
      context.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }
    context.strokeStyle = 'rgba(255, 249, 233, 0.68)';
    for (let i = 0; i < 22; i++) {
      const y = (i / 22) * 512 + Math.sin(i * 1.7) * 12;
      context.lineWidth = 1.5 + (i % 3);
      context.beginPath();
      for (let x = 0; x <= 128; x += 8) {
        const wobble = Math.sin(x * 0.16 + i) * 3;
        if (x === 0) context.moveTo(x, y + wobble);
        else context.lineTo(x, y + wobble);
      }
      context.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

function createBikeLaneTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = '#4d7f5a';
    context.fillRect(0, 0, 256, 512);
    context.fillStyle = 'rgba(35, 67, 44, 0.35)';
    context.fillRect(72, 0, 34, 512);
    context.fillRect(150, 0, 34, 512);
    for (let i = 0; i < 2800; i++) {
      const x = (i * 47) % 256;
      const y = (i * 113 + Math.floor(i / 256) * 19) % 512;
      context.fillStyle =
        i % 4 === 0 ? 'rgba(170, 202, 146, 0.22)' : 'rgba(28, 62, 42, 0.2)';
      context.fillRect(x, y, 2, 4);
    }
    context.fillStyle = 'rgba(244, 239, 224, 0.08)';
    for (let y = 0; y < 512; y += 64) context.fillRect(0, y, 256, 3);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

function makeCurvedBoxStrip(
  zMin: number,
  zMax: number,
  segments: number,
  getSpan: (z: number) => { left: number; right: number },
  yBottom: number,
  yTop: number,
  tileSize = 4,
): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  parts.push(
    makeRibbon(zMin, zMax, segments, (z) => {
      const span = getSpan(z);
      return { left: span.left, right: span.right, y: yTop };
    }, tileSize),
  );
  parts.push(
    makeCurvedWall(
      zMin,
      zMax,
      segments,
      (z) => getSpan(z).left,
      yBottom,
      yTop,
      tileSize,
    ),
  );
  // Right-facing vertical wall (flipped winding from left-facing)
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const z = zMin + ((zMax - zMin) * i) / segments;
    const x = getSpan(z).right;
    positions.push(x, yBottom, z, x, yTop, z);
    uvs.push(z / tileSize, yBottom / tileSize, z / tileSize, yTop / tileSize);
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const rightWall = new THREE.BufferGeometry();
  rightWall.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  rightWall.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  rightWall.setIndex(indices);
  rightWall.computeVertexNormals();
  parts.push(rightWall.toNonIndexed());

  // End caps at zMin and zMax
  for (const [zEnd, flip] of [
    [zMin, false],
    [zMax, true],
  ] as const) {
    const span = getSpan(zEnd);
    const cap = new THREE.PlaneGeometry(span.right - span.left, yTop - yBottom);
    if (flip) cap.rotateY(0);
    else cap.rotateY(Math.PI);
    cap.translate((span.left + span.right) * 0.5, (yBottom + yTop) * 0.5, zEnd);
    parts.push(nonIndexed(cap));
  }
  return mergeAll(parts);
}

function makeCurvedWall(
  zMin: number,
  zMax: number,
  segments: number,
  getX: (z: number) => number,
  yBottom: number,
  yTop: number,
  tileSize = 4,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const z = zMin + ((zMax - zMin) * i) / segments;
    const x = getX(z);
    positions.push(x, yBottom, z, x, yTop, z);
    uvs.push(z / tileSize, yBottom / tileSize, z / tileSize, yTop / tileSize);
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry.toNonIndexed();
}

function makeRampSurface(
  zMin: number,
  zMax: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  tileSize = 8,
): THREE.BufferGeometry {
  const positions = new Float32Array([
    x0, y0, zMin,
    x0, y0, zMax,
    x1, y1, zMin,
    x1, y1, zMax,
  ]);
  const uvs = new Float32Array([
    x0 / tileSize, zMin / tileSize,
    x0 / tileSize, zMax / tileSize,
    x1 / tileSize, zMin / tileSize,
    x1 / tileSize, zMax / tileSize,
  ]);
  const indices = [0, 1, 2, 2, 1, 3];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry.toNonIndexed();
}

function makeRampWall(
  zCenter: number,
  thickness: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  topY: number,
  bottomOffset = 0.34,
  tileSize = 4,
): THREE.BufferGeometry {
  const steps = 6;
  const innerZ = zCenter - thickness * 0.5;
  const outerZ = zCenter + thickness * 0.5;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const addVertex = (x: number, y: number, z: number): number => {
    const index = positions.length / 3;
    positions.push(x, y, z);
    uvs.push(x / tileSize, y / tileSize);
    return index;
  };

  const innerBottom: number[] = [];
  const innerTop: number[] = [];
  const outerBottom: number[] = [];
  const outerTop: number[] = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = x0 + (x1 - x0) * t;
    const rampY = y0 + (y1 - y0) * t;
    const bottom = rampY - bottomOffset;
    innerBottom.push(addVertex(x, bottom, innerZ));
    innerTop.push(addVertex(x, topY, innerZ));
    outerBottom.push(addVertex(x, bottom, outerZ));
    outerTop.push(addVertex(x, topY, outerZ));
  }

  const addQuad = (a: number, b: number, c: number, d: number): void => {
    indices.push(a, b, c, b, d, c);
  };

  for (let i = 0; i < steps; i++) {
    addQuad(innerBottom[i]!, innerTop[i]!, innerBottom[i + 1]!, innerTop[i + 1]!);
    addQuad(outerBottom[i]!, outerBottom[i + 1]!, outerTop[i]!, outerTop[i + 1]!);
    addQuad(innerTop[i]!, outerTop[i]!, innerTop[i + 1]!, outerTop[i + 1]!);
  }

  addQuad(
    innerBottom[0]!,
    outerBottom[0]!,
    innerTop[0]!,
    outerTop[0]!,
  );
  addQuad(
    innerBottom[steps]!,
    innerTop[steps]!,
    outerBottom[steps]!,
    outerTop[steps]!,
  );

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return nonIndexed(geometry);
}

function createSandTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = '#ebdec3';
    context.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 64; i++) {
      const x = (i * 157 + 29) % 512;
      const y = (i * 223 + 61) % 512;
      const radius = 32 + ((i * 37) % 56);
      const gradient = context.createRadialGradient(x, y, 2, x, y, radius);
      gradient.addColorStop(
        0,
        i % 2 === 0 ? 'rgba(255, 250, 236, 0.12)' : 'rgba(182, 152, 114, 0.09)',
      );
      gradient.addColorStop(1, 'rgba(235, 222, 195, 0)');
      context.fillStyle = gradient;
      context.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }
    for (let i = 0; i < 12000; i++) {
      const x = (i * 79 + ((i >> 8) * 23)) % 512;
      const y = (i * 149 + Math.floor(i / 512) * 31) % 512;
      context.fillStyle =
        i % 7 === 0
          ? 'rgba(255, 252, 244, 0.28)'
          : i % 3 === 0
            ? 'rgba(178, 148, 112, 0.16)'
            : 'rgba(222, 204, 174, 0.16)';
      context.fillRect(x, y, 2, 2);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

function makeBeachGeometry(
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  tileSize: number,
): THREE.BufferGeometry {
  const columns = 36;
  const rows = 96;
  const geometry = new THREE.PlaneGeometry(maxX - minX, maxZ - minZ, columns, rows);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate((minX + maxX) * 0.5, 0, (minZ + maxZ) * 0.5);
  const positions = geometry.getAttribute('position');
  const uvs = geometry.getAttribute('uv');
  const colors = new Float32Array(positions.count * 3);
  const dry = new THREE.Color('#f4e6ca');
  const damp = new THREE.Color('#d2b48a');
  const wet = new THREE.Color('#967c5c');
  const tmp = new THREE.Color();

  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    const z = positions.getZ(i);
    positions.setY(i, getGroundHeight(x, z));
    uvs.setXY(i, x / tileSize, z / tileSize);

    const shore = getShoreX(z);
    const distFromShore = x - shore;
    const dampT = THREE.MathUtils.smoothstep(distFromShore, -15, -3);
    const wetT = THREE.MathUtils.smoothstep(distFromShore, -4, 3);
    tmp.copy(dry).lerp(damp, dampT).lerp(wet, wetT);
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return nonIndexed(geometry);
}

export function buildTerrain(assets: AssetLoader): TerrainResult {
  const group = new THREE.Group();
  group.name = 'CoastalTerrain';
  const boxes: BoxCollider[] = [];
  const solids: SolidCollider[] = [];

  const asphalt = assets.loadPbrMaterial({
    folder: 'asphalt_01',
    tintHex: '#9a9994',
    roughness: 0.88,
    metalness: 0.02,
    normalScale: 0.65,
  });
  const cobble = assets.loadPbrMaterial({
    folder: 'cobblestone_01',
    tintHex: '#f0e5d4',
    roughness: 0.85,
    metalness: 0.02,
    normalScale: 0.7,
  });
  cobble.side = THREE.DoubleSide;
  const sand = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      map: createSandTexture(),
      vertexColors: true,
      roughness: 0.92,
      metalness: 0,
    }),
  );

  const yellowPaint = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0xe4b93f,
      roughness: 0.55,
      metalness: 0,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );
  const whitePaint = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0xf4efe6,
      roughness: 0.58,
      metalness: 0,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );
  const bikeGreen = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      map: createBikeLaneTexture(),
      color: 0xffffff,
      roughness: 0.82,
      metalness: 0,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );
  const concrete = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0xe2d8c8,
      roughness: 0.8,
      metalness: 0.02,
      side: THREE.DoubleSide,
    }),
  );
  const grassTexture = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      map: createGrassTexture(),
      roughness: 0.92,
      metalness: 0,
    }),
  );

  // Base roadbed keeps every street-level seam closed.
  const base = new THREE.Mesh(makeQuad(-212, 48, -0.02, -212, 212, 8), asphalt);
  base.receiveShadow = true;
  base.name = 'StreetBase';
  group.add(base);

  // City block sidewalks: full-block cobble slabs with 0.16 m curbs.
  const cobbleGeometries: THREE.BufferGeometry[] = [];
  for (const block of CITY_BLOCKS) {
    cobbleGeometries.push(
      makeBox(block.minX, block.maxX, 0, SIDEWALK_Y, block.minZ, block.maxZ, 4),
    );
  }

  // Ocean Drive west sidewalk and hotel forecourt (closed curb volumes).
  for (const [z0, z1] of WEST_SIDEWALK_SEGMENTS) {
    const segs = Math.max(4, Math.ceil((z1 - z0) / 5));
    cobbleGeometries.push(
      makeCurvedBoxStrip(
        z0,
        z1,
        segs,
        (z) => {
          const edges = getOceanDriveEdges(z);
          return { left: edges.west - 4, right: edges.west };
        },
        -0.02,
        SIDEWALK_Y,
        4,
      ),
    );
  }

  for (const [z0, z1] of FORECOURT_SEGMENTS) {
    const segs = Math.max(4, Math.ceil((z1 - z0) / 5));
    cobbleGeometries.push(
      makeCurvedBoxStrip(
        z0,
        z1,
        segs,
        (z) => ({
          left: 18,
          right: getOceanDriveEdges(z).west - 4,
        }),
        -0.02,
        SIDEWALK_Y,
        4,
      ),
    );
  }
  cobbleGeometries.push(
    makeBox(18, getOceanDriveCenterX(130) - 12, -0.02, SIDEWALK_Y, 122.5, 137.5, 4),
  );

  // Ocean Drive east promenade, split open cleanly at the three beach ramps.
  const promenadeCurbGeometries: THREE.BufferGeometry[] = [];
  for (const [z0, z1] of PROMENADE_SEGMENTS) {
    const segs = Math.max(6, Math.ceil((z1 - z0) / 4));
    cobbleGeometries.push(
      makeCurvedBoxStrip(
        z0,
        z1,
        segs,
        (z) => {
          const edges = getOceanDriveEdges(z);
          return { left: edges.east, right: 47.92 };
        },
        -0.02,
        SIDEWALK_Y,
        4,
      ),
    );
    // Solid stone border curb along the east edge (X = 48) separating promenade from park.
    promenadeCurbGeometries.push(
      makeBox(47.92, 48.14, -0.02, SIDEWALK_Y + 0.01, z0, z1, 4),
    );
  }

  // Roundabout island kerbs.
  const islandSide = new THREE.CylinderGeometry(
    ROUNDABOUT_INNER_R,
    ROUNDABOUT_INNER_R + 0.12,
    0.24,
    64,
  );
  islandSide.translate(0, 0.12, 0);
  cobbleGeometries.push(nonIndexed(islandSide));

  const seawallWall = new THREE.Mesh(mergeAll(cobbleGeometries), cobble);
  seawallWall.castShadow = true;
  seawallWall.receiveShadow = true;
  seawallWall.name = 'CobbleSidewalks';
  group.add(seawallWall);

  // Park paths and the island lawn (strictly outside ramp throats and without path overlaps).
  const grassGeometries: THREE.BufferGeometry[] = [];
  const parkSegments: readonly (readonly [number, number])[] = [
    [-212, -118.02],
    [-101.98, -8.02],
    [8.02, 101.98],
    [118.02, 212],
  ];
  for (const [z0, z1] of parkSegments) {
    grassGeometries.push(
      makeRibbon(z0, z1, Math.ceil((z1 - z0) / 5), () => ({
        left: 48.14,
        right: 71.8,
        y: PARK_Y + 0.008,
      }), 10),
    );
  }
  const islandLawn = new THREE.CylinderGeometry(
    ROUNDABOUT_INNER_R - 0.5,
    ROUNDABOUT_INNER_R - 0.5,
    0.04,
    64,
  );
  islandLawn.translate(0, 0.255, 0);
  grassGeometries.push(nonIndexed(islandLawn));
  const grassMesh = new THREE.Mesh(mergeAll(grassGeometries), grassTexture);
  grassMesh.receiveShadow = true;
  grassMesh.name = 'ParkLawn';
  group.add(grassMesh);

  const parkPathGeometries: THREE.BufferGeometry[] = [];
  for (const [z0, z1] of parkSegments) {
    parkPathGeometries.push(makeBox(54, 57, PARK_Y, PARK_Y + 0.04, z0, z1, 4));
    parkPathGeometries.push(makeBox(63, 66, PARK_Y, PARK_Y + 0.04, z0, z1, 4));
  }
  // E-W connector paths cut cleanly between the N-S paths (no coplanar Z-fighting).
  for (const pathZ of [-82, 82]) {
    parkPathGeometries.push(makeBox(48.14, 54, PARK_Y, PARK_Y + 0.04, pathZ, pathZ + 3, 4));
    parkPathGeometries.push(makeBox(57, 63, PARK_Y, PARK_Y + 0.04, pathZ, pathZ + 3, 4));
    parkPathGeometries.push(makeBox(66, 71.8, PARK_Y, PARK_Y + 0.04, pathZ, pathZ + 3, 4));
  }
  // Kiosk plazas outside the N-S paths.
  for (const kioskZ of [-55, 55]) {
    parkPathGeometries.push(makeBox(57, 63, PARK_Y, PARK_Y + 0.04, kioskZ - 6, kioskZ + 6, 4));
    parkPathGeometries.push(makeBox(66, 69, PARK_Y, PARK_Y + 0.04, kioskZ - 6, kioskZ + 6, 4));
  }
  // Promenade overlook pad at the opening spawn, strictly clear of Z >= 102 ramp throat!
  parkPathGeometries.push(makeBox(48.14, 54, PARK_Y, PARK_Y + 0.04, 85, 101.96, 4));
  const parkPathMesh = new THREE.Mesh(mergeAll(parkPathGeometries), cobble);
  parkPathMesh.receiveShadow = true;
  parkPathMesh.name = 'ParkPaths';
  group.add(parkPathMesh);

  const parkCurbGeometries: THREE.BufferGeometry[] = [...promenadeCurbGeometries];
  const parkFringeGeometries: THREE.BufferGeometry[] = [];
  for (const [z0, z1] of parkSegments) {
    for (const edgeX of [54, 57, 63, 66]) {
      parkCurbGeometries.push(
        makeBox(edgeX - 0.08, edgeX + 0.08, PARK_Y, PARK_Y + 0.055, z0, z1, 4),
      );
      parkFringeGeometries.push(
        makeBox(edgeX - 0.34, edgeX - 0.1, PARK_Y + 0.018, PARK_Y + 0.022, z0, z1, 4),
      );
      parkFringeGeometries.push(
        makeBox(edgeX + 0.1, edgeX + 0.34, PARK_Y + 0.018, PARK_Y + 0.022, z0, z1, 4),
      );
    }
  }
  const parkCurbMesh = new THREE.Mesh(mergeAll(parkCurbGeometries), concrete);
  parkCurbMesh.receiveShadow = true;
  parkCurbMesh.name = 'ParkPathCurbs';
  group.add(parkCurbMesh);
  const parkFringeMesh = new THREE.Mesh(
    mergeAll(parkFringeGeometries),
    assets.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0x3d6b3d,
        roughness: 0.95,
        metalness: 0,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    ),
  );
  parkFringeMesh.receiveShadow = true;
  parkFringeMesh.name = 'LawnEdgeFringe';
  group.add(parkFringeMesh);

  // Ocean Drive asphalt, bike lane, ramp approaches and ramp decks.
  const roadGeometries: THREE.BufferGeometry[] = [];
  const roundaboutApron = new THREE.RingGeometry(
    ROUNDABOUT_OUTER_R,
    ROUNDABOUT_CLEAR_R,
    96,
    1,
  );
  roundaboutApron.rotateX(-Math.PI / 2);
  roundaboutApron.translate(0, ROAD_Y + 0.004, 0);
  roadGeometries.push(nonIndexed(roundaboutApron));
  const roundaboutRing = new THREE.RingGeometry(
    ROUNDABOUT_INNER_R,
    ROUNDABOUT_OUTER_R,
    96,
    1,
  );
  roundaboutRing.rotateX(-Math.PI / 2);
  roundaboutRing.translate(0, ROAD_Y + 0.007, 0);
  roadGeometries.push(nonIndexed(roundaboutRing));
  roadGeometries.push(
    makeRibbon(-211, 211, 180, (z) => {
      const edges = getOceanDriveEdges(z);
      return { left: edges.west, right: edges.east, y: ROAD_Y + 0.008 };
    }, 8),
  );
  for (const rampZ of RAMP_ZS) {
    const edges = getOceanDriveEdges(rampZ);
    roadGeometries.push(
      makeQuad(
        edges.east - 0.04,
        RAMP_START_X + 0.04,
        ROAD_Y + 0.008,
        rampZ - RAMP_HALF_WIDTH,
        rampZ + RAMP_HALF_WIDTH,
        8,
      ),
    );
    roadGeometries.push(
      makeRampSurface(
        rampZ - RAMP_HALF_WIDTH,
        rampZ + RAMP_HALF_WIDTH,
        RAMP_START_X,
        SEAWALL_X,
        PARK_Y + 0.008,
        BEACH_Y,
        8,
      ),
    );
  }
  const roadMesh = new THREE.Mesh(mergeAll(roadGeometries), asphalt);
  roadMesh.receiveShadow = true;
  roadMesh.name = 'OceanDriveAsphalt';
  group.add(roadMesh);

  const bikeGeometries: THREE.BufferGeometry[] = [];
  for (const [z0, z1] of PROMENADE_SEGMENTS) {
    bikeGeometries.push(
      makeRibbon(z0, z1, Math.ceil((z1 - z0) / 4), (z) => {
        const edges = getOceanDriveEdges(z);
        return {
          left: edges.east + 0.3,
          right: edges.east + 2.9,
          y: SIDEWALK_Y + 0.014,
        };
      }, 4),
    );
  }
  const bikeMesh = new THREE.Mesh(mergeAll(bikeGeometries), bikeGreen);
  bikeMesh.receiveShadow = true;
  bikeMesh.name = 'GreenBikeLane';
  group.add(bikeMesh);

  const bikeCurbGeometries: THREE.BufferGeometry[] = [];
  for (const [z0, z1] of PROMENADE_SEGMENTS) {
    const segments = Math.ceil((z1 - z0) / 4);
    for (const offset of [0.22, 2.98]) {
      bikeCurbGeometries.push(
        makeCurvedBoxStrip(
          z0,
          z1,
          segments,
          (z) => {
            const edges = getOceanDriveEdges(z);
            return {
              left: edges.east + offset - 0.08,
              right: edges.east + offset + 0.08,
            };
          },
          SIDEWALK_Y,
          SIDEWALK_Y + 0.065,
          4,
        ),
      );
    }
  }
  const bikeCurbMesh = new THREE.Mesh(mergeAll(bikeCurbGeometries), concrete);
  bikeCurbMesh.receiveShadow = true;
  bikeCurbMesh.name = 'BikeLaneCurb';
  group.add(bikeCurbMesh);

  // Painted lines, crosswalks and yellow curb.
  const yellowGeometries: THREE.BufferGeometry[] = [];
  const whiteGeometries: THREE.BufferGeometry[] = [];

  for (const rampZ of RAMP_ZS) {
    for (const side of [-1, 1] as const) {
      const edgeZ = rampZ + side * (RAMP_HALF_WIDTH - 0.3);
      whiteGeometries.push(
        makeRampSurface(
          edgeZ - 0.065,
          edgeZ + 0.065,
          RAMP_START_X,
          SEAWALL_X,
          PARK_Y + 0.024,
          BEACH_Y + 0.024,
          4,
        ),
      );
    }
  }

  for (const [z0, z1] of PROMENADE_SEGMENTS) {
    const segments = Math.ceil((z1 - z0) / 4);
    for (const offset of [0.46, 2.72]) {
      whiteGeometries.push(
        makeRibbon(z0, z1, segments, (z) => {
          const edges = getOceanDriveEdges(z);
          return {
            left: edges.east + offset - 0.055,
            right: edges.east + offset + 0.055,
            y: SIDEWALK_Y + 0.018,
          };
        }, 4),
      );
    }
  }
  for (let z = -204; z <= 204; z += 8) {
    if (isOnRampSpan(z, 1)) continue;
    const edges = getOceanDriveEdges(z);
    const dash = new THREE.PlaneGeometry(0.09, 2.4);
    dash.rotateX(-Math.PI / 2);
    dash.translate(edges.east + 1.6, SIDEWALK_Y + 0.019, z);
    whiteGeometries.push(nonIndexed(dash));
  }

  for (let z = -206; z <= 206; z += 6) {
    if (isOnRampSpan(z, 1)) continue;
    const center = getOceanDriveCenterX(z);
    const nextCenter = getOceanDriveCenterX(z + 3);
    const yaw = Math.atan2(nextCenter - center, 3);
    const dash = new THREE.PlaneGeometry(0.18, 3.1);
    dash.rotateX(-Math.PI / 2);
    dash.rotateY(yaw);
    dash.translate((center + nextCenter) * 0.5, ROAD_Y + 0.024, z + 1.5);
    yellowGeometries.push(nonIndexed(dash));
  }

  for (const [z0, z1] of PROMENADE_SEGMENTS) {
    yellowGeometries.push(
      makeCurvedBoxStrip(
        z0,
        z1,
        Math.ceil((z1 - z0) / 4),
        (z) => {
          const edges = getOceanDriveEdges(z);
          return { left: edges.east - 0.22, right: edges.east + 0.06 };
        },
        -0.01,
        SIDEWALK_Y + 0.012,
        4,
      ),
    );
  }

  for (let z = -206; z <= 206; z += 5) {
    if (isOnRampSpan(z, 1)) continue;
    const edges = getOceanDriveEdges(z);
    const parkingDivider = new THREE.PlaneGeometry(0.12, 2.5);
    parkingDivider.rotateX(-Math.PI / 2);
    parkingDivider.translate(edges.east - 4, ROAD_Y + 0.022, z);
    whiteGeometries.push(nonIndexed(parkingDivider));

    const lane = new THREE.PlaneGeometry(0.1, 2.2);
    lane.rotateX(-Math.PI / 2);
    lane.translate(edges.west + 4, ROAD_Y + 0.02, z);
    whiteGeometries.push(nonIndexed(lane));
  }

  for (const avenueZ of [-130, 0, 130]) {
    for (let x = -196; x <= 8; x += 6) {
      if (Math.abs(x + 150) < 9 || Math.abs(x + 90) < 9) continue;
      const dash = new THREE.PlaneGeometry(2.8, 0.16);
      dash.rotateX(-Math.PI / 2);
      dash.translate(x + 1.4, ROAD_Y + 0.02, avenueZ);
      yellowGeometries.push(nonIndexed(dash));
    }
  }
  for (const avenueX of [-150, -90]) {
    for (let z = -196; z <= 196; z += 6) {
      if (Math.abs(z + 130) < 9 || Math.abs(z - 130) < 9 || Math.abs(z) < 10) continue;
      const dash = new THREE.PlaneGeometry(0.16, 2.8);
      dash.rotateX(-Math.PI / 2);
      dash.translate(avenueX, ROAD_Y + 0.02, z + 1.4);
      yellowGeometries.push(nonIndexed(dash));
    }
  }

  for (let i = 0; i < 28; i++) {
    const angle = (i / 28) * Math.PI * 2;
    const radius = (ROUNDABOUT_INNER_R + ROUNDABOUT_OUTER_R) * 0.5;
    const dash = new THREE.PlaneGeometry(0.18, 2.4);
    dash.rotateX(-Math.PI / 2);
    dash.rotateY(-angle);
    dash.translate(Math.cos(angle) * radius, ROAD_Y + 0.022, Math.sin(angle) * radius);
    whiteGeometries.push(nonIndexed(dash));
  }

  const crosswalkZs = [-134, -126, 0, 126, 134];
  for (const crossZ of crosswalkZs) {
    const center = getOceanDriveCenterX(crossZ);
    for (let offset = -7; offset <= 7; offset += 1.4) {
      const bar = new THREE.PlaneGeometry(0.58, 2.6);
      bar.rotateX(-Math.PI / 2);
      bar.translate(center + offset, ROAD_Y + 0.025, crossZ);
      whiteGeometries.push(nonIndexed(bar));
    }
  }

  const yellowMesh = new THREE.Mesh(mergeAll(yellowGeometries), yellowPaint);
  yellowMesh.receiveShadow = true;
  yellowMesh.name = 'YellowRoadPaint';
  group.add(yellowMesh);

  const whiteMesh = new THREE.Mesh(mergeAll(whiteGeometries), whitePaint);
  whiteMesh.receiveShadow = true;
  whiteMesh.name = 'WhiteRoadPaint';
  group.add(whiteMesh);

  // Seawall retaining face, parapet and ramp side curbs.
  const concreteGeometries: THREE.BufferGeometry[] = [];
  const seawallSegments: readonly (readonly [number, number])[] = [
    [-211, -118.02],
    [-101.98, -8.02],
    [8.02, 101.98],
    [118.02, 211],
  ];
  for (const [z0, z1] of seawallSegments) {
    concreteGeometries.push(makeBox(SEAWALL_X - 0.35, SEAWALL_X + 0.3, BEACH_Y - 0.15, 0, z0, z1, 4));
    concreteGeometries.push(makeBox(SEAWALL_X - 0.7, SEAWALL_X + 0.35, 0, 0.55, z0, z1, 4));
    concreteGeometries.push(makeBox(SEAWALL_X - 0.78, SEAWALL_X + 0.42, 0.55, 0.63, z0, z1, 4));
    boxes.push({ minX: SEAWALL_X - 0.8, maxX: SEAWALL_X + 0.45, minZ: z0, maxZ: z1 });
    solids.push({
      minX: SEAWALL_X - 0.8,
      maxX: SEAWALL_X + 0.45,
      minY: BEACH_Y - 0.2,
      maxY: 0.63,
      minZ: z0,
      maxZ: z1,
    });
  }

  const rampMetalGeometries: THREE.BufferGeometry[] = [];
  for (const rampZ of RAMP_ZS) {
    const rampWidth = RAMP_HALF_WIDTH;
    const wallTop = PARK_Y + 0.48;
    const wallCap = wallTop + 0.12;

    // Closed deck underside and solid side retaining walls.
    concreteGeometries.push(
      makeRampSurface(
        rampZ - rampWidth,
        rampZ + rampWidth,
        RAMP_START_X,
        SEAWALL_X,
        PARK_Y - 0.34,
        BEACH_Y - 0.34,
        4,
      ),
    );
    concreteGeometries.push(
      makeBox(
        RAMP_START_X - 0.12,
        RAMP_START_X + 0.22,
        PARK_Y,
        PARK_Y + 0.014,
        rampZ - rampWidth,
        rampZ + rampWidth,
        4,
      ),
    );
    concreteGeometries.push(
      makeBox(
        RAMP_START_X - 0.16,
        RAMP_START_X + 0.16,
        PARK_Y - 0.38,
        PARK_Y,
        rampZ - rampWidth,
        rampZ + rampWidth,
        4,
      ),
    );

    for (const side of [-1, 1] as const) {
      const edgeZ = rampZ + side * (rampWidth + 0.18);
      concreteGeometries.push(
        makeRampWall(
          edgeZ,
          0.36,
          RAMP_START_X - 0.1,
          SEAWALL_X + 0.16,
          PARK_Y,
          BEACH_Y,
          wallTop,
          0.36,
          4,
        ),
      );
      concreteGeometries.push(
        makeBox(
          RAMP_START_X - 0.2,
          SEAWALL_X + 0.24,
          wallTop,
          wallCap,
          edgeZ - 0.22,
          edgeZ + 0.22,
          4,
        ),
      );

      // Metal handrail with posts.
      for (const postX of [60.35, 63.0, 65.65, 68.3, 70.95, 71.9]) {
        rampMetalGeometries.push(
          makeBox(postX - 0.05, postX + 0.05, wallCap, wallCap + 1.02, edgeZ - 0.05, edgeZ + 0.05, 4),
        );
      }
      rampMetalGeometries.push(
        makeBox(RAMP_START_X - 0.1, SEAWALL_X + 0.16, wallCap + 0.9, wallCap + 0.98, edgeZ - 0.04, edgeZ + 0.04, 4),
      );
      rampMetalGeometries.push(
        makeBox(RAMP_START_X - 0.1, SEAWALL_X + 0.16, wallCap + 0.44, wallCap + 0.5, edgeZ - 0.035, edgeZ + 0.035, 4),
      );

      boxes.push({
        minX: RAMP_START_X - 0.2,
        maxX: SEAWALL_X + 0.2,
        minZ: edgeZ - 0.22,
        maxZ: edgeZ + 0.22,
      });
      solids.push({
        minX: RAMP_START_X - 0.2,
        maxX: SEAWALL_X + 0.2,
        minY: BEACH_Y - 0.4,
        maxY: PARK_Y + 1.75,
        minZ: edgeZ - 0.24,
        maxZ: edgeZ + 0.24,
      });
    }
  }
  if (rampMetalGeometries.length > 0) {
    const rampMetal = new THREE.Mesh(
      mergeAll(rampMetalGeometries),
      assets.trackMaterial(
        new THREE.MeshStandardMaterial({
          color: 0x3f4c58,
          roughness: 0.36,
          metalness: 0.78,
        }),
      ),
    );
    rampMetal.castShadow = true;
    rampMetal.receiveShadow = true;
    rampMetal.name = 'RampRailings';
    group.add(rampMetal);
  }

  // Park perimeter and world edge walls.
  concreteGeometries.push(makeBox(-212, -210.6, -0.2, 1.35, -212, 212, 4));
  concreteGeometries.push(makeBox(-220, SEAWALL_X, -0.2, 1.1, -212.4, -211, 4));
  concreteGeometries.push(makeBox(-220, SEAWALL_X, -0.2, 1.1, 211, 212.4, 4));
  boxes.push(
    { minX: -220, maxX: -210.5, minZ: -212.5, maxZ: 212.5 },
    { minX: -220, maxX: SEAWALL_X, minZ: -212.5, maxZ: -210.8 },
    { minX: -220, maxX: SEAWALL_X, minZ: 210.8, maxZ: 212.5 },
  );
  solids.push(
    {
      minX: -220,
      maxX: -210.5,
      minY: -1,
      maxY: 1.4,
      minZ: -212.5,
      maxZ: 212.5,
    },
    {
      minX: -220,
      maxX: SEAWALL_X,
      minY: -1,
      maxY: 1.1,
      minZ: -212.5,
      maxZ: -210.8,
    },
    {
      minX: -220,
      maxX: SEAWALL_X,
      minY: -1,
      maxY: 1.1,
      minZ: 210.8,
      maxZ: 212.5,
    },
  );

  const concreteMesh = new THREE.Mesh(mergeAll(concreteGeometries), concrete);
  concreteMesh.castShadow = true;
  concreteMesh.receiveShadow = true;
  concreteMesh.name = 'SeawallConcrete';
  group.add(concreteMesh);

  // Seamless vertex-colored white sand beach sloping cleanly beneath the surf.
  const sandMesh = new THREE.Mesh(makeBeachGeometry(72, 140, -212, 212, 8), sand);
  sandMesh.receiveShadow = true;
  sandMesh.name = 'WhiteSandBeach';
  group.add(sandMesh);

  const foamMaterial = assets.trackMaterial(
    new THREE.MeshBasicMaterial({
      map: createFoamTexture(),
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    }),
  );
  const foamGeometry = makeRibbon(212, -212, 150, (z) => {
    const left = getShoreX(z) - 2.6;
    return { left, right: left + 7.2, y: OCEAN_Y + 0.03 };
  }, 8);
  const foamMesh = new THREE.Mesh(foamGeometry, foamMaterial);
  foamMesh.name = 'ShorelineFoam';
  foamMesh.renderOrder = 4;
  group.add(foamMesh);

  const foamTrailMaterial = assets.trackMaterial(
    new THREE.MeshBasicMaterial({
      map: createFoamTexture(),
      color: 0xffffff,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    }),
  );
  const foamTrailGeometry = makeRibbon(212, -212, 150, (z) => {
    const left = getShoreX(z) - 5.2 + Math.sin(z * 0.16) * 0.45;
    return { left, right: left + 4.8, y: OCEAN_Y + 0.01 };
  }, 8);
  const foamTrailMesh = new THREE.Mesh(foamTrailGeometry, foamTrailMaterial);
  foamTrailMesh.name = 'ShorelineFoamTrail';
  foamTrailMesh.renderOrder = 4;
  group.add(foamTrailMesh);

  return { group, boxes, solids };
}
