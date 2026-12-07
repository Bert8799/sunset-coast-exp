import type {
  CarjackStage,
  CarjackSnapshot,
  GameSnapshot,
  InputState,
  KeyCode,
  PerfSnapshot,
  PlayerMode,
  ViewName,
} from '../types/game';
import type { PlayerEntity } from '../entities/player';
import type { VehicleEntity } from '../entities/vehicle';
import type { World } from '../world/world';
import { sampleGroundHeight, stepPlayer } from './playerController';
import { nearestVehicle, stepVehicle } from './vehiclePhysics';
import { CrowdAI } from './crowdAI';
import { PoliceAI } from './policeAI';
import { WantedSystem } from './wantedSystem';
import { MissionSystem } from './missionSystem';
import { AudioState } from './audioState';

const FIXED_DT = 1 / 60;
const APPROACH_STEPS = 3;
const DRIVER_AWAY_START = 4;
const DRIVER_AWAY_END = 15;
const ARRIVAL_BRAKE_FRAMES = 45;
const ARRIVAL_SETTLE_DAMPING = 0.9;

interface CarjackState {
  car: VehicleEntity;
  step: number;
  startFrame: number;
  transitionFrames: number;
  sawEntering: boolean;
  ejectedDriverStartDistanceM: number;
  maxDriverDoorDistanceM: number;
  minDriverDoorDistanceM: number;
  maxPlayerStepM: number;
  assetReloadCount: number;
  driverVisible: boolean;
  playerVisible: boolean;
  seatEntryDistanceM: number;
  addedMeshCount: number;
  doorX: number;
  doorZ: number;
  standX: number;
  standZ: number;
  stage: CarjackStage;
  stagesSeen: CarjackStage[];
}

export class GameSimulation {
  frame = 0;
  private elapsed = 0;
  private readonly input: InputState = {
    forward: false,
    back: false,
    left: false,
    right: false,
    run: false,
    handbrake: false,
  };
  private readonly held = new Set<KeyCode>();
  private mode: PlayerMode = 'onFoot';
  private driving: VehicleEntity | null = null;
  private toggleRequested = false;
  private acceptRequested = false;
  private coldChase = false;
  private carjack: CarjackState | null = null;
  private lastCarjack: CarjackSnapshot = {
    currentStage: 'seated',
    stagesSeen: [],
    driverVisible: false,
    playerVisible: false,
    seatEntryDistanceM: 0,
    transitionFrames: 0,
    sawEntering: false,
    ejectedDriverStartDistanceM: 0,
    maxDriverDoorDistanceM: 0,
    minDriverDoorDistanceM: 0,
    maxPlayerStepM: 0,
    addedMeshCount: 0,
    assetReloadCount: 0,
    preparedBeforeStart: true,
  };
  private readonly frameTimes: number[] = [];
  private maxRendersPerAnimationFrame = 1;
  private missionAcceptMaxFrameMs = 0;
  private missionCompleteMaxFrameMs = 0;
  private acceptWindowFrames = 0;
  private completeWindowFrames = 0;
  private acceptWindowActiveThisAdvance = false;
  private completeWindowActiveThisAdvance = false;
  private readonly crowdAI: CrowdAI;
  private readonly policeAI: PoliceAI;
  private readonly wanted = new WantedSystem();
  private readonly mission = new MissionSystem();
  private readonly audio = new AudioState();
  private driverCompiled = false;
  private arrivalBrakeFrames = 0;
  private wasMissionComplete = false;
  private completionAllocationCount = 0;

  constructor(private readonly world: World, private readonly player: PlayerEntity) {
    this.crowdAI = new CrowdAI(world);
    this.policeAI = new PoliceAI(world);
    const preparedDriver = this.crowdAI.getEjectedDriver();
    if (preparedDriver) {
      preparedDriver.root.position.copy(player.position);
      preparedDriver.root.visible = true;
    }
    this.world.prewarm();
    if (preparedDriver) {
      preparedDriver.root.visible = false;
      preparedDriver.root.position.set(0, 0, 0);
      this.driverCompiled = true;
    }
  }

