import * as T from 'three';
import type { Equipment } from '../gameplay/Combat';

const UP = new T.Vector3(0, 1, 0);
const GRIP_TILT_RAD = 0.24;

type CurlMode = 'fist' | 'trigger' | 'support';

function makeGunMaterial(color: number, roughness = 0.42, metalness = 0.48) {
  return new T.MeshStandardMaterial({ color, roughness, metalness });
}

function buildWeaponMesh(long: boolean): {
  group: T.Group;
  supportAnchor: T.Object3D;
} {
  const group = new T.Group();
  const bodyShape = new T.Shape();
  const outline = long
    ? [
        [-0.185, 0.02],
        [-0.03, 0.038],
        [0.01, 0.052],
        [0.33, 0.052],
        [0.34, 0.004],
        [0.15, -0.012],
        [0.165, -0.125],
        [0.11, -0.13],
        [0.095, -0.012],
        [0.022, -0.012],
        [0.008, -0.108],
        [-0.042, -0.112],
        [-0.028, -0.015],
        [-0.12, -0.038],
        [-0.19, -0.064],
      ]
    : [
        [-0.032, 0.024],
        [-0.022, 0.048],
        [0.195, 0.048],
        [0.20, 0.01],
        [0.06, 0.004],
        [0.055, -0.024],
        [0.022, -0.024],
        [0.008, -0.105],
        [-0.042, -0.108],
        [-0.024, -0.006],
      ];
  bodyShape.moveTo(outline[0]![0]!, outline[0]![1]!);
  for (let i = 1; i < outline.length; i++) {
    bodyShape.lineTo(outline[i]![0]!, outline[i]![1]!);
  }
  bodyShape.closePath();

  const depth = long ? 0.038 : 0.03;
  const geom = new T.ExtrudeGeometry(bodyShape, {
    depth,
    bevelSize: 0.004,
    bevelThickness: 0.004,
    bevelSegments: 2,
  });
  geom.translate(0, 0, -depth * 0.5);
  // Map 2D +X -> +Z (muzzle forward), +Y -> +Y (top), extrude Z -> -X
  geom.rotateY(-Math.PI / 2);

  const primary = makeGunMaterial(long ? 0x1e2c3a : 0x252a34, 0.45, 0.55);
  const accent = makeGunMaterial(long ? 0x3b4d5e : 0x8f7a58, 0.35, 0.72);
  const body = new T.Mesh(geom, [primary, accent]);
  body.castShadow = true;
  group.add(body);

  // Cylindrical barrel & muzzle detail along +Z
  const barrelLen = long ? 0.16 : 0.025;
  const barrel = new T.Mesh(
    new T.CylinderGeometry(long ? 0.011 : 0.009, long ? 0.011 : 0.009, barrelLen, 10),
    accent,
  );
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.028, long ? 0.33 + barrelLen * 0.5 : 0.2 + barrelLen * 0.5);
  barrel.castShadow = true;
  group.add(barrel);

  // Subtle grip scale panels
  const grip = new T.Mesh(
    new T.BoxGeometry(depth + 0.006, 0.075, 0.038),
    makeGunMaterial(0x16181e, 0.82, 0.08),
  );
  grip.position.set(0, -0.06, -0.015);
  grip.rotation.x = 0.2;
  group.add(grip);

  const supportAnchor = new T.Object3D();
  if (long) {
    // Fore-end handguard underneath barrel in front of magazine
    supportAnchor.position.set(0.01, -0.012, 0.235);
  } else {
    // Support hand cups the front/left of the pistol grip
    supportAnchor.position.set(0.024, -0.052, 0.018);
  }
  group.add(supportAnchor);

  return { group, supportAnchor };
}

export class ActionPose {
  private readonly bones = new Map<string, T.Bone>();
  private readonly saved = new Map<T.Bone, T.Quaternion>();
  private applied = false;

