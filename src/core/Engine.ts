import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { AssetLoader } from './AssetLoader';
import { Input } from './Input';

export type FrameCallback = (dt: number, elapsed: number) => void;

// ~7° above the horizon in golden hour, ~4° in dusk.
const SUN_DIRECTION = new THREE.Vector3(0.94, 0.16, -1.05).normalize();
const DUSK_SUN_DIRECTION = new THREE.Vector3(0.94, 0.08, -1.05).normalize();
const SHADOW_EXTENT = 54;
const SHADOW_MAP_SIZE = 2048;

const GOLDEN_SKY = {
  zenith: new THREE.Color('#2e4a7c'),
  mid: new THREE.Color('#c87266'),
  horizon: new THREE.Color('#ff9d5c'),
  sunCore: new THREE.Color('#fff0be'),
  sunRim: new THREE.Color('#ff9e52'),
  cloudLit: new THREE.Color('#f7aa7c'),
  cloudShadow: new THREE.Color('#9c596a'),
  sunLight: new THREE.Color('#ffc07a'),
  hemiSky: new THREE.Color('#8fa8d6'),
  hemiGround: new THREE.Color('#6b5046'),
  fog: new THREE.Color('#e89c78'),
};

const DUSK_SKY = {
  zenith: new THREE.Color('#181a38'),
  mid: new THREE.Color('#583766'),
  horizon: new THREE.Color('#c66670'),
  sunCore: new THREE.Color('#ffcb86'),
  sunRim: new THREE.Color('#ff6a52'),
  cloudLit: new THREE.Color('#ad6284'),
  cloudShadow: new THREE.Color('#342546'),
  sunLight: new THREE.Color('#ff8858'),
  hemiSky: new THREE.Color('#5a4b88'),
  hemiGround: new THREE.Color('#282038'),
  fog: new THREE.Color('#3c2d50'),
};

const HDR_SANITIZER_SHADER = {
  name: 'HdrSanitizerShader',
  uniforms: { tDiffuse: { value: null } },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    varying vec2 vUv;

    float sanitizeChannel(float value) {
      if (isnan(value) || isinf(value) || !(value >= 0.0)) return 0.0;
      return min(value, 16.0);
    }

    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 rgb = vec3(
        sanitizeChannel(texel.r),
        sanitizeChannel(texel.g),
        sanitizeChannel(texel.b)
      );
      float alpha = (isnan(texel.a) || isinf(texel.a)) ? 1.0 : clamp(texel.a, 0.0, 1.0);
      gl_FragColor = vec4(rgb, alpha);
    }
  `,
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

        // Soft, gradient sun disc: warm core with a golden-amber atmospheric bloom.
        float wideGlow = pow(max(sunDot, 0.0001), 10.0) * mix(0.18, 0.12, uDuskAmount);
        float halo = pow(max(sunDot, 0.0001), mix(140.0, 90.0, uDuskAmount)) * mix(0.45, 0.35, uDuskAmount);
        float discLow = mix(0.99988, 0.99990, uDuskAmount);
        float discHigh = mix(0.99996, 0.99996, uDuskAmount);
        float disc = smoothstep(discLow, discHigh, sunDot);
        float core = smoothstep(
          mix(0.999945, 0.999942, uDuskAmount),
          mix(0.999988, 0.999982, uDuskAmount),
          sunDot
        );
        vec3 sunColor = mix(uSunRim, uSunCore, core);
        float occlusion = 1.0 - cloudCover * mix(0.35, 0.88, uDuskAmount) * smoothstep(0.02, 0.16, direction.y);
        float glowOcclusion = mix(1.0, occlusion, uDuskAmount);
        sky += uSunCore * (wideGlow + halo) * glowOcclusion;
        float discGain = mix(1.95, 1.45, uDuskAmount);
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
  private readonly sanitizerPass: ShaderPass;
  private readonly bloomPass: UnrealBloomPass;
  private readonly clock = new THREE.Clock();
  private rafId = 0;
  private elapsed = 0;
  private frameCallback: FrameCallback | null = null;
  private lastSceneCalls = 0;
  private lastSceneTriangles = 0;

  public get sceneCalls(): number {
    return this.lastSceneCalls;
  }

  public get sceneTriangles(): number {
    return this.lastSceneTriangles;
  }

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    this.renderer.info.autoReset = false;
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
    this.scene.fog = new THREE.FogExp2(0xe89c78, 0.0017);
    this.scene.onAfterRender = (): void => {
      this.lastSceneCalls = this.renderer.info.render.calls;
      this.lastSceneTriangles = this.renderer.info.render.triangles;
    };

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
    this.sunLight.shadow.camera.far = 340;
    this.sunLight.shadow.camera.updateProjectionMatrix();
    this.sunLight.shadow.bias = -0.00008;
    this.sunLight.shadow.normalBias = 0.009;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);
    this.setShadowFocus(24, 86);

    this.assets = new AssetLoader();
    this.input = new Input(this.renderer.domElement);

    const bufferSize = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const composerTarget = new THREE.WebGLRenderTarget(bufferSize.x, bufferSize.y, {
      type: THREE.HalfFloatType,
      samples: 0,
    });
    this.composer = new EffectComposer(this.renderer, composerTarget);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.sanitizerPass = new ShaderPass(HDR_SANITIZER_SHADER);
    this.composer.addPass(this.sanitizerPass);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      0.16,
      0.35,
      1.12,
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
    this.renderer.toneMappingExposure = THREE.MathUtils.lerp(0.92, 0.84, t);
    this.bloomPass.strength = THREE.MathUtils.lerp(0.18, 0.42, t);
    this.bloomPass.threshold = THREE.MathUtils.lerp(1.08, 0.90, t);
    this.sunDirection.copy(SUN_DIRECTION).lerp(DUSK_SUN_DIRECTION, t).normalize();
    this.skyUniforms.uSunDir.value.copy(this.sunDirection);
    this.setShadowFocus(this.sunLight.target.position.x, this.sunLight.target.position.z);
    this.sunLight.color.copy(GOLDEN_SKY.sunLight).lerp(DUSK_SKY.sunLight, t);
    this.sunLight.intensity = THREE.MathUtils.lerp(2.45, 0.58, t);
    this.hemiLight.color.copy(GOLDEN_SKY.hemiSky).lerp(DUSK_SKY.hemiSky, t);
    this.hemiLight.groundColor.copy(GOLDEN_SKY.hemiGround).lerp(DUSK_SKY.hemiGround, t);
    this.hemiLight.intensity = THREE.MathUtils.lerp(0.55, 0.30, t);
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.72, 0.32, t);

    const fog = this.scene.fog;
    if (fog instanceof THREE.FogExp2) {
      fog.color.copy(GOLDEN_SKY.fog).lerp(DUSK_SKY.fog, t);
      fog.density = THREE.MathUtils.lerp(0.0017, 0.0022, t);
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

  public captureFrame(): string {
    this.renderer.info.reset();
    this.composer.render();
    return this.renderer.domElement.toDataURL('image/png');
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
      this.renderer.info.reset();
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
    this.sanitizerPass.dispose();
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
