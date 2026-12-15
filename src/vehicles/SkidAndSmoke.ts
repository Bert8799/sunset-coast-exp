import * as THREE from 'three';
import { SHORE_X, getGroundHeight } from '../world/WorldLayout';
import { type SurfaceType, type VehiclePhysics } from './VehiclePhysics';

interface TrackPoint {
  tracking: boolean;
  x: number;
  y: number;
  z: number;
}

interface SmokeParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  lifetime: number;
  startScale: number;
  endScale: number;
  roll: number;
  color: THREE.Color;
}

const SKID_POOL = 720;
const PARTICLE_POOL = 280;

function createSmokeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  if (context) {
    const gradient = context.createRadialGradient(64, 64, 5, 64, 64, 60);
    gradient.addColorStop(0, 'rgba(255, 255, 255, 0.86)');
    gradient.addColorStop(0.45, 'rgba(248, 244, 238, 0.42)');
    gradient.addColorStop(1, 'rgba(248, 244, 238, 0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class SkidAndSmoke {
  public readonly group = new THREE.Group();

  private readonly skidMesh: THREE.InstancedMesh;
  private skidCursor = 0;
  private readonly particleMesh: THREE.InstancedMesh;
  private readonly particles: SmokeParticle[] = [];
  private particleCursor = 0;
  private readonly history = new Map<
    VehiclePhysics,
    { rl: TrackPoint; rr: TrackPoint }
  >();
  private emitTimer = 0;

  private readonly dummy = new THREE.Object3D();
  private readonly wheelPosition = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();
  private readonly color = new THREE.Color();
  private readonly direction = new THREE.Vector3();
  private readonly quaternion = new THREE.Quaternion();

  constructor() {
    this.group.name = 'VehicleSkidsAndSmoke';

    const skidGeometry = new THREE.PlaneGeometry(0.28, 1);
    skidGeometry.rotateX(-Math.PI / 2);
    const skidMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    this.skidMesh = new THREE.InstancedMesh(skidGeometry, skidMaterial, SKID_POOL);
    this.skidMesh.frustumCulled = false;
    this.skidMesh.renderOrder = 2;
    const hidden = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < SKID_POOL; i++) {
      this.skidMesh.setMatrixAt(i, hidden);
      this.skidMesh.setColorAt(i, new THREE.Color(0x151820));
    }
    this.skidMesh.instanceMatrix.needsUpdate = true;
    if (this.skidMesh.instanceColor) this.skidMesh.instanceColor.needsUpdate = true;
    this.group.add(this.skidMesh);

    const puffGeometry = new THREE.PlaneGeometry(1, 1);
    const puffMaterial = new THREE.MeshBasicMaterial({
      map: createSmokeTexture(),
      color: 0xffffff,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    this.particleMesh = new THREE.InstancedMesh(puffGeometry, puffMaterial, PARTICLE_POOL);
    this.particleMesh.frustumCulled = false;
    this.particleMesh.renderOrder = 4;
    for (let i = 0; i < PARTICLE_POOL; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        lifetime: 1,
        startScale: 0.4,
        endScale: 1.6,
        roll: 0,
        color: new THREE.Color(0xffffff),
      });
      this.particleMesh.setMatrixAt(i, hidden);
      this.particleMesh.setColorAt(i, new THREE.Color(0xffffff));
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
    this.group.add(this.particleMesh);
  }

  public recordVehicle(vehicle: VehiclePhysics, dt: number): void {
    let track = this.history.get(vehicle);
    if (!track) {
      track = {
        rl: { tracking: false, x: 0, y: 0, z: 0 },
        rr: { tracking: false, x: 0, y: 0, z: 0 },
      };
      this.history.set(vehicle, track);
    }

    const onSand = vehicle.surface === 'sand';
    const inSurf = onSand && vehicle.position.x >= SHORE_X - 1.5;
    const marking =
      vehicle.grounded &&
      vehicle.totalSpeed > 1.8 &&
      (vehicle.isDrifting || (onSand && !inSurf && vehicle.totalSpeed > 3.2));

    for (const key of ['rl', 'rr'] as const) {
      const point = track[key];
      if (!marking) {
        point.tracking = false;
        continue;
      }
      vehicle.getWheelWorldPosition(key, this.wheelPosition);
      const x = this.wheelPosition.x;
      const y = this.wheelPosition.y + 0.028;
      const z = this.wheelPosition.z;
      if (!point.tracking) {
        point.tracking = true;
        point.x = x;
        point.y = y;
        point.z = z;
        continue;
      }
      const length = Math.hypot(x - point.x, z - point.z);
      if (length >= 0.42) {
        this.pushSkid(point.x, point.y, point.z, x, y, z, vehicle.surface, onSand ? 1.2 : 0.9 + vehicle.driftIntensity * 0.45);
        point.x = x;
        point.y = y;
        point.z = z;
      }
    }

    if (!vehicle.grounded) return;
    const smoke = vehicle.isDrifting && !onSand;
    const sand = onSand && vehicle.totalSpeed > 3;
    const grass = vehicle.surface === 'grass' && vehicle.totalSpeed > 3 && vehicle.isDrifting;
    if (!smoke && !sand && !grass) return;

    this.emitTimer += dt;
    const interval = sand ? 0.028 : 0.032;
    if (this.emitTimer < interval) return;
    this.emitTimer = 0;
    vehicle.getForward(this.forward);
    const speedFactor = Math.min(1, vehicle.totalSpeed / 18);

    for (const key of ['rl', 'rr'] as const) {
      vehicle.getWheelWorldPosition(key, this.wheelPosition);
      const x = this.wheelPosition.x + (Math.random() - 0.5) * 0.28;
      const y = this.wheelPosition.y + 0.14;
      const z = this.wheelPosition.z + (Math.random() - 0.5) * 0.28;
      if (sand) {
        this.spawn({
          x,
          y,
          z,
          vx: -this.forward.x * (1.5 + speedFactor * 2.5) + (Math.random() - 0.5) * 1.4,
          vy: 1.1 + speedFactor * 1.8 + Math.random() * 0.9,
          vz: -this.forward.z * (1.5 + speedFactor * 2.5) + (Math.random() - 0.5) * 1.4,
          lifetime: 0.48 + Math.random() * 0.24,
          startScale: 0.45,
          endScale: 1.55 + speedFactor * 0.6,
          color: inSurf ? 0xe4f7ff : 0xedd7b4,
        });
      } else if (smoke) {
        this.spawn({
          x,
          y: y + 0.02,
          z,
          vx: (Math.random() - 0.5) * 1.1 - vehicle.velX * 0.06,
          vy: 0.75 + Math.random() * 0.65,
          vz: (Math.random() - 0.5) * 1.1 - vehicle.velZ * 0.06,
          lifetime: 0.65 + vehicle.driftIntensity * 0.35,
          startScale: 0.42,
          endScale: 1.8 + vehicle.driftIntensity * 0.85,
          color: 0xe6e8ee,
        });
      } else if (grass) {
        this.spawn({
          x,
          y,
          z,
          vx: (Math.random() - 0.5) * 1.3,
          vy: 0.9 + Math.random() * 0.7,
          vz: (Math.random() - 0.5) * 1.3,
          lifetime: 0.45,
          startScale: 0.35,
          endScale: 1.25,
          color: 0x9aa878,
        });
      }
    }
  }

  public emitEngineSmoke(vehicle: VehiclePhysics) {
    const { position, yaw, definition } = vehicle;
    const { height, length } = definition.entry.bounds;
    this.spawn({
      x: position.x + Math.sin(yaw) * length * .32,
      y: position.y + height * .68,
      z: position.z + Math.cos(yaw) * length * .32,
      vx: -.45 + Math.random() * .35, vy: 1.9, vz: Math.random() * .45,
      lifetime: 1.65, startScale: .48, endScale: 1.9, color: 0x39373c,
    });
  }

  public explode(position: THREE.Vector3) {
    const { x, y, z } = position;
    this.spawn({ x, y: y + 1, z, vx: 0, vy: 1, vz: 0, lifetime: .32,
      startScale: 6, endScale: 3, color: 0xfff8b0 });
    for (let i = 0; i < 22; i++) {
      const angle = i * 2.4;
      const speed = 3 + Math.random() * 6;
      this.spawn({ x, y: y + .8, z, vx: Math.sin(angle) * speed, vy: 2 + Math.random() * 6,
        vz: Math.cos(angle) * speed, lifetime: .55 + Math.random() * .55,
        startScale: 1.7, endScale: .48, color: i % 3 ? 0xff641c : 0xffcb4b });
    }
  }

  public emitWaterBurst(x: number, y: number, z: number): void {
    for (let i = 0; i < 20; i++) {
      const angle = (i / 20) * Math.PI * 2 + Math.random() * 0.3;
      const spread = 0.8 + Math.random() * 2.2;
      this.spawn({
        x: x + (Math.random() - 0.5) * 0.2,
        y: y + 0.45,
        z: z + (Math.random() - 0.5) * 0.2,
        vx: Math.cos(angle) * spread,
        vy: 5.2 + Math.random() * 4.2,
        vz: Math.sin(angle) * spread,
        lifetime: 0.7 + Math.random() * 0.35,
        startScale: 0.32,
        endScale: 1.35,
        color: i % 2 === 0 ? 0xd9f6ff : 0xffffff,
      });
    }
  }

  public emitImpactDust(x: number, y: number, z: number, intensity = 1): void {
    const count = Math.min(10, Math.max(4, Math.round(intensity * 6)));
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 1 + Math.random() * 2.6;
      this.spawn({
        x,
        y: y + 0.3,
        z,
        vx: Math.cos(angle) * speed,
        vy: 1.2 + Math.random() * 1.6,
        vz: Math.sin(angle) * speed,
        lifetime: 0.45 + Math.random() * 0.25,
        startScale: 0.35,
        endScale: 1.25,
        color: 0xdfd3c2,
      });
    }
  }

  public update(dt: number, camera: THREE.Camera): void {
    let changed = false;
    for (let i = 0; i < PARTICLE_POOL; i++) {
      const particle = this.particles[i]!;
      if (!particle.active) continue;
      particle.age += dt;
      if (particle.age >= particle.lifetime) {
        particle.active = false;
        this.dummy.position.set(0, -100, 0);
        this.dummy.scale.set(0, 0, 0);
        this.dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, this.dummy.matrix);
        changed = true;
        continue;
      }
      changed = true;
      const t = particle.age / particle.lifetime;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.z += particle.vz * dt;
      particle.vx *= Math.exp(-2.4 * dt);
      particle.vz *= Math.exp(-2.4 * dt);
      particle.vy -= 0.7 * dt;
      const ground = getGroundHeight(particle.x, particle.z) + 0.08;
      if (particle.y < ground) {
        particle.y = ground;
        particle.vy = 0;
      }
      const envelope = t < 0.2 ? t / 0.2 : 1 - (t - 0.2) / 0.8;
      const scale =
        THREE.MathUtils.lerp(particle.startScale, particle.endScale, t) *
        Math.max(0.05, envelope);
      this.dummy.position.set(particle.x, particle.y, particle.z);
      this.dummy.quaternion.copy(camera.quaternion);
      this.dummy.rotateZ(particle.roll + t * 0.8);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, this.dummy.matrix);
    }
    if (changed) this.particleMesh.instanceMatrix.needsUpdate = true;
  }

  private pushSkid(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    surface: SurfaceType,
    width: number,
  ): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const length = Math.hypot(dx, dy, dz);
    if (length < 0.05 || length > 3.5) return;

    this.direction.set(dx / length, dy / length, dz / length);
    const rightX = this.direction.z;
    const rightZ = -this.direction.x;
    const rightLength = Math.hypot(rightX, rightZ);
    const basisX = new THREE.Vector3(
      rightLength > 1e-4 ? rightX / rightLength : 1,
      0,
      rightLength > 1e-4 ? rightZ / rightLength : 0,
    );
    const basisY = new THREE.Vector3().crossVectors(this.direction, basisX).normalize();
    if (basisY.y < 0) basisY.negate();
    const matrix = new THREE.Matrix4().makeBasis(basisX, basisY, this.direction);
    this.quaternion.setFromRotationMatrix(matrix);

    this.dummy.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
    this.dummy.quaternion.copy(this.quaternion);
    this.dummy.scale.set(width, 1, length * 1.06);
    this.dummy.updateMatrix();

    const index = this.skidCursor;
    this.skidCursor = (this.skidCursor + 1) % SKID_POOL;
    this.skidMesh.setMatrixAt(index, this.dummy.matrix);
    this.color.setHex(surface === 'sand' ? 0x8e7657 : surface === 'grass' ? 0x3a472b : 0x16181f);
    this.skidMesh.setColorAt(index, this.color);
    this.skidMesh.instanceMatrix.needsUpdate = true;
    if (this.skidMesh.instanceColor) this.skidMesh.instanceColor.needsUpdate = true;
  }

  private spawn(options: {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    lifetime: number;
    startScale: number;
    endScale: number;
    color: number;
  }): void {
    const index = this.particleCursor;
    this.particleCursor = (this.particleCursor + 1) % PARTICLE_POOL;
    const particle = this.particles[index]!;
    particle.active = true;
    particle.x = options.x;
    particle.y = options.y;
    particle.z = options.z;
    particle.vx = options.vx;
    particle.vy = options.vy;
    particle.vz = options.vz;
    particle.age = 0;
    particle.lifetime = options.lifetime;
    particle.startScale = options.startScale;
    particle.endScale = options.endScale;
    particle.roll = Math.random() * Math.PI * 2;
    particle.color.setHex(options.color);
    this.particleMesh.setColorAt(index, particle.color);
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
  }
}
