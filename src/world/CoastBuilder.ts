import * as THREE from 'three';
import type { AabbCollider } from '../types/protocol';
import type { AssetLibrary } from './AssetLibrary';
import { GeometryBatch } from './batch';
import {
  contactShadowTexture,
  glowTexture,
  lawnTexture,
  pavementTexture,
  sandRippleTexture,
  wrackTexture,
} from '../render/proceduralTextures';
import { createContactShadow, shadowMaterial } from './batch';
import type { Rng } from './math';
import type { PalmPlacement } from './palms';

interface TowerPalette {
  body: number;
  accentA: number;
  accentB: number;
  roof: number;
  rail: number;
  timber: number;
}

const RAMP_CENTERS = [-48, 0, 48];
const RAMP_WIDTH = 12;
const PARK_Y = 0.15;
const BEACH_Y = -0.35;
const SHORE_X = 96;

/**
 * Builds the eastern coastal strip: palm park, three seawall ramps, white sand,
 * stilt lifeguard towers and the animated sunset ocean.
 */
export class CoastBuilder {
  private readonly stucco = new GeometryBatch();
  private readonly concrete = new GeometryBatch();
  private readonly timber = new GeometryBatch();
  private readonly metal = new GeometryBatch();
  private readonly fabric = new GeometryBatch();
  private readonly planting = new GeometryBatch();
  private readonly neon = new GeometryBatch();
  private readonly glowPoints: Array<{ position: THREE.Vector3; color: THREE.Color }> = [];
  private readonly extraMaterials: THREE.Material[] = [];
  private readonly extraTextures: THREE.Texture[] = [];
  private readonly extraGeometries: THREE.BufferGeometry[] = [];
  private readonly shadowMat: THREE.MeshBasicMaterial;
  private oceanMaterial!: THREE.ShaderMaterial;
  private foamMaterial!: THREE.ShaderMaterial;
  private swashMaterial!: THREE.ShaderMaterial;
  private elapsed = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly assets: AssetLibrary,
    private readonly colliders: AabbCollider[],
    private readonly palms: PalmPlacement[],
    private readonly rng: Rng,
  ) {
    this.shadowMat = shadowMaterial(contactShadowTexture(), 0.38);
  }

  build(): void {
    this.buildPark();
    this.buildOuterDunes();
    this.buildRamps();
    this.buildSeawall();
    this.buildBeach();
    this.buildOcean();
    this.buildLifeguardTowers();
    this.buildBeachFurniture();
    this.buildParkDetails();
    this.flush();
  }

  update(dt: number): void {
    this.elapsed += dt;
    if (this.oceanMaterial) this.oceanMaterial.uniforms.uTime!.value = this.elapsed;
    if (this.foamMaterial) this.foamMaterial.uniforms.uTime!.value = this.elapsed;
    if (this.swashMaterial) this.swashMaterial.uniforms.uTime!.value = this.elapsed;
  }

  setSunDirection(direction: THREE.Vector3): void {
    if (!this.oceanMaterial) return;
    (this.oceanMaterial.uniforms.uSunDir!.value as THREE.Vector3)
      .copy(direction)
      .normalize();
  }

  dispose(): void {
    for (const material of this.extraMaterials) material.dispose();
    for (const texture of this.extraTextures) texture.dispose();
    for (const geometry of this.extraGeometries) geometry.dispose();
    this.oceanMaterial?.dispose();
    this.foamMaterial?.dispose();
    this.swashMaterial?.dispose();
    this.shadowMat.dispose();
  }

  private buildPark(): void {
    const lawn = lawnTexture().clone();
    lawn.repeat.set(1, 1);
    lawn.needsUpdate = true;
    const lawnMaterial = new THREE.MeshStandardMaterial({
      map: lawn,
      color: 0x9eb36b,
      roughness: 0.92,
      metalness: 0.0,
    });
    this.extraMaterials.push(lawnMaterial);
    this.extraTextures.push(lawn);
    const gaps: Array<[number, number]> = [
      [-132, -54],
      [-42, -6],
      [6, 42],
      [54, 132],
    ];
    for (const [zMin, zMax] of gaps) {
      const depth = zMax - zMin;
      const geometry = new THREE.PlaneGeometry(20, depth);
      geometry.rotateX(-Math.PI / 2);
      const uv = geometry.getAttribute('uv');
      for (let index = 0; index < uv.count; index += 1) {
        uv.setXY(index, uv.getX(index) * 2.0, uv.getY(index) * (depth / 10));
      }
      uv.needsUpdate = true;
      const mesh = new THREE.Mesh(geometry, lawnMaterial);
      mesh.position.set(24, PARK_Y, (zMin + zMax) / 2);
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    }

    const cobble = this.assets.textureSet('cobblestone_01');
    const pathNormal = cobble?.normal.clone() ?? null;
    const pathRough = cobble?.roughness.clone() ?? null;
    if (pathNormal) {
      pathNormal.wrapS = THREE.RepeatWrapping;
      pathNormal.wrapT = THREE.RepeatWrapping;
      pathNormal.repeat.set(0.6, 10);
      pathNormal.needsUpdate = true;
      this.extraTextures.push(pathNormal);
    }
    if (pathRough) {
      pathRough.wrapS = THREE.RepeatWrapping;
      pathRough.wrapT = THREE.RepeatWrapping;
      pathRough.repeat.set(0.6, 10);
      pathRough.needsUpdate = true;
      this.extraTextures.push(pathRough);
    }
    const pathMaterial = new THREE.MeshStandardMaterial({
      map: pavementTexture(),
      normalMap: pathNormal,
      normalScale: new THREE.Vector2(0.18, 0.18),
      roughnessMap: pathRough,
      color: 0xffffff,
      roughness: 0.85,
      metalness: 0.01,
      envMapIntensity: 0.4,
    });
    this.extraMaterials.push(pathMaterial);
    for (const [zMin, zMax] of gaps) {
      const depth = zMax - zMin;
      const pathGeometry = new THREE.PlaneGeometry(2.6, depth);
      pathGeometry.rotateX(-Math.PI / 2);
      const path = new THREE.Mesh(pathGeometry, pathMaterial);
      path.position.set(20.0, PARK_Y + 0.012, (zMin + zMax) / 2);
      path.receiveShadow = true;
      this.scene.add(path);
      this.extraGeometries.push(pathGeometry);
      const seawallPathGeometry = new THREE.PlaneGeometry(2.3, depth);
      seawallPathGeometry.rotateX(-Math.PI / 2);
      const seawallPath = new THREE.Mesh(seawallPathGeometry, pathMaterial);
      seawallPath.position.set(31.8, PARK_Y + 0.012, (zMin + zMax) / 2);
      seawallPath.receiveShadow = true;
      this.scene.add(seawallPath);
      this.extraGeometries.push(seawallPathGeometry);
    }

    // A low coral paver border keeps the park from feeling like floating grass.
    this.concrete.addBox(20.4, 0.12, 0.36, 24, PARK_Y - 0.02, -54, 0xdbc8aa);
    this.concrete.addBox(20.4, 0.12, 0.36, 24, PARK_Y - 0.02, 54, 0xdbc8aa);

    // Dense lawn-edge hedges, with the central view corridor left open.
    for (let z = -124; z <= 124; z += 15) {
      if (Math.abs(z) < 10 || Math.abs(z - 48) < 8 || Math.abs(z + 48) < 8) continue;
      for (const x of [14.8, 33.0]) {
        this.planting.addBox(1.8, 0.75, 5.8, x, PARK_Y + 0.38, z, 0x3e6138);
        this.planting.addBox(1.55, 0.3, 5.3, x, PARK_Y + 0.8, z, 0x537742);
      }
    }

    // Framing palms: tall pairs flank the eastward sightline without blocking it.
    const palmRows: Array<[number, number, number]> = [];
    const clearOfRamps = (z: number): boolean =>
      Math.abs(z) >= 8.5 &&
      Math.abs(z - 48) >= 8.5 &&
      Math.abs(z + 48) >= 8.5;
    for (let z = -126; z <= 126; z += 12) {
      if (Math.abs(z) < 9) continue;
      if (Math.abs(z + 48) < 8 || Math.abs(z - 48) < 8) continue;
      palmRows.push([16.8, z, 0.15]);
      if (clearOfRamps(z + 5.5)) palmRows.push([30.5, z + 5.5, 0.15]);
    }
    for (const [x, z, groundY] of palmRows) {
      this.palms.push({
        x: x + this.rng.range(-0.4, 0.4),
        z: z + this.rng.range(-0.4, 0.4),
        groundY,
        height: this.rng.range(8.4, 12.2),
        scale: this.rng.range(0.95, 1.22),
        yaw: this.rng.range(0, Math.PI * 2),
        tint: 0xffffff,
      });
    }
    for (const z of [-11.5, 11.5]) {
      for (const [x, h] of [
        [18.2, 10.5],
        [27.5, 9.4],
      ] as const) {
        this.palms.push({
          x,
          z,
          groundY: PARK_Y,
          height: h + this.rng.range(-0.5, 0.5),
          scale: 1.08,
          yaw: this.rng.range(0, Math.PI * 2),
          tint: 0xffffff,
        });
      }
    }

    // Benches face the ocean along the promenade.
    for (let z = -108; z <= 108; z += 24) {
      if (Math.abs(z) < 11) continue;
      this.addBench(22.3, z, Math.PI / 2);
    }
  }

  private buildOuterDunes(): void {
    // Beyond the playable promenade the coast continues as a soft vegetated
    // dune bank, so the sand never appears as a bright strip floating beside
    // the city base.
    const duneMap = sandRippleTexture().clone();
    duneMap.repeat.set(2, 150);
    duneMap.needsUpdate = true;
    this.extraTextures.push(duneMap);
    const duneMaterial = new THREE.MeshStandardMaterial({
      map: duneMap,
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.95,
      metalness: 0.0,
      envMapIntensity: 0.4,
    });
    this.extraMaterials.push(duneMaterial);
    const sand = new THREE.Color(0xc8b27f);
    const grass = new THREE.Color(0x82925a);
    const dry = new THREE.Color(0xd9c693);
    const duneHeight = (x: number): number =>
      THREE.MathUtils.lerp(
        0.12,
        -0.33,
        THREE.MathUtils.smoothstep(
          THREE.MathUtils.clamp((x - 14) / 20, 0, 1),
          0.18,
          0.86,
        ),
      );
    const buildDune = (centerZ: number): void => {
      const geometry = new THREE.PlaneGeometry(20, 1364, 12, 120);
      geometry.rotateX(-Math.PI / 2);
      const position = geometry.getAttribute('position');
      const colors = new Float32Array(position.count * 3);
      for (let index = 0; index < position.count; index += 1) {
        const x = position.getX(index) + 24;
        const z = position.getZ(index) + centerZ;
        const t = THREE.MathUtils.clamp((x - 14) / 20, 0, 1);
        const ripple =
          Math.sin(z * 0.045 + x * 0.4) * 0.065 +
          Math.sin(z * 0.11 - x * 0.22) * 0.035;
        position.setY(index, duneHeight(x) + ripple);
        const green =
          (1 - THREE.MathUtils.smoothstep(t, 0.18, 0.72)) *
          (0.55 + Math.sin(z * 0.08 + x) * 0.18);
        const color = sand
          .clone()
          .lerp(grass, green)
          .lerp(dry, 0.18 + Math.sin(z * 0.21) * 0.08);
        colors[index * 3] = color.r;
        colors[index * 3 + 1] = color.g;
        colors[index * 3 + 2] = color.b;
      }
      position.needsUpdate = true;
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geometry.computeVertexNormals();
      const dunes = new THREE.Mesh(geometry, duneMaterial);
      dunes.position.set(0, 0, centerZ);
      dunes.receiveShadow = true;
      this.scene.add(dunes);
      this.extraGeometries.push(geometry);
    };
    buildDune(-818);
    buildDune(818);

    // Scrub and palms continue the park rhythm into the haze beyond the
    // playable Z limits.
    for (let z = -860; z <= 860; z += 15) {
      if (Math.abs(z) < 138) continue;
      const shrubX = this.rng.range(16.2, 20.5);
      const shrubH = this.rng.range(0.35, 0.9);
      this.planting.addBox(
        this.rng.range(1.4, 3.2),
        shrubH,
        this.rng.range(0.9, 1.8),
        shrubX,
        duneHeight(shrubX) + shrubH * 0.5,
        z + this.rng.range(-3, 3),
        this.rng.pick([0x4d673a, 0x5f7a45, 0x7b8b52]),
      );
      if (Math.abs(z) % 30 < 15) {
        const palmX = this.rng.range(15.5, 18.8);
        this.palms.push({
          x: palmX,
          z: z + this.rng.range(-2.2, 2.2),
          groundY: duneHeight(palmX) + 0.01,
          height: this.rng.range(6.4, 9.8),
          scale: this.rng.range(0.8, 1.05),
          yaw: this.rng.range(0, Math.PI * 2),
          tint: 0xffffff,
        });
      }
    }
  }

  private buildRamps(): void {
    const concreteMaterial = new THREE.MeshStandardMaterial({
      color: 0xd9ccb8,
      roughness: 0.82,
      metalness: 0.02,
    });
    this.extraMaterials.push(concreteMaterial);
    const slope = Math.atan2(BEACH_Y - PARK_Y, 20);
    for (const centerZ of RAMP_CENTERS) {
      const ramp = new THREE.Mesh(new THREE.BoxGeometry(20.4, 0.22, RAMP_WIDTH), concreteMaterial);
      ramp.position.set(24, (PARK_Y + BEACH_Y) / 2 - 0.11, centerZ);
      ramp.rotation.z = slope;
      ramp.castShadow = true;
      ramp.receiveShadow = true;
      this.scene.add(ramp);
      this.extraGeometries.push(ramp.geometry);

      // Side cheeks and soft amber edge lines.
      for (const edge of [-1, 1]) {
        const z = centerZ + edge * (RAMP_WIDTH / 2 + 0.22);
        const curb = new THREE.Mesh(
          new THREE.BoxGeometry(20.4, 0.42, 0.42),
          concreteMaterial,
        );
        curb.position.set(24, (PARK_Y + BEACH_Y) / 2 + 0.08, z);
        curb.rotation.z = slope;
        curb.castShadow = true;
        curb.receiveShadow = true;
        this.scene.add(curb);
        this.extraGeometries.push(curb.geometry);
        this.concrete.addBox(19.7, 0.02, 0.15, 24, (PARK_Y + BEACH_Y) / 2 + 0.125, z - edge * 0.5, 0xf3c56e, 0, 0, slope);
      }
      for (let stripe = -2; stripe <= 2; stripe += 1) {
        this.concrete.addBox(
          1.1,
          0.02,
          0.28,
          31.2,
          BEACH_Y + 0.16,
          centerZ + stripe * 1.6,
          0xf7ead2,
        );
      }

      // Balanced ramp lamps.
      for (const z of [centerZ - 6.8, centerZ + 6.8]) {
        this.metal.addCylinder(0.055, 0.075, 2.3, 16.2, PARK_Y + 1.15, z, 0x4c463f, 0, 0, 8);
        this.metal.addBox(0.28, 0.2, 0.28, 16.2, PARK_Y + 2.3, z, 0x3e3933);
        this.glowPoints.push({
          position: new THREE.Vector3(16.2, PARK_Y + 2.22, z),
          color: new THREE.Color(0xffce8c),
        });
      }
      this.colliders.push({
        minX: 14,
        maxX: 34,
        minZ: centerZ - RAMP_WIDTH / 2 - 0.5,
        maxZ: centerZ - RAMP_WIDTH / 2 - 0.1,
        minY: PARK_Y - 0.05,
        maxY: PARK_Y + 0.45,
        tag: 'ramp-wall',
      });
      this.colliders.push({
        minX: 14,
        maxX: 34,
        minZ: centerZ + RAMP_WIDTH / 2 + 0.1,
        maxZ: centerZ + RAMP_WIDTH / 2 + 0.5,
        minY: PARK_Y - 0.05,
        maxY: PARK_Y + 0.45,
        tag: 'ramp-wall',
      });
    }
  }

  private buildSeawall(): void {
    const segments: Array<[number, number]> = [
      [-132, -54],
      [-42, -6],
      [6, 42],
      [54, 132],
    ];
    for (const [zMin, zMax] of segments) {
      const depth = zMax - zMin;
      this.concrete.addBox(0.75, 0.72, depth, 34.0, -0.02, (zMin + zMax) / 2, 0xcdb897);
      this.concrete.addBox(1.2, 0.18, depth, 34.0, 0.3, (zMin + zMax) / 2, 0xe2cfaf);
      this.concrete.addBox(0.4, 0.35, depth, 33.4, 0.04, (zMin + zMax) / 2, 0xbea988);
      this.colliders.push({
        minX: 33.4,
        maxX: 34.4,
        minZ: zMin,
        maxZ: zMax,
        minY: BEACH_Y,
        maxY: 0.42,
        tag: 'seawall',
      });
      // Low deco rail posts catch the sunset without blocking the horizon.
      for (let z = zMin + 2; z < zMax - 1; z += 7.5) {
        this.metal.addCylinder(0.04, 0.05, 0.55, 34.0, 0.66, z, 0x3d6158, 0, 0, 6);
        this.metal.addBox(0.08, 0.06, 7.1, 34.0, 0.88, z + 3.5, 0x3d6158);
      }
    }
  }

  private buildBeach(): void {
    const beachSet = this.assets.textureSet('aerial_beach_03');
    const sandMap = sandRippleTexture().clone();
    sandMap.repeat.set(12, 46);
    sandMap.needsUpdate = true;
    this.extraTextures.push(sandMap);
    const normal = beachSet?.normal.clone() ?? null;
    const roughness = beachSet?.roughness.clone() ?? null;
    for (const texture of [normal, roughness]) {
      if (!texture) continue;
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.repeat.set(8, 32);
      texture.needsUpdate = true;
      this.extraTextures.push(texture);
    }
    const sand = new THREE.MeshStandardMaterial({
      map: sandMap,
      normalMap: normal,
      normalScale: new THREE.Vector2(0.16, 0.16),
      roughnessMap: roughness,
      color: 0xffffff,
      roughness: 0.91,
      metalness: 0.01,
      envMapIntensity: 0.5,
    });
    sand.color.set(0xf0dfc4);
    this.extraMaterials.push(sand);
    const geometry = new THREE.PlaneGeometry(82, 3000, 24, 180);
    geometry.rotateX(-Math.PI / 2);
    const position = geometry.getAttribute('position');
    const colors = new Float32Array(position.count * 3);
    for (let index = 0; index < position.count; index += 1) {
      const x = position.getX(index) + 55;
      const z = position.getZ(index);
      const dune =
        Math.sin(x * 0.32 + z * 0.055) * 0.035 +
        Math.sin(z * 0.11 - x * 0.18) * 0.025;
      position.setY(index, dune);
      const variation =
        0.93 +
        (Math.sin(x * 0.09 + z * 0.05) * 0.5 + 0.5) * 0.055 +
        (Math.sin(z * 0.31 - x * 0.27) * 0.5 + 0.5) * 0.03;
      const damp = x > 89 ? 0.92 + (98 - x) * 0.008 : 1;
      colors[index * 3] = variation * damp;
      colors[index * 3 + 1] = variation * (0.975 * damp);
      colors[index * 3 + 2] = variation * (0.93 * damp);
    }
    position.needsUpdate = true;
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    sand.vertexColors = true;
    const mesh = new THREE.Mesh(geometry, sand);
    mesh.position.set(55, BEACH_Y, 0);
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    const wetSand = new THREE.Mesh(
      new THREE.PlaneGeometry(6.4, 3000),
      new THREE.MeshStandardMaterial({
        color: 0x8e7d6b,
        roughness: 0.18,
        metalness: 0.18,
        envMapIntensity: 1.8,
        transparent: true,
        opacity: 0.9,
      }),
    );
    wetSand.rotation.x = -Math.PI / 2;
    wetSand.position.set(93.2, BEACH_Y + 0.005, 0);
    wetSand.receiveShadow = true;
    this.scene.add(wetSand);
    this.extraMaterials.push(wetSand.material as THREE.Material);
    this.extraGeometries.push(wetSand.geometry);

    // Two animated foam sheets: a broad offshore crest set and a thinner swash
    // that runs up the wet sand. Both use the same procedural shader, but
    // different phase/speed so the white water visibly breaks and advances.
    this.foamMaterial = this.createSurfMaterial(0, 0.96, 1.0);
    const foam = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 3000, 1, 300),
      this.foamMaterial,
    );
    foam.rotation.x = -Math.PI / 2;
    foam.position.set(104.0, BEACH_Y + 0.25, 0);
    foam.renderOrder = 4;
    this.scene.add(foam);
    this.extraGeometries.push(foam.geometry);

    this.swashMaterial = this.createSurfMaterial(1.85, 0.82, 1.28);
    const swash = new THREE.Mesh(
      new THREE.PlaneGeometry(16, 3000, 1, 260),
      this.swashMaterial,
    );
    swash.rotation.x = -Math.PI / 2;
    swash.position.set(91.0, BEACH_Y + 0.05, 0);
    swash.renderOrder = 3;
    this.scene.add(swash);
    this.extraGeometries.push(swash.geometry);

    const wrack = wrackTexture().clone();
    wrack.wrapS = THREE.RepeatWrapping;
    wrack.wrapT = THREE.RepeatWrapping;
    wrack.repeat.set(1, 7);
    wrack.needsUpdate = true;
    this.extraTextures.push(wrack);
    const wrackMat = new THREE.MeshBasicMaterial({
      map: wrack,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      color: 0xc5ad8d,
      toneMapped: false,
    });
    const wrackMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2960), wrackMat);
    wrackMesh.rotation.x = -Math.PI / 2;
    wrackMesh.position.set(86.5, BEACH_Y + 0.012, 0);
    wrackMesh.renderOrder = 1;
    this.scene.add(wrackMesh);
    this.extraMaterials.push(wrackMat);
    this.extraGeometries.push(wrackMesh.geometry);
  }

  private createSurfMaterial(
    phase: number,
    opacity: number,
    speed: number,
  ): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uTime: { value: 0 },
        uPhase: { value: phase },
        uOpacity: { value: opacity },
        uSpeed: { value: speed },
        uColor: { value: new THREE.Color(0xfff3df) },
      },
      vertexShader: `
        varying vec3 vWorld;
        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorld = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uPhase;
        uniform float uOpacity;
        uniform float uSpeed;
        uniform vec3 uColor;
        varying vec3 vWorld;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        void main() {
          float shore = vWorld.x - 96.0;
          float z = vWorld.z;
          float t = uTime * uSpeed + uPhase;
          float c1 = sin(shore * 1.02 - t * 2.0 + sin(z * 0.075 + t * 0.32) * 2.6);
          float c2 = sin(shore * 1.52 - t * 2.55 + sin(z * 0.11 - t * 0.24) * 1.9 + 1.35);
          float c3 = sin(shore * 2.35 - t * 3.2 + sin(z * 0.17 + t * 0.48) * 1.25 + 3.1);
          float crest = smoothstep(0.22, 0.94, c1) * 0.6
                      + smoothstep(0.5, 0.98, c2) * 0.42
                      + smoothstep(0.72, 1.0, c3) * 0.24;
          float envelope = smoothstep(-8.0, 0.5, shore) * smoothstep(19.0, 1.0, shore);
          float n = vnoise(vec2(z * 0.32 + t * 0.9, shore * 0.6 - t * 0.35));
          float lace = 0.28 + smoothstep(0.18, 0.82, n) * 0.72;
          float edge = smoothstep(2.6, 0.0, abs(shore - 0.5 + sin(z * 0.18 + t * 0.55) * 1.7)) * 0.5;
          float alpha = clamp(
            (crest * envelope + edge * (0.35 + 0.65 * envelope)) * lace * uOpacity,
            0.0,
            0.95
          );
          gl_FragColor = vec4(uColor, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
  }

  private buildOcean(): void {
    const oceanGeometry = new THREE.PlaneGeometry(6000, 6000, 96, 112);
    this.oceanMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0.66, 0.18, 0.42).normalize() },
        uSunColor: { value: new THREE.Color(0xffd39a) },
        uHorizon: { value: new THREE.Color(0xe0a082) },
      },
      vertexShader: `
        uniform float uTime;
        varying vec3 vWorld;
        varying vec3 vNormalW;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        void main() {
          vec4 world = modelMatrix * vec4(position, 1.0);
          float t = uTime;
          float waveA = sin(world.x * 0.36 + t * 1.1) * 0.062;
          float waveB = sin(world.z * 0.21 - t * 0.85) * 0.048;
          float waveC = sin((world.x + world.z) * 0.52 + t * 1.45) * 0.018;
          float waveD = sin(world.x * 0.73 - world.z * 0.91 + t * 1.9) * 0.012;
          float chopA = sin(world.x * 2.35 - world.z * 0.7 + t * 2.3) * 0.014;
          float chopB = sin(world.z * 4.1 + world.x * 0.8 - t * 2.8) * 0.007;
          vec2 noiseUv = world.xz * 0.085 + vec2(t * 0.045, -t * 0.032);
          float swellNoise = vnoise(noiseUv) - 0.5;
          float fineNoise = vnoise(world.xz * 0.31 - vec2(t * 0.08, t * 0.06)) - 0.5;
          world.y += waveA + waveB + waveC + waveD + chopA + chopB
                   + swellNoise * 0.11 + fineNoise * 0.025;
          float dx = 0.36 * cos(world.x * 0.36 + t * 1.1) * 0.062
                   + 0.52 * cos((world.x + world.z) * 0.52 + t * 1.45) * 0.018
                   + 0.73 * cos(world.x * 0.73 - world.z * 0.91 + t * 1.9) * 0.012
                   + 2.35 * cos(world.x * 2.35 - world.z * 0.7 + t * 2.3) * 0.014
                   + 0.8 * cos(world.z * 4.1 + world.x * 0.8 - t * 2.8) * 0.007
                   + swellNoise * 0.26 + fineNoise * 0.12;
          float dz = 0.21 * cos(world.z * 0.21 - t * 0.85) * 0.048
                   + 0.52 * cos((world.x + world.z) * 0.52 + t * 1.45) * 0.018
                   - 0.91 * cos(world.x * 0.73 - world.z * 0.91 + t * 1.9) * 0.012
                   - 0.7 * cos(world.x * 2.35 - world.z * 0.7 + t * 2.3) * 0.014
                   + 4.1 * cos(world.z * 4.1 + world.x * 0.8 - t * 2.8) * 0.007
                   + swellNoise * 0.26 + fineNoise * 0.12;
          vNormalW = normalize(vec3(-dx, 1.0, -dz));
          vWorld = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uHorizon;
        varying vec3 vWorld;
        varying vec3 vNormalW;

        float hash21(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float vnoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        void main() {
          vec3 n = normalize(mix(normalize(vNormalW), vec3(0.0, 1.0, 0.0), 0.7));
          vec3 viewDir = normalize(cameraPosition - vWorld);
          float fresnel = pow(1.0 - max(dot(n, viewDir), 0.0), 3.2);
          float shoreMix = clamp((vWorld.x - 96.0) / 150.0, 0.0, 1.0);
          vec3 deep = vec3(0.006, 0.06, 0.115);
          vec3 shallow = vec3(0.018, 0.235, 0.29);
          vec3 col = mix(shallow, deep, shoreMix);
          col = mix(col, vec3(0.16, 0.22, 0.4), fresnel * 0.18);
          vec3 sunReflect = reflect(-normalize(uSunDir), n);
          float sunAlign = max(dot(sunReflect, viewDir), 0.0);
          float spec = pow(sunAlign, 120.0);
          float glitter = pow(sunAlign, 9.0);
          col += uSunColor * spec * 3.4;
          col += uSunColor * glitter * 0.18;
          float shoreDist = vWorld.x - 96.0;
          float bandA = sin(shoreDist * 1.1 - uTime * 2.0 + sin(vWorld.z * 0.11) * 2.4);
          float bandB = sin(shoreDist * 1.9 - uTime * 1.55 + sin(vWorld.z * 0.19) * 1.8);
          float bandC = sin(shoreDist * 2.7 - uTime * 2.7 + sin(vWorld.z * 0.07) * 1.4 + 1.7);
          float foam = smoothstep(0.3, 0.92, bandA) * smoothstep(30.0, 0.0, shoreDist) * 0.86;
          foam += smoothstep(0.5, 0.96, bandB) * smoothstep(18.0, 0.0, shoreDist) * 0.62;
          foam += smoothstep(0.62, 0.98, bandC) * smoothstep(11.0, 0.0, shoreDist) * 0.45;
          foam += smoothstep(3.4, 0.0, abs(shoreDist - 0.6 + sin(vWorld.z * 0.25 + uTime * 0.7) * 1.3));
          col = mix(col, vec3(1.0, 0.965, 0.9), clamp(foam, 0.0, 0.98));
          float rippleTone =
            sin(vWorld.x * 0.47 + vWorld.z * 0.23 + uTime * 1.1) * 0.5 +
            sin(vWorld.x * 0.21 - vWorld.z * 0.34 - uTime * 0.8) * 0.3;
          col *= 0.994 + rippleTone * 0.008;
          float capNoise = vnoise(vWorld.xz * 0.052 + vec2(uTime * 0.018, -uTime * 0.012));
          float whitecap = smoothstep(0.8, 0.95, capNoise) * smoothstep(24.0, 70.0, shoreDist);
          col = mix(col, vec3(0.78, 0.87, 0.9), whitecap * 0.08);
          float distanceToCamera = length(cameraPosition - vWorld);
          float haze = 1.0 - exp(-distanceToCamera * 0.0007);
          float farFade = smoothstep(700.0, 2200.0, distanceToCamera);
          vec3 oceanHaze = mix(vec3(0.24, 0.25, 0.42), uHorizon, 0.72);
          col = mix(col, oceanHaze, clamp(haze * 0.55 + farFade * 0.6, 0.0, 0.98));
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    const ocean = new THREE.Mesh(oceanGeometry, this.oceanMaterial);
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.set(SHORE_X + 3000, -0.45, 0);
    ocean.frustumCulled = false;
    this.scene.add(ocean);
    this.extraGeometries.push(oceanGeometry);

    // A hazy cargo ship gives the horizon a readable sense of scale.
    this.metal.addBox(23, 2.4, 5.4, 278, 0.55, -66, 0x3c414c);
    this.metal.addBox(17, 0.5, 4.6, 278, 1.85, -66, 0x59606d);
    this.stucco.addBox(7.5, 4.2, 4.4, 281, 2.85, -66, 0xd5cdc0);
    this.stucco.addBox(3.4, 1.6, 3.2, 282, 5.65, -66, 0xefe7d8);
    this.metal.addBox(1.2, 1.2, 1.2, 283.2, 7.0, -66, 0x424c56);
    this.neon.addBox(0.3, 0.3, 0.3, 283.2, 7.8, -66, 0xff7766);
    this.fabric.addBox(0.2, 2.2, 1.0, 277.8, 3.4, -66, 0xe9e2d3);
    this.fabric.addBox(0.2, 1.6, 0.7, 276.2, 3.2, -66, 0xdbd2c2);
  }

  private buildLifeguardTowers(): void {
    const palettes: TowerPalette[] = [
      {
        body: 0xf2ead8,
        accentA: 0x2c9c99,
        accentB: 0xf2c247,
        roof: 0x4d5858,
        rail: 0xe35c56,
        timber: 0xb64f45,
      },
      {
        body: 0xf6efdd,
        accentA: 0xe56f65,
        accentB: 0x4aa9c4,
        roof: 0x4b565b,
        rail: 0xf0c85c,
        timber: 0xb95549,
      },
      {
        body: 0xf4ead5,
        accentA: 0xf1c44e,
        accentB: 0x2f9b88,
        roof: 0x4a5558,
        rail: 0x4aa9c4,
        timber: 0xa94b43,
      },
    ];
    const centers = [
      { z: -60, palette: palettes[2]!, scale: 0.94 },
      { z: 0, palette: palettes[0]!, scale: 1.0 },
      { z: 60, palette: palettes[1]!, scale: 0.96 },
    ];
    for (const tower of centers) this.createTower(62, tower.z, tower.palette, tower.scale);

    // Banner poles visually tie the three structures to the shoreline.
    for (const z of [-90, -30, 30, 90]) {
      this.metal.addCylinder(0.05, 0.06, 4.2, 88, 1.75, z, 0x75604a, 0, 0, 6);
      this.fabric.addBox(0.08, 0.75, 1.5, 88.05, 3.2, z + 0.78, 0xe56f65);
    }
  }

  private createTower(x: number, z: number, palette: TowerPalette, scale: number): void {
    const ground = BEACH_Y;
    const deckTop = 2.4;
    const deckY = deckTop - 0.14;
    const half = (4.5 * scale) / 2;
    const legTop = deckY - 0.18;

    // Four red timber legs with cross bracing on every side.
    const legPositions: Array<[number, number]> = [
      [-half + 0.35, -half + 0.35],
      [half - 0.35, -half + 0.35],
      [-half + 0.35, half - 0.35],
      [half - 0.35, half - 0.35],
    ];
    for (const [dx, dz] of legPositions) {
      this.addBeam(
        new THREE.Vector3(x + dx * 1.18, ground, z + dz * 1.18),
        new THREE.Vector3(x + dx, legTop, z + dz),
        0.13,
        palette.timber,
      );
    }
    const bracePairs: Array<[[number, number], [number, number], [number, number], [number, number]]> = [
      [[-half, -half], [half, -half], [-half, 0.8], [half, 2.1]],
      [[-half, half], [half, half], [half, 0.8], [-half, 2.1]],
      [[-half, -half], [-half, half], [0.8, -half], [2.1, half]],
      [[half, -half], [half, half], [0.8, half], [2.1, -half]],
    ];
    for (const [a, b, c, d] of bracePairs) {
      this.addBeam(
        new THREE.Vector3(x + a[0], ground + 0.15, z + a[1]),
        new THREE.Vector3(x + b[0], ground + 2.1, z + b[1]),
        0.07,
        palette.timber,
      );
      this.addBeam(
        new THREE.Vector3(x + c[0], ground + 0.15, z + c[1]),
        new THREE.Vector3(x + d[0], ground + 2.1, z + d[1]),
        0.07,
        palette.timber,
      );
    }

    // Deck and fascia.
    this.stucco.addBox(4.7 * scale, 0.28, 4.7 * scale, x, deckY, z, palette.body);
    this.stucco.addBox(4.95 * scale, 0.16, 4.95 * scale, x, deckY - 0.16, z, palette.accentA);
    this.stucco.addBox(4.9 * scale, 0.09, 4.9 * scale, x, deckY + 0.18, z, palette.accentB);

    // Railing posts and rails on all four sides.
    for (let i = 0; i <= 8; i += 1) {
      const t = (i / 8 - 0.5) * 4.55 * scale;
      for (const side of [-1, 1]) {
        this.metal.addBox(0.05, 0.95, 0.05, x + t, deckY + 0.62, z + side * 2.28 * scale, palette.rail);
        this.metal.addBox(0.05, 0.95, 0.05, x + side * 2.28 * scale, deckY + 0.62, z + t, palette.rail);
      }
    }
    for (const y of [0.25, 0.72]) {
      this.metal.addBox(4.7 * scale, 0.05, 0.05, x, deckY + y, z - 2.3 * scale, palette.accentB);
      this.metal.addBox(4.7 * scale, 0.05, 0.05, x, deckY + y, z + 2.3 * scale, palette.accentB);
      this.metal.addBox(0.05, 0.05, 4.7 * scale, x - 2.3 * scale, deckY + y, z, palette.accentB);
      this.metal.addBox(0.05, 0.05, 4.7 * scale, x + 2.3 * scale, deckY + y, z, palette.accentB);
    }

    // Cabin with geometric color panels and a porthole.
    const cabinW = 3.15 * scale;
    const cabinD = 2.55 * scale;
    const cabinH = 2.5 * scale;
    const cabinY = deckY + 0.28 + cabinH / 2;
    this.stucco.addBox(cabinD, cabinH, cabinW, x, cabinY, z, palette.body);
    this.stucco.addBox(cabinD + 0.1, 0.18, cabinW + 0.1, x, deckY + 0.28 + cabinH, z, palette.accentA);
    this.stucco.addBox(0.08, cabinH * 0.45, cabinW * 0.32, x - cabinD / 2 - 0.04, cabinY - 0.15, z - cabinW * 0.3, palette.accentA);
    this.stucco.addBox(0.08, cabinH * 0.3, cabinW * 0.24, x - cabinD / 2 - 0.04, cabinY + 0.3, z + cabinW * 0.34, palette.accentB);
    this.neon.addBox(0.08, cabinH * 0.18, cabinW * 0.18, x - cabinD / 2 - 0.09, cabinY - 0.55, z + cabinW * 0.1, 0xe56f65);
    this.metal.addCylinder(0.36 * scale, 0.36 * scale, 0.1, x - cabinD / 2 - 0.06, cabinY + 0.3, z + cabinW * 0.24, 0xf4ecdb, 0, Math.PI / 2, 18);
    this.stucco.addCylinder(0.25 * scale, 0.25 * scale, 0.08, x - cabinD / 2 - 0.12, cabinY + 0.3, z + cabinW * 0.24, 0x30414a, 0, Math.PI / 2, 18);
    this.stucco.addBox(0.08, 1.3 * scale, 0.72 * scale, x + cabinD / 2 + 0.04, cabinY - 0.45, z - cabinW * 0.22, 0x3d4c50);
    this.stucco.addBox(0.08, 2.2 * scale, 0.08, x - cabinD / 2 - 0.06, cabinY - 0.1, z, palette.accentB);

    // Three hipped roof caps, with finials and a small flag.
    const roofBase = deckY + 0.3 + cabinH;
    const roofs = [
      { dz: -cabinW * 0.62, base: roofBase - 0.3, radius: 1.12 * scale, height: 1.38 * scale },
      { dz: 0, base: roofBase, radius: 1.92 * scale, height: 1.78 * scale },
      { dz: cabinW * 0.62, base: roofBase - 0.24, radius: 1.22 * scale, height: 1.48 * scale },
    ];
    for (const roof of roofs) {
      const cone = new THREE.ConeGeometry(roof.radius, roof.height, 4);
      cone.rotateY(Math.PI / 4);
      const matrix = new THREE.Matrix4().makeTranslation(
        x,
        roof.base + roof.height / 2,
        z + roof.dz,
      );
      this.stucco.add(cone, matrix, palette.roof);
      cone.dispose();
      this.stucco.addBox(
        roof.radius * 1.62,
        0.12,
        roof.radius * 1.62,
        x,
        roof.base + 0.04,
        z + roof.dz,
        palette.body,
      );
      this.metal.addCylinder(
        0.024,
        0.03,
        0.8,
        x,
        roof.base + roof.height + 0.36,
        z + roof.dz,
        0x776a5b,
        0,
        0,
        6,
      );
    }
    this.fabric.addBox(
      0.04,
      0.46,
      0.9,
      x + 0.02,
      roofBase + roofs[1]!.height + 0.7,
      z + 0.5,
      palette.accentB,
    );

    // Deck access stair silhouette on the west side.
    for (let step = 0; step < 7; step += 1) {
      this.timber.addBox(
        0.85,
        0.1,
        0.38,
        x - 2.7,
        ground + 0.25 + step * 0.31,
        z - 1.1 + step * 0.22,
        palette.timber,
      );
    }

    this.scene.add(
      createContactShadow(
        this.shadowMat,
        x,
        z,
        ground,
        7.2 * scale,
        7.2 * scale,
      ),
    );
    this.colliders.push({
      minX: x - half,
      maxX: x + half,
      minZ: z - half,
      maxZ: z + half,
      minY: ground,
      maxY: deckY,
      tag: 'lifeguard-stilts',
    });
  }

  private addBeam(
    from: THREE.Vector3,
    to: THREE.Vector3,
    radius: number,
    color: number,
  ): void {
    const direction = new THREE.Vector3().subVectors(to, from);
    const length = direction.length();
    const midpoint = new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5);
    const geometry = new THREE.CylinderGeometry(radius, radius, length, 6);
    const quaternion = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      direction.normalize(),
    );
    const matrix = new THREE.Matrix4().compose(midpoint, quaternion, new THREE.Vector3(1, 1, 1));
    this.timber.add(geometry, matrix, color);
    geometry.dispose();
  }

  private buildBeachFurniture(): void {
    const umbrellaColors = [0xe46d5f, 0x2f9d96, 0xf2c24e, 0x4b9dc1];
    const spots: Array<[number, number]> = [
      [43, -34],
      [57, -37],
      [73, -22],
      [48, 24],
      [52, 50],
      [76, 33],
      [83, -51],
      [69, 79],
    ];
    spots.push([77, 13], [53, -12], [88, 25]);
    for (let index = 0; index < spots.length; index += 1) {
      const [x, z] = spots[index]!;
      const color = umbrellaColors[index % umbrellaColors.length]!;
      this.metal.addCylinder(0.055, 0.07, 2.4, x, BEACH_Y + 1.2, z, 0x8c765c, 0, 0, 8);
      const canopy = new THREE.ConeGeometry(1.65, 0.58, 8, 1, true);
      const matrix = new THREE.Matrix4().makeTranslation(x, BEACH_Y + 2.38, z);
      this.fabric.add(canopy, matrix, color);
      canopy.dispose();
      this.fabric.addBox(1.0, 0.03, 1.9, x + 1.0, BEACH_Y + 0.03, z + 0.3, index % 2 === 0 ? 0xf5e8cf : 0x8fc8cb, 0.35);
      this.metal.addBox(0.55, 0.32, 0.55, x - 1.1, BEACH_Y + 0.18, z + 0.2, 0xe4dcc8, 0.2);
      this.colliders.push({
        minX: x - 0.1,
        maxX: x + 0.1,
        minZ: z - 0.1,
        maxZ: z + 0.1,
        minY: BEACH_Y,
        maxY: BEACH_Y + 2.4,
        tag: 'umbrella',
      });
    }

    // Dune-grass clumps soften the seawall-to-sand transition.
    for (let z = -126; z <= 126; z += 9) {
      if (Math.abs(z) < 9) continue;
      if (Math.abs(z - 48) < 8 || Math.abs(z + 48) < 8) continue;
      for (let blade = 0; blade < 3; blade += 1) {
        const bx = 35.6 + this.rng.range(-0.6, 0.8);
        const bz = z + this.rng.range(-1.2, 1.2);
        this.planting.addCylinder(
          0.03,
          0.09,
          this.rng.range(0.35, 0.8),
          bx,
          BEACH_Y + 0.2,
          bz,
          this.rng.pick([0x5a713f, 0x6b844c, 0x7b9455]),
          this.rng.range(-0.18, 0.18),
          this.rng.range(-0.18, 0.18),
          5,
        );
      }
    }

    // Volleyball net and two courts for beach depth cues.
    for (const z of [-72, 42]) {
      for (const x of [51, 63]) {
        this.metal.addCylinder(0.06, 0.08, 2.5, x, BEACH_Y + 1.25, z, 0xc7bda8, 0, 0, 8);
      }
      this.fabric.addBox(12.2, 0.05, 0.06, 57, BEACH_Y + 2.25, z, 0xf3ead6);
      for (let x = 51.5; x < 62.5; x += 1.0) {
        this.fabric.addBox(0.04, 0.8, 0.04, x, BEACH_Y + 1.85, z, 0xf7f0df);
      }
    }
  }

  private buildParkDetails(): void {
    for (let z = -102; z <= 102; z += 26) {
      if (Math.abs(z) < 12) continue;
      if (
        Math.abs(z - 2.4 - 48) < 8 ||
        Math.abs(z - 2.4 + 48) < 8 ||
        Math.abs(z + 2.6 - 48) < 8 ||
        Math.abs(z + 2.6 + 48) < 8
      ) {
        continue;
      }
      this.addBollard(20.0, z - 2.4);
      this.addBollard(31.6, z + 2.6);
    }
    // Paver medallions at the land end of each ramp.
    for (const z of RAMP_CENTERS) {
      this.concrete.addCylinder(2.6, 2.6, 0.04, 14.2, PARK_Y + 0.02, z, 0xd9c8ad, 0, 0, 24);
      this.concrete.addCylinder(2.2, 2.2, 0.05, 14.2, PARK_Y + 0.035, z, 0xe9dcc3, 0, 0, 24);
      this.concrete.addBox(0.18, 0.06, 2.4, 14.2, PARK_Y + 0.07, z, 0xbca98d);
    }
  }

  private addBollard(x: number, z: number): void {
    this.metal.addCylinder(0.07, 0.09, 0.9, x, PARK_Y + 0.45, z, 0x3f4d48, 0, 0, 8);
    this.glowPoints.push({
      position: new THREE.Vector3(x, PARK_Y + 0.86, z),
      color: new THREE.Color(0xffcc88),
    });
  }

  private addBench(x: number, z: number, yaw: number): void {
    const quaternion = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      yaw,
    );
    const place = (
      localX: number,
      localY: number,
      localZ: number,
      width: number,
      height: number,
      depth: number,
      color: number,
      batch: GeometryBatch,
    ): void => {
      const position = new THREE.Vector3(localX, localY, localZ)
        .applyQuaternion(quaternion)
        .add(new THREE.Vector3(x, PARK_Y, z));
      const geometry = new THREE.BoxGeometry(width, height, depth);
      const matrix = new THREE.Matrix4().compose(
        position,
        quaternion,
        new THREE.Vector3(1, 1, 1),
      );
      batch.add(geometry, matrix, color);
      geometry.dispose();
    };
    for (let i = 0; i < 3; i += 1) {
      place(0, 0.5, (i - 1) * 0.17, 2.4, 0.1, 0.14, 0xa7744d, this.timber);
    }
    for (let i = 0; i < 2; i += 1) {
      place(0, 0.84 + i * 0.2, -0.36, 2.4, 0.13, 0.09, 0xb07c53, this.timber);
    }
    for (const localX of [-1.0, 1.0]) {
      place(localX, 0.24, 0.04, 0.12, 0.48, 0.55, 0x4a4540, this.metal);
      place(localX, 0.62, -0.36, 0.1, 0.7, 0.1, 0x4a4540, this.metal);
    }
  }

  private flush(): void {
    const stuccoMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.02,
      envMapIntensity: 0.7,
    });
    const stucco = this.stucco.build(stuccoMaterial, 'coast-stucco', true, true);
    if (stucco) this.scene.add(stucco);
    this.extraMaterials.push(stuccoMaterial);

    const concreteMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.84,
      metalness: 0.02,
    });
    const concrete = this.concrete.build(concreteMaterial, 'coast-concrete', true, true);
    if (concrete) this.scene.add(concrete);
    this.extraMaterials.push(concreteMaterial);

    const timberMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.8,
      metalness: 0.01,
    });
    const timber = this.timber.build(timberMaterial, 'coast-timber', true, true);
    if (timber) this.scene.add(timber);
    this.extraMaterials.push(timberMaterial);

    const metalMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.38,
      metalness: 0.62,
      envMapIntensity: 1.0,
    });
    const metal = this.metal.build(metalMaterial, 'coast-metal', true, true);
    if (metal) this.scene.add(metal);
    this.extraMaterials.push(metalMaterial);

    const fabricMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.9,
      metalness: 0.01,
      side: THREE.DoubleSide,
    });
    const fabric = this.fabric.build(fabricMaterial, 'coast-fabric', true, true);
    if (fabric) this.scene.add(fabric);
    this.extraMaterials.push(fabricMaterial);

    const plantingMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      roughness: 0.94,
      metalness: 0.0,
    });
    const planting = this.planting.build(plantingMaterial, 'coast-planting', true, true);
    if (planting) this.scene.add(planting);
    this.extraMaterials.push(plantingMaterial);

    const neonMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      toneMapped: false,
    });
    const neon = this.neon.build(neonMaterial, 'coast-neon', false, false);
    if (neon) this.scene.add(neon);
    this.extraMaterials.push(neonMaterial);

    if (this.glowPoints.length > 0) {
      const positions = new Float32Array(this.glowPoints.length * 3);
      const colors = new Float32Array(this.glowPoints.length * 3);
      this.glowPoints.forEach((point, index) => {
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
        size: 1.1,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexColors: true,
        toneMapped: false,
      });
      const points = new THREE.Points(geometry, material);
      points.frustumCulled = false;
      this.scene.add(points);
      this.extraMaterials.push(material);
      this.extraGeometries.push(geometry);
    }
  }
}
