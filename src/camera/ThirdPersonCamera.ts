import * as THREE from 'three';
import { type Input } from '../core/Input';
import { type CollisionWorld } from '../world/CollisionWorld';

const DEFAULT_DISTANCE = 4.5;
const MIN_DISTANCE = 2.6;
const MAX_DISTANCE = 7.2;
const PIVOT_HEIGHT = 1.45;
const MIN_PITCH = -0.06;
const MAX_PITCH = 0.92;
const RECENTER_DELAY = 0.8;

function shortestAngleDifference(from: number, to: number): number {
  let difference = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (difference < -Math.PI) difference += Math.PI * 2;
  return difference;
}

export class ThirdPersonCamera {
  public yaw: number;
  public pitch = 0.2;
  public distance = DEFAULT_DISTANCE;

  private readonly camera: THREE.PerspectiveCamera;
  private readonly pivot = new THREE.Vector3();
  private readonly desiredPosition = new THREE.Vector3();
  private readonly rayDirection = new THREE.Vector3();
  private readonly smoothedPosition = new THREE.Vector3();
  private lookIdleTime = 0;
  private initialised = false;

  constructor(camera: THREE.PerspectiveCamera, initialYaw: number) {
    this.camera = camera;
    this.yaw = initialYaw;
  }

  private placePivot(input: Input, position: THREE.Vector3, collision: CollisionWorld): void {
    this.pivot.copy(position);
    this.pivot.y += PIVOT_HEIGHT;
    if (!input.isPointerLocked()) return;

    // Offset the entire orbit so the camera's center ray still matches Combat.strike.
    const shoulder = 0.68;
    this.rayDirection.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
    const wall = collision.raycastCamera(this.pivot, this.rayDirection, shoulder + 0.15);
    const offset = wall === null ? shoulder : Math.max(0, wall - 0.15);
    this.pivot.addScaledVector(this.rayDirection, offset);
    // Lift above the head when a wall closes off the shoulder.
    this.pivot.y += 0.56 * (1 - offset / shoulder);
  }

  public update(
    dt: number,
    input: Input,
    playerPosition: THREE.Vector3,
    movementHeading: number,
    hasMovement: boolean,
    forwardIntent: number,
    collision: CollisionWorld,
  ): void {
    const { dx, dy } = input.consumeLookDelta();
    if (dx !== 0 || dy !== 0) {
      this.yaw -= dx * 0.0018;
      this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.0014, MIN_PITCH, MAX_PITCH);
      this.lookIdleTime = 0;
    } else {
      this.lookIdleTime += dt;
    }

    const wheel = input.consumeWheelDelta();
    if (wheel !== 0) {
      this.distance = THREE.MathUtils.clamp(
        this.distance + wheel * 0.0028,
        MIN_DISTANCE,
        MAX_DISTANCE,
      );
    }

    if (hasMovement && forwardIntent > 0.05 && this.lookIdleTime > RECENTER_DELAY) {
      const difference = shortestAngleDifference(this.yaw, movementHeading);
      if (Math.abs(difference) < Math.PI * 0.72) {
        this.yaw += difference * (1 - Math.exp(-2.4 * dt));
      }
    }

    this.placePivot(input, playerPosition, collision);
    const cosPitch = Math.cos(this.pitch);
    const sinPitch = Math.sin(this.pitch);
    this.rayDirection.set(
      -Math.sin(this.yaw) * cosPitch,
      sinPitch,
      -Math.cos(this.yaw) * cosPitch,
    ).normalize();

    const obstacleDistance = collision.raycastCamera(this.pivot, this.rayDirection, this.distance);
    const resolvedDistance =
      obstacleDistance !== null ? Math.max(1.05, obstacleDistance - 0.32) : this.distance;

    this.desiredPosition
      .copy(this.pivot)
      .addScaledVector(this.rayDirection, resolvedDistance);

    const floor = collision.getGroundHeight(this.desiredPosition.x, this.desiredPosition.z) + 0.35;
    if (this.desiredPosition.y < floor) {
      this.desiredPosition.y = floor;
    }

    if (!this.initialised) {
      this.smoothedPosition.copy(this.desiredPosition);
      this.initialised = true;
    } else {
      this.smoothedPosition.lerp(this.desiredPosition, 1 - Math.exp(-16 * dt));
    }

    this.camera.position.copy(this.smoothedPosition);
    this.camera.lookAt(this.pivot);
  }

  public snap(
    input: Input,
    playerPosition: THREE.Vector3,
    collision: CollisionWorld,
  ): void {
    this.placePivot(input, playerPosition, collision);
    const cosPitch = Math.cos(this.pitch);
    const sinPitch = Math.sin(this.pitch);
    this.rayDirection.set(
      -Math.sin(this.yaw) * cosPitch,
      sinPitch,
      -Math.cos(this.yaw) * cosPitch,
    ).normalize();
    const obstacleDistance = collision.raycastCamera(this.pivot, this.rayDirection, this.distance);
    const resolvedDistance =
      obstacleDistance !== null ? Math.max(1.05, obstacleDistance - 0.32) : this.distance;
    this.desiredPosition.copy(this.pivot).addScaledVector(this.rayDirection, resolvedDistance);
    const floor = collision.getGroundHeight(this.desiredPosition.x, this.desiredPosition.z) + 0.35;
    if (this.desiredPosition.y < floor) this.desiredPosition.y = floor;
    this.smoothedPosition.copy(this.desiredPosition);
    this.initialised = true;
    this.camera.position.copy(this.smoothedPosition);
    this.camera.lookAt(this.pivot);
  }
}
