import * as THREE from 'three';
import { getGroundHeight } from '../world/WorldLayout';
import { type SurfaceType, type VehiclePhysics } from './VehiclePhysics';

interface SkidTrackSample {
  hasPrev: boolean;
  prevX: number;
  prevY: number;
  prevZ: number;
}

interface ParticleState {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxLife: number;
  startScale: number;
  endScale: number;
  roll: number;
  color: THREE.Color;
}

const MAX_SKID_SEGMENTS = 960;
const MAX_PARTICLES = 360;

function createPuffTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 6, 64, 64, 60);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
    grad.addColorStop(0.45, 'rgba(248, 244, 238, 0.45)');
    grad.addColorStop(1, 'rgba(248, 244, 238, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class SkidAndSmoke {
  public readonly group = new THREE.Group();

  private readonly skidMesh: THREE.InstancedMesh;
  private skidCursor = 0;

  private readonly particleMesh: THREE.InstancedMesh;
  private readonly particles: ParticleState[] = [];
  private particleCursor = 0;

  private readonly wheelHistory = new Map<VehiclePhysics, Record<'rl' | 'rr' | 'fl' | 'fr', SkidTrackSample>>();
  private smokeAccum = 0;

  private readonly dummy = new THREE.Object3D();
  private readonly tmpWheelPos = new THREE.Vector3();
  private readonly tmpFwd = new THREE.Vector3();
  private readonly tmpColor = new THREE.Color();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpDir = new THREE.Vector3();

  constructor() {
    this.group.name = 'SkidAndSmoke';

    // 1. Pooled Skidmark / Sand-rut instanced quads
    const skidGeo = new THREE.PlaneGeometry(0.28, 1.0);
    skidGeo.rotateX(-Math.PI / 2);
    const skidMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    this.skidMesh = new THREE.InstancedMesh(skidGeo, skidMat, MAX_SKID_SEGMENTS);
    this.skidMesh.frustumCulled = false;
    this.skidMesh.renderOrder = 2;

    const zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < MAX_SKID_SEGMENTS; i++) {
      this.skidMesh.setMatrixAt(i, zeroMatrix);
      this.skidMesh.setColorAt(i, new THREE.Color(0x1b1d24));
    }
    this.skidMesh.instanceMatrix.needsUpdate = true;
    if (this.skidMesh.instanceColor) {
      this.skidMesh.instanceColor.needsUpdate = true;
    }
    this.group.add(this.skidMesh);

    // 2. Pooled Billboard Smoke / Sand-Spray / Water-Burst particles
    const puffGeo = new THREE.PlaneGeometry(1, 1);
    const puffMat = new THREE.MeshBasicMaterial({
      map: createPuffTexture(),
      color: 0xffffff,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    });
    this.particleMesh = new THREE.InstancedMesh(puffGeo, puffMat, MAX_PARTICLES);
    this.particleMesh.frustumCulled = false;
    this.particleMesh.renderOrder = 4;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        maxLife: 1,
        startScale: 0.4,
        endScale: 1.5,
        roll: 0,
        color: new THREE.Color(0xffffff),
      });
      this.particleMesh.setMatrixAt(i, zeroMatrix);
      this.particleMesh.setColorAt(i, new THREE.Color(0xffffff));
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.needsUpdate = true;
    }
    this.group.add(this.particleMesh);
  }

  public forgetVehicle(vehicle: VehiclePhysics): void {
    this.wheelHistory.delete(vehicle);
  }

  public recordVehicle(vehicle: VehiclePhysics, dt: number): void {
    let hist = this.wheelHistory.get(vehicle);
    if (!hist) {
      hist = {
        rl: { hasPrev: false, prevX: 0, prevY: 0, prevZ: 0 },
        rr: { hasPrev: false, prevX: 0, prevY: 0, prevZ: 0 },
        fl: { hasPrev: false, prevX: 0, prevY: 0, prevZ: 0 },
        fr: { hasPrev: false, prevX: 0, prevY: 0, prevZ: 0 },
      };
      this.wheelHistory.set(vehicle, hist);
    }

    const onSand = vehicle.surface === 'sand';
    const leaveSkid =
      vehicle.grounded &&
      vehicle.totalSpeed > 1.8 &&
      (vehicle.isDrifting || (onSand && vehicle.totalSpeed > 3.2));

    const trackedWheels: readonly ('rl' | 'rr')[] = ['rl', 'rr'];
    for (const key of trackedWheels) {
      const sample = hist[key];
      if (!leaveSkid) {
        sample.hasPrev = false;
        continue;
      }

      vehicle.getWheelWorldPosition(key, this.tmpWheelPos);
      const wx = this.tmpWheelPos.x;
      const wy = this.tmpWheelPos.y + 0.028;
      const wz = this.tmpWheelPos.z;

      if (!sample.hasPrev) {
        sample.hasPrev = true;
        sample.prevX = wx;
        sample.prevY = wy;
        sample.prevZ = wz;
        continue;
      }

      const segLen = Math.hypot(wx - sample.prevX, wz - sample.prevZ);
      if (segLen >= 0.42) {
        this.pushSkidSegment(
          sample.prevX,
          sample.prevY,
          sample.prevZ,
          wx,
          wy,
          wz,
          vehicle.surface,
          onSand ? 1.25 : 0.9 + vehicle.driftIntensity * 0.45,
        );
        sample.prevX = wx;
        sample.prevY = wy;
        sample.prevZ = wz;
      }
    }

    // Smoke & Sand Spray particle emission
    if (!vehicle.grounded) return;
    const emitSmoke = vehicle.isDrifting && !onSand;
    const emitSand = onSand && vehicle.totalSpeed > 3.0;
    const emitGrass = vehicle.surface === 'grass' && vehicle.totalSpeed > 3.0 && vehicle.isDrifting;

    if (!emitSmoke && !emitSand && !emitGrass) return;

    this.smokeAccum += dt;
    const interval = emitSand ? 0.028 : 0.032;
    if (this.smokeAccum < interval) return;
    this.smokeAccum = 0;

    vehicle.getForwardVector(this.tmpFwd);
    const speedFactor = Math.min(1, vehicle.totalSpeed / 18);

    for (const key of ['rl', 'rr'] as const) {
      vehicle.getWheelWorldPosition(key, this.tmpWheelPos);
      const jitterX = (Math.random() - 0.5) * 0.28;
      const jitterZ = (Math.random() - 0.5) * 0.28;

      if (emitSand) {
        this.spawnParticle({
          x: this.tmpWheelPos.x + jitterX,
          y: this.tmpWheelPos.y + 0.14,
          z: this.tmpWheelPos.z + jitterZ,
          vx: -this.tmpFwd.x * (1.5 + speedFactor * 2.5) + (Math.random() - 0.5) * 1.4,
          vy: 1.1 + speedFactor * 1.8 + Math.random() * 0.9,
          vz: -this.tmpFwd.z * (1.5 + speedFactor * 2.5) + (Math.random() - 0.5) * 1.4,
          maxLife: 0.48 + Math.random() * 0.24,
          startScale: 0.45,
          endScale: 1.55 + speedFactor * 0.6,
          colorHex: 0xedd7b4,
        });
      } else if (emitSmoke) {
        this.spawnParticle({
          x: this.tmpWheelPos.x + jitterX,
          y: this.tmpWheelPos.y + 0.16,
          z: this.tmpWheelPos.z + jitterZ,
          vx: (Math.random() - 0.5) * 1.1 - vehicle.velX * 0.06,
          vy: 0.75 + Math.random() * 0.65,
          vz: (Math.random() - 0.5) * 1.1 - vehicle.velZ * 0.06,
          maxLife: 0.65 + vehicle.driftIntensity * 0.35,
          startScale: 0.42,
          endScale: 1.8 + vehicle.driftIntensity * 0.85,
          colorHex: 0xe6e8ee,
        });
      } else if (emitGrass) {
        this.spawnParticle({
          x: this.tmpWheelPos.x + jitterX,
          y: this.tmpWheelPos.y + 0.14,
          z: this.tmpWheelPos.z + jitterZ,
          vx: (Math.random() - 0.5) * 1.3,
          vy: 0.9 + Math.random() * 0.7,
          vz: (Math.random() - 0.5) * 1.3,
          maxLife: 0.45,
          startScale: 0.35,
          endScale: 1.25,
          colorHex: 0x9aa878,
        });
      }
    }
  }

  public emitWaterBurst(x: number, y: number, z: number): void {
    for (let i = 0; i < 22; i++) {
      const angle = (i / 22) * Math.PI * 2 + Math.random() * 0.3;
      const spread = 0.8 + Math.random() * 2.4;
      this.spawnParticle({
        x: x + (Math.random() - 0.5) * 0.2,
        y: y + 0.45,
        z: z + (Math.random() - 0.5) * 0.2,
        vx: Math.cos(angle) * spread,
        vy: 5.5 + Math.random() * 4.5,
        vz: Math.sin(angle) * spread,
        maxLife: 0.75 + Math.random() * 0.35,
        startScale: 0.35,
        endScale: 1.4,
        colorHex: i % 2 === 0 ? 0xd9f6ff : 0xffffff,
      });
    }
  }

  public emitImpactDust(x: number, y: number, z: number, intensity = 1): void {
    const count = Math.min(10, Math.max(4, Math.round(intensity * 6)));
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 1.0 + Math.random() * 2.6;
      this.spawnParticle({
        x,
        y: y + 0.3,
        z,
        vx: Math.cos(angle) * speed,
        vy: 1.2 + Math.random() * 1.6,
        vz: Math.sin(angle) * speed,
        maxLife: 0.45 + Math.random() * 0.25,
        startScale: 0.35,
        endScale: 1.25,
        colorHex: 0xdfd3c2,
      });
    }
  }

  public update(dt: number, camera: THREE.Camera): void {
    let anyActive = false;
    const camQuat = camera.quaternion;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i]!;
      if (!p.active) continue;

      p.age += dt;
      if (p.age >= p.maxLife) {
        p.active = false;
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, this.dummy.matrix);
        anyActive = true;
        continue;
      }

      anyActive = true;
      const t = p.age / p.maxLife;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.vx *= Math.exp(-2.4 * dt);
      p.vz *= Math.exp(-2.4 * dt);
      // Light gravity on water/sand, gentle rise on tire smoke
      p.vy -= (p.color.b > 0.9 && p.color.r < 0.9 ? 9.5 : 0.7) * dt;
      const ground = getGroundHeight(p.x, p.z) + 0.08;
      if (p.y < ground) {
        p.y = ground;
        p.vy = 0;
      }

      // Grow quickly then shrink out near end of life
      const lifeEnv = t < 0.2 ? t / 0.2 : 1 - (t - 0.2) / 0.8;
      const scale = THREE.MathUtils.lerp(p.startScale, p.endScale, t) * Math.max(0.05, lifeEnv);

      this.dummy.position.set(p.x, p.y, p.z);
      this.dummy.quaternion.copy(camQuat);
      this.dummy.rotateZ(p.roll + t * 0.8);
      this.dummy.scale.set(scale, scale, scale);
      this.dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, this.dummy.matrix);
    }

    if (anyActive) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private pushSkidSegment(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    surface: SurfaceType,
    widthScale: number,
  ): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.05 || len > 3.5) return;

    this.tmpDir.set(dx / len, dy / len, dz / len);
    const midX = (x0 + x1) * 0.5;
    const midY = (y0 + y1) * 0.5;
    const midZ = (z0 + z1) * 0.5;

    // Orient plane local +Z along segment direction while keeping up close to +Y
    const rightX = this.tmpDir.z;
    const rightZ = -this.tmpDir.x;
    const rightLen = Math.hypot(rightX, rightZ);
    const rx = rightLen > 1e-4 ? rightX / rightLen : 1;
    const rz = rightLen > 1e-4 ? rightZ / rightLen : 0;

    const basisX = new THREE.Vector3(rx, 0, rz);
    const basisZ = this.tmpDir;
    const basisY = new THREE.Vector3().crossVectors(basisZ, basisX).normalize();
    if (basisY.y < 0) basisY.negate();

    const mat4 = new THREE.Matrix4().makeBasis(basisX, basisY, basisZ);
    this.tmpQuat.setFromRotationMatrix(mat4);

    this.dummy.position.set(midX, midY, midZ);
    this.dummy.quaternion.copy(this.tmpQuat);
    this.dummy.scale.set(widthScale, 1, len * 1.06);
    this.dummy.updateMatrix();

    const idx = this.skidCursor;
    this.skidCursor = (this.skidCursor + 1) % MAX_SKID_SEGMENTS;

    this.skidMesh.setMatrixAt(idx, this.dummy.matrix);
    if (surface === 'sand') {
      this.tmpColor.setHex(0x8e7657);
    } else if (surface === 'grass') {
      this.tmpColor.setHex(0x3a472b);
    } else {
      this.tmpColor.setHex(0x16181f);
    }
    this.skidMesh.setColorAt(idx, this.tmpColor);

    this.skidMesh.instanceMatrix.needsUpdate = true;
    if (this.skidMesh.instanceColor) {
      this.skidMesh.instanceColor.needsUpdate = true;
    }
  }

  private spawnParticle(opts: {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    maxLife: number;
    startScale: number;
    endScale: number;
    colorHex: number;
  }): void {
    const idx = this.particleCursor;
    this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;

    const p = this.particles[idx]!;
    p.active = true;
    p.x = opts.x;
    p.y = opts.y;
    p.z = opts.z;
    p.vx = opts.vx;
    p.vy = opts.vy;
    p.vz = opts.vz;
    p.age = 0;
    p.maxLife = opts.maxLife;
    p.startScale = opts.startScale;
    p.endScale = opts.endScale;
    p.roll = Math.random() * Math.PI * 2;
    p.color.setHex(opts.colorHex);

    this.particleMesh.setColorAt(idx, p.color);
    if (this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.needsUpdate = true;
    }
  }
}