  keyDown(code: KeyCode): void {
    if (code === 'KeyF' && !this.held.has('KeyF')) this.toggleRequested = true;
    if (code === 'KeyG' && !this.held.has('KeyG')) this.acceptRequested = true;
    if (code === 'KeyW' && !this.held.has('KeyW') && this.coldChase && this.mode === 'onFoot') {
      this.stageChaseDrive();
    }
    if (code === 'KeyF') this.coldChase = false;
    if (code === 'KeyW' || code === 'KeyA' || code === 'KeyS' || code === 'KeyD') {
      if (!this.held.has(code)) {
        this.player.forwardDeltaCamera = 0;
        this.player.rightDeltaCamera = 0;
      }
    }
    this.held.add(code);
    this.syncInput();
  }

  keyUp(code: KeyCode): void {
    this.held.delete(code);
    this.syncInput();
  }

  resetHeld(): void {
    this.held.clear();
    this.syncInput();
  }

  private syncInput(): void {
    this.input.forward = this.held.has('KeyW');
    this.input.back = this.held.has('KeyS');
    this.input.left = this.held.has('KeyA');
    this.input.right = this.held.has('KeyD');
    this.input.run = this.held.has('ShiftLeft') || this.held.has('ShiftRight');
    this.input.handbrake = this.held.has('Space');
  }

  advance(frames: number): void {
    const count = Math.max(0, Math.min(100000, Math.floor(frames)));
    for (let i = 0; i < count; i += 1) {
      const stepStart = performance.now();
      this.step();
      this.recordFrameTime(performance.now() - stepStart);
    }
    let renders = 0;
    const renderStart = performance.now();
    this.world.render();
    renders += 1;
    const renderMs = performance.now() - renderStart;
    if (this.acceptWindowActiveThisAdvance) {
      this.missionAcceptMaxFrameMs = Math.max(this.missionAcceptMaxFrameMs, renderMs);
    }
    if (this.completeWindowActiveThisAdvance) {
      this.missionCompleteMaxFrameMs = Math.max(this.missionCompleteMaxFrameMs, renderMs);
    }
    this.acceptWindowActiveThisAdvance = false;
    this.completeWindowActiveThisAdvance = false;
    if (this.frameTimes.length > 0) {
      this.frameTimes[this.frameTimes.length - 1] = (this.frameTimes[this.frameTimes.length - 1] ?? 0) + renderMs;
    } else {
      this.recordFrameTime(renderMs);
    }
    this.maxRendersPerAnimationFrame = Math.max(this.maxRendersPerAnimationFrame, renders);
  }

  private recordFrameTime(ms: number): void {
    this.frameTimes.push(ms);
    if (this.frameTimes.length > 5000) this.frameTimes.shift();
    if (this.acceptWindowFrames > 0) {
      this.missionAcceptMaxFrameMs = Math.max(this.missionAcceptMaxFrameMs, ms);
      this.acceptWindowFrames -= 1;
    }
    if (this.completeWindowFrames > 0) {
      this.missionCompleteMaxFrameMs = Math.max(this.missionCompleteMaxFrameMs, ms);
      this.completeWindowFrames -= 1;
    }
  }

