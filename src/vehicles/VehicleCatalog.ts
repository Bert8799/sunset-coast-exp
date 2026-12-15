import { type AssetLoader, type ModelEntry } from '../core/AssetLoader';

export type VehicleTypeId = 'car_sport' | 'car_sedan' | 'car_suv' | 'car_police';

export interface VehicleHandling {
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
  handbrakeGrip: number;
  handbrakeDrag: number;
  driftYawBoost: number;
  sandDrag: number;
  sandSpeedFactor: number;
  sandGripFactor: number;
  mass: number;
  pitchGain: number;
  rollGain: number;
  suspensionFreq: number;
  suspensionDamp: number;
  hasLightbar: boolean;
  durability: number;
}

export interface WheelOffset {
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface VehicleDefinition {
  handling: VehicleHandling;
  entry: ModelEntry;
  wheelBase: number;
  trackWidth: number;
  wheels: {
    fl: WheelOffset;
    fr: WheelOffset;
    rl: WheelOffset;
    rr: WheelOffset;
  };
}

export const VEHICLE_HANDLING: Record<VehicleTypeId, VehicleHandling> = {
  car_sport: {
    id: 'car_sport',
    label: '落日超跑',
    maxSpeed: 18.0,
    reverseSpeed: 8.5,
    accel: 6.4,
    brakeDecel: 20.0,
    coastDrag: 0.36,
    steerMaxRad: 0.56,
    steerRate: 5.0,
    highSpeedSteerScale: 0.44,
    lateralGrip: 8.8,
    handbrakeGrip: 0.68,
    handbrakeDrag: 4.6,
    driftYawBoost: 1.28,
    sandDrag: 1.9,
    sandSpeedFactor: 0.62,
    sandGripFactor: 0.66,
    mass: 1320,
    pitchGain: 0.0032,
    rollGain: 0.0038,
    suspensionFreq: 11.5,
    suspensionDamp: 0.62,
    hasLightbar: false,
    durability: 300,
  },
  car_sedan: {
    id: 'car_sedan',
    label: '复古轿车',
    maxSpeed: 15.0,
    reverseSpeed: 7.5,
    accel: 5.2,
    brakeDecel: 17.5,
    coastDrag: 0.42,
    steerMaxRad: 0.53,
    steerRate: 4.1,
    highSpeedSteerScale: 0.5,
    lateralGrip: 7.4,
    handbrakeGrip: 0.84,
    handbrakeDrag: 5.0,
    driftYawBoost: 1.2,
    sandDrag: 1.5,
    sandSpeedFactor: 0.68,
    sandGripFactor: 0.72,
    mass: 1520,
    pitchGain: 0.0048,
    rollGain: 0.0058,
    suspensionFreq: 9.0,
    suspensionDamp: 0.56,
    hasLightbar: false,
    durability: 300,
  },
  car_suv: {
    id: 'car_suv',
    label: '海岸越野',
    maxSpeed: 14.0,
    reverseSpeed: 7.0,
    accel: 4.8,
    brakeDecel: 16.5,
    coastDrag: 0.45,
    steerMaxRad: 0.49,
    steerRate: 3.5,
    highSpeedSteerScale: 0.56,
    lateralGrip: 6.8,
    handbrakeGrip: 0.94,
    handbrakeDrag: 5.2,
    driftYawBoost: 1.15,
    sandDrag: 0.35,
    sandSpeedFactor: 0.94,
    sandGripFactor: 0.96,
    mass: 2050,
    pitchGain: 0.0062,
    rollGain: 0.0078,
    suspensionFreq: 7.6,
    suspensionDamp: 0.5,
    hasLightbar: false,
    durability: 300,
  },
  car_police: {
    id: 'car_police',
    label: '南滩警车',
    maxSpeed: 17.0,
    reverseSpeed: 8.0,
    accel: 6.0,
    brakeDecel: 19.0,
    coastDrag: 0.38,
    steerMaxRad: 0.55,
    steerRate: 4.6,
    highSpeedSteerScale: 0.48,
    lateralGrip: 8.2,
    handbrakeGrip: 0.76,
    handbrakeDrag: 4.8,
    driftYawBoost: 1.24,
    sandDrag: 0.9,
    sandSpeedFactor: 0.82,
    sandGripFactor: 0.84,
    mass: 2150,
    pitchGain: 0.0044,
    rollGain: 0.0052,
    suspensionFreq: 10.2,
    suspensionDamp: 0.6,
    hasLightbar: true,
    durability: 300,
  },
};

function wheelOffset(
  entry: ModelEntry,
  node: 'wheel_fl' | 'wheel_fr' | 'wheel_rl' | 'wheel_rr',
): WheelOffset {
  const data = entry.wheels?.positions[node];
  if (data) {
    return {
      x: data.center[0],
      y: data.center[1],
      z: data.center[2],
      radius: data.radius,
    };
  }
  const signX = node.endsWith('l') ? 1 : -1;
  const signZ = node.startsWith('wheel_f') ? 1 : -1;
  const radius = entry.wheels?.radius ?? 0.35;
  return {
    x: signX * entry.bounds.width * 0.38,
    y: radius,
    z: signZ * entry.bounds.length * 0.3,
    radius,
  };
}

export class VehicleCatalog {
  private readonly definitions = new Map<VehicleTypeId, VehicleDefinition>();

  private constructor(definitions: VehicleDefinition[]) {
    for (const definition of definitions) {
      this.definitions.set(definition.handling.id, definition);
    }
  }

  public static async loadAll(assets: AssetLoader): Promise<VehicleCatalog> {
    const ids = Object.keys(VEHICLE_HANDLING) as VehicleTypeId[];
    const entries = await Promise.all(ids.map((id) => assets.getModelEntry(id)));
    await Promise.all(ids.map((id) => assets.loadGltfById(id)));

    const definitions = entries.map((entry) => {
      const id = entry.id as VehicleTypeId;
      const fl = wheelOffset(entry, 'wheel_fl');
      const fr = wheelOffset(entry, 'wheel_fr');
      const rl = wheelOffset(entry, 'wheel_rl');
      const rr = wheelOffset(entry, 'wheel_rr');
      return {
        handling: VEHICLE_HANDLING[id],
        entry,
        wheelBase: Math.max(1.8, (fl.z + fr.z) * 0.5 - (rl.z + rr.z) * 0.5),
        trackWidth: Math.max(1.2, (fl.x - fr.x + (rl.x - rr.x)) * 0.5),
        wheels: { fl, fr, rl, rr },
      };
    });

    return new VehicleCatalog(definitions);
  }

  public get(id: VehicleTypeId): VehicleDefinition {
    const definition = this.definitions.get(id);
    if (!definition) throw new Error(`Vehicle "${id}" is not loaded`);
    return definition;
  }
}
