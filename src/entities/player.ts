import * as THREE from 'three';
import type { AnimationName } from '../types/game';

const WALK_SPEED = 4.4;
const RUN_SPEED = 7.6;

export class PlayerEntity {
  readonly root = new THREE.Group();
  animation: AnimationName = 'Idle';
  locomotionBlend = 0;
  speed = 0;
  heading = 0;
  forwardDeltaCamera = 0;
  rightDeltaCamera = 0;

  private mixer: THREE.AnimationMixer | null = null;
  private readonly actions = new Map<AnimationName, THREE.AnimationAction>();
  private readonly fallbackBody: THREE.Group | null;
  private walkPhase = 0;

  constructor(
    scene: THREE.Scene,
    model: THREE.Object3D | null,
    clips: THREE.AnimationClip[],
    spawn: { x: number; y: number; z: number },
  ) {
    this.root.name = 'player';
    this.root.position.set(spawn.x, spawn.y, spawn.z);
    this.root.rotation.y = this.heading;
    this.root.add(model ?? this.createFallback());
    this.fallbackBody = model ? null : this.root.children[0] as THREE.Group;
    scene.add(this.root);

    if (model && clips.length) {
      this.mixer = new THREE.AnimationMixer(model);
      const names: AnimationName[] = ['Idle', 'Walk', 'Run'];
      for (const name of names) {
        const clip = clips.find(c => c.name === name);
        if (!clip) continue;
        const action = this.mixer.clipAction(clip);
        action.enabled = true;
        action.setEffectiveWeight(0);
        action.play();
        this.actions.set(name, action);
      }
      this.applyAnimationWeights();
    }
  }

  private createFallback(): THREE.Group {
    const group = new THREE.Group();
    const skin = new THREE.MeshStandardMaterial({ color: 0xd8a27a, roughness: 0.8 });
    const shirt = new THREE.MeshStandardMaterial({ color: 0xff7a6b, roughness: 0.75 });
    const shorts = new THREE.MeshStandardMaterial({ color: 0x2d6f80, roughness: 0.8 });

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.5, 4, 10), shirt);
    torso.position.y = 1.05;
    torso.castShadow = true;
    group.add(torso);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.18, 14, 10), skin);
    head.position.y = 1.55;
    head.castShadow = true;
    group.add(head);

    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.5, 4, 8), skin);
      arm.position.set(side * 0.27, 1.05, 0);
      arm.castShadow = true;
      group.add(arm);
      const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.56, 4, 8), shorts);
      leg.position.set(side * 0.1, 0.38, 0);
      leg.castShadow = true;
      group.add(leg);
    }
    return group;
  }

  setLocomotion(animation: AnimationName, blend: number): void {
    this.animation = animation;
    this.locomotionBlend = blend;
    this.applyAnimationWeights();
  }

  private applyAnimationWeights(): void {
    const idle = this.actions.get('Idle');
    const walk = this.actions.get('Walk');
    const run = this.actions.get('Run');
    if (!idle && !walk && !run) return;

    const blend = THREE.MathUtils.clamp(this.locomotionBlend, 0, 1);
    const runFactor = THREE.MathUtils.clamp((blend - 0.72) / 0.23, 0, 1);
    if (idle) idle.setEffectiveWeight(1 - blend);
    if (walk) walk.setEffectiveWeight(blend * (1 - runFactor));
    if (run) run.setEffectiveWeight(blend * runFactor);
  }

  update(dt: number): void {
    if (this.mixer) {
      this.mixer.update(dt);
    } else if (this.fallbackBody) {
      const moving = this.locomotionBlend;
      this.walkPhase += dt * (4 + this.speed * 1.6);
      const swing = Math.sin(this.walkPhase) * 0.55 * moving;
      const limbs = this.fallbackBody.children;
      for (let i = 2; i < limbs.length; i += 1) {
        const limb = limbs[i];
        if (!limb) continue;
        limb.rotation.z = (i % 2 === 0 ? swing : -swing);
      }
      this.fallbackBody.position.y = Math.abs(Math.sin(this.walkPhase * 2)) * 0.035 * moving;
    }
    if (this.speed > RUN_SPEED * 0.72) {
      this.setLocomotion('Run', 0.96);
    } else if (this.speed > 0.2) {
      this.setLocomotion('Walk', 0.74);
    } else {
      this.setLocomotion('Idle', 0);
    }
  }

  get position(): THREE.Vector3 {
    return this.root.position;
  }

  get targetSpeeds(): { walk: number; run: number } {
    return { walk: WALK_SPEED, run: RUN_SPEED };
  }
}
