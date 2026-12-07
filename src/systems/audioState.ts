import type { AudioSnapshot } from '../types/game';

export interface AudioContextState {
  driving: boolean;
  onFootMoving: boolean;
  speed: number;
  lateralSpeed: number;
  hornHeld: boolean;
  pursuitActive: boolean;
}

export class AudioState {
  private ambient = 0.34;
  private engine = 0;
  private drift = 0;
  private siren = 0;
  private sirenPeak = 0;
  private footstep = 0;
  private horn = 0;

  step(dt: number, context: AudioContextState): AudioSnapshot {
    const approach = (current: number, target: number, rate: number): number => {
      const alpha = 1 - Math.exp(-rate * dt);
      return current + (target - current) * alpha;
    };
    this.ambient = approach(this.ambient, 0.34, 2);
    this.engine = approach(this.engine, context.driving ? 0.18 + Math.min(0.55, Math.abs(context.speed) * 0.012) : 0, 5);
    const driftActive = context.driving && Math.abs(context.lateralSpeed) > 2.0;
    this.drift = approach(this.drift, driftActive ? 0.22 : 0, 9);
    this.siren = approach(this.siren, context.pursuitActive ? 0.28 : 0, context.pursuitActive ? 10 : 6);
    this.sirenPeak = Math.max(this.sirenPeak, this.siren);
    this.footstep = approach(this.footstep, context.onFootMoving ? 0.32 : 0, 14);
    this.horn = approach(this.horn, context.driving && context.hornHeld ? 0.4 : 0, 22);
    return {
      ambientGain: this.ambient,
      engineGain: this.engine,
      driftSynthActive: driftActive,
      driftGain: this.drift,
      sirenGain: this.siren,
      sirenPeakGain: this.sirenPeak,
      footstepGain: this.footstep,
      hornGain: this.horn,
    };
  }
}
