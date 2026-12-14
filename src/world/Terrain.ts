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
  [-211, -119],
  [-101, -9],
  [9, 101],
  [119, 211],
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

function makeRampSide(
  z: number,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  height: number,
): THREE.BufferGeometry {
  const positions = new Float32Array([
    x0, y0, z,
    x1, y1, z,
    x0, y0 + height, z,
    x1, y1 + height, z,
  ]);
  const uvs = new Float32Array([
    x0 / 4, y0 / 4,
    x1 / 4, y1 / 4,
    x0 / 4, (y0 + height) / 4,
    x1 / 4, (y1 + height) / 4,
  ]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex([0, 2, 1, 1, 2, 3]);
  geometry.computeVertexNormals();
  return geometry.toNonIndexed();
}

function makeSandStrip(
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  lift: number,
  tileSize: number,
): THREE.BufferGeometry {
  const columns = 26;
  const rows = 68;
  const geometry = new THREE.PlaneGeometry(maxX - minX, maxZ - minZ, columns, rows);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate((minX + maxX) * 0.5, 0, (minZ + maxZ) * 0.5);
  const positions = geometry.getAttribute('position');
  const uvs = geometry.getAttribute('uv');
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    const z = positions.getZ(i);
    positions.setY(i, getGroundHeight(x, z) + lift);
    uvs.setXY(i, x / tileSize, z / tileSize);
  }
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
  const sand = assets.loadPbrMaterial({
    folder: 'aerial_beach_03',
    tintHex: '#f3e4ca',
    roughness: 0.94,
    metalness: 0,
    normalScale: 0.55,
  });
  const wetSand = assets.trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0xbd9f7c,
      roughness: 0.52,
      metalness: 0.06,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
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

  // Ocean Drive west sidewalk and hotel forecourt.
  for (const [z0, z1] of WEST_SIDEWALK_SEGMENTS) {
    cobbleGeometries.push(
      makeRibbon(z0, z1, Math.max(4, Math.ceil((z1 - z0) / 5)), (z) => {
        const edges = getOceanDriveEdges(z);
        return { left: edges.west - 4, right: edges.west, y: SIDEWALK_Y };
      }, 4),
    );
    cobbleGeometries.push(
      makeCurvedWall(
        z0,
        z1,
        Math.max(4, Math.ceil((z1 - z0) / 5)),
        (z) => getOceanDriveEdges(z).west,
        0,
        SIDEWALK_Y,
        4,
      ),
    );
  }

  for (const [z0, z1] of FORECOURT_SEGMENTS) {
    cobbleGeometries.push(
      makeRibbon(z0, z1, Math.max(4, Math.ceil((z1 - z0) / 5)), (z) => ({
        left: 18,
        right: getOceanDriveEdges(z).west - 4,
        y: SIDEWALK_Y,
      }), 4),
    );
  }
  cobbleGeometries.push(
    makeBox(18, getOceanDriveCenterX(130) - 12, 0, SIDEWALK_Y, 122.5, 137.5, 4),
  );

  // Ocean Drive east promenade, split open at the three beach ramps.
  for (const [z0, z1] of PROMENADE_SEGMENTS) {
    cobbleGeometries.push(
      makeRibbon(z0, z1, Math.max(6, Math.ceil((z1 - z0) / 4)), (z) => {
        const edges = getOceanDriveEdges(z);
        return { left: edges.east, right: 48, y: SIDEWALK_Y };
      }, 4),
    );
    cobbleGeometries.push(
      makeCurvedWall(
        z0,
        z1,
        Math.max(6, Math.ceil((z1 - z0) / 4)),
        (z) => getOceanDriveEdges(z).east,
        0,
        SIDEWALK_Y,
        4,
      ),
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

  // Park paths and the island lawn.
  const grassGeometries: THREE.BufferGeometry[] = [];
  const parkSegments: readonly (readonly [number, number])[] = [
    [-212, -119],
    [-101, -9],
    [9, 101],
    [119, 212],
  ];
  for (const [z0, z1] of parkSegments) {
    grassGeometries.push(
      makeRibbon(z0, z1, Math.ceil((z1 - z0) / 5), () => ({
        left: 48,
        right: 71.8,
        y: PARK_Y + 0.015,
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
  for (const pathZ of [-82, 82]) {
    parkPathGeometries.push(makeBox(48, 71.8, PARK_Y, PARK_Y + 0.04, pathZ, pathZ + 3, 4));
  }
  for (const kioskZ of [-55, 55]) {
    parkPathGeometries.push(makeBox(57, 69, PARK_Y, PARK_Y + 0.04, kioskZ - 6, kioskZ + 6, 4));
  }
  // Promenade overlook pad at the opening spawn.
  parkPathGeometries.push(makeBox(48, 55, PARK_Y, PARK_Y + 0.03, 88, 112, 4));
  const parkPathMesh = new THREE.Mesh(mergeAll(parkPathGeometries), cobble);
  parkPathMesh.receiveShadow = true;
  parkPathMesh.name = 'ParkPaths';
  group.add(parkPathMesh);

  const parkCurbGeometries: THREE.BufferGeometry[] = [];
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
        edges.east - 0.4,
        RAMP_START_X + 0.2,
        ROAD_Y + 0.012,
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
        PARK_Y,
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
          left: edges.east + 0.35,
          right: edges.east + 2.85,
          y: SIDEWALK_Y + 0.022,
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
        makeRibbon(z0, z1, segments, (z) => {
          const edges = getOceanDriveEdges(z);
          return {
            left: edges.east + offset - 0.08,
            right: edges.east + offset + 0.08,
            y: SIDEWALK_Y + 0.072,
          };
        }, 4),
      );
      bikeCurbGeometries.push(
        makeCurvedWall(
          z0,
          z1,
          segments,
          (z) => getOceanDriveEdges(z).east + offset - 0.08,
          SIDEWALK_Y,
          SIDEWALK_Y + 0.072,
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

  for (const [z0, z1] of PROMENADE_SEGMENTS) {
    const segments = Math.ceil((z1 - z0) / 4);
    for (const offset of [0.46, 2.72]) {
      whiteGeometries.push(
        makeRibbon(z0, z1, segments, (z) => {
          const edges = getOceanDriveEdges(z);
          return {
            left: edges.east + offset - 0.055,
            right: edges.east + offset + 0.055,
            y: SIDEWALK_Y + 0.03,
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
    dash.translate(edges.east + 1.6, SIDEWALK_Y + 0.034, z);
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
      makeCurvedWall(
        z0,
        z1,
        Math.ceil((z1 - z0) / 4),
        (z) => getOceanDriveEdges(z).east - 0.02,
        0,
        0.19,
        4,
      ),
    );
    yellowGeometries.push(
      makeRibbon(z0, z1, Math.ceil((z1 - z0) / 4), (z) => {
        const edges = getOceanDriveEdges(z);
        return { left: edges.east - 0.28, right: edges.east, y: 0.191 };
      }, 4),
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
    [-211, -119],
    [-101, -9],
    [9, 101],
    [119, 211],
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

  for (const rampZ of RAMP_ZS) {
    for (const side of [-1, 1] as const) {
      const edgeZ = rampZ + side * (RAMP_HALF_WIDTH + 0.18);
      concreteGeometries.push(
        makeRampSide(edgeZ, RAMP_START_X, SEAWALL_X, PARK_Y, BEACH_Y, 0.42),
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
        minY: BEACH_Y - 0.2,
        maxY: PARK_Y + 0.5,
        minZ: edgeZ - 0.24,
        maxZ: edgeZ + 0.24,
      });
    }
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

  // Sand beach and wet shoreline band.
  const sandMesh = new THREE.Mesh(makeSandStrip(72, 150.5, -212, 212, 0, 14), sand);
  sandMesh.receiveShadow = true;
  sandMesh.name = 'WhiteSandBeach';
  group.add(sandMesh);

  const wetMesh = new THREE.Mesh(makeSandStrip(143.5, 151.5, -212, 212, 0.012, 14), wetSand);
  wetMesh.receiveShadow = true;
  wetMesh.name = 'WetShoreline';
  group.add(wetMesh);

  return { group, boxes, solids };
}
