import * as THREE from 'three';
import { type AssetLoader } from '../core/AssetLoader';
import { type Input } from '../core/Input';
import { type CollisionWorld } from '../world/CollisionWorld';
import { SUN_SHADOW_DIR_X, SUN_SHADOW_DIR_Z, SUN_SHADOW_YAW } from '../world/SunShadow';

type AnimationState = 'Idle' | 'Walk' | 'Run';

const WALK_SPEED = 3.0;
const RUN_SPEED = 6.4;
const ACCELERATION = 20;
const DECELERATION = 26;
const PLAYER_RADIUS = 0.35;
const PLAYER_HEIGHT = 1.75;
const CROSSFADE = 0.15;
const STEP_WALK = 0.45;
const STEP_RUN = 0.3;

function shortestAngleDifference(from: number, to: number): number {
  let difference = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (difference < -Math.PI) difference += Math.PI * 2;
  return difference;
}

function createContactShadow(assets: AssetLoader): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const context = canvas.getContext('2d');
  if (context) {
    const gradient = context.createRadialGradient(128, 128, 8, 128, 128, 126);
    gradient.addColorStop(0, 'rgba(8, 11, 16, 0.84)');
    gradient.addColorStop(0.35, 'rgba(8, 11, 16, 0.44)');
    gradient.addColorStop(0.72, 'rgba(8, 11, 16, 0.14)');
    gradient.addColorStop(1, 'rgba(8, 11, 16, 0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 256, 256);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.premultiplyAlpha = false;
  const material = assets.trackMaterial(
    new THREE.MeshBasicMaterial({
      map: texture,
      color: 0x080b10,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -8,
      polygonOffsetUnits: -8,
    }),
  );
  const geometry = new THREE.PlaneGeometry(1.9, 2.3);
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'PlayerContactShadow';
  mesh.position.y = 0.038;
  mesh.renderOrder = 6;
  return mesh;
}

function createFootContactShadow(assets: AssetLoader): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  if (context) {
    const gradient = context.createRadialGradient(64, 64, 3, 64, 64, 62);
    gradient.addColorStop(0, 'rgba(5, 7, 10, 0.92)');
    gradient.addColorStop(0.4, 'rgba(5, 7, 10, 0.6)');
    gradient.addColorStop(0.74, 'rgba(5, 7, 10, 0.18)');
    gradient.addColorStop(1, 'rgba(5, 7, 10, 0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = assets.trackMaterial(
    new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      opacity: 0.96,
      depthWrite: false,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -9,
      polygonOffsetUnits: -9,
    }),
  );
  const geometry = new THREE.PlaneGeometry(1.35, 1.5);
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'PlayerFootContactShadow';
  mesh.position.y = 0.048;
  mesh.renderOrder = 7;
  return mesh;
}

export class PlayerController {
  public readonly root: THREE.Group;
  public readonly position = new THREE.Vector3();
  public readonly velocity = new THREE.Vector3();
  public yaw: number;
  public readonly radius = PLAYER_RADIUS;
  public readonly height = PLAYER_HEIGHT;
  public onFootstep: ((running: boolean) => void) | null = null;

  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<AnimationState, THREE.AnimationAction>();
  private readonly shadow: THREE.Mesh;
  private currentAnimation: AnimationState = 'Idle';
  private footstepTimer = 0;
  private moving = false;
  private running = false;

  private constructor(
    root: THREE.Group,
    animations: THREE.AnimationClip[],
    shadow: THREE.Mesh,
    contactShadow: THREE.Mesh,
    spawn: THREE.Vector3,
    yaw: number,
  ) {
    this.root = root;
    this.shadow = shadow;
    this.yaw = yaw;
    this.position.copy(spawn);
    this.root.position.copy(spawn);
    this.root.rotation.y = yaw;
    this.root.add(shadow, contactShadow);

    this.mixer = new THREE.AnimationMixer(this.root);
    for (const name of ['Idle', 'Walk', 'Run'] as const) {
      const clip = animations.find((animation) => animation.name === name);
      if (clip) {
        const action = this.mixer.clipAction(clip);
        this.actions.set(name, action);
      }
    }
    const idle = this.actions.get('Idle');
    if (idle) {
      idle.play();
      this.currentAnimation = 'Idle';
    }
  }

