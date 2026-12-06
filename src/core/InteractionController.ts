import * as THREE from 'three';
import { type AssetLoader } from '../core/AssetLoader';
import { type Input } from '../core/Input';
import { type PlayerController } from '../entities/PlayerController';
import { type WorldCollider } from '../physics/WorldCollider';
import { SkidAndSmoke } from '../vehicles/SkidAndSmoke';
import { VehicleCatalog, type VehicleTypeId } from '../vehicles/VehicleCatalog';
import { type SurfaceType, VehiclePhysics } from '../vehicles/VehiclePhysics';
import { VehicleVisuals } from '../vehicles/VehicleVisuals';
import { type DestructibleProp, type DestructibleProps } from '../world/DestructibleProps';

export type VehicleDriverMode = 'parked' | 'traffic' | 'police' | 'player';

export interface VehicleSpawnSpec {
  typeId: VehicleTypeId;
  x: number;
  z: number;
  yaw: number;
  paintHex?: string;
  driverMode?: VehicleDriverMode;
}

export interface VehicleEntity {
  id: string;
  typeId: VehicleTypeId;
  label: string;
  driverMode: VehicleDriverMode;
  physics: VehiclePhysics;
  visuals: VehicleVisuals;
}

export interface VehicleMapBlip {
  id: string;
  typeId: VehicleTypeId;
  driverMode: VehicleDriverMode;
  lightbarActive: boolean;
  x: number;
  z: number;
  yaw: number;
  isCurrent: boolean;
}

export interface DrivingHudSnapshot {
  isDriving: boolean;
  vehicleLabel: string | null;
  vehicleType: VehicleTypeId | null;
  speedKmh: number;
  gear: string;
  isDrifting: boolean;
  surface: SurfaceType | null;
  lightsOn: boolean;
  nearestEnterable: { label: string; dist: number; isCarjack: boolean } | null;
  vehicleBlips: VehicleMapBlip[];
}

export interface InteractionCallbacks {
  onToast?: (msg: string, dur?: number) => void;
  onCarjack?: (
    vehicle: VehicleEntity,
    prevMode: 'traffic' | 'police',
    ejectX: number,
    ejectZ: number,
    awayYaw: number,
  ) => void;
  onPropDestroyed?: (prop: DestructibleProp, byPlayer: boolean) => void;
  onPoliceRam?: () => void;
  onTrafficCrash?: (impactSpeed: number) => void;
  onPoliceImpact?: (policeVehicle: VehicleEntity, impactSpeed: number) => void;
  onVehicleImpact?: (impactSpeed: number, isPlayerInvolved: boolean) => void;
}

const ENTER_MAX_DISTANCE = 3.2;
const BASE_ONFOOT_FOV = 58;
const MAX_DRIVE_FOV = 70;
const BASE_DRIVE_CAM_DIST = 7.6;

