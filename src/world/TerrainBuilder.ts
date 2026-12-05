import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { type AssetLoader } from '../core/AssetLoader';
import {
  BEACH_Y,
  BIKE_LANE_WIDTH,
  CITY_ROAD_Y,
  EW_AVENUES,
  NS_AVENUE_HALF_WIDTH,
  NS_AVENUE_XS,
  OCEAN_DRIVE_HALF_WIDTH,
  PARK_Y,
  PLAY_MAX_Z,
  PLAY_MIN_X,
  PLAY_MIN_Z,
  PROMENADE_WIDTH,
  RAMP_HALF_WIDTH,
  RAMP_TOP_X,
  RAMP_ZS,
  ROUNDABOUT_INNER_R,
  ROUNDABOUT_ISLAND_Y,
  ROUNDABOUT_OUTER_R,
  SEAWALL_X,
  SIDEWALK_OFFSET,
  SIDEWALK_Y,
  getGroundHeight,
  getOceanDriveCenterX,
  isOnRampSpan,
} from './WorldLayout';

export interface SeawallSegment {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface TerrainBuildResult {
  group: THREE.Group;
  seawallColliders: SeawallSegment[];
}

function applyWorldPlanarUVs(geo: THREE.BufferGeometry, tileSize = 10): THREE.BufferGeometry {
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo;
  const pos = nonIndexed.getAttribute('position');
  const uv = nonIndexed.getAttribute('uv');
  if (pos && uv) {
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      uv.setXY(i, x / tileSize, z / tileSize);
    }
    uv.needsUpdate = true;
  }
  return nonIndexed;
}

function makeTranslatedBox(
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number,
  tileSize = 10,
): THREE.BufferGeometry {
  const w = maxX - minX;
  const h = maxY - minY;
  const d = maxZ - minZ;
  const box = new THREE.BoxGeometry(w, h, d);
  box.translate((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5);
  return applyWorldPlanarUVs(box, tileSize);
}

function makeFlatQuad(
  minX: number,
  maxX: number,
  y: number,
  minZ: number,
  maxZ: number,
): THREE.BufferGeometry {
  const w = maxX - minX;
  const d = maxZ - minZ;
  const plane = new THREE.PlaneGeometry(w, d);
  plane.rotateX(-Math.PI / 2);
  plane.translate((minX + maxX) * 0.5, y, (minZ + maxZ) * 0.5);
  return applyWorldPlanarUVs(plane, 10);
}

function buildRibbonGeometry(
  zMin: number,
  zMax: number,
  segments: number,
  getSpan: (z: number) => { left: number; right: number; y: number },
  thickness = 0,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const z = zMin + (zMax - zMin) * t;
    const { left, right, y } = getSpan(z);
    positions.push(left, y, z, right, y, z);
    normals.push(0, 1, 0, 0, 1, 0);
    uvs.push(left / 10, z / 10, right / 10, z / 10);
  }

  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b, b, c, d);
  }

  if (thickness > 0) {
    const baseOffset = (segments + 1) * 2;
    // Left vertical skirt & right vertical skirt
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const z = zMin + (zMax - zMin) * t;
      const { left, right, y } = getSpan(z);
      const yb = y - thickness;
      positions.push(left, yb, z, right, yb, z);
      normals.push(-1, 0, 0, 1, 0, 0);
      uvs.push(z / 10, yb / 10, z / 10, yb / 10);
    }
    for (let i = 0; i < segments; i++) {
      const topL0 = i * 2;
      const topL1 = (i + 1) * 2;
      const botL0 = baseOffset + i * 2;
      const botL1 = baseOffset + (i + 1) * 2;
      indices.push(topL0, botL0, topL1, topL1, botL0, botL1);

      const topR0 = topL0 + 1;
      const topR1 = topL1 + 1;
      const botR0 = botL0 + 1;
      const botR1 = botL1 + 1;
      indices.push(topR0, topR1, botR0, topR1, botR1, botR0);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo.toNonIndexed();
}

function createParkTurfTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#4f824a';
    ctx.fillRect(0, 0, 256, 256);
    // Subtle coastal lawn mowing stripes
    ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
    ctx.fillRect(0, 0, 128, 256);
    // Fine grass blade grain
    for (let i = 0; i < 3200; i++) {
      const gx = (i * 73) % 256;
      const gy = (i * 137 + Math.floor(i / 256) * 29) % 256;
      ctx.fillStyle = i % 3 === 0 ? 'rgba(130, 180, 96, 0.28)' : 'rgba(34, 68, 32, 0.24)';
      ctx.fillRect(gx, gy, 2, 3);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

export function buildTerrain(assets: AssetLoader): TerrainBuildResult {
  const group = new THREE.Group();
  group.name = 'WorldTerrain';

  const asphaltMat = assets.loadPbrMaterial({
    folder: 'asphalt_01',
    repeatX: 1,
    repeatY: 1,
    roughness: 0.88,
    metalness: 0.04,
  });
  const cobbleMat = assets.loadPbrMaterial({
    folder: 'cobblestone_01',
    repeatX: 2.2,
    repeatY: 2.2,
    tintHex: '#efe5d6',
    roughness: 0.85,
  });
  const beachMat = assets.loadPbrMaterial({
    folder: 'aerial_beach_03',
    repeatX: 1,
    repeatY: 1,
    tintHex: '#f6ebd6',
    roughness: 0.94,
    normalScale: 0.55,
  });

  const yellowPaintMat = new THREE.MeshStandardMaterial({
    color: 0xe6b83a,
    roughness: 0.62,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const whitePaintMat = new THREE.MeshStandardMaterial({
    color: 0xf4efe6,
    roughness: 0.65,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const bikeLaneMat = new THREE.MeshStandardMaterial({
    color: 0x4a7c59,
    roughness: 0.85,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const grassTex = createParkTurfTexture();
  const grassMat = new THREE.MeshStandardMaterial({
    map: grassTex,
    roughness: 0.92,
  });
  const concreteMat = new THREE.MeshStandardMaterial({
    color: 0xdfd5c5,
    roughness: 0.82,
  });

  // 1. Base City Asphalt Roadbed (West district + Roundabout zone + East connectors)
  const roadGeos: THREE.BufferGeometry[] = [];
  roadGeos.push(makeTranslatedBox(-220, 48, 0.0, CITY_ROAD_Y, -220, 220));
  // Winding Ocean Drive asphalt ribbon
  roadGeos.push(
    buildRibbonGeometry(-214, 214, 140, (z) => {
      const cx = getOceanDriveCenterX(z);
      return {
        left: cx - OCEAN_DRIVE_HALF_WIDTH,
        right: cx + OCEAN_DRIVE_HALF_WIDTH,
        y: CITY_ROAD_Y + 0.004,
      };
    }),
  );
  // Ramp flat road connectors from Ocean Drive to Ramp Top
  for (const rz of RAMP_ZS) {
    const odEast = getOceanDriveCenterX(rz) + OCEAN_DRIVE_HALF_WIDTH - 0.5;
    roadGeos.push(
      makeFlatQuad(odEast, RAMP_TOP_X, CITY_ROAD_Y + 0.006, rz - RAMP_HALF_WIDTH, rz + RAMP_HALF_WIDTH),
    );
  }
  const roadMesh = new THREE.Mesh(mergeGeometries(roadGeos), asphaltMat);
  roadMesh.receiveShadow = true;
  roadMesh.name = 'AsphaltRoads';
  group.add(roadMesh);

  // 2. Sidewalks (West City Blocks + Ocean Drive West Sidewalk + East Promenade)
  const cobbleGeos: THREE.BufferGeometry[] = [];
  const xBlocks: readonly [number, number][] = [
    [-200, -150],
    [-140, -90],
    [-80, -37],
  ];
  const zBlocks: readonly [number, number][] = [
    [-180, -115],
    [-105, -7],
    [7, 105],
    [115, 180],
  ];
  for (const [bx0, bx1] of xBlocks) {
    for (const [bz0, bz1] of zBlocks) {
      cobbleGeos.push(makeTranslatedBox(bx0, bx1, CITY_ROAD_Y, SIDEWALK_Y, bz0, bz1, 4.5));
    }
  }
  // Outer border sidewalks on West/North/South edges
  cobbleGeos.push(makeTranslatedBox(-220, -210, CITY_ROAD_Y, SIDEWALK_Y, -220, 220, 4.5));
  cobbleGeos.push(makeTranslatedBox(-210, 40, CITY_ROAD_Y, SIDEWALK_Y, -220, -190, 4.5));
  cobbleGeos.push(makeTranslatedBox(-210, 40, CITY_ROAD_Y, SIDEWALK_Y, 190, 220, 4.5));

  // Ocean Drive West Sidewalk strips (between X=-27 and Ocean Drive West edge, leaving Roundabout & E-W avenues open)
  const odWestStrips: readonly [number, number][] = [
    [-180, -115],
    [-105, -28],
    [28, 105],
    [115, 180],
  ];
  for (const [sz0, sz1] of odWestStrips) {
    cobbleGeos.push(
      buildRibbonGeometry(
        sz0,
        sz1,
        24,
        (z) => ({
          left: -27,
          right: getOceanDriveCenterX(z) - OCEAN_DRIVE_HALF_WIDTH,
          y: SIDEWALK_Y,
        }),
        SIDEWALK_OFFSET,
      ),
    );
  }

  // Roundabout inner stone curb ring & walkway
  const islandOuterRing = new THREE.CylinderGeometry(ROUNDABOUT_INNER_R, ROUNDABOUT_INNER_R + 0.25, 0.22, 48);
  islandOuterRing.translate(0, CITY_ROAD_Y + 0.11, 0);
  cobbleGeos.push(applyWorldPlanarUVs(islandOuterRing, 4.5));

  // Ocean Drive East Cobblestone Promenade (split around the 3 ramp crossings)
  const promSegments: readonly [number, number][] = [
    [-214, -117],
    [-103, -7],
    [7, 103],
    [117, 214],
  ];
  for (const [pz0, pz1] of promSegments) {
    cobbleGeos.push(
      buildRibbonGeometry(
        pz0,
        pz1,
        32,
        (z) => {
          const left = getOceanDriveCenterX(z) + OCEAN_DRIVE_HALF_WIDTH + BIKE_LANE_WIDTH;
          return {
            left,
            right: left + PROMENADE_WIDTH,
            y: SIDEWALK_Y,
          };
        },
        SIDEWALK_OFFSET,
      ),
    );
  }

  // Beach Park cobblestone plaza walkways to kiosks & seawall overlook
  for (const kz of [-55, 55]) {
    const promRight = getOceanDriveCenterX(kz) + OCEAN_DRIVE_HALF_WIDTH + BIKE_LANE_WIDTH + PROMENADE_WIDTH - 0.5;
    cobbleGeos.push(makeTranslatedBox(promRight, SEAWALL_X - 0.4, CITY_ROAD_Y, PARK_Y + 0.04, kz - 5.5, kz + 5.5, 4.5));
  }

  // 3 Driveable Seawall Ramps (sloping from X=62, Y=1.2 down to X=74, Y=0.0)
  for (const rz of RAMP_ZS) {
    const rampGeo = new THREE.BufferGeometry();
    const x0 = RAMP_TOP_X;
    const x1 = SEAWALL_X;
    const y0 = CITY_ROAD_Y;
    const y1 = BEACH_Y;
    const z0 = rz - RAMP_HALF_WIDTH;
    const z1 = rz + RAMP_HALF_WIDTH;
    const verts = new Float32Array([
      x0, y0, z0,
      x1, y1, z0,
      x0, y0, z1,
      x1, y1, z0,
      x1, y1, z1,
      x0, y0, z1,
    ]);
    const slopeVec = new THREE.Vector3(x1 - x0, y1 - y0, 0);
    const n = new THREE.Vector3(-slopeVec.y, slopeVec.x, 0).normalize();
    const norms = new Float32Array([
      n.x, n.y, n.z,
      n.x, n.y, n.z,
      n.x, n.y, n.z,
      n.x, n.y, n.z,
      n.x, n.y, n.z,
      n.x, n.y, n.z,
    ]);
    const uvs = new Float32Array([
      x0 / 10, z0 / 10,
      x1 / 10, z0 / 10,
      x0 / 10, z1 / 10,
      x1 / 10, z0 / 10,
      x1 / 10, z1 / 10,
      x0 / 10, z1 / 10,
    ]);
    rampGeo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    rampGeo.setAttribute('normal', new THREE.BufferAttribute(norms, 3));
    rampGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    cobbleGeos.push(rampGeo);
  }

  const cobbleMesh = new THREE.Mesh(mergeGeometries(cobbleGeos), cobbleMat);
  cobbleMesh.receiveShadow = true;
  cobbleMesh.castShadow = true;
  cobbleMesh.name = 'SidewalksAndRamps';
  group.add(cobbleMesh);

  // 3. Green Bike Lane along Ocean Drive East edge
  const bikeGeos: THREE.BufferGeometry[] = [];
  for (const [pz0, pz1] of promSegments) {
    bikeGeos.push(
      buildRibbonGeometry(pz0, pz1, 32, (z) => {
        const left = getOceanDriveCenterX(z) + OCEAN_DRIVE_HALF_WIDTH;
        return { left, right: left + BIKE_LANE_WIDTH, y: CITY_ROAD_Y + 0.01 };
      }),
    );
  }
  const bikeLaneMesh = new THREE.Mesh(mergeGeometries(bikeGeos), bikeLaneMat);
  bikeLaneMesh.receiveShadow = true;
  group.add(bikeLaneMesh);

  // 4. Road Markings, Yellow Curbs & Crosswalks
  const yellowGeos: THREE.BufferGeometry[] = [];
  const whiteGeos: THREE.BufferGeometry[] = [];

  // Ocean Drive yellow curb + dashed centerline
  for (let z = -208; z <= 206; z += 6) {
    const cx = getOceanDriveCenterX(z);
    const cxNext = getOceanDriveCenterX(z + 3);
    const yaw = Math.atan2(cxNext - cx, 3);
    const dash = new THREE.PlaneGeometry(0.18, 3.0);
    dash.rotateX(-Math.PI / 2);
    dash.rotateY(yaw);
    dash.translate((cx + cxNext) * 0.5, CITY_ROAD_Y + 0.018, z + 1.5);
    yellowGeos.push(dash.toNonIndexed());
  }
  // Yellow curb strip on East side of Ocean Drive
  for (const [pz0, pz1] of promSegments) {
    yellowGeos.push(
      buildRibbonGeometry(
        pz0,
        pz1,
        28,
        (z) => {
          const e = getOceanDriveCenterX(z) + OCEAN_DRIVE_HALF_WIDTH;
          return { left: e - 0.25, right: e + 0.05, y: CITY_ROAD_Y + 0.08 };
        },
        0.08,
      ),
    );
  }

  // White bike-lane edge dashes & raised dome dividers
  for (let z = -206; z <= 206; z += 5) {
    if (isOnRampSpan(z)) continue;
    const e = getOceanDriveCenterX(z) + OCEAN_DRIVE_HALF_WIDTH;
    const stripe = new THREE.PlaneGeometry(0.14, 2.5);
    stripe.rotateX(-Math.PI / 2);
    stripe.translate(e + BIKE_LANE_WIDTH - 0.12, CITY_ROAD_Y + 0.018, z);
    whiteGeos.push(stripe.toNonIndexed());
  }

  // West District avenue yellow centerlines & intersection crosswalks
  for (const ax of NS_AVENUE_XS) {
    for (const [bz0, bz1] of zBlocks) {
      for (let z = bz0 + 4; z < bz1 - 4; z += 6) {
        const dash = new THREE.PlaneGeometry(0.16, 2.8);
        dash.rotateX(-Math.PI / 2);
        dash.translate(ax, CITY_ROAD_Y + 0.015, z + 1.4);
        yellowGeos.push(dash.toNonIndexed());
      }
      // Crosswalk bars at block ends
      for (let dx = -NS_AVENUE_HALF_WIDTH + 1.2; dx <= NS_AVENUE_HALF_WIDTH - 1.2; dx += 1.4) {
        const cwA = new THREE.PlaneGeometry(0.65, 2.4);
        cwA.rotateX(-Math.PI / 2);
        cwA.translate(ax + dx, CITY_ROAD_Y + 0.016, bz0 + 1.6);
        whiteGeos.push(cwA.toNonIndexed());
        const cwB = new THREE.PlaneGeometry(0.65, 2.4);
        cwB.rotateX(-Math.PI / 2);
        cwB.translate(ax + dx, CITY_ROAD_Y + 0.016, bz1 - 1.6);
        whiteGeos.push(cwB.toNonIndexed());
      }
    }
  }
  for (const av of EW_AVENUES) {
    for (const [bx0, bx1] of xBlocks) {
      for (let x = bx0 + 4; x < bx1 - 4; x += 6) {
        const dash = new THREE.PlaneGeometry(2.8, 0.16);
        dash.rotateX(-Math.PI / 2);
        dash.translate(x + 1.4, CITY_ROAD_Y + 0.015, av.z);
        yellowGeos.push(dash.toNonIndexed());
      }
    }
  }

  // Roundabout dashed lane ring
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const r = (ROUNDABOUT_INNER_R + ROUNDABOUT_OUTER_R) * 0.5;
    const dash = new THREE.PlaneGeometry(0.18, 2.2);
    dash.rotateX(-Math.PI / 2);
    dash.rotateY(-a);
    dash.translate(Math.cos(a) * r, CITY_ROAD_Y + 0.016, Math.sin(a) * r);
    whiteGeos.push(dash.toNonIndexed());
  }

  const yellowMarkMesh = new THREE.Mesh(mergeGeometries(yellowGeos), yellowPaintMat);
  yellowMarkMesh.receiveShadow = true;
  group.add(yellowMarkMesh);

  const whiteMarkMesh = new THREE.Mesh(mergeGeometries(whiteGeos), whitePaintMat);
  whiteMarkMesh.receiveShadow = true;
  group.add(whiteMarkMesh);

  // Bike-lane separator dome bollards (matching ref_art_deco.jpg)
  const domePositions: { x: number; z: number }[] = [];
  for (let z = -202; z <= 202; z += 5.5) {
    if (isOnRampSpan(z)) continue;
    const e = getOceanDriveCenterX(z) + OCEAN_DRIVE_HALF_WIDTH;
    domePositions.push({ x: e + 0.18, z });
  }
  if (domePositions.length > 0) {
    const domeGeo = new THREE.SphereGeometry(0.14, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.5);
    domeGeo.scale(1.2, 0.65, 1.5);
    const domeMat = new THREE.MeshStandardMaterial({ color: 0x2a2e35, roughness: 0.55 });
    const domes = new THREE.InstancedMesh(domeGeo, domeMat, domePositions.length);
    domes.castShadow = true;
    const dDummy = new THREE.Object3D();
    domePositions.forEach((dp, i) => {
      dDummy.position.set(dp.x, CITY_ROAD_Y + 0.01, dp.z);
      dDummy.updateMatrix();
      domes.setMatrixAt(i, dDummy.matrix);
    });
    domes.instanceMatrix.needsUpdate = true;
    group.add(domes);
  }

  // 5. Coastal Grass Park & Roundabout Center Lawn
  const grassGeos: THREE.BufferGeometry[] = [];
  for (const [pz0, pz1] of promSegments) {
    grassGeos.push(
      buildRibbonGeometry(
        pz0,
        pz1,
        32,
        (z) => {
          const left = getOceanDriveCenterX(z) + OCEAN_DRIVE_HALF_WIDTH + BIKE_LANE_WIDTH + PROMENADE_WIDTH;
          return { left, right: SEAWALL_X - 0.3, y: PARK_Y };
        },
        0.1,
      ),
    );
  }
  const centerLawn = new THREE.CylinderGeometry(ROUNDABOUT_INNER_R - 1.2, ROUNDABOUT_INNER_R - 1.2, 0.06, 40);
  centerLawn.translate(0, ROUNDABOUT_ISLAND_Y + 0.01, 0);
  grassGeos.push(applyWorldPlanarUVs(centerLawn));

  const grassMesh = new THREE.Mesh(mergeGeometries(grassGeos), grassMat);
  grassMesh.receiveShadow = true;
  group.add(grassMesh);

  // 6. Seawall Retaining Wall, Parapet Walls & World Perimeter Walls
  const concreteGeos: THREE.BufferGeometry[] = [];
  const seawallColliders: SeawallSegment[] = [];

  // Seawall vertical face + low parapet along non-ramp segments
  const wallSegments: readonly [number, number][] = [
    [-220, -117],
    [-103, -7],
    [7, 103],
    [117, 220],
  ];
  for (const [wz0, wz1] of wallSegments) {
    // Retaining wall from sand level up to park level
    concreteGeos.push(makeTranslatedBox(SEAWALL_X - 0.4, SEAWALL_X + 0.3, -0.2, PARK_Y, wz0, wz1));
    // Walkable low seawall parapet (0.5m tall above park)
    concreteGeos.push(makeTranslatedBox(SEAWALL_X - 0.55, SEAWALL_X + 0.25, PARK_Y, PARK_Y + 0.55, wz0, wz1));
    seawallColliders.push({
      minX: SEAWALL_X - 0.65,
      maxX: SEAWALL_X + 0.35,
      minZ: wz0,
      maxZ: wz1,
    });
  }

  // Ramp side curbs
  for (const rz of RAMP_ZS) {
    for (const side of [-1, 1] as const) {
      const cz = rz + side * (RAMP_HALF_WIDTH + 0.35);
      concreteGeos.push(makeTranslatedBox(RAMP_TOP_X, SEAWALL_X, 0.0, PARK_Y + 0.35, cz - 0.35, cz + 0.35));
      seawallColliders.push({
        minX: RAMP_TOP_X,
        maxX: SEAWALL_X,
        minZ: cz - 0.4,
        maxZ: cz + 0.4,
      });
    }
  }

  // Outer perimeter low boundary walls (West, North, South)
  concreteGeos.push(makeTranslatedBox(PLAY_MIN_X - 1.5, PLAY_MIN_X, CITY_ROAD_Y, CITY_ROAD_Y + 1.4, -220, 220));
  concreteGeos.push(makeTranslatedBox(-220, SEAWALL_X, CITY_ROAD_Y, CITY_ROAD_Y + 1.4, PLAY_MIN_Z - 1.5, PLAY_MIN_Z));
  concreteGeos.push(makeTranslatedBox(-220, SEAWALL_X, CITY_ROAD_Y, CITY_ROAD_Y + 1.4, PLAY_MAX_Z, PLAY_MAX_Z + 1.5));

  const concreteMesh = new THREE.Mesh(mergeGeometries(concreteGeos), concreteMat);
  concreteMesh.castShadow = true;
  concreteMesh.receiveShadow = true;
  concreteMesh.name = 'SeawallsAndCurbs';
  group.add(concreteMesh);

  // 7. Open White Sand Beach (X = 72..176, Z = -245..245)
  const sandCols = 32;
  const sandRows = 56;
  const sandMinX = 72;
  const sandMaxX = 176;
  const sandMinZ = -245;
  const sandMaxZ = 245;
  const sandGeo = new THREE.PlaneGeometry(
    sandMaxX - sandMinX,
    sandMaxZ - sandMinZ,
    sandCols,
    sandRows,
  );
  sandGeo.rotateX(-Math.PI / 2);
  sandGeo.translate((sandMinX + sandMaxX) * 0.5, 0, 0);

  const sandPos = sandGeo.getAttribute('position');
  const sandUv = sandGeo.getAttribute('uv');
  for (let i = 0; i < sandPos.count; i++) {
    const sx = sandPos.getX(i);
    const sz = sandPos.getZ(i);
    let sy = getGroundHeight(Math.max(SEAWALL_X, sx), sz);
    if (sx < SEAWALL_X) {
      // Tuck safely under seawall base so it never pokes through ramps
      sy = -0.15;
    } else if (sx > 76 && sx < 138) {
      // Subtle organic beach dune ripple (keeps lifeguard slalom smooth)
      sy += Math.sin(sx * 0.14) * Math.cos(sz * 0.09) * 0.06;
    }
    sandPos.setY(i, sy);
    sandUv.setXY(i, sx / 10, sz / 10);
  }
  sandGeo.computeVertexNormals();

  const sandMesh = new THREE.Mesh(sandGeo, beachMat);
  sandMesh.receiveShadow = true;
  sandMesh.name = 'WhiteSandBeach';
  group.add(sandMesh);

  return { group, seawallColliders };
}
