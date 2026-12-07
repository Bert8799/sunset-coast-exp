import { buildCharacterClips } from './animations.ts';
import * as THREE from 'three';
import { groundHeightAt, type ColliderWorld } from './collision.ts';
import { PLAYER } from './constants.ts';
import { clamp, damp, dampAngle, wrapAngle } from './math.ts';

export class Player {
  readonly root = new THREE.Group();
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector2();
  yaw = 0;
  visible = true;
  /** True inside an interior room, which sits outside the city bounds. */
  farBounds = false;
  speed = 0;
  private velY = 0;
  private grounded = true;
  private groundY = 0;

  readonly weapon: { current: 'fists' | 'pistol' | 'rifle' } = { current: 'pistol' };
  private guns: { pistol: THREE.Object3D; rifle: THREE.Object3D } | null = null;
  private punchTime = 0;
  private gunKick = 0;
  private aimPistol: THREE.AnimationAction | null = null;
  private aimRifle: THREE.AnimationAction | null = null;
  private punchAction: THREE.AnimationAction | null = null;
  private jumpAction: THREE.AnimationAction | null = null;
  /** Bones we touched last frame, with the quaternion we left and the offset applied. */
  private squash = 0;
  private bones: {
    upLegL?: THREE.Bone;
    legL?: THREE.Bone;
    upLegR?: THREE.Bone;
    legR?: THREE.Bone;
    armR?: THREE.Bone;
    foreArmR?: THREE.Bone;
    armL?: THREE.Bone;
    foreArmL?: THREE.Bone;
    handR?: THREE.Bone;
    handL?: THREE.Bone;
    spine?: THREE.Bone;
    hips?: THREE.Bone;
    head?: THREE.Bone;
  } = {};
  private mixer: THREE.AnimationMixer | null = null;
  private actions = new Map<string, THREE.AnimationAction>();
  private current = '';
  private ring: THREE.Mesh | null = null;
  private bobPhase = 0;

  constructor(model: THREE.Object3D) {
    this.root.add(model);
    this.mixer = new THREE.AnimationMixer(model);
    for (const clip of (model.userData.clips as THREE.AnimationClip[] | undefined) ?? []) {
      this.actions.set(clip.name, this.mixer.clipAction(clip));
    }
    this.buildRing();
    this.cacheBones(model);
    this.buildActions(model);
  }

  private buildActions(model: THREE.Object3D): void {
    if (!this.mixer) return;
    const idle = this.actions.get('Idle');
    if (idle) {
      idle.reset().play();
      this.mixer.update(0.25);
    }
    const clipBones = new Map<string, THREE.Bone>();
    const add = (suffix: string, bone?: THREE.Bone): void => {
      if (bone) clipBones.set(suffix, bone);
    };
    add('RightArm', this.bones.armR);
    add('RightForeArm', this.bones.foreArmR);
    add('LeftArm', this.bones.armL);
    add('LeftForeArm', this.bones.foreArmL);
    add('Spine2', this.bones.spine);
    add('LeftUpLeg', this.bones.upLegL);
    add('LeftLeg', this.bones.legL);
    add('RightUpLeg', this.bones.upLegR);
    add('RightLeg', this.bones.legR);

    const clips = buildCharacterClips(model, clipBones);
    const additive = (clip: THREE.AnimationClip): THREE.AnimationAction => {
      const action = this.mixer!.clipAction(THREE.AnimationUtils.makeClipAdditive(clip, 0));
      action.blendMode = THREE.AdditiveAnimationBlendMode;
      return action;
    };

    this.aimPistol = additive(clips.aimPistol);
    this.aimPistol.setLoop(THREE.LoopOnce, 1);
    this.aimPistol.clampWhenFinished = true;
    this.aimPistol.play();

    this.aimRifle = additive(clips.aimRifle);
    this.aimRifle.setLoop(THREE.LoopOnce, 1);
    this.aimRifle.clampWhenFinished = true;
    this.aimRifle.play();

    this.punchAction = additive(clips.punch);
    this.punchAction.setLoop(THREE.LoopOnce, 1);
    this.punchAction.clampWhenFinished = false;
    this.punchAction.enabled = false;

    this.jumpAction = additive(clips.jump);
    this.jumpAction.setLoop(THREE.LoopOnce, 1);
    this.jumpAction.clampWhenFinished = false;
    this.jumpAction.enabled = false;
  }

