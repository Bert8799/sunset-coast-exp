import * as THREE from 'three';
import type { VehicleId, VehicleSnapshot } from '../types/protocol';
import { DriftFXEntity } from '../entities/DriftFXEntity';
import { VEHICLE_DIMENSIONS } from '../entities/vehicleSpecs';

interface WheelSample {
  x: number;
  z: number;
}

/**
 * Drift, sand-spray and water-jet emission rules. Reads the vehicle snapshot
 * and writes only pooled visual resources; all counts are cumulative so the
 * deterministic replay can assert that the effect actually fired.
 */
export class DriftFX {
  private readonly entity: DriftFXEntity;
  private readonly lastSkid: Array<WheelSample | null> = [null, null];
  private readonly rearWheels: [WheelSample, WheelSample] = [
    { x: 0, z: 0 },
    { x: 0, z: 0 },
  ];
  private sprayAccumulator = 0;
  private sprayIndex = 0;
  private dustAccumulator = 0;
  private dustIndex = 0;
  private splashCooldown = 0;

  constructor(scene: THREE.Scene) {
    this.entity = new DriftFXEntity(scene);
  }

  get skidMarkCount(): number {
    return this.entity.skidCount;
  }

  get smokeCount(): number {
    return this.entity.smokeCount;
  }

  get sandSprayCount(): number {
    return this.entity.sandCount;
  }

  update(dt: number, vehicle: VehicleSnapshot): void {
    if (!vehicle.activeId) {
      this.lastSkid[0] = null;
      this.lastSkid[1] = null;
      this.entity.update(dt);
      return;
    }
    const dimensions = VEHICLE_DIMENSIONS[vehicle.activeId as VehicleId];
    const cos = Math.cos(vehicle.yaw);
    const sin = Math.sin(vehicle.yaw);
    const velocityX = Math.sin(vehicle.yaw) * vehicle.speed;
    const velocityZ = Math.cos(vehicle.yaw) * vehicle.speed;
    const rearZ = -dimensions.wheelbase / 2;
    const halfTrack = dimensions.track / 2;
    this.rearWheels[0].x = vehicle.x + halfTrack * cos + rearZ * sin;
    this.rearWheels[0].z = vehicle.z - halfTrack * sin + rearZ * cos;
    this.rearWheels[1].x = vehicle.x - halfTrack * cos + rearZ * sin;
    this.rearWheels[1].z = vehicle.z + halfTrack * sin + rearZ * cos;
    const ground = vehicle.y + 0.02;

    const leavingTracks = vehicle.speed > 3.5 && (vehicle.driftActive || vehicle.onSand);
    if (leavingTracks) {
      const spacing = vehicle.driftActive ? 0.2 : 0.5;
      for (let index = 0; index < this.rearWheels.length; index += 1) {
        const wheel = this.rearWheels[index]!;
        const previous = this.lastSkid[index];
        if (!previous || Math.hypot(wheel.x - previous.x, wheel.z - previous.z) >= spacing) {
          this.entity.addSkid(wheel.x, ground, wheel.z, vehicle.yaw);
          this.lastSkid[index] = { x: wheel.x, z: wheel.z };
        }
        if (vehicle.driftActive) {
          this.entity.puffSmoke(wheel.x, ground, wheel.z, velocityX, velocityZ);
        }
      }
    } else {
      this.lastSkid[0] = null;
      this.lastSkid[1] = null;
    }

    if (vehicle.onSand && vehicle.speed > 2.5) {
      this.sprayAccumulator += dt * (22 + Math.min(46, vehicle.speed * 1.7));
      while (this.sprayAccumulator >= 1) {
        this.sprayAccumulator -= 1;
        const wheel = this.rearWheels[this.sprayIndex % 2]!;
        this.sprayIndex += 1;
        this.entity.spraySand(wheel.x, ground, wheel.z, velocityX * 0.35, velocityZ * 0.35);
      }
    } else {
      this.sprayAccumulator = 0;
    }

    if (vehicle.onSand && vehicle.speed > 6) {
      this.dustAccumulator += dt * 13;
      while (this.dustAccumulator >= 1) {
        this.dustAccumulator -= 1;
        const wheel = this.rearWheels[this.dustIndex % 2]!;
        this.dustIndex += 1;
        this.entity.puffDust(wheel.x, ground, wheel.z, velocityX * 0.25, velocityZ * 0.25);
      }
    } else {
      this.dustAccumulator = 0;
    }

    this.splashCooldown = Math.max(0, this.splashCooldown - dt);
    if (vehicle.x > 94 && vehicle.speed > 4 && this.splashCooldown === 0) {
      this.splashCooldown = 0.22;
      this.entity.spawnSplash(vehicle.x + 1.2, vehicle.y + 0.1, vehicle.z);
    }

    this.entity.update(dt);
  }

  spawnGeyser(x: number, y: number, z: number): void {
    this.entity.spawnGeyser(x, y, z);
  }

  /** Small dust/scuff burst for a vehicle-pedestrian or vehicle-vehicle hit. */
  spawnImpact(x: number, y: number, z: number, vx: number, vz: number): void {
    this.entity.puffDust(x, y + 0.12, z, vx * 0.8, vz * 0.8);
    this.entity.puffDust(x, y + 0.24, z, vx * 0.45, vz * 0.45);
  }

  dispose(): void {
    this.entity.dispose();
  }
}
