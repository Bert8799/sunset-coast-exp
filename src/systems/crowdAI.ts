import type { PedestrianEntity } from '../entities/pedestrian';
import type { VehicleEntity } from '../entities/vehicle';
import type { NpcSnapshot } from '../types/game';
import type { World } from '../world/world';

const PANIC_RADIUS_M = 12;
const EJECTED_EXIT_FRAMES = 60;

export class CrowdAI {
  private readonly panicked = new Set<PedestrianEntity>();
  private ejected: PedestrianEntity | null = null;
  private ejectedDoorX = 0;
  private ejectedDoorZ = 0;

  constructor(private readonly world: World) {
    this.ejected = world.spawnEjectedDriver(0, 0);
    if (this.ejected) this.ejected.root.visible = false;
  }

  isDriverPrepared(): boolean {
    return this.ejected !== null;
  }

  getEjectedDriver(): PedestrianEntity | null {
    return this.ejected;
  }

  startEjectedPanic(): void {
    if (!this.ejected) return;
    this.ejected.beginPanicFromExit();
    this.ejected.staged = false;
    this.panicked.add(this.ejected);
  }

  spawnCarjackDriver(vehicle: VehicleEntity): PedestrianEntity | null {
    const doorX = vehicle.driverDoorX;
    const doorZ = vehicle.driverDoorZ;
    const driver = this.ejected;
    if (!driver) return null;
    driver.root.position.set(doorX, 0, doorZ);
    driver.root.visible = true;
    this.ejectedDoorX = doorX;
    this.ejectedDoorZ = doorZ;
    driver.startExiting(doorX - vehicle.position.x, doorZ - vehicle.position.z);
    return driver;
  }

  step(dt: number): void {
    const sirenActive = this.world.isSirenActive();
    const playerCar = this.world.getDrivingVehicle();
    const playerSpeed = Math.abs(this.world.getPlayerVehicleSpeed());
    const playerX = playerCar ? playerCar.position.x : this.world.player.position.x;
    const playerZ = playerCar ? playerCar.position.z : this.world.player.position.z;

    const danger = sirenActive || playerSpeed > 8;
    for (const pedestrian of this.world.getPedestrians()) {
      if (pedestrian.state === 'walking' && danger
        && Math.hypot(pedestrian.position.x - playerX, pedestrian.position.z - playerZ) <= PANIC_RADIUS_M) {
        pedestrian.startPanic(pedestrian.position.x - playerX, pedestrian.position.z - playerZ);
        this.panicked.add(pedestrian);
      }
      pedestrian.update(dt);
    }
    if (this.ejected) {
      this.ejected.update(dt);
      if (this.ejected.state === 'exiting' && this.ejected.exitingFrames >= EJECTED_EXIT_FRAMES) {
        this.ejected.beginPanicFromExit();
        this.panicked.add(this.ejected);
      }
    }
    this.stepTraffic(dt);
  }

  private stepTraffic(dt: number): void {
    for (const car of this.world.getNpcVehicles()) {
      if (!car.npcDriven || car.occupiedBy !== 'npc') continue;
      const speed = car.npcCruiseSpeed;
      car.position.x += car.forwardX * speed * dt;
      car.position.z += car.forwardZ * speed * dt;
      car.speed = speed;
      car.root.rotation.y = car.heading;
      car.root.position.y = 0;
    }
  }

  snapshot(): NpcSnapshot {
    let panicTravel = 0;
    let panicDurationFrames = 0;
    for (const pedestrian of this.panicked) {
      panicTravel = Math.max(panicTravel, pedestrian.panicTravel);
      panicDurationFrames = Math.max(panicDurationFrames, pedestrian.panicDurationFrames);
    }
    if (this.ejected) {
      panicTravel = Math.max(panicTravel, this.ejected.panicTravel);
      panicDurationFrames = Math.max(panicDurationFrames, this.ejected.panicDurationFrames);
    }
    const driverDistance = this.ejected
      ? Math.hypot(this.ejected.position.x - this.ejectedDoorX, this.ejected.position.z - this.ejectedDoorZ)
      : 0;
    const driverTravel = this.ejected
      ? Math.max(this.ejected.travelFromDoorM, driverDistance)
      : 0;
    return {
      panicCount: this.panicked.size,
      panicTravel,
      panicDurationFrames,
      ejectedDriverState: this.ejected?.state ?? 'none',
      ejectedDriverDistanceToDoorM: driverDistance,
      ejectedDriverTravelFromDoorM: driverTravel,
      pedestrianCount: this.world.getPedestrians().length + (this.ejected ? 1 : 0),
    };
  }
}
