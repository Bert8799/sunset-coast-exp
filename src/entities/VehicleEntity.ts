import * as THREE from 'three';
import type { VehicleId } from '../types/protocol';
import { contactShadowTexture, glowTexture } from '../render/proceduralTextures';
import { VEHICLE_DIMENSIONS, type VehicleDimensions } from './vehicleSpecs';

export interface VehiclePose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
}

export interface VehicleLightState {
  headlights: boolean;
  brake: boolean;
  policePhase: number;
  pursuing: boolean;
}

interface WheelRig {
  node: THREE.Object3D;
  front: boolean;
}

/**
 * Visual shell for one vehicle. Pose, wheel spin/steer and lamp state are
 * written by `VehicleSystem`; the entity never invents motion.
 */
export class VehicleEntity {
  readonly root = new THREE.Group();
  readonly id: VehicleId;
  readonly dimensions: VehicleDimensions;
  private readonly wheels: WheelRig[] = [];
  private readonly ownedGeometries: THREE.BufferGeometry[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];
  private readonly headlightSpots: THREE.SpotLight[] = [];
  private readonly headlightCones: THREE.Object3D[] = [];
  private readonly headlightPools: THREE.Mesh[] = [];
  private readonly headlightGlows: THREE.Sprite[] = [];
  private readonly brakeLenses: THREE.Object3D[] = [];
  private readonly brakeGlows: THREE.Sprite[] = [];
  private readonly brakeLight: THREE.PointLight;
  private readonly policeRed: THREE.Mesh | null = null;
  private readonly policeBlue: THREE.Mesh | null = null;
  private readonly policeRedLight: THREE.PointLight | null = null;
  private readonly policeBlueLight: THREE.PointLight | null = null;
  private wheelSpin = 0;

  constructor(
    scene: THREE.Scene,
    id: VehicleId,
    gltf: { scene: THREE.Object3D } | null,
  ) {
    this.id = id;
    this.dimensions = VEHICLE_DIMENSIONS[id];
    this.root.name = `vehicle-${id}`;
    this.root.rotation.order = 'YXZ';
    scene.add(this.root);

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
      const fit = this.dimensions.wheelFit;
      for (const name of ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr']) {
        const node = visual.getObjectByName(name);
        if (!node) continue;
        node.rotation.order = 'YXZ';
        const front = name.includes('_f');
        if (front && fit) {
          // Visual-only arch fit: the authored front tyre is over-wide and its
          // shoulder can pierce the fender at the arch lip. Keep the wheel
          // centre and physics track unchanged; narrow and tuck the mesh.
          node.scale.x *= fit.frontScaleX;
          node.position.x -= Math.sign(node.position.x) * fit.frontTuck;
        }
        this.wheels.push({ node, front });
      }
    } else {
      this.root.add(this.createFallback());
    }

    const shadow = new THREE.Mesh(
      this.ownedPlane(this.dimensions.width + 1.35, this.dimensions.length + 1.55),
      new THREE.MeshBasicMaterial({
        map: contactShadowTexture(),
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      }),
    );
    this.ownedMaterials.push(shadow.material as THREE.Material);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.025;
    shadow.renderOrder = 2;
    this.root.add(shadow);

