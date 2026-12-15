import {
  EW_AVENUES,
  NS_AVENUES,
  RAMP_ZS,
  SEAWALL_X,
  getOceanDriveCenterX,
} from '../world/WorldLayout';

export interface Waypoint {
  x: number;
  z: number;
}

export interface PoliceSpawnView {
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
}

export interface RoadNode {
  id: string;
  x: number;
  z: number;
  isIntersection: boolean;
  isRoundabout: boolean;
  outgoingLanes: string[];
}

export interface RoadLane {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  points: Waypoint[];
  speedLimit: number;
  length: number;
  isRoundabout: boolean;
  isBeachRamp: boolean;
}

const RING_RADIUS = 19.5;
const GRID_XS = [...NS_AVENUES];
const GRID_ZS = [-195, ...EW_AVENUES, 195];

function polylineLength(points: readonly Waypoint[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    length += Math.hypot(b.x - a.x, b.z - a.z);
  }
  return length;
}

function rightOffset(points: readonly Waypoint[], offset: number): Waypoint[] {
  const result: Waypoint[] = [];
  for (let i = 0; i < points.length; i++) {
    const previous = points[Math.max(0, i - 1)]!;
    const next = points[Math.min(points.length - 1, i + 1)]!;
    const dx = next.x - previous.x;
    const dz = next.z - previous.z;
    const length = Math.max(1e-4, Math.hypot(dx, dz));
    const tangentX = dx / length;
    const tangentZ = dz / length;
    result.push({
      x: points[i]!.x - tangentZ * offset,
      z: points[i]!.z + tangentX * offset,
    });
  }
  return result;
}

function oceanCenterline(z0: number, z1: number, steps = 8): Waypoint[] {
  const points: Waypoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const z = z0 + ((z1 - z0) * i) / steps;
    points.push({ x: getOceanDriveCenterX(z), z });
  }
  return points;
}

export class RoadGraph {
  public readonly nodes = new Map<string, RoadNode>();
  public readonly lanes = new Map<string, RoadLane>();
  public readonly laneList: RoadLane[] = [];

  constructor() {
    this.buildGrid();
    this.buildOceanDrive();
    this.buildRoundabout();
    this.buildRamps();
  }

  private addNode(id: string, x: number, z: number, intersection: boolean, roundabout = false): void {
    this.nodes.set(id, {
      id,
      x,
      z,
      isIntersection: intersection,
      isRoundabout: roundabout,
      outgoingLanes: [],
    });
  }

  private addLane(
    id: string,
    from: string,
    to: string,
    points: Waypoint[],
    speed: number,
    roundabout = false,
    isBeachRamp = false,
  ): void {
    const lane: RoadLane = {
      id,
      fromNodeId: from,
      toNodeId: to,
      points,
      speedLimit: speed,
      length: polylineLength(points),
      isRoundabout: roundabout,
      isBeachRamp,
    };
    this.lanes.set(id, lane);
    this.laneList.push(lane);
    this.nodes.get(from)?.outgoingLanes.push(id);
  }

