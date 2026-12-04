import * as THREE from 'three';
import type { ServiceDef } from './constants.ts';

interface ServiceInstance {
  def: ServiceDef;
  group: THREE.Group;
  ring: THREE.Mesh;
}

/**
 * Coloured pads on the boulevard where cash buys something: a car lot and a
 * lawyer. Cheap rings + a soft beam so they read from across the street.
 */
export class ServicePoints {
  private readonly items: ServiceInstance[] = [];
  private elapsed = 0;

  constructor(scene: THREE.Scene, defs: ServiceDef[]) {
    for (const def of defs) {
      const group = new THREE.Group();
      group.position.set(def.x, 0, def.z);

      const ringMat = new THREE.MeshBasicMaterial({
        color: def.color,
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      const ring = new THREE.Mesh(new THREE.RingGeometry(2.6, 3.5, 40), ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.04;
      group.add(ring);

      const glowMat = new THREE.MeshBasicMaterial({
        color: def.color,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      });
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.9, 5, 20, 1, true), glowMat);
      beam.position.y = 2.5;
      group.add(beam);

      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.09, 0.09, 3.2, 8),
        new THREE.MeshStandardMaterial({ color: 0x2b2f38, roughness: 0.5, metalness: 0.5 }),
      );
      post.position.set(3.2, 1.6, 0);
      group.add(post);

      const signMat = new THREE.MeshBasicMaterial({
        color: def.color,
        toneMapped: false,
      });
      const sign = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.9, 0.12), signMat);
      sign.position.set(3.2, 3.1, 0);
      group.add(sign);

      scene.add(group);
      this.items.push({ def, group, ring });
    }
  }

  update(dt: number): void {
    this.elapsed += dt;
    const pulse = 1 + Math.sin(this.elapsed * 2.4) * 0.06;
    for (const item of this.items) {
      item.ring.scale.set(pulse, pulse, 1);
      item.ring.rotation.z = this.elapsed * 0.3;
    }
  }

  /** Service the player is standing on, if any. */
  nearest(x: number, z: number): ServiceDef | null {
    let best: ServiceDef | null = null;
    let bestD = Infinity;
    for (const item of this.items) {
      const d = Math.hypot(item.def.x - x, item.def.z - z);
      if (d < item.def.radius && d < bestD) {
        bestD = d;
        best = item.def;
      }
    }
    return best;
  }
}
