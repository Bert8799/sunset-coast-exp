import * as THREE from 'three';
import type { VehicleId } from '../types/protocol';
import { VEHICLE_DIMENSIONS } from '../entities/vehicleSpecs';
import type { VehicleSystem } from './VehicleSystem';

const WARM = 0xffd39a;
const POLICE_RED = 0xff2418;
const POLICE_BLUE = 0x2c7dff;
const HEADLIGHT_INTENSITY = 24;
const POLICE_INTENSITY = 18;

/**
 * Applies lamp state to the vehicle shells and owns the small shared light
 * rigs. Keeping one headlight pair and two police pairs in the scene (always
 * visible, intensity faded to zero) keeps the light count constant, so the
 * first car entry or mission start never triggers a fresh shader compile.
 */
export class VehicleLights {
  private phase = 0;
  private readonly headlightRig = new THREE.Group();
  private readonly headlights: THREE.SpotLight[] = [];
  private readonly policeRigs: Array<{ red: THREE.PointLight; blue: THREE.PointLight }> = [];

  constructor(
    private readonly scene: THREE.Scene,
    private readonly fleet: VehicleSystem,
  ) {
    for (const side of [-1, 1]) {
      const spot = new THREE.SpotLight(WARM, 0, 30, 0.44, 0.85, 1.45);
      spot.castShadow = false;
      // The local offsets are refreshed from the active vehicle each tick.
      spot.position.set(side * 0.8, 0.68, 1.7);
      spot.target.position.set(side * 1.1, 0.1, 18);
      this.headlightRig.add(spot, spot.target);
      this.headlights.push(spot);
    }
    this.scene.add(this.headlightRig);

    for (let index = 0; index < 2; index += 1) {
      const red = new THREE.PointLight(POLICE_RED, 0, 13, 2);
      const blue = new THREE.PointLight(POLICE_BLUE, 0, 13, 2);
      this.scene.add(red, blue);
      this.policeRigs.push({ red, blue });
    }
  }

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

    const snapshot = this.fleet.snapshot();
    const active = snapshot.activeId
      ? VEHICLE_DIMENSIONS[snapshot.activeId as VehicleId]
      : null;
    if (active && snapshot.headlightsOn) {
      const headlightX = active.width * 0.32;
      const frontZ = active.length / 2 - 0.42;
      this.headlightRig.position.set(snapshot.x, snapshot.y, snapshot.z);
      this.headlightRig.rotation.set(0, snapshot.yaw, 0);
      for (const [index, spot] of this.headlights.entries()) {
        const side = index === 0 ? -1 : 1;
        spot.position.set(side * headlightX, 0.68, frontZ);
        spot.target.position.set(side * headlightX * 1.4, 0.1, frontZ + 18);
        spot.intensity = HEADLIGHT_INTENSITY;
      }
    } else {
      for (const spot of this.headlights) spot.intensity = 0;
    }

    const flash = 0.5 + 0.5 * Math.sin(this.phase * Math.PI * 2);
    const red = Math.max(0, flash * 1.4 - 0.2) * POLICE_INTENSITY;
    const blue = Math.max(0, -flash * 1.4 - 0.2 + 1.2) * POLICE_INTENSITY;
    let rigIndex = 0;
    for (const blip of this.fleet.blips()) {
      if (rigIndex >= this.policeRigs.length) break;
      if (!blip.pursuing) continue;
      const rig = this.policeRigs[rigIndex]!;
      rig.red.position.set(blip.x - 0.32, 1.96, blip.z + 0.15);
      rig.blue.position.set(blip.x + 0.32, 1.96, blip.z + 0.15);
      rig.red.intensity = red;
      rig.blue.intensity = blue;
      rigIndex += 1;
    }
    for (; rigIndex < this.policeRigs.length; rigIndex += 1) {
      const rig = this.policeRigs[rigIndex]!;
      rig.red.intensity = 0;
      rig.blue.intensity = 0;
    }
  }

  dispose(): void {
    this.headlightRig.removeFromParent();
    for (const spot of this.headlights) spot.dispose();
    for (const rig of this.policeRigs) {
      rig.red.removeFromParent();
      rig.blue.removeFromParent();
      rig.red.dispose();
      rig.blue.dispose();
    }
    this.headlights.length = 0;
    this.policeRigs.length = 0;
    this.scene.remove(this.headlightRig);
  }
}
