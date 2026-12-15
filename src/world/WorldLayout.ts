export const WORLD_MIN_X = -220;
export const WORLD_MAX_X = 160;
export const WORLD_MIN_Z = -220;
export const WORLD_MAX_Z = 220;

export const PLAY_MIN_X = -211;
export const PLAY_MAX_X = 126.0;
export const PLAY_MIN_Z = -211;
export const PLAY_MAX_Z = 211;

export const ROAD_Y = 0;
export const SIDEWALK_Y = 0.16;
export const PARK_Y = 0;
export const BEACH_Y = -1.2;
export const OCEAN_Y = -1.38;
export const SHORE_X = 120.0;

export const ROUNDABOUT_INNER_R = 10;
export const ROUNDABOUT_OUTER_R = 26;
export const ROUNDABOUT_CLEAR_R = 34;
export const ISLAND_Y = 0.24;

export const SEAWALL_X = 72;
export const RAMP_START_X = 60;
export const RAMP_ZS = [-110, 0, 110] as const;
export const RAMP_HALF_WIDTH = 8;

export const OCEAN_DRIVE_HALF_WIDTH = 8;
export const BIKE_LANE_WIDTH = 2.5;
export const PROMENADE_OUTER_X = 48;

export const NS_AVENUES = [-150, -90] as const;
export const NS_AVENUE_HALF_WIDTH = 6;
export const EW_AVENUES = [-130, 0, 130] as const;

export interface Rect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export function rect(minX: number, maxX: number, minZ: number, maxZ: number): Rect {
  return { minX, maxX, minZ, maxZ };
}

/**
 * Three columns by four rows of walkable blocks. The two blocks beside the
 * roundabout are L-shaped so the plaza keeps its 8 m clearance ring.
 */
export const CITY_BLOCKS: readonly Rect[] = [
  rect(-210, -156, -200, -137),
  rect(-210, -156, -123, -7),
  rect(-210, -156, 7, 123),
  rect(-210, -156, 137, 200),
  rect(-144, -96, -200, -137),
  rect(-144, -96, -123, -7),
  rect(-144, -96, 7, 123),
  rect(-144, -96, 137, 200),
  rect(-84, 18, -200, -137),
  rect(-84, -34, -123, -7),
  rect(-34, 18, -123, -35),
  rect(-84, -34, 7, 123),
  rect(-34, 18, 35, 123),
  rect(-84, 18, 137, 200),
];

export function getOceanDriveCenterX(z: number): number {
  return 34 + 2.0 * Math.sin(z / 85);
}

export function getOceanDriveEdges(z: number): { west: number; east: number } {
  const center = getOceanDriveCenterX(z);
  return { west: center - OCEAN_DRIVE_HALF_WIDTH, east: center + OCEAN_DRIVE_HALF_WIDTH };
}

export function getOceanDriveTangentYaw(z: number): number {
  const slope = (2.0 / 85) * Math.cos(z / 85);
  return Math.atan2(slope, 1);
}

export function isOnRampSpan(z: number, margin = 0): boolean {
  for (const rampZ of RAMP_ZS) {
    if (Math.abs(z - rampZ) <= RAMP_HALF_WIDTH + margin) return true;
  }
  return false;
}

export function getRampHeightAt(z: number, x: number): number {
  for (const rampZ of RAMP_ZS) {
    if (Math.abs(z - rampZ) > RAMP_HALF_WIDTH) continue;
    if (x < RAMP_START_X || x > SEAWALL_X) continue;
    const t = Math.min(1, Math.max(0, (x - RAMP_START_X) / (SEAWALL_X - RAMP_START_X)));
    return PARK_Y + (BEACH_Y - PARK_Y) * t;
  }
  return Number.NaN;
}

