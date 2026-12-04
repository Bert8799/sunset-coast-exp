import * as THREE from 'three';
import { createRng } from '../world/math';

interface DebrisPiece {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  wx: number;
  wy: number;
  wz: number;
  life: number;
  maxLife: number;
  size: number;
  groundY: number;
}

const CAPACITY = 64;

/**
 * Pooled chunky debris for prop impacts. One instanced draw call, a fixed
 * lifetime and no allocation in the simulation loop.
 */
export class DebrisEntity {
  private readonly geometry = new THREE.BoxGeometry(1, 1, 1);
  private readonly material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.86,
    metalness: 0.02,
  });
  private readonly mesh: THREE.InstancedMesh;
  private readonly pieces: DebrisPiece[] = [];
  private readonly rng = createRng(7719);
  private readonly matrix = new THREE.Matrix4();
  private readonly quaternion = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  private readonly position = new THREE.Vector3();
  private readonly scale = new THREE.Vector3();
  private readonly color = new THREE.Color();
  private cursor = 0;
  private emitted = 0;

  constructor(scene: THREE.Scene) {
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, CAPACITY);
    this.mesh.name = 'prop-debris';
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    for (let index = 0; index < CAPACITY; index += 1) {
      this.matrix.makeScale(0, 0, 0);
      this.mesh.setMatrixAt(index, this.matrix);
      this.pieces.push({
        x: 0,
        y: -100,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        wx: 0,
        wy: 0,
        wz: 0,
        life: 0,
        maxLife: 1,
        size: 0.1,
        groundY: 0,
      });
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    scene.add(this.mesh);
  }

  get emittedCount(): number {
    return this.emitted;
  }

  burst(
    x: number,
    groundY: number,
    z: number,
    vx: number,
    vz: number,
    count: number,
    colors: readonly number[],
  ): void {
    for (let index = 0; index < count; index += 1) {
      const piece = this.pieces[this.cursor]!;
      const slot = this.cursor;
      this.cursor = (this.cursor + 1) % CAPACITY;
      const size = this.rng.range(0.09, 0.2);
      piece.x = x + this.rng.range(-0.28, 0.28);
      piece.y = groundY + this.rng.range(0.18, 0.65);
      piece.z = z + this.rng.range(-0.28, 0.28);
      piece.vx = vx * 0.42 + this.rng.range(-2.6, 2.6);
      piece.vy = this.rng.range(2.4, 5.8);
      piece.vz = vz * 0.42 + this.rng.range(-2.6, 2.6);
      piece.rx = this.rng.range(0, Math.PI * 2);
      piece.ry = this.rng.range(0, Math.PI * 2);
      piece.rz = this.rng.range(0, Math.PI * 2);
      piece.wx = this.rng.range(-9, 9);
      piece.wy = this.rng.range(-9, 9);
      piece.wz = this.rng.range(-9, 9);
      piece.life = this.rng.range(1.8, 3.1);
      piece.maxLife = piece.life;
      piece.size = size;
      piece.groundY = groundY;
      const color = colors[Math.floor(this.rng.next() * colors.length)] ?? 0xbfa77f;
      this.color.setHex(color);
      this.mesh.setColorAt(slot, this.color);
    }
    this.emitted += count;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  update(dt: number): void {
    for (let index = 0; index < CAPACITY; index += 1) {
      const piece = this.pieces[index]!;
      if (piece.life <= 0) {
        this.matrix.makeScale(0, 0, 0);
        this.mesh.setMatrixAt(index, this.matrix);
        continue;
      }
      piece.life = Math.max(0, piece.life - dt);
      const drag = Math.exp(-1.6 * dt);
      piece.vx *= drag;
      piece.vz *= drag;
      piece.vy -= 18 * dt;
      piece.x += piece.vx * dt;
      piece.y += piece.vy * dt;
      piece.z += piece.vz * dt;
      piece.rx += piece.wx * dt;
      piece.ry += piece.wy * dt;
      piece.rz += piece.wz * dt;
      const floor = piece.groundY + piece.size * 0.5;
      if (piece.y < floor) {
        piece.y = floor;
        piece.vy = Math.abs(piece.vy) * 0.26;
        piece.vx *= 0.62;
        piece.vz *= 0.62;
        piece.wx *= 0.55;
        piece.wy *= 0.62;
        piece.wz *= 0.55;
        if (Math.abs(piece.vy) < 0.45) piece.vy = 0;
      }
      const fade = Math.min(1, piece.life * 2.6);
      this.position.set(piece.x, piece.y, piece.z);
      this.euler.set(piece.rx, piece.ry, piece.rz, 'YXZ');
      this.quaternion.setFromEuler(this.euler);
      this.scale.setScalar(piece.size * fade);
      this.matrix.compose(this.position, this.quaternion, this.scale);
      this.mesh.setMatrixAt(index, this.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.geometry.dispose();
    this.material.dispose();
    this.pieces.length = 0;
  }
}