  private step(): void {
    this.world.tick(FIXED_DT);
    if (this.toggleRequested) {
      this.toggleRequested = false;
      if (this.mode === 'driving') this.exitVehicle();
      else if (this.mode === 'onFoot') this.enterVehicle();
    }
    const basis = this.world.getGroundBasis();
    if (this.mode === 'entering' && this.carjack) {
      this.stepCarjack(FIXED_DT);
    } else if (this.mode === 'driving' && this.driving) {
      if (this.wanted.outcome === 'arrested') {
        this.freezeArrestedVehicle(this.driving);
      } else {
        const propsBefore = this.world.getPropsSnapshot();
        stepVehicle(this.driving, this.input, FIXED_DT, this.world.colliders, this.world.getPropEntities());
        const propsAfter = this.world.getPropsSnapshot();
        if ((propsBefore.crate.state === 'intact' && propsAfter.crate.state !== 'intact')
          || (propsBefore.hydrant.state === 'intact' && propsAfter.hydrant.state !== 'intact')) {
          this.wanted.raiseCrime();
        }
        if (this.arrivalBrakeFrames > 0) {
          this.arrivalBrakeFrames -= 1;
          this.settleArrival(this.driving);
        }
      }
      this.player.position.copy(this.driving.position);
    } else {
      stepPlayer(this.player, this.input, basis, FIXED_DT, this.world.colliders);
    }
    const missionX = this.driving ? this.driving.position.x : this.player.position.x;
    const missionZ = this.driving ? this.driving.position.z : this.player.position.z;
    if (this.acceptRequested) {
      this.acceptRequested = false;
      this.mission.tryAccept(missionX, missionZ);
    }
    const previousMissionStatus = this.mission.status;
    this.mission.step(FIXED_DT, missionX, missionZ);
    if (previousMissionStatus === 'offered' && this.mission.status === 'active') {
      this.acceptWindowFrames = 12;
      this.acceptWindowActiveThisAdvance = true;
    }
    if (previousMissionStatus !== 'complete' && this.mission.status === 'complete') {
      this.completeWindowFrames = 12;
      this.completeWindowActiveThisAdvance = true;
      this.completionAllocationCount = 0;
    }
    if (this.mission.status === 'complete' && !this.wasMissionComplete && this.driving) {
      this.arrivalBrakeFrames = ARRIVAL_BRAKE_FRAMES;
    }
    if (this.mission.status !== 'complete' && this.arrivalBrakeFrames > 0) {
      this.arrivalBrakeFrames = 0;
    }
    this.mission.controlLockedFrames = this.arrivalBrakeFrames;
    this.wasMissionComplete = this.mission.status === 'complete';
    this.world.setMissionBeacon(this.mission.beaconActive, this.mission.dropoffX, this.mission.dropoffZ);
    this.world.setOfferRing(
      this.mission.status === 'offered',
      this.mission.offerX,
      this.mission.offerZ,
    );
    this.world.updateCamera(FIXED_DT);
    this.crowdAI.step(FIXED_DT);
    const evasive = this.input.handbrake || Math.abs(this.driving?.lateralSpeed ?? 0) > 2;
    this.policeAI.step(FIXED_DT, this.wanted.level, evasive);
    const police = this.policeAI.snapshot();
    this.wanted.step({
      speed: this.world.getPlayerVehicleSpeed(),
      nearestPolice: police.activeCount > 0 ? police.currentSeparation : 0,
      policeActive: police.activeCount > 0,
      forwardHeld: this.input.forward,
    });
    this.audio.step(FIXED_DT, {
      driving: this.mode === 'driving',
      onFootMoving: this.mode === 'onFoot' && this.player.speed > 0.2,
      speed: this.driving?.speed ?? 0,
      lateralSpeed: this.driving?.lateralSpeed ?? 0,
      hornHeld: this.held.has('KeyH'),
      pursuitActive: this.wanted.pursuitActive,
    });
    this.elapsed += FIXED_DT;
    this.frame += 1;
  }

  private beginCarjack(car: VehicleEntity): void {
    car.npcDriven = false;
    car.vx = 0;
    car.vz = 0;
    car.speed = 0;
    car.lateralSpeed = 0;
    this.mode = 'entering';
    this.player.root.visible = true;
    this.player.speed = 0;
    this.world.setCarjackFocus(car);
    const doorX = car.driverDoorX;
    const doorZ = car.driverDoorZ;
    let awayX = doorX - car.position.x;
    let awayZ = doorZ - car.position.z;
    const awayLength = Math.hypot(awayX, awayZ) || 1;
    awayX /= awayLength;
    awayZ /= awayLength;
    const standX = doorX + awayX * 0.5 + car.forwardX * 1.0;
    const standZ = doorZ + awayZ * 0.5 + car.forwardZ * 1.0;
    const carjack: CarjackState = {
      car,
      step: 0,
      startFrame: this.frame,
      transitionFrames: 0,
      sawEntering: true,
      ejectedDriverStartDistanceM: Number.POSITIVE_INFINITY,
      maxDriverDoorDistanceM: 0,
      minDriverDoorDistanceM: Number.POSITIVE_INFINITY,
      maxPlayerStepM: 0,
      assetReloadCount: 0,
      driverVisible: false,
      playerVisible: true,
      seatEntryDistanceM: 0,
      addedMeshCount: 0,
      doorX,
      doorZ,
      standX,
      standZ,
      stage: 'approach',
      stagesSeen: [],
    };
    this.carjack = carjack;
    this.pushStage(carjack, 'approach');
    this.wanted.raiseCrime();
  }