  private readonly gearHolder?: T.Group;
  private readonly rifleGroup?: T.Group;
  private readonly pistolGroup?: T.Group;
  private readonly rifleSupport?: T.Object3D;
  private readonly pistolSupport?: T.Object3D;
  private readonly qWeaponInHand = new T.Quaternion();
  private readonly qWeaponInHandInv = new T.Quaternion();

  private readonly qParent = new T.Quaternion();
  private readonly qWorld = new T.Quaternion();
  private readonly qLocal = new T.Quaternion();
  private readonly qEuler = new T.Quaternion();
  private readonly euler = new T.Euler();
  private readonly mBasis = new T.Matrix4();

  private readonly vForward = new T.Vector3();
  private readonly vRight = new T.Vector3();
  private readonly vShoulder = new T.Vector3();
  private readonly vElbow0 = new T.Vector3();
  private readonly vHand0 = new T.Vector3();
  private readonly vTarget = new T.Vector3();
  private readonly vPole = new T.Vector3();
  private readonly vElbow = new T.Vector3();
  private readonly vToTarget = new T.Vector3();
  private readonly vBend = new T.Vector3();
  private readonly vUpperDir = new T.Vector3();
  private readonly vForeDir = new T.Vector3();
  private readonly vX = new T.Vector3();
  private readonly vY = new T.Vector3();
  private readonly vZ = new T.Vector3();
  private readonly vWeaponLeft = new T.Vector3();
  private readonly vWeaponUp = new T.Vector3();
  private readonly vWeaponFwd = new T.Vector3();
  private readonly vKnuckle = new T.Vector3();
  private readonly vPalm = new T.Vector3();
  private readonly vScale = new T.Vector3();

  constructor(private readonly root: T.Object3D, equipped = false) {
    root.traverse((o) => {
      if (o instanceof T.Bone) {
        this.bones.set(o.name.replace(/^mixamorig:?/, ''), o);
      }
    });

    if (equipped) {
      const rightHand = this.bones.get('RightHand');
      if (rightHand) {
        // Inside RightHand: +Y = wrist->knuckles, +Z = out of palm, +X = thumb side (up).
        // Map weapon (+X_w=left, +Y_w=top, +Z_w=muzzle) into RightHand with a natural grip tilt.
        const barrelInHand = new T.Vector3(
          Math.sin(GRIP_TILT_RAD),
          Math.cos(GRIP_TILT_RAD),
          0,
        ).normalize();
        const topInHand = new T.Vector3(
          Math.cos(GRIP_TILT_RAD),
          -Math.sin(GRIP_TILT_RAD),
          0,
        ).normalize();
        const leftInHand = new T.Vector3(0, 0, 1);
        this.mBasis.makeBasis(leftInHand, topInHand, barrelInHand);
        this.qWeaponInHand.setFromRotationMatrix(this.mBasis);
        this.qWeaponInHandInv.copy(this.qWeaponInHand).invert();

        this.gearHolder = new T.Group();
        this.gearHolder.name = 'WeaponGearHolder';
        this.gearHolder.quaternion.copy(this.qWeaponInHand);

        const rifle = buildWeaponMesh(true);
        const pistol = buildWeaponMesh(false);
        this.rifleGroup = rifle.group;
        this.rifleSupport = rifle.supportAnchor;
        this.pistolGroup = pistol.group;
        this.pistolSupport = pistol.supportAnchor;
        this.rifleGroup.visible = false;
        this.pistolGroup.visible = false;

        this.gearHolder.add(this.rifleGroup, this.pistolGroup);
        rightHand.add(this.gearHolder);
      }
    }
  }

  restore(): void {
    if (!this.applied) return;
    this.applied = false;
    this.saved.forEach((q, bone) => bone.quaternion.copy(q));
    this.saved.clear();
  }

  private save(bone: T.Bone): void {
    if (!this.saved.has(bone)) {
      this.saved.set(bone, bone.quaternion.clone());
    }
  }

  private rotate(name: string, x: number, y = 0, z = 0): void {
    const bone = this.bones.get(name);
    if (!bone) return;
    this.save(bone);
    bone.rotateX(x);
    if (y) bone.rotateY(y);
    if (z) bone.rotateZ(z);
  }

