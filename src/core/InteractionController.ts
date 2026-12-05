import * as THREE from 'three';
import { type AssetLoader } from '../core/AssetLoader';
import { type Input } from '../core/Input';
import { type PlayerController } from '../entities/PlayerController';
import { type WorldCollider } from '../physics/WorldCollider';
import { SkidAndSmoke } from '../vehicles/SkidAndSmoke';
import { VehicleCatalog, type VehicleTypeId } from '../vehicles/VehicleCatalog';
import { type SurfaceType, VehiclePhysics } from '../vehicles/VehiclePhysics';
import { VehicleVisuals } from '../vehicles/VehicleVisuals';
import { type KnockablePropSpec } from '../world/StreetDressing';
import { getGroundHeight } from '../world/WorldLayout';

export interface VehicleSpawnSpec {
  typeId: VehicleTypeId;
  x: number;
  z: number;
  yaw: number;
  paintHex?: string;
}

export interface VehicleEntity {
  id: string;
  typeId: VehicleTypeId;
  label: string;
  physics: VehiclePhysics;
  visuals: VehicleVisuals;
}

export interface VehicleMapBlip {
  id: string;
  typeId: VehicleTypeId;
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
  nearestEnterable: { label: string; dist: number } | null;
  vehicleBlips: VehicleMapBlip[];
}

interface DynamicPropBody {
  spec: KnockablePropSpec;
  intact: boolean;
  settled: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rotX: number;
  rotY: number;
  rotZ: number;
  angX: number;
  angY: number;
  angZ: number;
  geyserTimer: number;
  geyserTick: number;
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

  private readonly props: DynamicPropBody[] = [];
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
  private toastCallback: ((msg: string, dur?: number) => void) | null = null;

  private constructor(vehicles: VehicleEntity[], propSpecs: KnockablePropSpec[]) {
    this.vehiclesGroup.name = 'Vehicles';
    for (const v of vehicles) {
      this.vehiclesGroup.add(v.visuals.root);
      this.vehicles.push(v);
    }

    // Dual shared headlight SpotLights for the active vehicle (intensity=0 when off to avoid shader recompiles)
    this.spotLeft = new THREE.SpotLight(0xfff1c4, 0, 28, Math.PI * 0.22, 0.58, 1.5);
    this.spotRight = new THREE.SpotLight(0xfff1c4, 0, 28, Math.PI * 0.22, 0.58, 1.5);
    this.vehiclesGroup.add(this.spotLeft, this.spotLeft.target, this.spotRight, this.spotRight.target);
    for (const spec of propSpecs) {
      this.props.push({
        spec,
        intact: true,
        settled: false,
        x: spec.x,
        y: spec.y,
        z: spec.z,
        vx: 0,
        vy: 0,
        vz: 0,
        rotX: 0,
        rotY: spec.yaw,
        rotZ: 0,
        angX: 0,
        angY: 0,
        angZ: 0,
        geyserTimer: 0,
        geyserTick: 0,
      });
    }
  }

  public static async create(
    assets: AssetLoader,
    spawns: readonly VehicleSpawnSpec[],
    propSpecs: KnockablePropSpec[],
  ): Promise<InteractionController> {
    const catalog = await VehicleCatalog.loadAll(assets);
    const entities: VehicleEntity[] = await Promise.all(
      spawns.map(async (sp, idx) => {
        const def = catalog.getDefinition(sp.typeId);
        const physics = new VehiclePhysics(def, sp.x, sp.z, sp.yaw);
        const visuals = await VehicleVisuals.create(assets, def, sp.paintHex);
        visuals.sync(physics, 0.016, 0);
        return {
          id: `${sp.typeId}_${idx}`,
          typeId: sp.typeId,
          label: def.tuning.label,
          physics,
          visuals,
        };
      }),
    );

    return new InteractionController(entities, propSpecs);
  }