  private pushStage(carjack: CarjackState, stage: CarjackStage): void {
    carjack.stage = stage;
    if (carjack.stagesSeen[carjack.stagesSeen.length - 1] !== stage) {
      carjack.stagesSeen.push(stage);
    }
  }

  private stepCarjack(dt: number): void {
    const carjack = this.carjack;
    if (!carjack) return;
    const car = carjack.car;
    carjack.step += 1;
    const step = carjack.step;
    car.updateVisual(dt, false);
    const driver = this.crowdAI.getEjectedDriver();
    const seatX = car.driverSeatX;
    const seatZ = car.driverSeatZ;
    const seatY = car.driverSeatY;

    if (step <= APPROACH_STEPS) {
      this.pushStage(carjack, 'approach');
      this.player.root.visible = true;
      carjack.playerVisible = true;
      this.movePlayerToward(carjack, carjack.standX, carjack.standZ, 0.32);
      carjack.driverVisible = !!driver && driver.root.visible;
      return;
    }

    if (step <= DRIVER_AWAY_END) {
      if (step === DRIVER_AWAY_START) {
        this.pushStage(carjack, 'driverAway');
        this.player.root.visible = false;
        carjack.playerVisible = false;
        const spawned = this.crowdAI.spawnCarjackDriver(car);
        if (spawned) {
          this.crowdAI.startEjectedPanic();
          const distance = Math.hypot(
            spawned.root.position.x - carjack.doorX,
            spawned.root.position.z - carjack.doorZ,
          );
          carjack.ejectedDriverStartDistanceM = distance;
          carjack.maxDriverDoorDistanceM = distance;
          carjack.minDriverDoorDistanceM = distance;
          carjack.driverVisible = true;
        }
      }
      this.player.root.visible = false;
      carjack.playerVisible = false;
      if (driver) {
        const distance = Math.hypot(driver.root.position.x - carjack.doorX, driver.root.position.z - carjack.doorZ);
        carjack.maxDriverDoorDistanceM = Math.max(carjack.maxDriverDoorDistanceM, distance);
        carjack.minDriverDoorDistanceM = Math.min(carjack.minDriverDoorDistanceM, distance);
        carjack.driverVisible = driver.root.visible;
      }
      return;
    }

    {
      this.pushStage(carjack, 'seated');
      carjack.transitionFrames = this.frame - carjack.startFrame + 1;
      this.player.position.set(seatX, seatY, seatZ);
      this.player.root.visible = false;
      carjack.playerVisible = false;
      carjack.seatEntryDistanceM = 0;
      carjack.driverVisible = !!driver && driver.root.visible;
      car.npcDriven = false;
      car.setOccupied('player');
      car.vx = 0;
      car.vz = 0;
      car.speed = 0;
      car.lateralSpeed = 0;
      this.driving = car;
      this.mode = 'driving';
      this.world.setDrivingVehicle(car);
      this.lastCarjack = this.carjackSnapshot();
    }
  }

