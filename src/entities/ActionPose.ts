import * as T from 'three';
import type { Equipment } from '../gameplay/Combat';

function prop(long: boolean) {
  const shape = new T.Shape();
  const outline = long
    ? [[-.29,.06],[-.17,.1],[.3,.1],[.43,.05],[.27,-.01],[.19,-.12],[.12,-.11],[.11,0],[0,0],[-.04,-.13],[-.1,-.12],[-.07,0],[-.29,-.05]]
    : [[-.07,.08],[.19,.08],[.22,.04],[.19,.01],[.045,0],[0,-.12],[-.065,-.11],[-.035,.01]];
  for (const [x,y] of outline) shape.lineTo(x!,y!);
  shape.closePath();
  const geometry = new T.ExtrudeGeometry(shape, { depth:.044, bevelSize:.006, bevelThickness:.006, bevelSegments:2 });
  geometry.translate(0,0,-.022);
  geometry.rotateY(-Math.PI/2);
  const mesh = new T.Mesh(geometry, [
    new T.MeshStandardMaterial({color: long ? 0x264960 : 0x632c50}),
    new T.MeshStandardMaterial({color:0xf5b558, metalness:.55}),
  ]);
  mesh.castShadow = true;
  return mesh;
}

export class ActionPose {
  private bones = new Map<string, T.Bone>();
  private applied = false;
  private saved = new Map<T.Bone,T.Quaternion>();
  private gear?: T.Mesh[];

  constructor(private root: T.Object3D, equipped = false) {
    root.traverse(o => {
      if (o instanceof T.Bone) this.bones.set(o.name.replace(/^mixamorig:?/,''),o);
    });
    if (equipped) {
      this.gear = [prop(true),prop(false)];
      for (const mesh of this.gear) {
        mesh.visible = false;
        this.bones.get('RightHand')?.add(mesh);
      }
    }
  }

  restore() {
    if (!this.applied) return;
    this.applied = false;
    this.saved.forEach((q,b) => b.quaternion.copy(q));
  }

  apply(hit: number, fall = 0, jump = 0, land = 0, swing = 0, item: Equipment = 'fists') {
    this.applied = true;
    const bend = (name:string, x:number, z=0) => {
      const bone = this.bones.get(name);
      if (!bone) return;
      if (!this.saved.has(bone)) this.saved.set(bone,new T.Quaternion());
      this.saved.get(bone)!.copy(bone.quaternion);
      bone.rotateX(x);
      bone.rotateZ(z);
    };
    bend('Spine', .38*land - .32*hit + .35*fall + .16*jump, .2*hit);
    bend('Head', -.25*hit + .28*fall);
    bend('RightUpLeg', -.82*jump - .32*land - .48*fall);
    bend('LeftUpLeg', -.28*jump - .32*land);
    bend('LeftLeg', .85*jump + .64*land);
    bend('RightLeg', .58*jump + .64*land + .75*fall);
    bend('LeftArm', -.46*jump, .3*hit);
    if (!this.gear) return;
    this.gear[0]!.visible = item === 'rifle';
    this.gear[1]!.visible = item === 'pistol';
    const amount = item === 'fists' ? Math.sin(Math.PI*swing) : .73 + .27*swing;
    const arm = this.bones.get('RightArm');
    const hand = this.bones.get('RightHand');
    if (!arm || !hand) return;
    bend('RightArm',.38*jump);
    bend('RightForeArm',0);
    bend('RightHand',0);
    if (!amount) return;
    const facing = this.root.getWorldQuaternion(new T.Quaternion());
    const forward = new T.Vector3(0,.14*swing,1).normalize().applyQuaternion(facing);
    for (const bone of [arm,this.bones.get('RightForeArm')!,hand]) {
      const inverse = bone.parent!.getWorldQuaternion(new T.Quaternion()).invert();
      const goal = bone === hand ? facing : new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),forward);
      bone.quaternion.slerp(inverse.multiply(goal),bone === hand && item !== 'fists' ? 1 : amount);
    }
    const scale = hand.getWorldScale(new T.Vector3()).x;
    for (const mesh of this.gear) mesh.scale.setScalar(1/scale);
  }
}
