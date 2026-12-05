import { type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { type AssetLoader, type ModelEntry } from '../core/AssetLoader';

export type VehicleTypeId = 'car_sport' | 'car_sedan' | 'car_suv' | 'car_police';

export interface VehicleTuning {
  id: VehicleTypeId;
  label: string;
  maxSpeed: number;
  reverseSpeed: number;
  accel: number;
  brakeDecel: number;
  coastDrag: number;
  steerMaxRad: number;
  steerRate: number;
  highSpeedSteerScale: number;
  lateralGrip: number;
  handbrakeRearGrip: number;
  handbrakeBrakeDrag: number;
  driftYawBoost: number;
  sandDrag: number;
  sandMaxSpeedFactor: number;
  sandGripFactor: number;
  mass: number;
  pitchGain: number;
  rollGain: number;
  suspensionFreq: number;
  suspensionDamp: number;
  hasLightbar: boolean;
}

export interface WheelOffset {
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface VehicleDefinition {
  tuning: VehicleTuning;
  entry: ModelEntry;
  gltf: GLTF;
  wheelBase: number;
  trackWidth: number;
  wheels: {
    fl: WheelOffset;
    fr: WheelOffset;
    rl: WheelOffset;
    rr: WheelOffset;
  };
}

export const VEHICLE_TUNINGS: Record<VehicleTypeId, VehicleTuning> = {
  car_sport: {
    id: 'car_sport',
    label: '落日超跑 (Sport)',
    maxSpeed: 18.0,
    reverseSpeed: 8.5,
    accel: 6.4,
    brakeDecel: 20.0,
    coastDrag: 0.36,
    steerMaxRad: 0.56,
    steerRate: 5.0,
    highSpeedSteerScale: 0.44,
    lateralGrip: 8.8,
    handbrakeRearGrip: 0.68,
    handbrakeBrakeDrag: 4.6,
    driftYawBoost: 1.28,
    sandDrag: 1.9,
    sandMaxSpeedFactor: 0.62,
    sandGripFactor: 0.66,
    mass: 1320,
    pitchGain: 0.0032,
    rollGain: 0.0038,
    suspensionFreq: 11.5,
    suspensionDamp: 0.62,
    hasLightbar: false,
  },
  car_sedan: {
    id: 'car_sedan',
    label: '复古轿车 (Sedan)',
    maxSpeed: 15.0,
    reverseSpeed: 7.5,
    accel: 5.2,
    brakeDecel: 17.5,
    coastDrag: 0.42,
    steerMaxRad: 0.53,
    steerRate: 4.1,
    highSpeedSteerScale: 0.5,
    lateralGrip: 7.4,
    handbrakeRearGrip: 0.84,
    handbrakeBrakeDrag: 5.0,
    driftYawBoost: 1.2,
    sandDrag: 1.5,
    sandMaxSpeedFactor: 0.68,
    sandGripFactor: 0.72,
    mass: 1520,
    pitchGain: 0.0048,
    rollGain: 0.0058,
    suspensionFreq: 9.0,
    suspensionDamp: 0.56,
    hasLightbar: false,
  },
  car_suv: {
    id: 'car_suv',
    label: '海岸越野 (SUV)',
    maxSpeed: 14.0,
    reverseSpeed: 7.0,
    accel: 4.8,
    brakeDecel: 16.5,
    coastDrag: 0.45,
    steerMaxRad: 0.49,
    steerRate: 3.5,
    highSpeedSteerScale: 0.56,
    lateralGrip: 6.8,
    handbrakeRearGrip: 0.94,
    handbrakeBrakeDrag: 5.2,
    driftYawBoost: 1.15,
    sandDrag: 0.35,
    sandMaxSpeedFactor: 0.94,
    sandGripFactor: 0.96,
    mass: 2050,
    pitchGain: 0.0062,
    rollGain: 0.0078,
    suspensionFreq: 7.6,
    suspensionDamp: 0.5,
    hasLightbar: false,
  },
  car_police: {
    id: 'car_police',
    label: '南滩警车 (Police)',
    maxSpeed: 17.0,
    reverseSpeed: 8.0,
    accel: 6.0,
    brakeDecel: 19.0,
    coastDrag: 0.38,
    steerMaxRad: 0.55,
    steerRate: 4.6,
    highSpeedSteerScale: 0.48,
    lateralGrip: 8.2,
    handbrakeRearGrip: 0.76,
    handbrakeBrakeDrag: 4.8,
    driftYawBoost: 1.24,
    sandDrag: 0.9,
    sandMaxSpeedFactor: 0.82,
    sandGripFactor: 0.84,
    mass: 2150,
    pitchGain: 0.0044,
    rollGain: 0.0052,
    suspensionFreq: 10.2,
    suspensionDamp: 0.6,
    hasLightbar: true,
  },
};

function extractWheelOffset(entry: ModelEntry, nodeName: 'wheel_fl' | 'wheel_fr' | 'wheel_rl' | 'wheel_rr'): WheelOffset {
  const posEntry = entry.wheels?.positions[nodeName];
  if (posEntry) {
    return {
      x: posEntry.center[0],
      y: posEntry.center[1],
      z: posEntry.center[2],
      radius: posEntry.radius,
    };
  }
  const signX = nodeName.endsWith('l') ? 1 : -1;
  const signZ = nodeName.startsWith('wheel_f') ? 1 : -1;
  return {
    x: signX * entry.bounds.width * 0.38,
    y: entry.wheels?.radius ?? 0.35,
    z: signZ * entry.bounds.length * 0.3,
    radius: entry.wheels?.radius ?? 0.35,
  };
}

export class VehicleCatalog {
  private readonly definitions = new Map<VehicleTypeId, VehicleDefinition>();

  private constructor(defs: VehicleDefinition[]) {
    for (const def of defs) {
      this.definitions.set(def.tuning.id, def);
    }
  }

  public static async loadAll(assets: AssetLoader): Promise<VehicleCatalog> {
    const ids = Object.keys(VEHICLE_TUNINGS) as VehicleTypeId[];
    const [entries, gltfs] = await Promise.all([
      Promise.all(ids.map((id) => assets.getModelEntry(id))),
      Promise.all(ids.map((id) => assets.loadGltfById(id))),
    ]);

    const defs: VehicleDefinition[] = entries.map((entry, idx) => {
      const id = entry.id as VehicleTypeId;
      const tuning = VEHICLE_TUNINGS[id];
      const fl = extractWheelOffset(entry, 'wheel_fl');
      const fr = extractWheelOffset(entry, 'wheel_fr');
      const rl = extractWheelOffset(entry, 'wheel_rl');
      const rr = extractWheelOffset(entry, 'wheel_rr');
      const wheelBase = Math.max(1.8, (fl.z + fr.z) * 0.5 - (rl.z + rr.z) * 0.5);
      const trackWidth = Math.max(1.2, (fl.x - fr.x + (rl.x - rr.x)) * 0.5);
      return {
        tuning,
        entry,
        gltf: gltfs[idx]!,
        wheelBase,
        trackWidth,
        wheels: { fl, fr, rl, rr },
      };
    });

    return new VehicleCatalog(defs);
  }

  public getDefinition(id: VehicleTypeId): VehicleDefinition {
    const def = this.definitions.get(id);
    if (!def) {
      throw new Error(`Vehicle definition "${id}" not loaded`);
    }
    return def;
  }
}
