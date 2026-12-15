import { FootPatrol, type PatrolFrame } from '../ai/FootPatrol';
import { Health } from '../gameplay/Combat';
import { ActionPose } from './ActionPose';
import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { type AssetLoader } from '../core/AssetLoader';
import { type CollisionWorld } from '../world/CollisionWorld';
import { getGroundHeight } from '../world/WorldLayout';
import { SUN_SHADOW_YAW } from '../world/SunShadow';
import { type VehiclePhysics } from '../vehicles/VehiclePhysics';

type PedestrianAnimation = 'Idle' | 'Walk' | 'Run';
type PedestrianState = 'stroll' | 'idle' | 'flee';

export interface PedestrianThreat {
  physics: VehiclePhysics;
  isSirenActive: boolean;
  isPlayerControlled: boolean;
}

/** Player gun state shared with the pedestrian flee state machine. */
export interface PlayerAlert {
  x: number;
  z: number;
  armed: boolean;
  aiming: boolean;
  firing: boolean;
}

interface RouteSpec {
  waypoints: readonly { x: number; z: number }[];
  idle?: boolean;
  yaw?: number;
}

const PED_RADIUS = 0.36;
const CROSSFADE = 0.18;
const DOWNED_HOLD_SECONDS = 2.1;
const DOWNED_FLICKER_SECONDS = 0.75;
const DOWNED_FLICKER_HZ = 16;
const SHIRTS = [
  '#ffd166',
  '#35e6d0',
  '#8fe0cc',
  '#efa6bd',
  '#6ea8d8',
  '#8a9a5b',
  '#d8b48a',
  '#f2c96b',
  '#58d6cf',
  '#9ad9c8',
  '#d89ab0',
  '#8cb8d6',
  '#a3b57a',
  '#c7b29a',
  '#a6cbb8',
  '#e2a0b2',
  '#5c8fb8',
  '#9aa86a',
  '#e8c05a',
  '#6fc3b8',
  '#bfae96',
  '#7fc8b0',
  '#d4a373',
  '#8fb8c9',
  '#e6b8a2',
  '#a8b57a',
] as const;

const ROUTES: readonly RouteSpec[] = [
  { waypoints: [{ x: 55.5, z: 92 }, { x: 55.5, z: 62 }] },
  { waypoints: [{ x: 55.5, z: 74 }, { x: 55.5, z: 100 }] },
  { waypoints: [{ x: 46.2, z: 83.5 }, { x: 67.5, z: 83.5 }] },
  { waypoints: [{ x: 46.0, z: 46 }, { x: 46.0, z: 12 }] },
  { waypoints: [{ x: 64.5, z: 42 }, { x: 64.5, z: 14 }] },
  { waypoints: [{ x: 64.5, z: -14 }, { x: 64.5, z: -42 }] },
  { waypoints: [{ x: 55.5, z: -40 }, { x: 55.5, z: -90 }] },
  { waypoints: [{ x: 55.5, z: -124 }, { x: 55.5, z: -176 }] },
  { waypoints: [{ x: 86, z: 86 }, { x: 96, z: 70 }] },
  { waypoints: [{ x: 92, z: 100 }, { x: 84, z: 92 }] },
  { waypoints: [{ x: 104, z: 116 }, { x: 110, z: 104 }] },
  { waypoints: [{ x: 80, z: 40 }, { x: 92, z: 48 }] },
  { waypoints: [{ x: 90, z: -20 }, { x: 100, z: -60 }] },
  { waypoints: [{ x: 80, z: -110 }, { x: 92, z: -140 }] },
  { waypoints: [{ x: 92, z: 60 }, { x: 96, z: 48 }] },
  { waypoints: [{ x: 64.5, z: 48 }, { x: 64.5, z: 66 }] },
  { waypoints: [{ x: -142, z: -80 }, { x: -142, z: -20 }] },
  { waypoints: [{ x: -82, z: 20 }, { x: -82, z: 80 }] },
  { waypoints: [{ x: 8, z: 32 }, { x: 32, z: 8 }] },
  { waypoints: [{ x: -32, z: -8 }, { x: -8, z: -32 }] },
  { waypoints: [{ x: -142, z: 115 }, { x: -142, z: 168 }] },
  { waypoints: [{ x: 96, z: -155 }, { x: 108, z: -185 }] },
  { waypoints: [{ x: -82, z: -120 }, { x: -82, z: -170 }] },
  { waypoints: [{ x: 24, z: 60 }], idle: true, yaw: -1.2 },
  { waypoints: [{ x: 24, z: 48 }], idle: true, yaw: -1.05 },
  { waypoints: [{ x: 100, z: 60 }, { x: 106, z: 30 }] },
];

