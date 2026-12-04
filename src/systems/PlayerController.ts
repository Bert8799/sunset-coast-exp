import type {
  InputState,
  PedAccess,
  PlayerAnim,
  PlayerSnapshot,
  VehicleAccess,
  WorldQuery,
} from '../types/protocol';
import type { PlayerEntity } from '../entities/PlayerEntity';
import { angleDelta, clamp } from '../world/math';

const WALK_SPEED = 4.6;
const RUN_SPEED = 7.8;
const GROUND_ACCEL = 26;
const GROUND_DECEL = 21;
const TURN_RATE = 13;
const PLAYER_RADIUS = 0.42;
const WORLD_MIN_X = -130;
const WORLD_MAX_X = 100;
const WORLD_MIN_Z = -130;
const WORLD_MAX_Z = 130;

/**
 * Sole writer of player movement state. Movement is sampled at fixed steps and
 * uses the camera's *ground* axes so facing and travel stay independent.
 */
export class PlayerController {
  private vx = 0;
  private vz = 0;
  private supportError = 0;
  private camForwardDot = 0;
  private camRightDot = 0;
  private outOfWorldCount = 0;

  constructor(
    private readonly entity: PlayerEntity,
    private readonly world: WorldQuery,
    private readonly vehicles: VehicleAccess,
    private readonly peds: PedAccess,
  ) {
    this.teleport(-4, 0);
  }

  update(dt: number, input: InputState, cameraYaw: number): void {
    if (this.entity.state.mode === 'driving') {
      this.syncDriving(dt, input);
      return;
    }

    if (input.consumePressed('KeyF')) {
      const entered = this.vehicles.enterNearest(
        this.entity.state.x,
        this.entity.state.z,
        3.2,
      );
      if (entered) {
        this.vx = 0;
        this.vz = 0;
        this.entity.setMode('driving');
        this.entity.setVisible(false);
        this.syncDriving(dt, input);
        return;
      }
    }

    const forwardAxis = (input.isDown('KeyW') ? 1 : 0) - (input.isDown('KeyS') ? 1 : 0);
    const rightAxis = (input.isDown('KeyD') ? 1 : 0) - (input.isDown('KeyA') ? 1 : 0);
    const forwardX = Math.sin(cameraYaw);
    const forwardZ = Math.cos(cameraYaw);
    const rightX = -Math.cos(cameraYaw);
    const rightZ = Math.sin(cameraYaw);

    let desiredX = forwardX * forwardAxis + rightX * rightAxis;
    let desiredZ = forwardZ * forwardAxis + rightZ * rightAxis;
    const inputLength = Math.hypot(desiredX, desiredZ);
    const hasInput = inputLength > 0.001;
    if (hasInput) {
      desiredX /= inputLength;
      desiredZ /= inputLength;
    }

    const sprint = input.isDown('ShiftLeft') || input.isDown('ShiftRight');
    const targetSpeed = hasInput ? (sprint ? RUN_SPEED : WALK_SPEED) : 0;
    const targetVx = desiredX * targetSpeed;
    const targetVz = desiredZ * targetSpeed;
    const acceleration = hasInput ? GROUND_ACCEL : GROUND_DECEL;
    const maxDelta = acceleration * dt;
    const deltaX = targetVx - this.vx;
    const deltaZ = targetVz - this.vz;
    const deltaLength = Math.hypot(deltaX, deltaZ);
    if (deltaLength > maxDelta && deltaLength > 0) {
      this.vx += (deltaX / deltaLength) * maxDelta;
      this.vz += (deltaZ / deltaLength) * maxDelta;
    } else {
      this.vx = targetVx;
      this.vz = targetVz;
    }

    let nextX = this.entity.state.x + this.vx * dt;
    let nextZ = this.entity.state.z + this.vz * dt;

    if (nextX < WORLD_MIN_X || nextX > WORLD_MAX_X) {
      this.outOfWorldCount += 1;
      nextX = clamp(nextX, WORLD_MIN_X + PLAYER_RADIUS, WORLD_MAX_X - PLAYER_RADIUS);
      this.vx = 0;
    }
    if (nextZ < WORLD_MIN_Z || nextZ > WORLD_MAX_Z) {
      this.outOfWorldCount += 1;
      nextZ = clamp(nextZ, WORLD_MIN_Z + PLAYER_RADIUS, WORLD_MAX_Z - PLAYER_RADIUS);
      this.vz = 0;
    }

    const resolved = this.resolveCollisions(
      this.entity.state.x,
      this.entity.state.z,
      nextX,
      nextZ,
    );
    nextX = resolved.x;
    nextZ = resolved.z;

    const speed = Math.hypot(this.vx, this.vz);
    if (speed > 0.12) {
      const desiredYaw = Math.atan2(this.vx, this.vz);
      const maxTurn = TURN_RATE * dt;
      const delta = angleDelta(this.entity.state.yaw, desiredYaw);
      this.entity.state.yaw += clamp(delta, -maxTurn, maxTurn);
    }

    const anim: PlayerAnim =
      speed < 0.15 ? 'Idle' : sprint && speed > WALK_SPEED + 0.3 ? 'Run' : 'Walk';
    this.entity.applyPose({
      x: nextX,
      z: nextZ,
      yaw: this.entity.state.yaw,
      speed,
      anim,
    });
    const groundY = this.world.heightAt(nextX, nextZ);
    this.entity.setGroundedY(groundY);
    this.supportError = Math.abs(this.entity.state.y - groundY);

    const speedDivisor = speed > 0.001 ? speed : 1;
    this.camForwardDot = (this.vx * forwardX + this.vz * forwardZ) / speedDivisor;
    this.camRightDot = (this.vx * rightX + this.vz * rightZ) / speedDivisor;
  }

