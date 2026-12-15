import * as THREE from 'three';
import { type VehicleEntity } from '../vehicles/InteractionController';
import { type SurfaceType } from '../vehicles/VehiclePhysics';
import { type VehicleTypeId } from '../vehicles/VehicleCatalog';
import { SEAWALL_X, isOnRoadSurface } from '../world/WorldLayout';

export interface AudioFrameState {
  playerX: number;
  playerZ: number;
  cameraRightX: number;
  cameraRightZ: number;
  isOnFoot: boolean;
  onFootSpeed: number;
  onFootGrounded: boolean;
  activeVehicle: VehicleEntity | null;
  throttleInput: number;
  hornPressed: boolean;
  inPursuit: boolean;
  vehicles: readonly VehicleEntity[];
}

export interface AudioHudSnapshot {
  unlocked: boolean;
  muted: boolean;
  bgmPlaying: boolean;
  contextState: AudioContextState | 'uninitialized';
  bgmDuration: number;
  bgmGain: number;
  masterGain: number;
}

const AUDIO_URLS = {
  bgm: '/audio/bgm_sunset.mp3',
  engine: '/audio/sfx_engine.mp3',
  siren: '/audio/sfx_siren.mp3',
  crash: '/audio/sfx_crash.mp3',
} as const;

type AudioTrackKey = keyof typeof AUDIO_URLS;

const VEHICLE_ENGINE_PITCH: Record<VehicleTypeId, number> = {
  car_sport: 1.14,
  car_sedan: 1.0,
  car_suv: 0.85,
  car_police: 0.94,
};

const VEHICLE_HORN_FREQS: Record<VehicleTypeId, readonly [number, number]> = {
  car_sport: [440, 554.37],
  car_sedan: [349.23, 440],
  car_suv: [277.18, 349.23],
  car_police: [311.13, 392.0],
};

function createPinkNoiseBuffer(ctx: AudioContext, seconds = 3.0): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;
  let b3 = 0;
  let b4 = 0;
  let b5 = 0;
  let b6 = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.969 * b2 + white * 0.153852;
    b3 = 0.8665 * b3 + white * 0.3104856;
    b4 = 0.55 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.016898;
    const sample = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
    b6 = white * 0.115926;
    data[i] = Math.max(-1, Math.min(1, sample));
  }
  return buffer;
}

function createWhiteNoiseBuffer(ctx: AudioContext, seconds = 2.0): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

function detectOnFootSurface(x: number, z: number): SurfaceType {
  if (x >= SEAWALL_X - 0.5) return 'sand';
  if (isOnRoadSurface(x, z)) return 'asphalt';
  if (x > 52 && x < SEAWALL_X) return 'grass';
  return 'cobble';
}

