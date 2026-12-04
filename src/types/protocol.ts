/**
 * Shared, read-only protocols for the Sunset Coast simulation.
 *
 * This module is deliberately free of DOM access, renderer imports and
 * business logic. Systems, UI and the debug bridge all speak through these
 * shapes so deterministic replay and the HUD observe the same state.
 */

export type PlayerMode = 'foot' | 'driving';
export type PlayerAnim = 'Idle' | 'Walk' | 'Run';
export type VehicleId = 'car_sport' | 'car_sedan' | 'car_suv' | 'car_police';
export type PropId = 'prop_hydrant' | 'prop_crate';

/** A moving vehicle that nearby pedestrians should react to. */
export interface VehicleThreat {
  x: number;
  z: number;
  yaw: number;
  width: number;
  length: number;
  vx: number;
  vz: number;
  speed: number;
  police: boolean;
}

/** A vehicle-pedestrian contact surfaced to the composition root. */
export interface PedImpact {
  x: number;
  z: number;
  vx: number;
  vz: number;
  speed: number;
}

/** A vehicle-vehicle contact surfaced to the composition root. */
export interface VehicleCrash {
  x: number;
  z: number;
  impactSpeed: number;
}

/** Read-only pedestrian surface used by the walking controller. */
export interface PedAccess {
  playerBlocked(x: number, z: number, radius: number): boolean;
  consumeImpacts(): PedImpact[];
}

/** Ground footprint used for on-foot separation from parked/driving cars. */
export interface VehicleBlockBox {
  x: number;
  z: number;
  yaw: number;
  width: number;
  length: number;
}

/** Snapshot returned when the player takes over a vehicle. */
export interface VehicleEnterResult {
  id: VehicleId;
  /** True when the vehicle was cruising traffic and the driver is ejected. */
  moving: boolean;
  x: number;
  z: number;
  yaw: number;
  speed: number;
}

export interface PropHit {
  id: PropId;
  /** Unique collider tag for the concrete prop instance. */
  tag: string;
  x: number;
  z: number;
  impactSpeed: number;
  vx: number;
  vz: number;
}

export interface VehicleLightInfo {
  id: VehicleId;
  headlights: boolean;
  brake: boolean;
  pursuing: boolean;
}
export type ReviewView =
  | 'follow'
  | 'aerial_overview'
  | 'ocean_drive'
  | 'beach_ramp'
  | 'roundabout'
  | 'pursuit_overhead';

export interface PlayerSnapshot {
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  anim: PlayerAnim;
  mode: PlayerMode;
  cash: number;
  supportError: number;
  camForwardDot: number;
  camRightDot: number;
}

export interface CameraSnapshot {
  viewName: string;
  yaw: number;
  pitch: number;
  forwardX: number;
  forwardZ: number;
}

export interface VehicleSnapshot {
  activeId: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  pitch: number;
  roll: number;
  driftActive: boolean;
  skidMarkCount: number;
  smokeCount: number;
  sandSprayCount: number;
  onSand: boolean;
  headlightsOn: boolean;
  brakeLightsOn: boolean;
  wheelContactError: number;
}

export interface WantedSnapshot {
  stars: number;
  arrestCount: number;
  evadeCount: number;
}

export interface MissionSnapshot {
  active: boolean;
  timeLeft: number;
  completedCount: number;
  checkpointIndex: number;
  checkpointTotal: number;
}

export interface HudSnapshot {
  minimapVisible: boolean;
  language: 'zh-CN';
  missionLabel: string;
}

/** Top-down blip consumed by the HUD minimap. */
export interface MinimapBlip {
  x: number;
  z: number;
  police: boolean;
  pursuing: boolean;
  active: boolean;
}

/** Read-only minimap frame assembled by the composition root for the HUD. */
export interface MinimapFrame {
  playerX: number;
  playerZ: number;
  playerYaw: number;
  vehicles: readonly MinimapBlip[];
  missionActive: boolean;
  pickupX: number;
  pickupZ: number;
  dropoffX: number;
  dropoffZ: number;
}

export interface AudioSnapshot {
  engineActive: boolean;
  hornCount: number;
}

export interface GameSnapshot {
  player: PlayerSnapshot;
  camera: CameraSnapshot;
  vehicle: VehicleSnapshot;
  carjack: { ejectedCount: number };
  peds: { panickingCount: number; hitCount: number };
  props: { destroyedCount: number };
  wanted: WantedSnapshot;
  police: { activePursuers: number; nearestDistance: number };
  mission: MissionSnapshot;
  hud: HudSnapshot;
  audio: AudioSnapshot;
  bounds: { outOfWorldCount: number };
  replay: { seed: number; deterministic: boolean };
}

export interface AabbCollider {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  /** Optional semantic tag used by later milestones (vehicles, props...). */
  tag?: string;
}

/** The only world surface the simulation is allowed to see. */
export interface WorldQuery {
  heightAt(x: number, z: number): number;
  isOnSand(x: number, z: number): boolean;
  readonly colliders: readonly AabbCollider[];
}

export interface InputState {
  isDown(code: string): boolean;
  /** Returns true once for every press edge, then consumes it. */
  consumePressed(code: string): boolean;
  /** Optional pointer look delta accumulated since the previous tick. */
  consumePointerDelta?(): PointerDelta;
}

/**
 * Read-only vehicle surface exposed to the walking controller, pedestrians,
 * wanted logic and HUD. The vehicle system is the sole writer of everything
 * behind it.
 */
export interface VehicleAccess {
  nearestEnterable(x: number, z: number, maxDistance: number): VehicleId | null;
  /** True when the nearest vehicle is a cruising civilian car. */
  isMovingCivilian(vehicleId: VehicleId): boolean;
  /** Takes over the nearest free vehicle and reports whether a driver fled. */
  enterNearest(x: number, z: number, maxDistance: number): VehicleEnterResult | null;
  exit(): void;
  /** Ground-snapped position beside the active vehicle's left door. */
  exitPoint(): { x: number; z: number; yaw: number } | null;
  snapshot(): VehicleSnapshot;
  readonly outOfWorlds: number;
  /** Ground OBBs for on-foot separation (all cars, active one included). */
  playerBlockers(): readonly VehicleBlockBox[];
  /** Allocation-free circle-vs-vehicle test for the walking controller. */
  playerBlocked(x: number, z: number, radius: number): boolean;
  /** Moving cars that can startle pedestrians. */
  threats(): readonly VehicleThreat[];
  /** Per-entity lamp state consumed by the visual light rig. */
  lightInfo(): readonly VehicleLightInfo[];
  nearestPoliceDistance(x: number, z: number): number;
  activePursuers(): number;
  consumeCarjack(): VehicleEnterResult | null;
  consumePropHits(): PropHit[];
  consumeCrashes(): VehicleCrash[];
  consumeLightToggle(): boolean | null;
}

export interface PointerDelta {
  x: number;
  y: number;
}

export interface DebugBridge {
  advance(frames: number): void;
  setView(name: string): void;
  snapshot(): GameSnapshot;
}
