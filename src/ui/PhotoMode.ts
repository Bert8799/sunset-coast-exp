import * as THREE from 'three';
import { type Input } from '../core/Input';
import {
  PLAY_MAX_X,
  PLAY_MAX_Z,
  PLAY_MIN_X,
  PLAY_MIN_Z,
  getGroundHeight,
} from '../world/WorldLayout';

const MIN_DISTANCE = 3.2;
const MAX_DISTANCE = 24;
const LOOK_YAW_SENSITIVITY = 0.0018;
const LOOK_PITCH_SENSITIVITY = 0.0014;

export class PhotoMode {
  public active = false;

  private readonly target = new THREE.Vector3();
  private yaw = 0;
  private pitch = 0.2;
  private distance = 8;
  private readonly savedPosition = new THREE.Vector3();
  private readonly savedQuaternion = new THREE.Quaternion();
  private savedFov = 58;
  private readonly offset = new THREE.Vector3();

  public enter(camera: THREE.PerspectiveCamera, focus: THREE.Vector3): void {
    this.active = true;
    this.savedPosition.copy(camera.position);
    this.savedQuaternion.copy(camera.quaternion);
    this.savedFov = camera.fov;
    this.target.set(focus.x, focus.y + 1.45, focus.z);
    this.offset.copy(camera.position).sub(this.target);
    this.distance = THREE.MathUtils.clamp(this.offset.length(), MIN_DISTANCE, MAX_DISTANCE);
    if (this.distance < 0.01) {
      this.distance = 8;
      this.offset.set(0, 1.5, 8);
    }
    this.yaw = Math.atan2(this.offset.x, this.offset.z);
    this.pitch = THREE.MathUtils.clamp(
      Math.asin(THREE.MathUtils.clamp(this.offset.y / this.offset.length(), -1, 1)),
      -0.12,
      1.2,
    );
  }

  public exit(camera: THREE.PerspectiveCamera, input?: Input): void {
    this.active = false;
    camera.position.copy(this.savedPosition);
    camera.quaternion.copy(this.savedQuaternion);
    camera.fov = this.savedFov;
    camera.updateProjectionMatrix();
    input?.consumeLookDelta();
    input?.consumeWheelDelta();
  }

  public update(dt: number, input: Input, camera: THREE.PerspectiveCamera): void {
    const { dx, dy } = input.consumeLookDelta();
    if (dx !== 0 || dy !== 0) {
      this.yaw -= dx * LOOK_YAW_SENSITIVITY;
      this.pitch = THREE.MathUtils.clamp(
        this.pitch + dy * LOOK_PITCH_SENSITIVITY,
        -0.12,
        1.2,
      );
    }

    const wheel = input.consumeWheelDelta();
    if (wheel !== 0) {
      this.distance = THREE.MathUtils.clamp(
        this.distance + wheel * 0.006,
        MIN_DISTANCE,
        MAX_DISTANCE,
      );
    }

    let moveForward = 0;
    let moveRight = 0;
    if (input.isAnyDown(['KeyW', 'ArrowUp'])) moveForward += 1;
    if (input.isAnyDown(['KeyS', 'ArrowDown'])) moveForward -= 1;
    if (input.isAnyDown(['KeyD', 'ArrowRight'])) moveRight += 1;
    if (input.isAnyDown(['KeyA', 'ArrowLeft'])) moveRight -= 1;
    if (moveForward !== 0 || moveRight !== 0) {
      const len = Math.hypot(moveForward, moveRight);
      const speed = 10.0 * dt;
      const forwardX = -Math.sin(this.yaw);
      const forwardZ = -Math.cos(this.yaw);
      const rightX = Math.cos(this.yaw);
      const rightZ = -Math.sin(this.yaw);
      this.target.x = THREE.MathUtils.clamp(
        this.target.x + ((forwardX * moveForward + rightX * moveRight) / len) * speed,
        PLAY_MIN_X,
        PLAY_MAX_X + 10,
      );
      this.target.z = THREE.MathUtils.clamp(
        this.target.z + ((forwardZ * moveForward + rightZ * moveRight) / len) * speed,
        PLAY_MIN_Z,
        PLAY_MAX_Z,
      );
    }

    if (input.isAnyDown(['KeyQ'])) this.target.y += dt * 3.2;
    if (input.isAnyDown(['KeyE'])) this.target.y -= dt * 3.2;
    const minGroundY = getGroundHeight(this.target.x, this.target.z) + 0.35;
    this.target.y = THREE.MathUtils.clamp(this.target.y, minGroundY, 26);

    const cosPitch = Math.cos(this.pitch);
    camera.position.set(
      this.target.x + Math.sin(this.yaw) * cosPitch * this.distance,
      this.target.y + Math.sin(this.pitch) * this.distance,
      this.target.z + Math.cos(this.yaw) * cosPitch * this.distance,
    );
    const camFloor = getGroundHeight(camera.position.x, camera.position.z) + 0.35;
    if (camera.position.y < camFloor) camera.position.y = camFloor;
    camera.lookAt(this.target);
  }
}
