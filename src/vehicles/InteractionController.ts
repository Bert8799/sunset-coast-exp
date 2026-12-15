import { Health } from '../gameplay/Combat';
import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { type AssetLoader } from '../core/AssetLoader';
import { type Input } from '../core/Input';
import { type ThirdPersonCamera } from '../camera/ThirdPersonCamera';
import { type PlayerController } from '../entities/PlayerController';
import { type CollisionWorld, type OrientedBoxCollider } from '../world/CollisionWorld';
import { getGroundHeight } from '../world/WorldLayout';
import { SkidAndSmoke } from './SkidAndSmoke';
import { VehicleCatalog, type VehicleTypeId } from './VehicleCatalog';
import { type SurfaceType, VehiclePhysics } from './VehiclePhysics';
import { VehicleVisuals } from './VehicleVisuals';

export type VehicleDriverMode = 'parked' | 'traffic' | 'police' | 'player' | 'pool' | 'wreck' | 'removed';

export interface VehicleSpawnSpec {
  typeId: VehicleTypeId;
  x: number;
  z: number;
  yaw: number;
  paintHex?: string;
  driverMode?: VehicleDriverMode;
  driverShirtHex?: string;
}

export interface VehicleEntity {
  readonly durability: Health;
  readonly originMode: VehicleDriverMode;
  id: string;
  typeId: VehicleTypeId;
  label: string;
  physics: VehiclePhysics;
  visuals: VehicleVisuals;
  driverMode: VehicleDriverMode;
  driverShirtHex?: string;
}

export interface VehicleMapBlip {
  id: string;
  typeId: VehicleTypeId;
  driverMode: VehicleDriverMode;
  x: number;
  z: number;
  yaw: number;
  isCurrent: boolean;
}

export interface VehicleHudSnapshot {
  durability: number;
  isDriving: boolean;
  label: string | null;
  typeId: VehicleTypeId | null;
  speedKmh: number;
  gear: string;
  isDrifting: boolean;
  surface: SurfaceType | null;
  lightsOn: boolean;
  nearestVehicle: { label: string; distance: number; isCarjack: boolean } | null;
  vehicleBlips: VehicleMapBlip[];
  wantedLevel: number;
}

interface FleeingDriver {
  root: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  vx: number;
  vz: number;
  remaining: number;
}

const ENTER_DISTANCE = 3.2;
const ON_FOOT_FOV = 58;
const DRIVING_FOV = 70;
const DRIVING_MIN_DISTANCE = 7.6;
const DRIVING_MAX_DISTANCE = 9.0;
const DRIVING_BASE_DISTANCE = 8.2;
const BODY_WIDTH_FACTOR = 0.92;
const BODY_LENGTH_FACTOR = 0.98;

function shortestAngleDifference(from: number, to: number): number {
  let difference = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (difference < -Math.PI) difference += Math.PI * 2;
  return difference;
}

function distanceToVehicleBody(px: number, pz: number, vehicle: VehicleEntity): number {
  const dx = px - vehicle.physics.position.x;
  const dz = pz - vehicle.physics.position.z;
  const sin = Math.sin(vehicle.physics.yaw);
  const cos = Math.cos(vehicle.physics.yaw);
  const localX = dx * cos - dz * sin;
  const localZ = dx * sin + dz * cos;
  const halfWidth = vehicle.physics.definition.entry.bounds.width * BODY_WIDTH_FACTOR * 0.5;
  const halfLength = vehicle.physics.definition.entry.bounds.length * BODY_LENGTH_FACTOR * 0.5;
  const closestX = Math.max(-halfWidth, Math.min(localX, halfWidth));
  const closestZ = Math.max(-halfLength, Math.min(localZ, halfLength));
  return Math.hypot(localX - closestX, localZ - closestZ);
}

export class InteractionController {
  public readonly group = new THREE.Group();
  public readonly skidAndSmoke = new SkidAndSmoke();
  public readonly vehicles: VehicleEntity[] = [];
  public activeVehicle: VehicleEntity | null = null;
  public wantedLevel = 0;
  public onCarjack: ((vehicle: VehicleEntity) => void) | null = null;
  public onImpact: ((impactSpeed: number) => void) | null = null;
  public onVehicleCollision:
    | ((
        a: VehicleEntity,
        b: VehicleEntity,
        impactSpeed: number,
        aToward: number,
        bToward: number,
      ) => void)
    | null = null;

