import * as THREE from 'three';

/**
 * Procedural animation clips, baked as real AnimationClips and played additively.
 * Bone offsets applied per frame used to stack (the mixer rewrites some bones and
 * not others), which made the character pirouette; clips are absolute keyframes,
 * so the mixer owns the bone values again.
 *
 * Poses are solved top-down: each bone is aimed, the matrix world is refreshed,
 * and only then is the child aimed - otherwise a forearm's rotation would be
 * computed against the pre-posed upper arm.
 */

interface BoneRef {
  bone: THREE.Bone;
  /** The bone's own axis expressed in its local space (varies per bone). */
  bindAxis: THREE.Vector3;
  bindLocal: THREE.Quaternion;
}

type Step =
  | { kind: 'aim'; ref: BoneRef; dir: THREE.Vector3 }
  | { kind: 'twist'; ref: BoneRef; angle: number };

function boneRef(bone: THREE.Bone): BoneRef {
  const bindLocal = bone.quaternion.clone();
  const bindDir = new THREE.Vector3(0, 1, 0);
  const child = bone.children.find((c) => c instanceof THREE.Bone) as THREE.Bone | undefined;
  if (child) {
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    bone.getWorldPosition(a);
    child.getWorldPosition(b);
    const dir = b.sub(a);
    if (dir.lengthSq() > 1e-6) bindDir.copy(dir.normalize());
  }
  // Convert the world direction into the bone's own space: bone local axes are
  // arbitrary in Mixamo rigs, so aiming must start from the local axis.
  const bindWorld = bone.getWorldQuaternion(new THREE.Quaternion());
  const bindAxis = bindDir.applyQuaternion(bindWorld.invert()).normalize();
  return { bone, bindAxis, bindLocal };
}

/** Local quaternion that points the bone along `dir` (model space). */
function aimLocal(ref: BoneRef, dir: THREE.Vector3): THREE.Quaternion {
  const parent = ref.bone.parent;
  if (!parent) return ref.bindLocal.clone();
  const worldQuat = ref.bone.getWorldQuaternion(new THREE.Quaternion());
  const worldDir = ref.bindAxis.clone().applyQuaternion(worldQuat).normalize();
  const swing = new THREE.Quaternion().setFromUnitVectors(worldDir, dir.clone().normalize());
  const newWorld = swing.multiply(worldQuat);
  const parentWorld = parent.getWorldQuaternion(new THREE.Quaternion());
  return parentWorld.invert().multiply(newWorld);
}

/** Local quaternion rotating the bone about the model's Y axis. */
function twistLocal(ref: BoneRef, angle: number): THREE.Quaternion {
  const parent = ref.bone.parent;
  if (!parent) return ref.bindLocal.clone();
  const parentWorld = parent.getWorldQuaternion(new THREE.Quaternion()).invert();
  const axis = new THREE.Vector3(0, 1, 0).applyQuaternion(parentWorld).normalize();
  return new THREE.Quaternion().setFromAxisAngle(axis, angle).multiply(ref.bindLocal);
}

export interface AimClips {
  aimPistol: THREE.AnimationClip;
  aimRifle: THREE.AnimationClip;
  punch: THREE.AnimationClip;
  jump: THREE.AnimationClip;
}

