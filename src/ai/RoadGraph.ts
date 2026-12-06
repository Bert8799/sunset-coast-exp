import {
  EW_AVENUES,
  NS_AVENUE_XS,
  RAMP_ZS,
  SEAWALL_X,
  getOceanDriveCenterX,
} from '../world/WorldLayout';

export interface Waypoint {
  x: number;
  z: number;
}

export interface RoadNode {
  id: string;
  x: number;
  z: number;
  isIntersection: boolean;
  isRoundabout: boolean;
  /** Outgoing traffic lane IDs from this node */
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
}

interface NavEdge {
  toId: string;
  cost: number;
}

interface NavNode {
  id: string;
  x: number;
  z: number;
  edges: NavEdge[];
}

const ROUNDABOUT_RING_R = 19.5;
const GRID_ZS = EW_AVENUES.map((a) => a.z); // [-185, -110, 0, 110, 185]

function computePolylineLength(pts: readonly Waypoint[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    len += Math.hypot(b.x - a.x, b.z - a.z);
  }
  return len;
}

/**
 * Offsets a centerline polyline to the right-hand driving lane.
 * Consistent with VehiclePhysics (+Z forward at yaw=0, right = (-tz, tx)).
 */
function offsetRightHandLane(centerPts: readonly Waypoint[], offset: number): Waypoint[] {
  const out: Waypoint[] = [];
  for (let i = 0; i < centerPts.length; i++) {
    const prev = centerPts[Math.max(0, i - 1)]!;
    const next = centerPts[Math.min(centerPts.length - 1, i + 1)]!;
    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const len = Math.max(1e-4, Math.hypot(dx, dz));
    const tx = dx / len;
    const tz = dz / len;
    const rx = -tz;
    const rz = tx;
    const p = centerPts[i]!;
    out.push({ x: p.x + rx * offset, z: p.z + rz * offset });
  }
  return out;
}

function sampleOceanDriveCenterline(zStart: number, zEnd: number, steps = 6): Waypoint[] {
  const pts: Waypoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const z = zStart + (zEnd - zStart) * t;
    pts.push({ x: getOceanDriveCenterX(z), z });
  }
  return pts;
}

export class RoadGraph {
  public readonly nodes = new Map<string, RoadNode>();
  public readonly lanes = new Map<string, RoadLane>();
  public readonly laneList: RoadLane[] = [];
  private readonly navNodes = new Map<string, NavNode>();

  constructor() {
    this.buildTrafficNetwork();
    this.buildNavNetwork();
  }

  private addNode(id: string, x: number, z: number, isIntersection: boolean, isRoundabout = false): void {
    this.nodes.set(id, {
      id,
      x,
      z,
      isIntersection,
      isRoundabout,
      outgoingLanes: [],
    });
  }

  private addLane(
    id: string,
    fromNodeId: string,
    toNodeId: string,
    points: Waypoint[],
    speedLimit: number,
    isRoundabout = false,
  ): void {
    const lane: RoadLane = {
      id,
      fromNodeId,
      toNodeId,
      points,
      speedLimit,
      length: computePolylineLength(points),
      isRoundabout,
    };
    this.lanes.set(id, lane);
    this.laneList.push(lane);
    const fromNode = this.nodes.get(fromNodeId);
    if (fromNode) {
      fromNode.outgoingLanes.push(id);
    }
  }