export function isCityRoad(x: number, z: number): boolean {
  if (z >= -8 && z <= 8 && x >= -210 && x <= ROUNDABOUT_OUTER_R) return true;

  for (const avenueX of NS_AVENUES) {
    if (
      Math.abs(x - avenueX) <= NS_AVENUE_HALF_WIDTH &&
      z >= -200 &&
      z <= 200
    ) {
      return true;
    }
  }

  for (const avenueZ of EW_AVENUES) {
    if (Math.abs(z - avenueZ) > 7) continue;
    if (avenueZ === 0) continue;
    const maxX = avenueZ === 130 ? -18 : getOceanDriveEdges(avenueZ).west;
    if (x >= -210 && x <= maxX) return true;
  }

  return false;
}

export function isRoundaboutApron(x: number, z: number): boolean {
  const radius = Math.hypot(x, z);
  return radius > ROUNDABOUT_OUTER_R && radius <= ROUNDABOUT_CLEAR_R;
}

/**
 * Single source of truth for walking and driving heights. Street grade is 0,
 * sidewalks are a 0.16 m curb, the beach sits 1.2 m below the promenade and
 * the three ramps blend between the two.
 */
export function getShoreX(z: number): number {
  return SHORE_X + Math.sin(z * 0.045) * 1.6 + Math.sin(z * 0.13 + 1.7) * 0.55;
}

export function getGroundHeight(x: number, z: number): number {
  if (x >= SEAWALL_X) {
    let height = BEACH_Y;
    if (x > 78 && x < 114) {
      height += Math.sin(x * 0.13) * Math.cos(z * 0.075) * 0.045;
    }
    const shore = getShoreX(z);
    if (x > shore - 6) {
      const shoreT = Math.min(1, (x - (shore - 6)) / 24);
      height -= shoreT * 0.72;
    }
    return height;
  }

  const rampHeight = getRampHeightAt(z, x);
  if (!Number.isNaN(rampHeight)) return rampHeight;

  if (x >= 48) {
    // Match the raised stone walkways and kiosk pads in Terrain.
    if (x < 48.14 || x > 71.8 || isOnRampSpan(z, .02)) return PARK_Y;
    const path = (x >= 54 && x <= 57) || (x >= 63 && x <= 66);
    const connector = (z >= -82 && z <= -79) || (z >= 82 && z <= 85);
    const kiosk = x >= 57 && x <= 69 && Math.abs(Math.abs(z) - 55) <= 6;
    const overlook = x <= 54 && z >= 85 && z <= 101.96;
    return PARK_Y + (path || connector || kiosk || overlook ? .04 : .008);
  }

  const edges = getOceanDriveEdges(z);
  const onRampLane = isOnRampSpan(z) && x >= edges.east && x < RAMP_START_X;
  if (onRampLane) return ROAD_Y;

  if (x >= edges.west && x <= edges.east) return ROAD_Y;

  if (x >= 18 && x < 48) {
    const radius = Math.hypot(x, z);
    if (radius <= ROUNDABOUT_OUTER_R) return ROAD_Y;
    if (radius <= ROUNDABOUT_CLEAR_R) return ROAD_Y + 0.004;
    return SIDEWALK_Y;
  }

  const radius = Math.hypot(x, z);
  if (radius <= ROUNDABOUT_INNER_R) return ISLAND_Y;
  if (radius <= ROUNDABOUT_OUTER_R) return ROAD_Y;
  if (radius <= ROUNDABOUT_CLEAR_R) return ROAD_Y + 0.004;

  if (isCityRoad(x, z)) return ROAD_Y;

  return SIDEWALK_Y;
}

export function isOnRoadSurface(x: number, z: number): boolean {
  if (x < 18) {
    if (isCityRoad(x, z)) return true;
    const radius = Math.hypot(x, z);
    if (radius >= ROUNDABOUT_INNER_R && radius <= ROUNDABOUT_CLEAR_R) return true;
    return false;
  }

  if (x >= SEAWALL_X) return false;
  if (x >= 48) return false;

  const center = getOceanDriveCenterX(z);
  if (isOnRampSpan(z) && x >= center + OCEAN_DRIVE_HALF_WIDTH && x < RAMP_START_X) {
    return true;
  }
  return x >= center - OCEAN_DRIVE_HALF_WIDTH && x <= center + OCEAN_DRIVE_HALF_WIDTH;
}