  private readonly driverTemplate: THREE.Object3D | null;
  private readonly driverAnimations: THREE.AnimationClip[];
  private readonly fleeingDrivers: FleeingDriver[] = [];
  private readonly dynamicBoxes: OrientedBoxCollider[] = [];
  private toastCallback: ((message: string, duration?: number) => void) | null = null;

  private driveCamYaw = 0;
  private driveCamPitch = 0.22;
  private driveCamDistance = DRIVING_BASE_DISTANCE;
  private manualOrbitIdle = 99;
  private lastTwilightFactor = 0;

  private readonly lookTarget = new THREE.Vector3();
  private readonly cameraPosition = new THREE.Vector3();
  private readonly cameraDirection = new THREE.Vector3();
  private readonly spotLeft: THREE.SpotLight;
  private readonly spotRight: THREE.SpotLight;
  private readonly headlightLeft = new THREE.Vector3();
  private readonly headlightRight = new THREE.Vector3();
  private readonly headlightForward = new THREE.Vector3();

  private constructor(
    vehicles: VehicleEntity[],
    driverTemplate: THREE.Object3D | null,
    driverAnimations: THREE.AnimationClip[],
  ) {
    this.driverTemplate = driverTemplate;
    this.driverAnimations = driverAnimations;
    this.group.name = 'DynamicVehicles';
    for (const vehicle of vehicles) {
      this.vehicles.push(vehicle);
      this.group.add(vehicle.visuals.root, vehicle.visuals.shadow);
    }
    this.group.add(this.skidAndSmoke.group);

    this.spotLeft = new THREE.SpotLight(0xfff1c4, 0, 36, Math.PI * 0.23, 0.55, 1.1);
    this.spotRight = new THREE.SpotLight(0xfff1c4, 0, 36, Math.PI * 0.23, 0.55, 1.1);
    this.group.add(this.spotLeft, this.spotLeft.target, this.spotRight, this.spotRight.target);
  }

  public static async create(
    assets: AssetLoader,
    spawns: readonly VehicleSpawnSpec[],
  ): Promise<InteractionController> {
    const catalog = await VehicleCatalog.loadAll(assets);
    const [playerTemplate, vehicles] = await Promise.all([
      assets.loadGltfById('player'),
      Promise.all(
        spawns.map(async (spawn, index) => {
          const definition = catalog.get(spawn.typeId);
          const physics = new VehiclePhysics(definition, spawn.x, spawn.z, spawn.yaw);
          const visuals = await VehicleVisuals.create(assets, definition, spawn.paintHex);
          visuals.sync(physics, 0.016, 0);
          return {
            durability: new Health(definition.handling.durability),
            originMode: spawn.driverMode ?? 'parked',
            id: `${spawn.typeId}_${index}`,
            typeId: spawn.typeId,
            label: definition.handling.label,
            physics,
            visuals,
            driverMode: spawn.driverMode ?? 'parked',
            driverShirtHex: spawn.driverShirtHex,
          };
        }),
      ),
    ]);

    return new InteractionController(
      vehicles,
      playerTemplate.scene,
      playerTemplate.animations,
    );
  }

  public setToastCallback(callback: (message: string, duration?: number) => void): void {
    this.toastCallback = callback;
  }

  public findNearestVehicle(px: number, pz: number, maxDistance = ENTER_DISTANCE): VehicleEntity | null {
    let best: VehicleEntity | null = null;
    let bestDistance = maxDistance;
    for (const vehicle of this.vehicles) {
      if (!vehicle.durability.points || vehicle.driverMode === 'pool') continue;
      const distance = distanceToVehicleBody(px, pz, vehicle);
      if (distance <= bestDistance) {
        bestDistance = distance;
        best = vehicle;
      }
    }
    return best;
  }

