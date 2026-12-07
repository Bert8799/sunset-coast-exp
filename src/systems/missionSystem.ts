import type { MissionSnapshot, MissionStatus } from '../types/game';

const OFFER_RADIUS_M = 3;
const COMPLETION_RADIUS_M = 5;
const MISSION_SECONDS = 90;
const MISSION_PAYOUT = 350;
const FAILURE_RESTAGE_FRAMES = 60;
const OFFER_X = 18;
const OFFER_Z = 0;
const DROPOFF_X = 24.4;
const DROPOFF_Z = 76;

export class MissionSystem {
  status: MissionStatus = 'offered';
  timer = 0;
  cash = 0;
  cashDelta = 0;
  offerX = OFFER_X;
  offerZ = OFFER_Z;
  dropoffX = DROPOFF_X;
  dropoffZ = DROPOFF_Z;
  offerAvailable = true;
  controlLockedFrames = 0;
  completionRadiusM = COMPLETION_RADIUS_M;
  completionDistanceM = 0;
  private failedFrames = 0;

  stageOffer(): void {
    if (this.status === 'active' || this.status === 'complete') return;
    this.status = 'offered';
    this.offerX = OFFER_X;
    this.offerZ = OFFER_Z;
    this.dropoffX = DROPOFF_X;
    this.dropoffZ = DROPOFF_Z;
    this.offerAvailable = true;
    this.failedFrames = 0;
  }

  tryAccept(x: number, z: number): boolean {
    if (this.status === 'active' || this.status === 'complete') return false;
    if (Math.hypot(x - this.offerX, z - this.offerZ) > OFFER_RADIUS_M) return false;
    this.status = 'active';
    this.timer = MISSION_SECONDS;
    this.cashDelta = 0;
    this.failedFrames = 0;
    return true;
  }

  step(dt: number, x: number, z: number): void {
    if (this.status === 'failed') {
      this.failedFrames += 1;
      if (this.failedFrames >= FAILURE_RESTAGE_FRAMES) {
        this.status = 'offered';
        this.failedFrames = 0;
        this.timer = 0;
        this.cashDelta = 0;
        this.offerAvailable = true;
        this.offerX = OFFER_X;
        this.offerZ = OFFER_Z;
      }
      return;
    }
    if (this.status !== 'active') return;
    this.timer = Math.max(0, this.timer - dt);
    const distance = Math.hypot(x - this.dropoffX, z - this.dropoffZ);
    if (distance <= COMPLETION_RADIUS_M) {
      this.status = 'complete';
      this.cash += MISSION_PAYOUT;
      this.cashDelta = MISSION_PAYOUT;
      this.offerAvailable = false;
      this.completionDistanceM = distance;
      return;
    }
    if (this.timer <= 0) {
      this.status = 'failed';
      this.cashDelta = 0;
      this.offerAvailable = true;
      this.failedFrames = 0;
    }
  }

  get beaconActive(): boolean {
    return this.status === 'active';
  }

  snapshot(
    beaconVisible: boolean,
    beaconDistanceVisibleM: number,
    markerMaterialCount: number,
    markerRuntimeAllocationCount: number,
    completionAllocationCount: number,
  ): MissionSnapshot {
    return {
      status: this.status,
      timer: this.timer,
      cash: this.cash,
      cashDelta: this.cashDelta,
      offerAvailable: this.offerAvailable,
      offerX: this.offerX,
      offerZ: this.offerZ,
      dropoffX: this.dropoffX,
      dropoffZ: this.dropoffZ,
      routeDistanceM: Math.hypot(this.dropoffX - this.offerX, this.dropoffZ - this.offerZ),
      beaconVisible,
      beaconDistanceVisibleM,
      markerMaterialCount,
      markerRuntimeAllocationCount,
      completionAllocationCount,
      controlLockedFrames: this.controlLockedFrames,
      completionRadiusM: this.completionRadiusM,
      completionDistanceM: this.completionDistanceM,
    };
  }
}