  teleport(x: number, z: number, yaw = Math.PI / 2): void {
    this.vx = 0;
    this.vz = 0;
    this.entity.applyPose({
      x,
      z,
      yaw,
      speed: 0,
      anim: 'Idle',
    });
    const groundY = this.world.heightAt(x, z);
    this.entity.setGroundedY(groundY);
    this.supportError = 0;
    this.camForwardDot = 0;
    this.camRightDot = 0;
  }

  /** Arrest settlement: on-foot respawn with the contracted fine. */
  respawn(x: number, z: number, yaw = Math.PI / 2): void {
    this.teleport(x, z, yaw);
    this.entity.setMode('foot');
    this.entity.setVisible(true);
    this.entity.setCash(Math.max(0, this.entity.state.cash - 200));
  }

  addCash(amount: number): void {
    this.entity.setCash(this.entity.state.cash + amount);
  }

  snapshot(): PlayerSnapshot {
    const state = this.entity.state;
    return {
      x: state.x,
      y: state.y,
      z: state.z,
      yaw: state.yaw,
      speed: state.speed,
      anim: state.anim,
      mode: state.mode,
      cash: state.cash,
      supportError: this.supportError,
      camForwardDot: this.camForwardDot,
      camRightDot: this.camRightDot,
    };
  }

  get outOfWorlds(): number {
    return this.outOfWorldCount + this.vehicles.outOfWorlds;
  }

  private syncDriving(_dt: number, input: InputState): void {
    if (input.consumePressed('KeyF')) {
      const exit = this.vehicles.exitPoint();
      this.vehicles.exit();
      this.entity.setMode('foot');
      this.entity.setVisible(true);
      if (exit) {
        this.teleport(exit.x, exit.z, exit.yaw);
      } else {
        this.teleport(this.entity.state.x, this.entity.state.z, this.entity.state.yaw);
      }
      return;
    }
    const vehicle = this.vehicles.snapshot();
    if (!vehicle.activeId) {
      this.entity.setMode('foot');
      this.entity.setVisible(true);
      this.syncIdleGround();
      return;
    }
    this.vx = 0;
    this.vz = 0;
    this.entity.applyPose({
      x: vehicle.x,
      z: vehicle.z,
      yaw: vehicle.yaw,
      speed: vehicle.speed,
      anim: 'Idle',
    });
    const groundY = this.world.heightAt(vehicle.x, vehicle.z);
    this.entity.setGroundedY(groundY);
    this.supportError = Math.abs(vehicle.y - groundY);
    this.camForwardDot = 0;
    this.camRightDot = 0;
  }

  private syncIdleGround(): void {
    const groundY = this.world.heightAt(this.entity.state.x, this.entity.state.z);
    this.entity.setGroundedY(groundY);
    this.supportError = Math.abs(this.entity.state.y - groundY);
  }

  private resolveCollisions(fromX: number, fromZ: number, toX: number, toZ: number): {
    x: number;
    z: number;
  } {
    // If a panicking pedestrian has already overlapped the player, ignore ped
    // blocking for this step so the capsule can slide free instead of freezing.
    const ignorePeds = this.peds.playerBlocked(fromX, fromZ, PLAYER_RADIUS);
    if (!this.collides(toX, toZ, ignorePeds)) return { x: toX, z: toZ };
    if (!this.collides(toX, fromZ, ignorePeds)) return { x: toX, z: fromZ };
    if (!this.collides(fromX, toZ, ignorePeds)) return { x: fromX, z: toZ };
    return { x: fromX, z: fromZ };
  }

  private collides(x: number, z: number, ignorePeds: boolean): boolean {
    const feet = this.world.heightAt(x, z);
    const head = feet + 1.75;
    for (const collider of this.world.colliders) {
      if (feet > collider.maxY - 0.05 || head < collider.minY) continue;
      if (
        x > collider.minX - PLAYER_RADIUS &&
        x < collider.maxX + PLAYER_RADIUS &&
        z > collider.minZ - PLAYER_RADIUS &&
        z < collider.maxZ + PLAYER_RADIUS
      ) {
        return true;
      }
    }
    return this.vehicles.playerBlocked(x, z, PLAYER_RADIUS) ||
      (!ignorePeds && this.peds.playerBlocked(x, z, PLAYER_RADIUS));
  }
}