  public enterVehicle(
    vehicle: VehicleEntity,
    player: PlayerController,
    onFootCamera: ThirdPersonCamera,
    twilightFactor: number,
  ): void {
    if (this.activeVehicle || !vehicle.durability.points || vehicle.driverMode === 'pool') return;

    const wasNpcDriven = vehicle.driverMode === 'traffic' || vehicle.driverMode === 'police';
    if (wasNpcDriven) {
      this.ejectDriver(vehicle);
      this.wantedLevel = Math.min(3, this.wantedLevel + 1);
      this.onCarjack?.(vehicle);
      this.toastCallback?.('抢车成功 · 通缉 +1★', 3.0);
    }
    vehicle.driverMode = 'player';

    this.activeVehicle = vehicle;
    player.root.visible = false;
    player.velocity.set(0, 0, 0);
    vehicle.visuals.lightsOn = twilightFactor >= 0.35;
    if (vehicle.physics.definition.handling.hasLightbar) {
      vehicle.visuals.lightbarActive = true;
    }

    this.driveCamYaw = vehicle.physics.yaw;
    this.driveCamPitch = THREE.MathUtils.clamp(onFootCamera.pitch, 0.08, 0.55);
    this.driveCamDistance = DRIVING_BASE_DISTANCE;
    this.manualOrbitIdle = 0.25;
    this.toastCallback?.(
      `${vehicle.label} · [W] 油门 · [Space] 手刹 · [L] 车灯 · [F] 下车`,
      3.0,
    );
  }

  public exitVehicle(
    input: Input,
    player: PlayerController,
    collision: CollisionWorld,
    onFootCamera: ThirdPersonCamera,
  ): void {
    const vehicle = this.activeVehicle;
    if (!vehicle) return;

    const bounds = vehicle.physics.definition.entry.bounds;
    const halfWidth = bounds.width * BODY_WIDTH_FACTOR * 0.5;
    const halfLength = bounds.length * BODY_LENGTH_FACTOR * 0.5;
    const sin = Math.sin(vehicle.physics.yaw);
    const cos = Math.cos(vehicle.physics.yaw);
    const candidates: ReadonlyArray<readonly [number, number]> = [
      [halfWidth + 1.1, 0],
      [-halfWidth - 1.1, 0],
      [0, halfLength + 1.2],
      [0, -halfLength - 1.2],
    ];

    this.activeVehicle = null;
    vehicle.driverMode = 'parked';
    this.refreshCollisionBoxes(collision);

    let chosen: { x: number; z: number } | null = null;
    for (const [localX, localZ] of candidates) {
      const x = vehicle.physics.position.x + localX * cos + localZ * sin;
      const z = vehicle.physics.position.z - localX * sin + localZ * cos;
      const resolved = collision.resolveHorizontalCircle(x, z, 0.45);
      if (!chosen) chosen = resolved;
      if (!resolved.collided) {
        chosen = resolved;
        break;
      }
    }

    // A pileup can seal all four door and bumper positions.
    if (!vehicle.durability.points && chosen && collision.resolveHorizontalCircle(chosen.x, chosen.z, .45).collided) {
      search: for (const radius of [3.5, 5, 7]) {
        for (let i = 0; i < 16; i++) {
          const angle = i * Math.PI / 8;
          const point = collision.resolveHorizontalCircle(
            vehicle.physics.position.x + radius * Math.sin(angle),
            vehicle.physics.position.z + radius * Math.cos(angle), .45,
          );
          if (!point.collided) {
            chosen = point;
            break search;
          }
        }
      }
    }
    const exit = chosen ?? {
      x: vehicle.physics.position.x,
      z: vehicle.physics.position.z,
    };
    const ground = collision.getGroundHeight(exit.x, exit.z);
    player.position.set(exit.x, ground, exit.z);
    player.velocity.set(0, 0, 0);
    player.yaw = vehicle.physics.yaw;
    player.root.position.set(exit.x, ground, exit.z);
    player.root.rotation.y = player.yaw;
    player.root.visible = true;

    onFootCamera.yaw = this.driveCamYaw;
    onFootCamera.pitch = THREE.MathUtils.clamp(this.driveCamPitch, -0.05, 0.72);
    onFootCamera.snap(input, player.position, collision);

    vehicle.visuals.lightsOn = false;
    vehicle.visuals.lightbarActive = false;
    this.updateHeadlightSpotLights(this.lastTwilightFactor);
    if (vehicle.durability.points) this.toastCallback?.('已下车', 1.8);
  }