    const { width, length, height } = this.dimensions;
    const frontZ = length * 0.5 - 0.42;
    const headlightX = width * 0.32;
    const warm = 0xffd39a;
    for (const side of [-1, 1]) {
      const spot = new THREE.SpotLight(warm, 0, 27, 0.33, 0.62, 1.7);
      spot.position.set(side * headlightX, 0.68, frontZ);
      spot.target.position.set(side * headlightX * 1.35, 0.12, frontZ + 17);
      spot.castShadow = false;
      this.root.add(spot, spot.target);
      this.headlightSpots.push(spot);

      const cone = new THREE.Mesh(
        this.ownedCone(2.35, 12.5),
        new THREE.MeshBasicMaterial({
          color: warm,
          transparent: true,
          opacity: 0.042,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          toneMapped: false,
        }),
      );
      this.ownedMaterials.push(cone.material as THREE.Material);
      cone.rotation.x = -Math.PI / 2;
      cone.position.set(side * headlightX, 0.66, frontZ + 6.35);
      this.root.add(cone);
      this.headlightCones.push(cone);

      const pool = new THREE.Mesh(
        this.ownedPlane(2.3, 9.5),
        new THREE.MeshBasicMaterial({
          map: glowTexture(),
          color: warm,
          transparent: true,
          opacity: 0.15,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      this.ownedMaterials.push(pool.material as THREE.Material);
      pool.rotation.x = -Math.PI / 2;
      pool.position.set(side * headlightX * 0.62, 0.045, frontZ + 5.2);
      this.root.add(pool);
      this.headlightPools.push(pool);

      const lens = new THREE.Mesh(
        this.ownedPlane(0.34, 0.15),
        new THREE.MeshBasicMaterial({
          color: 0xfff2cf,
          transparent: true,
          opacity: 0.92,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      this.ownedMaterials.push(lens.material as THREE.Material);
      lens.position.set(side * headlightX, 0.62, length * 0.5 + 0.03);
      this.root.add(lens);

      const headlightGlow = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTexture(),
          color: 0xffd9a0,
          transparent: true,
          opacity: 0.72,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      this.ownedMaterials.push(headlightGlow.material);
      headlightGlow.position.set(side * headlightX, 0.62, length * 0.5 + 0.08);
      headlightGlow.scale.set(0.7, 0.7, 1);
      this.root.add(headlightGlow);
      this.headlightGlows.push(headlightGlow);

      const brake = new THREE.Mesh(
        this.ownedPlane(0.32, 0.13),
        new THREE.MeshBasicMaterial({
          color: 0xff2a1c,
          transparent: true,
          opacity: 0.96,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      this.ownedMaterials.push(brake.material as THREE.Material);
      brake.rotation.y = Math.PI;
      brake.position.set(side * headlightX, 0.7, -length * 0.5 - 0.025);
      this.root.add(brake);
      this.brakeLenses.push(brake);

      const brakeGlow = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTexture(),
          color: 0xff3a20,
          transparent: true,
          opacity: 0.85,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        }),
      );
      this.ownedMaterials.push(brakeGlow.material);
      brakeGlow.position.set(side * headlightX, 0.7, -length * 0.5 - 0.08);
      brakeGlow.scale.set(0.6, 0.6, 1);
      this.root.add(brakeGlow);
      this.brakeGlows.push(brakeGlow);
    }
    this.brakeLight = new THREE.PointLight(0xff2d1c, 0, 7, 2);
    this.brakeLight.position.set(0, 0.72, -length * 0.5 - 0.5);
    this.root.add(this.brakeLight);

    if (this.dimensions.lightbar) {
      const red = new THREE.Mesh(
        this.ownedBox(0.42, 0.13, 0.3),
        new THREE.MeshBasicMaterial({
          color: 0xff2418,
          transparent: true,
          opacity: 0.95,
          toneMapped: false,
        }),
      );
      this.ownedMaterials.push(red.material as THREE.Material);
      red.position.set(-0.28, height + 0.12, 0.15);
      this.root.add(red);
      this.policeRed = red;

      const blue = new THREE.Mesh(
        this.ownedBox(0.42, 0.13, 0.3),
        new THREE.MeshBasicMaterial({
          color: 0x2c7dff,
          transparent: true,
          opacity: 0.95,
          toneMapped: false,
        }),
      );
      this.ownedMaterials.push(blue.material as THREE.Material);
      blue.position.set(0.28, height + 0.12, 0.15);
      this.root.add(blue);
      this.policeBlue = blue;

      this.policeRedLight = new THREE.PointLight(0xff2418, 0, 13, 2);
      this.policeRedLight.position.set(-0.32, height + 0.24, 0.15);
      this.root.add(this.policeRedLight);
      this.policeBlueLight = new THREE.PointLight(0x2c7dff, 0, 13, 2);
      this.policeBlueLight.position.set(0.32, height + 0.24, 0.15);
      this.root.add(this.policeBlueLight);
    }
  }

  setPose(pose: VehiclePose): void {
    this.root.position.set(pose.x, pose.y, pose.z);
    this.root.rotation.set(pose.pitch, pose.yaw, pose.roll, 'YXZ');
    this.root.updateMatrixWorld(true);
  }

  updateWheels(dt: number, forwardSpeed: number, steerAngle: number): void {
    this.wheelSpin = (this.wheelSpin + (forwardSpeed / this.dimensions.wheelRadius) * dt) % (Math.PI * 2);
    for (const wheel of this.wheels) {
      wheel.node.rotation.set(this.wheelSpin, wheel.front ? steerAngle : 0, 0, 'YXZ');
    }
  }

  setLights(state: VehicleLightState): void {
    const headlights = state.headlights;
    for (const spot of this.headlightSpots) spot.intensity = headlights ? 26 : 0;
    for (const cone of this.headlightCones) cone.visible = headlights;
    for (const pool of this.headlightPools) pool.visible = headlights;
    for (const glow of this.headlightGlows) glow.visible = headlights;
    for (const lens of this.brakeLenses) lens.visible = state.brake;
    for (const glow of this.brakeGlows) glow.visible = state.brake;
    this.brakeLight.intensity = state.brake ? 8 : 0;

    if (this.policeRed && this.policeBlue && this.policeRedLight && this.policeBlueLight) {
      const flash = state.pursuing ? 0.5 + 0.5 * Math.sin(state.policePhase * Math.PI * 2) : 0;
      const red = state.pursuing ? Math.max(0, flash * 1.4 - 0.2) : 0;
      const blue = state.pursuing ? Math.max(0, -flash * 1.4 - 0.2 + 1.2) : 0;
      (this.policeRed.material as THREE.MeshBasicMaterial).opacity = 0.25 + red * 0.75;
      (this.policeBlue.material as THREE.MeshBasicMaterial).opacity = 0.25 + blue * 0.75;
      this.policeRedLight.intensity = red * 12;
      this.policeBlueLight.intensity = blue * 12;
    }
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  dispose(): void {
    this.root.removeFromParent();
    for (const geometry of this.ownedGeometries) geometry.dispose();
    for (const material of this.ownedMaterials) material.dispose();
    this.ownedGeometries.length = 0;
    this.ownedMaterials.length = 0;
  }

  private createFallback(): THREE.Group {
    const group = new THREE.Group();
    const { width, height, length, wheelRadius, track, wheelbase } = this.dimensions;
    const paint = new THREE.MeshStandardMaterial({
      color: this.dimensions.body,
      roughness: 0.28,
      metalness: 0.45,
    });
    const glass = new THREE.MeshStandardMaterial({
      color: 0x1b2830,
      roughness: 0.08,
      metalness: 0.7,
    });
    const tyre = new THREE.MeshStandardMaterial({ color: 0x17151a, roughness: 0.95 });
    const rim = new THREE.MeshStandardMaterial({ color: 0x9aa3ad, roughness: 0.32, metalness: 0.8 });
    this.ownedMaterials.push(paint, glass, tyre, rim);

    const hull = new THREE.Mesh(this.ownedBox(width, height * 0.52, length), paint);
    hull.position.y = wheelRadius + height * 0.2;
    hull.castShadow = true;
    hull.receiveShadow = true;
    group.add(hull);

    const cabin = new THREE.Mesh(
      this.ownedBox(width * 0.82, height * 0.46, length * 0.44),
      glass,
    );
    cabin.position.set(0, wheelRadius + height * 0.64, -length * 0.06);
    cabin.castShadow = true;
    group.add(cabin);

    const wheelGeometry = this.ownedCylinder(wheelRadius, wheelRadius, width * 0.16, 16);
    for (const [name, side, front] of [
      ['wheel_fl', 1, true],
      ['wheel_fr', -1, true],
      ['wheel_rl', 1, false],
      ['wheel_rr', -1, false],
    ] as const) {
      const pivot = new THREE.Group();
      pivot.name = name;
      pivot.position.set(
        (side * track) / 2,
        wheelRadius,
        (front ? 1 : -1) * (wheelbase / 2),
      );
      const wheel = new THREE.Mesh(wheelGeometry, tyre);
      wheel.rotation.z = Math.PI / 2;
      wheel.castShadow = true;
      pivot.add(wheel);
      const hub = new THREE.Mesh(
        this.ownedCylinder(wheelRadius * 0.55, wheelRadius * 0.55, width * 0.17, 12),
        rim,
      );
      hub.rotation.z = Math.PI / 2;
      pivot.add(hub);
      group.add(pivot);
      this.wheels.push({ node: pivot, front });
    }
    return group;
  }

  private ownedBox(width: number, height: number, depth: number): THREE.BoxGeometry {
    const geometry = new THREE.BoxGeometry(width, height, depth);
    this.ownedGeometries.push(geometry);
    return geometry;
  }

  private ownedCylinder(
    radiusTop: number,
    radiusBottom: number,
    height: number,
    segments: number,
  ): THREE.CylinderGeometry {
    const geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments);
    this.ownedGeometries.push(geometry);
    return geometry;
  }

  private ownedCone(radius: number, height: number): THREE.ConeGeometry {
    const geometry = new THREE.ConeGeometry(radius, height, 20, 1, true);
    this.ownedGeometries.push(geometry);
    return geometry;
  }

  private ownedPlane(width: number, height: number): THREE.PlaneGeometry {
    const geometry = new THREE.PlaneGeometry(width, height);
    this.ownedGeometries.push(geometry);
    return geometry;
  }
}
