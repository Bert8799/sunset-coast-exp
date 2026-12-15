import * as THREE from 'three';
import { type CollisionWorld } from '../world/CollisionWorld';
import { SEAWALL_X, getGroundHeight, isOnRoadSurface } from '../world/WorldLayout';
import { type VehicleDefinition } from './VehicleCatalog';

export type SurfaceType = 'asphalt' | 'cobble' | 'grass' | 'sand';

export interface VehicleControlInput {
  throttle: number;
  steer: number;
  handbrake: boolean;
}

export interface VehicleStepEvents {
  impactSpeed: number;
  impactNormalX: number;
  impactNormalZ: number;
}

function detectSurface(x: number, z: number): SurfaceType {
  if (x >= SEAWALL_X - 0.5) return 'sand';
  if (isOnRoadSurface(x, z)) return 'asphalt';
  if (x > 52 && x < SEAWALL_X) return 'grass';
  return 'cobble';
}

export class VehiclePhysics {
  onHardImpact?: (speed: number, ownerId?: string) => void;
  public readonly definition: VehicleDefinition;
  public readonly position = new THREE.Vector3();
  public yaw: number;

  public velX = 0;
  public velZ = 0;
  public velY = 0;
  public yawRate = 0;

  public steerAngle = 0;
  public frontWheelSpin = 0;
  public rearWheelSpin = 0;

  public terrainPitch = 0;
  public terrainRoll = 0;
  public bodyPitch = 0;
  public bodyRoll = 0;
  public bodyHeave = 0;
  private bodyPitchVel = 0;
  private bodyRollVel = 0;
  private bodyHeaveVel = 0;

  public forwardSpeed = 0;
  public lateralSpeed = 0;
  public totalSpeed = 0;
  public slipAngle = 0;
  public driftIntensity = 0;
  public isDrifting = false;
  public isBraking = false;
  public isReversing = false;
  public handbrake = false;
  public grounded = true;
  public surface: SurfaceType = 'asphalt';

  private previousForwardSpeed = 0;

  constructor(definition: VehicleDefinition, x: number, z: number, yaw: number) {
    this.definition = definition;
    this.yaw = yaw;
    this.position.set(x, getGroundHeight(x, z), z);
    this.surface = detectSurface(x, z);
    this.sampleTerrain(0.016, true);
  }