  private buildTrafficNetwork(): void {
    // 1. West District grid nodes (4 N-S avenues x 5 E-W avenues)
    for (let xi = 0; xi < NS_AVENUE_XS.length; xi++) {
      const x = NS_AVENUE_XS[xi]!;
      for (let zi = 0; zi < GRID_ZS.length; zi++) {
        const z = GRID_ZS[zi]!;
        this.addNode(`g_${xi}_${zi}`, x, z, true);
      }
    }

    // 2. Ocean Drive nodes aligned with EW avenues
    for (let zi = 0; zi < GRID_ZS.length; zi++) {
      const z = GRID_ZS[zi]!;
      this.addNode(`od_${zi}`, getOceanDriveCenterX(z), z, true);
    }

    // 3. Central Palm Roundabout nodes (counter-clockwise ring)
    this.addNode('rb_W', -ROUNDABOUT_RING_R, 0, true, true);
    this.addNode('rb_S', 0, ROUNDABOUT_RING_R, true, true);
    this.addNode('rb_E', ROUNDABOUT_RING_R, 0, true, true);
    this.addNode('rb_N', 0, -ROUNDABOUT_RING_R, true, true);

    // N-S Avenue bidirectional lanes
    for (let xi = 0; xi < NS_AVENUE_XS.length; xi++) {
      const x = NS_AVENUE_XS[xi]!;
      for (let zi = 0; zi < GRID_ZS.length - 1; zi++) {
        const z0 = GRID_ZS[zi]!;
        const z1 = GRID_ZS[zi + 1]!;
        const idA = `g_${xi}_${zi}`;
        const idB = `g_${xi}_${zi + 1}`;
        const fwdPts = offsetRightHandLane(
          [
            { x, z: z0 },
            { x, z: (z0 + z1) * 0.5 },
            { x, z: z1 },
          ],
          2.3,
        );
        const revPts = offsetRightHandLane(
          [
            { x, z: z1 },
            { x, z: (z0 + z1) * 0.5 },
            { x, z: z0 },
          ],
          2.3,
        );
        this.addLane(`ns_${xi}_${zi}_s`, idA, idB, fwdPts, 10.5);
        this.addLane(`ns_${xi}_${zi}_n`, idB, idA, revPts, 10.5);
      }
    }

    // E-W Avenue bidirectional lanes (West grid segments + East connectors to Ocean Drive)
    for (let zi = 0; zi < GRID_ZS.length; zi++) {
      const z = GRID_ZS[zi]!;
      const isMainBlvd = z === 0;
      const laneOffset = isMainBlvd ? 3.2 : 2.3;
      const speedLimit = isMainBlvd ? 11.5 : 10.0;

      for (let xi = 0; xi < NS_AVENUE_XS.length - 1; xi++) {
        const x0 = NS_AVENUE_XS[xi]!;
        const x1 = NS_AVENUE_XS[xi + 1]!;
        const idA = `g_${xi}_${zi}`;
        const idB = `g_${xi + 1}_${zi}`;
        this.addLane(
          `ew_${zi}_${xi}_e`,
          idA,
          idB,
          offsetRightHandLane(
            [
              { x: x0, z },
              { x: (x0 + x1) * 0.5, z },
              { x: x1, z },
            ],
            laneOffset,
          ),
          speedLimit,
        );
        this.addLane(
          `ew_${zi}_${xi}_w`,
          idB,
          idA,
          offsetRightHandLane(
            [
              { x: x1, z },
              { x: (x0 + x1) * 0.5, z },
              { x: x0, z },
            ],
            laneOffset,
          ),
          speedLimit,
        );
      }

      // Connect x=-32 (xi=3) to Ocean Drive or Roundabout
      const lastGridId = `g_3_${zi}`;
      const odId = `od_${zi}`;
      const odX = getOceanDriveCenterX(z);

      if (!isMainBlvd) {
        this.addLane(
          `ew_${zi}_od_e`,
          lastGridId,
          odId,
          offsetRightHandLane(
            [
              { x: -32, z },
              { x: (-32 + odX) * 0.5, z },
              { x: odX, z },
            ],
            laneOffset,
          ),
          speedLimit,
        );
        this.addLane(
          `ew_${zi}_od_w`,
          odId,
          lastGridId,
          offsetRightHandLane(
            [
              { x: odX, z },
              { x: (-32 + odX) * 0.5, z },
              { x: -32, z },
            ],
            laneOffset,
          ),
          speedLimit,
        );
      }
    }

    // Roundabout connectors along Z=0 (right-hand entry/exit curves)
    this.addLane(
      'rb_enter_w',
      'g_3_2',
      'rb_S',
      [
        { x: -32, z: 3.2 },
        { x: -24, z: 3.2 },
        { x: -16.5, z: 10.5 },
        { x: 0, z: ROUNDABOUT_RING_R },
      ],
      8.5,
      true,
    );
    this.addLane(
      'rb_exit_w',
      'rb_W',
      'g_3_2',
      [
        { x: -ROUNDABOUT_RING_R, z: 0 },
        { x: -25, z: -2.8 },
        { x: -32, z: -3.2 },
      ],
      9.5,
    );
    this.addLane(
      'rb_exit_e',
      'rb_E',
      'od_2',
      [
        { x: ROUNDABOUT_RING_R, z: 0 },
        { x: 25.5, z: 2.8 },
        { x: getOceanDriveCenterX(0), z: 3.2 },
      ],
      9.5,
    );
    this.addLane(
      'rb_enter_e',
      'od_2',
      'rb_N',
      [
        { x: getOceanDriveCenterX(0), z: -3.2 },
        { x: 24.5, z: -3.2 },
        { x: 16.5, z: -10.5 },
        { x: 0, z: -ROUNDABOUT_RING_R },
      ],
      8.5,
      true,
    );

    // Roundabout counter-clockwise quarter arcs
    const rbSequence: readonly { from: string; to: string; a0: number; a1: number }[] = [
      { from: 'rb_S', to: 'rb_E', a0: Math.PI * 0.5, a1: 0 },
      { from: 'rb_E', to: 'rb_N', a0: 0, a1: -Math.PI * 0.5 },
      { from: 'rb_N', to: 'rb_W', a0: -Math.PI * 0.5, a1: -Math.PI },
      { from: 'rb_W', to: 'rb_S', a0: Math.PI, a1: Math.PI * 0.5 },
    ];
    for (const seg of rbSequence) {
      const pts: Waypoint[] = [];
      const steps = 6;
      for (let i = 0; i <= steps; i++) {
        const a = seg.a0 + (seg.a1 - seg.a0) * (i / steps);
        pts.push({
          x: Math.cos(a) * ROUNDABOUT_RING_R,
          z: Math.sin(a) * ROUNDABOUT_RING_R,
        });
      }
      this.addLane(`arc_${seg.from}_${seg.to}`, seg.from, seg.to, pts, 8.0, true);
    }

    // Winding Ocean Drive N-S lanes
    for (let zi = 0; zi < GRID_ZS.length - 1; zi++) {
      const z0 = GRID_ZS[zi]!;
      const z1 = GRID_ZS[zi + 1]!;
      const idA = `od_${zi}`;
      const idB = `od_${zi + 1}`;
      const southCenter = sampleOceanDriveCenterline(z0, z1, 7);
      const northCenter = [...southCenter].reverse();
      this.addLane(`od_${zi}_s`, idA, idB, offsetRightHandLane(southCenter, 3.2), 12.0);
      this.addLane(`od_${zi}_n`, idB, idA, offsetRightHandLane(northCenter, 3.2), 12.0);
    }
  }

