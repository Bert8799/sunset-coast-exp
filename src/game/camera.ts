import * as THREE from 'three';
import { CAMERA } from './constants.ts';
import { clamp, damp, dampAngle } from './math.ts';

export type CameraMode = 'walk' | 'drive';

/**
 * Third-person chase camera.
 *
 * The mouse owns the yaw/pitch directly (pointer lock), and after a short
 * grace period the camera eases back behind the player / car so driving still
 * feels like a chase cam.
 */
export class ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;
  yaw = 0;
  pitch = 0.18;
  private distance = CAMERA.walkDistance;
  private height = CAMERA.walkHeight;
  private shake = 0;
  private mode: CameraMode = 'walk';
  /** Inside a room the chase camera needs to stay short and ignore walls. */
  interior = false;
  private manualTimer = 0;
  private readonly lookAt = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private blocker: ((x: number, z: number) => boolean) | null = null;

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(CAMERA.fovBase, aspect, 0.1, 700);
    this.camera.position.set(60, 6, 20);
  }

  /** Collision test used to pull the camera out of buildings. */
  setBlocker(fn: (x: number, z: number) => boolean): void {
    this.blocker = fn;
  }

  kick(amount: number): void {
    this.shake = Math.min(1.2, this.shake + amount);
  }

  setMode(mode: CameraMode): void {
    this.mode = mode;
  }

  /** Mouse look in pixels. Positive dx looks right, positive dy looks down. */
  applyLook(dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return;
    this.yaw -= dx * 0.0024;
    this.pitch = clamp(this.pitch + dy * 0.0018, CAMERA.minPitch, CAMERA.maxPitch);
    this.manualTimer = 1.4;
  }

  get isManual(): boolean {
    return this.manualTimer > 0;
  }

  reset(focus: THREE.Vector3, yaw: number): void {
    this.yaw = yaw;
    this.manualTimer = 0;
    this.distance = this.mode === 'drive' ? CAMERA.driveDistance : CAMERA.walkDistance;
    this.height = this.mode === 'drive' ? CAMERA.driveHeight : CAMERA.walkHeight;
    this.lookAt.copy(focus);
    this.apply(focus, 0);
  }

  update(
    dt: number,
    focus: THREE.Vector3,
    heading: number,
    speed: number,
    maxSpeed: number,
    look: { dx: number; dy: number },
  ): void {
    const wantDrive = this.mode === 'drive';
    if (this.interior) {
      this.applyLook(look.dx, look.dy);
      this.manualTimer = 1.4;
      this.camera.fov = damp(this.camera.fov, 66, 4, dt);
      this.camera.updateProjectionMatrix();
      const fx = Math.sin(this.yaw);
      const fz = Math.cos(this.yaw);
      const target = this.tmp.set(focus.x - fx * 3.4, focus.y + 1.8, focus.z - fz * 3.4);
      this.camera.position.x = damp(this.camera.position.x, target.x, 8, dt);
      this.camera.position.y = damp(this.camera.position.y, target.y, 8, dt);
      this.camera.position.z = damp(this.camera.position.z, target.z, 8, dt);
      this.lookAt.set(focus.x + fx * 2.4, focus.y + 1.3, focus.z + fz * 2.4);
      this.camera.lookAt(this.lookAt);
      return;
    }
    this.distance = damp(this.distance, wantDrive ? CAMERA.driveDistance : CAMERA.walkDistance, 3.4, dt);
    this.height = damp(this.height, wantDrive ? CAMERA.driveHeight : CAMERA.walkHeight, 3.4, dt);

    this.applyLook(look.dx, look.dy);
    this.manualTimer = Math.max(0, this.manualTimer - dt);
    // Walking: the mouse owns the heading, so strafing never spirals.
    // Driving: ease back behind the car once the player stops steering the view.
    if (wantDrive && this.manualTimer <= 0) {
      this.yaw = dampAngle(this.yaw, heading, 2.6, dt);
    }

    const speedT = clamp(speed / maxSpeed, 0, 1);
    const targetFov = wantDrive ? CAMERA.fovBase + (CAMERA.fovFast - CAMERA.fovBase) * speedT : CAMERA.fovBase;
    this.camera.fov = damp(this.camera.fov, targetFov, 4, dt);
    this.camera.updateProjectionMatrix();

    this.apply(focus, speedT, dt);
  }

  private apply(focus: THREE.Vector3, speedT: number, dt = 0): void {
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const baseHoriz = Math.cos(this.pitch) * this.distance;
    const baseVert = Math.sin(this.pitch) * this.distance + this.height * 0.35;

    let t = 1;
    if (this.blocker) {
      while (t > 0.28) {
        const x = focus.x - fx * baseHoriz * t;
        const z = focus.z - fz * baseHoriz * t;
        if (!this.blocker(x, z)) break;
        t -= 0.08;
      }
    }

    const horiz = baseHoriz * t;
    const vert = baseVert * (0.55 + 0.45 * t);
    this.tmp.set(focus.x - fx * horiz, focus.y + vert, focus.z - fz * horiz);

    if (dt > 0) {
      this.camera.position.x = damp(this.camera.position.x, this.tmp.x, 9, dt);
      this.camera.position.y = damp(this.camera.position.y, this.tmp.y, 7, dt);
      this.camera.position.z = damp(this.camera.position.z, this.tmp.z, 9, dt);
    } else {
      this.camera.position.copy(this.tmp);
    }

    this.shake = Math.max(0, this.shake - 2.6 * dt);
    const amp = this.shake * 0.24 + speedT * 0.012;
    if (amp > 0.0005) {
      this.camera.position.x += (Math.random() - 0.5) * amp;
      this.camera.position.y += (Math.random() - 0.5) * amp * 0.7;
      this.camera.position.z += (Math.random() - 0.5) * amp;
    }

    this.lookAt.set(focus.x + fx * 3.2, focus.y + 1.35, focus.z + fz * 3.2);
    this.camera.lookAt(this.lookAt);
    if (this.camera.position.y < 0.6) this.camera.position.y = 0.6;
  }
}