  private setBoneWorldBasis(
    bone: T.Bone,
    xAxis: T.Vector3,
    yAxis: T.Vector3,
    zAxis: T.Vector3,
    weight = 1,
  ): void {
    if (!bone.parent || weight <= 0.001) return;
    this.save(bone);
    this.mBasis.makeBasis(xAxis, yAxis, zAxis);
    this.qWorld.setFromRotationMatrix(this.mBasis);
    bone.parent.getWorldQuaternion(this.qParent).invert();
    this.qLocal.copy(this.qParent).multiply(this.qWorld);
    if (weight >= 0.999) {
      bone.quaternion.copy(this.qLocal);
    } else {
      bone.quaternion.slerp(this.qLocal, weight);
    }
  }

  private setBoneWorldQuaternion(bone: T.Bone, worldQuat: T.Quaternion, weight = 1): void {
    if (!bone.parent || weight <= 0.001) return;
    this.save(bone);
    bone.parent.getWorldQuaternion(this.qParent).invert();
    this.qLocal.copy(this.qParent).multiply(worldQuat);
    if (weight >= 0.999) {
      bone.quaternion.copy(this.qLocal);
    } else {
      bone.quaternion.slerp(this.qLocal, weight);
    }
  }

  /**
   * 2-bone analytical IK with explicit pole vector and exact hinge-plane basis.
   * Zero arbitrary roll around bone axis.
   */
  private solveArmIK(
    side: 'Right' | 'Left',
    targetPos: T.Vector3,
    polePos: T.Vector3,
    weight: number,
  ): void {
    if (weight <= 0.001) return;
    const upper = this.bones.get(`${side}Arm`);
    const fore = this.bones.get(`${side}ForeArm`);
    const hand = this.bones.get(`${side}Hand`);
    if (!upper || !fore || !hand) return;

    upper.getWorldPosition(this.vShoulder);
    fore.getWorldPosition(this.vElbow0);
    hand.getWorldPosition(this.vHand0);

    const len1 = this.vShoulder.distanceTo(this.vElbow0);
    const len2 = this.vElbow0.distanceTo(this.vHand0);
    if (len1 < 0.05 || len2 < 0.05) return;

    this.vToTarget.subVectors(targetPos, this.vShoulder);
    const rawDist = this.vToTarget.length();
    const minDist = Math.abs(len1 - len2) + 0.025;
    const maxDist = len1 + len2 - 0.015;
    const dist = T.MathUtils.clamp(rawDist, minDist, maxDist);

    if (rawDist < 1e-4) {
      this.vToTarget.set(0, 0, 1);
    } else {
      this.vToTarget.divideScalar(rawDist);
    }

    // Clamp target inside reachable sphere so forearm aims cleanly at reachable wrist point
    this.vTarget.copy(this.vShoulder).addScaledVector(this.vToTarget, dist);

    // Pole direction perpendicular to shoulder->target
    this.vBend.subVectors(polePos, this.vShoulder);
    this.vBend.addScaledVector(this.vToTarget, -this.vBend.dot(this.vToTarget));
    if (this.vBend.lengthSq() < 1e-6) {
      this.vBend.set(0, -1, 0);
    } else {
      this.vBend.normalize();
    }

    const cosA = T.MathUtils.clamp(
      (len1 * len1 + dist * dist - len2 * len2) / (2 * len1 * dist),
      -1,
      1,
    );
    const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
    this.vElbow
      .copy(this.vShoulder)
      .addScaledVector(this.vToTarget, len1 * cosA)
      .addScaledVector(this.vBend, len1 * sinA);

    this.vUpperDir.subVectors(this.vElbow, this.vShoulder).normalize();
    this.vForeDir.subVectors(this.vTarget, this.vElbow).normalize();

    // RightArm local +Z is cross(foreDir, upperDir); LeftArm local +Z is cross(upperDir, foreDir).
    if (side === 'Right') {
      this.vZ.crossVectors(this.vForeDir, this.vUpperDir);
    } else {
      this.vZ.crossVectors(this.vUpperDir, this.vForeDir);
    }
    if (this.vZ.lengthSq() < 1e-6) {
      this.vZ.set(0, -1, 0);
    } else {
      this.vZ.normalize();
    }

    this.vY.copy(this.vUpperDir);
    this.vX.crossVectors(this.vY, this.vZ).normalize();
    this.vZ.crossVectors(this.vX, this.vY).normalize();
    this.setBoneWorldBasis(upper, this.vX, this.vY, this.vZ, weight);
    upper.updateMatrixWorld(true);

    this.vY.copy(this.vForeDir);
    this.vX.crossVectors(this.vY, this.vZ).normalize();
    this.vZ.crossVectors(this.vX, this.vY).normalize();
    this.setBoneWorldBasis(fore, this.vX, this.vY, this.vZ, weight);
    fore.updateMatrixWorld(true);
  }

