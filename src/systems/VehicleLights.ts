import type { VehicleSystem } from './VehicleSystem';

/**
 * Applies lamp state to the vehicle shells. It never mutates simulation state;
 * it is the visual owner for headlight beams, brake glow and police flashes.
 */
export class VehicleLights {
  private phase = 0;

  constructor(private readonly fleet: VehicleSystem) {}

  update(dt: number): void {
    this.phase = (this.phase + dt * 1.15) % 1;
    const info = this.fleet.lightInfo();
    for (let index = 0; index < this.fleet.vehicles.length; index += 1) {
      const entity = this.fleet.vehicles[index]!;
      const state = info[index]!;
      entity.setLights({
        headlights: state.headlights,
        brake: state.brake,
        policePhase: this.phase,
        pursuing: state.pursuing,
      });
    }
  }
}