  private buildNavNetwork(): void {
    const link = (a: string, b: string): void => {
      const na = this.navNodes.get(a);
      const nb = this.navNodes.get(b);
      if (!na || !nb) return;
      const dist = Math.hypot(nb.x - na.x, nb.z - na.z);
      na.edges.push({ toId: b, cost: dist });
      nb.edges.push({ toId: a, cost: dist });
    };

    for (const node of this.nodes.values()) {
      this.navNodes.set(node.id, { id: node.id, x: node.x, z: node.z, edges: [] });
    }

    for (const lane of this.laneList) {
      const na = this.navNodes.get(lane.fromNodeId);
      const nb = this.navNodes.get(lane.toNodeId);
      if (na && nb) {
        if (!na.edges.some((e) => e.toId === nb.id)) {
          na.edges.push({ toId: nb.id, cost: lane.length });
        }
        if (!nb.edges.some((e) => e.toId === na.id)) {
          nb.edges.push({ toId: na.id, cost: lane.length });
        }
      }
    }

    // Add Beach Ramp & Open Sand nodes for police off-road beach chase routing
    const rampMap: readonly { zi: number; z: number }[] = [
      { zi: 1, z: RAMP_ZS[0] },
      { zi: 2, z: RAMP_ZS[1] },
      { zi: 3, z: RAMP_ZS[2] },
    ];
    for (const r of rampMap) {
      const seawallId = `ramp_${r.z}`;
      const beachId = `beach_${r.z}`;
      this.navNodes.set(seawallId, { id: seawallId, x: SEAWALL_X + 2, z: r.z, edges: [] });
      this.navNodes.set(beachId, { id: beachId, x: 112, z: r.z, edges: [] });
      link(`od_${r.zi}`, seawallId);
      link(seawallId, beachId);
    }
    link('beach_-110', 'beach_0');
    link('beach_0', 'beach_110');
  }

