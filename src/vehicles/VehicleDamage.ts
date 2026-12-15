import type { Vector3 } from 'three';
import type { InteractionController, VehicleEntity } from './InteractionController';
import type { PlayerController } from '../entities/PlayerController';
import type { PedestrianManager } from '../entities/PedestrianManager';
import type { Health } from '../gameplay/Combat';
import type { TrafficManager } from '../ai/TrafficManager';
import type { PoliceDirector } from '../ai/PoliceDirector';

export class VehicleDamage {
  private readonly pending = new Map<VehicleEntity, Health>();
  private readonly wrecks = new Map<VehicleEntity, number>();
  private readonly cooldown = new Map<VehicleEntity, number>();
  private smokeTimer = 0;

  constructor(
    private readonly cars: InteractionController,
    private readonly player: PlayerController,
    private readonly pedestrians: PedestrianManager,
    private readonly traffic: TrafficManager,
    private readonly police: PoliceDirector,
    private readonly eject: () => void,
    private readonly crash: () => void,
  ) {
    for (const car of cars.vehicles) {
      car.durability.onDamage = ({ source, target }) => {
        if (!target.points) this.pending.set(car, source);
      };
      car.physics.onHardImpact = (speed, id) => {
        if (speed <= 5 || !car.durability.points) return;
        const other = cars.vehicles.find(v => v.id === id);
        const source = car === cars.activeVehicle || other === cars.activeVehicle
          ? player.combat.health : car.durability;
        const amount = Math.min(65, (speed - 4) * 4);
        for (const vehicle of [car, other]) {
          if (!vehicle || this.cooldown.has(vehicle)) continue;
          this.cooldown.set(vehicle, .4);
          vehicle.durability.receive({ source, target: vehicle.durability, amount });
        }
      };
    }
  }

  update(dt: number, focus: Vector3) {
    for (const [car, time] of this.cooldown) {
      if (time <= dt) this.cooldown.delete(car);
      else this.cooldown.set(car, time - dt);
    }
    for (const [car, time] of this.wrecks) {
      if (time > dt + 1e-6) {
        this.wrecks.set(car, time - dt);
        continue;
      }
      this.wrecks.delete(car);
      car.visuals.root.visible = car.visuals.shadow.visible = false;
      car.driverMode = 'removed';
      if (car.originMode === 'pool') {
        car.visuals.setWrecked(false);
        this.cars.releasePoliceUnit(car);
      } else if (car.originMode === 'traffic' && !this.traffic.replace(car, this.cars.vehicles, focus)) {
        this.wrecks.set(car, 1);
      }
    }

    this.resolveExplosions();
    this.smokeTimer -= dt;
    for (const car of this.cars.vehicles) {
      car.durability.tick(dt);
      if (this.smokeTimer <= 0 && car.visuals.root.visible && car.durability.points < 30 &&
          (this.wrecks.get(car) ?? Infinity) > 1.7) {
        this.cars.skidAndSmoke.emitEngineSmoke(car.physics);
      }
    }
    if (this.smokeTimer <= 0) this.smokeTimer = .17;
  }

  resolveExplosions() {
    // Map iteration also drains any secondary explosions queued by this blast.
    for (const [car, source] of this.pending) {
      this.pending.delete(car);
      if (car === this.cars.activeVehicle) this.eject();
      this.police.removeUnit(car);
      this.traffic.releaseCarjacked(car);
      car.physics.stop();
      car.driverMode = 'wreck';
      car.visuals.setWrecked(true);
      this.wrecks.set(car, 10);
      const center = car.physics.position;
      this.cars.skidAndSmoke.explode(center);
      this.crash();
      const blast = (target: Health, position: Vector3) => {
        const amount = Math.ceil(130 - 19 * center.distanceTo(position));
        if (amount > 0) target.receive({ source, target, amount });
      };
      blast(this.player.combat.health, this.cars.activeVehicle?.physics.position ?? this.player.position);
      for (const agent of this.pedestrians.liveTargets()) blast(agent.health, agent.root.position);
      for (const other of this.cars.vehicles) {
        if (other.durability.points && other.driverMode !== 'pool') blast(other.durability, other.physics.position);
      }
    }
  }
}