  private cacheBones(model: THREE.Object3D): void {
    const pick = (suffix: string): THREE.Bone | undefined => {
      let found: THREE.Bone | undefined;
      model.traverse((o) => {
        if (!found && o.name.endsWith(suffix)) found = o as THREE.Bone;
      });
      return found;
    };
    this.bones = {
      upLegL: pick('LeftUpLeg'),
      legL: pick('LeftLeg'),
      upLegR: pick('RightUpLeg'),
      legR: pick('RightLeg'),
      armR: pick('RightArm'),
      foreArmR: pick('RightForeArm'),
      armL: pick('LeftArm'),
      foreArmL: pick('LeftForeArm'),
      handR: pick('RightHand'),
      handL: pick('LeftHand'),
      spine: pick('Spine2'),
      hips: pick('Hips'),
      head: pick('Head'),
    };
  }

  /** Attach the visible weapons (built by attachWeapons). */
  setGuns(guns: { pistol: THREE.Object3D; rifle: THREE.Object3D }): void {
    this.guns = guns;
    this.applyWeapon();
  }

  /** Debug: bone stability probe (detects limbs spinning on their own). */
  poseInfo(): unknown {
    this.root.updateMatrixWorld(true);
    const b = this.bones;
    const v = new THREE.Vector3();
    b.foreArmR?.getWorldPosition(v);
    const yawOf = (bone?: THREE.Bone): number => {
      if (!bone) return 0;
      const q = new THREE.Quaternion();
      bone.getWorldQuaternion(q);
      const e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
      return Number(e.y.toFixed(3));
    };
    const at = (bone?: THREE.Bone): number[] => {
      if (!bone) return [0, 0, 0];
      const p2 = new THREE.Vector3();
      bone.getWorldPosition(p2);
      return [p2.x, p2.y, p2.z].map((n) => Number(n.toFixed(2)));
    };
    return {
      hand: [v.x, v.y, v.z].map((n) => Number(n.toFixed(3))),
      spineYaw: yawOf(b.spine),
      hipsYaw: yawOf(b.hips),
      headYaw: yawOf(b.head),
      rootYaw: Number(this.root.rotation.y.toFixed(3)),
      modelYaw: Number(this.root.children[0]?.rotation.y.toFixed(3) ?? 0),
      yaw: Number(this.yaw.toFixed(3)),
      hips: at(b.hips),
      head: at(b.head),
      handR: at(b.handR),
      elbowR: at(b.foreArmR),
      shoulderR: at(b.armR),
      handL: at(b.handL),
      elbowL: at(b.foreArmL),
      pos: [this.pos.x, this.pos.y, this.pos.z].map((n) => Number(n.toFixed(2))),
      spineQ: b.spine ? b.spine.getWorldQuaternion(new THREE.Quaternion()).toArray().map((n) => Number(n.toFixed(3))) : [],
      hipsQ: b.hips ? b.hips.getWorldQuaternion(new THREE.Quaternion()).toArray().map((n) => Number(n.toFixed(3))) : [],
      headQ: b.head ? b.head.getWorldQuaternion(new THREE.Quaternion()).toArray().map((n) => Number(n.toFixed(3))) : [],
    };
  }

  /** Debug: world transform of the active weapon. */
  gunWorld(): unknown {
    const active = this.weapon.current === 'rifle' ? this.guns?.rifle : this.guns?.pistol;
    if (!active) return null;
    active.updateWorldMatrix(true, true);
    const p = new THREE.Vector3();
    active.getWorldPosition(p);
    const s = new THREE.Vector3();
    active.getWorldScale(s);
    const box = new THREE.Box3().setFromObject(active);
    const size = new THREE.Vector3();
    box.getSize(size);
    return {
      pos: [p.x, p.y, p.z].map((v) => Number(v.toFixed(2))),
      scale: [s.x, s.y, s.z].map((v) => Number(v.toFixed(3))),
      worldBox: [size.x, size.y, size.z].map((v) => Number(v.toFixed(3))),
      handScale: (() => {
        const hs = new THREE.Vector3();
        active.parent?.getWorldScale(hs);
        return [hs.x, hs.y, hs.z].map((v) => Number(v.toFixed(3)));
      })(),
    };
  }

