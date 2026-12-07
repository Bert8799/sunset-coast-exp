import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { groundHeightAt, type ColliderWorld } from './collision.ts';
import { CAR_SPECS, type CarId, type CarSpec } from './constants.ts';
import { SkidMarks, SmokeTrail } from './effects.ts';
import { clamp, damp } from './math.ts';

export type DriverKind = 'player' | 'ai' | 'police' | 'none';

export interface VehicleInput {
  throttle: number;
  steer: number;
  handbrake: boolean;
}

export interface Wheels {
  front: THREE.Object3D[];
  rear: THREE.Object3D[];
}

const loader = new GLTFLoader();
const draco = new DRACOLoader();
draco.setDecoderPath('/draco/');
loader.setDRACOLoader(draco);

const modelCache = new Map<CarId, THREE.Object3D>();

/** Loads (and caches) the raw car scene for a spec. */
export async function loadCarModel(id: CarId): Promise<THREE.Object3D> {
  const cached = modelCache.get(id);
  if (cached) return cached;
  const gltf = await loader.loadAsync(CAR_SPECS[id].path);
  modelCache.set(id, gltf.scene);
  return gltf.scene;
}

export async function preloadCars(): Promise<void> {
  await Promise.all(
    (Object.keys(CAR_SPECS) as CarId[]).map(async (id) => {
      await loadCarModel(id);
    }),
  );
}

export class Vehicle {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  readonly spec: CarSpec;
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector2();
  /** Previous frame position, used for swept prop hits. */
  readonly prev = new THREE.Vector2();
  yaw = 0;
  steer = 0;
  health = 100;
  maxHealth = 100;
  dead = false;
  private damageSmoke = 0;
  wreckMesh: THREE.Mesh | null = null;
  driver: DriverKind = 'none';
  sirenOn = false;
  headlights = true;
  /** Last collision impulse, consumers read & clear it. */
  impact = 0;
  /** Set by the AI to remember the patrol route. */
  routeIndex = 0;
  reversed = false;
  /** Tuning multipliers bought at the garage. */
  power = 1;
  topSpeed = 1;

  private readonly wheels: Wheels = { front: [], rear: [] };
  private wheelSpin = 0;
  /** Visual steering angle; reduced for cars with very wide front tyres. */
  private steerVisual = 0.42;
  private suspension = 0;
  private lastImpact = 0;
  private sirenTimer = 0;
  private skidTimer = 0;
  private smokeTimer = 0;
  private readonly brakeMats: THREE.MeshStandardMaterial[] = [];
  private readonly sirenMats: THREE.MeshStandardMaterial[] = [];
  private readonly boundRadius: number;

  constructor(
    spec: CarSpec,
    private readonly skids: SkidMarks,
    private readonly smoke: SmokeTrail,
  ) {
    this.spec = spec;
    this.maxHealth = spec.id === 'police' ? 170 : 120;
    this.health = this.maxHealth;
    this.root.add(this.body);
    this.boundRadius = Math.max(spec.width, spec.length) * 0.5 * 0.92;
  }

