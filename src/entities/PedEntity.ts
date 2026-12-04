import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { PlayerAnim } from '../types/protocol';

export interface PedPose {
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

/**
 * Visual pedestrian built from the shared player GLB. The pedestrian system
 * writes every pose; this entity only blends the Walk/Run clips and keeps the
 * contact shadow on the pavement.
 */
export class PedEntity {
  readonly root = new THREE.Group();
  private readonly mixer: THREE.AnimationMixer | null;
  private readonly actions = new Map<PlayerAnim, THREE.AnimationAction>();
  private readonly weights: Record<PlayerAnim, number> = {
    Idle: 1,
    Walk: 0,
    Run: 0,
  };
  private readonly ownedMaterials: THREE.Material[] = [];
  private readonly ownedGeometries: THREE.BufferGeometry[] = [];
  private readonly shadow: THREE.Mesh;
  private readonly shadowMaterial: THREE.Material;
  private readonly shadowGeometry: THREE.BufferGeometry;
  private readonly state: PedPose = {
    x: 0,
    z: 0,
    yaw: 0,
    speed: 0,
    anim: 'Idle',
  };

  constructor(
    scene: THREE.Scene,
    gltf: { scene: THREE.Object3D; animations: THREE.AnimationClip[] } | null,
    shirtColor: number,
    shadowMaterial: THREE.Material,
    shadowGeometry: THREE.BufferGeometry,
  ) {
    this.shadowMaterial = shadowMaterial;
    this.shadowGeometry = shadowGeometry;
    this.root.name = 'pedestrian';
    if (gltf) {
      const visual = SkeletonUtils.clone(gltf.scene);
      visual.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        // Pedestrians keep their cheap ground-contact disc; skipping the
        // directional shadow caster keeps 20 skinned clones off the shadow pass.
        object.castShadow = false;
        object.receiveShadow = true;
        object.frustumCulled = true;
        const materials = Array.isArray(object.material)
          ? object.material
          : [object.material];
        const next = materials.map((material) => {
          if (!/shirt/i.test(material.name)) return material;
          const clone = material.clone();
          if (clone instanceof THREE.MeshStandardMaterial) {
            clone.color.setHex(shirtColor);
            clone.roughness = 0.82;
            clone.metalness = 0.01;
          }
          this.ownedMaterials.push(clone);
          return clone;
        });
        object.material = Array.isArray(object.material) ? next : next[0]!;
      });
      this.root.add(visual);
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
      this.root.add(this.createFallback(shirtColor));
      this.mixer = null;
    }

    this.shadow = new THREE.Mesh(this.shadowGeometry, this.shadowMaterial);
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.renderOrder = 2;
    this.shadow.scale.setScalar(1.35);
    scene.add(this.shadow);
    scene.add(this.root);
  }

  applyPose(pose: PedPose): void {
    this.state.x = pose.x;
    this.state.z = pose.z;
    this.state.yaw = pose.yaw;
    this.state.speed = pose.speed;
    this.state.anim = pose.anim;
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible;
    this.shadow.visible = visible;
  }

  update(dt: number, groundY: number): void {
    this.root.position.set(this.state.x, groundY, this.state.z);
    this.root.rotation.y = this.state.yaw;
    this.shadow.position.set(this.state.x, groundY + 0.022, this.state.z);
    if (!this.mixer) return;

    const target: Record<PlayerAnim, number> = {
      Idle: this.state.anim === 'Idle' ? 1 : 0,
      Walk: this.state.anim === 'Walk' ? 1 : 0,
      Run: this.state.anim === 'Run' ? 1 : 0,
    };
    const blend = dt > 0 ? 1 - Math.exp(-15 * dt) : 1;
    for (const name of ['Idle', 'Walk', 'Run'] as const) {
      const current = this.weights[name];
      const next = current + (target[name] - current) * blend;
      this.weights[name] = next;
      const action = this.actions.get(name);
      if (!action) continue;
      action.setEffectiveWeight(next);
      action.timeScale =
        name === 'Walk'
          ? THREE.MathUtils.clamp(this.state.speed / 1.5, 0.6, 1.65)
          : name === 'Run'
            ? THREE.MathUtils.clamp(this.state.speed / 5.2, 0.75, 1.5)
            : 1;
    }
    this.mixer.update(dt);
  }

  dispose(): void {
    this.mixer?.stopAllAction();
    this.root.removeFromParent();
    this.shadow.removeFromParent();
    for (const material of this.ownedMaterials) material.dispose();
    this.ownedMaterials.length = 0;
    for (const geometry of this.ownedGeometries) geometry.dispose();
    this.ownedGeometries.length = 0;
  }

  private createFallback(shirtColor: number): THREE.Group {
    const group = new THREE.Group();
    const shirt = new THREE.MeshStandardMaterial({
      color: shirtColor,
      roughness: 0.82,
      metalness: 0.01,
    });
    const skin = new THREE.MeshStandardMaterial({ color: 0xc98d6d, roughness: 0.75 });
    const trousers = new THREE.MeshStandardMaterial({ color: 0xf1e9d8, roughness: 0.9 });
    this.ownedMaterials.push(shirt, skin, trousers);
    const torso = new THREE.Mesh(
      this.trackGeometry(new THREE.CapsuleGeometry(0.28, 0.5, 6, 10)),
      shirt,
    );
    torso.position.y = 1.1;
    const head = new THREE.Mesh(
      this.trackGeometry(new THREE.SphereGeometry(0.23, 14, 10)),
      skin,
    );
    head.position.y = 1.58;
    const legs = new THREE.Mesh(
      this.trackGeometry(new THREE.CapsuleGeometry(0.18, 0.64, 5, 8)),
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

  private trackGeometry(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
    this.ownedGeometries.push(geometry);
    return geometry;
  }
}
