import * as THREE from 'three';
import type { PropId } from '../types/protocol';
import { contactShadowTexture } from '../render/proceduralTextures';

/**
 * Visual shell for one destructible roadside prop. The prop system owns the
 * rigid-body state and writes the pose; this entity owns the shadow and the
 * shared-model clone.
 */
export class PropEntity {
  readonly root = new THREE.Group();
  readonly id: PropId;
  private readonly shadow: THREE.Mesh;
  private readonly shadowMaterial: THREE.MeshBasicMaterial;
  private readonly shadowGeometry: THREE.PlaneGeometry;
  private readonly ownedGeometries: THREE.BufferGeometry[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];

  constructor(
    scene: THREE.Scene,
    id: PropId,
    gltf: { scene: THREE.Object3D } | null,
    x: number,
    z: number,
    yaw: number,
    groundY: number,
  ) {
    this.id = id;
    this.root.name = `prop-${id}`;
    this.root.rotation.order = 'YXZ';
    if (gltf) {
      const visual = gltf.scene.clone(true);
      visual.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.castShadow = true;
          object.receiveShadow = true;
          object.frustumCulled = true;
        }
      });
      this.root.add(visual);
    } else {
      this.root.add(this.createFallback(id));
    }
    this.root.position.set(x, groundY, z);
    this.root.rotation.y = yaw;
    scene.add(this.root);

    this.shadowMaterial = new THREE.MeshBasicMaterial({
      map: contactShadowTexture(),
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });
    this.shadowGeometry = new THREE.PlaneGeometry(1, 1);
    this.shadow = new THREE.Mesh(this.shadowGeometry, this.shadowMaterial);
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.scale.set(id === 'prop_hydrant' ? 1.05 : 1.25, id === 'prop_hydrant' ? 0.85 : 1.25, 1);
    this.shadow.position.set(x, groundY + 0.024, z);
    this.shadow.renderOrder = 2;
    scene.add(this.shadow);
  }

  setPose(
    x: number,
    y: number,
    z: number,
    yaw: number,
    pitch: number,
    roll: number,
  ): void {
    this.root.position.set(x, y, z);
    this.root.rotation.set(pitch, yaw, roll, 'YXZ');
  }

  setShadow(x: number, groundY: number, z: number): void {
    this.shadow.position.set(x, groundY + 0.024, z);
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible;
    this.shadow.visible = visible;
  }

  dispose(): void {
    this.root.removeFromParent();
    this.shadow.removeFromParent();
    this.shadowGeometry.dispose();
    this.shadowMaterial.map?.dispose();
    this.shadowMaterial.dispose();
    for (const geometry of this.ownedGeometries) geometry.dispose();
    for (const material of this.ownedMaterials) material.dispose();
    this.ownedGeometries.length = 0;
    this.ownedMaterials.length = 0;
  }

  private createFallback(id: PropId): THREE.Group {
    const group = new THREE.Group();
    const material = new THREE.MeshStandardMaterial({
      color: id === 'prop_hydrant' ? 0xd8433a : 0xb98a52,
      roughness: 0.72,
      metalness: id === 'prop_hydrant' ? 0.25 : 0.02,
    });
    this.ownedMaterials.push(material);
    if (id === 'prop_hydrant') {
      const body = new THREE.Mesh(
        this.trackGeometry(new THREE.CylinderGeometry(0.22, 0.3, 0.9, 14)),
        material,
      );
      body.position.y = 0.45;
      group.add(body);
      for (const side of [-1, 1]) {
        const nozzle = new THREE.Mesh(
          this.trackGeometry(new THREE.CylinderGeometry(0.09, 0.09, 0.46, 10)),
          material,
        );
        nozzle.rotation.z = Math.PI / 2;
        nozzle.position.set(side * 0.3, 0.58, 0);
        group.add(nozzle);
      }
    } else {
      const box = new THREE.Mesh(
        this.trackGeometry(new THREE.BoxGeometry(0.8, 0.8, 0.8)),
        material,
      );
      box.position.y = 0.4;
      group.add(box);
    }
    group.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.castShadow = true;
        object.receiveShadow = true;
      }
    });
    return group;
  }

  private trackGeometry(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
    this.ownedGeometries.push(geometry);
    return geometry;
  }
}
