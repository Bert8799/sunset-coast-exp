import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { type Engine } from './Engine';

const BASE_BLOOM_STRENGTH = 0.16;
const TWILIGHT_BLOOM_STRENGTH = 0.36;
const BLOOM_RADIUS = 0.35;
const BLOOM_THRESHOLD = 1.12;

const HdrSanitizerShader = {
  name: 'HdrSanitizerShader',
  uniforms: {
    tDiffuse: { value: null },
  },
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

    float sanitizeChannel(float x) {
      if (isnan(x) || isinf(x) || !(x >= 0.0)) return 0.0;
      return min(x, 16.0);
    }

    void main() {
      vec4 texel = texture2D(tDiffuse, vUv);
      vec3 rgb = vec3(
        sanitizeChannel(texel.r),
        sanitizeChannel(texel.g),
        sanitizeChannel(texel.b)
      );
      float a = (isnan(texel.a) || isinf(texel.a)) ? 1.0 : clamp(texel.a, 0.0, 1.0);
      gl_FragColor = vec4(rgb, a);
    }
  `,
};

export class PostProcessPipeline {
  private readonly engine: Engine;
  private readonly composer: EffectComposer;
  private readonly renderPass: RenderPass;
  private readonly sanitizerPass: ShaderPass;
  private readonly bloomPass: UnrealBloomPass;
  private readonly outputPass: OutputPass;
  private readonly renderTarget: THREE.WebGLRenderTarget;
  private readonly removeResizeListener: () => void;
  private enabled = true;

  constructor(engine: Engine) {
    this.engine = engine;

    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    const pixelRatio = engine.renderer.getPixelRatio();

    this.renderTarget = new THREE.WebGLRenderTarget(
      Math.floor(width * pixelRatio),
      Math.floor(height * pixelRatio),
      {
        type: THREE.HalfFloatType,
        samples: 0,
      },
    );

    this.composer = new EffectComposer(engine.renderer, this.renderTarget);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);

    this.renderPass = new RenderPass(engine.scene, engine.camera);
    this.sanitizerPass = new ShaderPass(HdrSanitizerShader);
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      BASE_BLOOM_STRENGTH,
      BLOOM_RADIUS,
      BLOOM_THRESHOLD,
    );
    this.outputPass = new OutputPass();

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.sanitizerPass);
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(this.outputPass);

    this.engine.setRenderHook(this.render);
    this.removeResizeListener = this.engine.addResizeListener(this.handleResize);
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.engine.setRenderHook(enabled ? this.render : null);
  }

  public setTwilightFactor(t: number): void {
    const clamped = THREE.MathUtils.clamp(t, 0, 1);
    this.bloomPass.strength = THREE.MathUtils.lerp(
      BASE_BLOOM_STRENGTH,
      TWILIGHT_BLOOM_STRENGTH,
      clamped,
    );
  }

  private readonly render = (): void => {
    this.composer.render();
  };

  private readonly handleResize = (w: number, h: number): void => {
    const width = Math.max(1, w);
    const height = Math.max(1, h);
    const pixelRatio = this.engine.renderer.getPixelRatio();
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    this.bloomPass.resolution.set(width, height);
  };

  public dispose(): void {
    this.removeResizeListener();
    this.engine.setRenderHook(null);
    this.sanitizerPass.dispose();
    this.bloomPass.dispose();
    this.outputPass.dispose();
    this.composer.dispose();
    this.renderTarget.dispose();
  }
}
