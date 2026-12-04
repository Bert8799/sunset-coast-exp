import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Accumulates colored geometry and merges it into a single draw call. */
export class GeometryBatch {
  private readonly parts: THREE.BufferGeometry[] = [];

  get size(): number {
    return this.parts.length;
  }

  add(
    geometry: THREE.BufferGeometry,
    matrix: THREE.Matrix4,
    color: THREE.ColorRepresentation,
  ): void {
    const clone = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    clone.applyMatrix4(matrix);
    const position = clone.getAttribute('position');
    if (!position) return;
    const tint = new THREE.Color(color);
    const colors = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i += 1) {
      colors[i * 3] = tint.r;
      colors[i * 3 + 1] = tint.g;
      colors[i * 3 + 2] = tint.b;
    }
    clone.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    if (!clone.getAttribute('uv')) {
      clone.setAttribute(
        'uv',
        new THREE.BufferAttribute(new Float32Array(position.count * 2), 2),
      );
    }
    this.parts.push(clone);
  }

  addBox(
    width: number,
    height: number,
    depth: number,
    x: number,
    y: number,
    z: number,
    color: THREE.ColorRepresentation,
    rotationY = 0,
    rotationX = 0,
    rotationZ = 0,
  ): void {
    const geometry = new THREE.BoxGeometry(width, height, depth);
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(
        new THREE.Euler(rotationX, rotationY, rotationZ, 'YXZ'),
      ),
      new THREE.Vector3(1, 1, 1),
    );
    this.add(geometry, matrix, color);
    geometry.dispose();
  }

  addCylinder(
    radiusTop: number,
    radiusBottom: number,
    height: number,
    x: number,
    y: number,
    z: number,
    color: THREE.ColorRepresentation,
    rotationX = 0,
    rotationZ = 0,
    segments = 12,
  ): void {
    const geometry = new THREE.CylinderGeometry(
      radiusTop,
      radiusBottom,
      height,
      segments,
    );
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(
        new THREE.Euler(rotationX, 0, rotationZ, 'YXZ'),
      ),
      new THREE.Vector3(1, 1, 1),
    );
    this.add(geometry, matrix, color);
    geometry.dispose();
  }

  build(
    material: THREE.Material,
    name: string,
    castShadow = true,
    receiveShadow = true,
  ): THREE.Mesh | null {
    if (this.parts.length === 0) return null;
    const merged = mergeGeometries(this.parts, false);
    for (const part of this.parts) part.dispose();
    this.parts.length = 0;
    if (!merged) return null;
    merged.computeBoundingSphere();
    const mesh = new THREE.Mesh(merged, material);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    return mesh;
  }

  dispose(): void {
    for (const part of this.parts) part.dispose();
    this.parts.length = 0;
  }
}

/** Collects transforms for an InstancedMesh, with optional per-instance tint. */
export class InstanceBatch {
  private readonly matrices: THREE.Matrix4[] = [];
  private readonly colors: THREE.Color[] = [];

  get count(): number {
    return this.matrices.length;
  }

  add(
    position: THREE.Vector3,
    quaternion: THREE.Quaternion,
    scale: THREE.Vector3,
    color?: THREE.Color,
  ): void {
    const matrix = new THREE.Matrix4().compose(position, quaternion, scale);
    this.matrices.push(matrix);
    if (color) this.colors.push(color.clone());
  }

  build(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    name: string,
    castShadow = true,
    receiveShadow = true,
  ): THREE.InstancedMesh | null {
    if (this.matrices.length === 0) return null;
    const mesh = new THREE.InstancedMesh(geometry, material, this.matrices.length);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    for (let index = 0; index < this.matrices.length; index += 1) {
      mesh.setMatrixAt(index, this.matrices[index]!);
      const color = this.colors[index];
      if (color) mesh.setColorAt(index, color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    return mesh;
  }
}

export function createContactShadow(
  material: THREE.Material,
  x: number,
  z: number,
  groundY: number,
  width: number,
  depth: number,
  yaw = 0,
): THREE.Object3D {
  const group = new THREE.Group();
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  plane.rotation.x = -Math.PI / 2;
  plane.scale.set(width, depth, 1);
  plane.renderOrder = 2;
  group.add(plane);
  group.position.set(x, groundY + 0.022, z);
  group.rotation.y = yaw;
  return group;
}

export function shadowMaterial(texture: THREE.Texture, opacity: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    opacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
}
