import type { Vector3 } from 'three';
import type { InteractionController, VehicleEntity } from './InteractionController';
import type { PlayerController } from '../entities/PlayerController';
import type { PedestrianManager } from '../entities/PedestrianManager';
import { type Health } from '../gameplay/Combat';
import { isPlayerVehicleAggressor } from '../gameplay/WantedSystem';
import type { TrafficManager } from '../ai/TrafficManager';
import type { PoliceDirector } from '../ai/PoliceDirector';

const DRIVER_BLAST_DAMAGE = 42;
const DESTROY_FLICKER_SECONDS = 1.15;
const DESTROY_FLICKER_HZ = 14;

export class VehicleDamage {
  private readonly pending = new Map<VehicleEntity, Health>();
  private readonly fading = new Map<VehicleEntity, number>();
  private readonly respawnQueue = new Set<VehicleEntity>();
  private readonly cooldown = new Map<VehicleEntity, number>();
  private smokeTimer = 0;
  private respawnTimer = 0;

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
        let source: Health = other?.durability ?? car.durability;
        const active = cars.activeVehicle;
        if (active && (car === active || other === active)) {
          const partner = car === active ? other : car;
          if (!partner) {
            source = player.combat.health;
          } else {
            const dx = partner.physics.position.x - active.physics.position.x;
            const dz = partner.physics.position.z - active.physics.position.z;
            const len = Math.max(1e-3, Math.hypot(dx, dz));
            const nx = dx / len;
            const nz = dz / len;
            const playerToward = active.physics.velX * nx + active.physics.velZ * nz;
            const otherToward = -(partner.physics.velX * nx + partner.physics.velZ * nz);
            if (isPlayerVehicleAggressor(
              active.physics.totalSpeed,
              active.physics.isBraking,
              playerToward,
              otherToward,
              partner.driverMode === 'police',
            )) {
              source = player.combat.health;
            }
          }
        }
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
    for (const [car, time] of this.fading) {
      const remaining = time - dt;
      if (remaining > 0) {
        this.fading.set(car, remaining);
        const phase = Math.floor((DESTROY_FLICKER_SECONDS - remaining) * DESTROY_FLICKER_HZ);
        const visible = phase % 2 === 0;
        car.visuals.root.visible = visible;
        car.visuals.shadow.visible = visible;
        continue;
      }
      this.fading.delete(car);
      car.visuals.root.visible = false;
      car.visuals.shadow.visible = false;
      car.driverMode = 'removed';
      if (car.originMode === 'pool') {
        this.cars.releasePoliceUnit(car);
      } else if (car.originMode === 'traffic') {
        this.respawnQueue.add(car);
      }
    }

    this.respawnTimer = Math.max(0, this.respawnTimer - dt);
    if (this.respawnTimer <= 0 && this.respawnQueue.size > 0) {
      this.respawnTimer = 1.0;
      for (const car of [...this.respawnQueue]) {
        if (car.driverMode !== 'removed') {
          this.respawnQueue.delete(car);
          continue;
        }
        if (this.traffic.replace(car, this.cars.vehicles, focus)) {
          this.respawnQueue.delete(car);
        }
      }
    }

    this.resolveExplosions();
    this.smokeTimer -= dt;
    for (const car of this.cars.vehicles) {
      car.durability.tick(dt);
      if (this.smokeTimer <= 0 && car.visuals.root.visible && car.durability.points > 0 &&
          car.durability.points < car.durability.maxPoints * 0.3) {
        this.cars.skidAndSmoke.emitEngineSmoke(car.physics);
      }
    }
    if (this.smokeTimer <= 0) this.smokeTimer = .17;
  }

  resolveExplosions() {
    // Map iteration also drains any secondary explosions queued by this blast.
    for (const [car, source] of this.pending) {
      this.pending.delete(car);
      const wasDriven = car === this.cars.activeVehicle;
      if (wasDriven) this.eject();
      this.police.removeUnit(car);
      this.traffic.releaseCarjacked(car);
      car.physics.stop();
      car.driverMode = 'wreck';
      car.visuals.setDestroyed();
      this.fading.set(car, DESTROY_FLICKER_SECONDS);
      const center = car.physics.position;
      this.cars.skidAndSmoke.explode(center);
      this.crash();
      const blast = (target: Health, position: Vector3) => {
        const amount = Math.ceil(130 - 19 * center.distanceTo(position));
        if (amount > 0) target.receive({ source, target, amount });
      };
      // The ejected driver takes a survivable shock instead of a point-blank
      // lethal blast; the normal death flow still fires if health reaches zero.
      if (wasDriven) {
        this.player.combat.health.receive({
          source,
          target: this.player.combat.health,
          amount: DRIVER_BLAST_DAMAGE,
        });
      } else {
        blast(this.player.combat.health, this.player.position);
      }
      for (const agent of this.pedestrians.liveTargets()) blast(agent.health, agent.root.position);
      for (const other of this.cars.vehicles) {
        if (other.durability.points && other.driverMode !== 'pool') blast(other.durability, other.physics.position);
      }
    }
  }
}
