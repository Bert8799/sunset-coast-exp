import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export function nonIndexed(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  return geometry.index ? geometry.toNonIndexed() : geometry;
}

export function applyWorldPlanarUV(
  geometry: THREE.BufferGeometry,
  tileSize: number,
): THREE.BufferGeometry {
  const geometryOut = nonIndexed(geometry);
  const positions = geometryOut.getAttribute('position');
  const uvs = geometryOut.getAttribute('uv');
  if (positions && uvs) {
    for (let i = 0; i < positions.count; i++) {
      uvs.setXY(i, positions.getX(i) / tileSize, positions.getZ(i) / tileSize);
    }
    uvs.needsUpdate = true;
  }
  return geometryOut;
}

export function makeBox(
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number,
  tileSize = 4,
): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(maxX - minX, maxY - minY, maxZ - minZ);
  geometry.translate((minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5);
  return applyWorldPlanarUV(geometry, tileSize);
}

export function makeQuad(
  minX: number,
  maxX: number,
  y: number,
  minZ: number,
  maxZ: number,
  tileSize = 4,
): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(maxX - minX, maxZ - minZ);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate((minX + maxX) * 0.5, y, (minZ + maxZ) * 0.5);
  return applyWorldPlanarUV(geometry, tileSize);
}

export interface RibbonSpan {
  left: number;
  right: number;
  y: number;
}

export function makeRibbon(
  zMin: number,
  zMax: number,
  segments: number,
  getSpan: (z: number) => RibbonSpan,
  tileSize = 4,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const z = zMin + ((zMax - zMin) * i) / segments;
    const span = getSpan(z);
    positions.push(span.left, span.y, z, span.right, span.y, z);
    normals.push(0, 1, 0, 0, 1, 0);
    uvs.push(span.left / tileSize, z / tileSize, span.right / tileSize, z / tileSize);
  }

  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b, b, c, d);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry.toNonIndexed();
}

export function mergeAll(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(geometries, false);
  if (!merged) {
    throw new Error('Failed to merge world geometry');
  }
  return merged;
}

export function createRoundedFootprint(width: number, depth: number, radius: number): THREE.Shape {
  const halfW = width * 0.5;
  const halfD = depth * 0.5;
  const r = Math.min(radius, halfW * 0.45, halfD * 0.45);
  const shape = new THREE.Shape();
  shape.moveTo(-halfW + r, -halfD);
  shape.lineTo(halfW - r, -halfD);
  shape.quadraticCurveTo(halfW, -halfD, halfW, -halfD + r);
  shape.lineTo(halfW, halfD - r);
  shape.quadraticCurveTo(halfW, halfD, halfW - r, halfD);
  shape.lineTo(-halfW + r, halfD);
  shape.quadraticCurveTo(-halfW, halfD, -halfW, halfD - r);
  shape.lineTo(-halfW, -halfD + r);
  shape.quadraticCurveTo(-halfW, -halfD, -halfW + r, -halfD);
  return shape;
}

export function createRoundedMass(
  width: number,
  height: number,
  depth: number,
  radius: number,
  tileSize = 6,
): THREE.BufferGeometry {
  const shape = createRoundedFootprint(width, depth, radius);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: false,
    curveSegments: 8,
    steps: 1,
  });
  geometry.rotateX(-Math.PI / 2);
  const positions = geometry.getAttribute('position');
  const uvs = geometry.getAttribute('uv');
  if (positions && uvs) {
    for (let i = 0; i < positions.count; i++) {
      uvs.setXY(
        i,
        (positions.getX(i) + positions.getZ(i)) / tileSize,
        positions.getY(i) / tileSize,
      );
    }
    uvs.needsUpdate = true;
  }
  return nonIndexed(geometry);
}