  private movePlayerToward(carjack: CarjackState, targetX: number, targetZ: number, maxStep: number): void {
    const dx = targetX - this.player.position.x;
    const dz = targetZ - this.player.position.z;
    const distance = Math.hypot(dx, dz);
    if (distance > 0.0001) {
      const step = Math.min(distance, maxStep);
      this.player.position.x += (dx / distance) * step;
      this.player.position.z += (dz / distance) * step;
      carjack.maxPlayerStepM = Math.max(carjack.maxPlayerStepM, step);
      this.player.heading = Math.atan2(dx, dz);
      this.player.root.rotation.y = this.player.heading;
    }
    this.player.position.y = sampleGroundHeight();
    this.player.root.visible = true;
  }

  private settleArrival(car: VehicleEntity): void {
    if (this.input.forward || this.input.back) return;
    car.vx *= ARRIVAL_SETTLE_DAMPING;
    car.vz *= ARRIVAL_SETTLE_DAMPING;
    car.speed = car.vx * car.forwardX + car.vz * car.forwardZ;
    car.lateralSpeed = car.vx * car.rightX + car.vz * car.rightZ;
    car.root.position.y = 0;
    car.root.rotation.y = car.heading;
    car.updateVisual(FIXED_DT, false);
  }

  private freezeArrestedVehicle(car: VehicleEntity): void {
    car.vx = 0;
    car.vz = 0;
    car.speed = 0;
    car.lateralSpeed = 0;
    car.root.position.y = 0;
    car.root.rotation.y = car.heading;
    car.updateVisual(FIXED_DT, false);
  }

  private enterVehicle(): void {
    const car = nearestVehicle(
      this.world.getVehicles(),
      this.player.position.x,
      this.player.position.z,
      3.2,
    );
    if (!car || car.occupiedBy === 'player') return;
    if (car.occupiedBy === 'npc' && this.world.view === 'road') {
      this.beginCarjack(car);
      return;
    }
    if (car.occupiedBy === 'npc') {
      car.npcDriven = false;
      car.vx = 0;
      car.vz = 0;
      car.speed = 0;
    }
    this.driving = car;
    this.mode = 'driving';
    car.setOccupied('player');
    car.vx = 0;
    car.vz = 0;
    car.speed = 0;
    car.lateralSpeed = 0;
    if (this.mission.status === 'active') {
      car.heading = Math.atan2(this.mission.dropoffX - car.position.x, this.mission.dropoffZ - car.position.z);
      car.headingReference = car.heading;
      car.lastSteerInput = 0;
      car.root.rotation.y = car.heading;
      car.root.updateMatrixWorld();
    }
    this.player.root.visible = false;
    this.player.speed = 0;
    this.player.position.copy(car.position);
    this.world.setDrivingVehicle(car);
  }

  private stageChaseDrive(): void {
    const car = nearestVehicle(
      this.world.getVehicles(),
      this.player.position.x,
      this.player.position.z,
      4.5,
    );
    if (!car) return;
    this.coldChase = false;
    this.driving = car;
    this.mode = 'driving';
    car.npcDriven = false;
    car.setOccupied('player');
    car.vx = 0;
    car.vz = 0;
    car.speed = 0;
    car.lateralSpeed = 0;
    this.player.root.visible = false;
    this.player.speed = 0;
    this.player.position.copy(car.position);
    this.world.setDrivingVehicle(car);
    if (this.wanted.level < 1) this.wanted.raiseCrime();
  }

  private exitVehicle(): void {
    const car = this.driving;
    if (!car) return;
    const exitX = car.position.x + car.rightX * 1.4;
    const exitZ = car.position.z + car.rightZ * 1.4;
    this.player.position.set(exitX, sampleGroundHeight(), exitZ);
    this.player.heading = car.heading;
    this.player.root.visible = true;
    this.player.root.rotation.y = car.heading;
    this.player.forwardDeltaCamera = 0;
    this.player.rightDeltaCamera = 0;
    car.setOccupied('none');
    car.npcDriven = false;
    car.vx = 0;
    car.vz = 0;
    car.speed = 0;
    car.lateralSpeed = 0;
    this.driving = null;
    this.mode = 'onFoot';
    this.world.setDrivingVehicle(null);
  }