  private buildGrid(): void {
    for (const x of GRID_XS) {
      for (const z of GRID_ZS) {
        this.addNode(`g_${x}_${z}`, x, z, true);
      }
    }
    for (const z of GRID_ZS) {
      this.addNode(`g_-210_${z}`, -210, z, true);
    }

    for (const x of GRID_XS) {
      for (let i = 0; i < GRID_ZS.length - 1; i++) {
        const z0 = GRID_ZS[i]!;
        const z1 = GRID_ZS[i + 1]!;
        const south = rightOffset(
          [
            { x, z: z0 },
            { x, z: (z0 + z1) * 0.5 },
            { x, z: z1 },
          ],
          2.4,
        );
        const north = rightOffset(
          [
            { x, z: z1 },
            { x, z: (z0 + z1) * 0.5 },
            { x, z: z0 },
          ],
          2.4,
        );
        this.addLane(
          `ns_${x}_${z0}_s`,
          `g_${x}_${z0}`,
          `g_${x}_${z1}`,
          south,
          10.5,
        );
        this.addLane(
          `ns_${x}_${z0}_n`,
          `g_${x}_${z1}`,
          `g_${x}_${z0}`,
          north,
          10.5,
        );
      }
    }

    const xStops = [-210, ...GRID_XS];
    for (const z of EW_AVENUES) {
      for (let i = 0; i < xStops.length - 1; i++) {
        const x0 = xStops[i]!;
        const x1 = xStops[i + 1]!;
        const east = rightOffset(
          [
            { x: x0, z },
            { x: (x0 + x1) * 0.5, z },
            { x: x1, z },
          ],
          z === 0 ? 3.2 : 2.4,
        );
        const west = rightOffset(
          [
            { x: x1, z },
            { x: (x0 + x1) * 0.5, z },
            { x: x0, z },
          ],
          z === 0 ? 3.2 : 2.4,
        );
        this.addLane(
          `ew_${z}_${x0}_e`,
          `g_${x0}_${z}`,
          `g_${x1}_${z}`,
          east,
          z === 0 ? 11.5 : 10.0,
        );
        this.addLane(
          `ew_${z}_${x0}_w`,
          `g_${x1}_${z}`,
          `g_${x0}_${z}`,
          west,
          z === 0 ? 11.5 : 10.0,
        );
      }

      if (z === -130) {
        const odX = getOceanDriveCenterX(z);
        this.addLane(
          `ew_${z}_od_e`,
          `g_-90_${z}`,
          `od_${z}`,
          rightOffset(
            [
              { x: -90, z },
              { x: (-90 + odX) * 0.5, z },
              { x: odX, z },
            ],
            2.4,
          ),
          9.5,
        );
        this.addLane(
          `ew_${z}_od_w`,
          `od_${z}`,
          `g_-90_${z}`,
          rightOffset(
            [
              { x: odX, z },
              { x: (-90 + odX) * 0.5, z },
              { x: -90, z },
            ],
            2.4,
          ),
          9.5,
        );
      }
    }
  }

  private buildOceanDrive(): void {
    const zs = [-195, -130, -110, 0, 110, 130, 195];
    for (const z of zs) {
      this.addNode(`od_${z}`, getOceanDriveCenterX(z), z, true);
    }
    for (let i = 0; i < zs.length - 1; i++) {
      const z0 = zs[i]!;
      const z1 = zs[i + 1]!;
      const south = oceanCenterline(z0, z1);
      const north = [...south].reverse();
      this.addLane(
        `od_${z0}_s`,
        `od_${z0}`,
        `od_${z1}`,
        rightOffset(south, 3.2),
        12.0,
      );
      this.addLane(
        `od_${z0}_n`,
        `od_${z1}`,
        `od_${z0}`,
        rightOffset(north, 3.2),
        12.0,
      );
    }
  }

  private buildRoundabout(): void {
    this.addNode('rb_W', -RING_RADIUS, 0, true, true);
    this.addNode('rb_S', 0, RING_RADIUS, true, true);
    this.addNode('rb_E', RING_RADIUS, 0, true, true);
    this.addNode('rb_N', 0, -RING_RADIUS, true, true);

    const odX = getOceanDriveCenterX(0);
    this.addLane(
      'rb_enter_w',
      'g_-90_0',
      'rb_W',
      [
        { x: -90, z: 3.2 },
        { x: -46, z: 3.2 },
        { x: -30, z: 3.0 },
        { x: -RING_RADIUS, z: 0 },
      ],
      8.5,
      true,
    );
    this.addLane(
      'rb_exit_e',
      'rb_E',
      'od_0',
      [
        { x: RING_RADIUS, z: 0 },
        { x: 27, z: 2.8 },
        { x: odX, z: 3.2 },
      ],
      9.5,
    );
    this.addLane(
      'rb_enter_e',
      'od_0',
      'rb_E',
      [
        { x: odX, z: -3.2 },
        { x: 27, z: -2.8 },
        { x: RING_RADIUS, z: 0 },
      ],
      9.0,
      true,
    );
    this.addLane(
      'rb_exit_w',
      'rb_W',
      'g_-90_0',
      [
        { x: -RING_RADIUS, z: 0 },
        { x: -30, z: -3.0 },
        { x: -46, z: -3.2 },
        { x: -90, z: -3.2 },
      ],
      9.5,
    );

    const arcs = [
      { from: 'rb_E', to: 'rb_N', a0: 0, a1: -Math.PI * 0.5 },
      { from: 'rb_N', to: 'rb_W', a0: -Math.PI * 0.5, a1: -Math.PI },
      { from: 'rb_W', to: 'rb_S', a0: Math.PI, a1: Math.PI * 0.5 },
      { from: 'rb_S', to: 'rb_E', a0: Math.PI * 0.5, a1: 0 },
    ];
    for (const arc of arcs) {
      const points: Waypoint[] = [];
      for (let i = 0; i <= 7; i++) {
        const angle = arc.a0 + (arc.a1 - arc.a0) * (i / 7);
        points.push({
          x: Math.cos(angle) * RING_RADIUS,
          z: Math.sin(angle) * RING_RADIUS,
        });
      }
      this.addLane(`arc_${arc.from}_${arc.to}`, arc.from, arc.to, points, 8.0, true);
    }
  }

