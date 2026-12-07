import * as THREE from 'three';

export type PedestrianState = 'walking' | 'panic' | 'calm' | 'exiting';

const WALK_SPEED = 1.15;
const PANIC_SPEED = 3.4;
const EXIT_SPEED = 1.1;
const PANIC_LIMIT_FRAMES = 420;

export class PedestrianEntity {
  readonly root = new THREE.Group();
  state: PedestrianState = 'walking';
  heading = 0;
  panicFrames = 0;
  panicTravel = 0;
  panicDurationFrames = 0;
  exitingFrames = 0;
  travelFromDoorM = 0;
  staged = false;
  readonly walkedDistance: number;

  private readonly homeX: number;
  private readonly homeZ: number;
  private readonly walkDir: number;
  private readonly walkOffset: number;
  private panicX = 0;
  private panicZ = 1;
  private ejectedExit = false;
  private phase = 0;
  private body: THREE.Group | null = null;

  constructor(scene: THREE.Scene, x: number, z: number, shirtColor: number, skinColor: number) {
    this.homeX = x;
    this.homeZ = z;
    this.walkDir = Math.random() < 0.5 ? -1 : 1;
    this.walkOffset = Math.random() * Math.PI * 2;
    this.walkedDistance = 0;
    this.root.name = 'pedestrian';
    this.root.position.set(x, 0, z);
    this.heading = this.walkDir > 0 ? 0 : Math.PI;
    this.root.rotation.y = this.heading;

    const shirt = new THREE.MeshStandardMaterial({ color: shirtColor, roughness: 0.82 });
    const skin = new THREE.MeshStandardMaterial({ color: skinColor, roughness: 0.78 });
    const pants = new THREE.MeshStandardMaterial({ color: 0x2f3b52, roughness: 0.85 });
    const group = new THREE.Group();
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.46, 4, 8), shirt);
    torso.position.y = 1.02;
    torso.castShadow = true;
    group.add(torso);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 9), skin);
    head.position.y = 1.47;
    head.castShadow = true;
    group.add(head);
    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.42, 4, 6), skin);
      arm.position.set(side * 0.24, 1.0, 0);
      arm.castShadow = true;
      group.add(arm);
      const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.5, 4, 6), pants);
      leg.position.set(side * 0.09, 0.36, 0);
      leg.castShadow = true;
      group.add(leg);
    }
    this.body = group;
    this.root.add(group);
    scene.add(this.root);
  }

  get position(): THREE.Vector3 {
    return this.root.position;
  }

  startPanic(awayX: number, awayZ: number): void {
    if (this.state === 'panic') return;
    const length = Math.hypot(awayX, awayZ) || 1;
    this.panicX = awayX / length;
    this.panicZ = awayZ / length;
    this.state = 'panic';
    this.panicFrames = 0;
    this.panicTravel = 0;
    this.heading = Math.atan2(this.panicX, this.panicZ);
    this.root.rotation.y = this.heading;
  }

  startExiting(awayX: number, awayZ: number): void {
    const length = Math.hypot(awayX, awayZ) || 1;
    this.panicX = awayX / length;
    this.panicZ = awayZ / length;
    this.state = 'exiting';
    this.exitingFrames = 0;
    this.panicFrames = 0;
    this.panicTravel = 0;
    this.panicDurationFrames = 0;
    this.travelFromDoorM = 0;
    this.ejectedExit = true;
    this.heading = Math.atan2(this.panicX, this.panicZ);
    this.root.rotation.y = this.heading;
  }

  beginPanicFromExit(): void {
    if (this.state !== 'exiting') return;
    this.state = 'panic';
    this.panicFrames = 0;
    this.panicTravel = 0;
    this.panicDurationFrames = 0;
    this.heading = Math.atan2(this.panicX, this.panicZ);
    this.root.rotation.y = this.heading;
  }

  update(dt: number): void {
    this.phase += dt * (this.state === 'panic' ? 12 : 5);
    if (this.staged) {
      this.animateLimbs();
      return;
    }
    let moveX = 0;
    let moveZ = 0;
    if (this.state === 'exiting') {
      this.exitingFrames += 1;
      const dx = this.panicX * EXIT_SPEED * dt;
      const dz = this.panicZ * EXIT_SPEED * dt;
      moveX = dx;
      moveZ = dz;
      this.travelFromDoorM += Math.hypot(dx, dz);
    } else if (this.state === 'panic') {
      this.panicFrames += 1;
      this.panicDurationFrames = Math.max(this.panicDurationFrames, this.panicFrames);
      const dx = this.panicX * PANIC_SPEED * dt;
      const dz = this.panicZ * PANIC_SPEED * dt;
      moveX = dx;
      moveZ = dz;
      this.panicTravel += Math.hypot(dx, dz);
      if (this.ejectedExit) this.travelFromDoorM += Math.hypot(dx, dz);
      if (this.panicFrames > PANIC_LIMIT_FRAMES) {
        this.state = 'calm';
        this.panicFrames = 0;
      }
    } else if (this.state === 'walking') {
      const sway = Math.sin(this.phase * 0.35 + this.walkOffset) * 0.55;
      const drift = this.walkDir;
      const dx = (Math.cos(this.phase * 0.12 + this.walkOffset) * sway) * WALK_SPEED * dt;
      const dz = drift * WALK_SPEED * dt;
      moveX = dx;
      moveZ = dz;
      this.heading = Math.atan2(dx, dz);
      this.root.rotation.y = this.heading;
      if (Math.abs(this.root.position.z - this.homeZ) > 14) {
        this.root.position.z = this.homeZ;
      }
      if (Math.abs(this.root.position.x - this.homeX) > 10) {
        this.root.position.x = this.homeX;
      }
    }
    this.root.position.x += moveX;
    this.root.position.z += moveZ;
    this.animateLimbs();
  }

  private animateLimbs(): void {
    if (this.body) {
      const swing = Math.sin(this.phase) * (this.state === 'panic' || this.state === 'exiting' ? 0.72 : 0.42);
      for (let i = 2; i < this.body.children.length; i += 1) {
        const limb = this.body.children[i];
        if (!limb) continue;
        limb.rotation.x = i % 2 === 0 ? swing : -swing;
      }
      this.body.position.y = Math.abs(Math.sin(this.phase * 2)) * 0.035;
    }
  }
}