function shortestAngleDiff(from: number, to: number): number {
  let diff = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function distanceToVehicleOBB(px: number, pz: number, v: VehicleEntity): number {
  const dx = px - v.physics.position.x;
  const dz = pz - v.physics.position.z;
  const fwdX = Math.sin(v.physics.yaw);
  const fwdZ = Math.cos(v.physics.yaw);
  const rightX = -Math.cos(v.physics.yaw);
  const rightZ = Math.sin(v.physics.yaw);

  const localFwd = dx * fwdX + dz * fwdZ;
  const localRight = dx * rightX + dz * rightZ;
  const halfW = v.physics.def.entry.bounds.width * 0.5;
  const halfL = v.physics.def.entry.bounds.length * 0.5;

  const clampedFwd = Math.max(-halfL, Math.min(halfL, localFwd));
  const clampedRight = Math.max(-halfW, Math.min(halfW, localRight));
  return Math.hypot(localFwd - clampedFwd, localRight - clampedRight);
}

export class InteractionController {
  public readonly vehiclesGroup = new THREE.Group();
  public readonly skidAndSmoke = new SkidAndSmoke();
  public readonly vehicles: VehicleEntity[] = [];
  public activeVehicle: VehicleEntity | null = null;

  private readonly catalog: VehicleCatalog;
  private readonly destructibles: DestructibleProps;
  private dynamicIdCounter = 0;

  private driveCamYaw = 0;
  private driveCamPitch = 0.22;
  private driveCamDist = BASE_DRIVE_CAM_DIST;
  private manualOrbitIdleTime = 99;

  private readonly lookTarget = new THREE.Vector3();
  private readonly camPos = new THREE.Vector3();
  private readonly camDir = new THREE.Vector3();
  private readonly spotLeft: THREE.SpotLight;
  private readonly spotRight: THREE.SpotLight;
  private readonly tmpHeadL = new THREE.Vector3();
  private readonly tmpHeadR = new THREE.Vector3();
  private readonly tmpHeadDir = new THREE.Vector3();
  private callbacks: InteractionCallbacks = {};

  private constructor(
    catalog: VehicleCatalog,
    destructibles: DestructibleProps,
    spawns: readonly VehicleSpawnSpec[],
  ) {
    this.catalog = catalog;
    this.destructibles = destructibles;
    this.vehiclesGroup.name = 'Vehicles';

    // Dual shared headlight SpotLights for the active vehicle (intensity=0 when off to avoid shader recompiles)
    this.spotLeft = new THREE.SpotLight(0xfff1c4, 0, 28, Math.PI * 0.22, 0.58, 1.5);
    this.spotRight = new THREE.SpotLight(0xfff1c4, 0, 28, Math.PI * 0.22, 0.58, 1.5);
    this.vehiclesGroup.add(this.spotLeft, this.spotLeft.target, this.spotRight, this.spotRight.target);

    for (const sp of spawns) {
      this.spawnDynamicVehicle(
        sp.typeId,
        sp.x,
        sp.z,
        sp.yaw,
        sp.driverMode ?? 'parked',
        sp.paintHex,
      );
    }
  }

  public static async create(
    assets: AssetLoader,
    spawns: readonly VehicleSpawnSpec[],
    destructibles: DestructibleProps,
  ): Promise<InteractionController> {
    const catalog = await VehicleCatalog.loadAll(assets);
    return new InteractionController(catalog, destructibles, spawns);
  }

  public setCallbacks(callbacks: InteractionCallbacks): void {
    this.callbacks = callbacks;
  }

  public setToastCallback(cb: (msg: string, dur?: number) => void): void {
    this.callbacks.onToast = cb;
  }

  public readonly spawnDynamicVehicle = (
    typeId: VehicleTypeId,
    x: number,
    z: number,
    yaw: number,
    driverMode: VehicleDriverMode,
    paintHex?: string,
  ): VehicleEntity => {
    const def = this.catalog.getDefinition(typeId);
    const physics = new VehiclePhysics(def, x, z, yaw);
    const visuals = VehicleVisuals.createSync(def, paintHex);
    visuals.sync(physics, 0.016, 0);

    const entity: VehicleEntity = {
      id: `${typeId}_${this.dynamicIdCounter++}`,
      typeId,
      label: def.tuning.label,
      driverMode,
      physics,
      visuals,
    };
    this.vehiclesGroup.add(visuals.root);
    this.vehicles.push(entity);
    return entity;
  };

  public readonly removeDynamicVehicle = (entity: VehicleEntity): void => {
    if (entity === this.activeVehicle) return;
    this.vehiclesGroup.remove(entity.visuals.root);
    this.skidAndSmoke.forgetVehicle(entity.physics);
    const idx = this.vehicles.indexOf(entity);
    if (idx !== -1) {
      this.vehicles.splice(idx, 1);
    }
  };

  public readonly getAllVehicles = (): readonly VehicleEntity[] => this.vehicles;

  public findNearestVehicle(px: number, pz: number, maxDist = ENTER_MAX_DISTANCE): VehicleEntity | null {
    let best: VehicleEntity | null = null;
    let bestDist = maxDist;
    for (const v of this.vehicles) {
      const dist = distanceToVehicleOBB(px, pz, v);
      if (dist <= bestDist) {
        bestDist = dist;
        best = v;
      }
    }
    return best;
  }

  public readonly resolvePlayerDynamicObstacles = (
    x: number,
    z: number,
    radius: number,
  ): { x: number; z: number } => {
    let rx = x;
    let rz = z;

    for (const v of this.vehicles) {
      if (v === this.activeVehicle) continue;
      const dx = rx - v.physics.position.x;
      const dz = rz - v.physics.position.z;
      const fwdX = Math.sin(v.physics.yaw);
      const fwdZ = Math.cos(v.physics.yaw);
      const rightX = -Math.cos(v.physics.yaw);
      const rightZ = Math.sin(v.physics.yaw);

      const localFwd = dx * fwdX + dz * fwdZ;
      const localRight = dx * rightX + dz * rightZ;
      const halfW = v.physics.def.entry.bounds.width * 0.5;
      const halfL = v.physics.def.entry.bounds.length * 0.5;

      const cFwd = Math.max(-halfL, Math.min(halfL, localFwd));
      const cRight = Math.max(-halfW, Math.min(halfW, localRight));
      const dFwd = localFwd - cFwd;
      const dRight = localRight - cRight;
      const distSq = dFwd * dFwd + dRight * dRight;

      if (distSq < radius * radius) {
        if (distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          const push = radius - dist;
          const nFwd = dFwd / dist;
          const nRight = dRight / dist;
          rx += (fwdX * nFwd + rightX * nRight) * push;
          rz += (fwdZ * nFwd + rightZ * nRight) * push;
        } else {
          const pushRight = localRight >= 0 ? halfW + radius : -(halfW + radius);
          rx = v.physics.position.x + fwdX * localFwd + rightX * pushRight;
          rz = v.physics.position.z + fwdZ * localFwd + rightZ * pushRight;
        }
      }
    }

    const propRes = this.destructibles.resolvePlayerCollision(rx, rz, radius);
    return { x: propRes.x, z: propRes.z };
  };

  public enterVehicle(
    vehicle: VehicleEntity,
    player: PlayerController,
    twilightFactor = 0,
  ): void {
    const prevMode = vehicle.driverMode;
    if (prevMode === 'traffic' || prevMode === 'police') {
      const halfW = vehicle.physics.def.entry.bounds.width * 0.5;
      const rightX = -Math.cos(vehicle.physics.yaw);
      const rightZ = Math.sin(vehicle.physics.yaw);
      const ejectX = vehicle.physics.position.x - rightX * (halfW + 0.95);
      const ejectZ = vehicle.physics.position.z - rightZ * (halfW + 0.95);
      const awayYaw = Math.atan2(-rightX, -rightZ);

      // Briefly halt carjacked vehicle as driver is pulled out
      vehicle.physics.velX *= 0.18;
      vehicle.physics.velZ *= 0.18;
      vehicle.physics.forwardSpeed *= 0.18;
      vehicle.driverMode = 'player';

      this.callbacks.onCarjack?.(vehicle, prevMode, ejectX, ejectZ, awayYaw);
    } else {
      vehicle.driverMode = 'player';
    }

    this.activeVehicle = vehicle;
    player.active = false;
    player.velocityX = 0;
    player.velocityZ = 0;
    player.root.visible = false;

    vehicle.visuals.lightsOn = twilightFactor >= 0.35;
    if (vehicle.physics.def.tuning.hasLightbar) {
      vehicle.visuals.lightbarActive = true;
    }

    this.driveCamYaw = player.orbitYaw;
    this.driveCamPitch = THREE.MathUtils.clamp(player.orbitPitch, 0.08, 0.55);
    this.driveCamDist = BASE_DRIVE_CAM_DIST;
    this.manualOrbitIdleTime = 0.25;

    if (prevMode === 'parked') {
      this.callbacks.onToast?.(`已驾驶 ${vehicle.label} · [Space] 手刹漂移 · [F] 下车`, 3.0);
    }
  }

  public exitVehicle(player: PlayerController, collider: WorldCollider): void {
    const vehicle = this.activeVehicle;
    if (!vehicle) return;

    const halfW = vehicle.physics.def.entry.bounds.width * 0.5;
    const halfL = vehicle.physics.def.entry.bounds.length * 0.5;
    const rightX = -Math.cos(vehicle.physics.yaw);
    const rightZ = Math.sin(vehicle.physics.yaw);
    const fwdX = Math.sin(vehicle.physics.yaw);
    const fwdZ = Math.cos(vehicle.physics.yaw);

    const candidates: readonly [number, number][] = [
      [vehicle.physics.position.x - rightX * (halfW + 0.9), vehicle.physics.position.z - rightZ * (halfW + 0.9)],
      [vehicle.physics.position.x + rightX * (halfW + 0.9), vehicle.physics.position.z + rightZ * (halfW + 0.9)],
      [vehicle.physics.position.x - fwdX * (halfL + 1.0), vehicle.physics.position.z - fwdZ * (halfL + 1.0)],
      [vehicle.physics.position.x + fwdX * (halfL + 1.0), vehicle.physics.position.z + fwdZ * (halfL + 1.0)],
    ];

    let chosen = collider.resolveHorizontalCircle(candidates[0]![0], candidates[0]![1], 0.45);
    for (const [cx, cz] of candidates) {
      const test = collider.resolveHorizontalCircle(cx, cz, 0.45);
      if (!test.collided) {
        chosen = test;
        break;
      }
    }

    const groundY = collider.getGroundHeight(chosen.x, chosen.z);
    player.position.set(chosen.x, groundY, chosen.z);
    player.yaw = vehicle.physics.yaw;
    player.orbitYaw = this.driveCamYaw;
    player.orbitPitch = THREE.MathUtils.clamp(this.driveCamPitch, -0.1, 0.7);
    player.root.position.set(chosen.x, groundY, chosen.z);
    player.root.rotation.y = player.yaw;
    player.root.visible = true;
    player.active = true;

    vehicle.driverMode = 'parked';
    this.activeVehicle = null;
  }

  /**
   * Step player vehicle input & parked coasting vehicles.
   * Call AI vehicle updates (TrafficManager / PoliceDirector) right after this,
   * then call finalizeFrame() to resolve collisions, props, visuals & camera.
   */
  public stepPlayerAndParkedVehicles(
    dt: number,
    input: Input,
    player: PlayerController,
    collider: WorldCollider,
    twilightFactor = 0,
  ): void {
    // 1. [F] Enter / Carjack / Exit nearest vehicle
    if (input.consumePressed('KeyF')) {
      if (this.activeVehicle) {
        this.exitVehicle(player, collider);
      } else {
        const nearest = this.findNearestVehicle(player.position.x, player.position.z);
        if (nearest) {
          this.enterVehicle(nearest, player, twilightFactor);
        } else {
          this.callbacks.onToast?.('附近暂无可驾驶车辆（靠近车辆 3.2m 内按 F 上车/抢车）', 2.4);
        }
      }
    }

    // 2. [L] Toggle headlights / police lightbar when driving
    if (this.activeVehicle && input.consumePressed('KeyL')) {
      const v = this.activeVehicle;
      v.visuals.lightsOn = !v.visuals.lightsOn;
      if (v.physics.def.tuning.hasLightbar) {
        v.visuals.lightbarActive = v.visuals.lightsOn;
      }
      this.callbacks.onToast?.(
        v.visuals.lightsOn ? `${v.label} 车灯已开启` : `${v.label} 车灯已关闭`,
        2.0,
      );
    }

    // 3. Step player-driven & parked vehicles
    for (const v of this.vehicles) {
      if (v === this.activeVehicle) {
        let throttle = 0;
        let steer = 0;
        if (input.isAnyDown(['KeyW', 'ArrowUp'])) throttle += 1;
        if (input.isAnyDown(['KeyS', 'ArrowDown'])) throttle -= 1;
        if (input.isAnyDown(['KeyA', 'ArrowLeft'])) steer += 1;
        if (input.isAnyDown(['KeyD', 'ArrowRight'])) steer -= 1;
        const handbrake = input.isDown('Space');

        const events = v.physics.step(dt, { throttle, steer, handbrake }, collider);
        if (events.impactSpeed > 3.2) {
          this.callbacks.onVehicleImpact?.(events.impactSpeed, true);
        }
        if (events.impactSpeed > 6.5) {
          this.skidAndSmoke.emitImpactDust(
            v.physics.position.x,
            v.physics.position.y,
            v.physics.position.z,
            events.impactSpeed / 12,
          );
        }
      } else if (v.driverMode === 'parked') {
        const hasMomentum =
          Math.abs(v.physics.velX) > 0.04 ||
          Math.abs(v.physics.velZ) > 0.04 ||
          !v.physics.grounded;
        if (hasMomentum) {
          v.physics.step(dt, { throttle: 0, steer: 0, handbrake: true }, collider);
        } else {
          v.physics.isBraking = false;
          v.physics.isReversing = false;
          v.physics.isDrifting = false;
        }
      }
    }
  }

  public finalizeFrame(
    dt: number,
    input: Input,
    collider: WorldCollider,
    camera: THREE.PerspectiveCamera,
    twilightFactor: number,
  ): void {
    // 1. Vehicle-to-vehicle impulse collisions
    this.resolveVehicleToVehicleCollisions();

    // 2. Destructible hydrants & crates physics + wanted triggers
    this.destructibles.step(
      dt,
      this.vehicles.map((v) => ({
        physics: v.physics,
        isPlayerControlled: v === this.activeVehicle,
      })),
      collider,
      this.skidAndSmoke,
      this.callbacks.onPropDestroyed,
    );

    // 3. Sync visuals, active headlight SpotLights & skid/smoke effects
    for (const v of this.vehicles) {
      v.visuals.sync(v.physics, dt, twilightFactor);
      this.skidAndSmoke.recordVehicle(v.physics, dt);
    }
    this.updateHeadlightSpotLights(twilightFactor);
    this.skidAndSmoke.update(dt, camera);

    // 4. Camera management (driving chase camera + smooth FOV recovery on foot)
    if (this.activeVehicle) {
      this.updateDrivingCamera(dt, input, this.activeVehicle, collider, camera);
    } else if (Math.abs(camera.fov - BASE_ONFOOT_FOV) > 0.05) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, BASE_ONFOOT_FOV, 1 - Math.exp(-8 * dt));
      camera.updateProjectionMatrix();
    }
  }

  public getCameraFocusPosition(player: PlayerController): { x: number; z: number } {
    if (this.activeVehicle) {
      return {
        x: this.activeVehicle.physics.position.x,
        z: this.activeVehicle.physics.position.z,
      };
    }
    return { x: player.position.x, z: player.position.z };
  }

  public getPlayerVelocity(player: PlayerController): { vx: number; vz: number; speed: number } {
    if (this.activeVehicle) {
      return {
        vx: this.activeVehicle.physics.velX,
        vz: this.activeVehicle.physics.velZ,
        speed: this.activeVehicle.physics.totalSpeed,
      };
    }
    return {
      vx: player.velocityX,
      vz: player.velocityZ,
      speed: Math.hypot(player.velocityX, player.velocityZ),
    };
  }

  public getHudSnapshot(player: PlayerController): DrivingHudSnapshot {
    const vehicleBlips: VehicleMapBlip[] = this.vehicles.map((v) => ({
      id: v.id,
      typeId: v.typeId,
      driverMode: v.driverMode,
      lightbarActive: v.visuals.lightbarActive,
      x: v.physics.position.x,
      z: v.physics.position.z,
      yaw: v.physics.yaw,
      isCurrent: v === this.activeVehicle,
    }));

    if (this.activeVehicle) {
      const p = this.activeVehicle.physics;
      const speedKmh = Math.round(p.totalSpeed * 3.6);
      let gear = 'N';
      if (p.forwardSpeed < -0.5) gear = 'R';
      else if (p.totalSpeed > 0.8) {
        const ratio = p.totalSpeed / p.def.tuning.maxSpeed;
        gear = `D${Math.min(5, Math.max(1, Math.ceil(ratio * 5)))}`;
      }
      return {
        isDriving: true,
        vehicleLabel: this.activeVehicle.label,
        vehicleType: this.activeVehicle.typeId,
        speedKmh,
        gear,
        isDrifting: p.isDrifting,
        surface: p.surface,
        lightsOn: this.activeVehicle.visuals.lightsOn,
        nearestEnterable: null,
        vehicleBlips,
      };
    }

    const nearest = this.findNearestVehicle(player.position.x, player.position.z);
    return {
      isDriving: false,
      vehicleLabel: null,
      vehicleType: null,
      speedKmh: 0,
      gear: 'N',
      isDrifting: false,
      surface: null,
      lightsOn: false,
      nearestEnterable: nearest
        ? {
            label: nearest.label,
            dist: distanceToVehicleOBB(player.position.x, player.position.z, nearest),
            isCarjack: nearest.driverMode === 'traffic' || nearest.driverMode === 'police',
          }
        : null,
      vehicleBlips,
    };
  }

  private resolveVehicleToVehicleCollisions(): void {
    const count = this.vehicles.length;
    for (let i = 0; i < count; i++) {
      const a = this.vehicles[i]!;
      for (let j = i + 1; j < count; j++) {
        const b = this.vehicles[j]!;
        const dx = b.physics.position.x - a.physics.position.x;
        const dz = b.physics.position.z - a.physics.position.z;
        const minDist =
          (a.physics.def.entry.bounds.length + b.physics.def.entry.bounds.length) * 0.34;
        const distSq = dx * dx + dz * dz;
        if (distSq >= minDist * minDist || distSq < 1e-6) continue;

        const dist = Math.sqrt(distSq);
        const nx = dx / dist;
        const nz = dz / dist;
        const overlap = minDist - dist;

        const invMassA = 1 / a.physics.def.tuning.mass;
        const invMassB = 1 / b.physics.def.tuning.mass;
        const invMassSum = invMassA + invMassB;

        a.physics.position.x -= nx * overlap * (invMassA / invMassSum);
        a.physics.position.z -= nz * overlap * (invMassA / invMassSum);
        b.physics.position.x += nx * overlap * (invMassB / invMassSum);
        b.physics.position.z += nz * overlap * (invMassB / invMassSum);

        const rvx = b.physics.velX - a.physics.velX;
        const rvz = b.physics.velZ - a.physics.velZ;
        const velAlongNormal = rvx * nx + rvz * nz;

        const playerInvolved = a === this.activeVehicle || b === this.activeVehicle;
        const playerVeh = playerInvolved ? (a === this.activeVehicle ? a : b) : null;
        const otherVeh = playerInvolved ? (a === this.activeVehicle ? b : a) : null;
        const copVeh = otherVeh && otherVeh.driverMode === 'police' ? otherVeh : null;

        // Capture pre-impulse player velocity toward the other vehicle for aggressor detection
        const nxToOther = a === this.activeVehicle ? nx : -nx;
        const nzToOther = a === this.activeVehicle ? nz : -nz;
        const playerTotalSpeed = playerVeh ? playerVeh.physics.totalSpeed : 0;
        const playerTowardOther = playerVeh
          ? playerVeh.physics.velX * nxToOther + playerVeh.physics.velZ * nzToOther
          : 0;
        const playerIsBraking = playerVeh ? playerVeh.physics.isBraking : false;

        if (velAlongNormal < 0) {
          const restitution = 0.25;
          const jImpulse = (-(1 + restitution) * velAlongNormal) / invMassSum;
          a.physics.velX -= jImpulse * invMassA * nx;
          a.physics.velZ -= jImpulse * invMassA * nz;
          b.physics.velX += jImpulse * invMassB * nx;
          b.physics.velZ += jImpulse * invMassB * nz;

          const impact = -velAlongNormal;
          if (impact > 3.2 && playerInvolved) {
            this.callbacks.onVehicleImpact?.(impact, true);
          }
          if (impact > 5.0) {
            this.skidAndSmoke.emitImpactDust(
              (a.physics.position.x + b.physics.position.x) * 0.5,
              a.physics.position.y,
              (a.physics.position.z + b.physics.position.z) * 0.5,
              Math.min(1.5, impact / 10),
            );
          }

          if (copVeh && playerVeh) {
            // Damp police car forward momentum on impact so it doesn't endlessly bulldoze the player
            const copDamp = impact > 3.0 ? 0.35 : 0.55;
            copVeh.physics.velX *= copDamp;
            copVeh.physics.velZ *= copDamp;
            copVeh.physics.forwardSpeed *= copDamp;
            this.callbacks.onPoliceImpact?.(copVeh, impact);

            // Only escalate Wanted when the player actively rams the police car
            if (
              impact > 4.0 &&
              !playerIsBraking &&
              playerTotalSpeed > 6.5 &&
              playerTowardOther > 6.5
            ) {
              this.callbacks.onPoliceRam?.();
            }
          } else if (
            playerVeh &&
            otherVeh &&
            impact > 5.0 &&
            !playerIsBraking &&
            playerTotalSpeed > 5.0 &&
            playerTowardOther > 4.0
          ) {
            this.callbacks.onTrafficCrash?.(impact);
          }
        } else if (copVeh && playerVeh && copVeh.physics.totalSpeed > 2.2) {
          // Sustained contact: damp police momentum and trigger recovery cooldown
          copVeh.physics.velX *= 0.6;
          copVeh.physics.velZ *= 0.6;
          copVeh.physics.forwardSpeed *= 0.6;
          this.callbacks.onPoliceImpact?.(copVeh, 2.0);
        }
      }
    }
  }

  private updateDrivingCamera(
    dt: number,
    input: Input,
    vehicle: VehicleEntity,
    collider: WorldCollider,
    camera: THREE.PerspectiveCamera,
  ): void {
    const { dx, dy } = input.consumeLookDelta();
    if (dx !== 0 || dy !== 0) {
      this.driveCamYaw -= dx * 0.0018;
      this.driveCamPitch = THREE.MathUtils.clamp(this.driveCamPitch + dy * 0.0014, -0.05, 0.72);
      this.manualOrbitIdleTime = 0;
    } else {
      this.manualOrbitIdleTime += dt;
    }

    const wheel = input.consumeWheelDelta();
    if (wheel !== 0) {
      this.driveCamDist = THREE.MathUtils.clamp(this.driveCamDist + wheel * 0.0035, 5.4, 11.0);
    }

    const p = vehicle.physics;
    if (!input.isOrbitActive() && this.manualOrbitIdleTime > 0.65 && p.totalSpeed > 1.8) {
      const targetYaw = p.forwardSpeed >= -1.0 ? p.yaw : p.yaw + Math.PI;
      const diff = shortestAngleDiff(this.driveCamYaw, targetYaw);
      const alignRate = THREE.MathUtils.lerp(2.2, 4.6, Math.min(1, p.totalSpeed / 18));
      this.driveCamYaw += diff * (1 - Math.exp(-alignRate * dt));
    }

    const speedNorm = THREE.MathUtils.clamp(p.totalSpeed / 18, 0, 1);
    const targetFov = THREE.MathUtils.lerp(BASE_ONFOOT_FOV, MAX_DRIVE_FOV, speedNorm);
    camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-6.5 * dt));
    camera.updateProjectionMatrix();

    const desiredDist = this.driveCamDist + speedNorm * 1.4;
    const fwdX = Math.sin(p.yaw);
    const fwdZ = Math.cos(p.yaw);
    this.lookTarget.set(
      p.position.x + fwdX * (speedNorm * 0.7),
      p.position.y + 1.32,
      p.position.z + fwdZ * (speedNorm * 0.7),
    );

    const cosP = Math.cos(this.driveCamPitch);
    const sinP = Math.sin(this.driveCamPitch);
    this.camDir.set(
      -Math.sin(this.driveCamYaw) * cosP,
      sinP,
      -Math.cos(this.driveCamYaw) * cosP,
    );
    this.camDir.normalize();

    const hitDist = collider.raycastObstacle(this.lookTarget, this.camDir, desiredDist);
    const clampedDist = hitDist !== null ? Math.max(2.2, hitDist - 0.45) : desiredDist;

    this.camPos.copy(this.lookTarget).addScaledVector(this.camDir, clampedDist);
    const minCamY = collider.getGroundHeight(this.camPos.x, this.camPos.z) + 0.55;
    if (this.camPos.y < minCamY) {
      this.camPos.y = minCamY;
    }

    const lagAlpha = 1 - Math.exp(-11.5 * dt);
    camera.position.lerp(this.camPos, lagAlpha);
    camera.lookAt(this.lookTarget);
  }

  private updateHeadlightSpotLights(twilightFactor: number): void {
    const v = this.activeVehicle;
    if (!v || !v.visuals.lightsOn) {
      this.spotLeft.intensity = 0;
      this.spotRight.intensity = 0;
      return;
    }

    v.visuals.getHeadlightWorldAnchors(this.tmpHeadL, this.tmpHeadR, this.tmpHeadDir);
    const intensity = THREE.MathUtils.lerp(10, 26, twilightFactor);

    this.spotLeft.position.copy(this.tmpHeadL);
    this.spotLeft.target.position.copy(this.tmpHeadL).addScaledVector(this.tmpHeadDir, 12);
    this.spotLeft.intensity = intensity;

    this.spotRight.position.copy(this.tmpHeadR);
    this.spotRight.target.position.copy(this.tmpHeadR).addScaledVector(this.tmpHeadDir, 12);
    this.spotRight.intensity = intensity;
  }
}
