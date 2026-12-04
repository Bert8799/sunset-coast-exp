import * as THREE from 'three';
import { glowTexture } from '../render/proceduralTextures';

interface BeaconPoint {
  x: number;
  y: number;
  z: number;
}

const PICKUP_COLOR = 0xffc46b;
const TARGET_COLOR = 0x7fe8d7;

interface BeaconRig {
  group: THREE.Group;
  ring: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  innerRing: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  beam: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  core: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  diamond: THREE.Mesh;
  diamondBaseY: number;
  glow: THREE.Sprite;
  label: THREE.Sprite | null;
  labelBaseY: number;
  prominent: boolean;
  ringMaterials: THREE.MeshBasicMaterial[];
}

/**
 * Owns the two mission markers in the world: an Ocean Drive pickup ring and a
 * tall roundabout destination beacon. Purely visual; mission state is written
 * by MissionSystem and the composition root only toggles visibility.
 */
export class MissionBeaconEntity {
  private readonly pickup: BeaconRig;
  private readonly target: BeaconRig;
  private readonly burstGroup: THREE.Group;
  private readonly burstRings: THREE.Mesh[] = [];
  private readonly burstMaterials: THREE.MeshBasicMaterial[] = [];
  private readonly burstFlash: THREE.Sprite;
  private readonly burstFlashMaterial: THREE.SpriteMaterial;
  private readonly ownedGeometries: THREE.BufferGeometry[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];
  private readonly ownTextures: THREE.Texture[] = [];
  private readonly targetLight: THREE.PointLight;
  private active = false;
  private elapsed = 0;
  private burstTimer = 0;