  public acquirePoliceUnit(
    x: number,
    z: number,
    yaw: number,
    collision: CollisionWorld,
  ): VehicleEntity | null {
    const unit = this.vehicles.find((vehicle) => vehicle.driverMode === 'pool');
    if (!unit) return null;
    unit.durability.reset();
    unit.driverMode = 'police';
    unit.visuals.root.visible = true;
    unit.visuals.shadow.visible = true;
    unit.physics.position.set(x, collision.getGroundHeight(x, z), z);
    unit.physics.yaw = yaw;
    unit.physics.recover(collision, unit.id);
    unit.physics.position.set(x, collision.getGroundHeight(x, z), z);
    unit.physics.yaw = yaw;
    unit.visuals.lightsOn = true;
    unit.visuals.lightbarActive = true;
    unit.visuals.sync(unit.physics, 0.016, 0);
    return unit;
  }

  public releasePoliceUnit(unit: VehicleEntity): void {
    if (unit === this.activeVehicle) return;
    unit.driverMode = 'pool';
    unit.visuals.root.visible = false;
    unit.visuals.shadow.visible = false;
    unit.visuals.lightsOn = false;
    unit.visuals.lightbarActive = false;
  }

  public refreshCollisionBoxes(collision: CollisionWorld): void {
    this.dynamicBoxes.length = 0;
    for (const vehicle of this.vehicles) {
      // Every live vehicle — including the driven one — gets a volume. Owners
      // ignore their own box through the physics step's owner id.
      if (vehicle.driverMode === 'pool' || vehicle.driverMode === 'removed') continue;
      const bounds = vehicle.physics.definition.entry.bounds;
      this.dynamicBoxes.push({
        x: vehicle.physics.position.x,
        z: vehicle.physics.position.z,
        halfWidth: bounds.width * BODY_WIDTH_FACTOR * 0.5,
        halfLength: bounds.length * BODY_LENGTH_FACTOR * 0.5,
        yaw: vehicle.physics.yaw,
        minY: vehicle.physics.position.y,
        maxY: vehicle.physics.position.y + bounds.height,
        ownerId: vehicle.id,
      });
    }
    collision.setDynamicOrientedBoxes(this.dynamicBoxes);
  }