const PATROL_ROUTES: RouteSpec[] = [
  { waypoints: [{ x: 55.5, z: 87 }, { x: 55.5, z: 43 }] },
  { waypoints: [{ x: 24, z: -32 }, { x: 24, z: -94 }] },
  { waypoints: [{ x: -82, z: 62 }, { x: -82, z: 22 }] },
  { waypoints: [{ x: -142, z: -54 }, { x: -142, z: -94 }] },
];

interface PedestrianAgent {
  officer: FootPatrol | null;
  downTime: number;
  health: Health;
  pose: ActionPose;
  fall: number;
  root: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  actions: Map<PedestrianAnimation, THREE.AnimationAction>;
  currentAnimation: PedestrianAnimation;
  state: PedestrianState;
  x: number;
  y: number;
  z: number;
  yaw: number;
  waypoints: readonly { x: number; z: number }[];
  waypointIndex: number;
  wayDirection: 1 | -1;
  idleTimer: number;
  fleeTimer: number;
  fleeX: number;
  fleeZ: number;
  walkSpeed: number;
  runSpeed: number;
  hitCooldown: number;
  avoidSign: 1 | -1;
  stuckTimer: number;
  stuckCount: number;
  detourTimer: number;
  detourX: number;
  detourZ: number;
}

function shortestAngleDifference(from: number, to: number): number {
  let difference = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (difference < -Math.PI) difference += Math.PI * 2;
  return difference;
}

function createShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  if (context) {
    const gradient = context.createRadialGradient(64, 64, 4, 64, 64, 62);
    gradient.addColorStop(0, 'rgba(4, 7, 11, 0.82)');
    gradient.addColorStop(0.52, 'rgba(4, 7, 11, 0.42)');
    gradient.addColorStop(1, 'rgba(4, 7, 11, 0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class PedestrianManager {
  public readonly group = new THREE.Group();

  private readonly agents: PedestrianAgent[] = [];
  private readonly shadowMesh: THREE.InstancedMesh;
  private readonly shadowDummy = new THREE.Object3D();
  private readonly minYOffset: number;

  private constructor(
    agents: PedestrianAgent[],
    shadowMesh: THREE.InstancedMesh,
    minYOffset: number,
  ) {
    this.group.name = 'Pedestrians';
    this.agents = agents;
    this.shadowMesh = shadowMesh;
    this.minYOffset = minYOffset;
    for (const agent of agents) this.group.add(agent.root);
    this.group.add(shadowMesh);
  }

  public static async create(assets: AssetLoader): Promise<PedestrianManager> {
    const [entry, gltf] = await Promise.all([
      assets.getModelEntry('player'),
      assets.loadGltfById('player'),
    ]);
    const idleClip = gltf.animations.find((clip) => clip.name === 'Idle');
    const walkClip = gltf.animations.find((clip) => clip.name === 'Walk');
    const runClip = gltf.animations.find((clip) => clip.name === 'Run');
    const agents: PedestrianAgent[] = [];

    [...ROUTES, ...PATROL_ROUTES].forEach((route, index) => {
      const patrol = index >= ROUTES.length;
      const start = route.waypoints[0]!;
      const next = route.waypoints[1] ?? start;
      const yaw = route.yaw ?? Math.atan2(next.x - start.x, next.z - start.z);
      const root = cloneSkeleton(gltf.scene);
      root.name = patrol ? `Patrol_${index}` : `Pedestrian_${index}`;
      root.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        object.castShadow = true;
        object.receiveShadow = true;
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        const tinted = materials.map((material) => {
          if (material instanceof THREE.MeshStandardMaterial && material.name.startsWith('Shirt')) {
            const clone = material.clone();
            clone.color.set(patrol ? 0x173354 : SHIRTS[index % SHIRTS.length]!);
            clone.roughness = 0.74;
            return assets.trackMaterial(clone);
          }
          return material;
        });
        object.material = Array.isArray(object.material) ? tinted : tinted[0]!;
      });
      const y = getGroundHeight(start.x, start.z);
      root.position.set(start.x, y - entry.bounds.minY, start.z);
      root.rotation.y = yaw;

      const mixer = new THREE.AnimationMixer(root);
      const actions = new Map<PedestrianAnimation, THREE.AnimationAction>();
      for (const [name, clip] of [
        ['Idle', idleClip],
        ['Walk', walkClip],
        ['Run', runClip],
      ] as const) {
        if (clip) actions.set(name, mixer.clipAction(clip));
      }
      const state: PedestrianState = route.idle ? 'idle' : 'stroll';
      const startAnimation: PedestrianAnimation =
        state === 'idle' ? 'Idle' : 'Walk';
      const action = actions.get(startAnimation) ?? actions.get('Idle');
      if (action) {
        action.time = Math.random() * Math.max(0.4, action.getClip().duration);
        action.play();
      }

      agents.push({
        health: new Health(),
        officer: patrol ? new FootPatrol(root) : null,
        downTime: 0,
        pose: new ActionPose(root, patrol),
        fall: 0,
        root,
        mixer,
        actions,
        currentAnimation: startAnimation,
        state,
        x: start.x,
        y,
        z: start.z,
        yaw,
        waypoints: route.waypoints,
        waypointIndex: route.waypoints.length > 1 ? 1 : 0,
        wayDirection: 1,
        idleTimer: route.idle ? 999 : 0,
        fleeTimer: 0,
        fleeX: Math.sin(yaw),
        fleeZ: Math.cos(yaw),
        walkSpeed: 1.35 + Math.random() * 0.5,
        runSpeed: 5.2 + Math.random() * 1.0,
        hitCooldown: 0,
        avoidSign: index % 2 === 0 ? 1 : -1,
        stuckTimer: 0,
        stuckCount: 0,
        detourTimer: 0,
        detourX: Math.sin(yaw),
        detourZ: Math.cos(yaw),
      });
    });

    const shadowGeometry = new THREE.PlaneGeometry(.72, 1.08);
    shadowGeometry.rotateX(-Math.PI / 2);
    const shadowMaterial = assets.trackMaterial(
      new THREE.MeshBasicMaterial({
        map: createShadowTexture(),
        opacity: .48,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
      }),
    );
    const shadowMesh = new THREE.InstancedMesh(shadowGeometry, shadowMaterial, agents.length);
    shadowMesh.frustumCulled = false;
    shadowMesh.renderOrder = 2;

    const manager = new PedestrianManager(
      agents,
      shadowMesh,
      entry.bounds.minY,
    );
    manager.update(0, [], undefined, 0, 0, manager.trafficSource, false);
    return manager;
  }

  private readonly trafficSource = new Health();

  *liveTargets() {
    for (const agent of this.agents) if (agent.health.points) yield agent;
  }

  get officers() {
    return this.agents.filter(a => a.officer && a.health.points);
  }

  bindDamage(player: Health, focus: () => THREE.Vector3,
    report: (officer: boolean) => void, drop: (x: number, z: number) => void) {
    for (const agent of this.agents) {
      agent.health.onDamage = (event, fresh) => {
        if (event.source === player) {
          agent.officer?.alert(focus());
          if (fresh) report(!!agent.officer);
        }
        // Injured civilians panic and run, through the normal flee state.
        if (!agent.officer && event.target.points) {
          const threat = focus();
          this.triggerFleeFromPoint(agent, threat.x, threat.z, 5.0);
        }
        if (!event.target.points) drop(agent.x, agent.z);
      };
    }
  }

  public getCount(): number {
    return this.agents.length;
  }

  public getStuckCount(): number {
    let stuck = 0;
    for (const agent of this.liveTargets()) {
      if (agent.state === 'stroll' && agent.stuckTimer > 0.5) stuck++;
    }
    return stuck;
  }

  public getFleeCount(): number {
    let fleeing = 0;
    for (const agent of this.liveTargets()) {
      if (agent.state === 'flee') fleeing++;
    }
    return fleeing;
  }



  public getAgentPositions(): Array<{ x: number; z: number; state: PedestrianState; stuckTimer: number }> {
    return this.agents.map((a) => ({ x: a.x, z: a.z, state: a.state, stuckTimer: a.stuckTimer }));
  }

  public getClosestDistanceTo(x: number, z: number): number {
    let best = Infinity;
    for (const agent of this.liveTargets()) {
      best = Math.min(best, Math.hypot(agent.x - x, agent.z - z));
    }
    return best;
  }

  public resolvePlayerCollision(
    x: number,
    z: number,
    radius: number,
    collision?: CollisionWorld,
  ): { x: number; z: number } {
    let resolvedX = x;
    let resolvedZ = z;
    const minimumDistance = radius + PED_RADIUS;
    const minimumSq = minimumDistance * minimumDistance;

    for (let pass = 0; pass < 2; pass++) {
      for (const agent of this.liveTargets()) {
        let dx = resolvedX - agent.x;
        let dz = resolvedZ - agent.z;
        let distanceSq = dx * dx + dz * dz;
        if (distanceSq >= minimumSq) continue;
        let distance = Math.sqrt(distanceSq);
        let normalX = 1;
        let normalZ = 0;
        if (distance > 1e-4) {
          normalX = dx / distance;
          normalZ = dz / distance;
        }
        const overlap = minimumDistance - distance;
        const pedestrianPush = Math.min(0.24, overlap * 0.32);
        if (pedestrianPush > 1e-4) {
          let nextX = Math.min(117, agent.x - normalX * pedestrianPush);
          let nextZ = agent.z - normalZ * pedestrianPush;
          if (collision) {
            const result = collision.resolveHorizontalCircle(nextX, nextZ, PED_RADIUS);
            nextX = result.x;
            nextZ = result.z;
          }
          agent.x = nextX;
          agent.z = nextZ;
          agent.y = getGroundHeight(agent.x, agent.z);
          agent.root.position.set(agent.x, agent.y - this.minYOffset, agent.z);
        }

        dx = resolvedX - agent.x;
        dz = resolvedZ - agent.z;
        distanceSq = dx * dx + dz * dz;
        if (distanceSq < minimumSq) {
          distance = Math.sqrt(distanceSq);
          if (distance > 1e-4) {
            normalX = dx / distance;
            normalZ = dz / distance;
          }
          const push = minimumDistance - distance;
          resolvedX += normalX * push;
          resolvedZ += normalZ * push;
        }
      }
    }
    return { x: resolvedX, z: resolvedZ };
  }

  private replenish(agent: PedestrianAgent, frame: PatrolFrame) {
    // Both the old body and the new spawn must be outside the view.
    frame.camera.updateMatrixWorld();
    const unseen = (x: number, z: number) => {
      const distance = Math.hypot(x - frame.focus.x, z - frame.focus.z);
      if (distance < 16) return false;
      if (distance > 115) return true;
      const p = new THREE.Vector3(x, getGroundHeight(x, z) + .9, z).project(frame.camera);
      return p.z > 1 || Math.abs(p.x) > 1.2 || Math.abs(p.y) > 1.2;
    };
    if (!unseen(agent.x, agent.z)) return false;
    const index = agent.waypoints.findIndex(p => unseen(p.x, p.z));
    if (index < 0) return false;
    const start = agent.waypoints[index]!;
    agent.x = start.x;
    agent.z = start.z;
    agent.y = getGroundHeight(agent.x, agent.z);
    agent.wayDirection = index === 0 ? 1 : -1;
    agent.waypointIndex = agent.waypoints.length > 1 ? index + agent.wayDirection : 0;
    agent.state = agent.waypoints.length > 1 ? 'stroll' : 'idle';
    agent.fall = agent.downTime = agent.detourTimer = agent.stuckTimer = agent.stuckCount = agent.hitCooldown = 0;
    agent.health.reset();
    agent.officer?.reset();
    agent.pose.restore();
    agent.root.rotation.set(0, agent.yaw, 0);
    agent.root.position.set(agent.x, agent.y - this.minYOffset, agent.z);
    agent.root.visible = false;
    return true;
  }

  public update(
    dt: number,
    threats: readonly PedestrianThreat[],
    collision: CollisionWorld | undefined,
    playerX: number,
    playerZ: number,
    playerHealth: Health,
    playerOnFoot: boolean,
    frame?: PatrolFrame,
    playerAlert?: PlayerAlert,
  ): void {
    const step = Math.min(dt, 0.05);

    for (const agent of this.agents) {
      agent.health.tick(step);
      if (!agent.health.points) {
        agent.downTime += step;
        if (frame && agent.downTime >= 12 && this.replenish(agent, frame)) continue;
        if (agent.downTime >= DOWNED_HOLD_SECONDS + DOWNED_FLICKER_SECONDS) {
          agent.root.visible = false;
          continue;
        }
        agent.fall = Math.min(1, agent.fall + step * 2);
        agent.pose.restore();
        agent.pose.apply(0, agent.fall);
        agent.root.rotation.set(-1.54 * agent.fall, agent.yaw, 0, 'YXZ');
        agent.root.position.y = agent.y - this.minYOffset + .2 * agent.fall;
        const blinking = agent.downTime < DOWNED_HOLD_SECONDS ||
          Math.floor((agent.downTime - DOWNED_HOLD_SECONDS) * DOWNED_FLICKER_HZ) % 2 === 0;
        agent.root.visible = blinking && Math.hypot(agent.x - playerX, agent.z - playerZ) < 115;
        continue;
      }
      if (agent.hitCooldown > 0) agent.hitCooldown -= step;

      for (const threat of threats) {
        const physics = threat.physics;
        const dx = agent.x - physics.position.x;
        const dz = agent.z - physics.position.z;
        const distance = Math.hypot(dx, dz);
        if (distance < 1.55 && physics.totalSpeed > 3.2 && agent.hitCooldown <= 0) {
          agent.hitCooldown = 1.6;
          if (collision) {
            const result = collision.resolveHorizontalCircle(
              agent.x + (dx / Math.max(0.1, distance)) * 1.4,
              agent.z + (dz / Math.max(0.1, distance)) * 1.4,
              PED_RADIUS,
            );
            agent.x = result.x;
            agent.z = result.z;
          }
          if (!agent.officer) this.triggerFlee(agent, physics, 5.8);
          agent.health.receive({
            source: threat.isPlayerControlled ? playerHealth : this.trafficSource,
            target: agent.health,
            amount: physics.totalSpeed * 10,
          });
          break;
        }
        if (agent.officer) continue;
        const panicRadius = threat.isSirenActive ? 16.5 : 12;
        if (distance < panicRadius && (physics.totalSpeed > 5 || threat.isSirenActive)) {
          const speed = Math.max(1, physics.totalSpeed);
          const approach =
            ((agent.x - physics.position.x) * physics.velX +
              (agent.z - physics.position.z) * physics.velZ) /
            (Math.max(0.5, distance) * speed);
          if (approach > 0.25 || distance < 7.5 || threat.isSirenActive) {
            this.triggerFlee(agent, physics, 4.6);
          }
        }
      }

      // Guns: equipping, aiming or firing clears the street. The flee timer keeps
      // the reaction alive for several seconds instead of one visual frame.
      if (playerAlert && !agent.officer) {
        const radius = playerAlert.firing ? 28 : playerAlert.aiming ? 18 : playerAlert.armed ? 11 : 0;
        if (radius > 0) {
          const dx = agent.x - playerAlert.x;
          const dz = agent.z - playerAlert.z;
          if (dx * dx + dz * dz < radius * radius) {
            this.triggerFleeFromPoint(agent, playerAlert.x, playerAlert.z,
              playerAlert.firing ? 6.5 : 4.6);
          }
        }
      }

      if (!agent.health.points) {
        agent.root.position.set(agent.x, agent.y - this.minYOffset, agent.z);
        continue;
      }

      let moveX = 0;
      let moveZ = 0;
      let speed = 0;
      let desiredAnimation: PedestrianAnimation = 'Idle';

      const pursuit = frame && collision
        ? agent.officer?.update(step, agent.root.position, frame, collision, agent.health, playerHealth)
        : undefined;
      if (pursuit && agent.detourTimer <= 0) {
        const dx = pursuit.x - agent.x;
        const dz = pursuit.z - agent.z;
        const distance = Math.hypot(dx, dz);
        if (distance > (agent.officer?.holding ? 2.3 : agent.officer?.aiming ? 5 : 1.1)) {
          moveX = dx / distance;
          moveZ = dz / distance;
          speed = agent.runSpeed;
          desiredAnimation = 'Run';
        } else {
          agent.yaw = Math.atan2(dx, dz);
        }
      } else if (agent.state === 'flee') {
        agent.fleeTimer -= step;
        moveX = agent.fleeX;
        moveZ = agent.fleeZ;
        speed = agent.runSpeed;
        desiredAnimation = 'Run';
        if (agent.fleeTimer <= 0) {
          agent.state = agent.waypoints.length > 1 ? 'stroll' : 'idle';
          agent.stuckTimer = 0;
          agent.detourTimer = 0;
        }
      } else if (agent.detourTimer > 0) {
        agent.detourTimer -= step;
        moveX = agent.detourX;
        moveZ = agent.detourZ;
        speed = agent.walkSpeed;
        desiredAnimation = 'Walk';
      } else if (agent.state === 'stroll' && agent.waypoints.length > 1) {
        const target = agent.waypoints[agent.waypointIndex]!;
        const dx = target.x - agent.x;
        const dz = target.z - agent.z;
        const distance = Math.hypot(dx, dz);
        if (distance < 0.75) {
          agent.waypointIndex += agent.wayDirection;
          if (agent.waypointIndex >= agent.waypoints.length) {
            agent.waypointIndex = agent.waypoints.length - 2;
            agent.wayDirection = -1;
          } else if (agent.waypointIndex < 0) {
            agent.waypointIndex = 1;
            agent.wayDirection = 1;
          }
        } else {
          moveX = dx / distance;
          moveZ = dz / distance;
          speed = agent.walkSpeed;
          desiredAnimation = 'Walk';
        }
      }

      if (speed > 0) {
        const social = this.steerAroundAgents(agent, moveX, moveZ);
        moveX = social.x;
        moveZ = social.z;
        if (collision) {
          const steered = collision.steerAroundObstacles(
            agent.x,
            agent.z,
            moveX,
            moveZ,
            PED_RADIUS,
            agent.avoidSign,
          );
          moveX = steered.x;
          moveZ = steered.z;
        }
        const desiredYaw = Math.atan2(moveX, moveZ);
        agent.yaw += shortestAngleDifference(agent.yaw, desiredYaw) * (1 - Math.exp(-10 * step));
        const prevX = agent.x;
        const prevZ = agent.z;
        let nextX = agent.x + moveX * speed * step;
        let nextZ = agent.z + moveZ * speed * step;
        nextX = Math.min(117, nextX);
        let hitObstacle = false;
        if (collision) {
          const result = collision.resolveHorizontalCircle(nextX, nextZ, PED_RADIUS);
          nextX = result.x;
          nextZ = result.z;
          hitObstacle = result.collided;
        }
        if (playerOnFoot) {
          const dx = nextX - playerX;
          const dz = nextZ - playerZ;
          const minimum = PED_RADIUS + 0.42;
          const distanceSq = dx * dx + dz * dz;
          if (distanceSq < minimum * minimum) {
            const distance = Math.max(1e-4, Math.sqrt(distanceSq));
            const push = minimum - distance;
            nextX += (dx / distance) * push;
            nextZ += (dz / distance) * push;
          }
        }
        agent.x = nextX;
        agent.z = nextZ;

        const moved = Math.hypot(agent.x - prevX, agent.z - prevZ);
        if (moved < speed * step * 0.3 || hitObstacle) {
          agent.stuckTimer += step;
          if (agent.stuckTimer > 0.85) {
            agent.stuckTimer = 0;
            agent.stuckCount = Math.min(6, agent.stuckCount + 1);
            agent.avoidSign = agent.avoidSign === 1 ? -1 : 1;
            const sideAngle = agent.stuckCount >= 4
              ? Math.atan2(-moveX, -moveZ) + (Math.random() - 0.5) * 0.5
              : Math.atan2(moveX, moveZ) + agent.avoidSign * (agent.stuckCount >= 2 ? 1.65 : 1.15);
            if (agent.state === 'flee') {
              agent.fleeX = Math.sin(sideAngle);
              agent.fleeZ = Math.cos(sideAngle);
            } else {
              agent.detourX = Math.sin(sideAngle);
              agent.detourZ = Math.cos(sideAngle);
              agent.detourTimer = agent.stuckCount >= 2 ? 1.9 : 1.1;
              if (agent.waypoints.length > 1) {
                agent.waypointIndex += agent.wayDirection;
                if (agent.waypointIndex >= agent.waypoints.length) {
                  agent.waypointIndex = agent.waypoints.length - 2;
                  agent.wayDirection = -1;
                } else if (agent.waypointIndex < 0) {
                  agent.waypointIndex = 1;
                  agent.wayDirection = 1;
                }
              }
            }
          }
        } else {
          agent.stuckTimer = Math.max(0, agent.stuckTimer - step * 1.5);
          agent.stuckCount = Math.max(0, agent.stuckCount - step * 0.9);
        }
      } else {
        // Stationary idle/aiming agents still resolve dynamic cars and player pushout.
        let nextX = Math.min(117, agent.x);
        let nextZ = agent.z;
        if (collision) {
          const result = collision.resolveHorizontalCircle(nextX, nextZ, PED_RADIUS);
          nextX = result.x;
          nextZ = result.z;
        }
        if (playerOnFoot) {
          const dx = nextX - playerX;
          const dz = nextZ - playerZ;
          const minimum = PED_RADIUS + 0.42;
          const distanceSq = dx * dx + dz * dz;
          if (distanceSq < minimum * minimum) {
            const distance = Math.max(1e-4, Math.sqrt(distanceSq));
            const push = minimum - distance;
            nextX += (dx / distance) * push;
            nextZ += (dz / distance) * push;
          }
        }
        agent.x = nextX;
        agent.z = nextZ;
      }

      agent.y = getGroundHeight(agent.x, agent.z);
      agent.root.position.set(agent.x, agent.y - this.minYOffset, agent.z);
      agent.root.rotation.y = agent.yaw;

      if (desiredAnimation !== agent.currentAnimation) {
        this.crossfade(agent, desiredAnimation);
      }
      const distSq = (agent.x - playerX) ** 2 + (agent.z - playerZ) ** 2;
      const visible = distSq < 115 * 115;
      agent.root.visible = visible;
      if (visible) {
        agent.pose.restore();
        agent.mixer.update(step);
        if (agent.officer || agent.health.reaction) {
          agent.pose.apply(agent.health.reaction, 0, 0, 0, agent.officer?.recoil, agent.officer?.aiming ? 'pistol' : 'fists');
        }
      }
    }

    const hiddenMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
    this.agents.forEach((agent, index) => {
      if (!agent.root.visible) {
        this.shadowMesh.setMatrixAt(index, hiddenMatrix);
        return;
      }
      this.shadowDummy.position.set(agent.x, agent.y + 0.024, agent.z);
      this.shadowDummy.rotation.set(0, SUN_SHADOW_YAW, 0);
      this.shadowDummy.scale.set(1.18, 1, 1.18);
      this.shadowDummy.updateMatrix();
      this.shadowMesh.setMatrixAt(index, this.shadowDummy.matrix);
    });
    this.shadowMesh.instanceMatrix.needsUpdate = true;

    // Four-pass NPC separation with generous personal space so officers and
    // civilians never stack or pass through each other.
    for (let pass = 0; pass < 4; pass++) {
      for (let i = 0; i < this.agents.length; i++) {
        const a = this.agents[i]!;
        if (!a.health.points) continue;
        for (let j = i + 1; j < this.agents.length; j++) {
          const b = this.agents[j]!;
          if (!b.health.points) continue;
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          const minimum = a.officer || b.officer ? 0.94 : 0.84;
          const distanceSq = dx * dx + dz * dz;
          if (distanceSq >= minimum * minimum) continue;
          let nx = a.avoidSign;
          let nz = 0;
          let distance = 0;
          if (distanceSq > 1e-6) {
            distance = Math.sqrt(distanceSq);
            nx = dx / distance;
            nz = dz / distance;
          }
          const push = minimum - distance;
          const aShare = a.officer && !b.officer ? 0.25 : b.officer && !a.officer ? 0.75 : 0.5;
          const bShare = 1 - aShare;
          a.x = Math.min(117, a.x - nx * push * aShare);
          a.z -= nz * push * aShare;
          b.x = Math.min(117, b.x + nx * push * bShare);
          b.z += nz * push * bShare;
          if (collision) {
            const ra = collision.resolveHorizontalCircle(a.x, a.z, PED_RADIUS);
            a.x = ra.x;
            a.z = ra.z;
            const rb = collision.resolveHorizontalCircle(b.x, b.z, PED_RADIUS);
            b.x = rb.x;
            b.z = rb.z;
          }
        }
      }
    }
    for (const agent of this.agents) {
      if (!agent.health.points) continue;
      agent.y = getGroundHeight(agent.x, agent.z);
      agent.root.position.set(agent.x, agent.y - this.minYOffset, agent.z);
    }
  }

  private steerAroundAgents(
    agent: PedestrianAgent,
    moveX: number,
    moveZ: number,
  ): { x: number; z: number } {
    const length = Math.hypot(moveX, moveZ);
    if (length < 1e-4) return { x: moveX, z: moveZ };
    const forwardX = moveX / length;
    const forwardZ = moveZ / length;
    const officer = Boolean(agent.officer);
    const lookAhead = officer ? 3.2 : 2.6;
    const clearance = officer ? 1.05 : 0.9;
    let steerX = 0;
    let steerZ = 0;
    for (const other of this.agents) {
      if (other === agent || !other.health.points) continue;
      const dx = other.x - agent.x;
      const dz = other.z - agent.z;
      const forward = dx * forwardX + dz * forwardZ;
      if (forward <= -0.1 || forward >= lookAhead) continue;
      const lateral = dx * -forwardZ + dz * forwardX;
      if (Math.abs(lateral) >= clearance) continue;
      const side = Math.abs(lateral) > 0.08 ? (lateral >= 0 ? -1 : 1) : agent.avoidSign;
      const urgency = (lookAhead - Math.max(0, forward)) / lookAhead;
      const boost = forward < 1.4 ? 1.65 : 1.0;
      steerX += -forwardZ * side * urgency * boost;
      steerZ += forwardX * side * urgency * boost;
    }
    if (Math.abs(steerX) + Math.abs(steerZ) < 1e-4) {
      return { x: moveX, z: moveZ };
    }
    const x = moveX + steerX * 1.45;
    const z = moveZ + steerZ * 1.45;
    const resultLength = Math.max(1e-4, Math.hypot(x, z));
    return { x: x / resultLength, z: z / resultLength };
  }

  private triggerFleeFromPoint(agent: PedestrianAgent, x: number, z: number, duration: number): void {
    const dx = agent.x - x;
    const dz = agent.z - z;
    const away = Math.atan2(dx, dz);
    const sideAngle = away + agent.avoidSign * 0.42;
    if (agent.state !== 'flee' || agent.fleeTimer < duration * 0.7) {
      agent.fleeX = Math.sin(sideAngle);
      agent.fleeZ = Math.cos(sideAngle);
    }
    agent.state = 'flee';
    agent.fleeTimer = Math.max(agent.fleeTimer, duration);
  }

  private triggerFlee(agent: PedestrianAgent, physics: VehiclePhysics, duration: number): void {
    const speed = physics.totalSpeed;
    const velocityX = speed > 0.8 ? physics.velX / speed : Math.sin(physics.yaw);
    const velocityZ = speed > 0.8 ? physics.velZ / speed : Math.cos(physics.yaw);
    const perpendicularX = -velocityZ;
    const perpendicularZ = velocityX;
    const dx = agent.x - physics.position.x;
    const dz = agent.z - physics.position.z;
    const side = dx * perpendicularX + dz * perpendicularZ >= 0 ? 1 : -1;
    const awayLength = Math.max(0.2, Math.hypot(dx, dz));
    let fleeX = perpendicularX * side * 0.82 + (dx / awayLength) * 0.35;
    let fleeZ = perpendicularZ * side * 0.82 + (dz / awayLength) * 0.35;
    const length = Math.max(1e-4, Math.hypot(fleeX, fleeZ));
    fleeX /= length;
    fleeZ /= length;
    if (agent.state !== 'flee' || agent.fleeTimer < duration * 0.7) {
      agent.fleeX = fleeX;
      agent.fleeZ = fleeZ;
    }
    agent.state = 'flee';
    agent.fleeTimer = Math.max(agent.fleeTimer, duration);
  }

  private crossfade(agent: PedestrianAgent, next: PedestrianAnimation): void {
    const previous = agent.actions.get(agent.currentAnimation);
    const action = agent.actions.get(next);
    if (!action) return;
    if (previous) previous.fadeOut(CROSSFADE);
    action.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).fadeIn(CROSSFADE).play();
    agent.currentAnimation = next;
  }
}