  /** Orient a hand so local +Y points along knuckles and local +Z faces out of palm. */
  private orientHand(
    side: 'Right' | 'Left',
    knuckleDir: T.Vector3,
    palmDir: T.Vector3,
    weight = 1,
  ): void {
    const hand = this.bones.get(`${side}Hand`);
    if (!hand) return;
    this.vY.copy(knuckleDir).normalize();
    this.vZ.copy(palmDir).addScaledVector(this.vY, -palmDir.dot(this.vY));
    if (this.vZ.lengthSq() < 1e-6) {
      this.vZ.set(0, -1, 0);
    } else {
      this.vZ.normalize();
    }
    this.vX.crossVectors(this.vY, this.vZ).normalize();
    this.setBoneWorldBasis(hand, this.vX, this.vY, this.vZ, weight);
    hand.updateMatrixWorld(true);
  }

  /**
   * Directly set finger bone local rotations (overriding Idle/Walk/Run open-hand tracks)
   * so fists and weapon grips are tightly closed.
   */
  private setFingerPose(side: 'Right' | 'Left', mode: CurlMode, weight: number): void {
    if (weight <= 0.01) return;
    const prefix = `${side}Hand`;
    const sign = side === 'Right' ? 1 : -1;

    const curlAngles =
      mode === 'fist'
        ? [1.45, 1.65, 1.25]
        : mode === 'trigger'
          ? [1.28, 1.5, 1.12]
          : [1.14, 1.36, 0.98];

    for (const finger of ['Index', 'Middle', 'Ring', 'Pinky'] as const) {
      const isTriggerFinger = mode === 'trigger' && finger === 'Index';
      for (let i = 0; i < 3; i++) {
        const bone = this.bones.get(`${prefix}${finger}${i + 1}`);
        if (!bone) continue;
        this.save(bone);
        const angle = isTriggerFinger
          ? [0.68, 1.05, 0.85][i]!
          : curlAngles[i]!;
        this.euler.set(angle, 0, 0, 'XYZ');
        this.qEuler.setFromEuler(this.euler);
        if (weight >= 0.999) {
          bone.quaternion.copy(this.qEuler);
        } else {
          bone.quaternion.slerp(this.qEuler, weight);
        }
      }
    }

    // Thumb folds tightly across the index/middle knuckles in fist/grip modes
    const thumb1 = this.bones.get(`${prefix}Thumb1`);
    if (thumb1) {
      this.save(thumb1);
      if (mode === 'support') {
        this.euler.set(0.32, -0.22 * sign, 0.18 * sign, 'XYZ');
      } else {
        this.euler.set(0.45, -0.35 * sign, 0.35 * sign, 'XYZ');
      }
      this.qEuler.setFromEuler(this.euler);
      if (weight >= 0.999) thumb1.quaternion.copy(this.qEuler);
      else thumb1.quaternion.slerp(this.qEuler, weight);
    }

    const thumb2 = this.bones.get(`${prefix}Thumb2`);
    if (thumb2) {
      this.save(thumb2);
      this.euler.set(mode === 'support' ? 0.34 : 0.28, 0, (mode === 'support' ? 0.36 : 0.65) * sign, 'XYZ');
      this.qEuler.setFromEuler(this.euler);
      if (weight >= 0.999) thumb2.quaternion.copy(this.qEuler);
      else thumb2.quaternion.slerp(this.qEuler, weight);
    }

    const thumb3 = this.bones.get(`${prefix}Thumb3`);
    if (thumb3) {
      this.save(thumb3);
      this.euler.set(mode === 'support' ? 0.24 : 0.18, 0, (mode === 'support' ? 0.28 : 0.55) * sign, 'XYZ');
      this.qEuler.setFromEuler(this.euler);
      if (weight >= 0.999) thumb3.quaternion.copy(this.qEuler);
      else thumb3.quaternion.slerp(this.qEuler, weight);
    }
  }