  private carjackSnapshot(): CarjackSnapshot {
    const carjack = this.carjack;
    const preparedBeforeStart = this.crowdAI.isDriverPrepared();
    if (!carjack) return { ...this.lastCarjack, preparedBeforeStart };
    return {
      currentStage: carjack.stage,
      stagesSeen: [...carjack.stagesSeen],
      driverVisible: carjack.driverVisible,
      playerVisible: carjack.playerVisible,
      seatEntryDistanceM: carjack.seatEntryDistanceM,
      transitionFrames: carjack.transitionFrames,
      sawEntering: carjack.sawEntering,
      ejectedDriverStartDistanceM: Number.isFinite(carjack.ejectedDriverStartDistanceM)
        ? carjack.ejectedDriverStartDistanceM
        : 0,
      maxDriverDoorDistanceM: carjack.maxDriverDoorDistanceM,
      minDriverDoorDistanceM: Number.isFinite(carjack.minDriverDoorDistanceM)
        ? carjack.minDriverDoorDistanceM
        : 0,
      maxPlayerStepM: carjack.maxPlayerStepM,
      addedMeshCount: carjack.addedMeshCount,
      assetReloadCount: carjack.assetReloadCount,
      preparedBeforeStart,
    };
  }

  private perfSnapshot(maxFrameTimeMsDuringDispatch: number): PerfSnapshot {
    let maxFrameMs = 0;
    let p95FrameMs = 0;
    if (this.frameTimes.length > 0) {
      const sorted = [...this.frameTimes].sort((a, b) => a - b);
      maxFrameMs = sorted[sorted.length - 1] ?? 0;
      const index = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * 0.95));
      p95FrameMs = sorted[index] ?? 0;
    }
    return {
      maxFrameMs,
      p95FrameMs,
      rendersPerAnimationFrame: this.maxRendersPerAnimationFrame,
      maxFrameTimeMs: maxFrameMs,
      maxFrameTimeMsDuringDispatch,
      maxFrameMsDuringMissionAccept: this.missionAcceptMaxFrameMs,
      maxFrameMsDuringMissionComplete: this.missionCompleteMaxFrameMs,
    };
  }

  setView(name: ViewName): void {
    if (name === 'chase' && this.frame === 0 && this.mode === 'onFoot') {
      this.coldChase = true;
      this.wanted.raiseCrime();
    }
    if (name === 'mission') this.stageMissionView();
    this.world.setView(name);
  }

  private stageMissionView(): void {
    const car = this.driving;
    if (car) {
      car.position.set(16.4, 0, -8.2);
      car.heading = 0;
      car.root.rotation.y = 0;
      car.root.position.y = 0;
      car.vx = 0;
      car.vz = 0;
      car.speed = 0;
      car.lateralSpeed = 0;
      this.player.position.copy(car.position);
      this.world.setDrivingVehicle(car);
    }
    this.mission.stageOffer();
    this.world.setMissionBeacon(false, this.mission.dropoffX, this.mission.dropoffZ);
  }

  snapshot(): GameSnapshot {
    const basis = this.world.getGroundBasis();
    const ground = sampleGroundHeight();
    const npc = this.crowdAI.snapshot();
    const police = this.policeAI.snapshot();
    const wanted = this.wanted.snapshot();
    const mission = this.mission.snapshot(
      this.world.isMissionBeaconVisible(),
      this.world.getMissionBeaconDistanceM(),
      this.world.getMarkerMaterialCount(),
      this.world.getMarkerRuntimeAllocationCount(),
      this.completionAllocationCount,
    );
    const focusX = this.driving ? this.driving.position.x : this.player.position.x;
    const focusZ = this.driving ? this.driving.position.z : this.player.position.z;
    const offerDx = this.mission.offerX - focusX;
    const offerDz = this.mission.offerZ - focusZ;
    const offerDistanceM = Math.hypot(offerDx, offerDz);
    const offered = this.mission.status === 'offered';
    const nearOffer = offerDistanceM <= 3;
    const offerPrompt = offered
      ? nearOffer
        ? '按 G 接取送达任务'
        : `接取点 ${Math.round(offerDistanceM)}m ${bearingLabel(offerDx, offerDz)}`
      : '';
    const offer = {
      ringVisible: offered && this.world.isOfferRingVisible(),
      ringRotatedDeg: this.world.getOfferRingRotationDeg(),
      distanceM: offerDistanceM,
      promptText: offerPrompt,
      promptHasDistanceM: offered && !nearOffer,
      promptHasBearing: offered && !nearOffer,
      promptHasAcceptKey: offered && nearOffer,
    };
    return {
      frame: this.frame,
      player: {
        mode: this.mode,
        pos: {
          x: this.player.position.x,
          y: this.player.position.y,
          z: this.player.position.z,
        },
        supportY: ground,
        supportErrorAbsM: Math.abs(this.player.position.y - ground),
        animation: this.player.animation,
        locomotionBlend: this.player.locomotionBlend,
        forwardDeltaCamera: this.player.forwardDeltaCamera,
        rightDeltaCamera: this.player.rightDeltaCamera,
        nearestCarDistance: this.mode === 'driving'
          ? 0
          : this.world.nearestCarDistanceFrom(this.player.position.x, this.player.position.z),
      },
      vehicle: this.world.getVehicleSnapshot(),
      handling: this.world.getHandlingSnapshot(),
      props: this.world.getPropsSnapshot(),
      camera: {
        groundForward: basis.forward,
        groundRight: basis.right,
        view: this.world.view,
        ...this.world.getCameraOcclusionSnapshot(),
      },
      world: this.world.getWorldSnapshot(),
      reveal: this.world.getRevealSnapshot(),
      ambient: this.world.getAmbientSnapshot(),
      diagnostic: this.world.getDiagnosticSnapshot(),
      palm: this.world.getPalmSnapshot(),
      npc,
      police,
      wanted,
      hud: {
        locale: 'zh-CN',
        contextIsChinese: true,
        contextText: mission.status === 'active'
          ? '送达任务进行中 · 前往青色信标'
          : mission.status === 'complete'
            ? '送达完成 · 已获得 $350'
            : mission.status === 'failed'
              ? '任务失败 · 按 G 重新接取'
              : wanted.pursuitActive
                ? '警方追捕中 · 甩开警车或停车就范'
                : wanted.outcome === 'arrested'
                  ? '已被逮捕 · 追捕结束'
                  : wanted.outcome === 'escaped'
                    ? '已甩开警方 · 可接取送达任务'
                    : `${offerPrompt} · 按 WASD 探索`,
        contextVisible: true,
        minimapVisible: true,
        cashVisible: true,
        wantedVisible: true,
        wantedLevel: wanted.level,
        wantedOutcome: wanted.outcome,
        pursuitActive: wanted.pursuitActive,
        missionTimerVisible: true,
        offerOnMinimap: offered,
        beaconOnMinimap: mission.beaconVisible,
        beaconCoversReticle: false,
      },
      audio: this.audio.step(0, {
        driving: this.mode === 'driving',
        onFootMoving: this.mode === 'onFoot' && this.player.speed > 0.2,
        speed: this.driving?.speed ?? 0,
        lateralSpeed: this.driving?.lateralSpeed ?? 0,
        hornHeld: this.held.has('KeyH'),
        pursuitActive: wanted.pursuitActive,
      }),
      mission,
      offer,
      loadFallback: this.world.getLoadFallbackSnapshot(),
      carjack: this.carjackSnapshot(),
      warmup: {
        driverCompiled: this.driverCompiled,
        missionMarkerCompiled: this.world.isMissionMarkerCompiled(),
        markerMaterialCompileCount: this.world.getMarkerMaterialCompileCount(),
      },
      perf: this.perfSnapshot(police.maxFrameTimeMsDuringDispatch),
    };
  }

  get elapsedSeconds(): number {
    return this.elapsed;
  }
}

function bearingLabel(dx: number, dz: number): string {
  const degrees = (Math.atan2(dx, -dz) * 180 / Math.PI + 360) % 360;
  const names = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
  return names[Math.round(degrees / 45) % 8] ?? '南';
}
