import * as THREE from 'three';

export type PropState = 'intact' | 'broken' | 'removed';

export interface PropBounds {
  width: number;
  height: number;
  length: number;
  minY: number;
}

interface DebrisPiece {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  spin: THREE.Vector3;
  grounded: boolean;
  halfY: number;
}

const DEBRIS_PER_PROP = 7;

export class PropEntity {
  readonly id: string;
  readonly bounds: PropBounds;
  readonly x: number;
  readonly z: number;
  readonly rotation: number;
  readonly object: THREE.Object3D;
  state: PropState = 'intact';
  collisionDisabled = false;

  private readonly debris: DebrisPiece[] = [];
  private frame = 0;

  constructor(
    scene: THREE.Scene,
    object: THREE.Object3D,
    id: string,
    bounds: PropBounds,
    x: number,
    z: number,
    rotation: number,
  ) {
    this.id = id;
    this.bounds = bounds;
    this.x = x;
    this.z = z;
    this.rotation = rotation;
    this.object = object;
    this.buildDebris(scene);
  }

  private buildDebris(scene: THREE.Scene): void {
    const isCrate = this.id === 'prop_crate';
    const color = isCrate ? 0x9a6238 : 0x9c2f2f;
    for (let i = 0; i < DEBRIS_PER_PROP; i += 1) {
      const size = 0.11 + ((i * 7) % 5) * 0.035;
      const geometry = isCrate
        ? new THREE.BoxGeometry(size * 1.7, size * 1.1, size * 1.3)
        : new THREE.CylinderGeometry(size * 0.45, size * 0.55, size * 1.6, 6);
      const material = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.88,
        metalness: isCrate ? 0.02 : 0.25,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.visible = false;
      scene.add(mesh);
      this.debris.push({
        mesh,
        velocity: new THREE.Vector3(),
        spin: new THREE.Vector3(),
        grounded: false,
        halfY: size * (isCrate ? 0.55 : 0.8),
      });
    }
  }

  break(): void {
    if (this.state !== 'intact') return;
    this.state = 'broken';
    this.collisionDisabled = true;
    this.object.scale.y = 0.16;
    this.object.rotation.z += 0.1;
    this.object.visible = true;
    this.frame = 0;
    for (let i = 0; i < this.debris.length; i += 1) {
      const piece = this.debris[i];
      if (!piece) continue;
      const angle = (i / this.debris.length) * Math.PI * 2 + 0.37;
      const speed = 1.4 + (i % 4) * 0.65;
      piece.mesh.position.set(
        this.x + Math.cos(angle) * 0.22,
        this.bounds.height * 0.45 + (i % 3) * 0.08,
        this.z + Math.sin(angle) * 0.22,
      );
      piece.mesh.rotation.set(angle * 0.4, angle, angle * 0.2);
      piece.mesh.visible = true;
      piece.velocity.set(Math.cos(angle) * speed, 2.2 + (i % 3) * 0.55, Math.sin(angle) * speed);
      piece.spin.set(2.0 + i * 0.3, 1.4, 1.8 - i * 0.12);
      piece.grounded = false;
    }
  }

  update(dt: number): void {
    this.frame += 1;
    for (const piece of this.debris) {
      if (!piece.mesh.visible || piece.grounded) continue;
      piece.velocity.y -= 9.8 * dt;
      piece.mesh.position.addScaledVector(piece.velocity, dt);
      piece.mesh.rotation.x += piece.spin.x * dt;
      piece.mesh.rotation.y += piece.spin.y * dt;
      piece.mesh.rotation.z += piece.spin.z * dt;
      if (piece.mesh.position.y <= piece.halfY) {
        piece.mesh.position.y = piece.halfY;
        piece.velocity.multiplyScalar(0.32);
        piece.velocity.y = 0;
        if (Math.hypot(piece.velocity.x, piece.velocity.z) < 0.18) {
          piece.grounded = true;
          piece.mesh.rotation.x = Math.round(piece.mesh.rotation.x / (Math.PI / 2)) * (Math.PI / 2);
          piece.mesh.rotation.z = Math.round(piece.mesh.rotation.z / (Math.PI / 2)) * (Math.PI / 2);
        }
      }
    }
  }

  get debrisCount(): number {
    let count = 0;
    for (const piece of this.debris) if (piece.mesh.visible) count += 1;
    return count;
  }
}