export function buildCharacterClips(model: THREE.Object3D, bones: Map<string, THREE.Bone>): AimClips {
  model.updateMatrixWorld(true);

  const get = (suffix: string): BoneRef | null => {
    const bone = bones.get(suffix);
    return bone ? boneRef(bone) : null;
  };

  const armR = get('RightArm');
  const foreR = get('RightForeArm');
  const armL = get('LeftArm');
  const foreL = get('LeftForeArm');
  const spine = get('Spine2');
  const upLegL = get('LeftUpLeg');
  const legL = get('LeftLeg');
  const upLegR = get('RightUpLeg');
  const legR = get('RightLeg');

  /** Pose one keyframe (empty steps = rest) and return every involved bone. */
  const poseKeyframe = (
    steps: Step[],
    allRefs: (BoneRef | null)[],
  ): Map<THREE.Bone, THREE.Quaternion> => {
    const out = new Map<THREE.Bone, THREE.Quaternion>();
    for (const ref of allRefs) {
      if (!ref) continue;
      ref.bone.quaternion.copy(ref.bindLocal);
      out.set(ref.bone, ref.bindLocal.clone());
    }
    model.updateMatrixWorld(true);
    for (const step of steps) {
      const q =
        step.kind === 'aim' ? aimLocal(step.ref, step.dir) : twistLocal(step.ref, step.angle);
      step.ref.bone.quaternion.copy(q);
      model.updateMatrixWorld(true);
      out.set(step.ref.bone, q.clone());
    }
    return out;
  };

  const build = (
    name: string,
    times: number[],
    keyframes: Step[][],
    allRefs: (BoneRef | null)[],
  ): THREE.AnimationClip => {
    const perKey = keyframes.map((steps) => poseKeyframe(steps, allRefs));
    const tracks: THREE.QuaternionKeyframeTrack[] = [];
    for (const ref of allRefs) {
      if (!ref) continue;
      const values: number[] = [];
      for (const key of perKey) {
        const q = key.get(ref.bone) ?? ref.bindLocal;
        values.push(q.x, q.y, q.z, q.w);
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(ref.bone.name + '.quaternion', times, values));
    }
    model.updateMatrixWorld(true);
    return new THREE.AnimationClip(name, times[times.length - 1] ?? 0.1, tracks);
  };

  // Pistol: one-handed, right arm forward and slightly inward.
  const pistolSteps: Step[] = [];
  if (spine) pistolSteps.push({ kind: 'twist', ref: spine, angle: -0.12 });
  if (armR) pistolSteps.push({ kind: 'aim', ref: armR, dir: new THREE.Vector3(-0.2, -0.34, 0.92).normalize() });
  if (foreR) pistolSteps.push({ kind: 'aim', ref: foreR, dir: new THREE.Vector3(0.04, 0.08, 1).normalize() });

  // Rifle: both hands forward, left hand supporting under the barrel (no crossing).
  const rifleSteps: Step[] = [];
  if (spine) rifleSteps.push({ kind: 'twist', ref: spine, angle: -0.1 });
  if (armR) rifleSteps.push({ kind: 'aim', ref: armR, dir: new THREE.Vector3(-0.18, -0.32, 0.93).normalize() });
  if (foreR) rifleSteps.push({ kind: 'aim', ref: foreR, dir: new THREE.Vector3(0.06, 0.06, 1).normalize() });
  if (armL) rifleSteps.push({ kind: 'aim', ref: armL, dir: new THREE.Vector3(0.26, -0.45, 0.85).normalize() });
  if (foreL) rifleSteps.push({ kind: 'aim', ref: foreL, dir: new THREE.Vector3(-0.18, 0.08, 0.98).normalize() });

  const punchSteps: Step[] = [];
  if (spine) punchSteps.push({ kind: 'twist', ref: spine, angle: -0.16 });
  if (armR) punchSteps.push({ kind: 'aim', ref: armR, dir: new THREE.Vector3(-0.06, -0.04, 1).normalize() });
  if (foreR) punchSteps.push({ kind: 'aim', ref: foreR, dir: new THREE.Vector3(0.0, 0.02, 1).normalize() });

  const jumpSteps: Step[] = [];
  if (upLegL) jumpSteps.push({ kind: 'aim', ref: upLegL, dir: new THREE.Vector3(0, -0.72, 0.66).normalize() });
  if (legL) jumpSteps.push({ kind: 'aim', ref: legL, dir: new THREE.Vector3(0, -0.42, 0.9).normalize() });
  if (upLegR) jumpSteps.push({ kind: 'aim', ref: upLegR, dir: new THREE.Vector3(0, -0.78, 0.58).normalize() });
  if (legR) jumpSteps.push({ kind: 'aim', ref: legR, dir: new THREE.Vector3(0, -0.5, 0.86).normalize() });
  if (armR) jumpSteps.push({ kind: 'aim', ref: armR, dir: new THREE.Vector3(-0.5, 0.55, 0.66).normalize() });
  if (armL) jumpSteps.push({ kind: 'aim', ref: armL, dir: new THREE.Vector3(-0.5, 0.55, 0.66).normalize() });

  const aimPistol = build('AimPistol', [0, 0.18], [[], pistolSteps], [spine, armR, foreR]);
  const aimRifle = build('AimRifle', [0, 0.18], [[], rifleSteps], [spine, armR, foreR, armL, foreL]);
  const punch = build('Punch', [0, 0.09, 0.18, 0.36], [[], punchSteps, punchSteps, []], [spine, armR, foreR]);
  const jump = build('Jump', [0, 0.16, 0.4, 0.62], [[], jumpSteps, jumpSteps, []], [
    upLegL,
    legL,
    upLegR,
    legR,
    armR,
    armL,
  ]);

  return { aimPistol, aimRifle, punch, jump };
}
