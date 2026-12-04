import * as THREE from 'three';
import { glowTexture } from '../render/proceduralTextures';

interface ParticlePoolOptions {
  texture: THREE.Texture;
  blending: THREE.Blending;
  depthTest?: boolean;
}

interface EmitOptions {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  size: number;
  color: THREE.ColorRepresentation;
  alpha: number;
  gravity: number;
  drag?: number;
}

/**
 * Fixed-capacity point pool with per-particle size/alpha. Particles are
 * recycled oldest-first, so a long drift can never grow GPU memory.
 */
class ParticlePool {
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly sizes: Float32Array;
  private readonly alphas: Float32Array;
  private readonly velocities: Float32Array;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private readonly gravity: Float32Array;
  private readonly drag: Float32Array;
  private readonly baseSize: Float32Array;
  private readonly baseAlpha: Float32Array;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly material: THREE.ShaderMaterial;
  private readonly points: THREE.Points;
  private cursor = 0;
  private live = 0;
  private emitted = 0;
  private readonly scratch = new THREE.Color();

  constructor(
    scene: THREE.Scene,
    private readonly capacity: number,
    options: ParticlePoolOptions,
  ) {
    this.positions = new Float32Array(capacity * 3);
    this.colors = new Float32Array(capacity * 3);
    this.sizes = new Float32Array(capacity);
    this.alphas = new Float32Array(capacity);
    this.velocities = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.gravity = new Float32Array(capacity);
    this.drag = new Float32Array(capacity);
    this.baseSize = new Float32Array(capacity);
    this.baseAlpha = new Float32Array(capacity);
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('aColor', new THREE.BufferAttribute(this.colors, 3));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1));
    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: options.depthTest ?? true,
      blending: options.blending,
      uniforms: {
        uMap: { value: options.texture },
      },
      vertexShader: `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * (420.0 / max(1.0, -mv.z)), 1.0, 150.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: `
        uniform sampler2D uMap;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          float mask = texture2D(uMap, gl_PointCoord).a;
          gl_FragColor = vec4(vColor, vAlpha * mask);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
    scene.add(this.points);
  }

  get emittedCount(): number {
    return this.emitted;
  }

  get liveCount(): number {
    return this.live;
  }

  emit(options: EmitOptions): void {
    const index = this.cursor;
    this.cursor = (this.cursor + 1) % this.capacity;
    this.emitted += 1;
    if (this.life[index]! <= 0) this.live += 1;
    this.positions[index * 3] = options.x;
    this.positions[index * 3 + 1] = options.y;
    this.positions[index * 3 + 2] = options.z;
    this.velocities[index * 3] = options.vx;
    this.velocities[index * 3 + 1] = options.vy;
    this.velocities[index * 3 + 2] = options.vz;
    this.life[index] = options.life;
    this.maxLife[index] = options.life;
    this.gravity[index] = options.gravity;
    this.drag[index] = options.drag ?? 0.6;
    this.baseSize[index] = options.size;
    this.baseAlpha[index] = options.alpha;
    this.scratch.set(options.color);
    this.colors[index * 3] = this.scratch.r;
    this.colors[index * 3 + 1] = this.scratch.g;
    this.colors[index * 3 + 2] = this.scratch.b;
    this.sizes[index] = options.size;
    this.alphas[index] = options.alpha;
  }

  update(dt: number): void {
    let live = 0;
    for (let index = 0; index < this.capacity; index += 1) {
      let remaining = this.life[index]!;
      if (remaining <= 0) {
        this.alphas[index] = 0;
        continue;
      }
      remaining -= dt;
      this.life[index] = remaining;
      if (remaining <= 0) {
        this.alphas[index] = 0;
        continue;
      }
      live += 1;
      const drag = Math.exp(-this.drag[index]! * dt);
      this.velocities[index * 3] = this.velocities[index * 3]! * drag;
      this.velocities[index * 3 + 2] = this.velocities[index * 3 + 2]! * drag;
      this.velocities[index * 3 + 1] = this.velocities[index * 3 + 1]! + this.gravity[index]! * dt;
      this.positions[index * 3] = this.positions[index * 3]! + this.velocities[index * 3]! * dt;
      this.positions[index * 3 + 1] =
        this.positions[index * 3 + 1]! + this.velocities[index * 3 + 1]! * dt;
      this.positions[index * 3 + 2] =
        this.positions[index * 3 + 2]! + this.velocities[index * 3 + 2]! * dt;
      const ratio = remaining / this.maxLife[index]!;
      this.alphas[index] = this.baseAlpha[index]! * Math.min(1, ratio * 1.7);
      this.sizes[index] =
        this.baseSize[index]! * (1 + (1 - ratio) * (this.gravity[index]! < -4 ? 0.35 : 0.85));
    }
    this.live = live;
    this.geometry.attributes.position!.needsUpdate = true;
    this.geometry.attributes.aColor!.needsUpdate = true;
    this.geometry.attributes.aSize!.needsUpdate = true;
    this.geometry.attributes.aAlpha!.needsUpdate = true;
  }

  dispose(): void {
    this.points.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}