  private updateGearScale(): void {
    const rightHand = this.bones.get('RightHand');
    if (!rightHand || !this.gearHolder) return;
    rightHand.getWorldScale(this.vScale);
    const inv = this.vScale.x > 1e-4 ? 1 / this.vScale.x : 1;
    this.gearHolder.scale.setScalar(inv);
  }

  /**
   * Two-handed rifle or pistol ready/aim pose:
   * - Bladed shooter torso
   * - Weapon held at chest/shoulder height, muzzle strictly forward
   * - Both elbows clearly bent (never straight double-arm reach)
   * - Left hand grips fore-end (rifle) or cups pistol grip (pistol)
   */
  private poseGun(
    item: 'rifle' | 'pistol',
    swing: number,
    forward: T.Vector3,
    charRight: T.Vector3,
  ): void {
    const rifle = item === 'rifle';
    const recoil = Math.sin(Math.PI * T.MathUtils.clamp(swing, 0, 1));

    // Slight bladed shooter twist (RightShoulder back, LeftShoulder forward)
    this.rotate('Spine', rifle ? 0.05 : 0.03, rifle ? -0.1 : -0.06, 0);
    this.rotate('Spine1', 0.02, rifle ? -0.1 : -0.05, 0);
    this.rotate('Spine2', 0.02 - recoil * 0.03, rifle ? -0.14 : -0.08, 0);
    this.rotate('Head', -0.04, rifle ? 0.24 : 0.14, 0);
    this.root.updateMatrixWorld(true);

    const rightArm = this.bones.get('RightArm');
    const rightHand = this.bones.get('RightHand');
    const leftArm = this.bones.get('LeftArm');
    if (!rightArm || !rightHand || !leftArm) return;

    // 1. Place RightHand well inside 0.49 m reach so right elbow is naturally bent
    rightArm.getWorldPosition(this.vShoulder);
    this.vTarget
      .copy(this.vShoulder)
      .addScaledVector(forward, (rifle ? 0.315 : 0.36) - recoil * 0.035)
      .addScaledVector(charRight, rifle ? -0.095 : -0.115)
      .addScaledVector(UP, (rifle ? -0.11 : -0.07) + recoil * 0.025);

    this.vPole
      .copy(this.vShoulder)
      .addScaledVector(forward, 0.08)
      .addScaledVector(charRight, 0.34)
      .addScaledVector(UP, -0.34);

    this.solveArmIK('Right', this.vTarget, this.vPole, 1);

    // 2. Orient RightHand so weapon points straight forward and upright (+UP)
    this.vWeaponFwd
      .copy(forward)
      .addScaledVector(UP, recoil * (rifle ? 0.06 : 0.12))
      .normalize();
    this.vWeaponUp.copy(UP).addScaledVector(this.vWeaponFwd, -UP.dot(this.vWeaponFwd)).normalize();
    // Character left = cross(UP, forward) -> weapon +X
    this.vWeaponLeft.crossVectors(this.vWeaponUp, this.vWeaponFwd).normalize();

    this.mBasis.makeBasis(this.vWeaponLeft, this.vWeaponUp, this.vWeaponFwd);
    this.qWorld.setFromRotationMatrix(this.mBasis).multiply(this.qWeaponInHandInv);
    this.setBoneWorldQuaternion(rightHand, this.qWorld, 1);
    this.setFingerPose('Right', 'trigger', 1);
    rightHand.updateMatrixWorld(true);
    this.updateGearScale();
    rightHand.updateMatrixWorld(true);

    // 3. Place LeftHand at exact updated world anchor on fore-end / pistol grip
    const anchor = rifle ? this.rifleSupport : this.pistolSupport;
    if (anchor) {
      anchor.getWorldPosition(this.vTarget);
    } else {
      rightHand.getWorldPosition(this.vTarget).addScaledVector(forward, rifle ? 0.22 : 0.02);
    }

    leftArm.getWorldPosition(this.vShoulder);
    this.vPole
      .copy(this.vShoulder)
      .addScaledVector(forward, 0.14)
      .addScaledVector(charRight, -0.3)
      .addScaledVector(UP, -0.34);

    this.solveArmIK('Left', this.vTarget, this.vPole, 1);

    if (rifle) {
      // Left hand cradles fore-end from underneath/left: knuckles wrap right/up, palm faces up/right
      this.vKnuckle
        .copy(forward)
        .multiplyScalar(0.45)
        .addScaledVector(charRight, 0.85)
        .addScaledVector(UP, 0.25)
        .normalize();
      this.vPalm
        .copy(UP)
        .multiplyScalar(0.75)
        .addScaledVector(charRight, 0.65)
        .normalize();
      this.orientHand('Left', this.vKnuckle, this.vPalm, 1);
      this.setFingerPose('Left', 'support', 1);
    } else {
      // Left hand cups right hand grip: knuckles wrap toward right, palm faces right/back
      this.vKnuckle
        .copy(forward)
        .multiplyScalar(0.35)
        .addScaledVector(charRight, 0.92)
        .addScaledVector(UP, -0.1)
        .normalize();
      this.vPalm
        .copy(charRight)
        .multiplyScalar(0.85)
        .addScaledVector(forward, -0.52)
        .normalize();
      this.orientHand('Left', this.vKnuckle, this.vPalm, 1);
      this.setFingerPose('Left', 'support', 1);
    }
  }

