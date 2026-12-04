import type { VehicleId } from '../types/protocol';

/** Visual wheel-to-arch corrections measured from the authored GLB. */
export interface WheelFit {
  /** Axle-axis scale applied to over-wide front tyres in the authored mesh. */
  frontScaleX: number;
  /** Extra inboard offset (m) so the front tyre shoulder clears the fender lip. */
  frontTuck: number;
}

/**
 * Measured manifest dimensions (metres). Track and wheelbase are derived from
 * the wheel-node centres in `public/models/manifest.json`, so footprints,
 * ground-contact fitting and light placement all share the same source.
 */
export interface VehicleDimensions {
  width: number;
  height: number;
  length: number;
  wheelRadius: number;
  track: number;
  wheelbase: number;
  body: number;
  accent: number;
  lightbar: boolean;
  wheelFit?: WheelFit;
}

export const VEHICLE_DIMENSIONS: Record<VehicleId, VehicleDimensions> = {
  car_sport: {
    width: 2.509,
    height: 1.134,
    length: 4.3,
    wheelRadius: 0.381,
    track: 1.927,
    wheelbase: 2.763,
    body: 0x35c8c0,
    accent: 0x1a2430,
    lightbar: false,
    // The GLB authors each front tyre 0.583m wide against 0.282m at the rear,
    // so the shoulder pierces the 1.09m fender lip once the wheel spins. Match
    // the rear width and tuck it 40mm inboard; physics keeps the manifest track.
    wheelFit: { frontScaleX: 0.484, frontTuck: 0.04 },
  },
  car_sedan: {
    width: 1.959,
    height: 1.411,
    length: 4.5,
    wheelRadius: 0.312,
    track: 1.5,
    wheelbase: 2.664,
    body: 0xe8d7b0,
    accent: 0x5a4434,
    lightbar: false,
  },
  car_suv: {
    width: 2.118,
    height: 1.785,
    length: 4.6,
    wheelRadius: 0.357,
    track: 1.612,
    wheelbase: 2.74,
    body: 0xe9e4d6,
    accent: 0x394a54,
    lightbar: false,
  },
  car_police: {
    width: 2.166,
    height: 1.832,
    length: 4.55,
    wheelRadius: 0.36,
    track: 1.652,
    wheelbase: 2.773,
    body: 0x1b2028,
    accent: 0xe9e6db,
    lightbar: true,
  },
};