  public update(
    dt: number,
    input: Input,
    collision: CollisionWorld,
    camera: THREE.PerspectiveCamera,
    twilightFactor: number,
  ): void {
    const active = this.activeVehicle;

    if (active) {
      if (this.lastTwilightFactor < 0.35 && twilightFactor >= 0.35) {
        active.visuals.lightsOn = true;
      } else if (this.lastTwilightFactor >= 0.35 && twilightFactor < 0.35) {
        active.visuals.lightsOn = false;
      }
      if (input.consumePressed('KeyL')) {
        active.visuals.lightsOn = !active.visuals.lightsOn;
        this.toastCallback?.(active.visuals.lightsOn ? '车灯已开启' : '车灯已关闭', 1.8);
      }
      if (input.consumePressed('KeyR')) {
        active.physics.recover(collision, active.id);
        this.toastCallback?.('车辆已复位', 1.8);
      }
    }

    this.refreshCollisionBoxes(collision);

    for (const vehicle of this.vehicles) {
      if (!vehicle.durability.points) continue;
      if (vehicle === active) {
        let throttle = 0;
        let steer = 0;
        if (input.isAnyDown(['KeyW', 'ArrowUp'])) throttle += 1;
        if (input.isAnyDown(['KeyS', 'ArrowDown'])) throttle -= 1;
        if (input.isAnyDown(['KeyA', 'ArrowLeft'])) steer += 1;
        if (input.isAnyDown(['KeyD', 'ArrowRight'])) steer -= 1;
        const events = vehicle.physics.step(
          dt,
          { throttle, steer, handbrake: input.isDown('Space') },
          collision,
          vehicle.id,
        );
        if (events.impactSpeed > 2.0) {
          this.onImpact?.(events.impactSpeed);
        }
        if (events.impactSpeed > 6.5) {
          this.skidAndSmoke.emitImpactDust(
            vehicle.physics.position.x,
            vehicle.physics.position.y,
            vehicle.physics.position.z,
            events.impactSpeed / 12,
          );
        }
      } else if (vehicle.driverMode === 'parked') {
        const hasMomentum =
          Math.abs(vehicle.physics.velX) > 0.04 ||
          Math.abs(vehicle.physics.velZ) > 0.04 ||
          !vehicle.physics.grounded;
        if (hasMomentum) {
          vehicle.physics.step(
            dt,
            { throttle: 0, steer: 0, handbrake: true },
            collision,
            vehicle.id,
          );
        } else {
          vehicle.physics.isBraking = false;
          vehicle.physics.isReversing = false;
          vehicle.physics.isDrifting = false;
        }
      }
    }

    for (const vehicle of this.vehicles) {
      if (!vehicle.durability.points || vehicle.driverMode === 'pool') continue;
      vehicle.visuals.sync(vehicle.physics, dt, twilightFactor);
      this.skidAndSmoke.recordVehicle(vehicle.physics, dt);
    }
    this.updateHeadlightSpotLights(twilightFactor);
    this.updateFleeingDrivers(dt);
    this.skidAndSmoke.update(dt, camera);
    this.refreshCollisionBoxes(collision);

    if (active) {
      this.updateDrivingCamera(dt, input, camera, collision);
    } else if (Math.abs(camera.fov - ON_FOOT_FOV) > 0.05) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, ON_FOOT_FOV, 1 - Math.exp(-8 * dt));
      camera.updateProjectionMatrix();
    }

    this.lastTwilightFactor = twilightFactor;
  }

  public resolveVehicleImpacts(collision?: CollisionWorld): void {
    const count = this.vehicles.length;
    const contactPairs = new Set<number>();

    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < count; i++) {
        const a = this.vehicles[i]!;
        if (a.driverMode === 'pool' || a.driverMode === 'removed') continue;
        for (let j = i + 1; j < count; j++) {
          const b = this.vehicles[j]!;
          if (b.driverMode === 'pool' || b.driverMode === 'removed') continue;
          const dx = b.physics.position.x - a.physics.position.x;
          const dz = b.physics.position.z - a.physics.position.z;
          if (dx * dx + dz * dz > 36) continue;

          const overlap = this.vehicleOverlap(a, b, 0.025);
          if (!overlap) continue;

          const nx = overlap.nx;
          const nz = overlap.nz;
          const massA = a.driverMode === 'wreck' ? a.physics.definition.handling.mass * 2.5 : a.physics.definition.handling.mass;
          const massB = b.driverMode === 'wreck' ? b.physics.definition.handling.mass * 2.5 : b.physics.definition.handling.mass;
          const invMassA = 1 / massA;
          const invMassB = 1 / massB;
          const invMassSum = invMassA + invMassB;
          const shareA = invMassA / invMassSum;
          const shareB = invMassB / invMassSum;

          const push = Math.max(0, overlap.depth - 0.005);
          if (push > 0) {
            a.physics.position.x -= nx * push * shareA;
            a.physics.position.z -= nz * push * shareA;
            b.physics.position.x += nx * push * shareB;
            b.physics.position.z += nz * push * shareB;
            if (collision) {
              const ra = collision.resolveHorizontalCircle(
                a.physics.position.x,
                a.physics.position.z,
                a.physics.getAxleRadius(),
                a.id,
              );
              a.physics.position.x = ra.x;
              a.physics.position.z = ra.z;
              const rb = collision.resolveHorizontalCircle(
                b.physics.position.x,
                b.physics.position.z,
                b.physics.getAxleRadius(),
                b.id,
              );
              b.physics.position.x = rb.x;
              b.physics.position.z = rb.z;
            }
          }

          const aToward = a.physics.velX * nx + a.physics.velZ * nz;
          const bToward = -(b.physics.velX * nx + b.physics.velZ * nz);
          const approach = (b.physics.velX - a.physics.velX) * nx + (b.physics.velZ - a.physics.velZ) * nz;
          if (approach < -0.15) {
            const impactSpeed = -approach;
            const pairKey = i * 1024 + j;
            const firstHit = !contactPairs.has(pairKey);
            if (firstHit) {
              contactPairs.add(pairKey);
              this.onVehicleCollision?.(a, b, impactSpeed, aToward, bToward);
              if (impactSpeed > 5 && a.durability.points && b.durability.points) {
                a.physics.onHardImpact?.(impactSpeed, b.id);
              }
              if (impactSpeed > 4.5) {
                this.skidAndSmoke.emitImpactDust(
                  (a.physics.position.x + b.physics.position.x) * 0.5,
                  Math.max(a.physics.position.y, b.physics.position.y) + 0.3,
                  (a.physics.position.z + b.physics.position.z) * 0.5,
                  Math.min(1.4, impactSpeed / 12),
                );
                if (a === this.activeVehicle || b === this.activeVehicle) {
                  this.onImpact?.(impactSpeed);
                }
              }
            }

            const restitution = impactSpeed > 7 ? 0.34 : 0.2;
            const impulse = (-(1 + restitution) * approach) / invMassSum;
            const dvA = impulse * invMassA;
            const dvB = impulse * invMassB;

            a.physics.velX -= nx * dvA;
            a.physics.velZ -= nz * dvA;
            b.physics.velX += nx * dvB;
            b.physics.velZ += nz * dvB;
          }
        }
      }
    }

    for (const vehicle of this.vehicles) {
      if (vehicle.driverMode === 'pool' || vehicle.driverMode === 'removed') continue;
      vehicle.visuals.sync(vehicle.physics, 0, this.lastTwilightFactor);
    }
  }

  /** Minimum-penetration SAT for two oriented vehicle bodies. */
  private vehicleOverlap(
    a: VehicleEntity,
    b: VehicleEntity,
    margin = 0,
  ): { nx: number; nz: number; depth: number } | null {
    const aBounds = a.physics.definition.entry.bounds;
    const bBounds = b.physics.definition.entry.bounds;
    const aHalfW = aBounds.width * BODY_WIDTH_FACTOR * 0.5 + margin;
    const aHalfL = aBounds.length * BODY_LENGTH_FACTOR * 0.5 + margin;
    const bHalfW = bBounds.width * BODY_WIDTH_FACTOR * 0.5 + margin;
    const bHalfL = bBounds.length * BODY_LENGTH_FACTOR * 0.5 + margin;
    const ac = Math.cos(a.physics.yaw);
    const as = Math.sin(a.physics.yaw);
    const bc = Math.cos(b.physics.yaw);
    const bs = Math.sin(b.physics.yaw);
    const axes: ReadonlyArray<readonly [number, number]> = [
      [ac, -as],
      [as, ac],
      [bc, -bs],
      [bs, bc],
    ];
    const dx = b.physics.position.x - a.physics.position.x;
    const dz = b.physics.position.z - a.physics.position.z;
    let minimum = Infinity;
    let nx = 0;
    let nz = 0;
    for (const [ux, uz] of axes) {
      const aExtent = Math.abs(ac * ux - as * uz) * aHalfW +
        Math.abs(as * ux + ac * uz) * aHalfL;
      const bExtent = Math.abs(bc * ux - bs * uz) * bHalfW +
        Math.abs(bs * ux + bc * uz) * bHalfL;
      const distance = Math.abs(dx * ux + dz * uz);
      const overlap = aExtent + bExtent - distance;
      if (overlap <= 0) return null;
      if (overlap < minimum) {
        minimum = overlap;
        const proj = dx * ux + dz * uz;
        const sign = Math.abs(proj) > 1e-5 ? (proj >= 0 ? 1 : -1) : 1;
        nx = ux * sign;
        nz = uz * sign;
      }
    }
    if (!Number.isFinite(minimum)) return null;
    return { nx, nz, depth: minimum };
  }

  public getHudSnapshot(player: PlayerController): VehicleHudSnapshot {
    const vehicleBlips: VehicleMapBlip[] = this.vehicles.filter(v => v.durability.points && v.driverMode !== 'pool').map((vehicle) => ({
      id: vehicle.id,
      typeId: vehicle.typeId,
      driverMode: vehicle.driverMode,
      x: vehicle.physics.position.x,
      z: vehicle.physics.position.z,
      yaw: vehicle.physics.yaw,
      isCurrent: vehicle === this.activeVehicle,
    }));

    if (this.activeVehicle) {
      const physics = this.activeVehicle.physics;
      let gear = 'N';
      if (physics.forwardSpeed < -0.5) {
        gear = 'R';
      } else if (physics.totalSpeed > 0.8) {
        const ratio = physics.totalSpeed / physics.definition.handling.maxSpeed;
        gear = `D${Math.min(5, Math.max(1, Math.ceil(ratio * 5)))}`;
      }
      return {
        durability: Math.round(
          (this.activeVehicle.durability.points / this.activeVehicle.durability.maxPoints) * 100,
        ),
        isDriving: true,
        label: this.activeVehicle.label,
        typeId: this.activeVehicle.typeId,
        speedKmh: Math.round(physics.totalSpeed * 3.6),
        gear,
        isDrifting: physics.isDrifting,
        surface: physics.surface,
        lightsOn: this.activeVehicle.visuals.lightsOn,
        nearestVehicle: null,
        vehicleBlips,
        wantedLevel: this.wantedLevel,
      };
    }

    const nearest = this.findNearestVehicle(player.position.x, player.position.z);
    return {
      durability: 0,
      isDriving: false,
      label: null,
      typeId: null,
      speedKmh: 0,
      gear: 'N',
      isDrifting: false,
      surface: null,
      lightsOn: false,
      nearestVehicle: nearest
        ? {
            label: nearest.label,
            distance: distanceToVehicleBody(player.position.x, player.position.z, nearest),
            isCarjack: nearest.driverMode === 'traffic' || nearest.driverMode === 'police',
          }
        : null,
      vehicleBlips,
      wantedLevel: this.wantedLevel,
    };
  }

  private updateHeadlightSpotLights(twilightFactor: number): void {
    const vehicle = this.activeVehicle;
    if (!vehicle || !vehicle.visuals.lightsOn) {
      this.spotLeft.intensity = 0;
      this.spotRight.intensity = 0;
      return;
    }

    vehicle.visuals.getHeadlightWorldAnchors(
      this.headlightLeft,
      this.headlightRight,
      this.headlightForward,
    );
    const intensity = THREE.MathUtils.lerp(18, 55, twilightFactor);
    this.spotLeft.position.copy(this.headlightLeft);
    this.spotLeft.target.position
      .copy(this.headlightLeft)
      .addScaledVector(this.headlightForward, 12);
    this.spotLeft.intensity = intensity;
    this.spotRight.position.copy(this.headlightRight);
    this.spotRight.target.position
      .copy(this.headlightRight)
      .addScaledVector(this.headlightForward, 12);
    this.spotRight.intensity = intensity;
  }

  private updateDrivingCamera(
    dt: number,
    input: Input,
    camera: THREE.PerspectiveCamera,
    collision: CollisionWorld,
  ): void {
    const vehicle = this.activeVehicle;
    if (!vehicle) return;

    const { dx, dy } = input.consumeLookDelta();
    if (dx !== 0 || dy !== 0) {
      this.driveCamYaw -= dx * 0.0018;
      this.driveCamPitch = THREE.MathUtils.clamp(
        this.driveCamPitch + dy * 0.0014,
        -0.05,
        0.72,
      );
      this.manualOrbitIdle = 0;
    } else {
      this.manualOrbitIdle += dt;
    }

    const wheel = input.consumeWheelDelta();
    if (wheel !== 0) {
      this.driveCamDistance = THREE.MathUtils.clamp(
        this.driveCamDistance + wheel * 0.0035,
        DRIVING_MIN_DISTANCE,
        DRIVING_MAX_DISTANCE,
      );
    }

    const physics = vehicle.physics;
    if (!input.isOrbitActive() && this.manualOrbitIdle > 0.65 && physics.totalSpeed > 1.8) {
      const targetYaw = physics.forwardSpeed >= -1 ? physics.yaw : physics.yaw + Math.PI;
      const difference = shortestAngleDifference(this.driveCamYaw, targetYaw);
      const rate = THREE.MathUtils.lerp(2.2, 4.6, Math.min(1, physics.totalSpeed / 18));
      this.driveCamYaw += difference * (1 - Math.exp(-rate * dt));
    }

    const speedRatio = THREE.MathUtils.clamp(physics.totalSpeed / 18, 0, 1);
    const targetFov = THREE.MathUtils.lerp(ON_FOOT_FOV, DRIVING_FOV, speedRatio);
    camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-6.5 * dt));
    camera.updateProjectionMatrix();

    const desiredDistance = THREE.MathUtils.clamp(
      this.driveCamDistance + speedRatio * 0.8,
      DRIVING_MIN_DISTANCE,
      DRIVING_MAX_DISTANCE,
    );
    const forwardX = Math.sin(physics.yaw);
    const forwardZ = Math.cos(physics.yaw);
    this.lookTarget.set(
      physics.position.x + forwardX * speedRatio * 0.7,
      physics.position.y + 1.32,
      physics.position.z + forwardZ * speedRatio * 0.7,
    );

    const cosPitch = Math.cos(this.driveCamPitch);
    this.cameraDirection.set(
      -Math.sin(this.driveCamYaw) * cosPitch,
      Math.sin(this.driveCamPitch),
      -Math.cos(this.driveCamYaw) * cosPitch,
    ).normalize();

    const hit = collision.raycastCamera(
      this.lookTarget,
      this.cameraDirection,
      desiredDistance,
      vehicle.id,
    );
    const distance = hit !== null ? Math.max(2.2, hit - 0.45) : desiredDistance;
    this.cameraPosition.copy(this.lookTarget).addScaledVector(this.cameraDirection, distance);
    const floor = collision.getGroundHeight(this.cameraPosition.x, this.cameraPosition.z) + 0.55;
    if (this.cameraPosition.y < floor) this.cameraPosition.y = floor;

    camera.position.lerp(this.cameraPosition, 1 - Math.exp(-11.5 * dt));
    camera.lookAt(this.lookTarget);
  }

  private ejectDriver(vehicle: VehicleEntity): void {
    if (!this.driverTemplate) return;
    const root = cloneSkeleton(this.driverTemplate);
    const tint = new THREE.Color(
      vehicle.driverShirtHex ??
        ['#ffd166', '#35e6d0', '#8a9a5b', '#6ea8d8', '#efa6bd'][Math.floor(Math.random() * 5)]!,
    );
    root.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      const tinted = materials.map((material) => {
        if (material instanceof THREE.MeshStandardMaterial && material.name.startsWith('Shirt')) {
          const clone = material.clone();
          clone.color.copy(tint);
          return clone;
        }
        return material;
      });
      object.material = Array.isArray(object.material) ? tinted : tinted[0]!;
    });

    const cos = Math.cos(vehicle.physics.yaw);
    const sin = Math.sin(vehicle.physics.yaw);
    const offsetX = 1.2;
    const x = vehicle.physics.position.x + offsetX * cos;
    const z = vehicle.physics.position.z - offsetX * sin;
    const ground = getGroundHeight(x, z);
    root.position.set(x, ground, z);
    this.group.add(root);

    const mixer = new THREE.AnimationMixer(root);
    const run = this.driverAnimations.find((clip) => clip.name === 'Run');
    if (run) mixer.clipAction(run).play();

    const awayX = cos;
    const awayZ = -sin;
    this.fleeingDrivers.push({
      root,
      mixer,
      vx: awayX * 3.6 + vehicle.physics.velX * 0.15,
      vz: awayZ * 3.6 + vehicle.physics.velZ * 0.15,
      remaining: 6,
    });
  }

  private updateFleeingDrivers(dt: number): void {
    for (let i = this.fleeingDrivers.length - 1; i >= 0; i--) {
      const driver = this.fleeingDrivers[i]!;
      driver.remaining -= dt;
      if (driver.remaining <= 0) {
        this.group.remove(driver.root);
        this.fleeingDrivers.splice(i, 1);
        continue;
      }
      driver.root.position.x += driver.vx * dt;
      driver.root.position.z += driver.vz * dt;
      driver.root.position.y = getGroundHeight(driver.root.position.x, driver.root.position.z);
      driver.root.rotation.y = Math.atan2(driver.vx, driver.vz);
      driver.mixer.update(dt);
    }
  }
}
