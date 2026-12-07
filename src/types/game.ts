export type ViewName =
  | 'follow'
  | 'chase'
  | 'topdown'
  | 'deco'
  | 'approach'
  | 'beach'
  | 'road'
  | 'mission'
  | 'hud'
  | 'fallback';

export type AnimationName = 'Idle' | 'Walk' | 'Run';

export type PlayerMode = 'onFoot' | 'entering' | 'driving';

export interface GroundBasis {
  forward: { x: number; z: number };
  right: { x: number; z: number };
}

export interface BoxCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  assetId?: string;
}

export interface InputState {
  forward: boolean;
  back: boolean;
  left: boolean;
  right: boolean;
  run: boolean;
  handbrake: boolean;
}

export interface PlayerSnapshot {
  mode: PlayerMode;
  pos: { x: number; y: number; z: number };
  supportY: number;
  supportErrorAbsM: number;
  animation: string;
  locomotionBlend: number;
  forwardDeltaCamera: number;
  rightDeltaCamera: number;
  nearestCarDistance: number;
}

export type Occupant = 'none' | 'player' | 'npc';

export interface DriftSnapshot {
  lateralSpeed: number;
  smokeParticles: number;
  skidTemp: number;
}

export interface VehicleSnapshot {
  id: string;
  occupiedBy: Occupant;
  speed: number;
  signedForwardDistance: number;
  reverseDistance: number;
  headingDelta: number;
  bodyPitchAbs: number;
  bodyRollAbs: number;
  wheelContactError: number;
  headlightsOn: boolean;
  collisionResponse: boolean;
  handlingProfile: string;
  drift: DriftSnapshot;
}

export interface HandlingSnapshot {
  profileCount: number;
  deltaSportToSedanGrip: number;
  deltaSportToSedanAccel: number;
}

export interface PropSnapshot {
  state: 'intact' | 'broken' | 'removed';
  collisionDisabled: boolean;
}

export interface PropsSnapshot {
  crate: PropSnapshot;
  hydrant: PropSnapshot;
  debrisCount: number;
}

export interface CameraSnapshot {
  groundForward: { x: number; z: number };
  groundRight: { x: number; z: number };
  view: ViewName;
  occluderCount: number;
  occluderPushInM: number;
  occluderMaxPushInM: number;
  boomDistanceM: number;
  occluderRestoreRateMps: number;
  playerScreenXNorm: number;
  playerScreenYNorm: number;
}

export interface WorldSnapshot {
  connectedZoneCount: number;
  routeClearanceM: number;
  beachOpeningClearanceM: number;
  landmarkVisibleCount: number;
  activeZone: string;
  hdriActive: boolean;
  materialsDistinctCount: number;
  shadowLengthRatio: number;
  contactShadowCount: number;
}

export interface RevealSnapshot {
  lifeguardTowerVisible: boolean;
  towerSunOverlapDeg: number;
  towerDistanceM: number;
  approachDistanceToOpeningM: number;
}

export interface AmbientSnapshot {
  awningCount: number;
  neonLuminance: number;
  awningWaveHz: number;
  awningWavePhase: number;
}

export interface DiagnosticSnapshot {
  gridUnitMeters: number;
  assetBoundsVisible: boolean;
}

export interface PalmSnapshot {
  sampledCrownCount: number;
  crownSolidVolumeCount: number;
  frondTierCount: number;
  frondCountPerTier: number;
  frondBladeThicknessM: number;
  minFrondGapM: number;
  frondArcDeg: number;
  frondTipDroopDeg: number;
  tierGreenDelta: number;
  maxSampleDistanceM: number;
}

export interface HudSnapshot {
  locale: string;
  contextIsChinese: boolean;
  contextText: string;
  contextVisible: boolean;
  minimapVisible: boolean;
  cashVisible: boolean;
  wantedVisible: boolean;
  wantedLevel: number;
  wantedOutcome: string;
  pursuitActive: boolean;
  missionTimerVisible: boolean;
  offerOnMinimap: boolean;
  beaconOnMinimap: boolean;
  beaconCoversReticle: boolean;
}

export interface NpcSnapshot {
  panicCount: number;
  panicTravel: number;
  panicDurationFrames: number;
  ejectedDriverState: string;
  ejectedDriverDistanceToDoorM: number;
  ejectedDriverTravelFromDoorM: number;
  pedestrianCount: number;
}

