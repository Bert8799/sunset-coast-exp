import * as THREE from 'three';
import type { AssetLibrary } from './AssetLibrary';
import { cloudTexture, glowTexture } from '../render/proceduralTextures';

const SUN_AZIMUTH = THREE.MathUtils.degToRad(125);
const SUN_ELEVATION = THREE.MathUtils.degToRad(11);
const SHADOW_SPAN = 58;
const SHADOW_MAP = 2048;

/** Fixed low golden-hour sun with a texel-snapped, player-following shadow box. */
export class SunRig {
  readonly light: THREE.DirectionalLight;
  readonly direction = new THREE.Vector3(
    Math.sin(SUN_AZIMUTH) * Math.cos(SUN_ELEVATION),
    Math.sin(SUN_ELEVATION),
    -Math.cos(SUN_AZIMUTH) * Math.cos(SUN_ELEVATION),
  ).normalize();
  private readonly right = new THREE.Vector3();
  private readonly up = new THREE.Vector3();
  private readonly snapped = new THREE.Vector3();
  private readonly focus = new THREE.Vector3();
  private readonly texel: number;

  constructor(scene: THREE.Scene) {
    this.light = new THREE.DirectionalLight(0xffaa55, 4.1);
    this.light.castShadow = true;
    this.light.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
    this.light.shadow.camera.left = -SHADOW_SPAN;
    this.light.shadow.camera.right = SHADOW_SPAN;
    this.light.shadow.camera.top = SHADOW_SPAN;
    this.light.shadow.camera.bottom = -SHADOW_SPAN;
    this.light.shadow.camera.near = 1;
    this.light.shadow.camera.far = 280;
    this.light.shadow.bias = -0.00025;
    this.light.shadow.normalBias = 0.035;
    this.light.shadow.radius = 2.4;
    this.light.shadow.camera.updateProjectionMatrix();
    this.texel = (SHADOW_SPAN * 2) / SHADOW_MAP;
    this.right.crossVectors(new THREE.Vector3(0, 1, 0), this.direction).normalize();
    this.up.crossVectors(this.direction, this.right).normalize();
    scene.add(this.light);
    scene.add(this.light.target);
    this.update(new THREE.Vector3(-4, 0.15, 0));
  }

  update(focus: THREE.Vector3): void {
    this.focus.copy(focus);
    const rightCoordinate = this.focus.dot(this.right);
    const upCoordinate = this.focus.dot(this.up);
    const forwardCoordinate = this.focus.dot(this.direction);
    this.snapped
      .copy(this.right)
      .multiplyScalar(Math.round(rightCoordinate / this.texel) * this.texel)
      .addScaledVector(this.up, Math.round(upCoordinate / this.texel) * this.texel)
      .addScaledVector(this.direction, forwardCoordinate);
    this.light.target.position.copy(this.snapped);
    this.light.position.copy(this.snapped).addScaledVector(this.direction, 150);
    this.light.target.updateMatrixWorld();
    this.light.updateMatrixWorld();
  }
}