  public getForward(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  public getRight(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
  }

  public getAxleRadius(): number {
    return this.definition.entry.bounds.width * 0.48;
  }

  public getAxleHalfSpan(): number {
    return Math.max(0.7, this.definition.entry.bounds.length * 0.5 - this.getAxleRadius());
  }

  public getWheelWorldPosition(
    wheel: 'fl' | 'fr' | 'rl' | 'rr',
    out = new THREE.Vector3(),
  ): THREE.Vector3 {
    const offset = this.definition.wheels[wheel];
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const x = this.position.x + offset.x * cos + offset.z * sin;
    const z = this.position.z - offset.x * sin + offset.z * cos;
    return out.set(x, getGroundHeight(x, z), z);
  }

  public step(
    dt: number,
    input: VehicleControlInput,
    collision: CollisionWorld,
    ignoreOwnerId?: string,
    blockBeach = false,
  ): VehicleStepEvents {
    const handling = this.definition.handling;
    const step = Math.min(Math.max(dt, 1e-4), 0.05);

    this.surface = detectSurface(this.position.x, this.position.z);
    const sand = this.surface === 'sand';
    const grass = this.surface === 'grass';

    const forwardX = Math.sin(this.yaw);
    const forwardZ = Math.cos(this.yaw);
    const rightX = -Math.cos(this.yaw);
    const rightZ = Math.sin(this.yaw);

    let forwardSpeed = this.velX * forwardX + this.velZ * forwardZ;
    let lateralSpeed = this.velX * rightX + this.velZ * rightZ;

    const speedRatio = Math.min(1, Math.abs(forwardSpeed) / handling.maxSpeed);
    const maxSteer = handling.steerMaxRad * THREE.MathUtils.lerp(
      1.0,
      handling.highSpeedSteerScale,
      speedRatio,
    );
    const targetSteer = input.steer * maxSteer;
    const steerDelta = targetSteer - this.steerAngle;
    const maxSteerStep = handling.steerRate * step;
    if (Math.abs(steerDelta) <= maxSteerStep) {
      this.steerAngle = targetSteer;
    } else {
      this.steerAngle += Math.sign(steerDelta) * maxSteerStep;
    }

    this.handbrake = input.handbrake;
    this.isBraking = false;
    this.isReversing = false;

    const speedCap = sand
      ? handling.maxSpeed * handling.sandSpeedFactor
      : grass
        ? handling.maxSpeed * 0.88
        : handling.maxSpeed;
    const surfaceDrag = sand ? handling.sandDrag : grass ? 0.55 : 0;

    if (input.throttle > 0.02) {
      if (forwardSpeed < -0.8) {
        forwardSpeed = Math.min(0, forwardSpeed + handling.brakeDecel * input.throttle * step);
        this.isBraking = true;
      } else {
        const powerScale = 1 - 0.35 * Math.pow(Math.max(0, forwardSpeed) / speedCap, 2);
        const acceleration = handling.accel * input.throttle * Math.max(0.15, powerScale);
        forwardSpeed = Math.min(speedCap, forwardSpeed + acceleration * step);
      }
    } else if (input.throttle < -0.02) {
      if (forwardSpeed > 0.8) {
        forwardSpeed = Math.max(
          0,
          forwardSpeed - handling.brakeDecel * -input.throttle * step,
        );
        this.isBraking = true;
      } else {
        forwardSpeed = Math.max(
          -handling.reverseSpeed,
          forwardSpeed + handling.accel * 0.72 * input.throttle * step,
        );
        this.isReversing = true;
      }
    } else {
      forwardSpeed *= Math.exp(-(handling.coastDrag + (sand ? 0.45 : 0)) * step);
      if (Math.abs(forwardSpeed) < 0.06 && Math.abs(lateralSpeed) < 0.06) {
        forwardSpeed = 0;
        lateralSpeed = 0;
      }
    }

    if (surfaceDrag > 0 && Math.abs(forwardSpeed) > 0.2) {
      const loss = Math.min(
        Math.abs(forwardSpeed),
        surfaceDrag * (0.35 + 0.65 * speedRatio) * step,
      );
      forwardSpeed -= Math.sign(forwardSpeed) * loss;
    }

    const throttleForward = input.throttle > 0.05;
    if (this.handbrake) {
      if (!throttleForward) {
        this.isBraking = true;
        const loss = Math.min(Math.abs(forwardSpeed), handling.handbrakeDrag * step);
        forwardSpeed -= Math.sign(forwardSpeed) * loss;
      } else if (Math.abs(forwardSpeed) > 0.5) {
        forwardSpeed -= Math.sign(forwardSpeed) * Math.min(Math.abs(forwardSpeed), 0.35 * step);
      }
    }

    const gripScale = sand ? handling.sandGripFactor : grass ? 0.85 : 1.0;
    const slipBefore =
      Math.abs(forwardSpeed) > 0.4 || Math.abs(lateralSpeed) > 0.4
        ? Math.atan2(Math.abs(lateralSpeed), Math.max(0.8, Math.abs(forwardSpeed)))
        : 0;
    const slideSign = Math.abs(lateralSpeed) > 0.35 ? Math.sign(lateralSpeed) : 0;
    const steerSign = Math.abs(input.steer) > 0.05 ? Math.sign(input.steer) : 0;
    const directionSign = forwardSpeed >= -0.2 ? 1 : -1;
    const counterSteering =
      this.handbrake && slideSign !== 0 && steerSign !== 0 &&
      steerSign * slideSign * directionSign < 0;

    let targetYawRate = 0;
    if (Math.abs(forwardSpeed) > 0.25 || (this.handbrake && Math.abs(lateralSpeed) > 0.8)) {
      const effectiveForward =
        Math.abs(forwardSpeed) > 0.25 ? forwardSpeed : directionSign * 0.25;
      const bicycleYaw =
        (effectiveForward * Math.tan(this.steerAngle)) / this.definition.wheelBase;
      targetYawRate = THREE.MathUtils.clamp(bicycleYaw, -2.4, 2.4);

      const speed = Math.hypot(forwardSpeed, lateralSpeed);
      if (this.handbrake && speed > 2.5) {
        if (counterSteering) {
          targetYawRate = THREE.MathUtils.clamp(bicycleYaw * 0.85, -1.6, 1.6);
        } else {
          const slipTaper = 1 - THREE.MathUtils.clamp((slipBefore - 0.36) / 0.44, 0, 1);
          const boost = THREE.MathUtils.lerp(0.68, handling.driftYawBoost, slipTaper);
          const kick = input.steer * 0.45 * slipTaper * directionSign;
          targetYawRate = THREE.MathUtils.clamp(bicycleYaw * boost + kick, -1.95, 1.95);
        }
      }
    }

    if (steerSign === 0 && Math.abs(lateralSpeed) > 0.6 && forwardSpeed > 1.5) {
      const align = -Math.atan2(lateralSpeed, Math.max(2.0, forwardSpeed));
      targetYawRate += THREE.MathUtils.clamp(align * (this.handbrake ? 0.55 : 0.9), -0.75, 0.75);
    }

    const yawAlpha = 1 - Math.exp(-(this.handbrake ? 10.5 : 14.0) * step);
    this.yawRate = THREE.MathUtils.lerp(this.yawRate, targetYawRate, yawAlpha);
    const previousYaw = this.yaw;
    this.yaw += this.yawRate * step;

    const worldVelocityX = forwardX * forwardSpeed + rightX * lateralSpeed;
    const worldVelocityZ = forwardZ * forwardSpeed + rightZ * lateralSpeed;

    const nextForwardX = Math.sin(this.yaw);
    const nextForwardZ = Math.cos(this.yaw);
    const nextRightX = -Math.cos(this.yaw);
    const nextRightZ = Math.sin(this.yaw);

    const nextForwardSpeed = worldVelocityX * nextForwardX + worldVelocityZ * nextForwardZ;
    let nextLateralSpeed = worldVelocityX * nextRightX + worldVelocityZ * nextRightZ;

    const lateralGrip = this.handbrake
      ? handling.handbrakeGrip * (counterSteering ? 1.35 : 1.0)
      : handling.lateralGrip;
    nextLateralSpeed *= Math.exp(-lateralGrip * gripScale * step);

    this.velX = nextForwardX * nextForwardSpeed + nextRightX * nextLateralSpeed;
    this.velZ = nextForwardZ * nextForwardSpeed + nextRightZ * nextLateralSpeed;

    const resolved = this.resolveAxles(
      this.position.x + this.velX * step,
      this.position.z + this.velZ * step,
      collision,
      ignoreOwnerId,
      blockBeach,
    );
    this.position.x = resolved.x;
    this.position.z = resolved.z;

    let impactSpeed = 0;
    if (resolved.collided) {
      const normalVelocity = this.velX * resolved.nx + this.velZ * resolved.nz;
      if (normalVelocity < 0) {
        impactSpeed = -normalVelocity;
        if (impactSpeed > 5) this.onHardImpact?.(impactSpeed, resolved.ownerId);
        const restitution = impactSpeed > 7.5 ? 0.18 : 0.04;
        this.velX -= (1 + restitution) * normalVelocity * resolved.nx;
        this.velZ -= (1 + restitution) * normalVelocity * resolved.nz;
        const scrape = Math.exp(-2.8 * step);
        this.velX *= scrape;
        this.velZ *= scrape;
        if (impactSpeed > 4.0) {
          this.bodyPitchVel += Math.min(1.6, impactSpeed * 0.09);
        }
      }
      this.yawRate = THREE.MathUtils.lerp(
        this.yawRate,
        (this.yaw - previousYaw) / step,
        0.35,
      );
    }

    this.forwardSpeed = this.velX * nextForwardX + this.velZ * nextForwardZ;
    this.lateralSpeed = this.velX * nextRightX + this.velZ * nextRightZ;
    this.totalSpeed = Math.hypot(this.velX, this.velZ);
    this.slipAngle =
      this.totalSpeed > 1.2
        ? Math.atan2(Math.abs(this.lateralSpeed), Math.max(0.8, Math.abs(this.forwardSpeed)))
        : 0;

    const rawDrift =
      this.totalSpeed > 3.0
        ? THREE.MathUtils.clamp((this.slipAngle - 0.11) / 0.45, 0, 1)
        : 0;
    const handbrakeSlide =
      this.handbrake && this.totalSpeed > 3.0 && Math.abs(this.lateralSpeed) > 0.65
        ? THREE.MathUtils.clamp(Math.abs(this.lateralSpeed) / 5.5, 0.35, 1.0)
        : 0;
    this.driftIntensity = Math.max(rawDrift, handbrakeSlide);
    this.isDrifting = this.driftIntensity > 0.14;

    const frontRadius = this.definition.wheels.fl.radius;
    const rearRadius = this.definition.wheels.rl.radius;
    this.frontWheelSpin += (this.forwardSpeed * step) / frontRadius;
    if (!this.handbrake) {
      this.rearWheelSpin += (this.forwardSpeed * step) / rearRadius;
    }

    this.sampleTerrain(step, false);

    const longitudinalAcceleration = (this.forwardSpeed - this.previousForwardSpeed) / step;
    this.previousForwardSpeed = this.forwardSpeed;
    const lateralAcceleration = this.forwardSpeed * this.yawRate;
    const targetPitch = THREE.MathUtils.clamp(
      -longitudinalAcceleration * handling.pitchGain,
      -0.075,
      0.075,
    );
    const targetRoll = THREE.MathUtils.clamp(
      lateralAcceleration * handling.rollGain,
      -0.1,
      0.1,
    );

    const omega = handling.suspensionFreq;
    const damping = 2 * handling.suspensionDamp * omega;
    this.bodyPitchVel +=
      (omega * omega * (targetPitch - this.bodyPitch) - damping * this.bodyPitchVel) * step;
    this.bodyPitch += this.bodyPitchVel * step;
    this.bodyRollVel +=
      (omega * omega * (targetRoll - this.bodyRoll) - damping * this.bodyRollVel) * step;
    this.bodyRoll += this.bodyRollVel * step;
    this.bodyHeaveVel +=
      (omega * omega * (0 - this.bodyHeave) - damping * this.bodyHeaveVel) * step;
    this.bodyHeave += this.bodyHeaveVel * step;

    return {
      impactSpeed,
      impactNormalX: resolved.nx,
      impactNormalZ: resolved.nz,
    };
  }

  public stop(): void {
    this.velX = 0;
    this.velZ = 0;
    this.velY = 0;
    this.yawRate = 0;
    this.steerAngle = 0;
    this.bodyPitch = 0;
    this.bodyRoll = 0;
    this.bodyHeave = 0;
    this.bodyPitchVel = 0;
    this.bodyRollVel = 0;
    this.bodyHeaveVel = 0;
    this.previousForwardSpeed = 0;
    this.forwardSpeed = 0;
    this.lateralSpeed = 0;
    this.totalSpeed = 0;
    this.slipAngle = 0;
    this.driftIntensity = 0;
    this.isDrifting = false;
    this.isBraking = false;
    this.isReversing = false;
    this.handbrake = false;
    this.grounded = true;
  }

  public recover(collision: CollisionWorld, ignoreOwnerId?: string): void {
    this.stop();
    this.position.y = getGroundHeight(this.position.x, this.position.z);
    if (!isOnRoadSurface(this.position.x, this.position.z)) {
      const roadX = 34 + 2.0 * Math.sin(this.position.z / 85);
      const side = this.position.x >= roadX ? 5.2 : -5.2;
      this.position.x = roadX + side;
      this.position.y = getGroundHeight(this.position.x, this.position.z);
    }
    const resolved = collision.resolveHorizontalCircle(
      this.position.x,
      this.position.z,
      this.getAxleRadius(),
      ignoreOwnerId,
    );
    this.position.x = resolved.x;
    this.position.z = resolved.z;
  }

  private sampleTerrain(dt: number, snap: boolean): void {
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    const heightAt = (localX: number, localZ: number): number => {
      const x = this.position.x + localX * cos + localZ * sin;
      const z = this.position.z - localX * sin + localZ * cos;
      return getGroundHeight(x, z);
    };

    const { fl, fr, rl, rr } = this.definition.wheels;
    const frontY = (heightAt(fl.x, fl.z) + heightAt(fr.x, fr.z)) * 0.5;
    const rearY = (heightAt(rl.x, rl.z) + heightAt(rr.x, rr.z)) * 0.5;
    const leftY = (heightAt(fl.x, fl.z) + heightAt(rl.x, rl.z)) * 0.5;
    const rightY = (heightAt(fr.x, fr.z) + heightAt(rr.x, rr.z)) * 0.5;
    const averageY = (frontY + rearY + leftY + rightY) * 0.25;
    const targetPitch = -Math.atan2(frontY - rearY, this.definition.wheelBase);
    const targetRoll = Math.atan2(leftY - rightY, this.definition.trackWidth);

    if (snap) {
      this.position.y = averageY;
      this.velY = 0;
      this.grounded = true;
      this.terrainPitch = targetPitch;
      this.terrainRoll = targetRoll;
      return;
    }

    if (this.position.y > averageY + 0.08) {
      this.grounded = false;
      this.velY -= 18.0 * dt;
      this.position.y += this.velY * dt;
      if (this.position.y <= averageY) {
        if (this.velY < -2.0) {
          this.bodyHeaveVel += Math.max(-1.1, this.velY * 0.16);
        }
        this.position.y = averageY;
        this.velY = 0;
        this.grounded = true;
      }
    } else {
      const heightDifference = averageY - this.position.y;
      if (heightDifference < -0.18 && this.totalSpeed > 14.0) {
        this.grounded = false;
        this.velY = Math.max(-1.0, heightDifference * 2.0);
      } else {
        this.position.y = THREE.MathUtils.lerp(
          this.position.y,
          averageY,
          1 - Math.exp(-24 * dt),
        );
        this.velY = 0;
        this.grounded = true;
      }
    }

    const tiltAlpha = 1 - Math.exp(-16 * dt);
    this.terrainPitch = THREE.MathUtils.lerp(this.terrainPitch, targetPitch, tiltAlpha);
    this.terrainRoll = THREE.MathUtils.lerp(this.terrainRoll, targetRoll, tiltAlpha);
  }

  private resolveAxles(
    centerX: number,
    centerZ: number,
    collision: CollisionWorld,
    ignoreOwnerId?: string,
    blockBeach = false,
  ): { x: number; z: number; collided: boolean; ownerId?: string; nx: number; nz: number } {
    const forwardX = Math.sin(this.yaw);
    const forwardZ = Math.cos(this.yaw);
    const radius = this.getAxleRadius();
    const halfSpan = this.getAxleHalfSpan();

    let x = centerX;
    let z = centerZ;
    let collided = false;
    let ownerId: string | undefined;
    let normalX = 0;
    let normalZ = 0;

    for (const sign of [1, -1] as const) {
      const axleX = x + forwardX * halfSpan * sign;
      const axleZ = z + forwardZ * halfSpan * sign;
      const result = collision.resolveHorizontalCircle(
        axleX,
        axleZ,
        radius,
        ignoreOwnerId,
        blockBeach,
      );
      if (!result.collided) continue;
      ownerId = result.ownerId ?? ownerId;
      x += result.x - axleX;
      z += result.z - axleZ;
      collided = true;
      normalX += result.x - axleX;
      normalZ += result.z - axleZ;
    }

    const length = Math.hypot(normalX, normalZ);
    return {
      x,
      z,
      collided, ownerId,
      nx: length > 1e-5 ? normalX / length : 0,
      nz: length > 1e-5 ? normalZ / length : 0,
    };
  }
}
