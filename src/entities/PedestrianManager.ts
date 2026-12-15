import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { type AssetLoader } from '../core/AssetLoader';
import { type CollisionWorld } from '../world/CollisionWorld';
import { getGroundHeight } from '../world/WorldLayout';
import { type VehiclePhysics } from '../vehicles/VehiclePhysics';

type PedestrianAnimation = 'Idle' | 'Walk' | 'Run';
type PedestrianState = 'stroll' | 'idle' | 'flee';

export interface PedestrianThreat {
  physics: VehiclePhysics;
  isSirenActive: boolean;
  isPlayerControlled: boolean;
}

interface RouteSpec {
  waypoints: readonly { x: number; z: number }[];
  idle?: boolean;
  yaw?: number;
}

const PED_RADIUS = 0.36;
const CROSSFADE = 0.18;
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
  { waypoints: [{ x: 54, z: 92 }, { x: 54, z: 64 }] },
  { waypoints: [{ x: 58, z: 76 }, { x: 58, z: 104 }] },
  { waypoints: [{ x: 50, z: 84 }, { x: 66, z: 84 }] },
  { waypoints: [{ x: 52, z: 40 }, { x: 52, z: 10 }] },
  { waypoints: [{ x: 64, z: 20 }, { x: 64, z: -15 }] },
  { waypoints: [{ x: 60, z: -30 }, { x: 60, z: -5 }] },
  { waypoints: [{ x: 62, z: -40 }, { x: 62, z: -90 }] },
  { waypoints: [{ x: 58, z: -120 }, { x: 68, z: -170 }] },
  { waypoints: [{ x: 86, z: 86 }, { x: 96, z: 70 }] },
  { waypoints: [{ x: 92, z: 100 }, { x: 84, z: 92 }] },
  { waypoints: [{ x: 104, z: 116 }, { x: 110, z: 104 }] },
  { waypoints: [{ x: 80, z: 40 }, { x: 90, z: 50 }] },
  { waypoints: [{ x: 90, z: -20 }, { x: 100, z: -60 }] },
  { waypoints: [{ x: 80, z: -110 }, { x: 92, z: -140 }] },
  { waypoints: [{ x: 87, z: 60 }, { x: 90, z: 52 }] },
  { waypoints: [{ x: 63, z: 54 }, { x: 61, z: 61 }] },
  { waypoints: [{ x: -142, z: -80 }, { x: -142, z: -20 }] },
  { waypoints: [{ x: -82, z: 20 }, { x: -82, z: 80 }] },
  { waypoints: [{ x: 8, z: 32 }, { x: 32, z: 8 }] },
  { waypoints: [{ x: -32, z: -8 }, { x: -8, z: -32 }] },
  { waypoints: [{ x: -142, z: 115 }, { x: -142, z: 168 }] },
  { waypoints: [{ x: 96, z: -155 }, { x: 108, z: -185 }] },
  { waypoints: [{ x: -82, z: -120 }, { x: -82, z: -170 }] },
  { waypoints: [{ x: 24, z: 60 }], idle: true, yaw: -1.2 },
  { waypoints: [{ x: 24, z: 48 }], idle: true, yaw: -1.05 },
  { waypoints: [{ x: 100, z: 60 }, { x: 110, z: 30 }] },
];

interface PedestrianAgent {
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

    ROUTES.forEach((route, index) => {
      const start = route.waypoints[0]!;
      const next = route.waypoints[1] ?? start;
      const yaw = route.yaw ?? Math.atan2(next.x - start.x, next.z - start.z);
      const root = cloneSkeleton(gltf.scene);
      root.name = `Pedestrian_${index}`;
      root.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        object.castShadow = true;
        object.receiveShadow = true;
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        const tinted = materials.map((material) => {
          if (material instanceof THREE.MeshStandardMaterial && material.name.startsWith('Shirt')) {
            const clone = material.clone();
            clone.color.set(SHIRTS[index % SHIRTS.length]!);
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
      });
    });

    const shadowGeometry = new THREE.PlaneGeometry(1.35, 0.72);
    shadowGeometry.rotateX(-Math.PI / 2);
    const shadowMaterial = assets.trackMaterial(
      new THREE.MeshBasicMaterial({
        map: createShadowTexture(),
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
    manager.update(0, [], undefined, 0, 0, undefined, false);
    return manager;
  }

  public getCount(): number {
    return this.agents.length;
  }

  public getClosestDistanceTo(x: number, z: number): number {
    let best = Infinity;
    for (const agent of this.agents) {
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
      for (const agent of this.agents) {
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
          let nextX = Math.min(144, agent.x - normalX * pedestrianPush);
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

  public update(
    dt: number,
    threats: readonly PedestrianThreat[],
    collision: CollisionWorld | undefined,
    playerX: number,
    playerZ: number,
    onHit: ((byPlayer: boolean) => void) | undefined,
    playerOnFoot: boolean,
  ): void {
    const step = Math.min(dt, 0.05);

    for (const agent of this.agents) {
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
          this.triggerFlee(agent, physics, 5.8);
          onHit?.(threat.isPlayerControlled);
          break;
        }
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

      let moveX = 0;
      let moveZ = 0;
      let speed = 0;
      let desiredAnimation: PedestrianAnimation = 'Idle';

      if (agent.state === 'flee') {
        agent.fleeTimer -= step;
        moveX = agent.fleeX;
        moveZ = agent.fleeZ;
        speed = agent.runSpeed;
        desiredAnimation = 'Run';
        if (agent.fleeTimer <= 0) {
          agent.state = agent.waypoints.length > 1 ? 'stroll' : 'idle';
        }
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
        const desiredYaw = Math.atan2(moveX, moveZ);
        agent.yaw += shortestAngleDifference(agent.yaw, desiredYaw) * (1 - Math.exp(-10 * step));
        let nextX = agent.x + moveX * speed * step;
        let nextZ = agent.z + moveZ * speed * step;
        nextX = Math.min(144, nextX);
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
      agent.mixer.update(step);
    }

    this.agents.forEach((agent, index) => {
      this.shadowDummy.position.set(agent.x, agent.y + 0.024, agent.z);
      this.shadowDummy.rotation.set(0, agent.yaw, 0);
      this.shadowDummy.updateMatrix();
      this.shadowMesh.setMatrixAt(index, this.shadowDummy.matrix);
    });
    this.shadowMesh.instanceMatrix.needsUpdate = true;

    // Soft pedestrian-pedestrian separation.
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i]!;
      for (let j = i + 1; j < this.agents.length; j++) {
        const b = this.agents[j]!;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const minimum = PED_RADIUS * 2;
        const distanceSq = dx * dx + dz * dz;
        if (distanceSq >= minimum * minimum || distanceSq < 1e-6) continue;
        const distance = Math.sqrt(distanceSq);
        const push = (minimum - distance) * 0.5;
        const nx = dx / distance;
        const nz = dz / distance;
        a.x -= nx * push;
        a.z -= nz * push;
        b.x += nx * push;
        b.z += nz * push;
        a.y = getGroundHeight(a.x, a.z);
        b.y = getGroundHeight(b.x, b.z);
        a.root.position.set(a.x, a.y - this.minYOffset, a.z);
        b.root.position.set(b.x, b.y - this.minYOffset, b.z);
      }
    }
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
