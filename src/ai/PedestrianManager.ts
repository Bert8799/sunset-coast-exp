import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { type AssetLoader } from '../core/AssetLoader';
import { type WorldCollider } from '../physics/WorldCollider';
import { type VehiclePhysics } from '../vehicles/VehiclePhysics';
import {
  OCEAN_DRIVE_HALF_WIDTH,
  getGroundHeight,
  getOceanDriveCenterX,
} from '../world/WorldLayout';

type PedAnim = 'Idle' | 'Walk' | 'Run';
type PedState = 'stroll' | 'idle' | 'flee';

export interface PedestrianThreat {
  physics: VehiclePhysics;
  isSirenActive: boolean;
  isPlayerControlled: boolean;
}

interface PedestrianAgent {
  id: string;
  root: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  actions: Map<PedAnim, THREE.AnimationAction>;
  currentAnim: PedAnim;
  state: PedState;
  x: number;
  y: number;
  z: number;
  yaw: number;
  waypoints: readonly { x: number; z: number }[];
  wpIdx: number;
  wpDir: 1 | -1;
  idlePauseTimer: number;
  fleeTimer: number;
  fleeDirX: number;
  fleeDirZ: number;
  walkSpeed: number;
  runSpeed: number;
  temporary: boolean;
  hitCooldown: number;
}

const SHIRT_PALETTE = [
  '#38BDF8',
  '#ffd166',
  '#a8d8c9',
  '#ef9b86',
  '#c084fc',
  '#fb7185',
  '#34d399',
  '#f472b6',
  '#60a5fa',
  '#fbbf24',
] as const;

const CROSSFADE_SEC = 0.18;
const PED_RADIUS = 0.36;

