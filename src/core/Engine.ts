import * as THREE from 'three';
import { AssetLoader } from './AssetLoader';
import { Input } from './Input';

export type FrameCallback = (dt: number, elapsed: number) => void;
export type RenderHook = (scene: THREE.Scene, camera: THREE.PerspectiveCamera) => void;

const SUN_DIRECTION = new THREE.Vector3(0.54, 0.16, -0.82).normalize();
const SHADOW_RANGE = 38;
const SHADOW_MAP_SIZE = 2048;

interface SkyUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTime: THREE.IUniform<number>;
  uTwilight: THREE.IUniform<number>;
  topColor: THREE.IUniform<THREE.Color>;
  midColor: THREE.IUniform<THREE.Color>;
  horizonColor: THREE.IUniform<THREE.Color>;
  sunDir: THREE.IUniform<THREE.Vector3>;
  sunColor: THREE.IUniform<THREE.Color>;
}

function createSunsetSkyDome(sunDir: THREE.Vector3): { mesh: THREE.Mesh; uniforms: SkyUniforms } {
  const skyGeo = new THREE.SphereGeometry(520, 48, 32);
  const uniforms: SkyUniforms = {
    uTime: { value: 0 },
    uTwilight: { value: 0 },
    topColor: { value: new THREE.Color(0x415274) },
    midColor: { value: new THREE.Color(0xc97b74) },
    horizonColor: { value: new THREE.Color(0xffb48a) },
    sunDir: { value: sunDir.clone() },
    sunColor: { value: new THREE.Color(0xffe6a8) },
  };
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms,
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uTwilight;
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 horizonColor;
      uniform vec3 sunDir;
      uniform vec3 sunColor;
      varying vec3 vWorldDir;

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
        float v = 0.0;
        float a = 0.5;
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = rot * p * 2.04;
          a *= 0.5;
        }
        return v;
      }

      vec3 safeNormalize(vec3 v, vec3 fallback) {
        float lenSq = dot(v, v);
        return lenSq > 1e-8 ? v * inversesqrt(lenSq) : fallback;
      }

      void main() {
        vec3 d = safeNormalize(vWorldDir, vec3(0.0, 1.0, 0.0));
        float h = clamp(d.y, -0.05, 1.0);

        vec3 top = mix(topColor, vec3(0.15, 0.16, 0.30), uTwilight);
        vec3 mid = mix(midColor, vec3(0.45, 0.27, 0.44), uTwilight);
        vec3 hor = mix(horizonColor, vec3(0.85, 0.46, 0.42), uTwilight);

        vec3 sky = mix(hor, mid, smoothstep(0.0, 0.20, max(h, 0.0)));
        sky = mix(sky, top, smoothstep(0.16, 0.66, max(h, 0.0)));

        vec3 sDir = safeNormalize(sunDir, vec3(0.0, 1.0, 0.0));
        float sunDot = max(dot(d, sDir), 0.0);
        float wideGlow = pow(max(sunDot, 1e-4), 5.0) * mix(0.24, 0.14, uTwilight);
        float halo = pow(max(sunDot, 1e-4), 42.0) * mix(0.62, 0.35, uTwilight);
        float core = smoothstep(0.9991, 0.99955, sunDot);
        sky += sunColor * (wideGlow + halo);
        sky = mix(sky, sunColor * 2.2, core);

        // Layered golden-hour & twilight clouds above the horizon
        if (d.y > 0.015) {
          vec2 cloudUV = d.xz / (d.y + 0.14) * 1.15 + vec2(uTime * 0.008, uTime * 0.004);
          float c1 = fbm(cloudUV * 1.35);
          float c2 = fbm(cloudUV * 2.7 - vec2(uTime * 0.012, 0.0));
          float density = smoothstep(0.49, 0.78, c1 * 0.72 + c2 * 0.34);
          float horizonFade = smoothstep(0.015, 0.13, d.y) * smoothstep(0.85, 0.22, d.y);
          density *= horizonFade;

          vec3 cloudShadow = mix(vec3(0.42, 0.31, 0.44), vec3(0.18, 0.16, 0.30), uTwilight);
          vec3 cloudLit = mix(vec3(1.0, 0.80, 0.56), vec3(0.95, 0.52, 0.48), uTwilight);
          float sunRim = pow(max(sunDot, 1e-4), 2.2) * 0.85 + 0.22;
          vec3 cloudCol = mix(cloudShadow, cloudLit, clamp(sunRim * (1.15 - c2 * 0.45), 0.0, 1.0));
          sky = mix(sky, cloudCol, density * 0.74);
        }

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(skyGeo, skyMat);
  mesh.name = 'SunsetSkyDome';
  mesh.renderOrder = -10;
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
  private readonly clock = new THREE.Clock();
  private rafId = 0;
  private elapsed = 0;
  private twilightTarget = 0;
  private twilightCurrent = 0;
  private frameCallback: FrameCallback | null = null;
  private customRender: RenderHook | null = null;
  private resizeListeners = new Set<(w: number, h: number) => void>();

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0xe9a385, 0.0019);

    const sky = createSunsetSkyDome(this.sunDirection);
    this.skyDome = sky.mesh;
    this.skyUniforms = sky.uniforms;
    this.scene.add(this.skyDome);

    this.camera = new THREE.PerspectiveCamera(
      58,
      window.innerWidth / window.innerHeight,
      0.2,
      700,
    );

    this.hemiLight = new THREE.HemisphereLight(0x8fa8d6, 0x5c463e, 0.56);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xffbb7a, 3.1);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
    this.sunLight.shadow.camera.left = -SHADOW_RANGE;
    this.sunLight.shadow.camera.right = SHADOW_RANGE;
    this.sunLight.shadow.camera.top = SHADOW_RANGE;
    this.sunLight.shadow.camera.bottom = -SHADOW_RANGE;
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 260;
    this.sunLight.shadow.bias = -0.00015;
    this.sunLight.shadow.normalBias = 0.012;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);
    this.setShadowFocus(0, 0);

    this.assets = new AssetLoader();
    this.input = new Input(this.renderer.domElement);

    window.addEventListener('resize', this.onResize);
  }

  public async initEnvironment(): Promise<void> {
    try {
      const envTex = await this.assets.loadSunsetEnvironment(this.renderer);
      this.scene.environment = envTex;
      this.scene.environmentIntensity = 0.72;
    } catch (err) {
      console.warn('Failed to load /env/sunset.hdr:', err);
    }
  }

  public setTwilightMode(enabled: boolean): void {
    this.twilightTarget = enabled ? 1 : 0;
  }

  public getTwilightFactor(): number {
    return this.twilightCurrent;
  }

  public setShadowFocus(x: number, z: number): void {
    const texelWorld = (SHADOW_RANGE * 2) / SHADOW_MAP_SIZE;
    const sx = Math.round(x / texelWorld) * texelWorld;
    const sz = Math.round(z / texelWorld) * texelWorld;
    this.sunLight.target.position.set(sx, 0, sz);
    this.sunLight.position
      .copy(this.sunDirection)
      .multiplyScalar(120)
      .add(this.sunLight.target.position);
    this.sunLight.target.updateMatrixWorld();
  }

  public setRenderHook(hook: RenderHook | null): void {
    this.customRender = hook;
  }

  public addResizeListener(listener: (w: number, h: number) => void): () => void {
    this.resizeListeners.add(listener);
    return () => {
      this.resizeListeners.delete(listener);
    };
  }

  public start(onFrame: FrameCallback): void {
    this.frameCallback = onFrame;
    this.clock.start();
    const tick = (): void => {
      this.rafId = requestAnimationFrame(tick);
      const dt = Math.min(this.clock.getDelta(), 0.05);
      this.elapsed += dt;

      if (Math.abs(this.twilightCurrent - this.twilightTarget) > 1e-3) {
        this.twilightCurrent = THREE.MathUtils.lerp(
          this.twilightCurrent,
          this.twilightTarget,
          1 - Math.exp(-3.5 * dt),
        );
        this.skyUniforms.uTwilight.value = this.twilightCurrent;
        this.sunLight.intensity = THREE.MathUtils.lerp(3.1, 1.35, this.twilightCurrent);
        this.hemiLight.intensity = THREE.MathUtils.lerp(0.56, 0.42, this.twilightCurrent);
        this.scene.environmentIntensity = THREE.MathUtils.lerp(0.72, 0.45, this.twilightCurrent);
        const fog = this.scene.fog as THREE.FogExp2 | null;
        if (fog) {
          fog.color.setHex(0xe9a385).lerp(new THREE.Color(0x52416b), this.twilightCurrent);
        }
      }

      this.skyUniforms.uTime.value = this.elapsed;
      this.skyDome.position.copy(this.camera.position);
      this.frameCallback?.(dt, this.elapsed);

      if (this.customRender) {
        this.customRender(this.scene, this.camera);
      } else {
        this.renderer.render(this.scene, this.camera);
      }
      this.input.endFrame();
    };
    tick();
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    this.input.dispose();
    this.assets.dispose();
    this.renderer.dispose();
  }

  private readonly onResize = (): void => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    for (const listener of this.resizeListeners) {
      listener(w, h);
    }
  };
}