  constructor(
    scene: THREE.Scene,
    pickupPoint: BeaconPoint,
    targetPoint: BeaconPoint,
  ) {
    this.pickup = this.buildBeacon(
      scene,
      pickupPoint,
      PICKUP_COLOR,
      3.5,
      7.5,
      '接送任务',
      false,
    );
    this.target = this.buildBeacon(
      scene,
      targetPoint,
      TARGET_COLOR,
      6.2,
      22,
      '送达点',
      true,
    );
    this.target.group.visible = false;

    // Kept in the scene from boot (intensity zero until the mission starts) so
    // activating the drop-off never changes the light count and recompiles
    // every lit material on the first E press.
    this.targetLight = new THREE.PointLight(TARGET_COLOR, 0, 18, 2);
    this.targetLight.position.set(targetPoint.x, targetPoint.y + 2.4, targetPoint.z);
    scene.add(this.targetLight);

    this.burstGroup = new THREE.Group();
    this.burstGroup.position.set(targetPoint.x, targetPoint.y + 0.06, targetPoint.z);
    this.burstGroup.visible = false;
    scene.add(this.burstGroup);
    for (let index = 0; index < 3; index += 1) {
      const geometry = new THREE.RingGeometry(1, 1.16, 64, 1);
      this.ownedGeometries.push(geometry);
      const material = new THREE.MeshBasicMaterial({
        color: index === 1 ? 0xfff0c8 : TARGET_COLOR,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      this.ownedMaterials.push(material);
      this.burstMaterials.push(material);
      const ring = new THREE.Mesh(geometry, material);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = index * 0.04;
      ring.visible = false;
      this.burstRings.push(ring);
      this.burstGroup.add(ring);
    }
    this.burstFlashMaterial = new THREE.SpriteMaterial({
      map: glowTexture(),
      color: 0xffe0a0,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.ownedMaterials.push(this.burstFlashMaterial);
    this.burstFlash = new THREE.Sprite(this.burstFlashMaterial);
    this.burstFlash.position.y = 2.6;
    this.burstFlash.scale.set(8, 8, 1);
    this.burstGroup.add(this.burstFlash);
  }

  setActive(active: boolean): void {
    this.active = active;
    this.pickup.group.visible = !active;
    this.target.group.visible = active || this.burstTimer > 0;
  }

  flashComplete(): void {
    this.burstTimer = 3.8;
    this.burstGroup.visible = true;
    this.target.group.visible = true;
    for (const ring of this.burstRings) ring.visible = true;
  }

  update(dt: number): void {
    this.elapsed += dt;
    const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 2.4);
    const slowPulse = 0.5 + 0.5 * Math.sin(this.elapsed * 1.35 + 0.7);
    this.animateRig(this.pickup, pulse, slowPulse, !this.active);
    this.animateRig(this.target, pulse, slowPulse, this.active || this.burstTimer > 0);
    this.targetLight.intensity = this.active || this.burstTimer > 0
      ? 2.2 + pulse * 2.8
      : 0;

    if (this.burstTimer > 0) {
      this.burstTimer = Math.max(0, this.burstTimer - dt);
      const progress = 1 - this.burstTimer / 3.8;
      for (let index = 0; index < this.burstRings.length; index += 1) {
        const ring = this.burstRings[index]!;
        const local = Math.max(0, Math.min(1, progress * 1.6 - index * 0.18));
        const scale = 1 + local * 7.5;
        ring.scale.setScalar(scale);
        this.burstMaterials[index]!.opacity = (1 - local) * 0.7;
      }
      this.burstFlashMaterial.opacity = Math.max(0, 1 - progress * 1.8) * 0.9;
      if (this.burstTimer === 0) {
        this.burstGroup.visible = false;
        this.target.group.visible = this.active;
        for (const ring of this.burstRings) ring.visible = false;
      }
    }
  }

  dispose(): void {
    for (const geometry of this.ownedGeometries) geometry.dispose();
    for (const material of this.ownedMaterials) material.dispose();
    for (const texture of this.ownTextures) texture.dispose();
    this.ownedGeometries.length = 0;
    this.ownedMaterials.length = 0;
    this.ownTextures.length = 0;
    this.pickup.group.removeFromParent();
    this.target.group.removeFromParent();
    this.burstGroup.removeFromParent();
    this.targetLight.removeFromParent();
    this.targetLight.dispose();
  }

  private buildBeacon(
    scene: THREE.Scene,
    point: BeaconPoint,
    color: number,
    radius: number,
    beamHeight: number,
    labelText: string,
    prominent: boolean,
  ): BeaconRig {
    const group = new THREE.Group();
    group.position.set(point.x, point.y, point.z);
    scene.add(group);

    const ringMaterial = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: prominent ? 0.5 : 0.3,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const innerMaterial = ringMaterial.clone();
    innerMaterial.opacity = prominent ? 0.1 : 0.045;
    this.ownedMaterials.push(ringMaterial, innerMaterial);
    const ringGeometry = new THREE.TorusGeometry(radius, 0.07, 6, 80);
    const innerGeometry = new THREE.RingGeometry(
      Math.max(0.1, radius - 0.9),
      radius - 0.12,
      64,
      1,
    );
    this.ownedGeometries.push(ringGeometry, innerGeometry);
    const ring = new THREE.Mesh(ringGeometry, ringMaterial);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.06;
    group.add(ring);
    const innerRing = new THREE.Mesh(innerGeometry, innerMaterial);
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.045;
    group.add(innerRing);

    // Eight chevrons around the rim make the ring legible from a car.
    for (let index = 0; index < 8; index += 1) {
      const angle = (index / 8) * Math.PI * 2;
      const geometry = new THREE.BoxGeometry(radius * 0.34, 0.035, 0.13);
      this.ownedGeometries.push(geometry);
      const material = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: prominent ? 0.28 : 0.16,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      });
      this.ownedMaterials.push(material);
      const chevron = new THREE.Mesh(geometry, material);
      chevron.position.set(Math.cos(angle) * radius, 0.07, Math.sin(angle) * radius);
      chevron.rotation.y = -angle;
      group.add(chevron);
    }

    const beamGeometry = new THREE.CylinderGeometry(
      radius * 0.16,
      radius * 0.42,
      beamHeight,
      20,
      1,
      true,
    );
    this.ownedGeometries.push(beamGeometry);
    const beamMaterial = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.05,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.ownedMaterials.push(beamMaterial);
    const beam = new THREE.Mesh(beamGeometry, beamMaterial);
    beam.position.y = beamHeight / 2;
    beam.visible = prominent;
    group.add(beam);

    const coreGeometry = new THREE.CylinderGeometry(0.09, 0.16, beamHeight * 0.92, 10, 1, true);
    this.ownedGeometries.push(coreGeometry);
    const coreMaterial = new THREE.MeshBasicMaterial({
      color: 0xfff4da,
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.ownedMaterials.push(coreMaterial);
    const core = new THREE.Mesh(coreGeometry, coreMaterial);
    core.position.y = beamHeight * 0.46;
    core.visible = prominent;
    group.add(core);

    const diamondGeometry = new THREE.OctahedronGeometry(radius * 0.17, 0);
    this.ownedGeometries.push(diamondGeometry);
    const diamondMaterial = new THREE.MeshBasicMaterial({
      color: 0xfff1cf,
      transparent: true,
      opacity: 0.95,
      toneMapped: false,
    });
    this.ownedMaterials.push(diamondMaterial);
    const diamond = new THREE.Mesh(diamondGeometry, diamondMaterial);
    const diamondBaseY = Math.min(beamHeight * 0.36, radius * 1.25 + 1.4);
    diamond.position.y = diamondBaseY;
    diamond.visible = prominent;
    group.add(diamond);

    const glowMaterial = new THREE.SpriteMaterial({
      map: glowTexture(),
      color,
      transparent: true,
      opacity: 0.6,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.ownedMaterials.push(glowMaterial);
    const glow = new THREE.Sprite(glowMaterial);
    glow.position.copy(diamond.position);
    glow.scale.set(2.6, 2.6, 1);
    glow.visible = prominent;
    group.add(glow);

    const labelTexture = this.createLabelTexture(labelText, color);
    this.ownTextures.push(labelTexture);
    const labelMaterial = new THREE.SpriteMaterial({
      map: labelTexture,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      toneMapped: false,
    });
    this.ownedMaterials.push(labelMaterial);
    const labelBaseY = Math.min(beamHeight * 0.7, 13.5);
    const label = new THREE.Sprite(labelMaterial);
    label.position.y = labelBaseY;
    label.scale.set(prominent ? 5.6 : 4.0, prominent ? 1.55 : 1.1, 1);
    label.visible = prominent;
    group.add(label);

    return {
      group,
      ring,
      innerRing,
      beam,
      core,
      diamond,
      diamondBaseY,
      glow,
      label,
      labelBaseY,
      prominent,
      ringMaterials: [ringMaterial, innerMaterial],
    };
  }

  private animateRig(
    rig: BeaconRig,
    pulse: number,
    slowPulse: number,
    visible: boolean,
  ): void {
    if (!visible) {
      return;
    }
    rig.ringMaterials[0]!.opacity = rig.prominent ? 0.3 + pulse * 0.22 : 0.2 + pulse * 0.11;
    rig.ringMaterials[1]!.opacity = rig.prominent ? 0.05 + slowPulse * 0.1 : 0.03 + slowPulse * 0.035;
    rig.ring.scale.setScalar(1 + slowPulse * 0.025);
    rig.innerRing.rotation.z = this.elapsed * 0.18;
    if (!rig.prominent) return;
    rig.diamond.rotation.y += 0.018;
    rig.diamond.rotation.x = Math.sin(this.elapsed * 0.9) * 0.22;
    rig.diamond.position.y = rig.diamondBaseY + Math.sin(this.elapsed * 2.2) * 0.18;
    rig.glow.material.opacity = 0.25 + pulse * 0.25;
    rig.glow.position.y = rig.diamond.position.y;
    rig.glow.scale.setScalar(2.35 + pulse * 0.5);
    rig.beam.material.opacity = 0.035 + slowPulse * 0.035;
    rig.core.material.opacity = 0.1 + pulse * 0.12;
    if (rig.label) {
      rig.label.position.y = rig.labelBaseY + Math.sin(this.elapsed * 1.6) * 0.12;
    }
  }

  private createLabelTexture(text: string, color: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 140;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const accent = `#${color.toString(16).padStart(6, '0')}`;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'rgba(22, 16, 26, 0.78)';
      ctx.strokeStyle = accent;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(10, 12, 492, 116, 18);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = accent;
      ctx.font = '600 46px "Noto Sans SC", "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 256, 58);
      ctx.fillStyle = 'rgba(255, 244, 226, 0.86)';
      ctx.font = '500 24px "Noto Sans SC", "Microsoft YaHei", sans-serif';
      ctx.fillText('SUNSET COAST DELIVERY', 256, 100);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    return texture;
  }
}