  /** Debug: where the weapons ended up. */
  gunInfo(): { attached: boolean; visible: boolean; parent: string } {
    const active = this.weapon.current === 'rifle' ? this.guns?.rifle : this.guns?.pistol;
    return {
      attached: !!this.guns,
      visible: !!active?.visible,
      parent: active?.parent?.name ?? 'none',
    };
  }

  setWeapon(weapon: 'fists' | 'pistol' | 'rifle'): void {
    if (this.weapon.current === weapon) return;
    this.weapon.current = weapon;
    this.applyWeapon();
  }

  private applyWeapon(): void {
    const w = this.weapon.current;
    const setAim = (action: THREE.AnimationAction | null, on: boolean): void => {
      if (!action) return;
      action.setEffectiveWeight(on ? 1 : 0);
      action.enabled = on;
    };
    setAim(this.aimPistol, w === 'pistol');
    setAim(this.aimRifle, w === 'rifle');
    if (!this.guns) return;
    const active = this.weapon.current;
    this.guns.pistol.visible = this.visible && active === 'pistol';
    this.guns.rifle.visible = this.visible && active === 'rifle';
  }

  /** Recoil kick for the raised-gun pose. */
  fireKick(): void {
    this.gunKick = 0.1;
  }

  /** Trigger the punch swing pose. */
  punch(): void {
    this.punchTime = 0.3;
    if (this.punchAction) {
      this.punchAction.reset();
      this.punchAction.setEffectiveWeight(1);
      this.punchAction.play();
    }
  }

  /** Plays the clip named `name` (Idle / Walk / Run) with a short crossfade. */
  private play(name: string): void {
    if (this.current === name) return;
    const next = this.actions.get(name);
    if (!next) return;
    const prev = this.actions.get(this.current);
    next.reset();
    next.enabled = true;
    next.setEffectiveWeight(1);
    next.play();
    if (prev && prev !== next) prev.crossFadeTo(next, PLAYER.blend, false);
    this.current = name;
  }

  private buildRing(): void {
    const geo = new THREE.RingGeometry(0.55, 0.78, 28);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xff2a5f,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const ring = new THREE.Mesh(geo, mat);
    ring.position.y = 0.05;
    this.root.add(ring);
    this.ring = ring;
  }

  spawnAt(x: number, z: number, yaw = 0): void {
    this.pos.set(x, groundHeightAt(x, z), z);
    this.vel.set(0, 0);
    this.velY = 0;
    this.grounded = true;
    this.yaw = yaw;
    this.speed = 0;
    this.sync();
    this.play('Idle');
  }

  setVisible(v: boolean): void {
    this.visible = v;
    this.root.visible = v;
    this.applyWeapon();
  }

  /** Space on foot: a short hop so curbs and hoods feel traversable. */
  jump(): void {
    if (!this.grounded) return;
    this.grounded = false;
    this.velY = PLAYER.jumpSpeed;
    if (this.jumpAction) {
      this.jumpAction.reset();
      this.jumpAction.setEffectiveWeight(1);
      this.jumpAction.play();
    }
  }

  get airborne(): boolean {
    return !this.grounded;
  }

