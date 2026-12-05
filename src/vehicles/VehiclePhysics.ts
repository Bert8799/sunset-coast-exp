import * as THREE from 'three';
import { type WorldCollider } from '../physics/WorldCollider';
import { SEAWALL_X, getGroundHeight, isOnRoadSurface } from '../world/WorldLayout';
import { type VehicleDefinition } from './VehicleCatalog';

export type SurfaceType = 'asphalt' | 'cobble' | 'grass' | 'sand';

export interface VehicleControlInput {
  throttle: number; // -1..1
  steer: number; // -1 (right) .. +1 (left)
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
  public readonly def: VehicleDefinition;
  public readonly position = new THREE.Vector3();
  public yaw = 0;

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

  private prevFwdSpeed = 0;

  constructor(def: VehicleDefinition, x: number, z: number, yaw: number) {
    this.def = def;
    this.yaw = yaw;
    const y = getGroundHeight(x, z);
    this.position.set(x, y, z);
    this.surface = detectSurface(x, z);
    this.sampleTerrainTilt(0.016, true);
  }

  public getForwardVector(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  public getRightVector(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
  }

  public getAxleRadius(): number {
    return this.def.entry.bounds.width * 0.48;
  }

  public getAxleHalfSpan(): number {
    return Math.max(0.7, this.def.entry.bounds.length * 0.5 - this.getAxleRadius());
  }

  public step(
    dt: number,
    input: VehicleControlInput,
    collider: WorldCollider,
  ): VehicleStepEvents {
    const tuning = this.def.tuning;
    const clampedDt = Math.min(Math.max(dt, 1e-4), 0.05);

    this.surface = detectSurface(this.position.x, this.position.z);
    const onSand = this.surface === 'sand';
    const onGrass = this.surface === 'grass';

    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const rightX = -Math.cos(this.yaw);
    const rightZ = Math.sin(this.yaw);

    let vFwd = this.velX * fwdX + this.velZ * fwdZ;
    let vRight = this.velX * rightX + this.velZ * rightZ;

    // 1. Speed-sensitive Ackermann steering input
    const speedRatio = Math.min(1, Math.abs(vFwd) / tuning.maxSpeed);
    const maxSteerNow =
      tuning.steerMaxRad * THREE.MathUtils.lerp(1.0, tuning.highSpeedSteerScale, speedRatio);
    const targetSteer = input.steer * maxSteerNow;
    const steerDelta = targetSteer - this.steerAngle;
    const maxSteerStep = tuning.steerRate * clampedDt;
    if (Math.abs(steerDelta) <= maxSteerStep) {
      this.steerAngle = targetSteer;
    } else {
      this.steerAngle += Math.sign(steerDelta) * maxSteerStep;
    }

    // 2. Longitudinal acceleration, braking & surface drag
    this.handbrake = input.handbrake;
    this.isBraking = false;
    this.isReversing = false;

    const surfaceSpeedCap = onSand
      ? tuning.maxSpeed * tuning.sandMaxSpeedFactor
      : onGrass
        ? tuning.maxSpeed * 0.88
        : tuning.maxSpeed;
    const extraSurfaceDrag = onSand ? tuning.sandDrag : onGrass ? 0.55 : 0.0;

    if (input.throttle > 0.02) {
      if (vFwd < -0.8) {
        // Braking while rolling backwards
        vFwd = Math.min(0, vFwd + tuning.brakeDecel * input.throttle * clampedDt);
        this.isBraking = true;
      } else {
        const powerScale = 1 - 0.35 * Math.pow(Math.max(0, vFwd) / surfaceSpeedCap, 2);
        const accelNow = tuning.accel * input.throttle * Math.max(0.15, powerScale);
        vFwd = Math.min(surfaceSpeedCap, vFwd + accelNow * clampedDt);
      }
    } else if (input.throttle < -0.02) {
      if (vFwd > 0.8) {
        // Active service brakes
        vFwd = Math.max(0, vFwd - tuning.brakeDecel * -input.throttle * clampedDt);
        this.isBraking = true;
      } else {
        // Reverse gear
        vFwd = Math.max(-tuning.reverseSpeed, vFwd + tuning.accel * 0.72 * input.throttle * clampedDt);
        this.isReversing = true;
      }
    } else {
      // Natural engine braking & rolling resistance
      vFwd *= Math.exp(-(tuning.coastDrag + (onSand ? 0.45 : 0)) * clampedDt);
      if (Math.abs(vFwd) < 0.06 && Math.abs(vRight) < 0.06) {
        vFwd = 0;
        vRight = 0;
      }
    }

    if (extraSurfaceDrag > 0 && Math.abs(vFwd) > 0.2) {
      const dragSign = Math.sign(vFwd);
      const dragLoss = Math.min(Math.abs(vFwd), extraSurfaceDrag * (0.35 + 0.65 * speedRatio) * clampedDt);
      vFwd -= dragSign * dragLoss;
    }

    const throttlingForward = input.throttle > 0.05;
    if (this.handbrake) {
      if (!throttlingForward) {
        // Space without throttle brakes firmly
        this.isBraking = true;
        const hbSign = Math.sign(vFwd);
        const hbLoss = Math.min(Math.abs(vFwd), tuning.handbrakeBrakeDrag * clampedDt);
        vFwd -= hbSign * hbLoss;
      } else if (Math.abs(vFwd) > 0.5) {
        // Minimal forward scrub while W+Space is held so power-slides sustain speed
        const slideDrag = Math.min(Math.abs(vFwd), 0.35 * clampedDt);
        vFwd -= Math.sign(vFwd) * slideDrag;
      }
    }

    // 3. Bicycle-model yaw rate + controllable handbrake oversteer & counter-steer stability
    const gripScale = onSand ? tuning.sandGripFactor : onGrass ? 0.85 : 1.0;
    const preSlipAngle =
      Math.abs(vFwd) > 0.4 || Math.abs(vRight) > 0.4
        ? Math.atan2(Math.abs(vRight), Math.max(0.8, Math.abs(vFwd)))
        : 0;
    const slideSign = Math.abs(vRight) > 0.35 ? Math.sign(vRight) : 0;
    const steerSign = Math.abs(input.steer) > 0.05 ? Math.sign(input.steer) : 0;
    const directionSign = vFwd >= -0.2 ? 1 : -1;
    const isCounterSteer =
      this.handbrake && slideSign !== 0 && steerSign !== 0 && steerSign * slideSign * directionSign < 0;

    let targetYawRate = 0;
    if (Math.abs(vFwd) > 0.25 || (this.handbrake && Math.abs(vRight) > 0.8)) {
      const effectiveFwd = Math.abs(vFwd) > 0.25 ? vFwd : directionSign * 0.25;
      const bicycleYaw = (effectiveFwd * Math.tan(this.steerAngle)) / this.def.wheelBase;
      const maxYawRate = 2.4;
      targetYawRate = THREE.MathUtils.clamp(bicycleYaw, -maxYawRate, maxYawRate);

      const speedMag = Math.hypot(vFwd, vRight);
      if (this.handbrake && speedMag > 2.5) {
        if (isCounterSteer) {
          // Counter-steering catches and widens the drift smoothly without snapping
          targetYawRate = THREE.MathUtils.clamp(bicycleYaw * 0.85, -1.6, 1.6);
        } else {
          // Taper yaw boost as slip angle grows so W+Space+A/D holds a sweeping slide instead of spinning out
          const slipTaper = 1 - THREE.MathUtils.clamp((preSlipAngle - 0.36) / 0.44, 0, 1);
          const boost = THREE.MathUtils.lerp(0.68, tuning.driftYawBoost, slipTaper);
          const kick = input.steer * (0.45 * slipTaper) * directionSign;
          targetYawRate = THREE.MathUtils.clamp(bicycleYaw * boost + kick, -1.95, 1.95);
        }
      }
    }

    // Gentle weathervane alignment when steering is released mid-slide
    if (steerSign === 0 && Math.abs(vRight) > 0.6 && vFwd > 1.5) {
      const alignYaw = -Math.atan2(vRight, Math.max(2.0, vFwd)) * (this.handbrake ? 0.55 : 0.9);
      targetYawRate += THREE.MathUtils.clamp(alignYaw, -0.75, 0.75);
    }

    const yawAlpha = 1 - Math.exp(-(this.handbrake ? 10.5 : 14.0) * clampedDt);
    this.yawRate = THREE.MathUtils.lerp(this.yawRate, targetYawRate, yawAlpha);
    const prevYaw = this.yaw;
    this.yaw += this.yawRate * clampedDt;

    // Transform previous velocity into the newly rotated vehicle frame so cornering builds lateral slip naturally
    const worldVelX = fwdX * vFwd + rightX * vRight;
    const worldVelZ = fwdZ * vFwd + rightZ * vRight;

    const newFwdX = Math.sin(this.yaw);
    const newFwdZ = Math.cos(this.yaw);
    const newRightX = -Math.cos(this.yaw);
    const newRightZ = Math.sin(this.yaw);

    const newVFwd = worldVelX * newFwdX + worldVelZ * newFwdZ;
    let newVRight = worldVelX * newRightX + worldVelZ * newRightZ;

    // 4. Lateral tire friction (reduced when handbraking so lateral momentum genuinely slides)
    const baseLatGrip = this.handbrake
      ? tuning.handbrakeRearGrip * (isCounterSteer ? 1.35 : 1.0)
      : tuning.lateralGrip;
    const effectiveLatGrip = baseLatGrip * gripScale;
    newVRight *= Math.exp(-effectiveLatGrip * clampedDt);

    // Reconstruct world velocity
    this.velX = newFwdX * newVFwd + newRightX * newVRight;
    this.velZ = newFwdZ * newVFwd + newRightZ * newVRight;

    // 5. Integrate position & resolve two-axle capsule against WorldCollider
    const nextX = this.position.x + this.velX * clampedDt;
    const nextZ = this.position.z + this.velZ * clampedDt;
    const collision = this.resolveTwoAxleWorldCollision(nextX, nextZ, collider);

    this.position.x = collision.x;
    this.position.z = collision.z;

    let impactSpeed = 0;
    if (collision.collided) {
      const vn = this.velX * collision.nx + this.velZ * collision.nz;
      if (vn < 0) {
        impactSpeed = -vn;
        // Slide cleanly along wall; bounce lightly on hard head-on collisions
        const restitution = impactSpeed > 7.5 ? 0.18 : 0.04;
        this.velX -= (1 + restitution) * vn * collision.nx;
        this.velZ -= (1 + restitution) * vn * collision.nz;
        // Mild wall-scrape friction
        const scrapeDamp = Math.exp(-2.8 * clampedDt);
        this.velX *= scrapeDamp;
        this.velZ *= scrapeDamp;
        if (impactSpeed > 4.0) {
          this.bodyPitchVel += Math.min(1.6, impactSpeed * 0.09);
        }
      }
      // Prevent runaway yaw spin into walls
      this.yawRate = THREE.MathUtils.lerp(this.yawRate, (this.yaw - prevYaw) / clampedDt, 0.35);
    }

    // Recompute local speeds after collision response
    this.forwardSpeed = this.velX * newFwdX + this.velZ * newFwdZ;
    this.lateralSpeed = this.velX * newRightX + this.velZ * newRightZ;
    this.totalSpeed = Math.hypot(this.velX, this.velZ);

    // 6. Drift metrics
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

    // 7. Wheel rotation (rear wheels lock during handbrake!)
    const frontRadius = this.def.wheels.fl.radius;
    const rearRadius = this.def.wheels.rl.radius;
    this.frontWheelSpin += (this.forwardSpeed * clampedDt) / frontRadius;
    if (!this.handbrake) {
      this.rearWheelSpin += (this.forwardSpeed * clampedDt) / rearRadius;
    }

    // 8. Vertical grounding, ramp slope & damped chassis suspension spring
    this.sampleTerrainTilt(clampedDt, false);

    const longAccel = (this.forwardSpeed - this.prevFwdSpeed) / clampedDt;
    this.prevFwdSpeed = this.forwardSpeed;
    const latAccel = this.forwardSpeed * this.yawRate;

    const targetBodyPitch = THREE.MathUtils.clamp(-longAccel * tuning.pitchGain, -0.075, 0.075);
    const targetBodyRoll = THREE.MathUtils.clamp(latAccel * tuning.rollGain, -0.1, 0.1);

    const omega = tuning.suspensionFreq;
    const damp = 2 * tuning.suspensionDamp * omega;

    this.bodyPitchVel += (omega * omega * (targetBodyPitch - this.bodyPitch) - damp * this.bodyPitchVel) * clampedDt;
    this.bodyPitch += this.bodyPitchVel * clampedDt;

    this.bodyRollVel += (omega * omega * (targetBodyRoll - this.bodyRoll) - damp * this.bodyRollVel) * clampedDt;
    this.bodyRoll += this.bodyRollVel * clampedDt;

    this.bodyHeaveVel += (omega * omega * (0 - this.bodyHeave) - damp * this.bodyHeaveVel) * clampedDt;
    this.bodyHeave += this.bodyHeaveVel * clampedDt;

    return {
      impactSpeed,
      impactNormalX: collision.nx,
      impactNormalZ: collision.nz,
    };
  }

  public getWheelWorldPosition(
    wheelKey: 'fl' | 'fr' | 'rl' | 'rr',
    out = new THREE.Vector3(),
  ): THREE.Vector3 {
    const w = this.def.wheels[wheelKey];
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const wx = this.position.x + w.x * cosY + w.z * sinY;
    const wz = this.position.z - w.x * sinY + w.z * cosY;
    const wy = getGroundHeight(wx, wz);
    return out.set(wx, wy, wz);
  }

  private sampleTerrainTilt(dt: number, snap: boolean): void {
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw);
    const sampleWheelY = (lx: number, lz: number): number => {
      const wx = this.position.x + lx * cosY + lz * sinY;
      const wz = this.position.z - lx * sinY + lz * cosY;
      return getGroundHeight(wx, wz);
    };

    const { fl, fr, rl, rr } = this.def.wheels;
    const yFL = sampleWheelY(fl.x, fl.z);
    const yFR = sampleWheelY(fr.x, fr.z);
    const yRL = sampleWheelY(rl.x, rl.z);
    const yRR = sampleWheelY(rr.x, rr.z);

    const avgY = (yFL + yFR + yRL + yRR) * 0.25;
    const yFront = (yFL + yFR) * 0.5;
    const yRear = (yRL + yRR) * 0.5;
    const yLeft = (yFL + yRL) * 0.5;
    const yRight = (yFR + yRR) * 0.5;

    const targetPitch = -Math.atan2(yFront - yRear, this.def.wheelBase);
    const targetRoll = Math.atan2(yLeft - yRight, this.def.trackWidth);

    if (snap) {
      this.position.y = avgY;
      this.velY = 0;
      this.grounded = true;
      this.terrainPitch = targetPitch;
      this.terrainRoll = targetRoll;
      return;
    }

    if (this.position.y > avgY + 0.08) {
      this.grounded = false;
      this.velY -= 18.0 * dt;
      this.position.y += this.velY * dt;
      if (this.position.y <= avgY) {
        if (this.velY < -2.0) {
          this.bodyHeaveVel += Math.max(-1.1, this.velY * 0.16);
        }
        this.position.y = avgY;
        this.velY = 0;
        this.grounded = true;
      }
    } else {
      const yDiff = avgY - this.position.y;
      if (yDiff < -0.18 && this.totalSpeed > 14.0) {
        // Cresting a ramp fast -> brief subtle hop
        this.grounded = false;
        this.velY = Math.max(-1.0, (avgY - this.position.y) * 2.0);
      } else {
        this.position.y = THREE.MathUtils.lerp(this.position.y, avgY, 1 - Math.exp(-24 * dt));
        this.velY = 0;
        this.grounded = true;
      }
    }

    const tiltAlpha = 1 - Math.exp(-16 * dt);
    this.terrainPitch = THREE.MathUtils.lerp(this.terrainPitch, targetPitch, tiltAlpha);
    this.terrainRoll = THREE.MathUtils.lerp(this.terrainRoll, targetRoll, tiltAlpha);
  }

  private resolveTwoAxleWorldCollision(
    centerX: number,
    centerZ: number,
    collider: WorldCollider,
  ): { x: number; z: number; collided: boolean; nx: number; nz: number } {
    const fwdX = Math.sin(this.yaw);
    const fwdZ = Math.cos(this.yaw);
    const r = this.getAxleRadius();
    const halfSpan = this.getAxleHalfSpan();

    let rx = centerX;
    let rz = centerZ;
    let collided = false;
    let accumNx = 0;
    let accumNz = 0;

    for (const sign of [1, -1] as const) {
      const ax = rx + fwdX * halfSpan * sign;
      const az = rz + fwdZ * halfSpan * sign;
      const res = collider.resolveHorizontalCircle(ax, az, r);
      if (res.collided) {
        const dx = res.x - ax;
        const dz = res.z - az;
        rx += dx;
        rz += dz;
        collided = true;
        accumNx += dx;
        accumNz += dz;
      }
    }

    const nLen = Math.hypot(accumNx, accumNz);
    return {
      x: rx,
      z: rz,
      collided,
      nx: nLen > 1e-5 ? accumNx / nLen : 0,
      nz: nLen > 1e-5 ? accumNz / nLen : 0,
    };
  }
}