  public getRandomLane(): RoadLane {
    const idx = Math.floor(Math.random() * this.laneList.length);
    return this.laneList[idx]!;
  }

  public getNextLaneChoices(lane: RoadLane): RoadLane[] {
    const node = this.nodes.get(lane.toNodeId);
    if (!node) return [];
    const choices: RoadLane[] = [];
    for (const outId of node.outgoingLanes) {
      const outLane = this.lanes.get(outId);
      if (!outLane) continue;
      // Avoid immediate 180-degree U-turn if other lanes exist
      if (outLane.toNodeId !== lane.fromNodeId) {
        choices.push(outLane);
      }
    }
    if (choices.length === 0) {
      for (const outId of node.outgoingLanes) {
        const outLane = this.lanes.get(outId);
        if (outLane) choices.push(outLane);
      }
    }
    return choices;
  }

  private findPreferredNavNode(
    x: number,
    z: number,
    hasLineOfSight?: (ax: number, az: number, bx: number, bz: number) => boolean,
  ): NavNode | null {
    if (!hasLineOfSight) {
      let best: NavNode | null = null;
      let bestDistSq = Infinity;
      for (const n of this.navNodes.values()) {
        const dx = n.x - x;
        const dz = n.z - z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          best = n;
        }
      }
      return best;
    }

    const candidates: { node: NavNode; distSq: number }[] = [];
    for (const n of this.navNodes.values()) {
      const dx = n.x - x;
      const dz = n.z - z;
      candidates.push({ node: n, distSq: dx * dx + dz * dz });
    }
    candidates.sort((a, b) => a.distSq - b.distSq);