function createProceduralSky(sunDirection: THREE.Vector3): THREE.Mesh {
  const geometry = new THREE.SphereGeometry(680, 48, 32);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSunDir: { value: sunDirection.clone() },
      uTop: { value: new THREE.Color(0x343c68) },
      uMid: { value: new THREE.Color(0xa66f8a) },
      uHorizon: { value: new THREE.Color(0xffb17d) },
      uSun: { value: new THREE.Color(0xffdba4) },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      uniform vec3 uTop;
      uniform vec3 uMid;
      uniform vec3 uHorizon;
      uniform vec3 uSun;
      varying vec3 vDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }
      float fbm(vec2 p) {
        float value = 0.0;
        value += noise(p) * 0.58;
        value += noise(p * 2.03 + 17.1) * 0.28;
        value += noise(p * 4.11 - 8.7) * 0.14;
        return value;
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 sky = mix(uHorizon, uMid, smoothstep(0.0, 0.19, h));
        sky = mix(sky, uTop, smoothstep(0.15, 0.72, h));
        float sunDot = max(dot(d, normalize(uSunDir)), 0.0);
        float sunGlow = pow(sunDot, 7.0);
        vec3 warmHorizon = mix(uHorizon, uSun, 0.45);
        sky = mix(sky, warmHorizon, sunGlow * 0.52 * smoothstep(0.32, 0.0, h));
        sky += uSun * sunGlow * 0.22;

        vec2 cloudUv = d.xz / (h + 0.26) * 1.8;
        float cloudField = fbm(cloudUv * 2.1 + vec2(5.3, 2.1));
        float cloudMask = smoothstep(0.02, 0.09, h) * smoothstep(0.58, 0.2, h);
        float cloudAlpha = smoothstep(0.47, 0.72, cloudField) * cloudMask * 0.74;
        vec3 cloudColor = mix(vec3(0.16, 0.11, 0.19), uSun * 1.1, sunGlow * 0.75 + 0.15);
        sky = mix(sky, cloudColor, cloudAlpha);

        float sunCore = smoothstep(0.99994, 0.999985, sunDot);
        sky = mix(sky, uSun * 2.7, sunCore);
        gl_FragColor = vec4(sky, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const dome = new THREE.Mesh(geometry, material);
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  return dome;
}

export class WorldLighting {
  readonly sun: SunRig;
  private readonly sky: THREE.Mesh;
  private readonly skyMaterial: THREE.ShaderMaterial;
  private readonly hemi: THREE.HemisphereLight;
  private readonly fill: THREE.DirectionalLight;
  private readonly bounce: THREE.DirectionalLight;
  private readonly skyFill: THREE.DirectionalLight;
  private readonly sunHalo: THREE.Sprite;
  private readonly sunCore: THREE.Sprite;
  private readonly clouds: THREE.Sprite[] = [];
  private readonly cloudOffsets: THREE.Vector3[] = [];
  private readonly spriteMaterials: THREE.SpriteMaterial[] = [];

  constructor(scene: THREE.Scene, assets: AssetLibrary) {
    this.sun = new SunRig(scene);
    scene.environment = assets.environment;
    scene.environmentIntensity = 0.48;
    this.sky = createProceduralSky(this.sun.direction);
    this.skyMaterial = this.sky.material as THREE.ShaderMaterial;
    scene.add(this.sky);
    scene.background = new THREE.Color(0x3c3e66);
    scene.fog = new THREE.FogExp2(0xe0a083, 0.00175);

    this.hemi = new THREE.HemisphereLight(0x8d8ec0, 0x7d5b47, 0.52);
    scene.add(this.hemi);
    this.fill = new THREE.DirectionalLight(0x8d7cba, 0.34);
    this.fill.position.set(-80, 46, -35);
    this.fill.target.position.set(-20, 0, 20);
    scene.add(this.fill, this.fill.target);

    // A warm horizon bounce keeps the shaded beach side from going muddy.
    this.bounce = new THREE.DirectionalLight(0xff9b76, 0.4);
    this.bounce.position.set(120, 7, -40);
    this.bounce.target.position.set(0, 0, 0);
    scene.add(this.bounce, this.bounce.target);

    // A broad warm skylight keeps the white sand and pavement from going muddy
    // when the key sun is only eleven degrees above the horizon.
    this.skyFill = new THREE.DirectionalLight(0xffd1aa, 0.72);
    this.skyFill.position.set(20, 100, 10);
    this.skyFill.target.position.set(0, 0, 0);
    scene.add(this.skyFill, this.skyFill.target);

    // Sun bloom and soft cloud banks add the last bit of photographic depth.
    const haloMaterial = new THREE.SpriteMaterial({
      map: glowTexture(),
      color: 0xffa45f,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      fog: false,
      toneMapped: false,
    });
    this.sunHalo = new THREE.Sprite(haloMaterial);
    this.sunHalo.scale.set(96, 96, 1);
    this.sunHalo.renderOrder = 1;
    scene.add(this.sunHalo);
    this.spriteMaterials.push(haloMaterial);

    const coreMaterial = new THREE.SpriteMaterial({
      map: glowTexture(),
      color: 0xfff1cf,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      fog: false,
      toneMapped: false,
    });
    this.sunCore = new THREE.Sprite(coreMaterial);
    this.sunCore.scale.set(30, 30, 1);
    this.sunCore.renderOrder = 2;
    scene.add(this.sunCore);
    this.spriteMaterials.push(coreMaterial);

    const cloudDirections: Array<[number, number, number, number, number]> = [
      [340, 34, 300, 340, 76],
      [110, 54, 440, 400, 88],
      [-100, 64, 470, 360, 84],
      [460, 70, -90, 380, 96],
      [-300, 78, 380, 340, 92],
      [270, 24, 430, 300, 64],
    ];
    for (const [x, y, z, sx, sy] of cloudDirections) {
      const material = new THREE.SpriteMaterial({
        map: cloudTexture(),
        color: 0xc1858d,
        transparent: true,
        opacity: 0.62,
        depthWrite: false,
        fog: false,
      });
      const cloud = new THREE.Sprite(material);
      cloud.scale.set(sx, sy, 1);
      cloud.renderOrder = 0;
      scene.add(cloud);
      const offset = new THREE.Vector3(x, y, z).normalize().multiplyScalar(530);
      this.clouds.push(cloud);
      this.cloudOffsets.push(offset);
      this.spriteMaterials.push(material);
    }
  }

  update(focus: THREE.Vector3, cameraPosition: THREE.Vector3): void {
    this.sun.update(focus);
    this.sky.position.copy(cameraPosition);
    this.sky.updateMatrixWorld();
    this.sunHalo.position
      .copy(cameraPosition)
      .addScaledVector(this.sun.direction, 620);
    this.sunCore.position.copy(this.sunHalo.position);
    for (let index = 0; index < this.clouds.length; index += 1) {
      this.clouds[index]!.position
        .copy(cameraPosition)
        .add(this.cloudOffsets[index]!);
    }
  }

  get sunDirection(): THREE.Vector3 {
    return this.sun.direction;
  }

  dispose(): void {
    this.sky.geometry.dispose();
    this.skyMaterial.dispose();
    this.hemi.dispose();
    this.fill.dispose();
    this.bounce.dispose();
    this.skyFill.dispose();
    for (const material of this.spriteMaterials) material.dispose();
    this.clouds.length = 0;
    this.cloudOffsets.length = 0;
    this.spriteMaterials.length = 0;
    this.sun.light.dispose();
  }
}
