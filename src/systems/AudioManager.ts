import type {
  AudioSnapshot,
  InputState,
  PlayerMode,
  VehicleSnapshot,
} from '../types/protocol';

export interface AudioFrame {
  playerMode: PlayerMode;
  playerSpeed: number;
  vehicle: VehicleSnapshot;
  wantedStars: number;
  nearestPoliceDistance: number;
  activePursuers: number;
}

type TrackId = 'bgm' | 'engine' | 'siren' | 'crash';

const TRACK_PATHS: Record<TrackId, string> = {
  bgm: '/audio/bgm_sunset.mp3',
  engine: '/audio/sfx_engine.mp3',
  siren: '/audio/sfx_siren.mp3',
  crash: '/audio/sfx_crash.mp3',
};

/**
 * Hybrid MP3 + Web Audio soundscape. The preloaded tracks carry the sunset
 * bed, engine loop, siren and crash; procedural noise/oscillators add tyre
 * screech, surf, footsteps and the horn. Simulation state is only read here.
 */
export class AudioManager {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineTrackGain: GainNode | null = null;
  private engineTrackSource: AudioBufferSourceNode | null = null;
  private tireGain: GainNode | null = null;
  private surfGain: GainNode | null = null;
  private sirenGain: GainNode | null = null;
  private sirenOsc: OscillatorNode | null = null;
  private sirenLfo: OscillatorNode | null = null;
  private sirenTrackGain: GainNode | null = null;
  private readonly buffers = new Map<TrackId, AudioBuffer>();
  private readonly listeners: Array<() => void> = [];
  private noiseBuffer: AudioBuffer | null = null;
  private engineActiveValue = false;
  private hornCountValue = 0;
  private footstepTimer = 0;
  private noiseOffset = 0;
  private started = false;
  private loading = false;

  constructor() {
    if (typeof window === 'undefined') return;
    const unlock = (): void => {
      this.ensureContext();
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
    this.listeners.push(() => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    });
  }

  get engineActive(): boolean {
    return this.engineActiveValue;
  }

  get hornCount(): number {
    return this.hornCountValue;
  }

  update(dt: number, frame: AudioFrame, input: InputState): void {
    if (input.consumePressed('KeyH') && frame.playerMode === 'driving') {
      this.hornCountValue += 1;
      this.playHorn();
    }

    const driving = frame.playerMode === 'driving' && frame.vehicle.activeId !== '';
    this.engineActiveValue = driving;
    const context = this.context;
    if (!context || !this.started) return;
    const now = context.currentTime;
    const speed = driving ? Math.max(0, frame.vehicle.speed) : 0;

    if (this.engineGain && this.engineOsc) {
      this.engineGain.gain.setTargetAtTime(driving ? 0.055 : 0, now, 0.15);
      this.engineOsc.frequency.setTargetAtTime(38 + speed * 3.1, now, 0.12);
    }
    if (this.engineTrackGain) {
      const playing = driving && this.buffers.has('engine');
      this.engineTrackGain.gain.setTargetAtTime(playing ? 0.12 : 0, now, 0.15);
    }
    if (this.engineTrackSource) {
      this.engineTrackSource.playbackRate.setTargetAtTime(0.65 + speed / 40, now, 0.2);
    }
    if (this.tireGain) {
      const screech = frame.vehicle.driftActive && speed > 4 ? Math.min(0.2, 0.06 + speed * 0.004) : 0;
      this.tireGain.gain.setTargetAtTime(screech, now, 0.06);
    }
    if (this.surfGain) {
      this.surfGain.gain.setTargetAtTime(0.045, now, 0.4);
    }

    const pursuing = frame.activePursuers > 0 && frame.wantedStars > 0;
    const proximity = Math.max(0, Math.min(1, 1 - frame.nearestPoliceDistance / 90));
    if (this.sirenGain) {
      this.sirenGain.gain.setTargetAtTime(pursuing ? 0.025 + proximity * 0.055 : 0, now, 0.25);
    }
    if (this.sirenOsc) this.sirenOsc.frequency.setTargetAtTime(720, now, 0.2);
    if (this.sirenTrackGain) {
      const playing = pursuing && this.buffers.has('siren');
      this.sirenTrackGain.gain.setTargetAtTime(playing ? 0.16 : 0, now, 0.25);
    }

    if (frame.playerMode === 'foot' && frame.playerSpeed > 0.4) {
      this.footstepTimer += dt;
      const stride = frame.playerSpeed > 6 ? 0.34 : 0.46;
      if (this.footstepTimer >= stride) {
        this.footstepTimer = 0;
        this.playFootstep();
      }
    } else {
      this.footstepTimer = 0;
    }
  }