  /**
   * Unarmed punch pose:
   * - Smooth fast snap extension + chest-height cross + smooth retraction
   * - Natural torso twist into the punch, head looking forward
   * - Opposite fist guards near the chest/chin with elbow tucked
   * - Real closed fists on both hands, zero upward waving
   */
  private posePunch(swing: number, forward: T.Vector3, charRight: T.Vector3): void {
    if (swing <= 0.005) return;
    // swing runs 1 -> 0 over the punch duration
    const phase = 1 - T.MathUtils.clamp(swing, 0, 1);
    // Quick snap to full extension around phase ~0.25, hold cleanly, retract smoothly to 0 at phase=1
    const extend =
      phase < 0.25
        ? Math.sin((phase / 0.25) * (Math.PI * 0.5))
        : phase < 0.55
          ? 1
          : Math.cos(((phase - 0.55) / 0.45) * (Math.PI * 0.5));
    const blend = Math.min(1, extend * 1.5);
    const fistBlend = Math.min(1, blend * 2.2);
    if (blend <= 0.01) return;

    // Twist torso strongly into the right cross (left shoulder back, right shoulder forward)
    this.rotate('Spine', 0.08 * blend, 0.18 * extend, 0);
    this.rotate('Spine1', 0.04 * blend, 0.18 * extend, 0);
    this.rotate('Spine2', 0.04 * blend, 0.26 * extend, -0.06 * extend);
    this.rotate('Head', -0.03 * blend, -0.44 * extend, 0);
    this.root.updateMatrixWorld(true);

    const rightArm = this.bones.get('RightArm');
    const leftArm = this.bones.get('LeftArm');
    if (!rightArm || !leftArm) return;

    // 1. Punching right arm extends straight forward at chest/chin level (never upward!)
    rightArm.getWorldPosition(this.vShoulder);
    this.vTarget
      .copy(this.vShoulder)
      .addScaledVector(forward, 0.16 + 0.29 * extend)
      .addScaledVector(charRight, -0.09 * extend)
      .addScaledVector(UP, -0.01 - 0.03 * (1 - extend));

    this.vPole
      .copy(this.vShoulder)
      .addScaledVector(forward, 0.05)
      .addScaledVector(charRight, 0.3)
      .addScaledVector(UP, -0.14);

    this.solveArmIK('Right', this.vTarget, this.vPole, blend);

    // Right fist: knuckles forward, palm down (pronated cross)
    this.vKnuckle.copy(forward).addScaledVector(charRight, -0.1).normalize();
    this.vPalm.set(0, -1, 0).addScaledVector(charRight, -0.22).normalize();
    this.orientHand('Right', this.vKnuckle, this.vPalm, blend);
    this.setFingerPose('Right', 'fist', fistBlend);

    // 2. Guarding left arm tucks near chest/cheek with elbow tight against ribs
    leftArm.getWorldPosition(this.vShoulder);
    this.vTarget
      .copy(this.vShoulder)
      .addScaledVector(forward, 0.21)
      .addScaledVector(charRight, 0.09)
      .addScaledVector(UP, 0.01);

    this.vPole
      .copy(this.vShoulder)
      .addScaledVector(forward, 0.04)
      .addScaledVector(charRight, -0.22)
      .addScaledVector(UP, -0.34);

    this.solveArmIK('Left', this.vTarget, this.vPole, blend);

    // Left guard fist: knuckles up-forward, palm facing inward toward face/chest
    this.vKnuckle.copy(UP).multiplyScalar(0.86).addScaledVector(forward, 0.5).normalize();
    this.vPalm.copy(charRight).multiplyScalar(0.88).addScaledVector(forward, -0.45).normalize();
    this.orientHand('Left', this.vKnuckle, this.vPalm, blend);
    this.setFingerPose('Left', 'fist', fistBlend);
  }

