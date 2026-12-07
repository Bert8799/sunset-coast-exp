import type { BoxCollider, GroundBasis, InputState } from '../types/game';
import type { PlayerEntity } from '../entities/player';

const PLAYER_RADIUS = 0.35;
const ACCEL = 34;
const DECEL = 26;
const TURN_RATE = 13;
const GROUND_Y = 0;

function shortestAngle(from: number, to: number): number {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
}

function resolveCollision(
  x: number,
  z: number,
  colliders: BoxCollider[],
): { x: number; z: number } {
  let px = x;
  let pz = z;
  for (const box of colliders) {
    if (box.height <= 0.18) continue;
    const minX = box.minX - PLAYER_RADIUS;
    const maxX = box.maxX + PLAYER_RADIUS;
    const minZ = box.minZ - PLAYER_RADIUS;
    const maxZ = box.maxZ + PLAYER_RADIUS;
    if (px <= minX || px >= maxX || pz <= minZ || pz >= maxZ) continue;
    const pushLeft = px - minX;
    const pushRight = maxX - px;
    const pushNorth = pz - minZ;
    const pushSouth = maxZ - pz;
    const minimum = Math.min(pushLeft, pushRight, pushNorth, pushSouth);
    if (minimum === pushLeft) px = minX;
    else if (minimum === pushRight) px = maxX;
    else if (minimum === pushNorth) pz = minZ;
    else pz = maxZ;
  }
  return { x: px, z: pz };
}

export function stepPlayer(
  player: PlayerEntity,
  input: InputState,
  basis: GroundBasis,
  dt: number,
  colliders: BoxCollider[],
): void {
  const forwardInput = (input.forward ? 1 : 0) - (input.back ? 1 : 0);
  const rightInput = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  const moveX = basis.forward.x * forwardInput + basis.right.x * rightInput;
  const moveZ = basis.forward.z * forwardInput + basis.right.z * rightInput;
  const magnitude = Math.hypot(moveX, moveZ);
  const hasInput = magnitude > 0.0001;
  const targetSpeed = hasInput ? (input.run ? player.targetSpeeds.run : player.targetSpeeds.walk) : 0;

  if (hasInput) {
    const dirX = moveX / magnitude;
    const dirZ = moveZ / magnitude;
    const desiredHeading = Math.atan2(dirX, dirZ);
    const maxStep = TURN_RATE * dt;
    const turn = Math.max(-maxStep, Math.min(maxStep, shortestAngle(player.heading, desiredHeading)));
    player.heading += turn;
    player.speed = Math.min(targetSpeed, player.speed + ACCEL * dt);
    const dx = dirX * player.speed * dt;
    const dz = dirZ * player.speed * dt;
    const resolved = resolveCollision(player.position.x + dx, player.position.z + dz, colliders);
    player.position.x = resolved.x;
    player.position.z = resolved.z;
    player.forwardDeltaCamera += dx * basis.forward.x + dz * basis.forward.z;
    player.rightDeltaCamera += dx * basis.right.x + dz * basis.right.z;
  } else {
    player.speed = Math.max(0, player.speed - DECEL * dt);
  }

  player.position.y = GROUND_Y;
  player.root.rotation.y = player.heading;
  player.update(dt);
}

export function sampleGroundHeight(): number {
  return GROUND_Y;
}

export function colliderCount(colliders: BoxCollider[]): number {
  return colliders.length;
}
