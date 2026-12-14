import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { AssetLoader } from './AssetLoader';
import { Input } from './Input';

export type FrameCallback = (dt: number, elapsed: number) => void;

// ~6.5° above the horizon in golden hour, ~5° in dusk.
const SUN_DIRECTION = new THREE.Vector3(0.94, 0.17, -1.15).normalize();
const DUSK_SUN_DIRECTION = new THREE.Vector3(0.94, 0.13, -1.15).normalize();
const SHADOW_EXTENT = 90;
const SHADOW_MAP_SIZE = 2048;

const GOLDEN_SKY = {
  zenith: new THREE.Color('#3a4a72'),
  mid: new THREE.Color('#c85a50'),
  horizon: new THREE.Color('#ff8a4c'),
  sunCore: new THREE.Color('#ffc77e'),
  sunRim: new THREE.Color('#ffc77e'),
  cloudLit: new THREE.Color('#f2a47e'),
  cloudShadow: new THREE.Color('#a9666e'),
  sunLight: new THREE.Color('#ffc07a'),
  hemiSky: new THREE.Color('#8fa8d6'),
  hemiGround: new THREE.Color('#6b5046'),
  fog: new THREE.Color('#e8a07f'),
};

const DUSK_SKY = {
  zenith: new THREE.Color('#202946'),
  mid: new THREE.Color('#6b4a63'),
  horizon: new THREE.Color('#d97a5f'),
  sunCore: new THREE.Color('#ffcf8a'),
  sunRim: new THREE.Color('#ff8a4c'),
  cloudLit: new THREE.Color('#c47e9a'),
  cloudShadow: new THREE.Color('#473b5c'),
  sunLight: new THREE.Color('#ff9a62'),
  hemiSky: new THREE.Color('#6b5b92'),
  hemiGround: new THREE.Color('#3d3248'),
  fog: new THREE.Color('#5b496f'),
};

interface SkyUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTime: THREE.IUniform<number>;
  uSunDir: THREE.IUniform<THREE.Vector3>;
  uZenith: THREE.IUniform<THREE.Color>;
  uMid: THREE.IUniform<THREE.Color>;
  uHorizon: THREE.IUniform<THREE.Color>;
  uSunCore: THREE.IUniform<THREE.Color>;
  uSunRim: THREE.IUniform<THREE.Color>;
  uDuskAmount: THREE.IUniform<number>;
  uCloudLit: THREE.IUniform<THREE.Color>;
  uCloudShadow: THREE.IUniform<THREE.Color>;
}