  private buildRamps(): void {
    for (const rampZ of RAMP_ZS) {
      const seawall = `ramp_seawall_${rampZ}`;
      const beach = `beach_${rampZ}`;
      this.addNode(seawall, SEAWALL_X + 1, rampZ, false);
      this.addNode(beach, 108, rampZ, false);
      const odId = `od_${rampZ}`;
      if (!this.nodes.has(odId)) continue;
      const odX = getOceanDriveCenterX(rampZ);
      this.addLane(
        `ramp_in_${rampZ}`,
        odId,
        seawall,
        [
          { x: odX + 5, z: rampZ },
          { x: 52, z: rampZ },
          { x: SEAWALL_X + 1, z: rampZ },
        ],
        6.0,
        false,
        true,
      );
      this.addLane(
        `ramp_beach_${rampZ}`,
        seawall,
        beach,
        [
          { x: SEAWALL_X + 1, z: rampZ },
          { x: 88, z: rampZ },
          { x: 108, z: rampZ },
        ],
        5.0,
        false,
        true,
      );
    }
  }

  public getNextLaneChoices(lane: RoadLane, includeBeachRamps = false): RoadLane[] {
    const node = this.nodes.get(lane.toNodeId);
    if (!node) return [];
    const choices: RoadLane[] = [];
    for (const id of node.outgoingLanes) {
      const next = this.lanes.get(id);
      if (next && next.toNodeId !== lane.fromNodeId && (includeBeachRamps || !next.isBeachRamp)) {
        choices.push(next);
      }
    }
    return choices.length > 0
      ? choices
      : node.outgoingLanes
          .map((id) => this.lanes.get(id))
          .filter(
            (candidate): candidate is RoadLane =>
              candidate !== undefined && (includeBeachRamps || !candidate.isBeachRamp),
          );
  }