    for (const c of candidates) {
      if (hasLineOfSight(x, z, c.node.x, c.node.z)) {
        return c.node;
      }
    }
    return candidates[0]?.node ?? null;
  }

  public findNearestNavNode(x: number, z: number): { id: string; x: number; z: number } | null {
    const best = this.findPreferredNavNode(x, z);
    return best ? { id: best.id, x: best.x, z: best.z } : null;
  }

  /**
   * Computes the next world-space road/ramp waypoint along the shortest graph path
   * from (fromX, fromZ) toward (toX, toZ). Used by police pursuit AI around city blocks.
   */
  public findNextWaypointToward(
    fromX: number,
    fromZ: number,
    toX: number,
    toZ: number,
    hasLineOfSight?: (ax: number, az: number, bx: number, bz: number) => boolean,
  ): Waypoint {
    const start = this.findPreferredNavNode(fromX, fromZ, hasLineOfSight);
    const goal = this.findPreferredNavNode(toX, toZ, hasLineOfSight);
    if (!start || !goal) {
      return { x: toX, z: toZ };
    }

    const startDist = Math.hypot(start.x - fromX, start.z - fromZ);
    if (start.id === goal.id) {
      if (
        startDist > 5.5 &&
        hasLineOfSight &&
        !hasLineOfSight(fromX, fromZ, toX, toZ) &&
        hasLineOfSight(fromX, fromZ, start.x, start.z)
      ) {
        return { x: start.x, z: start.z };
      }
      return { x: toX, z: toZ };
    }

    const dist = new Map<string, number>();
    const prev = new Map<string, string>();
    const unvisited = new Set<string>();

    for (const id of this.navNodes.keys()) {
      dist.set(id, Infinity);
      unvisited.add(id);
    }
    dist.set(start.id, 0);

    while (unvisited.size > 0) {
      let currentId: string | null = null;
      let currentBest = Infinity;
      for (const id of unvisited) {
        const d = dist.get(id) ?? Infinity;
        if (d < currentBest) {
          currentBest = d;
          currentId = id;
        }
      }
      if (!currentId || currentBest === Infinity) break;
      if (currentId === goal.id) break;
      unvisited.delete(currentId);

      const node = this.navNodes.get(currentId);
      if (!node) continue;
      for (const edge of node.edges) {
        if (!unvisited.has(edge.toId)) continue;
        const alt = currentBest + edge.cost;
        if (alt < (dist.get(edge.toId) ?? Infinity)) {
          dist.set(edge.toId, alt);
          prev.set(edge.toId, currentId);
        }
      }
    }

    const path: string[] = [];
    let step: string | undefined = goal.id;
    while (step) {
      path.push(step);
      if (step === start.id) break;
      step = prev.get(step);
    }
    path.reverse();

    if (path.length >= 2) {
      const nextNode = this.navNodes.get(path[1]!);
      let targetId: string;
      if (startDist > 12) {
        // Prefer visible start node when far from graph; skip straight to path[1] only if directly visible
        targetId =
          hasLineOfSight && nextNode && hasLineOfSight(fromX, fromZ, nextNode.x, nextNode.z)
            ? path[1]!
            : path[0]!;
      } else if (
        startDist > 5.5 &&
        hasLineOfSight &&
        nextNode &&
        !hasLineOfSight(fromX, fromZ, nextNode.x, nextNode.z) &&
        hasLineOfSight(fromX, fromZ, start.x, start.z)
      ) {
        targetId = path[0]!;
      } else {
        targetId = path[1]!;
      }
      const targetNode = this.navNodes.get(targetId);
      if (targetNode) {
        return { x: targetNode.x, z: targetNode.z };
      }
    }

    return { x: toX, z: toZ };
  }

  /**
   * Returns candidate road/ramp spawn spots at a target ring around the player,
   * biased ahead of player velocity or flanking angles.
   */
  public findPoliceSpawnCandidate(
    playerX: number,
    playerZ: number,
    playerVx: number,
    playerVz: number,
    minDist: number,
    maxDist: number,
    preferAhead: boolean,
  ): { x: number; z: number; yaw: number } {
    const speed = Math.hypot(playerVx, playerVz);
    const dirX = speed > 1.5 ? playerVx / speed : 0;
    const dirZ = speed > 1.5 ? playerVz / speed : -1;

    const fallbackZ = Math.max(-190, Math.min(190, playerZ > 0 ? playerZ - 65 : playerZ + 65));
    let bestScore = -Infinity;
    let best: { x: number; z: number; yaw: number } = {
      x: getOceanDriveCenterX(fallbackZ),
      z: fallbackZ,
      yaw: playerZ > 0 ? 0 : Math.PI,
    };

    for (const lane of this.laneList) {
      if (lane.points.length < 2) continue;
      const midIdx = Math.floor(lane.points.length * 0.5);
      const pt = lane.points[midIdx]!;
      const next = lane.points[Math.min(lane.points.length - 1, midIdx + 1)]!;
      const prev = lane.points[Math.max(0, midIdx - 1)]!;

      const dx = pt.x - playerX;
      const dz = pt.z - playerZ;
      const d = Math.hypot(dx, dz);
      if (d < minDist || d > maxDist) continue;

      const laneFwdX = next.x - prev.x;
      const laneFwdZ = next.z - prev.z;
      const yaw = Math.atan2(laneFwdX, laneFwdZ);

      // Score proximity to sweet spot (~72m) + ahead/flank alignment
      const distScore = 1 - Math.abs(d - (minDist + maxDist) * 0.5) / (maxDist - minDist + 1);
      const dotAhead = (dx / d) * dirX + (dz / d) * dirZ;
      const alignScore = preferAhead ? dotAhead : 1 - Math.abs(dotAhead);
      const score = distScore * 1.3 + alignScore + Math.random() * 0.25;

      if (score > bestScore) {
        bestScore = score;
        best = { x: pt.x, z: pt.z, yaw };
      }
    }

    return best;
  }
}
