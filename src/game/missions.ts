import * as THREE from 'three';

export interface MissionPoint {
  x: number;
  z: number;
}

type MissionEvent = 'pickup' | 'drop' | 'timeout' | null;

function buildBeam(color: number): THREE.Group {
  const group = new THREE.Group();
  const beamMat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 2.1, 12, 18, 1, true), beamMat);
  beam.position.y = 6;
  group.add(beam);

  const ringMat = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.7, 2.5, 32), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.06;
  ring.name = 'ring';
  group.add(ring);

  const coreMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const core = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 12, 8, 1, true), coreMat);
  core.position.y = 6;
  group.add(core);

  return group;
}

/** Yellow pickup beam + cyan delivery beam, with a countdown. */
export class Missions {
  readonly pickup: MissionPoint;
  drop: MissionPoint = { x: 0, z: 0 };
  active = false;
  timeLeft = 0;
  private pickupGroup: THREE.Group;
  private dropGroup: THREE.Group;
  private elapsed = 0;

  constructor(
    private readonly scene: THREE.Scene,
    pickup: MissionPoint,
    private readonly dropCandidates: MissionPoint[],
    private readonly timeLimit: number,
  ) {
    this.pickup = pickup;
    this.pickupGroup = buildBeam(0xffe600);
    this.pickupGroup.position.set(pickup.x, 0, pickup.z);
    this.scene.add(this.pickupGroup);

    this.dropGroup = buildBeam(0x00f5d4);
    this.dropGroup.visible = false;
    this.scene.add(this.dropGroup);
  }

  start(): void {
    this.active = true;
    this.timeLeft = this.timeLimit;
    const candidates = this.dropCandidates;
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    this.drop = pick ?? { x: 0, z: 0 };
    this.dropGroup.position.set(this.drop.x, 0, this.drop.z);
    this.dropGroup.visible = true;
    this.pickupGroup.visible = false;
  }

  cancel(): void {
    this.active = false;
    this.timeLeft = 0;
    this.dropGroup.visible = false;
    this.pickupGroup.visible = true;
  }

  complete(): void {
    this.active = false;
    this.timeLeft = 0;
    this.dropGroup.visible = false;
    this.pickupGroup.visible = true;
  }

  update(dt: number, pos: THREE.Vector3): MissionEvent {
    this.elapsed += dt;
    const pulse = 1 + Math.sin(this.elapsed * 3) * 0.06;
    for (const g of [this.pickupGroup, this.dropGroup]) {
      if (!g.visible) continue;
      g.scale.set(pulse, 1, pulse);
      const ring = g.getObjectByName('ring');
      if (ring) ring.rotation.z = this.elapsed * 0.8;
    }

    if (!this.active) {
      if (Math.hypot(pos.x - this.pickup.x, pos.z - this.pickup.z) < 4.2) return 'pickup';
      return null;
    }

    this.timeLeft -= dt;
    if (this.timeLeft <= 0) {
      this.cancel();
      return 'timeout';
    }
    if (Math.hypot(pos.x - this.drop.x, pos.z - this.drop.z) < 5.2) {
      this.complete();
      return 'drop';
    }
    return null;
  }
}