  public findNearestNavNode(x: number, z: number): RoadNode | null {
    let best: RoadNode | null = null;
    let bestDistance = Infinity;
    for (const node of this.nodes.values()) {
      const distance = (node.x - x) ** 2 + (node.z - z) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = node;
      }
    }
    return best;
  }

  public findNextWaypointToward(
    fromX: number,
    fromZ: number,
    toX: number,
    toZ: number,
  ): Waypoint {
    const start = this.findNearestNavNode(fromX, fromZ);
    const goal = this.findNearestNavNode(toX, toZ);
    if (!start || !goal || start.id === goal.id) return { x: toX, z: toZ };

    const distances = new Map<string, number>();
    const previous = new Map<string, string>();
    const unvisited = new Set<string>();
    for (const id of this.nodes.keys()) {
      distances.set(id, Infinity);
      unvisited.add(id);
    }
    distances.set(start.id, 0);

    while (unvisited.size > 0) {
      let current: string | null = null;
      let best = Infinity;
      for (const id of unvisited) {
        const distance = distances.get(id) ?? Infinity;
        if (distance < best) {
          best = distance;
          current = id;
        }
      }
      if (!current || best === Infinity || current === goal.id) break;
      unvisited.delete(current);
      const node = this.nodes.get(current);
      if (!node) continue;
      for (const laneId of node.outgoingLanes) {
        const lane = this.lanes.get(laneId);
        if (!lane || !unvisited.has(lane.toNodeId)) continue;
        const alt = best + lane.length;
        if (alt < (distances.get(lane.toNodeId) ?? Infinity)) {
          distances.set(lane.toNodeId, alt);
          previous.set(lane.toNodeId, current);
        }
      }
    }

    const path: string[] = [];
    let cursor: string | undefined = goal.id;
    while (cursor) {
      path.push(cursor);
      if (cursor === start.id) break;
      cursor = previous.get(cursor);
    }
    path.reverse();
    if (path.length >= 2) {
      const target = this.nodes.get(path[1]!);
      if (target) return { x: target.x, z: target.z };
    }
    return { x: toX, z: toZ };
  }

  public findPoliceSpawnCandidate(
    playerX: number,
    playerZ: number,
    playerVx: number,
    playerVz: number,
    minDistance: number,
    maxDistance: number,
    preferAhead: boolean,
    view?: PoliceSpawnView,
  ): { x: number; z: number; yaw: number } {
    const speed = Math.hypot(playerVx, playerVz);
    const dirX = speed > 1.2 ? playerVx / speed : 0;
    const dirZ = speed > 1.2 ? playerVz / speed : -1;
    const middleDistance = (minDistance + maxDistance) * 0.5;
    const distanceSpan = Math.max(1, maxDistance - minDistance);

    let bestScore = -Infinity;
    let best: { x: number; z: number; yaw: number } | null = null;
    let inViewScore = -Infinity;
    let inView: { x: number; z: number; yaw: number } | null = null;
    let distant: { x: number; z: number; yaw: number } | null = null;
    let distantDistance = Infinity;

    const consider = (x: number, z: number, yaw: number): void => {
      const dx = x - playerX;
      const dz = z - playerZ;
      const distance = Math.hypot(dx, dz);
      if (distance < minDistance) return;
      const dot = distance > 1e-3 ? (dx / distance) * dirX + (dz / distance) * dirZ : 0;
      const alignment = preferAhead ? dot : 1 - Math.abs(dot);
      const score =
        1.2 -
        Math.min(1, Math.abs(distance - middleDistance) / distanceSpan) +
        alignment +
        Math.random() * 0.2;

      let insideView = false;
      if (view) {
        const viewDx = x - view.x;
        const viewDz = z - view.z;
        const viewDistance = Math.hypot(viewDx, viewDz);
        const viewDot =
          viewDistance > 1e-3 ? (viewDx / viewDistance) * view.dirX + (viewDz / viewDistance) * view.dirZ : 1;
        insideView = viewDistance < 130 && viewDot > 0.82;
      }

      if (distance > maxDistance) {
        if (!insideView && distance < distantDistance) {
          distantDistance = distance;
          distant = { x, z, yaw };
        }
        return;
      }
      if (insideView) {
        if (score > inViewScore) {
          inViewScore = score;
          inView = { x, z, yaw };
        }
        return;
      }
      if (score > bestScore) {
        bestScore = score;
        best = { x, z, yaw };
      }
    };

    for (const lane of this.laneList) {
      if (lane.points.length < 2 || lane.isRoundabout || lane.id.startsWith('ramp_')) continue;
      const samples = Math.max(2, Math.ceil(lane.length / 12));
      for (let i = 0; i < samples; i++) {
        const sample = this.sampleLane(lane, (lane.length * (i + 0.5)) / samples);
        if (sample) consider(sample.x, sample.z, sample.yaw);
      }
    }

    if (best) return best;
    if (distant) return distant;
    if (inView) return inView;
    for (const lane of this.laneList) {
      if (lane.points.length < 2 || lane.isRoundabout || lane.id.startsWith('ramp_')) continue;
      const sample = this.sampleLane(lane, lane.length * 0.5);
      if (sample) return { x: sample.x, z: sample.z, yaw: sample.yaw };
    }
    return { x: getOceanDriveCenterX(playerZ), z: playerZ, yaw: 0 };
  }

  private sampleLane(lane: RoadLane, distanceAlong: number): Waypoint & { yaw: number } | null {
    if (lane.points.length < 2) return null;
    let remaining = Math.max(0, distanceAlong);
    for (let i = 1; i < lane.points.length; i++) {
      const from = lane.points[i - 1]!;
      const to = lane.points[i]!;
      const segmentLength = Math.hypot(to.x - from.x, to.z - from.z);
      if (segmentLength < 1e-4) continue;
      if (remaining <= segmentLength || i === lane.points.length - 1) {
        const t = Math.min(1, remaining / segmentLength);
        return {
          x: from.x + (to.x - from.x) * t,
          z: from.z + (to.z - from.z) * t,
          yaw: Math.atan2(to.x - from.x, to.z - from.z),
        };
      }
      remaining -= segmentLength;
    }
    return null;
  }
}
