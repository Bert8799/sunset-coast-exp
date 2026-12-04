import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { InstanceBatch } from './batch';

export interface PalmPlacement {
  x: number;
  z: number;
  groundY: number;
  height: number;
  scale: number;
  yaw: number;
  tint: number;
}

interface PalmMeshes {
  trunk: THREE.InstancedMesh | null;
  fronds: THREE.InstancedMesh | null;
  materials: THREE.Material[];
  geometries: THREE.BufferGeometry[];
}

function colorize(geometry: THREE.BufferGeometry, bottom: THREE.Color, top: THREE.Color): THREE.BufferGeometry {
  const position = geometry.getAttribute('position');
  geometry.computeBoundingBox();
  const box = geometry.boundingBox;
  const min = box?.min.y ?? 0;
  const max = box?.max.y ?? 1;
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i += 1) {
    const t = THREE.MathUtils.clamp((position.getY(i) - min) / Math.max(0.001, max - min), 0, 1);
    const color = bottom.clone().lerp(top, t);
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function createTrunkGeometry(): THREE.BufferGeometry {
  const segments: THREE.BufferGeometry[] = [];
  const rings = [
    { y: 0.0, r: 0.22 },
    { y: 0.16, r: 0.2 },
    { y: 0.38, r: 0.18 },
    { y: 0.62, r: 0.16 },
    { y: 0.82, r: 0.14 },
    { y: 1.0, r: 0.12 },
  ];
  for (let i = 0; i < rings.length - 1; i += 1) {
    const lower = rings[i]!;
    const upper = rings[i + 1]!;
    const geometry = new THREE.CylinderGeometry(
      upper.r,
      lower.r,
      upper.y - lower.y,
      7,
      1,
      false,
    );
    geometry.translate(0, (upper.y + lower.y) / 2, 0);
    colorize(
      geometry,
      new THREE.Color(i % 2 === 0 ? 0x6e4b32 : 0x7b5739),
      new THREE.Color(0x9b7750),
    );
    segments.push(geometry);
  }
  const crown = new THREE.ConeGeometry(0.3, 0.46, 7);
  crown.translate(0, 1.04, 0);
  colorize(crown, new THREE.Color(0x795437), new THREE.Color(0x4f6b38));
  segments.push(crown);
  return mergeGeometries(segments, false) ?? mergeGeometries(segments, true)!;
}

function createFrondGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const leafCount = 11;
  for (let leaf = 0; leaf < leafCount; leaf += 1) {
    const angle = (leaf / leafCount) * Math.PI * 2 + (leaf % 2) * 0.18;
    const droop = 0.46 + (leaf % 3) * 0.18;
    const length = 2.75 + (leaf % 4) * 0.24;
    const width = 0.42;
    const positions: number[] = [];
    const colors: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const base = new THREE.Color(0x2e5b32);
    const tip = new THREE.Color(0x7fae57);
    const segments = 6;
    for (let i = 0; i <= segments; i += 1) {
      const t = i / segments;
      const radial = 0.18 + t * length;
      const y = Math.sin(t * Math.PI * 0.48) * 0.78 - droop * t * t * 1.55 + 0.2;
      const halfWidth = Math.sin(Math.min(1, t * 1.35) * Math.PI) * width * (1 - t * 0.2);
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      positions.push(cos * radial - sin * halfWidth, y, sin * radial + cos * halfWidth);
      positions.push(cos * radial + sin * halfWidth, y, sin * radial - cos * halfWidth);
      uvs.push(0, t, 1, t);
      const color = base.clone().lerp(tip, Math.pow(t, 0.7));
      colors.push(color.r, color.g, color.b, color.r, color.g, color.b);
      if (i < segments) {
        const a = i * 2;
        indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    parts.push(geometry);
  }
  const crown = new THREE.SphereGeometry(0.25, 8, 6);
  crown.translate(0, 0.35, 0);
  colorize(crown, new THREE.Color(0x4d6f33), new THREE.Color(0x6c8e3f));
  parts.push(crown);
  return mergeGeometries(parts, false)!;
}

/** Builds all palms in two instanced draw calls with shared geometry/materials. */
export function buildPalmForest(
  scene: THREE.Scene,
  placements: readonly PalmPlacement[],
): PalmMeshes {
  const trunkGeometry = createTrunkGeometry();
  const frondGeometry = createFrondGeometry();
  const trunkMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.01,
  });
  const frondMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.01,
    side: THREE.DoubleSide,
  });
  const trunks = new InstanceBatch();
  const fronds = new InstanceBatch();
  const yAxis = new THREE.Vector3(0, 1, 0);
  for (const palm of placements) {
    const trunkPosition = new THREE.Vector3(palm.x, palm.groundY, palm.z);
    const frondPosition = new THREE.Vector3(palm.x, palm.groundY + palm.height * 0.985, palm.z);
    const quaternion = new THREE.Quaternion().setFromAxisAngle(yAxis, palm.yaw);
    const tint = new THREE.Color(palm.tint);
    trunks.add(
      trunkPosition,
      quaternion,
      new THREE.Vector3(palm.scale, palm.height, palm.scale),
      tint,
    );
    fronds.add(
      frondPosition,
      quaternion,
      new THREE.Vector3(palm.scale, palm.scale, palm.scale),
      tint,
    );
  }
  const trunk = trunks.build(
    trunkGeometry,
    trunkMaterial,
    'palm-trunks',
    true,
    true,
  );
  const frond = fronds.build(
    frondGeometry,
    frondMaterial,
    'palm-fronds',
    true,
    true,
  );
  if (trunk) scene.add(trunk);
  if (frond) scene.add(frond);
  return {
    trunk,
    fronds: frond,
    materials: [trunkMaterial, frondMaterial],
    geometries: [trunkGeometry, frondGeometry],
  };
}

/** Small utility for building a palm line without repeating RNG calls. */
export function palmLine(
  placements: PalmPlacement[],
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  count: number,
  groundY: number,
  heightRange: [number, number],
  tint: number,
  rng: { next(): number },
): void {
  for (let i = 0; i < count; i += 1) {
    const t = count === 1 ? 0.5 : i / (count - 1);
    placements.push({
      x: THREE.MathUtils.lerp(fromX, toX, t) + (rng.next() - 0.5) * 0.9,
      z: THREE.MathUtils.lerp(fromZ, toZ, t) + (rng.next() - 0.5) * 0.9,
      groundY,
      height: THREE.MathUtils.lerp(heightRange[0], heightRange[1], rng.next()),
      scale: 0.85 + rng.next() * 0.28,
      yaw: rng.next() * Math.PI * 2,
      tint,
    });
  }
}

export type { PalmMeshes };
