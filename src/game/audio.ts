/** Tiny WebAudio sound design: engine, siren, tyre skid, impacts and the BGM. */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineOsc: OscillatorNode[] = [];
  private sirenGain: GainNode | null = null;
  private sirenOsc: OscillatorNode | null = null;
  private sirenLfo: OscillatorNode | null = null;
  private skidGain: GainNode | null = null;
  private music: HTMLAudioElement | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  unlocked = false;

  /** Must run inside a user gesture. */
  enable(): void {
    if (this.unlocked) return;
    this.unlocked = true;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.75;
    this.master.connect(ctx.destination);
    this.noiseBuffer = this.makeNoise(ctx, 2);

    // --- engine -------------------------------------------------------
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 620;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.master);
    for (const [type, detune] of [
      ['sawtooth', 0],
      ['square', 7],
    ] as const) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = 60;
      osc.detune.value = detune;
      osc.connect(this.engineFilter);
      osc.start();
      this.engineOsc.push(osc);
    }

    // --- siren --------------------------------------------------------
    this.sirenOsc = ctx.createOscillator();
    this.sirenOsc.type = 'sawtooth';
    this.sirenOsc.frequency.value = 780;
    this.sirenGain = ctx.createGain();
    this.sirenGain.gain.value = 0;
    const sirenFilter = ctx.createBiquadFilter();
    sirenFilter.type = 'bandpass';
    sirenFilter.frequency.value = 900;
    sirenFilter.Q.value = 1.4;
    this.sirenLfo = ctx.createOscillator();
    this.sirenLfo.type = 'sine';
    this.sirenLfo.frequency.value = 0.42;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 210;
    this.sirenLfo.connect(lfoGain);
    lfoGain.connect(this.sirenOsc.frequency);
    this.sirenOsc.connect(sirenFilter);
    sirenFilter.connect(this.sirenGain);
    this.sirenGain.connect(this.master);
    this.sirenOsc.start();
    this.sirenLfo.start();

    // --- ambient surf ---------------------------------------------------
    if (this.noiseBuffer) {
      const waves = ctx.createBufferSource();
      waves.buffer = this.noiseBuffer;
      waves.loop = true;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 430;
      lp.Q.value = 0.7;
      const wg = ctx.createGain();
      wg.gain.value = 0.028;
      const swell = ctx.createOscillator();
      swell.frequency.value = 0.085;
      const swellGain = ctx.createGain();
      swellGain.gain.value = 0.018;
      swell.connect(swellGain);
      swellGain.connect(wg.gain);
      waves.connect(lp);
      lp.connect(wg);
      wg.connect(this.master);
      waves.start();
      swell.start();
    }

    // --- tyre skid ----------------------------------------------------
    if (this.noiseBuffer) {
      const skidSrc = ctx.createBufferSource();
      skidSrc.buffer = this.noiseBuffer;
      skidSrc.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1750;
      bp.Q.value = 1.1;
      this.skidGain = ctx.createGain();
      this.skidGain.gain.value = 0;
      skidSrc.connect(bp);
      bp.connect(this.skidGain);
      this.skidGain.connect(this.master);
      skidSrc.start();
    }

    this.startMusic();
  }

  private startMusic(): void {
    if (this.music) return;
    const el = new Audio('/audio/bgm_sunset.mp3');
    el.loop = true;
    el.volume = 0.32;
    el.play().catch(() => {
      // Autoplay might still be blocked; retry on the next gesture.
      this.music = null;
    });
    this.music = el;
  }

  private makeNoise(ctx: AudioContext, seconds: number): AudioBuffer {
    const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  /** Called every frame with the current driving state. */
  update(params: {
    speed: number;
    throttle: number;
    maxSpeed: number;
    sirenDistance: number;
    drifting: number;
  }): void {
    const ctx = this.ctx;
    if (!ctx || !this.engineGain || !this.engineOsc[0]) return;
    const t = ctx.currentTime;
    const speed01 = Math.min(1, Math.abs(params.speed) / params.maxSpeed);
    const targetFreq = 52 + speed01 * 118 + Math.abs(params.throttle) * 12;
    for (const osc of this.engineOsc) {
      osc.frequency.setTargetAtTime(targetFreq, t, 0.08);
    }
    if (this.engineFilter) {
      this.engineFilter.frequency.setTargetAtTime(520 + speed01 * 1500, t, 0.1);
    }
    const engineLevel = 0.02 + Math.abs(params.throttle) * 0.05 + speed01 * 0.045;
    this.engineGain.gain.setTargetAtTime(engineLevel, t, 0.1);

    if (this.sirenGain) {
      const near = Math.max(0, 1 - params.sirenDistance / 70);
      this.sirenGain.gain.setTargetAtTime(near * near * 0.1, t, 0.15);
    }
    if (this.skidGain) {
      this.skidGain.gain.setTargetAtTime(Math.min(1, params.drifting) * 0.14, t, 0.05);
    }
  }

  crash(intensity: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900 + intensity * 1200;
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(Math.min(0.5, 0.16 + intensity * 0.2), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35 + intensity * 0.2);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start(now);
    src.stop(now + 0.7);
  }

  blip(freq = 880, duration = 0.08): void {
    const ctx = this.ctx;
    if (!ctx || !this.master) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = freq;
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  /** Pistol crack: short filtered noise burst. */
  shot(): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1400 + Math.random() * 500;
    bp.Q.value = 0.8;
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.master);
    src.start(now);
    src.stop(now + 0.2);
  }

  horn(): void {
    this.blip(420, 0.22);
  }

  /** Short scuffed-heel click while the character walks. */
  footstep(): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 520 + Math.random() * 340;
    bp.Q.value = 1.3;
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0.055, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.master);
    src.start(now);
    src.stop(now + 0.14);
  }

  setVolume(v: number): void {
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.1);
  }

  stopMusic(): void {
    this.music?.pause();
    this.music = null;
  }
}
