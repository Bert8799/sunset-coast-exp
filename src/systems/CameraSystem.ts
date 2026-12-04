import * as THREE from 'three';
import type {
  CameraSnapshot,
  InputState,
  PlayerSnapshot,
  ReviewView,
  WorldQuery,
} from '../types/protocol';
import { angleDelta, clamp, dampFactor } from '../world/math';

interface ViewPose {
  position: THREE.Vector3;
  target: THREE.Vector3;
  fov: number;
}

const VALID_VIEWS = new Set<ReviewView>([
  'follow',
  'aerial_overview',
  'ocean_drive',
  'beach_ramp',
  'roundabout',
  'pursuit_overhead',
]);

const FOLLOW_DISTANCE = 7.0;
const DRIVING_DISTANCE = 7.9;
const FOLLOW_FOV = 56;
const DRIVING_FOV = 58;
const FOLLOW_HEIGHT = 1.58;
const DRIVING_HEIGHT = 1.3;
const YAW_RATE = 2.4;
const PITCH_RATE = 1.7;
const MOUSE_YAW = 0.0042;
const MOUSE_PITCH = 0.0034;
const FOLLOW_DAMP = 10;
const DRIVE_ALIGN_DAMP = 2.6;

const POSES: Record<Exclude<ReviewView, 'follow'>, ViewPose> = {
  ocean_drive: {
    position: new THREE.Vector3(9.6, 3.4, 25.5),
    target: new THREE.Vector3(-7.5, 6.3, 7.0),
    fov: 53,
  },
  beach_ramp: {
    position: new THREE.Vector3(36.0, 5.5, 23.0),
    target: new THREE.Vector3(52.0, 0.5, 40.0),
    fov: 55,
  },
  aerial_overview: {
    position: new THREE.Vector3(0, 122, 184),
    target: new THREE.Vector3(15, 0, -10),
    fov: 62,
  },
  roundabout: {
    position: new THREE.Vector3(-37, 7.0, 21),
    target: new THREE.Vector3(-56, 5.5, 0),
    fov: 48,
  },
  pursuit_overhead: {
    position: new THREE.Vector3(14, 44, 44),
    target: new THREE.Vector3(-4, 0, 10),
    fov: 60,
  },
};

/**
 * Owns the crane/follow camera, orbit input and the six contracted review
 * poses. A short spring arm keeps the lens out of building volumes.
 */
export class CameraSystem {
  readonly camera: THREE.PerspectiveCamera;
  private viewName: ReviewView = 'follow';
  private followYaw = Math.PI / 2;
  private followPitch = -0.18;
  /** 0 = on foot, 1 = driving; damped so mode changes never snap the lens. */
  private modeBlend = 0;
  private readonly smoothedTarget = new THREE.Vector3();
  private readonly smoothedPosition = new THREE.Vector3();
  private readonly scratchTarget = new THREE.Vector3();
  private readonly scratchDesired = new THREE.Vector3();
  private readonly scratchDirection = new THREE.Vector3();
  private readonly scratchRay = new THREE.Ray();
  private readonly scratchBox = new THREE.Box3();
  private readonly scratchHit = new THREE.Vector3();
  private readonly worldDirection = new THREE.Vector3();

  constructor(aspect: number) {
    this.camera = new THREE.PerspectiveCamera(FOLLOW_FOV, aspect, 0.2, 2600);
    this.camera.rotation.order = 'YXZ';
  }

  get name(): ReviewView {
    return this.viewName;
  }

  /** Camera ground-plane yaw used for camera-relative walking. */
  get orbitYaw(): number {
    return this.followYaw;
  }

  setView(name: string, player: PlayerSnapshot, world: WorldQuery): void {
    if (!VALID_VIEWS.has(name as ReviewView)) return;
    this.viewName = name as ReviewView;
    this.modeBlend = player.mode === 'driving' ? 1 : 0;
    if (this.viewName === 'follow' && player.mode === 'driving') {
      this.followYaw = player.yaw;
      this.followPitch = -0.15;
    }
    this.applyView(player, world, true);
  }

  update(
    dt: number,
    player: PlayerSnapshot,
    input: InputState,
    world: WorldQuery,
  ): void {
    if (this.viewName === 'follow') {
      const targetBlend = player.mode === 'driving' ? 1 : 0;
      this.modeBlend += (targetBlend - this.modeBlend) * dampFactor(6, dt);
      const orbited = this.handleOrbitInput(dt, input);
      if (player.mode === 'driving' && !orbited) {
        this.followYaw += angleDelta(this.followYaw, player.yaw) * dampFactor(DRIVE_ALIGN_DAMP, dt);
        this.followPitch += (-0.15 - this.followPitch) * dampFactor(2.2, dt);
      }
      this.applyView(player, world, false, dt);
    }
  }

  updateAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  snapshot(): CameraSnapshot {
    this.camera.getWorldDirection(this.worldDirection);
    return {
      viewName: this.viewName,
      yaw: Math.atan2(this.worldDirection.x, this.worldDirection.z),
      pitch: Math.asin(clamp(this.worldDirection.y, -1, 1)),
      forwardX: this.worldDirection.x,
      forwardZ: this.worldDirection.z,
    };
  }

  private handleOrbitInput(dt: number, input: InputState): boolean {
    const yawAxis =
      (input.isDown('ArrowLeft') ? 1 : 0) - (input.isDown('ArrowRight') ? 1 : 0);
    const pitchAxis =
      (input.isDown('ArrowUp') ? 1 : 0) - (input.isDown('ArrowDown') ? 1 : 0);
    const pointer = input.consumePointerDelta?.() ?? { x: 0, y: 0 };
    this.followYaw += yawAxis * YAW_RATE * dt - pointer.x * MOUSE_YAW;
    this.followPitch += pitchAxis * PITCH_RATE * dt - pointer.y * MOUSE_PITCH;
    this.followPitch = clamp(this.followPitch, -0.65, 0.25);
    const turn = this.followYaw % (Math.PI * 2);
    this.followYaw = turn < -Math.PI ? turn + Math.PI * 2 : turn > Math.PI ? turn - Math.PI * 2 : turn;
    return yawAxis !== 0 || pitchAxis !== 0 || pointer.x !== 0 || pointer.y !== 0;
  }

  private applyView(
    player: PlayerSnapshot,
    world: WorldQuery,
    snap: boolean,
    dt = 0,
  ): void {
    if (this.viewName !== 'follow') {
      const pose = POSES[this.viewName];
      this.camera.fov = pose.fov;
      this.camera.position.copy(pose.position);
      this.camera.lookAt(pose.target);
      this.camera.updateProjectionMatrix();
      this.camera.updateMatrixWorld(true);
      return;
    }

    const driving = this.modeBlend;
    const followDistance =
      FOLLOW_DISTANCE + (DRIVING_DISTANCE - FOLLOW_DISTANCE) * driving;
    const targetHeight = FOLLOW_HEIGHT + (DRIVING_HEIGHT - FOLLOW_HEIGHT) * driving;
    this.scratchTarget.set(player.x, player.y + targetHeight, player.z);
    if (snap) {
      this.smoothedTarget.copy(this.scratchTarget);
    } else {
      this.smoothedTarget.lerp(this.scratchTarget, dampFactor(FOLLOW_DAMP, dt));
    }

    const cosPitch = Math.cos(this.followPitch);
    this.scratchDirection.set(
      Math.sin(this.followYaw) * cosPitch,
      Math.sin(this.followPitch),
      Math.cos(this.followYaw) * cosPitch,
    );
    this.scratchDesired
      .copy(this.smoothedTarget)
      .addScaledVector(this.scratchDirection, -followDistance);

    const safeDistance = this.resolveSpringArm(world, followDistance);
    if (safeDistance < followDistance) {
      this.scratchDesired
        .copy(this.smoothedTarget)
        .addScaledVector(this.scratchDirection, -safeDistance);
    }

    const floor = world.heightAt(this.scratchDesired.x, this.scratchDesired.z) + 0.38;
    this.scratchDesired.y = Math.max(this.scratchDesired.y, floor);

    if (snap) {
      this.smoothedPosition.copy(this.scratchDesired);
    } else {
      this.smoothedPosition.lerp(this.scratchDesired, dampFactor(FOLLOW_DAMP, dt));
    }

    this.camera.fov = FOLLOW_FOV + (DRIVING_FOV - FOLLOW_FOV) * driving;
    this.camera.position.copy(this.smoothedPosition);
    this.camera.lookAt(this.smoothedTarget);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld(true);
  }

  private resolveSpringArm(world: WorldQuery, followDistance: number): number {
    this.scratchRay.origin.copy(this.smoothedTarget);
    this.scratchRay.direction.copy(this.scratchDirection).multiplyScalar(-1).normalize();
    let distance = followDistance;
    for (const collider of world.colliders) {
      this.scratchBox.min.set(
        collider.minX - 0.28,
        collider.minY,
        collider.minZ - 0.28,
      );
      this.scratchBox.max.set(
        collider.maxX + 0.28,
        collider.maxY,
        collider.maxZ + 0.28,
      );
      const hit = this.scratchRay.intersectBox(this.scratchBox, this.scratchHit);
      if (!hit) continue;
      const hitDistance = hit.distanceTo(this.smoothedTarget);
      if (hitDistance < distance) distance = hitDistance - 0.35;
    }
    return Math.max(1.15, distance);
  }
}
