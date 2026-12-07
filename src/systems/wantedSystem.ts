import type { WantedSnapshot } from '../types/game';

export interface WantedContext {
  speed: number;
  nearestPolice: number;
  policeActive: boolean;
  forwardHeld: boolean;
}

const CONTAINMENT_FRAMES_TO_ARREST = 24;
const ESCAPE_LEAD_M = 60;
const ESCAPE_LEAD_FRAMES = 180;

export class WantedSystem {
  level = 0;
  outcome: 'none' | 'arrested' | 'escaped' = 'none';
  pursuitActive = false;
  leadM = 0;
  leadDurationFrames = 0;
  escapeEligible = false;

  private containmentFrames = 0;
  private wasFast = false;

  raiseCrime(): void {
    if (this.outcome === 'arrested') {
      this.outcome = 'none';
      this.pursuitActive = false;
      this.wasFast = false;
      this.containmentFrames = 0;
    }
    this.level = Math.max(this.level, 1);
  }

  step(context: WantedContext): void {
    if (this.level <= 0) {
      this.pursuitActive = false;
      this.escapeEligible = false;
      return;
    }
    this.pursuitActive = true;
    const speed = Math.abs(context.speed);
    if (speed > 8) this.wasFast = true;

    // Lead only counts against an actually dispatched cruiser. With an empty
    // police set there is no one to escape from, so hold the timer at zero
    // instead of treating the missing unit as infinite separation.
    this.leadM = context.policeActive ? Math.max(0, context.nearestPolice) : 0;
    this.escapeEligible = context.policeActive && this.leadM > ESCAPE_LEAD_M;
    if (this.escapeEligible) this.leadDurationFrames += 1;
    else this.leadDurationFrames = 0;

    if (this.escapeEligible && this.leadDurationFrames >= ESCAPE_LEAD_FRAMES) {
      this.settle('escaped');
      return;
    }

    const boxedIn = this.wasFast && !context.forwardHeld && speed < 5
      && context.policeActive && this.leadM < 7;
    if (boxedIn) this.containmentFrames += 1;
    else this.containmentFrames = 0;
    if (this.containmentFrames >= CONTAINMENT_FRAMES_TO_ARREST) {
      this.settle('arrested');
    }
  }

  private settle(outcome: 'arrested' | 'escaped'): void {
    this.outcome = outcome;
    this.pursuitActive = false;
    this.level = 0;
    this.containmentFrames = 0;
    this.escapeEligible = false;
  }

  snapshot(): WantedSnapshot {
    return {
      level: this.level,
      outcome: this.outcome,
      pursuitActive: this.pursuitActive,
      leadM: this.leadM,
      leadDurationFrames: this.leadDurationFrames,
      escapeEligible: this.escapeEligible,
    };
  }
}
