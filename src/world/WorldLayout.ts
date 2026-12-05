export const WORLD_HALF_SIZE = 240;
export const PLAY_MIN_X = -215;
export const PLAY_MIN_Z = -215;
export const PLAY_MAX_Z = 215;
export const OCEAN_BOUNCE_X = 158;

export const CITY_ROAD_Y = 1.2;
export const SIDEWALK_OFFSET = 0.16;
export const SIDEWALK_Y = CITY_ROAD_Y + SIDEWALK_OFFSET;
export const ROUNDABOUT_ISLAND_Y = CITY_ROAD_Y + 0.22;
export const PARK_Y = CITY_ROAD_Y + 0.04;
export const BEACH_Y = 0.0;
export const OCEAN_Y = -0.35;

export const ROUNDABOUT_INNER_R = 12;
export const ROUNDABOUT_OUTER_R = 26;

export const RAMP_ZS = [-110, 0, 110] as const;
export const RAMP_HALF_WIDTH = 7.0;
export const RAMP_TOP_X = 62;
export const SEAWALL_X = 74;

export const NS_AVENUE_XS = [-205, -145, -85, -32] as const;
export const NS_AVENUE_HALF_WIDTH = 5.0;

export interface EwAvenueSpec {
  z: number;
  halfWidth: number;
  extendsToOceanDrive: boolean;
}

export const EW_AVENUES: readonly EwAvenueSpec[] = [
  { z: -185, halfWidth: 5.0, extendsToOceanDrive: true },
  { z: -110, halfWidth: 5.0, extendsToOceanDrive: true },
  { z: 0, halfWidth: 7.0, extendsToOceanDrive: true },
  { z: 110, halfWidth: 5.0, extendsToOceanDrive: true },
  { z: 185, halfWidth: 5.0, extendsToOceanDrive: true },
];

export const OCEAN_DRIVE_HALF_WIDTH = 7.0;
export const BIKE_LANE_WIDTH = 2.5;
export const PROMENADE_WIDTH = 5.0;

export const LIFEGUARD_TOWER_COORDS: readonly { x: number; z: number; label: string; accent: string }[] = [
  { x: 112, z: -125, label: '6 ST', accent: '#ff3b6b' },
  { x: 112, z: 0, label: '10 ST', accent: '#2ec4b6' },
  { x: 112, z: 125, label: '14 ST', accent: '#ffb703' },
];

export function getOceanDriveCenterX(z: number): number {
  return 34 + 4.0 * (1 - Math.cos((Math.PI * z) / 110));
}

export function getOceanDriveTangentYaw(z: number, headingSouth = true): number {
  const dxDz = (4.0 * Math.PI / 110) * Math.sin((Math.PI * z) / 110);
  return headingSouth ? Math.atan2(dxDz, 1) : Math.atan2(-dxDz, -1);
}

export function isOnRampSpan(z: number): boolean {
  for (const rz of RAMP_ZS) {
    if (Math.abs(z - rz) <= RAMP_HALF_WIDTH) {
      return true;
    }
  }
  return false;
}

export function isOnRoadSurface(x: number, z: number): boolean {
  const distFromCenter = Math.hypot(x, z);
  if (distFromCenter >= ROUNDABOUT_INNER_R && distFromCenter <= ROUNDABOUT_OUTER_R) {
    return true;
  }

  // Roundabout East/West main boulevard connectors
  if (Math.abs(z) <= 7.0 && x >= -32 && x <= getOceanDriveCenterX(z) + OCEAN_DRIVE_HALF_WIDTH) {
    return true;
  }

  // Ocean Drive winding boulevard
  if (Math.abs(z) <= 212) {
    const odX = getOceanDriveCenterX(z);
    if (Math.abs(x - odX) <= OCEAN_DRIVE_HALF_WIDTH) {
      return true;
    }
  }

  // Ramp approaches between Ocean Drive and Seawall ramp top
  for (const rz of RAMP_ZS) {
    if (Math.abs(z - rz) <= RAMP_HALF_WIDTH) {
      const odEast = getOceanDriveCenterX(z) + OCEAN_DRIVE_HALF_WIDTH;
      if (x >= odEast && x <= RAMP_TOP_X) {
        return true;
      }
    }
  }

  // West Art Deco N-S avenues
  if (z >= -190 && z <= 190) {
    for (const ax of NS_AVENUE_XS) {
      if (Math.abs(x - ax) <= NS_AVENUE_HALF_WIDTH) {
        return true;
      }
    }
  }

  // West Art Deco E-W avenues
  for (const av of EW_AVENUES) {
    if (Math.abs(z - av.z) <= av.halfWidth) {
      const maxX = av.extendsToOceanDrive ? getOceanDriveCenterX(z) : -27;
      if (x >= -210 && x <= maxX) {
        return true;
      }
    }
  }

  return false;
}

export function getGroundHeight(x: number, z: number): number {
  if (x >= SEAWALL_X) {
    if (x <= 142) return BEACH_Y;
    const t = Math.min(1, (x - 142) / 26);
    return -0.55 * t;
  }

  if (x >= RAMP_TOP_X) {
    if (isOnRampSpan(z)) {
      const t = (SEAWALL_X - x) / (SEAWALL_X - RAMP_TOP_X);
      return CITY_ROAD_Y * Math.max(0, Math.min(1, t));
    }
    return PARK_Y;
  }

  const distFromCenter = Math.hypot(x, z);
  if (distFromCenter < ROUNDABOUT_INNER_R) {
    return ROUNDABOUT_ISLAND_Y;
  }

  if (isOnRoadSurface(x, z)) {
    return CITY_ROAD_Y;
  }

  const odEast = getOceanDriveCenterX(z) + OCEAN_DRIVE_HALF_WIDTH;
  if (x > odEast && x <= odEast + BIKE_LANE_WIDTH && Math.abs(z) <= 212) {
    return CITY_ROAD_Y;
  }
  if (x > odEast + BIKE_LANE_WIDTH + PROMENADE_WIDTH) {
    return PARK_Y;
  }

  return SIDEWALK_Y;
}