export class AudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private sirenGain: GainNode | null = null;
  private sirenPanner: StereoPannerNode | null = null;
  private screechGain: GainNode | null = null;
  private screechFilter: BiquadFilterNode | null = null;
  private surfGain: GainNode | null = null;
  private surfFilter: BiquadFilterNode | null = null;

  private hornGain: GainNode | null = null;
  private hornOscA: OscillatorNode | null = null;
  private hornOscB: OscillatorNode | null = null;
  private hornActive = false;

  private readonly rawBuffers = new Map<AudioTrackKey, ArrayBuffer>();
  private readonly decodedBuffers = new Map<AudioTrackKey, AudioBuffer>();
  private readonly fetchPromises = new Map<AudioTrackKey, Promise<ArrayBuffer | null>>();
  private readonly decodePromises = new Map<AudioTrackKey, Promise<void>>();
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private whiteNoiseBuffer: AudioBuffer | null = null;

  private bgmSource: AudioBufferSourceNode | null = null;
  private engineSource: AudioBufferSourceNode | null = null;
  private sirenSource: AudioBufferSourceNode | null = null;
  private screechSource: AudioBufferSourceNode | null = null;
  private surfSource: AudioBufferSourceNode | null = null;
  private surfLfo: OscillatorNode | null = null;

  private stateListenerBound = false;
  private muted = false;
  private footstepPhase = 0;
  private lastCrashTime = -10;
  private sirenDuckFactor = 1.0;

  constructor() {
    this.prefetchAllTracks();
    window.addEventListener('pointerdown', this.handleUnlockGesture, { passive: true });
    window.addEventListener('pointerup', this.handleUnlockGesture, { passive: true });
    window.addEventListener('keydown', this.handleUnlockGesture, { passive: true });
    window.addEventListener('touchstart', this.handleUnlockGesture, { passive: true });
    window.addEventListener('click', this.handleUnlockGesture, { passive: true });
  }

  private prefetchAllTracks(): void {
    const entries = Object.entries(AUDIO_URLS) as [AudioTrackKey, string][];
    for (const [key, url] of entries) {
      const promise = fetch(url)
        .then(async (res) => {
          if (!res.ok) return null;
          const buf = await res.arrayBuffer();
          this.rawBuffers.set(key, buf);
          if (this.ctx) {
            await this.decodeTrack(key, buf);
          }
          return buf;
        })
        .catch((error) => {
          console.warn(`[audio] Failed to fetch ${url}`, error);
          return null;
        });
      this.fetchPromises.set(key, promise);
    }
  }

  private readonly handleUnlockGesture = (): void => {
    this.unlock();
  };

  private isContextRunning(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  private startActiveLoops(): void {
    if (!this.isContextRunning()) return;
    this.ensureBgmLoop();
    this.ensureEngineLoop();
    this.ensureSirenLoop();
    this.removeUnlockListeners();
  }

  public unlock(): void {
    const AudioCtx =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = this.ctx ?? new AudioCtx();
      this.ctx = ctx;
      this.setupGraph(ctx);
      if (!this.stateListenerBound) {
        this.stateListenerBound = true;
        ctx.addEventListener('statechange', () => {
          if (ctx.state === 'running') {
            this.startActiveLoops();
          }
        });
      }
      if (ctx.state === 'suspended') {
        void ctx
          .resume()
          .then(() => {
            if (ctx.state === 'running') {
              this.startActiveLoops();
            }
          })
          .catch(() => {});
      } else if (ctx.state === 'running') {
        this.startActiveLoops();
      }
      void this.decodeAllLoadedTracks();
    } catch {
      // Ignore if AudioContext creation is blocked
    }
  }

  private removeUnlockListeners(): void {
    window.removeEventListener('pointerdown', this.handleUnlockGesture);
    window.removeEventListener('pointerup', this.handleUnlockGesture);
    window.removeEventListener('keydown', this.handleUnlockGesture);
    window.removeEventListener('touchstart', this.handleUnlockGesture);
    window.removeEventListener('click', this.handleUnlockGesture);
  }

  private setupGraph(ctx: AudioContext): void {
    if (this.masterGain) return;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 18;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.2;
    compressor.connect(ctx.destination);

    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.85;
    master.connect(compressor);
    this.masterGain = master;

    this.bgmGain = ctx.createGain();
    this.bgmGain.gain.value = 0.38;
    this.bgmGain.connect(master);

    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineGain.connect(master);

    this.sirenPanner = ctx.createStereoPanner();
    this.sirenGain = ctx.createGain();
    this.sirenGain.gain.value = 0;
    this.sirenGain.connect(this.sirenPanner);
    this.sirenPanner.connect(master);

    // Procedural noise buffers
    this.pinkNoiseBuffer = createPinkNoiseBuffer(ctx, 3.0);
    this.whiteNoiseBuffer = createWhiteNoiseBuffer(ctx, 2.0);

    // Tire screech / sand spray chain
    this.screechFilter = ctx.createBiquadFilter();
    this.screechFilter.type = 'bandpass';
    this.screechFilter.frequency.value = 1400;
    this.screechFilter.Q.value = 5.0;

    this.screechGain = ctx.createGain();
    this.screechGain.gain.value = 0;
    this.screechFilter.connect(this.screechGain);
    this.screechGain.connect(master);

    const screechSrc = ctx.createBufferSource();
    screechSrc.buffer = this.whiteNoiseBuffer;
    screechSrc.loop = true;
    screechSrc.connect(this.screechFilter);
    screechSrc.start();
    this.screechSource = screechSrc;

    // Ocean surf ambience chain (lowpassed pink noise + slow wave LFO)
    this.surfFilter = ctx.createBiquadFilter();
    this.surfFilter.type = 'lowpass';
    this.surfFilter.frequency.value = 360;
    this.surfFilter.Q.value = 0.9;

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.14;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 210;
    lfo.connect(lfoGain);
    lfoGain.connect(this.surfFilter.frequency);
    lfo.start();
    this.surfLfo = lfo;

    this.surfGain = ctx.createGain();
    this.surfGain.gain.value = 0;
    this.surfFilter.connect(this.surfGain);
    this.surfGain.connect(master);

    const surfSrc = ctx.createBufferSource();
    surfSrc.buffer = this.pinkNoiseBuffer;
    surfSrc.loop = true;
    surfSrc.connect(this.surfFilter);
    surfSrc.start();
    this.surfSource = surfSrc;

    // Procedural dual-tone car horn
    const hornFilter = ctx.createBiquadFilter();
    hornFilter.type = 'lowpass';
    hornFilter.frequency.value = 1750;
    this.hornGain = ctx.createGain();
    this.hornGain.gain.value = 0;
    hornFilter.connect(this.hornGain);
    this.hornGain.connect(master);

    this.hornOscA = ctx.createOscillator();
    this.hornOscA.type = 'sawtooth';
    this.hornOscA.frequency.value = 349.23;
    this.hornOscA.connect(hornFilter);
    this.hornOscA.start();

    this.hornOscB = ctx.createOscillator();
    this.hornOscB.type = 'triangle';
    this.hornOscB.frequency.value = 440;
    this.hornOscB.connect(hornFilter);
    this.hornOscB.start();
  }

  private async decodeAllLoadedTracks(): Promise<void> {
    const keys: AudioTrackKey[] = ['bgm', 'engine', 'siren', 'crash'];
    await Promise.all(
      keys.map(async (key) => {
        let raw = this.rawBuffers.get(key) ?? null;
        if (!raw) {
          const pendingFetch = this.fetchPromises.get(key);
          if (pendingFetch) raw = await pendingFetch;
        }
        if (raw) {
          await this.decodeTrack(key, raw);
        }
      }),
    );
  }

  private decodeTrack(key: AudioTrackKey, raw: ArrayBuffer): Promise<void> {
    if (!this.ctx || this.decodedBuffers.has(key)) return Promise.resolve();
    const existing = this.decodePromises.get(key);
    if (existing) return existing;
    const ctx = this.ctx;
    const task = ctx
      .decodeAudioData(raw.slice(0))
      .then((decoded) => {
        this.decodedBuffers.set(key, decoded);
        if (this.isContextRunning()) {
          if (key === 'bgm') this.ensureBgmLoop();
          if (key === 'engine') this.ensureEngineLoop();
          if (key === 'siren') this.ensureSirenLoop();
        }
      })
      .catch((error) => {
        console.warn(`[audio] Failed to decode ${key}`, error);
        this.decodePromises.delete(key);
      });
    this.decodePromises.set(key, task);
    return task;
  }

  private ensureBgmLoop(): void {
    if (!this.ctx || !this.bgmGain || this.bgmSource || !this.isContextRunning()) return;
    const buf = this.decodedBuffers.get('bgm');
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(this.bgmGain);
    src.start(0);
    this.bgmSource = src;
  }

  private ensureEngineLoop(): void {
    if (!this.ctx || !this.engineGain || this.engineSource || !this.isContextRunning()) return;
    const buf = this.decodedBuffers.get('engine');
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(this.engineGain);
    src.start(0);
    this.engineSource = src;
  }

  private ensureSirenLoop(): void {
    if (!this.ctx || !this.sirenGain || this.sirenSource || !this.isContextRunning()) return;
    const buf = this.decodedBuffers.get('siren');
    if (!buf) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(this.sirenGain);
    src.start(0);
    this.sirenSource = src;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.85, this.ctx.currentTime, 0.04);
    }
    return this.muted;
  }

  public getSnapshot(): AudioHudSnapshot {
    const running = this.isContextRunning();
    return {
      unlocked: running,
      muted: this.muted,
      bgmPlaying: running && !this.muted && this.bgmSource !== null,
      contextState: this.ctx?.state ?? 'uninitialized',
      bgmDuration: Number((this.decodedBuffers.get('bgm')?.duration ?? 0).toFixed(2)),
      bgmGain: Number((this.bgmGain?.gain.value ?? 0).toFixed(3)),
      masterGain: Number((this.masterGain?.gain.value ?? 0).toFixed(3)),
    };
  }

  public playCrash(impactSpeed: number, explosion = false): void {
    if (!this.ctx || !this.masterGain || !this.isContextRunning() || this.muted) return;
    const now = this.ctx.currentTime;
    if (!explosion && now - this.lastCrashTime < 0.12) return;
    this.lastCrashTime = now;

    const norm = THREE.MathUtils.clamp((impactSpeed - 2.8) / 16, 0.12, 1.0);
    const buf = this.decodedBuffers.get('crash');
    if (buf) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = 0.9 + Math.random() * 0.22;
      const g = this.ctx.createGain();
      g.gain.value = norm * 0.72;
      src.connect(g);
      g.connect(this.masterGain);
      src.start(now);
      return;
    }

    // Fallback short thud if MP3 not yet decoded
    this.triggerNoiseBurst(now, 0.14, 240, 1.2, norm * 0.35);
  }

  public playWantedTrigger(): void {
    if (!this.ctx || !this.masterGain || !this.isContextRunning() || this.muted) return;
    const now = this.ctx.currentTime;
    this.playTone(now, 523.25, 0.09, 'triangle', 0.12);
    this.playTone(now + 0.09, 659.25, 0.14, 'triangle', 0.12);
  }

  public playMissionAccept(): void {
    if (!this.ctx || !this.masterGain || !this.isContextRunning() || this.muted) return;
    const now = this.ctx.currentTime;
    this.playTone(now, 587.33, 0.08, 'sine', 0.14);
    this.playTone(now + 0.08, 880, 0.16, 'sine', 0.14);
  }

  public playMissionComplete(): void {
    if (!this.ctx || !this.masterGain || !this.isContextRunning() || this.muted) return;
    const now = this.ctx.currentTime;
    this.playTone(now, 523.25, 0.09, 'triangle', 0.15);
    this.playTone(now + 0.09, 659.25, 0.09, 'triangle', 0.15);
    this.playTone(now + 0.18, 783.99, 0.1, 'triangle', 0.15);
    this.playTone(now + 0.28, 1046.5, 0.24, 'triangle', 0.18);
  }

  public playMissionFail(): void {
    if (!this.ctx || !this.masterGain || !this.isContextRunning() || this.muted) return;
    const now = this.ctx.currentTime;
    this.playTone(now, 349.23, 0.14, 'sawtooth', 0.09);
    this.playTone(now + 0.14, 261.63, 0.24, 'sawtooth', 0.09);
  }

  public update(dt: number, state: AudioFrameState): void {
    if (!this.ctx || !this.isContextRunning()) return;
    const now = this.ctx.currentTime;
    const clampedDt = Math.min(Math.max(dt, 1e-4), 0.05);

    this.ensureBgmLoop();
    this.ensureEngineLoop();
    this.ensureSirenLoop();

    // 1. Engine pitch & gain
    if (this.engineGain && this.engineSource) {
      if (state.activeVehicle) {
        const vp = state.activeVehicle.physics;
        const speedNorm = THREE.MathUtils.clamp(vp.totalSpeed / vp.definition.handling.maxSpeed, 0, 1.15);
        const revBoost = Math.abs(state.throttleInput) * 0.18;
        const classFactor = VEHICLE_ENGINE_PITCH[state.activeVehicle.typeId];
        const targetRate = THREE.MathUtils.clamp(
          (0.68 + speedNorm * 0.92 + revBoost) * classFactor,
          0.55,
          2.05,
        );
        const targetGain = 0.16 + speedNorm * 0.18 + Math.abs(state.throttleInput) * 0.08;
        this.engineSource.playbackRate.setTargetAtTime(targetRate, now, 0.06);
        this.engineGain.gain.setTargetAtTime(targetGain, now, 0.07);
      } else {
        this.engineGain.gain.setTargetAtTime(0, now, 0.08);
      }
    }

    // 2. Tire screech / sand spray
    if (this.screechGain && this.screechFilter) {
      if (state.activeVehicle) {
        const vp = state.activeVehicle.physics;
        const onSandOrGrass = vp.surface === 'sand' || vp.surface === 'grass';
        const speedFactor = THREE.MathUtils.clamp((vp.totalSpeed - 2.5) / 10, 0, 1);
        if (vp.isDrifting && speedFactor > 0.05) {
          const intensity = THREE.MathUtils.clamp(vp.driftIntensity, 0, 1);
          const targetFreq = onSandOrGrass
            ? 460 + intensity * 260
            : 1180 + intensity * 640;
          const targetQ = onSandOrGrass ? 1.4 : 5.2;
          const targetGain = (onSandOrGrass ? 0.14 : 0.2) * intensity * speedFactor;
          this.screechFilter.frequency.setTargetAtTime(targetFreq, now, 0.05);
          this.screechFilter.Q.setTargetAtTime(targetQ, now, 0.05);
          this.screechGain.gain.setTargetAtTime(targetGain, now, 0.04);
        } else if (onSandOrGrass && vp.totalSpeed > 5.0) {
          // Subtle continuous sand/grass tire rustle when speeding on the beach
          const sandRatio = THREE.MathUtils.clamp((vp.totalSpeed - 5.0) / 18, 0, 1);
          this.screechFilter.frequency.setTargetAtTime(420, now, 0.08);
          this.screechFilter.Q.setTargetAtTime(1.1, now, 0.08);
          this.screechGain.gain.setTargetAtTime(0.065 * sandRatio, now, 0.08);
        } else {
          this.screechGain.gain.setTargetAtTime(0, now, 0.06);
        }
      } else {
        this.screechGain.gain.setTargetAtTime(0, now, 0.06);
      }
    }

    // 3. 3D Distance-attenuated Police Siren
    let nearestSirenDist = Infinity;
    let nearestSirenPan = 0;
    for (const v of state.vehicles) {
      if (!v.visuals.lightbarActive) continue;
      const dx = v.physics.position.x - state.playerX;
      const dz = v.physics.position.z - state.playerZ;
      const dist = Math.hypot(dx, dz);
      if (dist < nearestSirenDist) {
        nearestSirenDist = dist;
        if (dist > 0.5) {
          const dotRight = (dx * state.cameraRightX + dz * state.cameraRightZ) / dist;
          nearestSirenPan = THREE.MathUtils.clamp(dotRight, -0.9, 0.9);
        } else {
          nearestSirenPan = 0;
        }
      }
    }

    if (this.sirenGain && this.sirenPanner) {
      if (nearestSirenDist < 130) {
        const atten = 1 / (1 + Math.pow(nearestSirenDist / 24, 1.65));
        const targetGain = THREE.MathUtils.clamp(atten * 0.4, 0, 0.36);
        this.sirenGain.gain.setTargetAtTime(targetGain, now, 0.08);
        this.sirenPanner.pan.setTargetAtTime(nearestSirenPan, now, 0.08);
        this.sirenDuckFactor = THREE.MathUtils.lerp(1.0, 0.58, THREE.MathUtils.clamp(atten * 1.1, 0, 1));
      } else {
        this.sirenGain.gain.setTargetAtTime(0, now, 0.12);
        this.sirenPanner.pan.setTargetAtTime(0, now, 0.1);
        this.sirenDuckFactor = 1.0;
      }
    }

    if (this.bgmGain) {
      const pursuitDuck = state.inPursuit ? 0.50 : 1.0;
      this.bgmGain.gain.setTargetAtTime(0.38 * pursuitDuck * this.sirenDuckFactor, now, 0.2);
    }

    // 4. Ocean Surf Ambience near beach (X > 72)
    if (this.surfGain) {
      const shoreProx = THREE.MathUtils.clamp((state.playerX - 72) / 48, 0, 1);
      const targetSurf = shoreProx * shoreProx * 0.24;
      this.surfGain.gain.setTargetAtTime(targetSurf, now, 0.15);
    }

    // 5. Procedural Footsteps
    if (state.isOnFoot && state.onFootGrounded && state.onFootSpeed > 0.65) {
      const strideRate = state.onFootSpeed > 4.6 ? 3.35 : 2.1;
      this.footstepPhase += clampedDt * strideRate;
      if (this.footstepPhase >= 1.0) {
        this.footstepPhase -= 1.0;
        const surf = detectOnFootSurface(state.playerX, state.playerZ);
        const isRun = state.onFootSpeed > 4.6;
        this.triggerFootstep(now, surf, isRun);
      }
    } else {
      this.footstepPhase = 0.65; // Trigger promptly when starting to walk
    }

    // 6. Car Horn [H]
    if (this.hornGain && this.hornOscA && this.hornOscB) {
      const wantHorn = state.activeVehicle !== null && state.hornPressed;
      if (wantHorn && state.activeVehicle) {
        const [fA, fB] = VEHICLE_HORN_FREQS[state.activeVehicle.typeId];
        this.hornOscA.frequency.setTargetAtTime(fA, now, 0.015);
        this.hornOscB.frequency.setTargetAtTime(fB, now, 0.015);
        if (!this.hornActive) {
          this.hornGain.gain.setTargetAtTime(0.16, now, 0.015);
          this.hornActive = true;
        }
      } else if (this.hornActive) {
        this.hornGain.gain.setTargetAtTime(0, now, 0.02);
        this.hornActive = false;
      }
    }
  }

  private triggerFootstep(now: number, surface: SurfaceType, isRun: boolean): void {
    const vol = isRun ? 0.12 : 0.075;
    if (surface === 'sand') {
      this.triggerNoiseBurst(now, 0.085, 720 + Math.random() * 180, 0.9, vol * 0.9);
    } else if (surface === 'grass') {
      this.triggerNoiseBurst(now, 0.07, 980 + Math.random() * 200, 1.1, vol * 0.8);
    } else {
      this.triggerNoiseBurst(now, 0.042, 1350 + Math.random() * 350, 2.2, vol);
      this.playTone(now, isRun ? 115 : 95, 0.045, 'sine', vol * 0.65);
    }
  }

  private triggerNoiseBurst(
    startTime: number,
    duration: number,
    freq: number,
    q: number,
    gainLevel: number,
  ): void {
    if (!this.ctx || !this.masterGain || !this.whiteNoiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.whiteNoiseBuffer;
    const offset = Math.random() * Math.max(0.1, this.whiteNoiseBuffer.duration - duration - 0.05);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    filter.Q.value = q;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.001, gainLevel), startTime + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(startTime, offset, duration + 0.01);
  }

  private playTone(
    startTime: number,
    freq: number,
    duration: number,
    type: OscillatorType,
    gainLevel: number,
  ): void {
    if (!this.ctx || !this.masterGain) return;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(gainLevel, startTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  public dispose(): void {
    this.removeUnlockListeners();
    try {
      this.bgmSource?.stop();
      this.engineSource?.stop();
      this.sirenSource?.stop();
      this.screechSource?.stop();
      this.surfSource?.stop();
      this.surfLfo?.stop();
      this.hornOscA?.stop();
      this.hornOscB?.stop();
      void this.ctx?.close();
    } catch {
      // Ignore cleanup errors
    }
    this.ctx = null;
  }
}