  public static async create(
    assets: AssetLoader,
    collision: CollisionWorld,
    spawnX = 24,
    spawnZ = 86,
    spawnYaw = Math.PI,
  ): Promise<PlayerController> {
    const [entry, gltf] = await Promise.all([
      assets.getModelEntry('player'),
      assets.loadGltfById('player'),
    ]);

    const tintName = entry.tintableMaterial ?? 'Shirt';
    gltf.scene.name = 'PlayerAvatar';
    gltf.scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      object.castShadow = true;
      object.receiveShadow = true;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      const tinted = materials.map((material) => {
        if (material instanceof THREE.MeshStandardMaterial && material.name.startsWith(tintName)) {
          const clone = material.clone();
          clone.color.set('#ff6b6b');
          clone.roughness = 0.72;
          return assets.trackMaterial(clone);
        }
        return material;
      });
      object.material = Array.isArray(object.material) ? tinted : tinted[0]!;
    });

    const root = new THREE.Group();
    root.name = 'Player';
    root.add(gltf.scene);

    const ground = collision.getGroundHeight(spawnX, spawnZ);
    const spawn = new THREE.Vector3(spawnX, ground - entry.bounds.minY, spawnZ);
    const shadow = createContactShadow(assets);
    const contactShadow = createFootContactShadow(assets);
    return new PlayerController(root, gltf.animations, shadow, contactShadow, spawn, spawnYaw);
  }

  public update(
    dt: number,
    input: Input,
    collision: CollisionWorld,
    cameraYaw: number,
  ): void {
    let forwardInput = 0;
    let sideInput = 0;
    if (input.isAnyDown(['KeyW', 'ArrowUp'])) forwardInput += 1;
    if (input.isAnyDown(['KeyS', 'ArrowDown'])) forwardInput -= 1;
    if (input.isAnyDown(['KeyD', 'ArrowRight'])) sideInput += 1;
    if (input.isAnyDown(['KeyA', 'ArrowLeft'])) sideInput -= 1;

    this.moving = forwardInput !== 0 || sideInput !== 0;
    this.running = this.moving && input.isAnyDown(['ShiftLeft', 'ShiftRight']);

    const forwardX = Math.sin(cameraYaw);
    const forwardZ = Math.cos(cameraYaw);
    const rightX = -Math.cos(cameraYaw);
    const rightZ = Math.sin(cameraYaw);

    let desiredX = forwardX * forwardInput + rightX * sideInput;
    let desiredZ = forwardZ * forwardInput + rightZ * sideInput;
    const inputLength = Math.hypot(desiredX, desiredZ);
    const targetSpeed = this.moving ? (this.running ? RUN_SPEED : WALK_SPEED) : 0;

    if (inputLength > 0.0001) {
      desiredX /= inputLength;
      desiredZ /= inputLength;
    } else {
      desiredX = 0;
      desiredZ = 0;
    }

    const targetVelocityX = desiredX * targetSpeed;
    const targetVelocityZ = desiredZ * targetSpeed;
    const rate = this.moving ? ACCELERATION : DECELERATION;
    const change = rate * dt;
    this.velocity.x = THREE.MathUtils.clamp(
      this.velocity.x + THREE.MathUtils.clamp(targetVelocityX - this.velocity.x, -change, change),
      -RUN_SPEED,
      RUN_SPEED,
    );
    this.velocity.z = THREE.MathUtils.clamp(
      this.velocity.z + THREE.MathUtils.clamp(targetVelocityZ - this.velocity.z, -change, change),
      -RUN_SPEED,
      RUN_SPEED,
    );

    const speed = Math.hypot(this.velocity.x, this.velocity.z);
    if (speed > 0.02) {
      const resolved = collision.resolveHorizontalCircle(
        this.position.x + this.velocity.x * dt,
        this.position.z + this.velocity.z * dt,
        PLAYER_RADIUS,
      );
      if (resolved.collided) {
        this.velocity.x *= 0.35;
        this.velocity.z *= 0.35;
      }
      this.position.x = resolved.x;
      this.position.z = resolved.z;

      if (inputLength > 0.0001) {
        const desiredYaw = Math.atan2(desiredX, desiredZ);
        this.yaw +=
          shortestAngleDifference(this.yaw, desiredYaw) * (1 - Math.exp(-14 * dt));
      }
    }

    const groundHeight = collision.getGroundHeight(this.position.x, this.position.z);
    const heightDifference = groundHeight - this.position.y;
    if (heightDifference > 0.35) {
      this.position.y = groundHeight;
    } else {
      this.position.y = THREE.MathUtils.lerp(
        this.position.y,
        groundHeight,
        1 - Math.exp(-24 * dt),
      );
    }

    this.position.y = Math.max(this.position.y, collision.terrainFloorAt(this.position.x, this.position.z));
    this.root.position.set(this.position.x, this.position.y, this.position.z);
    this.root.rotation.y = this.yaw;
    const shadowOffset = 0.35;
    const cosYaw = Math.cos(this.yaw);
    const sinYaw = Math.sin(this.yaw);
    const worldShadowX = SUN_SHADOW_DIR_X * shadowOffset;
    const worldShadowZ = SUN_SHADOW_DIR_Z * shadowOffset;
    this.shadow.position.x = worldShadowX * cosYaw - worldShadowZ * sinYaw;
    this.shadow.position.z = worldShadowX * sinYaw + worldShadowZ * cosYaw;
    this.shadow.rotation.y = SUN_SHADOW_YAW - this.yaw;

    const desiredAnimation: AnimationState = !this.moving ? 'Idle' : this.running ? 'Run' : 'Walk';
    if (desiredAnimation !== this.currentAnimation) {
      this.crossfadeTo(desiredAnimation);
    }
    this.mixer.update(dt);

    if (this.moving) {
      this.footstepTimer -= dt;
      if (this.footstepTimer <= 0) {
        this.footstepTimer = this.running ? STEP_RUN : STEP_WALK;
        this.onFootstep?.(this.running);
      }
    } else {
      this.footstepTimer = 0;
    }
  }

  public get isMoving(): boolean {
    return this.moving;
  }

  /** Keeps the idle pose alive on the start screen without moving the player. */
  public updateIdle(dt: number): void {
    this.mixer.update(dt);
  }

  public get isRunning(): boolean {
    return this.running;
  }

  public get horizontalSpeed(): number {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  public get movementHeading(): number {
    return Math.atan2(this.velocity.x, this.velocity.z);
  }

  private crossfadeTo(next: AnimationState): void {
    const previous = this.actions.get(this.currentAnimation);
    const action = this.actions.get(next);
    if (!action) return;
    if (previous) previous.fadeOut(CROSSFADE);
    action.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).fadeIn(CROSSFADE).play();
    this.currentAnimation = next;
  }
}