const SKID_CAPACITY = 900;

/** Owns every short-lived drift particle and skid decal in the scene. */
export class DriftFXEntity {
  private readonly smoke: ParticlePool;
  private readonly sand: ParticlePool;
  private readonly water: ParticlePool;
  private readonly skidGeometry: THREE.PlaneGeometry;
  private readonly skidMaterial: THREE.MeshBasicMaterial;
  private readonly skidMesh: THREE.InstancedMesh;
  private readonly skidMatrix = new THREE.Matrix4();
  private readonly skidQuaternion = new THREE.Quaternion();
  private readonly skidPosition = new THREE.Vector3();
  private readonly skidScale = new THREE.Vector3(0.55, 1, 1.35);
  private readonly euler = new THREE.Euler();
  private skidCursor = 0;
  private skidEmitted = 0;
  private geyserTimer = 0;
  private geyserX = 0;
  private geyserY = 0;
  private geyserZ = 0;
  private seed = 0x9e3779b9;

  constructor(scene: THREE.Scene) {
    this.smoke = new ParticlePool(scene, 180, {
      texture: glowTexture(),
      blending: THREE.NormalBlending,
    });
    this.sand = new ParticlePool(scene, 260, {
      texture: glowTexture(),
      blending: THREE.NormalBlending,
    });
    this.water = new ParticlePool(scene, 220, {
      texture: glowTexture(),
      blending: THREE.AdditiveBlending,
    });

    this.skidGeometry = new THREE.PlaneGeometry(0.27, 1.15);
    this.skidGeometry.rotateX(-Math.PI / 2);
    this.skidMaterial = new THREE.MeshBasicMaterial({
      color: 0x201812,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      toneMapped: false,
    });
    this.skidMesh = new THREE.InstancedMesh(this.skidGeometry, this.skidMaterial, SKID_CAPACITY);
    this.skidMesh.name = 'drift-skid-marks';
    this.skidMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.skidMesh.frustumCulled = false;
    this.skidMesh.renderOrder = 3;
    for (let index = 0; index < SKID_CAPACITY; index += 1) {
      this.skidMatrix.makeScale(0, 0, 0);
      this.skidMesh.setMatrixAt(index, this.skidMatrix);
    }
    this.skidMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.skidMesh);
  }

  get skidCount(): number {
    return this.skidEmitted;
  }

  get smokeCount(): number {
    return this.smoke.emittedCount;
  }

  get sandCount(): number {
    return this.sand.emittedCount;
  }

  get activeSmoke(): number {
    return this.smoke.liveCount;
  }

  addSkid(x: number, y: number, z: number, yaw: number): void {
    const index = this.skidCursor;
    this.skidCursor = (this.skidCursor + 1) % SKID_CAPACITY;
    this.skidPosition.set(x, y + 0.028, z);
    this.euler.set(0, yaw, 0, 'YXZ');
    this.skidQuaternion.setFromEuler(this.euler);
    this.skidMatrix.compose(this.skidPosition, this.skidQuaternion, this.skidScale);
    this.skidMesh.setMatrixAt(index, this.skidMatrix);
    this.skidMesh.instanceMatrix.needsUpdate = true;
    this.skidEmitted += 1;
  }

  puffSmoke(x: number, y: number, z: number, vx: number, vz: number): void {
    this.smoke.emit({
      x: x + this.range(-0.35, 0.35),
      y: y + this.range(0.08, 0.32),
      z: z + this.range(-0.35, 0.35),
      vx: vx * 0.2 + this.range(-0.55, 0.55),
      vy: this.range(0.55, 1.5),
      vz: vz * 0.2 + this.range(-0.55, 0.55),
      life: this.range(1.7, 2.8),
      size: this.range(0.9, 1.65),
      color: 0x8c8880,
      alpha: this.range(0.2, 0.34),
      gravity: 0.28,
      drag: 0.9,
    });
  }

  puffDust(x: number, y: number, z: number, vx: number, vz: number): void {
    this.smoke.emit({
      x: x + this.range(-0.5, 0.5),
      y: y + this.range(0.1, 0.5),
      z: z + this.range(-0.5, 0.5),
      vx: vx * 0.18 + this.range(-0.7, 0.7),
      vy: this.range(0.35, 1.0),
      vz: vz * 0.18 + this.range(-0.7, 0.7),
      life: this.range(1.5, 2.5),
      size: this.range(1.1, 2.0),
      color: 0xbfa77f,
      alpha: this.range(0.18, 0.32),
      gravity: 0.22,
      drag: 0.85,
    });
  }

  spraySand(x: number, y: number, z: number, vx: number, vz: number): void {
    this.sand.emit({
      x: x + this.range(-0.24, 0.24),
      y: y + this.range(0.02, 0.16),
      z: z + this.range(-0.24, 0.24),
      vx: vx * 0.28 + this.range(-1.7, 1.7),
      vy: this.range(0.9, 3.0),
      vz: vz * 0.28 + this.range(-1.7, 1.7),
      life: this.range(0.9, 1.7),
      size: this.range(0.48, 1.15),
      color: this.range(0, 1) > 0.5 ? 0xc9ab73 : 0xb18b57,
      alpha: this.range(0.6, 0.95),
      gravity: -9.2,
      drag: 0.15,
    });
  }

  spawnGeyser(x: number, y: number, z: number): void {
    this.geyserTimer = 1.5;
    this.geyserX = x;
    this.geyserY = y;
    this.geyserZ = z;
  }

  spawnSplash(x: number, y: number, z: number): void {
    for (let index = 0; index < 18; index += 1) {
      this.water.emit({
        x: x + this.range(-0.7, 0.7),
        y: y + this.range(0.05, 0.4),
        z: z + this.range(-0.7, 0.7),
        vx: this.range(-2.4, 2.4),
        vy: this.range(1.4, 3.4),
        vz: this.range(-2.4, 2.4),
        life: this.range(0.5, 0.95),
        size: this.range(0.3, 0.7),
        color: 0xdff8ff,
        alpha: this.range(0.45, 0.8),
        gravity: -7.5,
        drag: 0.5,
      });
    }
  }

  update(dt: number): void {
    if (this.geyserTimer > 0) {
      this.geyserTimer -= dt;
      for (let index = 0; index < 5; index += 1) {
        this.water.emit({
          x: this.geyserX + this.range(-0.18, 0.18),
          y: this.geyserY + this.range(0.2, 0.6),
          z: this.geyserZ + this.range(-0.18, 0.18),
          vx: this.range(-0.9, 0.9),
          vy: this.range(6.5, 11.5),
          vz: this.range(-0.9, 0.9),
          life: this.range(0.8, 1.5),
          size: this.range(0.35, 0.75),
          color: 0xe9fdff,
          alpha: this.range(0.5, 0.9),
          gravity: -9.5,
          drag: 0.35,
        });
      }
      if (this.geyserTimer <= 0) {
        for (let index = 0; index < 14; index += 1) {
          this.water.emit({
            x: this.geyserX + this.range(-0.4, 0.4),
            y: this.geyserY + 0.05,
            z: this.geyserZ + this.range(-0.4, 0.4),
            vx: this.range(-2.8, 2.8),
            vy: this.range(0.4, 1.3),
            vz: this.range(-2.8, 2.8),
            life: this.range(0.4, 0.8),
            size: this.range(0.25, 0.55),
            color: 0xdff8ff,
            alpha: 0.55,
            gravity: -8.5,
          });
        }
      }
    }
    this.smoke.update(dt);
    this.sand.update(dt);
    this.water.update(dt);
  }

  dispose(): void {
    this.smoke.dispose();
    this.sand.dispose();
    this.water.dispose();
    this.skidMesh.removeFromParent();
    this.skidGeometry.dispose();
    this.skidMaterial.dispose();
    this.skidMesh.dispose();
  }

  private range(min: number, max: number): number {
    this.seed = (this.seed + 0x6d2b79f5) >>> 0;
    let t = this.seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return min + (max - min) * value;
  }
}