  public setToastCallback(cb: (msg: string, dur?: number) => void): void {
    this.toastCallback = cb;
  }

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
          // Push toward nearest side
          const pushRight = localRight >= 0 ? halfW + radius : -(halfW + radius);
          rx = v.physics.position.x + fwdX * localFwd + rightX * pushRight;
          rz = v.physics.position.z + fwdZ * localFwd + rightZ * pushRight;
        }
      }
    }

    for (const p of this.props) {
      if (!p.intact) continue;
      const dx = rx - p.x;
      const dz = rz - p.z;
      const minDist = radius + p.spec.radius;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist) {
        const dist = Math.max(1e-4, Math.sqrt(distSq));
        const push = minDist - dist;
        rx += (dx / dist) * push;
        rz += (dz / dist) * push;
      }
    }

    return { x: rx, z: rz };
  };

  public enterVehicle(vehicle: VehicleEntity, player: PlayerController): void {
    this.activeVehicle = vehicle;
    player.active = false;
    player.root.visible = false;

    vehicle.visuals.lightsOn = true;
    if (vehicle.physics.def.tuning.hasLightbar) {
      vehicle.visuals.lightbarActive = true;
    }

    this.driveCamYaw = player.orbitYaw;
    this.driveCamPitch = THREE.MathUtils.clamp(player.orbitPitch, 0.08, 0.55);
    this.driveCamDist = BASE_DRIVE_CAM_DIST;
    this.manualOrbitIdleTime = 0.25;

    this.toastCallback?.(`已驾驶 ${vehicle.label} · [Space] 手刹漂移 · [F] 下车`, 3.0);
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

    // Try driver-side (+X left) first, then passenger-side (-X right), then rear/front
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

    this.activeVehicle = null;
  }

  public update(
    dt: number,
    input: Input,
    player: PlayerController,
    collider: WorldCollider,
    camera: THREE.PerspectiveCamera,
    twilightFactor: number,
  ): void {
    // 1. [F] Enter / Exit nearest vehicle
    if (input.consumePressed('KeyF')) {
      if (this.activeVehicle) {
        this.exitVehicle(player, collider);
      } else {
        const nearest = this.findNearestVehicle(player.position.x, player.position.z);
        if (nearest) {
          this.enterVehicle(nearest, player);
        } else {
          this.toastCallback?.('附近暂无可驾驶车辆（靠近车辆 3.2m 内按 F 上车）', 2.4);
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
      this.toastCallback?.(
        v.visuals.lightsOn ? `${v.label} 车灯已开启` : `${v.label} 车灯已关闭`,
        2.0,
      );
    }

    // 3. Step all vehicles (active driven vs parked coasting)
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
        if (events.impactSpeed > 6.5) {
          this.skidAndSmoke.emitImpactDust(
            v.physics.position.x,
            v.physics.position.y,
            v.physics.position.z,
            events.impactSpeed / 12,
          );
        }
      } else {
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

    // 4. Vehicle-to-vehicle impulse collisions
    this.resolveVehicleToVehicleCollisions();

    // 5. Vehicle-to-prop impulse collisions & flying prop simulation
    this.updateDynamicProps(dt, collider);

    // 6. Sync visuals, active headlight SpotLights & skid/smoke effects
    for (const v of this.vehicles) {
      v.visuals.sync(v.physics, dt, twilightFactor);
      this.skidAndSmoke.recordVehicle(v.physics, dt);
    }
    this.updateHeadlightSpotLights(twilightFactor);
    this.skidAndSmoke.update(dt, camera);

    // 7. Camera management (driving chase camera + smooth FOV recovery on foot)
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

  public getHudSnapshot(player: PlayerController): DrivingHudSnapshot {
    const vehicleBlips: VehicleMapBlip[] = this.vehicles.map((v) => ({
      id: v.id,
      typeId: v.typeId,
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
        if (velAlongNormal < 0) {
          const restitution = 0.25;
          const jImpulse = (-(1 + restitution) * velAlongNormal) / invMassSum;
          a.physics.velX -= jImpulse * invMassA * nx;
          a.physics.velZ -= jImpulse * invMassA * nz;
          b.physics.velX += jImpulse * invMassB * nx;
          b.physics.velZ += jImpulse * invMassB * nz;

          if (-velAlongNormal > 5.0) {
            this.skidAndSmoke.emitImpactDust(
              (a.physics.position.x + b.physics.position.x) * 0.5,
              a.physics.position.y,
              (a.physics.position.z + b.physics.position.z) * 0.5,
              Math.min(1.5, -velAlongNormal / 10),
            );
          }
        }
      }
    }
  }

  private updateDynamicProps(dt: number, collider: WorldCollider): void {
    for (const p of this.props) {
      if (p.intact) {
        for (const v of this.vehicles) {
          if (v.physics.totalSpeed < 1.0) continue;
          const fwdX = Math.sin(v.physics.yaw);
          const fwdZ = Math.cos(v.physics.yaw);
          const halfSpan = v.physics.getAxleHalfSpan();
          const hitRadius = v.physics.getAxleRadius() + p.spec.radius;

          let hit = false;
          for (const sign of [1, -1] as const) {
            const ax = v.physics.position.x + fwdX * halfSpan * sign;
            const az = v.physics.position.z + fwdZ * halfSpan * sign;
            if (Math.hypot(p.x - ax, p.z - az) < hitRadius) {
              hit = true;
              break;
            }
          }
          if (!hit) continue;

          // Launch prop away from vehicle impact
          p.intact = false;
          const outX = p.x - v.physics.position.x;
          const outZ = p.z - v.physics.position.z;
          const outLen = Math.max(0.1, Math.hypot(outX, outZ));
          const speed = v.physics.totalSpeed;

          p.vx = v.physics.velX * 1.18 + (outX / outLen) * (3.5 + speed * 0.2);
          p.vz = v.physics.velZ * 1.18 + (outZ / outLen) * (3.5 + speed * 0.2);
          p.vy = 3.8 + Math.min(5.5, speed * 0.26);
          p.angX = (Math.random() - 0.5) * 11;
          p.angY = (Math.random() - 0.5) * 9;
          p.angZ = (Math.random() - 0.5) * 11;

          // Vehicle velocity scrub
          const scrub = p.spec.kind === 'hydrant' ? 0.9 : 0.95;
          v.physics.velX *= scrub;
          v.physics.velZ *= scrub;

          if (p.spec.kind === 'hydrant') {
            p.geyserTimer = 2.0;
            this.skidAndSmoke.emitWaterBurst(p.spec.x, p.spec.y, p.spec.z);
          } else {
            this.skidAndSmoke.emitImpactDust(p.x, p.y, p.z, 1.0);
          }
          break;
        }
        continue;
      }

      if (p.geyserTimer > 0) {
        p.geyserTimer -= dt;
        p.geyserTick += dt;
        if (p.geyserTick >= 0.14) {
          p.geyserTick = 0;
          this.skidAndSmoke.emitWaterBurst(p.spec.x, p.spec.y, p.spec.z);
        }
      }

      if (p.settled) continue;

      p.vy -= 18.5 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rotX += p.angX * dt;
      p.rotY += p.angY * dt;
      p.rotZ += p.angZ * dt;

      const resolved = collider.resolveHorizontalCircle(p.x, p.z, p.spec.radius);
      if (resolved.collided) {
        p.vx *= -0.35;
        p.vz *= -0.35;
        p.x = resolved.x;
        p.z = resolved.z;
      }

      const groundY = getGroundHeight(p.x, p.z) - p.spec.minY + 0.15;
      if (p.y <= groundY) {
        p.y = groundY;
        if (Math.abs(p.vy) > 2.2) {
          p.vy = -p.vy * 0.34;
          p.vx *= 0.65;
          p.vz *= 0.65;
          p.angX *= 0.6;
          p.angY *= 0.6;
          p.angZ *= 0.6;
        } else {
          p.vy = 0;
          p.vx *= Math.exp(-7.5 * dt);
          p.vz *= Math.exp(-7.5 * dt);
          p.angX *= Math.exp(-8.0 * dt);
          p.angY *= Math.exp(-8.0 * dt);
          p.angZ *= Math.exp(-8.0 * dt);
          if (Math.hypot(p.vx, p.vz) < 0.12) {
            p.settled = true;
          }
        }
      }

      p.spec.mesh.position.set(p.x, p.y, p.z);
      p.spec.mesh.rotation.set(p.rotX, p.rotY, p.rotZ);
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

    // Smooth auto-behind alignment when driving and not actively orbiting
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
    const intensity = THREE.MathUtils.lerp(24, 52, twilightFactor);

    this.spotLeft.position.copy(this.tmpHeadL);
    this.spotLeft.target.position.copy(this.tmpHeadL).addScaledVector(this.tmpHeadDir, 12);
    this.spotLeft.intensity = intensity;

    this.spotRight.position.copy(this.tmpHeadR);
    this.spotRight.target.position.copy(this.tmpHeadR).addScaledVector(this.tmpHeadDir, 12);
    this.spotRight.intensity = intensity;
  }
}