  apply(
    hit: number,
    fall = 0,
    jump = 0,
    land = 0,
    swing = 0,
    item: Equipment = 'fists',
  ): void {
    this.applied = true;
    this.saved.clear();

    this.rotate('Spine', 0.38 * land - 0.32 * hit + 0.35 * fall + 0.16 * jump, 0, 0.2 * hit);
    this.rotate('Head', -0.25 * hit + 0.28 * fall);
    this.rotate('RightUpLeg', -0.82 * jump - 0.32 * land - 0.48 * fall);
    this.rotate('LeftUpLeg', -0.28 * jump - 0.32 * land);
    this.rotate('LeftLeg', 0.85 * jump + 0.64 * land);
    this.rotate('RightLeg', 0.58 * jump + 0.64 * land + 0.75 * fall);
    if (item === 'fists' && swing <= 0.005) {
      this.rotate('LeftArm', -0.46 * jump, 0, 0.3 * hit);
    }

    if (!this.gearHolder) return;
    if (this.rifleGroup) this.rifleGroup.visible = item === 'rifle';
    if (this.pistolGroup) this.pistolGroup.visible = item === 'pistol';

    this.root.updateMatrixWorld(true);
    this.root.getWorldQuaternion(this.qWorld);
    this.vForward.set(0, 0, 1).applyQuaternion(this.qWorld).setY(0).normalize();
    // Root facing +Z => character's RIGHT is -X, character's LEFT is +X.
    this.vRight.set(-1, 0, 0).applyQuaternion(this.qWorld).setY(0).normalize();

    if (item === 'rifle' || item === 'pistol') {
      this.poseGun(item, swing, this.vForward, this.vRight);
    } else {
      this.posePunch(swing, this.vForward, this.vRight);
    }
  }
}
