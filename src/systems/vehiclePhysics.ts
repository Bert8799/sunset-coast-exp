import type { BoxCollider, InputState } from '../types/game';
import type { PropEntity } from '../entities/prop';
import type { VehicleEntity } from '../entities/vehicle';

const BRAKE_DECEL = 45;
const REVERSE_ACCEL = 14;
const REVERSE_MAX = 10;
const HANDBRAKE_GRIP = 0.82;
const HANDBRAKE_YAW_BOOST = 1.8;

function shortestAngle(from: number, to: number): number {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
}

export function stepVehicle(
  vehicle: VehicleEntity,
  input: InputState,
  dt: number,
  colliders: BoxCollider[],
  props: PropEntity[],
): void {
  const { profile } = vehicle;
  const forwardInput = (input.forward ? 1 : 0) - (input.back ? 1 : 0);
  const steerInput = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  const speedBefore = vehicle.vx * vehicle.forwardX + vehicle.vz * vehicle.forwardZ;

  if (steerInput !== vehicle.lastSteerInput) {
    vehicle.lastSteerInput = steerInput;
    vehicle.headingReference = vehicle.heading;
  }

  if (Math.abs(speedBefore) > 0.15) {
    const yawSpeed = Math.min(1, Math.max(0.25, Math.abs(speedBefore) / 9));
    const boost = input.handbrake ? HANDBRAKE_YAW_BOOST : 1;
    vehicle.heading -= steerInput * Math.sign(speedBefore) * profile.yawGain * boost * yawSpeed * dt;
  }

  const fwdX = vehicle.forwardX;
  const fwdZ = vehicle.forwardZ;
  const rightX = vehicle.rightX;
  const rightZ = vehicle.rightZ;

  let forwardSpeed = vehicle.vx * fwdX + vehicle.vz * fwdZ;
  let lateralSpeed = vehicle.vx * rightX + vehicle.vz * rightZ;

  if (forwardInput > 0) {
    forwardSpeed += profile.accel * dt;
  } else if (forwardInput < 0) {
    if (forwardSpeed > 0.4) forwardSpeed -= BRAKE_DECEL * dt;
    else forwardSpeed -= REVERSE_ACCEL * dt;
  }

  const drag = forwardInput !== 0 ? 0.45 : 1.05;
  forwardSpeed *= Math.exp(-drag * dt);
  forwardSpeed = Math.max(-REVERSE_MAX, Math.min(profile.maxSpeed, forwardSpeed));

  const grip = input.handbrake ? HANDBRAKE_GRIP : profile.grip;
  lateralSpeed *= Math.exp(-grip * dt);

  vehicle.vx = fwdX * forwardSpeed + rightX * lateralSpeed;
  vehicle.vz = fwdZ * forwardSpeed + rightZ * lateralSpeed;
  vehicle.position.x += vehicle.vx * dt;
  vehicle.position.z += vehicle.vz * dt;

  const collided = resolveVehicleCollision(vehicle, colliders);
  const hitProp = breakTouchedProps(vehicle, props);
  vehicle.collisionResponse = collided || hitProp;

  vehicle.speed = vehicle.vx * vehicle.forwardX + vehicle.vz * vehicle.forwardZ;
  vehicle.lateralSpeed = vehicle.vx * vehicle.rightX + vehicle.vz * vehicle.rightZ;
  if (vehicle.speed > 0) vehicle.signedForwardDistance += vehicle.speed * dt;
  if (vehicle.speed < 0) vehicle.reverseDistance += -vehicle.speed * dt;
  vehicle.headingDelta = shortestAngle(vehicle.headingReference, vehicle.heading);

  const drifting = input.handbrake && Math.abs(vehicle.speed) > 1.5 && Math.abs(vehicle.lateralSpeed) > 0.7;
  if (drifting) vehicle.skidTemp = Math.min(1, vehicle.skidTemp + 1.5 * dt);
  else vehicle.skidTemp = Math.max(0, vehicle.skidTemp - 0.9 * dt);

  vehicle.root.position.y = 0;
  vehicle.root.rotation.y = vehicle.heading;
  vehicle.updateVisual(dt, drifting);
}

function resolveVehicleCollision(vehicle: VehicleEntity, colliders: BoxCollider[]): boolean {
  const radius = Math.max(0.85, vehicle.bounds.width * 0.48);
  let collided = false;
  for (const box of colliders) {
    if (box.height <= 0.18 || box.assetId === vehicle.id) continue;
    const minX = box.minX - radius;
    const maxX = box.maxX + radius;
    const minZ = box.minZ - radius;
    const maxZ = box.maxZ + radius;
    const x = vehicle.position.x;
    const z = vehicle.position.z;
    if (x <= minX || x >= maxX || z <= minZ || z >= maxZ) continue;
    const pushLeft = x - minX;
    const pushRight = maxX - x;
    const pushNorth = z - minZ;
    const pushSouth = maxZ - z;
    const minimum = Math.min(pushLeft, pushRight, pushNorth, pushSouth);
    if (minimum === pushLeft) {
      vehicle.position.x = minX;
      if (vehicle.vx > 0) vehicle.vx = 0;
    } else if (minimum === pushRight) {
      vehicle.position.x = maxX;
      if (vehicle.vx < 0) vehicle.vx = 0;
    } else if (minimum === pushNorth) {
      vehicle.position.z = minZ;
      if (vehicle.vz > 0) vehicle.vz = 0;
    } else {
      vehicle.position.z = maxZ;
      if (vehicle.vz < 0) vehicle.vz = 0;
    }
    collided = true;
  }
  return collided;
}

function breakTouchedProps(vehicle: VehicleEntity, props: PropEntity[]): boolean {
  let hit = false;
  for (const prop of props) {
    if (prop.state !== 'intact') continue;
    const dx = prop.x - vehicle.position.x;
    const dz = prop.z - vehicle.position.z;
    const localX = dx * vehicle.rightX + dz * vehicle.rightZ;
    const localZ = dx * vehicle.forwardX + dz * vehicle.forwardZ;
    const reachX = vehicle.bounds.width * 0.5 + prop.bounds.width * 0.5;
    const reachZ = vehicle.bounds.length * 0.5 + prop.bounds.length * 0.5;
    if (Math.abs(localX) <= reachX && Math.abs(localZ) <= reachZ) {
      prop.break();
      hit = true;
      vehicle.speed *= 0.9;
    }
  }
  return hit;
}

export function nearestVehicle(
  vehicles: VehicleEntity[],
  x: number,
  z: number,
  maxDistance: number,
): VehicleEntity | null {
  let best: VehicleEntity | null = null;
  let bestDistance = maxDistance;
  for (const vehicle of vehicles) {
    const distance = Math.hypot(vehicle.position.x - x, vehicle.position.z - z);
    if (distance <= bestDistance) {
      bestDistance = distance;
      best = vehicle;
    }
  }
  return best;
}