export interface PoliceSnapshot {
  activeCount: number;
  initialSeparation: number;
  currentSeparation: number;
  approachLaneCount: number;
  clearRouteWidthM: number;
  maxSpawnsPerStep: number;
  dispatchStepCount: number;
  minSpawnDistanceM: number;
  spawnedOutsideViewAll: boolean;
  maxFrameTimeMsDuringDispatch: number;
}

export interface CarjackSnapshot {
  currentStage: CarjackStage;
  stagesSeen: CarjackStage[];
  driverVisible: boolean;
  playerVisible: boolean;
  seatEntryDistanceM: number;
  transitionFrames: number;
  sawEntering: boolean;
  ejectedDriverStartDistanceM: number;
  maxDriverDoorDistanceM: number;
  minDriverDoorDistanceM: number;
  maxPlayerStepM: number;
  addedMeshCount: number;
  assetReloadCount: number;
  preparedBeforeStart: boolean;
}

export type CarjackStage =
  | 'approach'
  | 'driverAway'
  | 'seated';

export interface WarmupSnapshot {
  driverCompiled: boolean;
  missionMarkerCompiled: boolean;
  markerMaterialCompileCount: number;
}

export interface PerfSnapshot {
  maxFrameMs: number;
  p95FrameMs: number;
  rendersPerAnimationFrame: number;
  maxFrameTimeMs: number;
  maxFrameTimeMsDuringDispatch: number;
  maxFrameMsDuringMissionAccept: number;
  maxFrameMsDuringMissionComplete: number;
}

export interface WantedSnapshot {
  level: number;
  outcome: string;
  pursuitActive: boolean;
  leadM: number;
  leadDurationFrames: number;
  escapeEligible: boolean;
}

export interface AudioSnapshot {
  ambientGain: number;
  engineGain: number;
  driftSynthActive: boolean;
  driftGain: number;
  sirenGain: number;
  sirenPeakGain: number;
  footstepGain: number;
  hornGain: number;
}

export type MissionStatus = 'idle' | 'offered' | 'active' | 'complete' | 'failed';

export interface MissionSnapshot {
  status: MissionStatus;
  timer: number;
  cash: number;
  cashDelta: number;
  offerAvailable: boolean;
  offerX: number;
  offerZ: number;
  dropoffX: number;
  dropoffZ: number;
  routeDistanceM: number;
  beaconVisible: boolean;
  beaconDistanceVisibleM: number;
  markerMaterialCount: number;
  markerRuntimeAllocationCount: number;
  completionAllocationCount: number;
  controlLockedFrames: number;
  completionRadiusM: number;
  completionDistanceM: number;
}

export interface OfferSnapshot {
  ringVisible: boolean;
  ringRotatedDeg: number;
  distanceM: number;
  promptText: string;
  promptHasDistanceM: boolean;
  promptHasBearing: boolean;
  promptHasAcceptKey: boolean;
}

export interface LoadFallbackSnapshot {
  proxyVisible: boolean;
  assetId: string;
  footprintMismatchM: number;
  collisionVolumePreserved: boolean;
  supportHeightPreserved: boolean;
  interactionAnchorPreserved: boolean;
}

export interface GameSnapshot {
  frame: number;
  player: PlayerSnapshot;
  vehicle: VehicleSnapshot;
  handling: HandlingSnapshot;
  props: PropsSnapshot;
  camera: CameraSnapshot;
  world: WorldSnapshot;
  reveal: RevealSnapshot;
  ambient: AmbientSnapshot;
  diagnostic: DiagnosticSnapshot;
  palm: PalmSnapshot;
  npc: NpcSnapshot;
  police: PoliceSnapshot;
  wanted: WantedSnapshot;
  hud: HudSnapshot;
  audio: AudioSnapshot;
  mission: MissionSnapshot;
  offer: OfferSnapshot;
  loadFallback: LoadFallbackSnapshot;
  carjack: CarjackSnapshot;
  warmup: WarmupSnapshot;
  perf: PerfSnapshot;
}

export interface DebugApi {
  snapshot(): GameSnapshot;
  advance(frames: number): void;
  setView(name: ViewName): void;
}

export type KeyCode =
  | 'KeyW'
  | 'KeyA'
  | 'KeyS'
  | 'KeyD'
  | 'ShiftLeft'
  | 'ShiftRight'
  | 'Space'
  | 'KeyF'
  | 'KeyG'
  | 'KeyH';