  update(dt: number, moveX: number, moveZ: number, run: boolean, colliders: ColliderWorld): void {
    const len = Math.hypot(moveX, moveZ);
    const targetSpeed = len > 0.01 ? (run ? PLAYER.runSpeed : PLAYER.walkSpeed) : 0;
    const desiredX = len > 0.01 ? (moveX / len) * targetSpeed : 0;
    const desiredZ = len > 0.01 ? (moveZ / len) * targetSpeed : 0;

    this.vel.x = damp(this.vel.x, desiredX, targetSpeed > 0 ? 11 : 14, dt);
    this.vel.y = damp(this.vel.y, desiredZ, targetSpeed > 0 ? 11 : 14, dt);

    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.y * dt;
    const bx = this.farBounds ? 900 : 112;
    const bz = this.farBounds ? 900 : 105;
    this.pos.x = clamp(this.pos.x, -bx, bx);
    this.pos.z = clamp(this.pos.z, -bz, bz);

    const hit = colliders.resolveCircle(this.pos.x, this.pos.z, PLAYER.radius);
    if (hit.hit) {
      this.pos.x = hit.x;
      this.pos.z = hit.z;
      const vn = this.vel.x * hit.nx + this.vel.y * hit.nz;
      if (vn < 0) {
        this.vel.x -= hit.nx * vn;
        this.vel.y -= hit.nz * vn;
      }
    }

    this.groundY = groundHeightAt(this.pos.x, this.pos.z);
    if (this.grounded) {
      this.pos.y = this.groundY;
    } else {
      this.velY -= PLAYER.gravity * dt;
      this.pos.y += this.velY * dt;
      if (this.pos.y <= this.groundY) {
        this.pos.y = this.groundY;
        this.velY = 0;
        this.grounded = true;
        this.bobPhase = 0;
      }
    }
    this.speed = Math.hypot(this.vel.x, this.vel.y);

    if (this.speed > 0.35) {
      const targetYaw = Math.atan2(this.vel.x, this.vel.y);
      this.yaw = dampAngle(this.yaw, targetYaw, 12, dt);
    }

    // Locomotion blend.
    if (this.speed < 0.25) this.play('Idle');
    else if (this.speed < PLAYER.walkSpeed + 0.9) this.play('Walk');
    else this.play('Run');

    this.bobPhase += dt * (this.speed > 0.3 ? 6.2 + this.speed * 0.5 : 2);
    const bob = Math.sin(this.bobPhase) * clamp(this.speed * 0.006, 0, 0.045);
    this.root.position.set(this.pos.x, this.pos.y + bob, this.pos.z);
    this.root.rotation.y = this.yaw;

    if (this.ring) {
      const s = 1 + Math.sin(this.bobPhase * 0.8) * 0.04;
      this.ring.scale.setScalar(s);
      this.ring.rotation.y = this.yaw + this.bobPhase * 0.12;
      const mat = this.ring.material;
      if (mat instanceof THREE.MeshBasicMaterial) {
        mat.opacity = 0.22 + clamp(this.speed / PLAYER.runSpeed, 0, 1) * 0.24;
      }
    }

    const wasAirborne = !this.grounded;
    this.mixer?.update(dt);
    if (wasAirborne && this.grounded) this.squash = 0.16;
    this.squash = Math.max(0, this.squash - dt);
    this.punchTime = Math.max(0, this.punchTime - dt);
    this.gunKick = Math.max(0, this.gunKick - dt);
    this.applyPose();
  }

  /**
   * Procedural bone poses were unreliable on this rig (the mixer rewrites some
   * bones and not others, so the offsets stacked and the character pirouetted).
   * The body now stays on the animation clips; punch/jump feedback comes from
   * root motion, camera kick and the weapon model instead.
   */
  private applyPose(): void {
    // Punch lunge: a short forward hop of the whole body.
    if (this.punchTime > 0) {
      const t = 1 - this.punchTime / 0.3;
      const lunge = Math.sin(Math.PI * Math.min(1, t)) * 0.22;
      this.root.position.x += Math.sin(this.yaw) * lunge;
      this.root.position.z += Math.cos(this.yaw) * lunge;
    }
    // Landing squash (scale only - cannot rotate anything).
    const squash = this.squash > 0 ? 1 - (this.squash / 0.16) * 0.1 : 1;
    this.root.scale.set(1 + (1 - squash) * 0.5, squash, 1 + (1 - squash) * 0.5);
  }

  /** Refresh the mesh transform after an external position correction. */
  syncVisual(): void {
    this.root.position.set(this.pos.x, this.pos.y, this.pos.z);
    this.root.rotation.y = this.yaw;
  }

  /** Drop the character next to a car door, facing outward. */
  placeBeside(x: number, z: number, yaw: number): void {
    this.pos.set(x, groundHeightAt(x, z), z);
    this.vel.set(0, 0);
    this.velY = 0;
    this.grounded = true;
    this.yaw = yaw;
    this.speed = 0;
    this.sync();
  }

  private sync(): void {
    this.root.position.copy(this.pos);
    this.root.rotation.y = this.yaw;
  }

  destroy(): void {
    this.mixer?.stopAllAction();
  }
}

export function playerFacing(yaw: number): THREE.Vector2 {
  return new THREE.Vector2(Math.sin(yaw), Math.cos(yaw));
}

export { wrapAngle };