function createSkyDome(): { mesh: THREE.Mesh; uniforms: SkyUniforms } {
  const uniforms: SkyUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: SUN_DIRECTION.clone() },
    uZenith: { value: new THREE.Color('#3a4a72') },
    uMid: { value: new THREE.Color('#c85a50') },
    uHorizon: { value: new THREE.Color('#ff8a4c') },
    uSunCore: { value: new THREE.Color('#ffc77e') },
    uSunRim: { value: new THREE.Color('#ffc77e') },
    uDuskAmount: { value: 0 },
    uCloudLit: { value: new THREE.Color('#f2a47e') },
    uCloudShadow: { value: new THREE.Color('#a9666e') },
  };

  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vWorldDirection;
      void main() {
        vWorldDirection = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uZenith;
      uniform vec3 uMid;
      uniform vec3 uHorizon;
      uniform vec3 uSunCore;
      uniform vec3 uSunRim;
      uniform float uDuskAmount;
      uniform vec3 uCloudLit;
      uniform vec3 uCloudShadow;
      varying vec3 vWorldDirection;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm(vec2 p) {
        float value = 0.0;
        float amplitude = 0.54;
        mat2 rotate = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 4; i++) {
          value += amplitude * noise(p);
          p = rotate * p * 2.03;
          amplitude *= 0.5;
        }
        return value;
      }

      vec3 safeNormalize(vec3 v, vec3 fallback) {
        float lenSq = dot(v, v);
        return lenSq > 1e-8 ? v * inversesqrt(lenSq) : fallback;
      }

      void main() {
        vec3 direction = safeNormalize(vWorldDirection, vec3(0.0, 1.0, 0.0));
        float height = max(direction.y, 0.0);

        vec3 sky = mix(uHorizon, uMid, smoothstep(0.0, 0.19, height));
        sky = mix(sky, uZenith, smoothstep(0.16, 0.8, height));

        vec3 sunDir = safeNormalize(uSunDir, vec3(1.0, 0.0, 0.0));
        float sunDot = max(dot(direction, sunDir), 0.0);

        // Layered peach and violet cloud banks above the horizon.
        float cloudCover = 0.0;
        if (direction.y > 0.008) {
          vec2 cloudUV = direction.xz / (direction.y + 0.13) * 1.0;
          cloudUV += vec2(uTime * 0.003, uTime * 0.001);
          float low = fbm(cloudUV * 1.15 + 9.0);
          float high = fbm(cloudUV * 2.55 - vec2(uTime * 0.004, 0.0));
          float wisp = fbm(cloudUV * 5.1 + vec2(21.0, 4.0));
          float density = smoothstep(0.38, 0.6, low * 0.82 + high * 0.4 + wisp * 0.14);
          float band = smoothstep(0.004, 0.03, direction.y) * (1.0 - smoothstep(0.1, 0.44, direction.y));
          density *= band * 1.35;
          float rim = pow(max(sunDot, 0.0001), 2.6) * 1.0 + 0.16;
          vec3 cloudColor = mix(uCloudShadow, uCloudLit, clamp(rim * (1.15 - high * 0.45), 0.0, 1.0));
          sky = mix(sky, cloudColor, clamp(density, 0.0, 0.92));
          cloudCover = clamp(density * 0.8, 0.0, 0.72);

          float upperBank = smoothstep(0.12, 0.23, direction.y) * (1.0 - smoothstep(0.3, 0.68, direction.y));
          float upperDensity = smoothstep(0.48, 0.68, wisp) * upperBank * 0.5;
          vec3 upperColor = mix(vec3(0.36, 0.24, 0.32), uCloudLit, 0.4 + rim * 0.35);
          sky = mix(sky, upperColor, clamp(upperDensity, 0.0, 0.55));
        }

        // Soft, gradient sun disc: warm core with an orange-red rim at dusk.
        float wideGlow = pow(max(sunDot, 0.0001), 16.0) * mix(0.07, 0.16, uDuskAmount);
        float halo = pow(max(sunDot, 0.0001), mix(240.0, 90.0, uDuskAmount)) * mix(0.26, 0.5, uDuskAmount);
        float discLow = mix(0.99994, 0.999905, uDuskAmount);
        float discHigh = mix(0.999975, 0.999965, uDuskAmount);
        float disc = smoothstep(discLow, discHigh, sunDot);
        float core = smoothstep(
          mix(0.999972, 0.999942, uDuskAmount),
          mix(0.999993, 0.999982, uDuskAmount),
          sunDot
        );
        vec3 sunColor = mix(uSunRim, uSunCore, core);
        float occlusion = 1.0 - cloudCover * uDuskAmount * smoothstep(0.02, 0.16, direction.y);
        float glowOcclusion = mix(1.0, occlusion, uDuskAmount);
        sky += uSunCore * (wideGlow + halo) * glowOcclusion;
        float discGain = mix(1.82, 1.78, uDuskAmount);
        sky = mix(sky, sunColor * discGain, disc * occlusion);

        // Thin amber haze sitting on the water line, wider at dusk.
        float haze = (1.0 - smoothstep(0.0, mix(0.06, 0.13, uDuskAmount), abs(direction.y))) *
          mix(0.12, 0.24, uDuskAmount);
        sky += uHorizon * haze;
        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(820, 48, 32), material);
  mesh.name = 'SunsetSkyDome';
  mesh.renderOrder = -20;
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}

export class Engine {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly assets: AssetLoader;
  public readonly input: Input;
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public readonly sunDirection = SUN_DIRECTION.clone();