function shortestAngleDiff(from: number, to: number): number {
  let diff = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export class PedestrianManager {
  public readonly group = new THREE.Group();
  private readonly agents: PedestrianAgent[] = [];
  private readonly baseScene: THREE.Object3D;
  private readonly idleClip: THREE.AnimationClip | undefined;
  private readonly walkClip: THREE.AnimationClip | undefined;
  private readonly runClip: THREE.AnimationClip | undefined;
  private readonly minYOffset: number;
  private tempCounter = 0;

  private constructor(
    baseScene: THREE.Object3D,
    animations: THREE.AnimationClip[],
    minYOffset: number,
  ) {
    this.group.name = 'Pedestrians';
    this.baseScene = baseScene;
    this.minYOffset = minYOffset;
    this.idleClip = animations.find((c) => c.name === 'Idle');
    this.walkClip = animations.find((c) => c.name === 'Walk');
    this.runClip = animations.find((c) => c.name === 'Run');

    this.spawnDistrictPedestrians();
  }

  public static async create(assets: AssetLoader): Promise<PedestrianManager> {
    const [entry, gltf] = await Promise.all([
      assets.getModelEntry('player'),
      assets.loadGltfById('player'),
    ]);
    return new PedestrianManager(gltf.scene, gltf.animations, entry.bounds.minY);
  }

  private createAgentMesh(shirtHex: string): {
    root: THREE.Object3D;
    mixer: THREE.AnimationMixer;
    actions: Map<PedAnim, THREE.AnimationAction>;
  } {
    const root = SkeletonUtils.clone(this.baseScene);
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        const cloned = mats.map((m) => {
          if (m instanceof THREE.MeshStandardMaterial && m.name.startsWith('Shirt')) {
            const c = m.clone();
            c.color.set(shirtHex);
            return c;
          }
          return m;
        });
        obj.material = Array.isArray(obj.material) ? cloned : cloned[0];
      }
    });

    const mixer = new THREE.AnimationMixer(root);
    const actions = new Map<PedAnim, THREE.AnimationAction>();
    const pairs: readonly [PedAnim, THREE.AnimationClip | undefined][] = [
      ['Idle', this.idleClip],
      ['Walk', this.walkClip],
      ['Run', this.runClip],
    ];
    for (const [name, clip] of pairs) {
      if (clip) {
        actions.set(name, mixer.clipAction(clip));
      }
    }
    return { root, mixer, actions };
  }

  private spawnAgent(opts: {
    id: string;
    x: number;
    z: number;
    yaw: number;
    shirtHex: string;
    waypoints: readonly { x: number; z: number }[];
    initialState: PedState;
    temporary: boolean;
  }): PedestrianAgent {
    const { root, mixer, actions } = this.createAgentMesh(opts.shirtHex);
    const y = getGroundHeight(opts.x, opts.z);
    root.position.set(opts.x, y - this.minYOffset, opts.z);
    root.rotation.y = opts.yaw;
    this.group.add(root);

    const startAnim: PedAnim =
      opts.initialState === 'flee' ? 'Run' : opts.initialState === 'idle' ? 'Idle' : 'Walk';
    const act = actions.get(startAnim) ?? actions.get('Idle');
    if (act) {
      act.time = Math.random() * Math.max(0.4, act.getClip().duration);
      act.play();
    }

    const agent: PedestrianAgent = {
      id: opts.id,
      root,
      mixer,
      actions,
      currentAnim: startAnim,
      state: opts.initialState,
      x: opts.x,
      y,
      z: opts.z,
      yaw: opts.yaw,
      waypoints: opts.waypoints,
      wpIdx: opts.waypoints.length > 1 ? 1 : 0,
      wpDir: 1,
      idlePauseTimer: opts.initialState === 'idle' ? 999 : 0,
      fleeTimer: opts.initialState === 'flee' ? 5.5 : 0,
      fleeDirX: Math.sin(opts.yaw),
      fleeDirZ: Math.cos(opts.yaw),
      walkSpeed: 1.4 + Math.random() * 0.45,
      runSpeed: 5.4 + Math.random() * 0.9,
      temporary: opts.temporary,
      hitCooldown: 0,
    };
    this.agents.push(agent);
    return agent;
  }

  private spawnDistrictPedestrians(): void {
    const odWest = (z: number): number => getOceanDriveCenterX(z) - OCEAN_DRIVE_HALF_WIDTH - 2.2;
    const odEast = (z: number): number => getOceanDriveCenterX(z) + OCEAN_DRIVE_HALF_WIDTH + 3.6;

    const specs: readonly {
      waypoints: readonly { x: number; z: number }[];
      idle?: boolean;
      yaw?: number;
    }[] = [
      // Ocean Drive West Sidewalk (near cafés & hotels)
      { waypoints: [{ x: odWest(88), z: 88 }, { x: odWest(42), z: 42 }] },
      { waypoints: [{ x: odWest(36), z: 36 }, { x: odWest(78), z: 78 }] },
      { waypoints: [{ x: odWest(-40), z: -40 }, { x: odWest(-86), z: -86 }] },
      { waypoints: [{ x: odWest(-90), z: -90 }, { x: odWest(-34), z: -34 }] },
      { waypoints: [{ x: odWest(-132), z: -132 }, { x: odWest(-175), z: -175 }] },
      { waypoints: [{ x: odWest(132), z: 132 }, { x: odWest(175), z: 175 }] },
      // Ocean Drive Promenade (East side)
      { waypoints: [{ x: odEast(76), z: 76 }, { x: odEast(24), z: 24 }] },
      { waypoints: [{ x: odEast(-24), z: -24 }, { x: odEast(-82), z: -82 }] },
      { waypoints: [{ x: odEast(125), z: 125 }, { x: odEast(175), z: 175 }] },
      { waypoints: [{ x: odEast(-125), z: -125 }, { x: odEast(-175), z: -175 }] },
      // Café terrace idlers (The Carlyle, Crescent, Colony, Ocean Plaza)
      { waypoints: [{ x: 24.6, z: 72 }], idle: true, yaw: Math.PI * 0.48 },
      { waypoints: [{ x: 25.0, z: 48 }], idle: true, yaw: Math.PI * 0.42 },
      { waypoints: [{ x: 24.8, z: -48 }], idle: true, yaw: Math.PI * 0.52 },
      { waypoints: [{ x: 24.5, z: -74 }], idle: true, yaw: Math.PI * 0.45 },
      // Beach Lifeguard Towers & Park Kiosks
      { waypoints: [{ x: 106.5, z: 4 }, { x: 106.5, z: -18 }] },
      { waypoints: [{ x: 106.5, z: -122 }], idle: true, yaw: Math.PI * 0.5 },
      { waypoints: [{ x: 106.5, z: 124 }], idle: true, yaw: Math.PI * 0.5 },
      { waypoints: [{ x: 59.5, z: 54 }], idle: true, yaw: -Math.PI * 0.4 },
      { waypoints: [{ x: 59.5, z: -54 }], idle: true, yaw: -Math.PI * 0.55 },
      // West Art Deco District sidewalks
      { waypoints: [{ x: -38.5, z: 18 }, { x: -38.5, z: 86 }] },
      { waypoints: [{ x: -38.5, z: -20 }, { x: -38.5, z: -88 }] },
      { waypoints: [{ x: -91.5, z: 22 }, { x: -91.5, z: 92 }] },
      { waypoints: [{ x: -91.5, z: -22 }, { x: -91.5, z: -92 }] },
      { waypoints: [{ x: -151.5, z: 24 }, { x: -151.5, z: 96 }] },
      { waypoints: [{ x: -151.5, z: -24 }, { x: -151.5, z: -96 }] },
      { waypoints: [{ x: -45, z: 8.5 }, { x: -125, z: 8.5 }] },
    ];

    specs.forEach((sp, idx) => {
      const start = sp.waypoints[0]!;
      const next = sp.waypoints[1] ?? start;
      const yaw =
        sp.yaw ?? Math.atan2(next.x - start.x, next.z - start.z);
      this.spawnAgent({
        id: `ped_${idx}`,
        x: start.x,
        z: start.z,
        yaw,
        shirtHex: SHIRT_PALETTE[idx % SHIRT_PALETTE.length]!,
        waypoints: sp.waypoints,
        initialState: sp.idle ? 'idle' : 'stroll',
        temporary: false,
      });
    });
  }

  /**
   * Spawns a panicked driver ejected during a carjacking who sprints away from the car.
   */
  public spawnPanickedDriver(
    x: number,
    z: number,
    awayYaw: number,
    collider: WorldCollider,
    shirtHex?: string,
  ): void {
    // Cap temporary panicked drivers so memory/draw calls stay bounded
    const temps = this.agents.filter((a) => a.temporary);
    if (temps.length >= 6) {
      const oldest = temps[0]!;
      this.removeAgent(oldest);
    }

    const resolved = collider.resolveHorizontalCircle(x, z, PED_RADIUS);
    const chosenShirt = shirtHex ?? SHIRT_PALETTE[this.tempCounter % SHIRT_PALETTE.length]!;
    const agent = this.spawnAgent({
      id: `ejected_${this.tempCounter++}`,
      x: resolved.x,
      z: resolved.z,
      yaw: awayYaw,
      shirtHex: chosenShirt,
      waypoints: [{ x: resolved.x, z: resolved.z }],
      initialState: 'flee',
      temporary: true,
    });
    agent.fleeTimer = 6.5;
    agent.fleeDirX = Math.sin(awayYaw);
    agent.fleeDirZ = Math.cos(awayYaw);
    agent.runSpeed = 6.2;
  }

  public getCount(): number {
    return this.agents.length;
  }

  public getClosestDistanceTo(x: number, z: number): number {
    let best = Infinity;
    for (const a of this.agents) {
      const d = Math.hypot(a.x - x, a.z - z);
      if (d < best) best = d;
    }
    return best;
  }

  /**
   * Resolves horizontal circle collisions between the on-foot player and pedestrians,
   * gently nudging overlapping pedestrians aside while keeping the player from clipping through.
   */
  public resolvePlayerCollision(
    x: number,
    z: number,
    radius: number,
    collider?: WorldCollider,
  ): { x: number; z: number } {
    let rx = x;
    let rz = z;
    const minDist = radius + PED_RADIUS;
    const minDistSq = minDist * minDist;

    for (let pass = 0; pass < 2; pass++) {
      for (const a of this.agents) {
        let dx = rx - a.x;
        let dz = rz - a.z;
        let distSq = dx * dx + dz * dz;
        if (distSq >= minDistSq) continue;

        let dist = Math.sqrt(distSq);
        let nx = 1;
        let nz = 0;
        if (dist > 1e-4) {
          nx = dx / dist;
          nz = dz / dist;
        } else {
          nx = -Math.sin(a.yaw);
          nz = -Math.cos(a.yaw);
        }

        const overlap = minDist - dist;
        // Gently nudge pedestrian aside first (respecting static walls/beach bounds)
        const pedPush = Math.min(0.24, overlap * 0.32);
        if (pedPush > 1e-4) {
          let nextPedX = Math.min(144, a.x - nx * pedPush);
          let nextPedZ = a.z - nz * pedPush;
          if (collider) {
            const pedResolved = collider.resolveHorizontalCircle(nextPedX, nextPedZ, PED_RADIUS);
            nextPedX = pedResolved.x;
            nextPedZ = pedResolved.z;
          }
          a.x = nextPedX;
          a.z = nextPedZ;
          a.y = getGroundHeight(a.x, a.z);
          a.root.position.set(a.x, a.y - this.minYOffset, a.z);
        }

        // Push player clear of the remaining overlap so they cannot walk through pedestrians
        dx = rx - a.x;
        dz = rz - a.z;
        distSq = dx * dx + dz * dz;
        if (distSq < minDistSq) {
          dist = Math.sqrt(distSq);
          if (dist > 1e-4) {
            nx = dx / dist;
            nz = dz / dist;
          }
          const remPush = minDist - dist;
          rx += nx * remPush;
          rz += nz * remPush;
        }
      }
    }

    return { x: rx, z: rz };
  }

  public update(
    dt: number,
    threats: readonly PedestrianThreat[],
    collider: WorldCollider,
    playerX: number,
    playerZ: number,
    onPedestrianHit?: (byPlayer: boolean) => void,
    isPlayerOnFoot = false,
  ): void {
    const clampedDt = Math.min(dt, 0.05);

    for (let i = this.agents.length - 1; i >= 0; i--) {
      const a = this.agents[i]!;
      if (a.hitCooldown > 0) a.hitCooldown -= clampedDt;

      // 1. Threat detection: fast approaching cars, sirens, and actual vehicle collisions
      for (const th of threats) {
        const vp = th.physics;
        const dx = a.x - vp.position.x;
        const dz = a.z - vp.position.z;
        const dist = Math.hypot(dx, dz);

        // Vehicle-pedestrian bump knockback
        if (dist < 1.55 && vp.totalSpeed > 3.2 && a.hitCooldown <= 0) {
          a.hitCooldown = 1.6;
          const pushLen = Math.max(0.1, dist);
          const nx = dx / pushLen;
          const nz = dz / pushLen;
          const pushed = collider.resolveHorizontalCircle(a.x + nx * 1.4, a.z + nz * 1.4, PED_RADIUS);
          a.x = pushed.x;
          a.z = pushed.z;
          this.triggerPerpendicularFlee(a, vp, 5.8);
          onPedestrianHit?.(th.isPlayerControlled);
          continue;
        }

        const panicRadius = th.isSirenActive ? 16.5 : 12.0;
        if (dist < panicRadius && (vp.totalSpeed > 5.0 || th.isSirenActive)) {
          // Check if vehicle is heading toward or passing close to pedestrian
          const vSpeed = Math.max(1.0, vp.totalSpeed);
          const approachDot =
            ((a.x - vp.position.x) * vp.velX + (a.z - vp.position.z) * vp.velZ) /
            (Math.max(0.5, dist) * vSpeed);
          if (approachDot > 0.25 || dist < 7.5 || th.isSirenActive) {
            this.triggerPerpendicularFlee(a, vp, 4.6);
          }
        }
      }

      // 2. State update
      let moveX = 0;
      let moveZ = 0;
      let speed = 0;
      let desiredAnim: PedAnim = 'Idle';

      if (a.state === 'flee') {
        a.fleeTimer -= clampedDt;
        moveX = a.fleeDirX;
        moveZ = a.fleeDirZ;
        speed = a.runSpeed;
        desiredAnim = 'Run';

        if (a.fleeTimer <= 0) {
          if (a.temporary) {
            const distPlayer = Math.hypot(a.x - playerX, a.z - playerZ);
            if (distPlayer > 35) {
              this.removeAgentAt(i);
              continue;
            }
            // Keep running away until clear of scene
            a.fleeTimer = 2.0;
          } else {
            a.state = a.waypoints.length > 1 ? 'stroll' : 'idle';
          }
        }
      } else if (a.state === 'stroll' && a.waypoints.length > 1) {
        const target = a.waypoints[a.wpIdx]!;
        const dx = target.x - a.x;
        const dz = target.z - a.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.75) {
          a.wpIdx += a.wpDir;
          if (a.wpIdx >= a.waypoints.length) {
            a.wpIdx = a.waypoints.length - 2;
            a.wpDir = -1;
          } else if (a.wpIdx < 0) {
            a.wpIdx = 1;
            a.wpDir = 1;
          }
        } else {
          moveX = dx / dist;
          moveZ = dz / dist;
          speed = a.walkSpeed;
          desiredAnim = 'Walk';
        }
      } else {
        desiredAnim = 'Idle';
      }

      if (speed > 0) {
        const desiredYaw = Math.atan2(moveX, moveZ);
        a.yaw += shortestAngleDiff(a.yaw, desiredYaw) * (1 - Math.exp(-10 * clampedDt));

        let nextX = a.x + moveX * speed * clampedDt;
        let nextZ = a.z + moveZ * speed * clampedDt;
        // Keep pedestrians out of deep ocean water
        if (nextX > 144) nextX = 144;

        const resolved = collider.resolveHorizontalCircle(nextX, nextZ, PED_RADIUS);
        if (resolved.collided && a.state === 'flee') {
          // Slide/deflect perpendicular flee vector around wall
          const bounceX = resolved.x - nextX;
          const bounceZ = resolved.z - nextZ;
          const bLen = Math.hypot(bounceX, bounceZ);
          if (bLen > 1e-4) {
            a.fleeDirX = (a.fleeDirX + (bounceX / bLen) * 1.4);
            a.fleeDirZ = (a.fleeDirZ + (bounceZ / bLen) * 1.4);
            const fLen = Math.max(1e-4, Math.hypot(a.fleeDirX, a.fleeDirZ));
            a.fleeDirX /= fLen;
            a.fleeDirZ /= fLen;
          }
        }
        a.x = resolved.x;
        a.z = resolved.z;

        // Prevent pedestrians from walking straight through a stationary on-foot player
        if (isPlayerOnFoot) {
          const pdx = a.x - playerX;
          const pdz = a.z - playerZ;
          const minPlayerDist = PED_RADIUS + 0.42;
          const pDistSq = pdx * pdx + pdz * pdz;
          if (pDistSq < minPlayerDist * minPlayerDist) {
            const pDist = Math.sqrt(pDistSq);
            const pnx = pDist > 1e-4 ? pdx / pDist : -moveX;
            const pnz = pDist > 1e-4 ? pdz / pDist : -moveZ;
            const push = minPlayerDist - pDist;
            const sep = collider.resolveHorizontalCircle(
              Math.min(144, a.x + pnx * push),
              a.z + pnz * push,
              PED_RADIUS,
            );
            a.x = sep.x;
            a.z = sep.z;
          }
        }
      }

      a.y = getGroundHeight(a.x, a.z);
      a.root.position.set(a.x, a.y - this.minYOffset, a.z);
      a.root.rotation.y = a.yaw;

      const distToPlayerSq = (a.x - playerX) * (a.x - playerX) + (a.z - playerZ) * (a.z - playerZ);
      a.root.visible = distToPlayerSq < 190 * 190;

      if (desiredAnim !== a.currentAnim) {
        this.crossfade(a, desiredAnim);
      }
      if (distToPlayerSq < 115 * 115) {
        a.mixer.update(clampedDt);
      }
    }
  }

  private triggerPerpendicularFlee(
    a: PedestrianAgent,
    vp: VehiclePhysics,
    duration: number,
  ): void {
    const speed = vp.totalSpeed;
    const vx = speed > 0.8 ? vp.velX / speed : Math.sin(vp.yaw);
    const vz = speed > 0.8 ? vp.velZ / speed : Math.cos(vp.yaw);

    // Perpendicular normals to vehicle trajectory
    const p1x = -vz;
    const p1z = vx;
    const dx = a.x - vp.position.x;
    const dz = a.z - vp.position.z;
    const side = dx * p1x + dz * p1z >= 0 ? 1 : -1;

    // Blend perpendicular dodge with away vector
    const awayLen = Math.max(0.2, Math.hypot(dx, dz));
    let fx = p1x * side * 0.82 + (dx / awayLen) * 0.35;
    let fz = p1z * side * 0.82 + (dz / awayLen) * 0.35;
    const fLen = Math.max(1e-4, Math.hypot(fx, fz));
    fx /= fLen;
    fz /= fLen;

    // Only overwrite direction if not already fleeing or direction shifted sharply
    if (a.state !== 'flee' || a.fleeTimer < duration * 0.7) {
      a.fleeDirX = fx;
      a.fleeDirZ = fz;
    }
    a.state = 'flee';
    a.fleeTimer = Math.max(a.fleeTimer, duration);
  }

  private crossfade(a: PedestrianAgent, next: PedAnim): void {
    const prevAct = a.actions.get(a.currentAnim);
    const nextAct = a.actions.get(next);
    if (!nextAct) return;
    if (prevAct) prevAct.fadeOut(CROSSFADE_SEC);
    nextAct.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).fadeIn(CROSSFADE_SEC).play();
    a.currentAnim = next;
  }

  private removeAgent(agent: PedestrianAgent): void {
    const idx = this.agents.indexOf(agent);
    if (idx !== -1) this.removeAgentAt(idx);
  }

  private removeAgentAt(idx: number): void {
    const agent = this.agents[idx];
    if (!agent) return;
    this.group.remove(agent.root);
    this.agents.splice(idx, 1);
  }
}
