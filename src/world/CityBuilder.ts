import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { AabbCollider } from '../types/protocol';
import type { AssetLibrary, TextureSetId } from './AssetLibrary';
import { GeometryBatch, InstanceBatch } from './batch';
import type { Rng } from './math';
import type { PalmPlacement } from './palms';
import {
  glowTexture,
  neonSignTexture,
  pavementTexture,
  storefrontTexture,
  streetSignTexture,
  uplightTexture,
} from '../render/proceduralTextures';

interface BuildingSpec {
  z: number;
  width: number;
  height: number;
  depth: number;
  frontX: number;
  color: number;
  accent: number;
  style: 'standard' | 'carlyle' | 'crescent';
  litChance?: number;
}

interface GlowPoint {
  position: THREE.Vector3;
  color: THREE.Color;
}

const TRIM = 0xf6f1e3;
const CHROME = 0xc8c3b5;
const DARK_GLASS = 0x202c36;

/**
 * Builds the western city grid: Ocean Drive, the avenue grid, the palm
 * roundabout, western loop, pastel Art Deco blocks and distant skyline.
 */
export class CityBuilder {
  private readonly stucco = new GeometryBatch();
  private readonly metal = new GeometryBatch();
  private readonly fabric = new GeometryBatch();
  private readonly neon = new GeometryBatch();
  private readonly marks = new GeometryBatch();
  private readonly planting = new GeometryBatch();
  private readonly uplights = new GeometryBatch();
  private readonly darkWindows = new InstanceBatch();
  private readonly litWindows = new InstanceBatch();
  private readonly storefrontLit = new InstanceBatch();
  private readonly lampGlows: GlowPoint[] = [];
  private readonly cafeGlows: GlowPoint[] = [];
  private readonly signMaterials: THREE.Material[] = [];
  private readonly extraGeometries: THREE.BufferGeometry[] = [];
  private readonly extraMaterials: THREE.Material[] = [];
  private readonly windowGeometry = new THREE.BoxGeometry(1, 1, 1);
  private roadMaterial!: THREE.MeshStandardMaterial;
  private sidewalkMaterial!: THREE.MeshStandardMaterial;
  private groundMaterial!: THREE.MeshStandardMaterial;
  private stuccoMaterial!: THREE.MeshStandardMaterial;
  private windowMaterial!: THREE.MeshStandardMaterial;
  private litWindowMaterial!: THREE.MeshBasicMaterial;
  private storefrontMaterial!: THREE.MeshStandardMaterial;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly assets: AssetLibrary,
    private readonly colliders: AabbCollider[],
    private readonly palms: PalmPlacement[],
    private readonly rng: Rng,
  ) {}

  build(): void {
    this.createMaterials();
    this.buildGround();
    this.buildBlocks();
    this.buildStreetDetails();
    this.buildRoundabout();
    this.buildWesternLoop();
    this.buildBuildings();
    this.buildSkyline();
    this.buildStreetFurniture();
    this.flush();
  }

  dispose(): void {
    for (const material of this.signMaterials) material.dispose();
    for (const geometry of this.extraGeometries) geometry.dispose();
    for (const material of this.extraMaterials) material.dispose();
    this.windowGeometry.dispose();
  }

  private createMaterials(): void {
    this.roadMaterial = this.pbrMaterial('asphalt_01', 0xffffff, 0.78, 0.02, 1);
    this.roadMaterial.color.multiplyScalar(1.24);
    const cobble = this.assets.textureSet('cobblestone_01');
    const cobbleNormal = cobble?.normal.clone() ?? null;
    const cobbleRough = cobble?.roughness.clone() ?? null;
    for (const texture of [cobbleNormal, cobbleRough]) {
      if (!texture) continue;
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.needsUpdate = true;
    }
    this.sidewalkMaterial = new THREE.MeshStandardMaterial({
      map: pavementTexture(),
      normalMap: cobbleNormal,
      normalScale: new THREE.Vector2(0.22, 0.22),
      roughnessMap: cobbleRough,
      color: 0xffffff,
      roughness: 0.84,
      metalness: 0.01,
      envMapIntensity: 0.45,
    });
    this.extraMaterials.push(this.sidewalkMaterial);
    this.groundMaterial = new THREE.MeshStandardMaterial({
      map: pavementTexture(),
      normalMap: cobbleNormal,
      normalScale: new THREE.Vector2(0.16, 0.16),
      roughnessMap: cobbleRough,
      color: 0xa2957e,
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.32,
    });
    this.extraMaterials.push(this.groundMaterial);
    const plaster = this.assets.textureSet('blue_plaster_wall');
    const normal = plaster?.normal.clone() ?? null;
    const roughness = plaster?.roughness.clone() ?? null;
    if (normal) {
      normal.wrapS = THREE.RepeatWrapping;
      normal.wrapT = THREE.RepeatWrapping;
      normal.repeat.set(2.2, 2.6);
      normal.needsUpdate = true;
    }
    if (roughness) {
      roughness.wrapS = THREE.RepeatWrapping;
      roughness.wrapT = THREE.RepeatWrapping;
      roughness.repeat.set(2.2, 2.6);
      roughness.needsUpdate = true;
    }
    this.stuccoMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.85,
      metalness: 0.02,
      normalMap: normal,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughnessMap: roughness,
      envMapIntensity: 0.6,
    });
    this.extraMaterials.push(this.stuccoMaterial);

    this.windowMaterial = new THREE.MeshStandardMaterial({
      color: DARK_GLASS,
      roughness: 0.1,
      metalness: 0.58,
      envMapIntensity: 2.4,
      emissive: 0x101c27,
      emissiveIntensity: 0.55,
    });
    this.litWindowMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      toneMapped: false,
    });
    this.storefrontMaterial = new THREE.MeshStandardMaterial({
      map: storefrontTexture(),
      color: 0xe8c49c,
      roughness: 0.3,
      metalness: 0.06,
      emissive: 0xffa15c,
      emissiveIntensity: 0.55,
      emissiveMap: storefrontTexture(),
      envMapIntensity: 0.75,
    });
    this.extraMaterials.push(
      this.windowMaterial,
      this.litWindowMaterial,
      this.storefrontMaterial,
    );
  }

  private pbrMaterial(
    id: TextureSetId,
    tint: number,
    roughness: number,
    metalness: number,
    repeat: number,
  ): THREE.MeshStandardMaterial {
    const set = this.assets.textureSet(id);
    if (!set) {
      return new THREE.MeshStandardMaterial({ color: tint, roughness, metalness });
    }
    const map = set.map.clone();
    const normal = set.normal.clone();
    const rough = set.roughness.clone();
    for (const texture of [map, normal, rough]) {
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.repeat.set(repeat, repeat);
      texture.anisotropy = 4;
      texture.needsUpdate = true;
    }
    const material = new THREE.MeshStandardMaterial({
      map,
      normalMap: normal,
      roughnessMap: rough,
      color: tint,
      roughness,
      metalness,
      envMapIntensity: 0.75,
    });
    this.extraMaterials.push(material);
    return material;
  }

  private buildGround(): void {
    // A single warm city-fabric base continues far past the playable grid so
    // the aerial view never finds a raw geometry edge inside the fog.
    this.scene.add(
      this.groundPlane(2414, 4200, this.groundMaterial, -1193, 0, -0.07, 0.034),
    );
    // Ocean Drive runs north-south along the beach park edge.
    this.scene.add(this.groundPlane(14, 420, this.roadMaterial, 5, 0, 0.002, 0.18));
    // North-south avenues, aligned with the gaps between the block pads.
    for (const x of [-30, -58, -88, -118, -148]) {
      this.scene.add(this.groundPlane(14, 380, this.roadMaterial, x, 0, 0.002, 0.18));
    }
    // Sunset Cross Street and the parallel east-west avenues.
    for (const z of [-80, -40, 0, 40, 80]) {
      this.scene.add(
        this.groundPlane(206, 14, this.roadMaterial, -86, z, 0.002, 0.18),
      );
    }
  }

  private buildBlocks(): void {
    const xBlocks = [
      { min: -23, max: -8 },
      { min: -51, max: -37 },
      { min: -81, max: -65 },
      { min: -111, max: -95 },
      { min: -141, max: -125 },
      { min: -171, max: -155 },
    ];
    const zBlocks = [
      { min: -132, max: -87 },
      { min: -73, max: -47 },
      { min: -33, max: -7 },
      { min: 7, max: 33 },
      { min: 47, max: 73 },
      { min: 87, max: 132 },
    ];

    this.scene.add(this.groundPlane(6, 272, this.sidewalkMaterial, -5, 0, 0.15, 0.18));
    this.scene.add(this.groundPlane(2, 272, this.sidewalkMaterial, 13, 0, 0.15, 0.18));

    for (const xBlock of xBlocks) {
      for (const zBlock of zBlocks) {
        const intersectsRoundabout =
          xBlock.min < -35 &&
          xBlock.max > -78 &&
          zBlock.min < 22 &&
          zBlock.max > -22;
        const intersectsLoop =
          xBlock.min < -93 &&
          xBlock.max > -139 &&
          zBlock.min < 27 &&
          zBlock.max > -27;
        if (intersectsRoundabout || intersectsLoop) continue;
        const width = xBlock.max - xBlock.min;
        const depth = zBlock.max - zBlock.min;
        this.scene.add(
          this.groundPlane(
            width,
            depth,
            this.sidewalkMaterial,
            (xBlock.min + xBlock.max) / 2,
            (zBlock.min + zBlock.max) / 2,
            0.15,
            0.18,
          ),
        );
        this.addCurbRect(xBlock.min, xBlock.max, zBlock.min, zBlock.max);
      }
    }
    // Raised promenade pad at the Ocean Drive / Sunset Cross corner.
    this.scene.add(this.groundPlane(5.5, 12, this.sidewalkMaterial, -5, 0, 0.155, 0.2));
    this.addCurbRect(-8, -2, -6, 6);
  }

  private groundPlane(
    width: number,
    depth: number,
    material: THREE.Material,
    x: number,
    z: number,
    y: number,
    uvPerMeter: number,
  ): THREE.Mesh {
    const geometry = new THREE.PlaneGeometry(width, depth);
    geometry.rotateX(-Math.PI / 2);
    const uv = geometry.getAttribute('uv');
    for (let index = 0; index < uv.count; index += 1) {
      uv.setXY(index, uv.getX(index) * width * uvPerMeter, uv.getY(index) * depth * uvPerMeter);
    }
    uv.needsUpdate = true;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.receiveShadow = true;
    return mesh;
  }

  private addCurbRect(minX: number, maxX: number, minZ: number, maxZ: number): void {
    const color = 0xe9ddc4;
    const y = 0.075;
    const width = 0.22;
    this.stucco.addBox(maxX - minX, 0.15, width, (minX + maxX) / 2, y, minZ, color);
    this.stucco.addBox(maxX - minX, 0.15, width, (minX + maxX) / 2, y, maxZ, color);
    this.stucco.addBox(width, 0.15, maxZ - minZ, minX, y, (minZ + maxZ) / 2, color);
    this.stucco.addBox(width, 0.15, maxZ - minZ, maxX, y, (minZ + maxZ) / 2, color);
  }

  private buildStreetDetails(): void {
    // Ocean Drive centre dashes.
    for (let z = -126; z <= 126; z += 9) {
      this.marks.addBox(0.16, 0.018, 3.2, 5, 0.012, z, 0xf0e6ce);
    }
    // Continuous bike lane on the park side.
    const bike = new THREE.Mesh(
      new THREE.PlaneGeometry(1.8, 270),
      new THREE.MeshStandardMaterial({
        color: 0x2f6b50,
        roughness: 0.82,
        metalness: 0.01,
      }),
    );
    bike.rotation.x = -Math.PI / 2;
    bike.position.set(10.9, 0.012, 0);
    bike.receiveShadow = true;
    this.scene.add(bike);
    this.extraMaterials.push(bike.material as THREE.Material);
    this.extraGeometries.push(bike.geometry);
    this.marks.addBox(0.12, 0.018, 270, 11.86, 0.014, 0, 0xf3ecdb);

    // Diagonal parking bays on the west kerb.
    for (let z = -118; z < 122; z += 6.2) {
      this.marks.addBox(4.2, 0.016, 0.16, 0.05, 0.013, z, 0xd8ceb8, 1.05);
    }
    // Crosswalk across Ocean Drive at Sunset Cross.
    for (let x = -1.3; x <= 11.2; x += 1.35) {
      this.marks.addBox(0.72, 0.018, 3.8, x, 0.014, 0, 0xf3ead8);
    }
    // Avenue centrelines and continuous kerb edge lines.
    for (const x of [-30, -58, -88, -118, -148]) {
      for (let z = -170; z <= 170; z += 10) {
        this.marks.addBox(0.15, 0.016, 3.4, x, 0.012, z, 0xd9c786);
      }
      for (const edge of [-6.55, 6.55]) {
        this.marks.addBox(0.12, 0.016, 344, x + edge, 0.012, 0, 0xece3cd);
      }
    }
    for (const z of [-80, -40, 0, 40, 80]) {
      for (let x = -178; x <= -12; x += 11) {
        this.marks.addBox(3.5, 0.016, 0.15, x, 0.012, z, 0xd9c786);
      }
      for (const edge of [-6.55, 6.55]) {
        this.marks.addBox(188, 0.016, 0.12, -86, 0.012, z + edge, 0xece3cd);
      }
    }
    // Crosswalk bundles at the avenue / cross-street junctions.
    for (const x of [-30, -58, -88, -118, -148]) {
      for (const z of [-80, -40, 0, 40, 80]) {
        for (let offset = -5.4; offset <= 5.4; offset += 1.35) {
          this.marks.addBox(0.66, 0.018, 2.9, x + offset, 0.014, z - 8.2, 0xf3ead8);
          this.marks.addBox(0.66, 0.018, 2.9, x + offset, 0.014, z + 8.2, 0xf3ead8);
          this.marks.addBox(2.9, 0.018, 0.66, x - 8.2, 0.014, z + offset, 0xf3ead8);
          this.marks.addBox(2.9, 0.018, 0.66, x + 8.2, 0.014, z + offset, 0xf3ead8);
        }
      }
    }
    this.marks.addBox(0.18, 0.017, 3.0, -4.2, 0.014, 5.2, 0xf3ead8, 0.7);
    // A compact delivery pull-in keeps the west kerb legible at street level.
    this.marks.addBox(2.2, 0.012, 5.0, -1.05, 0.012, 12.0, 0x5d554d);
    this.marks.addBox(2.2, 0.012, 4.0, -1.05, 0.012, 16.0, 0x5d554d);

    // A few utility covers break up the asphalt.
    for (let i = 0; i < 12; i += 1) {
      const x = this.rng.range(-2, 10);
      const z = this.rng.range(-120, 120);
      this.metal.addCylinder(0.38, 0.38, 0.02, x, 0.018, z, 0x4b443b, 0, 0, 16);
    }
  }

  private buildRoundabout(): void {
    const cx = -56;
    const cz = 0;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(9, 20, 72, 1),
      this.roadMaterial,
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(cx, 0.006, cz);
    ring.receiveShadow = true;
    this.scene.add(ring);
    const island = new THREE.Mesh(
      new THREE.CylinderGeometry(9, 9.1, 0.15, 48),
      this.sidewalkMaterial,
    );
    island.position.set(cx, 0.075, cz);
    island.receiveShadow = true;
    this.scene.add(island);
    const curb = new THREE.Mesh(
      new THREE.TorusGeometry(9.15, 0.16, 6, 64),
      this.stuccoMaterial,
    );
    curb.rotation.x = Math.PI / 2;
    curb.position.set(cx, 0.18, cz);
    curb.castShadow = true;
    curb.receiveShadow = true;
    this.scene.add(curb);

    // A flat paver shoulder rings the circulatory lane so its edge reads as a
    // kerbed boulevard instead of blending into the surrounding city fabric.
    const shoulder = new THREE.Mesh(
      new THREE.RingGeometry(20, 24.2, 72, 1),
      this.sidewalkMaterial,
    );
    shoulder.rotation.x = -Math.PI / 2;
    shoulder.position.set(cx, 0.008, cz);
    shoulder.receiveShadow = true;
    this.scene.add(shoulder);
    const outerKerb = new THREE.Mesh(
      new THREE.TorusGeometry(24.25, 0.1, 5, 80),
      this.stuccoMaterial,
    );
    outerKerb.rotation.x = Math.PI / 2;
    outerKerb.position.set(cx, 0.035, cz);
    this.scene.add(outerKerb);

    // Dashed circulatory lane.
    for (let i = 0; i < 28; i += 1) {
      const angle = (i / 28) * Math.PI * 2;
      const radius = 14.5;
      this.marks.addBox(
        1.9,
        0.018,
        0.18,
        cx + Math.cos(angle) * radius,
        0.015,
        cz + Math.sin(angle) * radius,
        0xe8dcc2,
        -angle - Math.PI / 2,
      );
    }
    // Entry yield bars.
    for (const [x, z, yaw] of [
      [cx, 21.0, 0],
      [cx, -21.0, 0],
      [cx + 21.0, cz, Math.PI / 2],
      [cx - 21.0, cz, Math.PI / 2],
    ] as const) {
      for (let i = -2; i <= 2; i += 1) {
        this.marks.addBox(
          2.2,
          0.017,
          0.15,
          x + Math.cos(yaw) * i * 0.8,
          0.014,
          z + Math.sin(yaw) * i * 0.8,
          0xf1e8d4,
          yaw + 0.5,
        );
      }
    }

    // Deco monument and planter at the centre of the roundabout.
    this.stucco.addCylinder(2.5, 2.8, 0.7, cx, 0.5, cz, 0xe9dcc4, 0, 0, 24);
    this.stucco.addCylinder(1.5, 1.8, 0.5, cx, 0.95, cz, 0xdbc7a8, 0, 0, 20);
    this.stucco.addCylinder(0.65, 0.95, 5.8, cx, 3.7, cz, 0xf3ead6, 0, 0, 12);
    this.stucco.addCylinder(0.15, 0.24, 2.4, cx, 7.7, cz, 0xc9bda5, 0, 0, 8);
    this.neon.addCylinder(0.34, 0.34, 0.15, cx, 6.8, cz, 0xffb36b, 0, 0, 12);
    const monumentGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture(),
        color: 0xffbb78,
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    monumentGlow.position.set(cx, 6.9, cz);
    monumentGlow.scale.set(3, 3, 1);
    this.scene.add(monumentGlow);
    this.signMaterials.push(monumentGlow.material);

    for (let i = 0; i < 8; i += 1) {
      const angle = (i / 8) * Math.PI * 2 + 0.2;
      this.palms.push({
        x: cx + Math.cos(angle) * 6.2,
        z: cz + Math.sin(angle) * 6.2,
        groundY: 0.15,
        height: this.rng.range(7.5, 10.5),
        scale: this.rng.range(0.82, 1.1),
        yaw: this.rng.range(0, Math.PI * 2),
        tint: 0xffffff,
      });
    }
    this.palms.push({
      x: cx,
      z: cz + 0.5,
      groundY: 0.15,
      height: 12.5,
      scale: 1.15,
      yaw: 0.6,
      tint: 0xffffff,
    });
    this.colliders.push({
      minX: cx - 3.1,
      maxX: cx + 3.1,
      minZ: cz - 3.1,
      maxZ: cz + 3.1,
      minY: 0.15,
      maxY: 9.5,
      tag: 'monument',
    });
    for (let i = 0; i < 6; i += 1) {
      const angle = (i / 6) * Math.PI * 2 + 0.4;
      this.stucco.addBox(
        2.4,
        0.5,
        0.8,
        cx + Math.cos(angle) * 8.1,
        0.4,
        cz + Math.sin(angle) * 8.1,
        0x4f6b3a,
        -angle,
      );
    }
  }

  private buildWesternLoop(): void {
    const cx = -110;
    const cz = 0;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(10, 23, 80, 1),
      this.roadMaterial,
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(cx, 0.005, cz);
    ring.receiveShadow = true;
    this.scene.add(ring);
    const island = new THREE.Mesh(
      new THREE.CylinderGeometry(10, 10.1, 0.15, 48),
      this.sidewalkMaterial,
    );
    island.position.set(cx, 0.075, cz);
    island.receiveShadow = true;
    this.scene.add(island);
    const curb = new THREE.Mesh(
      new THREE.TorusGeometry(10.2, 0.14, 5, 64),
      this.stuccoMaterial,
    );
    curb.rotation.x = Math.PI / 2;
    curb.position.set(cx, 0.17, cz);
    curb.castShadow = true;
    curb.receiveShadow = true;
    this.scene.add(curb);

    const shoulder = new THREE.Mesh(
      new THREE.RingGeometry(23, 27.5, 80, 1),
      this.sidewalkMaterial,
    );
    shoulder.rotation.x = -Math.PI / 2;
    shoulder.position.set(cx, 0.008, cz);
    shoulder.receiveShadow = true;
    this.scene.add(shoulder);
    const outerKerb = new THREE.Mesh(
      new THREE.TorusGeometry(27.55, 0.1, 5, 80),
      this.stuccoMaterial,
    );
    outerKerb.rotation.x = Math.PI / 2;
    outerKerb.position.set(cx, 0.035, cz);
    this.scene.add(outerKerb);
    for (let i = 0; i < 34; i += 1) {
      const angle = (i / 34) * Math.PI * 2;
      this.marks.addBox(
        1.8,
        0.018,
        0.16,
        cx + Math.cos(angle) * 16.4,
        0.016,
        cz + Math.sin(angle) * 16.4,
        0xe9ddc4,
        -angle - Math.PI / 2,
      );
    }
    for (let i = 0; i < 12; i += 1) {
      const angle = (i / 12) * Math.PI * 2;
      this.palms.push({
        x: cx + Math.cos(angle) * 6.8,
        z: cz + Math.sin(angle) * 6.8,
        groundY: 0.15,
        height: this.rng.range(6.5, 10),
        scale: this.rng.range(0.8, 1.08),
        yaw: this.rng.range(0, Math.PI * 2),
        tint: 0xffffff,
      });
    }
    this.stucco.addCylinder(1.1, 1.5, 3.2, cx, 1.75, cz, 0xeadfc9, 0, 0, 10);
    this.stucco.addBox(2.4, 0.25, 2.4, cx, 3.5, cz, 0xd8c9ae);
    this.stucco.addBox(0.55, 1.5, 0.55, cx, 4.3, cz, 0xf3e8d2);
    this.neon.addBox(0.7, 0.14, 0.7, cx, 5.05, cz, 0x7fe7dd);
    this.neon.addBox(0.14, 0.8, 0.14, cx, 5.0, cz, 0x7fe7dd);
    this.colliders.push({
      minX: cx - 1.7,
      maxX: cx + 1.7,
      minZ: cz - 1.7,
      maxZ: cz + 1.7,
      minY: 0.15,
      maxY: 5.4,
      tag: 'loop-monument',
    });
  }

  private buildBuildings(): void {
    const rowA: BuildingSpec[] = [
      { z: -121, width: 18, height: 14.5, depth: 14, frontX: -9, color: 0xf1e7d2, accent: 0xd7e6c2, style: 'standard' },
      { z: -99, width: 18, height: 16.5, depth: 14, frontX: -9, color: 0xa9d8cb, accent: 0xf2e7cc, style: 'standard' },
      { z: -60, width: 20, height: 13.5, depth: 14, frontX: -9, color: 0xf2c5a3, accent: 0xf9edd7, style: 'standard' },
      { z: -20, width: 20, height: 17.0, depth: 14, frontX: -9, color: 0xf5f0e3, accent: 0xd9e8c9, style: 'carlyle', litChance: 0.42 },
      { z: 20, width: 20, height: 15.5, depth: 14, frontX: -9, color: 0xf8e9c1, accent: 0xbfe1d4, style: 'crescent', litChance: 0.34 },
      { z: 60, width: 20, height: 14, depth: 14, frontX: -9, color: 0xb9d5e5, accent: 0xf6e6c9, style: 'standard' },
      { z: 99, width: 18, height: 13.5, depth: 14, frontX: -9, color: 0xf0d1bc, accent: 0xe8eed3, style: 'standard' },
      { z: 121, width: 18, height: 16, depth: 14, frontX: -9, color: 0xaed7c1, accent: 0xf7e9d0, style: 'standard' },
    ];
    for (const spec of rowA) this.createBuilding(spec, true);

    const innerRows: BuildingSpec[][] = [
      [
        { z: -119, width: 18, height: 12, depth: 12, frontX: -38, color: 0xf1dfc4, accent: 0xbfdccd, style: 'standard' },
        { z: -99, width: 16, height: 14, depth: 12, frontX: -38, color: 0xc5ddd8, accent: 0xf1e7cd, style: 'standard' },
        { z: -60, width: 18, height: 11.5, depth: 12, frontX: -38, color: 0xeecfae, accent: 0xf6eedb, style: 'standard' },
        { z: 60, width: 18, height: 13, depth: 12, frontX: -38, color: 0xf3e4b8, accent: 0xc6e0d2, style: 'standard' },
        { z: 99, width: 16, height: 12.5, depth: 12, frontX: -38, color: 0xd7c2de, accent: 0xf0e5c8, style: 'standard' },
        { z: 121, width: 18, height: 11, depth: 12, frontX: -38, color: 0xf2c9b1, accent: 0xf4eedb, style: 'standard' },
      ],
      [
        { z: -121, width: 18, height: 15, depth: 12, frontX: -66, color: 0xb6d5e4, accent: 0xf2e2c4, style: 'standard' },
        { z: -99, width: 16, height: 11.5, depth: 12, frontX: -66, color: 0xf5d7b8, accent: 0xcbe4d2, style: 'standard' },
        { z: -60, width: 18, height: 14.5, depth: 12, frontX: -66, color: 0xa9d9c2, accent: 0xf7ebd6, style: 'standard' },
        { z: 60, width: 18, height: 12, depth: 12, frontX: -66, color: 0xf3e5c2, accent: 0xecd0c0, style: 'standard' },
        { z: 99, width: 16, height: 15, depth: 12, frontX: -66, color: 0xf6c9b5, accent: 0xc5dfd4, style: 'standard' },
        { z: 121, width: 18, height: 12.5, depth: 12, frontX: -66, color: 0xc9dce0, accent: 0xf3e7ce, style: 'standard' },
      ],
      [
        { z: -121, width: 18, height: 10.5, depth: 12, frontX: -96, color: 0xf2dfc6, accent: 0xc7dfd0, style: 'standard' },
        { z: -99, width: 16, height: 12, depth: 12, frontX: -96, color: 0xd9c9dd, accent: 0xf6e9ce, style: 'standard' },
        { z: -60, width: 18, height: 10, depth: 12, frontX: -96, color: 0xf4e3bc, accent: 0xc9e2d4, style: 'standard' },
        { z: 60, width: 18, height: 10.5, depth: 12, frontX: -96, color: 0xf2c8b6, accent: 0xf7edd8, style: 'standard' },
        { z: 99, width: 16, height: 11, depth: 12, frontX: -96, color: 0xbedce1, accent: 0xf0e2c9, style: 'standard' },
        { z: 121, width: 18, height: 12.5, depth: 12, frontX: -96, color: 0xf5e5c8, accent: 0xc6dfce, style: 'standard' },
      ],
    ];
    for (const row of innerRows) {
      for (const spec of row) this.createBuilding(spec, false);
    }

    const westRows: BuildingSpec[][] = [
      [
        { z: -121, width: 18, height: 11.5, depth: 12, frontX: -128, color: 0xf0d8be, accent: 0xc8ded0, style: 'standard' },
        { z: -99, width: 16, height: 9.5, depth: 12, frontX: -128, color: 0xc9dfe2, accent: 0xf2e6cc, style: 'standard' },
        { z: -60, width: 18, height: 12.5, depth: 12, frontX: -128, color: 0xf3e0b8, accent: 0xc8dfd2, style: 'standard' },
        { z: 60, width: 18, height: 10.5, depth: 12, frontX: -128, color: 0xeed0c2, accent: 0xf6ecd8, style: 'standard' },
        { z: 99, width: 16, height: 12, depth: 12, frontX: -128, color: 0xd8d4e6, accent: 0xf0e2c8, style: 'standard' },
        { z: 121, width: 18, height: 9.8, depth: 12, frontX: -128, color: 0xf5e4c6, accent: 0xc6dfce, style: 'standard' },
      ],
      [
        { z: -121, width: 18, height: 10.5, depth: 12, frontX: -158, color: 0xf1dcc8, accent: 0xcbded5, style: 'standard' },
        { z: -99, width: 16, height: 12.5, depth: 12, frontX: -158, color: 0xf6e1b9, accent: 0xefd0be, style: 'standard' },
        { z: -60, width: 18, height: 9.5, depth: 12, frontX: -158, color: 0xc2dce4, accent: 0xf3e5c8, style: 'standard' },
        { z: -20, width: 18, height: 11, depth: 12, frontX: -158, color: 0xf0d6b4, accent: 0xc4dfd2, style: 'standard' },
        { z: 20, width: 18, height: 10, depth: 12, frontX: -158, color: 0xe6d4e2, accent: 0xf6ead0, style: 'standard' },
        { z: 60, width: 18, height: 12.5, depth: 12, frontX: -158, color: 0xf3e3c0, accent: 0xc8ded4, style: 'standard' },
        { z: 99, width: 16, height: 9.8, depth: 12, frontX: -158, color: 0xf2c9b8, accent: 0xf5ecd9, style: 'standard' },
        { z: 121, width: 18, height: 12, depth: 12, frontX: -158, color: 0xcadedf, accent: 0xf0e3c9, style: 'standard' },
      ],
    ];
    for (const row of westRows) {
      for (const spec of row) this.createBuilding(spec, true);
    }

    for (const row of [rowA, ...innerRows, ...westRows]) {
      const sorted = [...row].sort((a, b) => a.z - b.z);
      for (let index = 0; index < sorted.length - 1; index += 1) {
        const previous = sorted[index]!;
        const next = sorted[index + 1]!;
        const gapStart = previous.z + previous.width / 2;
        const gapEnd = next.z - next.width / 2;
        const gap = gapEnd - gapStart;
        if (gap < 4) continue;
        const gapCenter = (gapStart + gapEnd) / 2;
        if ([0, 40, -40, 80, -80].some((road) => Math.abs(gapCenter - road) < 9)) {
          continue;
        }
        const centerX = previous.frontX - previous.depth / 2;
        this.planting.addBox(4.0, 0.42, 2.6, centerX, 0.38, gapCenter, 0x4b6238);
        this.planting.addBox(3.2, 0.22, 1.9, centerX, 0.58, gapCenter, 0x647d47);
        for (const offset of [-1.1, 1.1]) {
          this.palms.push({
            x: centerX + offset,
            z: gapCenter + this.rng.range(-0.5, 0.5),
            groundY: 0.15,
            height: this.rng.range(5.6, 8.2),
            scale: this.rng.range(0.78, 0.98),
            yaw: this.rng.range(0, Math.PI * 2),
            tint: 0xffffff,
          });
        }
      }
    }
  }

  private createBuilding(spec: BuildingSpec, streetFront: boolean): void {
    const frontX = spec.frontX;
    const centerX = frontX - spec.depth / 2;
    const baseY = 0.15;
    const fullH = spec.height;
    const lowerH = fullH * 0.7;
    const accent = spec.accent;
    const color = spec.color;
    const litChance = spec.litChance ?? 0.26;

    const bodyGeometry = new RoundedBoxGeometry(
      spec.depth,
      lowerH,
      spec.width,
      2,
      0.42,
    );
    const bodyMatrix = new THREE.Matrix4().makeTranslation(
      centerX,
      baseY + lowerH / 2,
      spec.z,
    );
    this.stucco.add(bodyGeometry, bodyMatrix, color);
    bodyGeometry.dispose();

    const upperH = fullH - lowerH;
    const upperGeometry = new RoundedBoxGeometry(
      spec.depth - 1.0,
      upperH,
      spec.width - 1.2,
      2,
      0.36,
    );
    const upperMatrix = new THREE.Matrix4().makeTranslation(
      centerX - 0.35,
      baseY + lowerH + upperH / 2,
      spec.z,
    );
    this.stucco.add(upperGeometry, upperMatrix, color);
    upperGeometry.dispose();

    // Coloured roof deck, stepped parapet crown and roof clutter.
    const roofColor = new THREE.Color(accent).multiplyScalar(0.82);
    this.stucco.addBox(
      spec.depth - 2.1,
      0.07,
      spec.width - 2.1,
      centerX,
      baseY + fullH + 0.05,
      spec.z,
      roofColor,
    );
    this.stucco.addBox(spec.depth, 0.4, 0.26, centerX, baseY + fullH + 0.24, spec.z - spec.width / 2 + 0.13, color);
    this.stucco.addBox(spec.depth, 0.4, 0.26, centerX, baseY + fullH + 0.24, spec.z + spec.width / 2 - 0.13, color);
    this.stucco.addBox(0.26, 0.4, spec.width, centerX - spec.depth / 2 + 0.13, baseY + fullH + 0.24, spec.z, color);
    this.stucco.addBox(0.26, 0.4, spec.width, centerX + spec.depth / 2 - 0.13, baseY + fullH + 0.24, spec.z, color);
    this.stucco.addBox(spec.depth - 1.4, 0.5, spec.width - 1.6, centerX - 0.4, baseY + fullH + 0.62, spec.z, color);
    this.stucco.addBox(spec.depth * 0.55, 1.2, spec.width * 0.5, centerX - 0.8, baseY + fullH + 1.25, spec.z, color);
    this.stucco.addBox(spec.depth * 0.38, 0.55, spec.width * 0.32, centerX - 0.9, baseY + fullH + 2.05, spec.z, TRIM);
    this.stucco.addBox(1.6, 1.0, 2.2, centerX - 2.2, baseY + fullH + 1.4, spec.z - spec.width * 0.25, 0xd8cdb9);
    this.stucco.addBox(1.1, 0.8, 1.1, centerX + 1.5, baseY + fullH + 1.3, spec.z + spec.width * 0.18, 0xc9bca9);
    this.fabric.addBox(2.2, 0.08, 3.4, centerX + 1.1, baseY + fullH + 1.75, spec.z + spec.width * 0.3, accent, 0, 0, -0.08);
    this.metal.addCylinder(0.035, 0.05, 3.2, centerX - 0.8, baseY + fullH + 3.1, spec.z, 0x6f6252, 0, 0, 6);
    this.neon.addBox(0.08, 0.08, 0.08, centerX - 0.8, baseY + fullH + 4.7, spec.z, 0xffd9a1);

    if (this.rng.chance(0.62)) {
      const planterX = centerX + this.rng.range(-2.8, 2.8);
      const planterZ = spec.z + this.rng.range(-spec.width * 0.28, spec.width * 0.28);
      this.planting.addBox(
        2.8,
        0.42,
        1.3,
        planterX,
        baseY + fullH + 0.38,
        planterZ,
        0x4d6738,
      );
      this.planting.addBox(
        2.2,
        0.22,
        0.95,
        planterX,
        baseY + fullH + 0.62,
        planterZ,
        0x66804a,
      );
    }
    if (this.rng.chance(0.35)) {
      const roofZ = spec.z - spec.width * 0.22;
      this.metal.addCylinder(
        0.04,
        0.05,
        1.6,
        centerX + 2.5,
        baseY + fullH + 0.9,
        roofZ,
        0x776653,
        0,
        0,
        6,
      );
      const canopy = new THREE.ConeGeometry(1.25, 0.42, 8);
      const matrix = new THREE.Matrix4().makeTranslation(
        centerX + 2.5,
        baseY + fullH + 1.68,
        roofZ,
      );
      this.fabric.add(canopy, matrix, accent);
      canopy.dispose();
    }

    // Horizontal eyebrow ledges wrapping the corners.
    const ledgeLevels = [baseY + 3.55, baseY + 6.55, baseY + lowerH + 0.2];
    for (const level of ledgeLevels) {
      if (level > baseY + fullH - 0.4) continue;
      this.stucco.addBox(
        spec.depth + 0.9,
        0.18,
        spec.width + 1.0,
        centerX + 0.16,
        level,
        spec.z,
        accent,
      );
      this.stucco.addBox(
        0.34,
        0.1,
        spec.width + 1.16,
        frontX + 0.62,
        level - 0.04,
        spec.z,
        TRIM,
      );
    }
    this.stucco.addBox(spec.depth + 0.35, 0.6, spec.width + 0.35, centerX, baseY + 0.35, spec.z, accent);

    // Fluted pilasters rising into the stepped parapet.
    const pilasterHeight = fullH - 3.4;
    for (const fraction of [-0.33, 0, 0.33]) {
      const z = spec.z + spec.width * fraction;
      this.stucco.addBox(0.62, pilasterHeight, 0.62, frontX + 0.25, baseY + 3.3 + pilasterHeight / 2, z, TRIM);
      for (const flute of [-0.16, 0, 0.16]) {
        this.stucco.addBox(
          0.14,
          pilasterHeight - 0.6,
          0.1,
          frontX + 0.57,
          baseY + 3.55 + pilasterHeight / 2,
          z + flute,
          0xd8d0bd,
        );
      }
      this.uplights.add(
        new THREE.PlaneGeometry(0.9, 4.6),
        new THREE.Matrix4().compose(
          new THREE.Vector3(frontX + 0.58, baseY + 2.6, z),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2, 0)),
          new THREE.Vector3(1, 1, 1),
        ),
        0xffffff,
      );
      this.uplights.add(
        new THREE.PlaneGeometry(1.55, 7.4),
        new THREE.Matrix4().compose(
          new THREE.Vector3(frontX + 0.62, baseY + 7.0, z),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2, 0)),
          new THREE.Vector3(1, 1, 1),
        ),
        0xffffff,
      );
      if (streetFront) {
        this.neon.addCylinder(
          0.1,
          0.14,
          0.18,
          frontX + 0.9,
          baseY + 0.34,
          z,
          0xc8ff86,
          0,
          0,
          8,
        );
        this.cafeGlows.push({
          position: new THREE.Vector3(frontX + 0.9, baseY + 0.46, z),
          color: new THREE.Color(0xc8ff86),
        });
      }
    }

    // Porthole trio and sunburst disc for the camera-facing facades.
    if (streetFront) {
      const portholeY = baseY + fullH - 2.25;
      for (const dz of [-1.2, 0, 1.2]) {
        this.metal.addCylinder(0.42, 0.42, 0.12, frontX + 0.22, portholeY, spec.z + dz, CHROME, 0, Math.PI / 2, 18);
        this.stucco.addCylinder(0.3, 0.3, 0.1, frontX + 0.3, portholeY, spec.z + dz, 0x304454, 0, Math.PI / 2, 18);
      }
      const discY = baseY + lowerH - 0.6;
      this.metal.addCylinder(0.85, 0.85, 0.16, frontX + 0.26, discY, spec.z + spec.width * 0.34, 0xcbb87a, 0, Math.PI / 2, 24);
      for (let ray = 0; ray < 12; ray += 1) {
        const angle = (ray / 12) * Math.PI * 2;
        this.metal.addBox(
          0.08,
          0.1,
          0.55,
          frontX + 0.29,
          discY + Math.sin(angle) * 1.1,
          spec.z + spec.width * 0.34 + Math.cos(angle) * 1.1,
          0xbfae78,
          0,
          angle,
        );
      }
    }

    // Windows, staggered warm lights and storefront glazing.
    const floorHeights: number[] = [];
    for (let y = baseY + 4.65; y < baseY + fullH - 0.9; y += 2.9) floorHeights.push(y);
    const columns = Math.max(3, Math.floor((spec.width - 2.8) / 2.05));
    const columnGap = (spec.width - 3.2) / Math.max(1, columns - 1);
    for (const y of floorHeights) {
      for (let column = 0; column < columns; column += 1) {
        const z = spec.z - spec.width / 2 + 1.6 + column * columnGap;
        if (Math.abs(z - spec.z) < 0.9) continue;
        this.addFrontWindow(frontX, z, y, 1.18, 1.55, litChance);
      }
    }
    const sideColumns = Math.max(2, Math.floor((spec.depth - 3.0) / 2.2));
    for (const y of floorHeights) {
      for (let column = 0; column < sideColumns; column += 1) {
        const x = centerX - spec.depth / 2 + 1.8 + column * ((spec.depth - 3.6) / Math.max(1, sideColumns - 1));
        if (x < centerX - spec.depth / 2 + 1.2) continue;
        this.addSideWindow(x, spec.z + spec.width / 2 + 0.01, y, 1.1, 1.5, litChance * 0.8, 1);
      }
    }

    this.addStorefront(spec, frontX, baseY, litChance, streetFront);

    if (spec.style !== 'standard') {
      this.addMarquee(spec, frontX, baseY);
    } else if (streetFront) {
      this.addTerraceUmb(spec, frontX, baseY, accent, 0.7);
    } else if (this.rng.chance(0.45)) {
      this.addTerraceUmb(spec, frontX, baseY, accent, 0.4);
    }

    this.colliders.push({
      minX: centerX - spec.depth / 2,
      maxX: frontX,
      minZ: spec.z - spec.width / 2,
      maxZ: spec.z + spec.width / 2,
      minY: baseY,
      maxY: baseY + fullH + 2.2,
      tag: 'building',
    });
  }

  private addFrontWindow(
    frontX: number,
    z: number,
    y: number,
    width: number,
    height: number,
    litChance: number,
  ): void {
    this.stucco.addBox(0.14, height + 0.22, width + 0.22, frontX + 0.02, y, z, TRIM);
    this.stucco.addBox(0.18, 0.11, width + 0.4, frontX + 0.2, y - height / 2 - 0.12, z, TRIM);
    const lit = this.rng.chance(litChance);
    const batch = lit ? this.litWindows : this.darkWindows;
    batch.add(
      new THREE.Vector3(frontX + 0.1, y, z),
      new THREE.Quaternion(),
      new THREE.Vector3(0.07, height, width),
      lit ? this.warmWindowColor() : undefined,
    );
    this.stucco.addBox(0.07, height, 0.055, frontX + 0.15, y, z, 0xd8cfbb);
    this.stucco.addBox(0.07, 0.055, width, frontX + 0.15, y + 0.08, z, 0xd8cfbb);
  }

  private addSideWindow(
    x: number,
    sideZ: number,
    y: number,
    width: number,
    height: number,
    litChance: number,
    sign: 1 | -1,
  ): void {
    const z = sideZ + sign * 0.02;
    this.stucco.addBox(width + 0.24, height + 0.22, 0.14, x, y, z, TRIM);
    const lit = this.rng.chance(litChance);
    const batch = lit ? this.litWindows : this.darkWindows;
    batch.add(
      new THREE.Vector3(x, y, z + sign * 0.08),
      new THREE.Quaternion(),
      new THREE.Vector3(width, height, 0.07),
      lit ? this.warmWindowColor() : undefined,
    );
  }

  private warmWindowColor(): THREE.Color {
    const colors = [0xffd9a1, 0xffc47d, 0xffe7c4, 0xf7b06c, 0xffd28a];
    return new THREE.Color(colors[Math.floor(this.rng.next() * colors.length)] ?? 0xffd9a1);
  }

  private addStorefront(
    spec: BuildingSpec,
    frontX: number,
    baseY: number,
    litChance: number,
    streetFront: boolean,
  ): void {
    const bays = Math.max(2, Math.floor(spec.width / 4.0));
    const bayGap = spec.width / bays;
    const doorZ = spec.z + spec.width * 0.5 - 2.1;
    for (let bay = 0; bay < bays; bay += 1) {
      const z = spec.z - spec.width / 2 + bayGap * (bay + 0.5);
      const width = Math.min(3.2, bayGap - 0.95);
      const glassWidth = width * 0.9;
      // Recessed dark reveal, bulkhead and cornice built proud of the stucco.
      this.stucco.addBox(0.2, 3.1, width + 0.42, frontX + 0.05, baseY + 1.62, z, 0x49382d);
      this.stucco.addBox(0.28, 0.64, width + 0.5, frontX + 0.14, baseY + 0.32, z, TRIM);
      this.stucco.addBox(0.3, 0.16, width + 0.56, frontX + 0.16, baseY + 3.16, z, TRIM);
      this.stucco.addBox(0.34, 0.12, width + 0.56, frontX + 0.26, baseY + 0.68, z, 0xddcfb7);
      const lit = this.rng.chance(litChance + 0.32);
      const batch = lit ? this.storefrontLit : this.darkWindows;
      batch.add(
        new THREE.Vector3(frontX + 0.17, baseY + 1.88, z),
        new THREE.Quaternion(),
        new THREE.Vector3(0.06, 2.3, glassWidth),
        lit ? this.warmWindowColor() : undefined,
      );

      // Bronze glazing bars in front of the pane make each bay read as a
      // framed shop window rather than a flat orange slab.
      for (const fraction of [-0.5, -1 / 6, 1 / 6, 0.5]) {
        this.stucco.addBox(
          0.13,
          2.42,
          0.075,
          frontX + 0.23,
          baseY + 1.88,
          z + fraction * glassWidth,
          0x6d5a45,
        );
      }
      this.stucco.addBox(
        0.14,
        0.075,
        glassWidth + 0.12,
        frontX + 0.23,
        baseY + 2.66,
        z,
        0x6d5a45,
      );

      // One recessed entrance door with a brass pull and a warm transom.
      if (Math.abs(z - doorZ) < bayGap * 0.5) {
        const doorLeaf = new THREE.MeshStandardMaterial({
          color: 0x31231e,
          roughness: 0.4,
          metalness: 0.15,
          emissive: 0x6b3420,
          emissiveIntensity: 0.22,
        });
        this.extraMaterials.push(doorLeaf);
        const leaf = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.15, 1.05), doorLeaf);
        leaf.position.set(frontX + 0.3, baseY + 1.2, z + width * 0.18);
        leaf.castShadow = true;
        leaf.receiveShadow = true;
        this.scene.add(leaf);
        this.extraGeometries.push(leaf.geometry);
        this.stucco.addBox(0.16, 2.35, 1.22, frontX + 0.21, baseY + 1.2, z + width * 0.18, 0x7a6247);
        this.stucco.addBox(0.18, 0.1, 1.24, frontX + 0.26, baseY + 2.4, z + width * 0.18, TRIM);
        this.metal.addBox(0.06, 0.34, 0.05, frontX + 0.42, baseY + 1.15, z + width * 0.18 + 0.36, 0xd8b36a);
        this.stucco.addBox(0.58, 0.1, 1.5, frontX + 0.36, baseY + 0.08, z + width * 0.18, 0xd7c5a6);
      }

      if (streetFront) {
        const awningColor = [0xe9a18d, 0x83b8a5, 0xf2d38a][bay % 3] ?? 0xe9a18d;
        this.fabric.addBox(
          2.0,
          0.08,
          width + 0.52,
          frontX + 1.0,
          baseY + 3.32,
          z,
          awningColor,
          0,
          0,
          -0.15,
        );
        this.fabric.addBox(
          0.07,
          0.3,
          width + 0.52,
          frontX + 1.98,
          baseY + 3.14,
          z,
          awningColor,
          0,
          0,
          0,
        );
        this.cafeGlows.push({
          position: new THREE.Vector3(frontX + 0.9, baseY + 2.25, z),
          color: new THREE.Color(0xffb26b),
        });
      }
    }
    this.stucco.addBox(1.2, 2.7, 1.3, frontX + 0.1, baseY + 1.45, spec.z + spec.width * 0.5 - 1.7, 0x3b2a28);
    this.stucco.addBox(1.35, 0.15, 1.5, frontX + 0.15, baseY + 2.85, spec.z + spec.width * 0.5 - 1.7, TRIM);
  }

  private addTerraceUmb(
    spec: BuildingSpec,
    frontX: number,
    baseY: number,
    accent: number,
    chance: number,
  ): void {
    if (!this.rng.chance(chance)) return;
    const count = spec.width > 17 ? 3 : 2;
    // A low tiled terrace platform separates the cafe from the bare sidewalk.
    this.stucco.addBox(
      3.1,
      0.07,
      spec.width * 0.78,
      frontX + 1.5,
      baseY + 0.035,
      spec.z,
      0x8d7660,
    );
    for (let index = 0; index < count; index += 1) {
      const z = spec.z + (index - (count - 1) / 2) * 5.2;
      const x = frontX + 1.35;
      const canopy = new THREE.ConeGeometry(1.45, 0.55, 8, 1, true);
      const matrix = new THREE.Matrix4().makeTranslation(x, baseY + 2.45, z);
      this.fabric.add(canopy, matrix, accent);
      canopy.dispose();
      this.metal.addCylinder(0.035, 0.035, 2.5, x, baseY + 1.25, z, 0x776653, 0, 0, 6);
      this.metal.addCylinder(0.46, 0.5, 0.07, x, baseY + 0.78, z, 0x9a8b76, 0, 0, 12);
      this.metal.addCylinder(0.08, 0.1, 0.76, x, baseY + 0.45, z, 0x7b6b57, 0, 0, 8);
      // Bistro chairs tucked on both sides of every cafe table.
      for (const side of [-1, 1]) {
        const chairZ = z + side * 0.92;
        for (const legX of [-0.16, 0.16]) {
          this.metal.addBox(0.045, 0.44, 0.045, x + legX, baseY + 0.22, chairZ, 0x4d4136);
        }
        this.metal.addBox(0.42, 0.06, 0.4, x, baseY + 0.46, chairZ, 0x8d7a63);
        this.metal.addBox(0.4, 0.44, 0.05, x, baseY + 0.68, chairZ + side * 0.19, 0x6c5a47);
      }
      this.neon.addCylinder(0.055, 0.055, 0.16, x, baseY + 1.08, z, 0xffd6a0, 0, 0, 8);
      this.cafeGlows.push({
        position: new THREE.Vector3(x, baseY + 2.15, z),
        color: new THREE.Color(0xffc17e),
      });
      this.cafeGlows.push({
        position: new THREE.Vector3(x, baseY + 1.1, z),
        color: new THREE.Color(0xffd9a8),
      });
      this.colliders.push({
        minX: x - 0.55,
        maxX: x + 0.55,
        minZ: z - 0.95,
        maxZ: z + 0.95,
        minY: baseY,
        maxY: baseY + 0.82,
        tag: 'cafe-table',
      });
    }
    const terraceDepth = 2.3;
    this.stucco.addBox(0.22, 0.22, spec.width * 0.8, frontX + terraceDepth, baseY + 0.11, spec.z, 0xe8dcc5);
    for (let z = spec.z - spec.width * 0.37; z <= spec.z + spec.width * 0.37; z += 0.55) {
      this.stucco.addBox(0.18, 0.36, 0.18, frontX + terraceDepth, baseY + 0.55, z, 0xf4eedf);
    }
    this.stucco.addBox(0.26, 0.1, spec.width * 0.8, frontX + terraceDepth, baseY + 0.78, spec.z, 0xf4eedf);

    // A visible sidewalk-side bistro set keeps the cafe life readable from
    // the street even where the low terrace rail overlaps the inner tables.
    if (count === 3 || this.rng.chance(0.5)) {
      const streetX = frontX + 2.95;
      const streetZ = spec.z + 1.1;
      this.metal.addCylinder(0.44, 0.48, 0.07, streetX, baseY + 0.74, streetZ, 0xe4d8c1, 0, 0, 12);
      this.metal.addCylinder(0.08, 0.1, 0.72, streetX, baseY + 0.42, streetZ, 0x6e5f4d, 0, 0, 8);
      this.metal.addCylinder(0.26, 0.3, 0.05, streetX, baseY + 0.07, streetZ, 0x5f5243, 0, 0, 10);
      for (const side of [-1, 1]) {
        const chairZ = streetZ + side * 0.9;
        for (const legX of [-0.15, 0.15]) {
          this.metal.addBox(0.045, 0.44, 0.045, streetX + legX, baseY + 0.22, chairZ, 0x4d4136);
        }
        this.metal.addBox(0.42, 0.06, 0.4, streetX, baseY + 0.46, chairZ, 0x8d7a63);
        this.metal.addBox(0.4, 0.44, 0.05, streetX, baseY + 0.68, chairZ + side * 0.19, 0x6c5a47);
      }
      this.neon.addCylinder(0.055, 0.055, 0.16, streetX, baseY + 1.04, streetZ, 0xffd6a0, 0, 0, 8);
      this.cafeGlows.push({
        position: new THREE.Vector3(streetX, baseY + 1.05, streetZ),
        color: new THREE.Color(0xffd9a8),
      });
      this.colliders.push({
        minX: streetX - 0.55,
        maxX: streetX + 0.55,
        minZ: streetZ - 0.95,
        maxZ: streetZ + 0.95,
        minY: baseY,
        maxY: baseY + 1.1,
        tag: 'cafe-table',
      });
    }
  }

  private addMarquee(spec: BuildingSpec, frontX: number, baseY: number): void {
    const isCarlyle = spec.style === 'carlyle';
    const width = spec.width * 0.72;
    const canopyY = baseY + 3.8;
    const signY = baseY + 4.7;
    this.stucco.addBox(3.2, 0.28, width, frontX + 1.55, canopyY, spec.z, isCarlyle ? 0xf6efe1 : 0xf7e5c4);
    this.stucco.addBox(3.0, 0.12, width - 0.5, frontX + 1.52, canopyY - 0.16, spec.z, 0x3b2e31);
    this.neon.addBox(3.15, 0.06, width, frontX + 1.57, canopyY - 0.1, spec.z, isCarlyle ? 0xff4f9a : 0x57e7e4);
    this.stucco.addBox(0.32, 1.5, width * 0.46, frontX + 3.15, signY, spec.z, 0x241c22);
    this.stucco.addBox(0.42, 0.12, width * 0.52, frontX + 3.16, signY - 0.8, spec.z, TRIM);
    this.stucco.addBox(0.42, 0.12, width * 0.52, frontX + 3.16, signY + 0.8, spec.z, TRIM);

    const text = isCarlyle ? 'The CARLYLE' : 'CRESCENT';
    const color = isCarlyle ? '#ff78b0' : '#8cfff5';
    const texture = neonSignTexture(text, color);
    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    const signWidth = width * 0.42;
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(signWidth, width * 0.105),
      material,
    );
    sign.position.set(frontX + 3.32, signY, spec.z);
    sign.rotation.y = Math.PI / 2;
    this.scene.add(sign);
    this.signMaterials.push(material);
    this.extraGeometries.push(sign.geometry);

    const edgeColor = isCarlyle ? 0xff4f9a : 0x57e7e4;
    this.neon.addBox(0.07, 0.07, signWidth + 0.2, frontX + 3.36, signY + 0.78, spec.z, edgeColor);
    this.neon.addBox(0.07, 0.07, signWidth + 0.2, frontX + 3.36, signY - 0.78, spec.z, edgeColor);
    this.neon.addBox(0.07, 1.56, 0.07, frontX + 3.36, signY, spec.z - signWidth / 2 - 0.1, edgeColor);
    this.neon.addBox(0.07, 1.56, 0.07, frontX + 3.36, signY, spec.z + signWidth / 2 + 0.1, edgeColor);

    if (isCarlyle) {
      const sideMaterial = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        side: THREE.DoubleSide,
      });
      // Mount the south-facing marquee proud of the upper-floor windows so no
      // stucco panel or glazing bar can clip through the sign face.
      const sideZ = spec.z + spec.width / 2 + 0.58;
      this.stucco.addBox(
        5.2,
        1.65,
        0.2,
        frontX - 4.2,
        signY,
        sideZ,
        0x241c22,
      );
      this.stucco.addBox(
        5.7,
        0.16,
        1.05,
        frontX - 4.2,
        signY + 0.95,
        sideZ - 0.3,
        0xf6efe1,
      );
      this.stucco.addBox(
        0.22,
        0.85,
        0.72,
        frontX - 6.55,
        signY - 0.75,
        sideZ - 0.32,
        0xd8cdb9,
      );
      this.stucco.addBox(
        0.22,
        0.85,
        0.72,
        frontX - 1.85,
        signY - 0.75,
        sideZ - 0.32,
        0xd8cdb9,
      );
      const sideSign = new THREE.Mesh(new THREE.PlaneGeometry(4.8, 1.2), sideMaterial);
      sideSign.position.set(frontX - 4.2, signY, sideZ + 0.12);
      this.scene.add(sideSign);
      this.signMaterials.push(sideMaterial);
      this.extraGeometries.push(sideSign.geometry);
      this.neon.addBox(4.98, 0.07, 0.07, frontX - 4.2, signY + 0.7, sideZ + 0.14, 0xff4f9a);
      this.neon.addBox(4.98, 0.07, 0.07, frontX - 4.2, signY - 0.7, sideZ + 0.14, 0xff4f9a);
      this.neon.addBox(0.07, 1.47, 0.07, frontX - 6.66, signY, sideZ + 0.14, 0xff4f9a);
      this.neon.addBox(0.07, 1.47, 0.07, frontX - 1.74, signY, sideZ + 0.14, 0xff4f9a);
    }

    const glowMaterial = new THREE.SpriteMaterial({
      map: glowTexture(),
      color: isCarlyle ? 0xff5293 : 0x66f7ee,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    const glow = new THREE.Sprite(glowMaterial);
    glow.position.set(frontX + 3.44, signY, spec.z);
    glow.scale.set(width * 1.05, 3.2, 1);
    this.scene.add(glow);
    this.signMaterials.push(glowMaterial);

    const canopyLight = new THREE.PointLight(isCarlyle ? 0xff6fa8 : 0x79f2e6, 38, 14, 2);
    canopyLight.position.set(frontX + 1.6, canopyY - 0.5, spec.z);
    this.scene.add(canopyLight);
    const underglowMaterial = new THREE.MeshBasicMaterial({
      color: isCarlyle ? 0xff5f9f : 0x6ef4ea,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const underglow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.7, width * 0.62),
      underglowMaterial,
    );
    underglow.rotation.x = Math.PI / 2;
    underglow.position.set(frontX + 1.6, canopyY - 0.17, spec.z);
    this.scene.add(underglow);
    this.signMaterials.push(underglowMaterial);
    this.extraGeometries.push(underglow.geometry);
    const warmLight = new THREE.PointLight(0xffb16d, 22, 11, 2);
    warmLight.position.set(frontX + 1.6, baseY + 2.2, spec.z + width * 0.28);
    this.scene.add(warmLight);

    const spot = new THREE.SpotLight(0x9eff4c, 92, 24, Math.PI * 0.24, 0.92, 1.5);
    spot.position.set(frontX + 3.4, baseY + 0.7, spec.z + spec.width * 0.34);
    spot.target.position.set(frontX - 0.5, baseY + 9.5, spec.z + spec.width * 0.34);
    this.scene.add(spot, spot.target);
    const spot2 = new THREE.SpotLight(0x9eff4c, 92, 24, Math.PI * 0.24, 0.92, 1.5);
    spot2.position.set(frontX + 3.4, baseY + 0.7, spec.z - spec.width * 0.34);
    spot2.target.position.set(frontX - 0.5, baseY + 9.5, spec.z - spec.width * 0.34);
    this.scene.add(spot2, spot2.target);
    const spot3 = new THREE.SpotLight(0x9eff4c, 108, 26, Math.PI * 0.29, 0.94, 1.4);
    spot3.position.set(frontX + 3.6, baseY + 0.65, spec.z);
    spot3.target.position.set(frontX - 0.6, baseY + 12.0, spec.z);
    this.scene.add(spot3, spot3.target);

    // A long terrace and umbrellas under the marquee.
    this.addTerraceUmb(spec, frontX, baseY, isCarlyle ? 0xf3e3d0 : 0xf7ecd6, 1.0);
  }

  private buildSkyline(): void {
    const skylineMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.05,
      envMapIntensity: 0.55,
    });
    this.extraMaterials.push(skylineMaterial);
    const batch = new GeometryBatch();
    const layers = [
      {
        count: 26,
        xMin: 176,
        xSpan: 28,
        zMin: -212,
        zStep: 17,
        hMin: 15,
        hMax: 42,
        colors: [0xa3798b, 0xb08890, 0xb98d8c, 0x9b7488, 0xc09a98, 0xaa8495],
      },
      {
        count: 22,
        xMin: 218,
        xSpan: 46,
        zMin: -252,
        zStep: 24,
        hMin: 24,
        hMax: 66,
        colors: [0x8d7188, 0x9b7d91, 0xa98793, 0x7f6884, 0xb1909a, 0x947487],
      },
      {
        count: 18,
        xMin: 276,
        xSpan: 96,
        zMin: -304,
        zStep: 38,
        hMin: 20,
        hMax: 54,
        colors: [0x7e687f, 0x8c7287, 0x987c8d, 0x73617b, 0xa18490],
      },
    ] as const;

    for (const layer of layers) {
      for (let index = 0; index < layer.count; index += 1) {
        const x = -(layer.xMin + this.rng.range(0, layer.xSpan));
        const z = layer.zMin + index * layer.zStep + this.rng.range(-7, 7);
        const width = this.rng.range(9, 18);
        const depth = this.rng.range(9, 17);
        const height = this.rng.range(layer.hMin, layer.hMax);
        const color = this.rng.pick(layer.colors);
        const shadowColor = new THREE.Color(color).multiplyScalar(0.68);
        const trimColor = new THREE.Color(color).lerp(new THREE.Color(0xd9c6b6), 0.32);
        const crownH = height * 0.12;

        // A raised sidewalk plinth grounds each tower in the distant grid.
        batch.addBox(width + 6.4, 0.24, depth + 6.4, x, 0.04, z, 0x9c8a78);
        batch.addBox(width + 5.2, 0.12, depth + 5.2, x, 0.2, z, 0xb7a58f);

        // Podium and shaft, with a lighter sunset-catching east facade.
        batch.addBox(width + 2.4, height * 0.16, depth + 2.4, x, height * 0.08, z, shadowColor);
        batch.addBox(width, height, depth, x, height * 0.5, z, color);
        batch.addBox(
          width + 0.55,
          0.22,
          depth + 0.55,
          x,
          height * 0.18,
          z,
          trimColor,
        );

        // Stepped ziggurat crown, roof plant and spire.
        batch.addBox(width * 0.82, crownH, depth * 0.82, x, height + crownH / 2, z, color);
        batch.addBox(
          width * 0.57,
          crownH * 0.72,
          depth * 0.57,
          x,
          height + crownH + crownH * 0.36,
          z,
          trimColor,
        );
        if (this.rng.chance(0.7)) {
          const spire = this.rng.range(4, 11);
          batch.addCylinder(
            0.07,
            0.13,
            spire,
            x,
            height + crownH * 1.7 + spire / 2,
            z,
            0x6d6075,
            0,
            0,
            5,
          );
          batch.addBox(
            0.35,
            0.2,
            0.35,
            x,
            height + crownH * 0.7,
            z,
            0xc8a1a4,
          );
        }
        if (this.rng.chance(0.55)) {
          const tankX = x + this.rng.range(-width * 0.2, width * 0.2);
          const tankZ = z + this.rng.range(-depth * 0.2, depth * 0.2);
          batch.addCylinder(
            1.0,
            1.1,
            1.8,
            tankX,
            height + 1.4,
            tankZ,
            shadowColor,
            0,
            0,
            8,
          );
          batch.addCylinder(
            0.9,
            0.9,
            0.5,
            tankX,
            height + 2.5,
            tankZ,
            0x5f536a,
            0,
            0,
            8,
          );
        }
        batch.addBox(
          width * 0.28,
          1.4,
          depth * 0.24,
          x + width * 0.18,
          height + 0.7,
          z - depth * 0.2,
          shadowColor,
        );

        // Vertical piers, cornice bands and corner quoins carry Art Deco rhythm
        // all the way up each tower silhouette.
        const columns = Math.max(3, Math.floor(width / 3.4));
        for (let col = 0; col <= columns; col += 1) {
          const zOffset = -width / 2 + (col / columns) * width;
          batch.addBox(
            0.34,
            height * 0.9,
            0.34,
            x + width / 2 + 0.08,
            height * 0.47,
            z + zOffset,
            trimColor,
          );
        }
        for (let y = 4.2; y < height - 2; y += 5.8) {
          batch.addBox(width + 0.5, 0.16, depth + 0.5, x, y, z, shadowColor);
        }
        for (const zSide of [-1, 1]) {
          batch.addBox(
            0.5,
            height * 0.88,
            0.5,
            x + width / 2,
            height * 0.47,
            z + zSide * (depth / 2 + 0.02),
            trimColor,
          );
        }

        // Window grids on the east and south faces, staggered so the night
        // skyline reads as occupied architecture rather than flat boxes.
        const rows = Math.max(3, Math.floor((height - 5) / 3.6));
        const windowCols = Math.max(2, Math.floor(width / 3.1));
        for (let row = 0; row < rows; row += 1) {
          const wy = 3.4 + row * 3.6;
          for (let col = 0; col < windowCols; col += 1) {
            const wz =
              z - width / 2 + 1.6 + (col / Math.max(1, windowCols - 1)) * (width - 3.2);
            const lit = this.rng.chance(layer.count > 20 ? 0.13 : 0.22);
            const batchTarget = lit ? this.litWindows : this.darkWindows;
            batchTarget.add(
              new THREE.Vector3(x + width / 2 + 0.22, wy, wz),
              new THREE.Quaternion(),
              new THREE.Vector3(0.06, 1.15, 0.78),
              lit ? this.warmWindowColor() : undefined,
            );
          }
        }
        const sideRows = Math.max(2, Math.floor((height - 5) / 4.4));
        const sideCols = Math.max(2, Math.floor(width / 3.4));
        for (let row = 0; row < sideRows; row += 1) {
          const wy = 4.0 + row * 4.4;
          for (let col = 0; col < sideCols; col += 1) {
            const wx =
              x - width / 2 + 1.8 + (col / Math.max(1, sideCols - 1)) * (width - 3.6);
            const lit = this.rng.chance(layer.count > 20 ? 0.1 : 0.18);
            const batchTarget = lit ? this.litWindows : this.darkWindows;
            batchTarget.add(
              new THREE.Vector3(wx, wy, z + depth / 2 + 0.22),
              new THREE.Quaternion(),
              new THREE.Vector3(0.78, 1.05, 0.06),
              lit ? this.warmWindowColor() : undefined,
            );
          }
        }
      }
    }

    const mesh = batch.build(skylineMaterial, 'skyline', false, false);
    if (mesh) {
      mesh.frustumCulled = true;
      this.scene.add(mesh);
    }
    batch.dispose();
  }

  private buildStreetFurniture(): void {
    const lampZs: number[] = [];
    for (let z = -124; z <= 124; z += 21) lampZs.push(z);
    for (const z of lampZs) {
      if (Math.abs(z) < 13) continue;
      for (const x of [-5.4, 12.5]) {
        if (
          x > 0 &&
          (Math.abs(z) < 8.5 ||
            Math.abs(z - 48) < 8.5 ||
            Math.abs(z + 48) < 8.5)
        ) {
          continue;
        }
        this.addStreetLamp(x, z);
      }
    }
    for (let z = -118; z <= 118; z += 18) {
      if (Math.abs(z) < 5) continue;
      this.palmLineAt(-5.7, z, 0.15, 7.2, 9.6, 0xffffff);
      // Keep the three 12m seawall ramp landings and the central crosswalk
      // completely clear of trunks and fronds.
      const eastZ = z + 8;
      const blocksRamp =
        Math.abs(eastZ) < 8.5 ||
        Math.abs(eastZ - 48) < 8.5 ||
        Math.abs(eastZ + 48) < 8.5;
      if (!blocksRamp) this.palmLineAt(12.7, eastZ, 0.15, 6.4, 8.8, 0xf8f2dd);
    }
    for (let z = -120; z <= 120; z += 12) {
      if (Math.abs(z) < 8) continue;
      this.palmLineAt(-28.5, z, 0.15, 5.8, 8.0, 0xf4eedb);
    }
    // Shade trees along the west avenues knit the grid together and break up
    // the long asphalt distances seen from the aerial review pose.
    for (const avenueX of [-58, -88, -118, -148]) {
      for (let z = -142; z <= 142; z += 23) {
        if ([-80, -40, 0, 40, 80].some((roadZ) => Math.abs(z - roadZ) < 9)) {
          continue;
        }
        if (Math.hypot(avenueX + 56, z) < 36) continue;
        if (Math.hypot(avenueX + 110, z) < 34) continue;
        for (const side of [-1, 1]) {
          if (!this.rng.chance(0.82)) continue;
          this.palmLineAt(
            avenueX + side * 7.4,
            z + this.rng.range(-1.4, 1.4),
            0.15,
            5.8,
            8.8,
            side < 0 ? 0xffffff : 0xf8f2dd,
          );
        }
      }
    }
    this.addStreetSigns();
  }

  private addStreetLamp(x: number, z: number): void {
    this.metal.addCylinder(0.07, 0.11, 4.4, x, 2.35, z, 0x3f3a36, 0, 0, 8);
    this.metal.addBox(1.2, 0.1, 0.12, x + 0.5, 4.5, z, 0x3f3a36);
    this.metal.addBox(0.35, 0.18, 0.35, x + 1.04, 4.44, z, 0x2f2b29);
    this.neon.addBox(0.28, 0.2, 0.28, x + 1.04, 4.34, z, 0xffd19a);
    this.lampGlows.push({
      position: new THREE.Vector3(x + 1.04, 4.3, z),
      color: new THREE.Color(0xffc983),
    });
  }

  private palmLineAt(
    x: number,
    z: number,
    groundY: number,
    minHeight: number,
    maxHeight: number,
    tint: number,
  ): void {
    this.palms.push({
      x: x + this.rng.range(-0.12, 0.12),
      z,
      groundY,
      height: this.rng.range(minHeight, maxHeight),
      scale: this.rng.range(0.82, 1.06),
      yaw: this.rng.range(0, Math.PI * 2),
      tint,
    });
  }

  private addStreetSigns(): void {
    const signSpecs = [
      { text: 'OCEAN DRIVE', x: -4.1, z: 7.1, yaw: 0.18 },
      { text: 'SUNSET CROSS ST', x: -8.8, z: 6.6, yaw: Math.PI / 2 + 0.1 },
    ];
    for (const spec of signSpecs) {
      this.metal.addCylinder(0.045, 0.06, 2.8, spec.x, 1.55, spec.z, 0x3f3a36, 0, 0, 8);
      const material = new THREE.MeshBasicMaterial({
        map: streetSignTexture(spec.text),
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 0.5), material);
      mesh.position.set(spec.x, 2.9, spec.z);
      mesh.rotation.y = spec.yaw;
      this.scene.add(mesh);
      this.signMaterials.push(material);
      this.extraGeometries.push(mesh.geometry);
    }
  }

  private flush(): void {
    const stucco = this.stucco.build(this.stuccoMaterial, 'city-stucco', true, true);
    if (stucco) this.scene.add(stucco);
    const metal = this.metal.build(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.35,
        metalness: 0.7,
        envMapIntensity: 1.1,
      }),
      'city-metal',
      true,
      true,
    );
    if (metal) {
      this.scene.add(metal);
      this.extraMaterials.push(metal.material as THREE.Material);
    }
    const fabric = this.fabric.build(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.92,
        metalness: 0.01,
        side: THREE.DoubleSide,
      }),
      'city-fabric',
      true,
      true,
    );
    if (fabric) {
      this.scene.add(fabric);
      this.extraMaterials.push(fabric.material as THREE.Material);
    }
    const neon = this.neon.build(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        vertexColors: true,
        toneMapped: false,
      }),
      'city-neon',
      false,
      false,
    );
    if (neon) {
      this.scene.add(neon);
      this.extraMaterials.push(neon.material as THREE.Material);
    }
    const marks = this.marks.build(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.58,
        metalness: 0.02,
      }),
      'road-markings',
      false,
      true,
    );
    if (marks) {
      this.scene.add(marks);
      this.extraMaterials.push(marks.material as THREE.Material);
    }
    const planting = this.planting.build(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.9,
        metalness: 0.01,
      }),
      'city-planting',
      true,
      true,
    );
    if (planting) {
      this.scene.add(planting);
      this.extraMaterials.push(planting.material as THREE.Material);
    }

    const dark = this.darkWindows.build(
      this.windowGeometry,
      this.windowMaterial,
      'dark-windows',
      false,
      true,
    );
    if (dark) this.scene.add(dark);
    const lit = this.litWindows.build(
      this.windowGeometry,
      this.litWindowMaterial,
      'lit-windows',
      false,
      false,
    );
    if (lit) this.scene.add(lit);
    const storefront = this.storefrontLit.build(
      this.windowGeometry,
      this.storefrontMaterial,
      'storefront-glow',
      false,
      false,
    );
    if (storefront) this.scene.add(storefront);

    if (this.uplights.size > 0) {
      const material = new THREE.MeshBasicMaterial({
        map: uplightTexture('#8fe63f'),
        color: 0xffffff,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const mesh = this.uplights.build(material, 'pilaster-uplights', false, false);
      if (mesh) this.scene.add(mesh);
      this.signMaterials.push(material);
    }

    this.addGlowPoints(this.lampGlows, 1.8, 0.85);
    this.addGlowPoints(this.cafeGlows, 0.9, 0.62);
  }

  private addGlowPoints(points: readonly GlowPoint[], size: number, opacity: number): void {
    if (points.length === 0) return;
    const positions = new Float32Array(points.length * 3);
    const colors = new Float32Array(points.length * 3);
    points.forEach((point, index) => {
      positions[index * 3] = point.position.x;
      positions[index * 3 + 1] = point.position.y;
      positions[index * 3 + 2] = point.position.z;
      colors[index * 3] = point.color.r;
      colors[index * 3 + 1] = point.color.g;
      colors[index * 3 + 2] = point.color.b;
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const material = new THREE.PointsMaterial({
      map: glowTexture(),
      size,
      sizeAttenuation: true,
      transparent: true,
      opacity,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexColors: true,
      toneMapped: false,
    });
    const cloud = new THREE.Points(geometry, material);
    cloud.frustumCulled = false;
    this.scene.add(cloud);
    this.extraMaterials.push(material);
    this.extraGeometries.push(geometry);
  }
}
