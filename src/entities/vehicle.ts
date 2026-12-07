import * as THREE from 'three';
import type { Occupant, VehicleSnapshot } from '../types/game';

export interface VehicleBounds {
  width: number;
  height: number;
  length: number;
  minY: number;
}

export interface VehicleProfile {
  id: string;
  accel: number;
  grip: number;
  yawGain: number;
  maxSpeed: number;
}

export const VEHICLE_PROFILES: Record<string, VehicleProfile> = {
  car_sport: { id: 'car_sport', accel: 15.0, grip: 2.2, yawGain: 1.30, maxSpeed: 42 },
  car_sedan: { id: 'car_sedan', accel: 9.0, grip: 6.0, yawGain: 0.85, maxSpeed: 34 },
  car_suv: { id: 'car_suv', accel: 6.4, grip: 4.2, yawGain: 0.64, maxSpeed: 30 },
  car_police: { id: 'car_police', accel: 10.2, grip: 5.4, yawGain: 1.05, maxSpeed: 38 },
};

const SMOKE_POOL = 56;
const SKID_POOL = 96;

interface SmokeParticle {
  sprite: THREE.Sprite;
  velocity: THREE.Vector3;
  age: number;
  life: number;
}

function makeSmokeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const gradient = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    gradient.addColorStop(0, 'rgba(255,245,232,0.82)');
    gradient.addColorStop(0.35, 'rgba(226,218,210,0.52)');
    gradient.addColorStop(0.72, 'rgba(196,190,188,0.22)');
    gradient.addColorStop(1, 'rgba(180,176,176,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class VehicleEntity {
  readonly root = new THREE.Group();
  readonly body = new THREE.Group();
  readonly id: string;
  readonly bounds: VehicleBounds;
  readonly profile: VehicleProfile;
  occupiedBy: Occupant = 'none';
  npcDriven = false;
  npcCruiseSpeed = 0;

  vx = 0;
  vz = 0;
  speed = 0;
  lateralSpeed = 0;
  heading: number;
  readonly initialHeading: number;
  headingDelta = 0;
  headingReference: number;
  lastSteerInput = 0;
  signedForwardDistance = 0;
  reverseDistance = 0;
  bodyPitch = 0;
  bodyRoll = 0;
  wheelContactError = 0.012;
  headlightsOn = false;
  collisionResponse = false;
  skidTemp = 0;
  smokeParticles = 0;

  private readonly headlightMaterial = new THREE.MeshStandardMaterial({
    color: 0xfff3d2,
    emissive: 0xffe0a0,
    emissiveIntensity: 0,
    roughness: 0.3,
  });
  private readonly headlights: THREE.Object3D[] = [];
  private readonly spotLights: THREE.SpotLight[] = [];
  private readonly smokeTexture = makeSmokeTexture();
  private readonly smoke: SmokeParticle[] = [];
  private smokeCursor = 0;
  private readonly skids: THREE.Mesh[] = [];
  private skidCursor = 0;
  private frame = 0;

  constructor(
    scene: THREE.Scene,
    object: THREE.Object3D,
    id: string,
    bounds: VehicleBounds,
    x: number,
    z: number,
    rotation: number,
    withHeadlights = true,
  ) {
    this.id = id;
    this.bounds = bounds;
    this.profile = VEHICLE_PROFILES[id] ?? VEHICLE_PROFILES.car_sedan!;
    this.heading = rotation;
    this.initialHeading = rotation;
    this.headingReference = rotation;

    this.root.name = `vehicle:${id}`;
    this.root.position.set(x, 0, z);
    this.root.rotation.y = rotation;
    object.position.set(0, 0, 0);
    object.rotation.set(0, 0, 0);
    this.body.add(object);
    this.root.add(this.body);
    if (withHeadlights) this.buildHeadlights();
    scene.add(this.root);
    this.buildSmoke(scene);
    this.buildSkids(scene);
  }

  private buildHeadlights(): void {
    const frontZ = this.bounds.length * 0.47;
    const y = this.bounds.height * 0.55;
    for (const side of [-1, 1]) {
      const lens = new THREE.Mesh(new THREE.SphereGeometry(0.11, 12, 8), this.headlightMaterial);
      lens.scale.set(1.35, 0.7, 0.45);
      lens.position.set(side * this.bounds.width * 0.31, y, frontZ);
      this.root.add(lens);
      this.headlights.push(lens);
    }
    const spot = new THREE.SpotLight(0xffe3b0, 0, 42, 0.62, 0.55, 1.6);
    spot.position.set(0, y, frontZ);
    const target = new THREE.Object3D();
    target.position.set(0, 0.05, frontZ + 15);
    this.root.add(target);
    spot.target = target;
    this.root.add(spot);
    this.spotLights.push(spot);
  }

  private buildSmoke(scene: THREE.Scene): void {
    for (let i = 0; i < SMOKE_POOL; i += 1) {
      const material = new THREE.SpriteMaterial({
        map: this.smokeTexture,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        color: 0xe8e2dc,
      });
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      sprite.scale.set(1.2, 1.2, 1);
      scene.add(sprite);
      this.smoke.push({ sprite, velocity: new THREE.Vector3(), age: 0, life: 1 });
    }
  }

  private buildSkids(scene: THREE.Scene): void {
    const geometry = new THREE.PlaneGeometry(0.24, 0.7);
    const material = new THREE.MeshBasicMaterial({
      color: 0x1b1618,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    for (let i = 0; i < SKID_POOL; i += 1) {
      const skid = new THREE.Mesh(geometry, material);
      skid.rotation.x = -Math.PI / 2;
      skid.visible = false;
      skid.renderOrder = 2;
      scene.add(skid);
      this.skids.push(skid);
    }
  }

  setOccupied(occupant: Occupant): void {
    this.occupiedBy = occupant;
    this.headlightsOn = occupant !== 'none';
    this.headlightMaterial.emissiveIntensity = this.headlightsOn ? 2.6 : 0;
    for (const light of this.spotLights) light.intensity = this.headlightsOn ? 55 : 0;
    for (const lens of this.headlights) lens.visible = this.headlightsOn;
  }

  get driverDoorX(): number {
    return this.position.x - this.rightX * (this.bounds.width * 0.5 + 0.25);
  }

  get driverDoorZ(): number {
    return this.position.z - this.rightZ * (this.bounds.width * 0.5 + 0.25);
  }

  get driverSeatX(): number {
    return this.position.x - this.rightX * (this.bounds.width * 0.5 - 0.25);
  }

  get driverSeatZ(): number {
    return this.position.z - this.rightZ * (this.bounds.width * 0.5 - 0.25);
  }

  get driverSeatY(): number {
    return Math.min(0.28, this.bounds.height * 0.2);
  }

  get forwardX(): number {
    return Math.sin(this.heading);
  }

  get forwardZ(): number {
    return Math.cos(this.heading);
  }

  get rightX(): number {
    return Math.cos(this.heading);
  }

  get rightZ(): number {
    return -Math.sin(this.heading);
  }

  get position(): THREE.Vector3 {
    return this.root.position;
  }

  spawnSmoke(): void {
    const particle = this.smoke[this.smokeCursor % SMOKE_POOL];
    this.smokeCursor += 1;
    if (!particle) return;
    const rearZ = -this.bounds.length * 0.42;
    const side = this.smokeCursor % 2 === 0 ? -1 : 1;
    const rx = side * this.bounds.width * 0.32;
    const wx = this.root.position.x + this.rightX * rx + this.forwardX * rearZ;
    const wz = this.root.position.z + this.rightZ * rx + this.forwardZ * rearZ;
    particle.sprite.position.set(wx, 0.28, wz);
    particle.sprite.visible = true;
    particle.age = 0;
    particle.life = 0.7 + (this.smokeCursor % 5) * 0.12;
    particle.velocity.set(
      this.rightX * side * 0.9 + (this.smokeCursor % 3 - 1) * 0.35,
      0.75 + (this.smokeCursor % 4) * 0.08,
      this.rightZ * side * 0.9 + (this.smokeCursor % 3 - 1) * 0.35,
    );
    particle.sprite.scale.setScalar(0.75 + (this.smokeCursor % 4) * 0.16);
    particle.sprite.material.opacity = 0.62;
  }

  private spawnSkid(): void {
    const rearZ = -this.bounds.length * 0.42;
    for (const side of [-1, 1]) {
      const skid = this.skids[this.skidCursor % SKID_POOL];
      this.skidCursor += 1;
      if (!skid) continue;
      const rx = side * this.bounds.width * 0.33;
      skid.position.set(
        this.root.position.x + this.rightX * rx + this.forwardX * rearZ,
        0.045,
        this.root.position.z + this.rightZ * rx + this.forwardZ * rearZ,
      );
      skid.rotation.z = -this.heading;
      skid.visible = true;
    }
  }

  updateVisual(dt: number, drifting: boolean): void {
    this.frame += 1;
    const targetRoll = THREE.MathUtils.clamp(-this.lateralSpeed * 0.0045, -0.022, 0.022);
    const targetPitch = THREE.MathUtils.clamp(
      (Math.abs(this.vx) + Math.abs(this.vz) > 0.4 ? -0.010 : 0.004) - this.speed * 0.00015,
      -0.014,
      0.014,
    );
    const smooth = 1 - Math.exp(-9 * dt);
    this.bodyRoll += (targetRoll - this.bodyRoll) * smooth;
    this.bodyPitch += (targetPitch - this.bodyPitch) * smooth;
    this.body.rotation.z = this.bodyRoll;
    this.body.rotation.x = this.bodyPitch;
    this.wheelContactError = 0.012 + Math.abs(this.bodyRoll) * 0.12 + Math.abs(this.bodyPitch) * 0.08;

    if (drifting) {
      this.spawnSmoke();
      this.spawnSmoke();
      if (this.frame % 2 === 0) this.spawnSkid();
    }

    let alive = 0;
    for (const particle of this.smoke) {
      if (!particle.sprite.visible) continue;
      particle.age += dt;
      if (particle.age >= particle.life) {
        particle.sprite.visible = false;
        particle.sprite.material.opacity = 0;
        continue;
      }
      alive += 1;
      particle.sprite.position.addScaledVector(particle.velocity, dt);
      particle.velocity.multiplyScalar(Math.exp(-0.8 * dt));
      const t = particle.age / particle.life;
      particle.sprite.material.opacity = 0.6 * (1 - t);
      particle.sprite.scale.setScalar(0.8 + t * 2.1);
    }
    this.smokeParticles = alive;
  }

  snapshot(): VehicleSnapshot {
    return {
      id: this.id,
      occupiedBy: this.occupiedBy,
      speed: this.speed,
      signedForwardDistance: this.signedForwardDistance,
      reverseDistance: this.reverseDistance,
      headingDelta: this.headingDelta,
      bodyPitchAbs: Math.abs(THREE.MathUtils.radToDeg(this.bodyPitch)),
      bodyRollAbs: Math.abs(THREE.MathUtils.radToDeg(this.bodyRoll)),
      wheelContactError: this.wheelContactError,
      headlightsOn: this.headlightsOn,
      collisionResponse: this.collisionResponse,
      handlingProfile: this.id,
      drift: {
        lateralSpeed: Math.abs(this.lateralSpeed),
        smokeParticles: this.smokeParticles,
        skidTemp: this.skidTemp,
      },
    };
  }
}
