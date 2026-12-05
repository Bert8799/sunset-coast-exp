/**
 * SUNSET COAST — shared tuning constants.
 * Coordinate system: +X = east (toward ocean), +Z = south. Y is up, ground at y = 0.
 */

export const PALETTE = {
  skyTop: 0x415274,
  skyMid: 0xc97b74,
  skyHorizon: 0xffb48a,
  sun: 0xffd27d,
  fog: 0xffb48a,
  asphalt: 0x3a3b47,
  sidewalk: 0xd9cdb6,
  sand: 0xe8d5b0,
  ocean: 0x2a6f97,
  oceanDeep: 0x1d5677,
  curb: 0xe4dccb,
  paint: 0xffd166,
  paintWhite: 0xf3efe4,
  palmTrunk: 0x8a6a4a,
  palmLeaf: 0x3f7a4a,
  palmLeafLight: 0x5d9a5f,
};

/** Pastel Art Deco facade colours, sampled from South Beach reference photography. */
export const FACADE_COLORS = [
  0xfdf3e3, // cream
  0xf7c8b8, // coral
  0xc8e6e0, // mint
  0xfbe3a1, // lemon cream
  0xbfd7f2, // powder blue
  0xf2b8cf, // flamingo
  0xe8ddd0, // sand
  0xcfe8b4, // pistachio
];

export const TRIM_COLORS = [0xfffaf0, 0xf6efe2, 0xe9d9c4, 0xfff6e8];

export const NEON_COLORS = [0xff5f8a, 0x6ff2e0, 0xffd166, 0xffa24c, 0x9ad0ff];

export const WORLD = {
  /** Distance between two parallel road centre lines. */
  cell: 36,
  /** Block footprint (side length of the raised city block). */
  block: 24,
  /** Road width. */
  road: 12,
  /** Road centre lines run at these coordinates on both axes. */
  roadCoords: [-72, -36, 0, 36, 72],
  /** Outer edge of the drivable city. */
  cityHalf: 84,
  /** East beach strip. */
  beachStartX: 78,
  beachEndX: 111,
  /** Waterline. */
  waterlineX: 110,
  /** Where the sand drops toward the sea. */
  shoreDropX: 104,
  groundHalf: 220,
  /** Mission pickup beacon sits on the boulevard-side road of the city grid. */
  missionPickup: { x: 0, z: 18 },
  /** Player spawn on the coastal boulevard, facing the ocean. */
  playerSpawn: { x: 74, z: 14 },
};

export type CarId = 'sport' | 'sedan' | 'suv' | 'police';

export interface CarSpec {
  id: CarId;
  path: string;
  label: string;
  /** Forward acceleration m/s^2. */
  accel: number;
  /** Top speed m/s. */
  maxSpeed: number;
  reverseSpeed: number;
  brake: number;
  /** Yaw rate rad/s at full lock and full grip. */
  steerRate: number;
  /** Lateral grip coefficient (higher = sticks). */
  grip: number;
  /** Lateral grip while the handbrake is held. */
  driftGrip: number;
  wheelBase: number;
  wheelRadius: number;
  /** Body width / length for collision. */
  width: number;
  length: number;
  mass: number;
  /** Engine note base frequency. */
  engineHz: number;
  /** Extra collision mass factor for pushing others around. */
  toughness: number;
}

export const CAR_SPECS: Record<CarId, CarSpec> = {
  sport: {
    id: 'sport',
    path: '/models/car_sport.glb',
    label: '跑车',
    accel: 15.5,
    maxSpeed: 36,
    reverseSpeed: 9,
    brake: 24,
    steerRate: 1.95,
    grip: 6.4,
    driftGrip: 1.05,
    wheelBase: 2.76,
    wheelRadius: 0.385,
    width: 2.51,
    length: 4.3,
    mass: 1.15,
    engineHz: 128,
    toughness: 0.85,
  },
  sedan: {
    id: 'sedan',
    path: '/models/car_sedan.glb',
    label: '轿车',
    accel: 10.5,
    maxSpeed: 28,
    reverseSpeed: 8,
    brake: 20,
    steerRate: 1.6,
    grip: 7.4,
    driftGrip: 1.35,
    wheelBase: 2.66,
    wheelRadius: 0.312,
    width: 1.96,
    length: 4.5,
    mass: 1.3,
    engineHz: 96,
    toughness: 1,
  },
  suv: {
    id: 'suv',
    path: '/models/car_suv.glb',
    label: '越野车',
    accel: 8.8,
    maxSpeed: 24,
    reverseSpeed: 7,
    brake: 18,
    steerRate: 1.42,
    grip: 8.2,
    driftGrip: 2.2,
    wheelBase: 2.74,
    wheelRadius: 0.357,
    width: 2.12,
    length: 4.6,
    mass: 1.7,
    engineHz: 78,
    toughness: 1.35,
  },
  police: {
    id: 'police',
    path: '/models/car_police.glb',
    label: '警车',
    accel: 16.5,
    maxSpeed: 31.5,
    reverseSpeed: 9.5,
    brake: 24,
    steerRate: 1.95,
    grip: 8.2,
    driftGrip: 1.45,
    wheelBase: 2.77,
    wheelRadius: 0.36,
    width: 2.17,
    length: 4.55,
    mass: 1.45,
    engineHz: 104,
    toughness: 1.15,
  },
};

export const PLAYER = {
  radius: 0.42,
  walkSpeed: 4.6,
  runSpeed: 8.4,
  accel: 26,
  decel: 34,
  /** Seconds to fade between locomotion clips. */
  blend: 0.18,
  jumpSpeed: 7.9,
  gravity: 21,
};

export interface ServiceDef {
  id: 'dealer' | 'lawyer';
  x: number;
  z: number;
  price: number;
  label: string;
  color: number;
  radius: number;
}

/** Money sinks: a car lot and a lawyer who makes warrants disappear. */
export const SERVICES: ServiceDef[] = [
  {
    id: 'dealer',
    x: 76.6,
    z: 34,
    price: 1200,
    label: '引擎改装（+12% 动力）',
    color: 0x8be9fd,
    radius: 4.5,
  },
  {
    id: 'lawyer',
    x: 76.6,
    z: -12,
    price: 500,
    label: '贿赂警方（清除通缉）',
    color: 0xc792ea,
    radius: 4.5,
  },
];

export const CAMERA = {
  /** Distance behind the player while on foot. */
  walkDistance: 6.0,
  walkHeight: 2.2,
  /** Distance behind the car. */
  driveDistance: 9.4,
  driveHeight: 3.4,
  fovBase: 60,
  fovFast: 72,
  /** Seconds for walk <-> drive camera morph. */
  transition: 0.55,
  minPitch: -0.22,
  maxPitch: 0.72,
};

export const GAMEPLAY = {
  enterRadius: 3.4,
  wantedRadius: 30,
  wantedDecay: 5,
  bustedRadius: 7,
  bustedTime: 3,
  bustedFine: 150,
  missionTime: 35,
  missionReward: 500,
  missionPickupRadius: 4,
  missionDropRadius: 5,
  propsToDestroyPerStar: 2,
  maxStars: 3,
  trafficCount: 4,
  pedCount: 14,
  startCash: 0,
};
