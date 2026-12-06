import * as THREE from 'three';
import { type AssetLoader } from '../core/AssetLoader';
import { type Input } from '../core/Input';
import { type WorldCollider } from '../physics/WorldCollider';

type AnimState = 'Idle' | 'Walk' | 'Run';

const WALK_SPEED = 3.2;
const RUN_SPEED = 6.8;
const PLAYER_RADIUS = 0.42;
const CROSSFADE_SEC = 0.18;
const DEFAULT_CAMERA_DIST = 4.5;

function shortestAngleDiff(from: number, to: number): number {
  let diff = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export class PlayerController {
  public readonly root: THREE.Object3D;
  public readonly position = new THREE.Vector3();
  public yaw = Math.PI * 0.35;
  public orbitYaw = Math.PI * 0.35;
  public orbitPitch = 0.24;
  public cameraDistance = DEFAULT_CAMERA_DIST;
  public active = true;
  public velocityX = 0;
  public velocityZ = 0;

  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<AnimState, THREE.AnimationAction>();
  private currentAnim: AnimState = 'Idle';
  private verticalVelocity = 0;
  private grounded = true;
  private minYOffset = 0;

  private readonly lookTarget = new THREE.Vector3();
  private readonly camPos = new THREE.Vector3();
  private readonly camDir = new THREE.Vector3();

  private constructor(
    root: THREE.Object3D,
    animations: THREE.AnimationClip[],
    minYOffset: number,
    spawnX: number,
    spawnZ: number,
    collider: WorldCollider,
  ) {
    this.root = root;
    this.minYOffset = minYOffset;

    const spawnY = collider.getGroundHeight(spawnX, spawnZ);
    this.position.set(spawnX, spawnY, spawnZ);
    this.root.position.set(spawnX, spawnY - this.minYOffset, spawnZ);
    this.root.rotation.y = this.yaw;

    this.mixer = new THREE.AnimationMixer(this.root);
    for (const clipName of ['Idle', 'Walk', 'Run'] as const) {
      const clip = animations.find((c) => c.name === clipName);
      if (clip) {
        const action = this.mixer.clipAction(clip);
        this.actions.set(clipName, action);
      }
    }

    const idle = this.actions.get('Idle');
    if (idle) {
      idle.play();
      this.currentAnim = 'Idle';
    }
  }

  public static async create(
    assets: AssetLoader,
    collider: WorldCollider,
    spawnX = 23.5,
    spawnZ = 24.0,
  ): Promise<PlayerController> {
    const [entry, gltf] = await Promise.all([
      assets.getModelEntry('player'),
      assets.loadGltfById('player'),
    ]);

    const root = gltf.scene;
    root.name = 'Player';
    const tintName = entry.tintableMaterial ?? 'Shirt';

    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        const updated = mats.map((m) => {
          if (m instanceof THREE.MeshStandardMaterial && m.name.startsWith(tintName)) {
            const cloned = m.clone();
            cloned.color.set('#ff6b6b');
            return cloned;
          }
          return m;
        });
        obj.material = Array.isArray(obj.material) ? updated : updated[0];
      }
    });

    return new PlayerController(
      root,
      gltf.animations,
      entry.bounds.minY,
      spawnX,
      spawnZ,
      collider,
    );
  }

  public update(
    dt: number,
    input: Input,
    collider: WorldCollider,
    camera: THREE.PerspectiveCamera,
    extraResolve?: (x: number, z: number, radius: number) => { x: number; z: number },
  ): void {
    if (!this.active) return;

    // 1. Camera orbit input (mouse drag or pointer lock + wheel zoom)
    const { dx, dy } = input.consumeLookDelta();
    if (dx !== 0 || dy !== 0) {
      this.orbitYaw -= dx * 0.0018;
      this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + dy * 0.0014, -0.18, 0.95);
    }
    const wheel = input.consumeWheelDelta();
    if (wheel !== 0) {
      this.cameraDistance = THREE.MathUtils.clamp(
        this.cameraDistance + wheel * 0.003,
        2.6,
        7.5,
      );
    }

    // 2. Camera-relative WASD movement
    let forwardInput = 0;
    let rightInput = 0;
    if (input.isAnyDown(['KeyW', 'ArrowUp'])) forwardInput += 1;
    if (input.isAnyDown(['KeyS', 'ArrowDown'])) forwardInput -= 1;
    if (input.isAnyDown(['KeyD', 'ArrowRight'])) rightInput += 1;
    if (input.isAnyDown(['KeyA', 'ArrowLeft'])) rightInput -= 1;

    const isMoving = forwardInput !== 0 || rightInput !== 0;
    const isRunning = isMoving && input.isAnyDown(['ShiftLeft', 'ShiftRight']);
    const targetSpeed = isMoving ? (isRunning ? RUN_SPEED : WALK_SPEED) : 0;
    this.velocityX = 0;
    this.velocityZ = 0;

    if (isMoving) {
      const fwdX = Math.sin(this.orbitYaw);
      const fwdZ = Math.cos(this.orbitYaw);
      const rightX = -Math.cos(this.orbitYaw);
      const rightZ = Math.sin(this.orbitYaw);

      let moveX = fwdX * forwardInput + rightX * rightInput;
      let moveZ = fwdZ * forwardInput + rightZ * rightInput;
      const len = Math.hypot(moveX, moveZ);
      if (len > 1e-4) {
        moveX /= len;
        moveZ /= len;
        this.velocityX = moveX * targetSpeed;
        this.velocityZ = moveZ * targetSpeed;

        // Smooth yaw slerp toward movement vector
        const desiredYaw = Math.atan2(moveX, moveZ);
        const diff = shortestAngleDiff(this.yaw, desiredYaw);
        const turnFactor = 1 - Math.exp(-12 * dt);
        this.yaw += diff * turnFactor;

        const nextX = this.position.x + moveX * targetSpeed * dt;
        const nextZ = this.position.z + moveZ * targetSpeed * dt;
        let resolved = collider.resolveHorizontalCircle(nextX, nextZ, PLAYER_RADIUS);
        if (extraResolve) {
          const dyn = extraResolve(resolved.x, resolved.z, PLAYER_RADIUS);
          if (dyn.x !== resolved.x || dyn.z !== resolved.z) {
            resolved = collider.resolveHorizontalCircle(dyn.x, dyn.z, PLAYER_RADIUS);
          }
        }
        this.position.x = resolved.x;
        this.position.z = resolved.z;

        // Gentle auto-behind camera drift only when walking forward without active mouse orbit
        if (!input.isOrbitActive() && forwardInput > 0 && rightInput === 0) {
          const camDiff = shortestAngleDiff(this.orbitYaw, this.yaw);
          this.orbitYaw += camDiff * (1 - Math.exp(-1.1 * dt));
        }
      }
    }

    // 3. Optional small hop + terrain height grounding
    const groundY = collider.getGroundHeight(this.position.x, this.position.z);
    if (this.grounded && input.consumePressed('Space')) {
      this.verticalVelocity = 4.6;
      this.grounded = false;
    }

    if (!this.grounded) {
      this.verticalVelocity -= 15.5 * dt;
      this.position.y += this.verticalVelocity * dt;
      if (this.position.y <= groundY) {
        this.position.y = groundY;
        this.verticalVelocity = 0;
        this.grounded = true;
      }
    } else {
      const dyGround = groundY - this.position.y;
      if (dyGround > 0.25 || dyGround < -0.5) {
        this.position.y = THREE.MathUtils.lerp(this.position.y, groundY, 1 - Math.exp(-18 * dt));
      } else {
        this.position.y = THREE.MathUtils.lerp(this.position.y, groundY, 1 - Math.exp(-26 * dt));
      }
    }

    // Sync mesh transform
    this.root.position.set(this.position.x, this.position.y - this.minYOffset, this.position.z);
    this.root.rotation.y = this.yaw;

    // 4. Animation crossfade (0.18s)
    const desiredAnim: AnimState = !isMoving ? 'Idle' : isRunning ? 'Run' : 'Walk';
    if (desiredAnim !== this.currentAnim) {
      this.crossfadeTo(desiredAnim);
    }
    this.mixer.update(dt);

    // 5. Third-person orbit camera with BVH wall pullback & terrain floor clearance
    this.updateCamera(dt, collider, camera);
  }

  public snapCamera(collider: WorldCollider, camera: THREE.PerspectiveCamera): void {
    this.updateCamera(1, collider, camera);
  }

  public get isGrounded(): boolean {
    return this.grounded;
  }

  private crossfadeTo(nextState: AnimState): void {
    const prev = this.actions.get(this.currentAnim);
    const next = this.actions.get(nextState);
    if (!next) return;
    if (prev) {
      prev.fadeOut(CROSSFADE_SEC);
    }
    next.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).fadeIn(CROSSFADE_SEC).play();
    this.currentAnim = nextState;
  }

  private updateCamera(
    dt: number,
    collider: WorldCollider,
    camera: THREE.PerspectiveCamera,
  ): void {
    this.lookTarget.set(this.position.x, this.position.y + 1.38, this.position.z);

    const cosP = Math.cos(this.orbitPitch);
    const sinP = Math.sin(this.orbitPitch);
    const offsetX = -Math.sin(this.orbitYaw) * cosP * this.cameraDistance;
    const offsetY = sinP * this.cameraDistance;
    const offsetZ = -Math.cos(this.orbitYaw) * cosP * this.cameraDistance;

    this.camDir.set(offsetX, offsetY, offsetZ);
    const desiredDist = this.camDir.length();
    if (desiredDist > 1e-4) {
      this.camDir.divideScalar(desiredDist);
    }

    const hitDist = collider.raycastObstacle(this.lookTarget, this.camDir, desiredDist);
    const clampedDist = hitDist !== null ? Math.max(1.0, hitDist - 0.35) : desiredDist;

    this.camPos.copy(this.lookTarget).addScaledVector(this.camDir, clampedDist);
    const minCamY = collider.getGroundHeight(this.camPos.x, this.camPos.z) + 0.4;
    if (this.camPos.y < minCamY) {
      this.camPos.y = minCamY;
    }

    const followAlpha = dt >= 1 ? 1 : 1 - Math.exp(-16 * dt);
    camera.position.lerp(this.camPos, followAlpha);
    camera.lookAt(this.lookTarget);
  }
}
