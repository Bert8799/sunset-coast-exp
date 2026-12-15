import * as T from 'three';
import type { Health } from '../gameplay/Combat';
import type { CollisionWorld } from '../world/CollisionWorld';

export interface PatrolFrame {
  vehicle?: Health;
  vehicleId?: string;
  stars: number;
  focus: T.Vector3;
  camera: T.Camera;
  nearest: number;
  contact: boolean;
  /** True while the player is on foot and can actually be arrested. */
  onFoot: boolean;
  /** Closest visible officer distance inside arrest range, or Infinity. */
  arrestDistance: number;
}

const ARREST_RADIUS = 4.4;

function uniform(root: T.Object3D) {
  const navy = new T.MeshStandardMaterial({ color: 0x112640 });
  const gold = new T.MeshStandardMaterial({ color: 0xffce60, metalness: .56, roughness: .34 });
  function mount(name: string) {
    const bone = root.getObjectByName('mixamorig' + name)!;
    const group = new T.Group();
    group.scale.setScalar(1 / bone.getWorldScale(new T.Vector3()).x);
    bone.add(group);
    return group;
  }
  const head = mount('Head');
  // The skinned hair extends 0.252 m above and 0.162 m forward of Head.
  head.position.set(0, .023, .041).multiplyScalar(head.scale.x);
  const crown = new T.Mesh(new T.CylinderGeometry(.125, .103, .082, 24), navy);
  crown.position.y = .208;
  crown.rotation.x = -.12;
  crown.scale.z = 1.16;
  const visor = new T.Mesh(new T.SphereGeometry(1, 20, 8), navy);
  visor.scale.set(.113, .012, .106);
  visor.position.set(0, .168, .105);
  visor.rotation.x = .14;
  const braid = new T.Mesh(new T.CylinderGeometry(.111, .11, .012, 24), gold);
  braid.scale.z = 1.18;
  braid.position.y = .182;
  const badge = new T.Mesh(new T.CylinderGeometry(.036, .036, .012, 6), gold);
  badge.rotation.x = Math.PI / 2;
  badge.scale.z = 1.28;
  badge.position.set(.085, .055, .143);
  const crest = badge.clone();
  crest.scale.multiplyScalar(.64);
  crest.position.set(0, .212, .14);
  head.add(crown, visor, braid, crest);
  mount('Spine2').add(badge);
}

export class FootPatrol {
  private alerted = false;
  private delay = 0;
  private memory = 0;
  private sightMemory = 0;
  private readonly lastSeen = new T.Vector3();
  private readonly eye = new T.Vector3();
  private readonly direction = new T.Vector3();
  aiming = false;
  /** Officer is close enough to attempt a foot arrest this frame. */
  holding = false;

  get recoil() { return Math.max(0, (this.delay - 1.17) / .18); }

  constructor(private readonly root: T.Object3D) { uniform(root); }

  alert(position: T.Vector3) {
    if (!this.alerted) this.delay = .65;
    this.alerted = true;
    this.memory = 5;
    this.lastSeen.copy(position);
  }

  reset() {
    this.alerted = this.aiming = this.holding = false;
    this.memory = this.sightMemory = this.delay = 0;
  }

  update(dt: number, position: T.Vector3, frame: PatrolFrame, world: CollisionWorld,
    self: Health, player: Health) {
    this.aiming = false;
    this.holding = false;
    if (!frame.stars || !player.points) {
      this.reset();
      return;
    }
    this.delay = Math.max(0, this.delay - dt);
    this.memory = Math.max(0, this.memory - dt);
    this.sightMemory = Math.max(0, this.sightMemory - dt);
    const distance = position.distanceTo(frame.focus);
    frame.nearest = Math.min(frame.nearest, distance);
    this.eye.copy(position);
    this.eye.y += 1.49;
    this.direction.subVectors(frame.focus, this.eye);
    this.direction.y += 1.1;
    const range = this.direction.length();
    const toX = frame.focus.x - position.x;
    const toZ = frame.focus.z - position.z;
    const dot = distance > 0.001
      ? (toX * Math.sin(this.root.rotation.y) + toZ * Math.cos(this.root.rotation.y)) / distance
      : 1;
    const inCone = distance <= 5.5 || dot > 0.28;
    const sightRange = 22 + 5 * frame.stars;
    const sees = inCone && distance < sightRange &&
      world.raycastCamera(this.eye, this.direction.normalize(), range, frame.vehicleId) === null;
    // Wanted officers get a short-range audio/radio bearing when nearby;
    // breaking line of sight behind buildings lets the player escape cleanly.
    if (!sees && frame.stars > 0 && distance < 10 && this.memory <= 0) {
      this.memory = 1.4;
      this.lastSeen.copy(frame.focus);
    }
    if (frame.onFoot && distance <= ARREST_RADIUS && (sees || this.sightMemory > 0)) {
      this.holding = true;
      frame.arrestDistance = Math.min(frame.arrestDistance, distance);
    }
    if (sees) {
      frame.contact = true;
      this.memory = 4.5;
      this.sightMemory = 2.4;
      this.lastSeen.copy(frame.focus);
      this.aiming = this.alerted && distance < 26 && !this.holding;
      if (this.aiming && !this.delay) {
        const target = frame.vehicle ?? player;
        target.receive({ source: self, target, amount: 10 });
        this.delay = 1.15;
      }
    }
    if (!this.memory) return;
    return this.lastSeen;
  }
}