  private readonly skyDome: THREE.Mesh;
  private readonly skyUniforms: SkyUniforms;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly clock = new THREE.Clock();
  private rafId = 0;
  private elapsed = 0;
  private frameCallback: FrameCallback | null = null;

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.9;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.setAttribute('aria-label', 'Sunset Coast 3D world');
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0xe8a07f, 0.0017);

    this.camera = new THREE.PerspectiveCamera(
      62,
      window.innerWidth / window.innerHeight,
      0.12,
      1000,
    );
    this.camera.position.set(28, 2.4, 91);

    const sky = createSkyDome();
    this.skyDome = sky.mesh;
    this.skyUniforms = sky.uniforms;
    this.scene.add(this.skyDome);

    this.hemiLight = new THREE.HemisphereLight(0x8fa8d6, 0x6b5046, 0.55);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xffc07a, 2.35);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
    this.sunLight.shadow.camera.left = -SHADOW_EXTENT;
    this.sunLight.shadow.camera.right = SHADOW_EXTENT;
    this.sunLight.shadow.camera.top = SHADOW_EXTENT;
    this.sunLight.shadow.camera.bottom = -SHADOW_EXTENT;
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = 260;
    this.sunLight.shadow.bias = -0.0002;
    this.sunLight.shadow.normalBias = 0.02;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);
    this.setShadowFocus(24, 86);

    this.assets = new AssetLoader();
    this.input = new Input(this.renderer.domElement);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.2,
      0.4,
      1.05,
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    window.addEventListener('resize', this.onResize);
  }

  public async initEnvironment(): Promise<void> {
    try {
      const environment = await this.assets.loadSunsetEnvironment(this.renderer);
      this.scene.environment = environment;
      this.scene.environmentIntensity = 0.72;
    } catch (error) {
      console.warn('Unable to load /env/sunset.hdr; falling back to sky lighting.', error);
    }
  }

  public setShadowFocus(x: number, z: number): void {
    const texelWorld = (SHADOW_EXTENT * 2) / SHADOW_MAP_SIZE;
    const focusX = Math.round(x / texelWorld) * texelWorld;
    const focusZ = Math.round(z / texelWorld) * texelWorld;
    this.sunLight.target.position.set(focusX, 0, focusZ);
    this.sunLight.position
      .copy(this.sunDirection)
      .multiplyScalar(170)
      .add(this.sunLight.target.position);
    this.sunLight.target.updateMatrixWorld();
  }

  public setTwilight(factor: number): void {
    const t = THREE.MathUtils.clamp(factor, 0, 1);
    this.renderer.toneMappingExposure = THREE.MathUtils.lerp(0.90, 0.86, t);
    this.sunDirection.copy(SUN_DIRECTION).lerp(DUSK_SUN_DIRECTION, t).normalize();
    this.skyUniforms.uSunDir.value.copy(this.sunDirection);
    this.setShadowFocus(this.sunLight.target.position.x, this.sunLight.target.position.z);
    this.sunLight.color.copy(GOLDEN_SKY.sunLight).lerp(DUSK_SKY.sunLight, t);
    this.sunLight.intensity = THREE.MathUtils.lerp(2.50, 1.5, t);
    this.hemiLight.color.copy(GOLDEN_SKY.hemiSky).lerp(DUSK_SKY.hemiSky, t);
    this.hemiLight.groundColor.copy(GOLDEN_SKY.hemiGround).lerp(DUSK_SKY.hemiGround, t);
    this.hemiLight.intensity = THREE.MathUtils.lerp(0.55, 0.4, t);
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.72, 0.5, t);

    const fog = this.scene.fog;
    if (fog instanceof THREE.FogExp2) {
      fog.color.copy(GOLDEN_SKY.fog).lerp(DUSK_SKY.fog, t);
      fog.density = THREE.MathUtils.lerp(0.0017, 0.0021, t);
    }

    this.skyUniforms.uZenith.value.copy(GOLDEN_SKY.zenith).lerp(DUSK_SKY.zenith, t);
    this.skyUniforms.uMid.value.copy(GOLDEN_SKY.mid).lerp(DUSK_SKY.mid, t);
    this.skyUniforms.uHorizon.value.copy(GOLDEN_SKY.horizon).lerp(DUSK_SKY.horizon, t);
    this.skyUniforms.uSunCore.value.copy(GOLDEN_SKY.sunCore).lerp(DUSK_SKY.sunCore, t);
    this.skyUniforms.uSunRim.value.copy(GOLDEN_SKY.sunRim).lerp(DUSK_SKY.sunRim, t);
    this.skyUniforms.uDuskAmount.value = t;
    this.skyUniforms.uCloudLit.value.copy(GOLDEN_SKY.cloudLit).lerp(DUSK_SKY.cloudLit, t);
    this.skyUniforms.uCloudShadow.value
      .copy(GOLDEN_SKY.cloudShadow)
      .lerp(DUSK_SKY.cloudShadow, t);
  }

  public start(onFrame: FrameCallback): void {
    this.frameCallback = onFrame;
    this.clock.start();
    const tick = (): void => {
      this.rafId = requestAnimationFrame(tick);
      const dt = Math.min(this.clock.getDelta(), 0.05);
      this.elapsed += dt;
      this.skyUniforms.uTime.value = this.elapsed;
      this.skyDome.position.copy(this.camera.position);
      this.frameCallback?.(dt, this.elapsed);
      this.composer.render();
      this.input.endFrame();
    };
    tick();
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    this.input.dispose();
    this.assets.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }

  private readonly onResize = (): void => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.composer.setSize(width, height);
    this.bloomPass.setSize(width, height);
  };
}