  crash(impactSpeed = 8): void {
    const context = this.context;
    const master = this.master;
    if (!context || !master || !this.started) return;
    const now = context.currentTime;
    const crashBuffer = this.buffers.get('crash');
    if (crashBuffer) {
      const source = context.createBufferSource();
      source.buffer = crashBuffer;
      const gain = context.createGain();
      gain.gain.value = Math.min(0.75, 0.3 + impactSpeed * 0.025);
      source.connect(gain).connect(master);
      source.start(now);
      return;
    }
    this.playNoiseBurst(0.42, 900, Math.min(0.65, 0.28 + impactSpeed * 0.02), 0.55);
    const thump = context.createOscillator();
    const thumpGain = context.createGain();
    thump.type = 'triangle';
    thump.frequency.setValueAtTime(90, now);
    thump.frequency.exponentialRampToValueAtTime(34, now + 0.3);
    thumpGain.gain.setValueAtTime(0.3, now);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    thump.connect(thumpGain).connect(master);
    thump.start(now);
    thump.stop(now + 0.4);
  }

  chime(): void {
    const context = this.context;
    const master = this.master;
    if (!context || !master || !this.started) return;
    const now = context.currentTime;
    [523.25, 659.25, 783.99].forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      const start = now + index * 0.12;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.16, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.55);
      oscillator.connect(gain).connect(master);
      oscillator.start(start);
      oscillator.stop(start + 0.6);
    });
  }

  snapshot(): AudioSnapshot {
    return {
      engineActive: this.engineActiveValue,
      hornCount: this.hornCountValue,
    };
  }

  dispose(): void {
    for (const remove of this.listeners) remove();
    this.listeners.length = 0;
    try {
      this.engineOsc?.stop();
      this.sirenOsc?.stop();
      this.sirenLfo?.stop();
    } catch {
      // Nodes may already have stopped; disposal is best-effort.
    }
    this.engineOsc = null;
    this.sirenOsc = null;
    this.sirenLfo = null;
    this.engineGain = null;
    this.engineTrackGain = null;
    this.engineTrackSource = null;
    this.tireGain = null;
    this.surfGain = null;
    this.sirenGain = null;
    this.sirenTrackGain = null;
    this.master = null;
    this.buffers.clear();
    this.noiseBuffer = null;
    this.started = false;
    void this.context?.close().catch(() => undefined);
    this.context = null;
  }

  private ensureContext(): void {
    if (this.context) {
      if (this.context.state === 'suspended') void this.context.resume().catch(() => undefined);
      return;
    }
    const AudioCtor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;
    try {
      this.context = new AudioCtor();
    } catch (error) {
      console.warn('Web Audio unavailable; continuing silently.', error);
      return;
    }
    const master = this.context.createGain();
    master.gain.value = 0.62;
    master.connect(this.context.destination);
    this.master = master;
    this.buildProceduralGraph();
    this.started = true;
    if (this.context.state === 'suspended') void this.context.resume().catch(() => undefined);
    void this.loadTracks();
  }

  private buildProceduralGraph(): void {
    const context = this.context;
    const master = this.master;
    if (!context || !master) return;
    this.noiseBuffer = this.createNoiseBuffer(2.4);

    const engineOsc = context.createOscillator();
    const engineGain = context.createGain();
    const engineFilter = context.createBiquadFilter();
    engineOsc.type = 'sawtooth';
    engineOsc.frequency.value = 40;
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 260;
    engineFilter.Q.value = 1.2;
    engineGain.gain.value = 0;
    engineOsc.connect(engineFilter).connect(engineGain).connect(master);
    engineOsc.start();
    this.engineOsc = engineOsc;
    this.engineGain = engineGain;

    if (this.noiseBuffer) {
      const tire = context.createBufferSource();
      const tireFilter = context.createBiquadFilter();
      const tireGain = context.createGain();
      tire.buffer = this.noiseBuffer;
      tire.loop = true;
      tireFilter.type = 'bandpass';
      tireFilter.frequency.value = 1650;
      tireFilter.Q.value = 1.1;
      tireGain.gain.value = 0;
      tire.connect(tireFilter).connect(tireGain).connect(master);
      tire.start();
      this.tireGain = tireGain;

      const surf = context.createBufferSource();
      const surfFilter = context.createBiquadFilter();
      const surfGain = context.createGain();
      surf.buffer = this.noiseBuffer;
      surf.loop = true;
      surfFilter.type = 'lowpass';
      surfFilter.frequency.value = 640;
      surfFilter.Q.value = 0.4;
      surfGain.gain.value = 0;
      surf.connect(surfFilter).connect(surfGain).connect(master);
      surf.start();
      this.surfGain = surfGain;
    }

    const sirenOsc = context.createOscillator();
    const sirenGain = context.createGain();
    const sirenLfo = context.createOscillator();
    const sirenDepth = context.createGain();
    sirenOsc.type = 'triangle';
    sirenOsc.frequency.value = 720;
    sirenLfo.type = 'sine';
    sirenLfo.frequency.value = 1.35;
    sirenDepth.gain.value = 190;
    sirenGain.gain.value = 0;
    sirenLfo.connect(sirenDepth).connect(sirenOsc.frequency);
    sirenOsc.connect(sirenGain).connect(master);
    sirenOsc.start();
    sirenLfo.start();
    this.sirenOsc = sirenOsc;
    this.sirenLfo = sirenLfo;
    this.sirenGain = sirenGain;
  }

  private loadTracks(): void {
    const context = this.context;
    if (!context || this.loading) return;
    this.loading = true;
    for (const id of Object.keys(TRACK_PATHS) as TrackId[]) {
      void fetch(TRACK_PATHS[id])
        .then((response) => {
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          return response.arrayBuffer();
        })
        .then((data) => context.decodeAudioData(data))
        .then((buffer) => {
          this.buffers.set(id, buffer);
          if (id === 'bgm') this.startBgmTrack(buffer);
          if (id === 'engine') this.startLoopTrack('engine');
          if (id === 'siren') this.startLoopTrack('siren');
        })
        .catch((error: unknown) => {
          console.warn(`Audio track ${id} unavailable; procedural fallback active.`, error);
        });
    }
  }

  private startBgmTrack(buffer: AudioBuffer): void {
    const context = this.context;
    const master = this.master;
    if (!context || !master) return;
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.loop = true;
    gain.gain.value = 0.14;
    source.connect(gain).connect(master);
    source.start();
  }

  private startLoopTrack(id: 'engine' | 'siren'): void {
    const context = this.context;
    const master = this.master;
    const buffer = this.buffers.get(id);
    if (!context || !master || !buffer) return;
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffer;
    source.loop = true;
    gain.gain.value = 0;
    source.connect(gain).connect(master);
    source.start();
    if (id === 'engine') {
      this.engineTrackGain = gain;
      this.engineTrackSource = source;
      source.playbackRate.value = 0.8;
    } else {
      this.sirenTrackGain = gain;
    }
  }

  private playHorn(): void {
    const context = this.context;
    const master = this.master;
    if (!context || !master || !this.started) return;
    const now = context.currentTime;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.22, now + 0.015);
    gain.gain.setValueAtTime(0.22, now + 0.38);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.56);
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1800;
    filter.connect(gain).connect(master);
    for (const frequency of [392, 494]) {
      const oscillator = context.createOscillator();
      oscillator.type = 'square';
      oscillator.frequency.value = frequency;
      oscillator.connect(filter);
      oscillator.start(now);
      oscillator.stop(now + 0.58);
    }
  }

  private playFootstep(): void {
    this.playNoiseBurst(0.09, 320, 0.06, 0.1);
  }

  private playNoiseBurst(
    duration: number,
    cutoff: number,
    volume: number,
    decay: number,
  ): void {
    const context = this.context;
    const master = this.master;
    if (!context || !master || !this.noiseBuffer) return;
    const now = context.currentTime;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    source.buffer = this.noiseBuffer;
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(80, cutoff * 0.4), now + duration);
    gain.gain.setValueAtTime(Math.max(0.0001, volume), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration + decay);
    source.connect(filter).connect(gain).connect(master);
    this.noiseOffset = (this.noiseOffset + 0.173) % 1.5;
    source.start(now, this.noiseOffset, duration + decay);
  }

  private createNoiseBuffer(seconds: number): AudioBuffer {
    const context = this.context;
    if (!context) throw new Error('AudioContext missing');
    const frames = Math.floor(context.sampleRate * seconds);
    const buffer = context.createBuffer(1, frames, context.sampleRate);
    const channel = buffer.getChannelData(0);
    let state = 0x9e3779b9;
    for (let index = 0; index < frames; index += 1) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      channel[index] = (state / 4294967296) * 2 - 1;
    }
    return buffer;
  }
}
