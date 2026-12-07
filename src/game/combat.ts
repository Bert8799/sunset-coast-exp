import * as THREE from 'three';

export type PickupKind = 'cash' | 'health' | 'ammo';

/** Pooled bullet tracers + impact flashes. */
export class CombatFx {
  private readonly tracers: { mesh: THREE.Mesh; life: number }[] = [];
  private readonly flashes: { mesh: THREE.Mesh; life: number }[] = [];

  constructor(scene: THREE.Scene) {
    for (let i = 0; i < 14; i++) {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.035, 0.035, 1),
        new THREE.MeshBasicMaterial({
          color: 0xfff0b0,
          transparent: true,
          opacity: 0.9,
          toneMapped: false,
          depthWrite: false,
        }),
      );
      mesh.visible = false;
      mesh.frustumCulled = false;
      scene.add(mesh);
      this.tracers.push({ mesh, life: 0 });
    }
    for (let i = 0; i < 8; i++) {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.16, 6, 5),
        new THREE.MeshBasicMaterial({
          color: 0xffd27a,
          transparent: true,
          opacity: 0.9,
          toneMapped: false,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      mesh.visible = false;
      scene.add(mesh);
      this.flashes.push({ mesh, life: 0 });
    }
  }

  tracer(from: THREE.Vector3, to: THREE.Vector3): void {
    const slot = this.tracers.find((t) => t.life <= 0);
    if (!slot) return;
    const len = Math.max(0.2, from.distanceTo(to));
    slot.mesh.position.copy(from).lerp(to, 0.5);
    slot.mesh.scale.set(1, 1, len);
    slot.mesh.lookAt(to);
    slot.mesh.visible = true;
    slot.life = 0.07;
  }

  impact(at: THREE.Vector3): void {
    const slot = this.flashes.find((f) => f.life <= 0);
    if (!slot) return;
    slot.mesh.position.copy(at);
    slot.mesh.visible = true;
    slot.life = 0.12;
  }

  explosion(at: THREE.Vector3): void {
    for (let i = 0; i < 3; i++) {
      const slot = this.flashes.find((f) => f.life <= 0);
      if (!slot) break;
      slot.mesh.position.copy(at);
      slot.mesh.visible = true;
      slot.life = 0.45 + i * 0.1;
      slot.mesh.scale.setScalar(1.5 + i);
    }
  }

  update(dt: number): void {
    for (const t of this.tracers) {
      if (t.life <= 0) continue;
      t.life -= dt;
      const mat = t.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.max(0, t.life / 0.07) * 0.9;
      if (t.life <= 0) t.mesh.visible = false;
    }
    for (const f of this.flashes) {
      if (f.life <= 0) continue;
      f.life -= dt;
      const mat = f.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.max(0, f.life / 0.12) * 0.9;
      f.mesh.scale.setScalar(1 + (0.12 - f.life) * 6);
      if (f.life <= 0) f.mesh.visible = false;
    }
  }
}

const CASH_COLOR = 0x5dff9f;
const HEALTH_COLOR = 0xff5c6e;
const AMMO_COLOR = 0xffd166;

/** A bobbing pickup dropped by a downed civilian or cop. */
export class Pickup {
  readonly root = new THREE.Group();
  taken = false;
  life = 40;
  private readonly ring: THREE.Mesh;
  private bob = Math.random() * 6.28;

  constructor(
    scene: THREE.Scene,
    readonly kind: PickupKind,
    x: number,
    z: number,
    readonly amount: number,
  ) {
    const color = kind === 'cash' ? CASH_COLOR : kind === 'health' ? HEALTH_COLOR : AMMO_COLOR;
    const mat = new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: 1.1,
      roughness: 0.35,
    });

    if (kind === 'health') {
      const a = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.16, 0.16), mat);
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.52), mat);
      this.root.add(a, b);
    } else if (kind === 'cash') {
      const bundle = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.16, 0.28), mat);
      this.root.add(bundle);
    } else {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.22, 0.24), mat);
      this.root.add(box);
    }
    this.root.position.set(x, 0.55, z);

    const ringMat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.62, 20), ringMat);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = -0.5;
    this.root.add(this.ring);
    scene.add(this.root);
  }

  update(dt: number): void {
    this.life -= dt;
    this.bob += dt * 3;
    this.root.position.y = 0.55 + Math.sin(this.bob) * 0.12;
    this.root.rotation.y += dt * 2.2;
    const mat = this.ring.material as THREE.MeshBasicMaterial;
    mat.opacity = 0.28 + Math.sin(this.bob * 1.4) * 0.16;
    if (this.life < 5) this.root.visible = Math.floor(this.life * 6) % 2 === 0;
  }

  collect(): void {
    this.taken = true;
    this.root.removeFromParent();
  }
}

export class PickupManager {
  readonly items: Pickup[] = [];

  constructor(private readonly scene: THREE.Scene) {}

  spawn(kind: PickupKind, x: number, z: number, amount: number): void {
    if (this.items.length > 40) {
      const oldest = this.items.shift();
      oldest?.root.removeFromParent();
    }
    this.items.push(new Pickup(this.scene, kind, x, z, amount));
  }

  /** Moves pickups and returns the ones the player just walked over. */
  update(dt: number, px: number, pz: number): Pickup[] {
    const collected: Pickup[] = [];
    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i];
      if (!item) continue;
      item.update(dt);
      if (item.life <= 0) {
        item.root.removeFromParent();
        this.items.splice(i, 1);
        continue;
      }
      if (Math.hypot(item.root.position.x - px, item.root.position.z - pz) < 1.5) {
        item.collect();
        this.items.splice(i, 1);
        collected.push(item);
      }
    }
    return collected;
  }
}
