import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { PlayerAnim, PlayerMode } from '../types/protocol';
import { contactShadowTexture } from '../render/proceduralTextures';

export interface PlayerEntityState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  anim: PlayerAnim;
  mode: PlayerMode;
  cash: number;
}

interface MovingPose {
  x: number;
  z: number;
  yaw: number;
  speed: number;
  anim: PlayerAnim;
}

const clipFor = (
  clips: readonly THREE.AnimationClip[],
  name: string,
): THREE.AnimationClip | null =>
  clips.find((clip) => clip.name.toLowerCase() === name.toLowerCase()) ??
  clips.find((clip) => clip.name.toLowerCase().includes(name.toLowerCase())) ??
  null;

/** Owns the player's visual subtree and the passive, controller-written state. */
export class PlayerEntity {
  readonly root = new THREE.Group();
  readonly state: PlayerEntityState = {
    x: -4,
    y: 0.15,
    z: 0,
    yaw: Math.PI / 2,
    speed: 0,
    anim: 'Idle',
    mode: 'foot',
    cash: 1000,
  };

  private readonly mixer: THREE.AnimationMixer | null;
  private readonly actions = new Map<string, THREE.AnimationAction>();
  private readonly weights: Record<PlayerAnim, number> = {
    Idle: 1,
    Walk: 0,
    Run: 0,
  };
  private readonly shadow: THREE.Mesh;
  private readonly shadowMaterial: THREE.MeshBasicMaterial;
  private readonly height: number;

  constructor(
    scene: THREE.Scene,
    gltf: { scene: THREE.Object3D; animations: THREE.AnimationClip[] } | null,
  ) {
    if (gltf) {
      const visual = SkeletonUtils.clone(gltf.scene);
      visual.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.castShadow = true;
          object.receiveShadow = true;
          object.frustumCulled = true;
          const materials = Array.isArray(object.material)
            ? object.material
            : [object.material];
          object.material = Array.isArray(object.material)
            ? materials.map((material) => material.clone())
            : materials[0]!.clone();
        }
      });
      this.root.add(visual);
      this.height = 1.75;
      this.mixer = new THREE.AnimationMixer(visual);
      for (const name of ['Idle', 'Walk', 'Run'] as const) {
        const clip = clipFor(gltf.animations, name);
        if (!clip) continue;
        const action = this.mixer.clipAction(clip);
        action.enabled = true;
        action.setLoop(THREE.LoopRepeat, Infinity);
        action.setEffectiveWeight(name === 'Idle' ? 1 : 0);
        action.play();
        this.actions.set(name, action);
      }
    } else {
      this.height = 1.75;
      this.root.add(createFallbackPlayer());
      this.mixer = null;
    }

    this.shadowMaterial = new THREE.MeshBasicMaterial({
      map: contactShadowTexture(),
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    this.shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.7, 1.7),
      this.shadowMaterial,
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.renderOrder = 2;
    scene.add(this.shadow);
    scene.add(this.root);
    this.syncVisual(0);
  }

  /** Controller-only pose write; the entity never invents movement itself. */
  applyPose(pose: MovingPose): void {
    this.state.x = pose.x;
    this.state.z = pose.z;
    this.state.yaw = pose.yaw;
    this.state.speed = pose.speed;
    this.state.anim = pose.anim;
  }

  setGroundedY(y: number): void {
    this.state.y = y;
  }

  setMode(mode: PlayerMode): void {
    this.state.mode = mode;
  }

  setCash(cash: number): void {
    this.state.cash = cash;
  }

  get eyeHeight(): number {
    return this.height * 0.82;
  }

  update(dt: number, groundY: number): void {
    this.syncVisual(dt);
    this.shadow.position.set(this.state.x, groundY + 0.025, this.state.z);
    const scale = this.state.mode === 'driving' ? 0.6 : 1;
    this.shadow.scale.setScalar(scale);
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible;
    this.shadow.visible = visible;
  }

  dispose(): void {
    this.mixer?.stopAllAction();
    this.root.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose();
        const materials = Array.isArray(object.material)
          ? object.material
          : [object.material];
        for (const material of materials) material.dispose();
      }
    });
    this.shadow.geometry.dispose();
    this.shadowMaterial.map?.dispose();
    this.shadowMaterial.dispose();
  }

  private syncVisual(dt: number): void {
    this.root.position.set(this.state.x, this.state.y, this.state.z);
    this.root.rotation.y = this.state.yaw;
    if (!this.mixer) return;

    const target: Record<PlayerAnim, number> = {
      Idle: this.state.anim === 'Idle' ? 1 : 0,
      Walk: this.state.anim === 'Walk' ? 1 : 0,
      Run: this.state.anim === 'Run' ? 1 : 0,
    };
    const blend = dt > 0 ? 1 - Math.exp(-14 * dt) : 1;
    for (const name of ['Idle', 'Walk', 'Run'] as const) {
      const current = this.weights[name];
      const next = current + (target[name] - current) * blend;
      this.weights[name] = next;
      const action = this.actions.get(name);
      if (action) {
        action.setEffectiveWeight(next);
        action.timeScale =
          name === 'Walk'
            ? THREE.MathUtils.clamp(this.state.speed / 4.6, 0.65, 1.5)
            : name === 'Run'
              ? THREE.MathUtils.clamp(this.state.speed / 7.8, 0.7, 1.4)
              : 1;
      }
    }
    this.mixer.update(dt);
  }
}

function createFallbackPlayer(): THREE.Group {
  const group = new THREE.Group();
  const shirt = new THREE.MeshStandardMaterial({
    color: 0xf2a0a0,
    roughness: 0.8,
    metalness: 0.02,
  });
  const skin = new THREE.MeshStandardMaterial({ color: 0xc98d6d, roughness: 0.75 });
  const trousers = new THREE.MeshStandardMaterial({
    color: 0xf1e9d8,
    roughness: 0.9,
  });
  const torso = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.29, 0.5, 6, 12),
    shirt,
  );
  torso.position.y = 1.1;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 12), skin);
  head.position.y = 1.58;
  const legs = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.19, 0.64, 5, 10),
    trousers,
  );
  legs.position.y = 0.48;
  for (const mesh of [torso, head, legs]) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}