  /** Clones the cached GLB into this vehicle and wires up wheels / lights. */
  attachModel(source: THREE.Object3D): void {
    const model = source.clone(true);
    model.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (m instanceof THREE.MeshStandardMaterial) {
            const name = (m.name ?? '').toLowerCase();
            if (name.includes('brake') || name.includes('tail') || name.includes('light')) {
              this.brakeMats.push(m);
            }
          }
        }
      }
    });
    this.body.add(model);

    // Wheels are reparented under pivots aligned with the chassis. Some GLBs
    // (the sport car) bake a rotation into the wheel node, which made the old
    // "rotate the node's local X" spin look wrong and the steering axis skew.
    const grab = (name: string): THREE.Object3D | null => {
      const node = model.getObjectByName(name) ?? null;
      if (!node) return null;
      const parent = node.parent;
      const pivot = new THREE.Group();
      pivot.rotation.order = 'YXZ';
      pivot.position.copy(node.position);
      if (parent) {
        parent.add(pivot);
        pivot.add(node);
      }
      node.position.set(0, 0, 0);
      return pivot;
    };
    for (const name of ['wheel_fl', 'wheel_fr']) {
      const n = grab(name);
      if (n) this.wheels.front.push(n);
    }
    for (const name of ['wheel_rl', 'wheel_rr']) {
      const n = grab(name);
      if (n) this.wheels.rear.push(n);
    }

    // The sport car ships 0.58m-wide front tyres (rear is 0.28m), which sweep
    // into the fender when steered. Narrow them to a sane width and soften the
    // visual steering angle.
    for (const pivot of this.wheels.front) {
      const node = pivot.children[0];
      if (!node) continue;
      const box = new THREE.Box3().setFromObject(node);
      const size = new THREE.Vector3();
      box.getSize(size);
      if (size.x > 0.45) {
        node.scale.x *= 0.55;
        this.steerVisual = 0.2;
      }
    }

    if (this.spec.id === 'police') this.addLightBar();
    this.addLampLenses();
  }

  /** Simple emissive head/tail lenses so lights read at a distance. */
  private addLampLenses(): void {
    const headMat = new THREE.MeshStandardMaterial({
      color: 0xfff6d8,
      emissive: 0xffe6a8,
      emissiveIntensity: 1.8,
      roughness: 0.25,
    });
    const tailMat = new THREE.MeshStandardMaterial({
      color: 0x7d1a20,
      emissive: 0xff2a2a,
      emissiveIntensity: 1.1,
      roughness: 0.3,
    });
    const halfW = this.spec.width * 0.33;
    const halfL = this.spec.length * 0.5;
    for (const side of [-1, 1]) {
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.13, 0.1), headMat);
      head.position.set(side * halfW, 0.58, halfL - 0.03);
      this.body.add(head);
      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.11, 0.09), tailMat);
      tail.position.set(side * halfW, 0.64, -halfL + 0.03);
      this.body.add(tail);
    }
    this.brakeMats.push(tailMat);
  }

  private addLightBar(): void {
    const bar = new THREE.Group();
    const red = new THREE.MeshStandardMaterial({
      color: 0xff2b3d,
      emissive: 0xff1a2c,
      emissiveIntensity: 2.4,
      roughness: 0.3,
    });
    const blue = new THREE.MeshStandardMaterial({
      color: 0x2b6bff,
      emissive: 0x2f6bff,
      emissiveIntensity: 2.4,
      roughness: 0.3,
    });
    for (const [mat, x] of [
      [red, -0.42],
      [blue, 0.42],
    ] as const) {
      const lens = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.16, 0.3), mat);
      lens.position.set(x, 1.62, -0.1);
      bar.add(lens);
      this.sirenMats.push(mat);
    }
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(1.24, 0.08, 0.38),
      new THREE.MeshStandardMaterial({ color: 0x1c1f26, roughness: 0.5 }),
    );
    base.position.set(0, 1.53, -0.1);
    bar.add(base);
    this.body.add(bar);
  }

  get forwardSpeed(): number {
    return this.vel.x * Math.sin(this.yaw) + this.vel.y * Math.cos(this.yaw);
  }

  get speed(): number {
    return this.vel.length();
  }

  /** Collision radius used for car-vs-car resolution. */
  get radius(): number {
    return this.boundRadius;
  }

  /** How much the car is sliding sideways (m/s). */
  get lateralSpeed(): number {
    return Math.abs(this.vel.x * Math.cos(this.yaw) - this.vel.y * Math.sin(this.yaw));
  }

  placeAt(x: number, z: number, yaw: number): void {
    this.pos.set(x, groundHeightAt(x, z), z);
    this.prev.set(x, z);
    this.yaw = yaw;
    this.vel.set(0, 0);
    this.steer = 0;
    this.syncTransform();
  }

  private syncTransform(): void {
    this.root.position.copy(this.pos);
    this.root.rotation.y = this.yaw;
  }

  update(dt: number, input: VehicleInput, colliders: ColliderWorld, playerDriving: boolean): void {
    const spec = this.spec;
    this.prev.set(this.pos.x, this.pos.z);
    if (this.dead) {
      this.syncTransform();
      return;
    }
    if (this.health < this.maxHealth * 0.5) {
      this.damageSmoke += dt;
      if (this.damageSmoke > 0.14) {
        this.damageSmoke = 0;
        const pct = 1 - this.health / this.maxHealth;
        this.smoke.emit(this.pos.x + (Math.random() - 0.5), 0.8, this.pos.z + (Math.random() - 0.5), 0.5 + pct);
      }
    }
    const cos = Math.cos(this.yaw);
    const sin = Math.sin(this.yaw);
    const fx = sin;
    const fz = cos;
    const rx = cos;
    const rz = -sin;

    let vf = this.vel.x * fx + this.vel.y * fz;
    let vr = this.vel.x * rx + this.vel.y * rz;

    // --- steering -------------------------------------------------------
    const steerTarget = clamp(input.steer, -1, 1);
    this.steer = damp(this.steer, steerTarget, 9, dt);

    // --- engine & brakes -----------------------------------------------
    const throttle = clamp(input.throttle, -1, 1);
    if (throttle > 0.01) {
      const headroom = 1 - clamp(vf / (spec.maxSpeed * this.topSpeed), 0, 1.05);
      vf += spec.accel * this.power * throttle * headroom * dt;
    } else if (throttle < -0.01) {
      if (vf > 0.4) {
        vf = Math.max(0, vf - spec.brake * -throttle * dt);
      } else {
        const headroom = 1 - clamp(-vf / spec.reverseSpeed, 0, 1.05);
        vf -= spec.accel * 0.55 * -throttle * headroom * dt;
      }
    }

    // Rolling + aero drag.
    const drag = input.handbrake ? 0.72 : 0.42;
    vf -= vf * drag * dt;
    if (Math.abs(vf) < 0.03 && Math.abs(throttle) < 0.01) vf = 0;

    // --- lateral grip --------------------------------------------------
    const grip = input.handbrake ? spec.driftGrip : spec.grip;
    vr *= Math.exp(-grip * dt);

    // --- yaw -----------------------------------------------------------
    const topSpeed = spec.maxSpeed * this.topSpeed;
    const speedFactor = clamp(Math.abs(vf) / 6.5, 0, 1) * (1 - clamp(Math.abs(vf) / topSpeed, 0, 1) * 0.42);
    const spinSign = vf >= 0 ? 1 : -1;
    let yawRate = this.steer * spec.steerRate * speedFactor * spinSign;
    if (input.handbrake && Math.abs(vf) > 3) {
      yawRate *= 1.35;
      yawRate += this.steer * 0.45 * clamp(Math.abs(vf) / 14, 0, 1);
    }

    // Write the velocity back in the *current* heading basis, then rotate the
    // chassis. The lag between heading and velocity is exactly what makes a
    // handbrake turn into a drift instead of a rail-like turn.
    this.vel.set(fx * vf + rx * vr, fz * vf + rz * vr);

    this.yaw += yawRate * dt;

    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.y * dt;

    // --- collision -----------------------------------------------------
    // Substep so a 30 m/s car cannot tunnel through a 0.3 m lamp post, and
    // resolve with three body circles so the nose/tail do not sink into walls.
    const travel = this.speed * dt;
    const substeps = Math.max(1, Math.min(4, Math.ceil(travel / 0.5)));
    if (substeps > 1) {
      const sdt = dt / substeps;
      this.pos.x -= this.vel.x * dt;
      this.pos.z -= this.vel.y * dt;
      for (let s = 0; s < substeps; s++) {
        this.pos.x += this.vel.x * sdt;
        this.pos.z += this.vel.y * sdt;
        this.resolveWorld(colliders);
      }
    } else {
      this.resolveWorld(colliders);
    }

    this.pos.y = groundHeightAt(this.pos.x, this.pos.z);

    // --- visuals -------------------------------------------------------
    this.wheelSpin += (vf / spec.wheelRadius) * dt;
    for (const w of this.wheels.rear) w.rotation.x = this.wheelSpin;
    for (const w of this.wheels.front) {
      w.rotation.x = this.wheelSpin;
      w.rotation.y = this.steer * this.steerVisual;
    }

    const latAccel = vr * grip;
    const targetPitch = clamp(-vf * 0.004 - (throttle > 0 ? 0.012 : 0), -0.05, 0.05);
    const targetRoll = clamp(latAccel * 0.008, -0.06, 0.06);
    this.body.rotation.x = damp(this.body.rotation.x, targetPitch, 7, dt);
    this.body.rotation.z = damp(this.body.rotation.z, targetRoll, 7, dt);
    this.suspension = damp(this.suspension, this.lastImpact * 0.02, 12, dt);
    this.body.position.y = Math.sin(performance.now() * 0.006) * clamp(this.speed * 0.0016, 0, 0.02) - this.suspension;
    this.lastImpact *= 1 - 8 * dt;

    this.syncTransform();
    this.updateLights(dt, throttle, playerDriving);
    this.emitEffects(dt, vf, vr, input.handbrake);
  }

  /** Three body circles along the chassis, in world space. */
  collisionCircles(): { x: number; z: number; r: number }[] {
    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    const half = this.spec.length * 0.34;
    const r = this.spec.width * 0.5;
    return [
      { x: this.pos.x + s * half, z: this.pos.z + c * half, r },
      { x: this.pos.x, z: this.pos.z, r },
      { x: this.pos.x - s * half, z: this.pos.z - c * half, r },
    ];
  }

  /** Push the chassis out of static geometry using its three body circles. */
  private resolveWorld(colliders: ColliderWorld): void {
    const s = Math.sin(this.yaw);
    const c = Math.cos(this.yaw);
    const half = this.spec.length * 0.34;
    const r = this.spec.width * 0.5 * 0.98;
    let pushX = 0;
    let pushZ = 0;
    let count = 0;
    let torque = 0;

    for (const off of [half, 0, -half]) {
      const px = this.pos.x + s * off;
      const pz = this.pos.z + c * off;
      const hit = colliders.resolveCircle(px, pz, r, { skipKinds: ['prop'] });
      if (!hit.hit) continue;
      const dx = hit.x - px;
      const dz = hit.z - pz;
      pushX += dx;
      pushZ += dz;
      count++;
      // Lateral component of the push, weighted by how far along the car it is.
      torque += (off / half) * (dx * c - dz * s);
    }
    if (count === 0) return;

    const ax = pushX / count;
    const az = pushZ / count;
    this.pos.x += ax;
    this.pos.z += az;

    const len = Math.hypot(ax, az) || 1;
    const nx = ax / len;
    const nz = az / len;
    const vn = this.vel.x * nx + this.vel.y * nz;
    if (vn < 0) {
      this.vel.x -= nx * vn * 1.2;
      this.vel.y -= nz * vn * 1.2;
      this.impact = Math.max(this.impact, Math.abs(vn));
      this.lastImpact = Math.abs(vn);
      this.vel.multiplyScalar(0.88);
    }
    this.yaw -= clamp(torque * 0.02, -0.045, 0.045);
  }

  private updateLights(dt: number, throttle: number, playerDriving: boolean): void {
    const braking = playerDriving && throttle < -0.1;
    for (const mat of this.brakeMats) {
      mat.emissiveIntensity = damp(mat.emissiveIntensity ?? 0, braking ? 3.4 : 1.2, 12, dt);
    }
    if (this.sirenOn) {
      this.sirenTimer += dt;
      const phase = Math.floor(this.sirenTimer * 6) % 2;
      for (let i = 0; i < this.sirenMats.length; i++) {
        const mat = this.sirenMats[i];
        if (!mat) continue;
        const on = phase === i;
        mat.emissiveIntensity = on ? 4.2 : 0.35;
      }
    } else {
      for (const mat of this.sirenMats) mat.emissiveIntensity = 0.4;
    }
  }

  private emitEffects(dt: number, vf: number, vr: number, handbrake: boolean): void {
    const drifting = (handbrake && Math.abs(vf) > 4) || Math.abs(vr) > 4.5;
    if (!drifting) {
      this.skidTimer = 0;
      return;
    }
    this.skidTimer += dt;
    this.smokeTimer += dt;
    if (this.skidTimer > 0.02) {
      this.skidTimer = 0;
      const ncos = Math.cos(this.yaw);
      const nsin = Math.sin(this.yaw);
      const width = this.spec.width * 0.5;
      for (const side of [-1, 1]) {
        const ox = -nsin * width * 0.62 * side;
        const oz = -ncos * width * 0.62 * side;
        this.skids.add(this.pos.x + ox + nsin * -1.2, this.pos.z + oz + ncos * -1.2, this.yaw, 1);
      }
    }
    if (this.smokeTimer > 0.05) {
      this.smokeTimer = 0;
      const ncos = Math.cos(this.yaw);
      const nsin = Math.sin(this.yaw);
      for (const side of [-1, 1]) {
        const ox = -nsin * this.spec.width * 0.4 * side - nsin * 1.2;
        const oz = -ncos * this.spec.width * 0.4 * side - ncos * 1.2;
        this.smoke.emit(this.pos.x + ox, 0.28, this.pos.z + oz, clamp(Math.abs(vr) / 8, 0.3, 1));
      }
    }
  }

  /** Apply damage; returns true when this hit destroys the vehicle. */
  damage(amount: number): boolean {
    if (this.dead) return false;
    this.health = Math.max(0, this.health - amount);
    this.lastImpact = Math.max(this.lastImpact, 2);
    return this.health <= 0;
  }

  /** Turn the car into a burnt-out wreck (visual only, physics frozen). */
  markExploded(): boolean {
    if (this.dead) return false;
    this.dead = true;
    this.vel.set(0, 0);
    this.sirenOn = false;
    this.driver = 'none';
    this.body.visible = false;
    const wreck = new THREE.Mesh(
      new THREE.BoxGeometry(this.spec.width * 0.92, 0.75, this.spec.length * 0.92),
      new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 1 }),
    );
    wreck.position.y = 0.45;
    wreck.castShadow = true;
    wreck.receiveShadow = true;
    this.root.add(wreck);
    this.wreckMesh = wreck;
    return true;
  }

  dispose(): void {
    this.root.removeFromParent();
  }
}

export function makeVehicle(
  id: CarId,
  scene: THREE.Scene,
  skids: SkidMarks,
  smoke: SmokeTrail,
  model: THREE.Object3D,
): Vehicle {
  const v = new Vehicle(CAR_SPECS[id], skids, smoke);
  v.attachModel(model);
  scene.add(v.root);
  return v;
}
