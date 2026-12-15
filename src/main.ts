import { VehicleDamage } from './vehicles/VehicleDamage';
import { serviceAction } from './gameplay/Services';
import { Pickups } from './gameplay/Pickups';
import * as THREE from 'three';
import { type AudioHudSnapshot, AudioManager } from './audio/AudioManager';
import { ThirdPersonCamera } from './camera/ThirdPersonCamera';
import { Engine } from './core/Engine';
import { PedestrianManager } from './entities/PedestrianManager';
import { PlayerController } from './entities/PlayerController';
import { DeliveryMission } from './gameplay/DeliveryMission';
import { MAX_HEALTH } from './gameplay/Combat';
import { WantedSystem, isPlayerVehicleAggressor } from './gameplay/WantedSystem';
import { PoliceDirector } from './ai/PoliceDirector';
import { RoadGraph } from './ai/RoadGraph';
import { TrafficManager } from './ai/TrafficManager';
import { PhotoMode } from './ui/PhotoMode';
import { S1Hud } from './ui/S1Hud';
import { DestructibleProps } from './world/DestructibleProps';
import { InteractionController, type VehicleSpawnSpec } from './vehicles/InteractionController';
import { buildWorld, type World } from './world/World';
import { type Interactable } from './world/Landmarks';
import { SEAWALL_X, getOceanDriveEdges, getOceanDriveTangentYaw } from './world/WorldLayout';

let activeAudio: AudioManager | null = null;
let pendingAudioGesture = false;

const noteAudioGesture = (): void => {
  if (activeAudio) {
    activeAudio.unlock();
  } else {
    pendingAudioGesture = true;
  }
};

window.addEventListener('pointerdown', noteAudioGesture, { passive: true, once: true });
window.addEventListener('keydown', noteAudioGesture, { passive: true, once: true });

declare global {
  interface Window {
    __sunsetReady?: boolean;
    __sunsetDebug?: {
      getPlayerPos: () => { x: number; y: number; z: number };
      getDrawCalls: () => number;
      getNearestInteractable: () => string | null;
      teleportPlayer: (x: number, z: number, yaw?: number) => void;
      getVehicleState: () => {
        driving: boolean;
        typeId: string | null;
        speedKmh: number;
        surface: string | null;
        isDrifting: boolean;
        durability: number;
        x: number;
        y: number;
        z: number;
        forwardSpeed: number;
        velX: number;
        velZ: number;
        grounded: boolean;
      };
      enterNearestVehicle: () => boolean;
      getStats: () => { triangles: number; calls: number; fps: number };
      getAudioSnapshot: () => AudioHudSnapshot;
      getAiStatus: () => {
        trafficCount: number;
        trafficOnBeachOrRamp: number;
        policeCount: number;
        policeOnBeach: number;
        pedestrianCount: number;
        stuckPedestrians: number;
        fleeingPedestrians: number;
        wantedStars: number;
        wantedHeat: number;
        wantedCash: number;
        bustedProgress: number;
        footArrest: boolean;
        officerDistance: number;
        officerArrestDistance: number;
        playerHealth: number;
      };
      triggerWantedForTest: (stars?: number) => void;
      getRendererInfo: () => {
        renderer: string;
        vendor: string;
        version: string;
        draws: number;
        triangles: number;
        pixelRatio: number;
      };
      toggleTwilight: () => void;
    };
  }
}

const SPAWN_X = 50.6;
const SPAWN_Z = 98.0;
const SPAWN_YAW = Math.PI - 0.12;
const TWILIGHT_DURATION = 0.9;
const MEDKIT_COST = 30;
const MEDKIT_HEAL = 15;

const parkedX = (z: number): number => getOceanDriveEdges(z).east - 1.75;

const VEHICLE_SPAWNS: readonly VehicleSpawnSpec[] = [
  { typeId: 'car_sport', x: parkedX(92), z: 92, yaw: getOceanDriveTangentYaw(92), paintHex: '#2f8f83' },
  { typeId: 'car_sedan', x: parkedX(72), z: 72, yaw: getOceanDriveTangentYaw(72), paintHex: '#8fa5b2' },
  { typeId: 'car_suv', x: parkedX(50), z: 50, yaw: getOceanDriveTangentYaw(50), paintHex: '#7a8088' },
  { typeId: 'car_police', x: parkedX(30), z: 30, yaw: getOceanDriveTangentYaw(30) },
];

const POLICE_POOL_SPAWNS: readonly VehicleSpawnSpec[] = [
  { typeId: 'car_police', x: -500, z: -500, yaw: 0, driverMode: 'pool' },
  { typeId: 'car_police', x: -500, z: 500, yaw: 0, driverMode: 'pool' },
  { typeId: 'car_police', x: 500, z: -500, yaw: 0, driverMode: 'pool' },
  { typeId: 'car_police', x: 500, z: 500, yaw: 0, driverMode: 'pool' },
];

async function bootstrap(): Promise<void> {
  const audio = new AudioManager();
  activeAudio = audio;
  if (pendingAudioGesture) {
    audio.unlock();
  }

  const container = document.getElementById('app');
  if (!container) return;

  window.__sunsetReady = false;
  const loadingOverlay = document.getElementById('loading-overlay');

  const engine = new Engine(container);
  const unlockAudio = (): void => audio.unlock();
  engine.renderer.domElement.addEventListener('click', unlockAudio, { passive: true });
  window.addEventListener('keydown', unlockAudio, { passive: true });

  const environmentPromise = engine.initEnvironment();
  const world: World = await buildWorld(engine);

  const [player] = await Promise.all([
    PlayerController.create(engine.assets, world.collision, SPAWN_X, SPAWN_Z, SPAWN_YAW),
    environmentPromise,
  ]);
  engine.scene.add(player.root);
  const roadGraph = new RoadGraph();
  const traffic = new TrafficManager(roadGraph);
  const trafficSpawns = traffic.generateSpawns(
    VEHICLE_SPAWNS.map((spawn) => ({ x: spawn.x, z: spawn.z })),
  );
  const allVehicleSpawns: VehicleSpawnSpec[] = [
    ...VEHICLE_SPAWNS.map((spawn) => ({ ...spawn, driverMode: 'parked' as const })),
    ...trafficSpawns.map((spawn) => ({
      typeId: spawn.typeId,
      x: spawn.x,
      z: spawn.z,
      yaw: spawn.yaw,
      paintHex: spawn.paintHex,
      driverMode: 'traffic' as const,
      driverShirtHex: spawn.shirtHex,
    })),
    ...POLICE_POOL_SPAWNS,
  ];

  const [interaction, pedestrians, destructibles] = await Promise.all([
    InteractionController.create(engine.assets, allVehicleSpawns),
    PedestrianManager.create(engine.assets),
    DestructibleProps.create(engine.assets),
  ]);
  engine.scene.add(interaction.group);
  engine.scene.add(pedestrians.group);
  engine.scene.add(destructibles.group);
  interaction.refreshCollisionBoxes(world.collision);

  const trafficVehicles = interaction.vehicles.slice(
    VEHICLE_SPAWNS.length,
    VEHICLE_SPAWNS.length + trafficSpawns.length,
  );
  trafficSpawns.forEach((spawn, index) => {
    const entity = trafficVehicles[index];
    if (entity) traffic.register(entity, spawn);
  });
  for (const vehicle of interaction.vehicles) {
    if (vehicle.driverMode === 'pool') {
      vehicle.visuals.root.visible = false;
      vehicle.visuals.shadow.visible = false;
    }
  }

  const wanted = new WantedSystem();
  const delivery = new DeliveryMission();
  delivery.onOutcome = event => {
    if (event === 'accepted') audio.playMissionAccept();
    else if (event === 'completed') audio.playMissionComplete();
    else audio.playMissionFail();
  };
  const pickups = new Pickups();
  engine.scene.add(delivery.group, pickups.group);
  pedestrians.bindDamage(
    player.combat.health,
    () => interaction.activeVehicle?.physics.position ?? player.position,
    officer => wanted.reportPedestrianHit(officer),
    (x, z) => pickups.drop(x, z),
  );
  const police = new PoliceDirector(roadGraph, {
    acquirePoliceUnit: (x, z, yaw, collision) =>
      interaction.acquirePoliceUnit(x, z, yaw, collision),
    releasePoliceUnit: (entity) => interaction.releasePoliceUnit(entity),
    getAllVehicles: () => interaction.vehicles.filter(v => v.driverMode !== 'removed' && v.driverMode !== 'pool'),
    refreshCollisionBoxes: () => interaction.refreshCollisionBoxes(world.collision),
  });
  interaction.onCarjack = (vehicle) => {
    traffic.releaseCarjacked(vehicle);
    wanted.reportCarjack();
  };

  const camera = new ThirdPersonCamera(engine.camera, SPAWN_YAW);
  camera.distance = 4.6;
  camera.pitch = 0.16;
  camera.snap(engine.input, player.position, world.collision);
  engine.setShadowFocus(player.position.x, player.position.z);
  engine.setTwilight(0);
  world.setTwilightFactor(0);
  world.setSunDirection(engine.sunDirection);

  const hud = new S1Hud(container);
  const photo = new PhotoMode();
  const damage = new VehicleDamage(interaction, player, pedestrians, traffic, police,
    () => {
      interaction.exitVehicle(engine.input, player, world.collision, camera);
      hud.showToast('车辆已损毁 · 已紧急下车', 2.5);
    },
    () => audio.playCrash(18, true),
  );
  interaction.onImpact = (impactSpeed) => {
    const driven = interaction.activeVehicle;
    if (driven?.durability.points) audio.playCrash(impactSpeed);
  };
  interaction.onVehicleCollision = (a, b, impactSpeed, aToward, bToward) => {
    const active = interaction.activeVehicle;
    if (!active || (a !== active && b !== active)) return;
    const other = a === active ? b : a;
    const playerToward = a === active ? aToward : bToward;
    const otherToward = a === active ? bToward : aToward;
    const otherIsPolice = other.driverMode === 'police';
    const playerAggressor = isPlayerVehicleAggressor(
      active.physics.totalSpeed,
      active.physics.isBraking,
      playerToward,
      otherToward,
      otherIsPolice,
    );
    if (otherIsPolice) {
      police.notifyPlayerImpact(other, Math.max(Math.abs(playerToward), Math.abs(otherToward)));
      wanted.reportPoliceRam(playerAggressor);
    } else if (other.driverMode === 'traffic' || other.driverMode === 'parked') {
      wanted.reportTrafficCrash(impactSpeed, playerAggressor);
    }
  };
  interaction.setToastCallback((message, duration) => hud.showToast(message, duration));
  wanted.setToastCallback((message, duration) => hud.showToast(message, duration));
  delivery.setToastCallback((message, duration) => hud.showToast(message, duration));
  hud.setAudioAction(() => {
    const wasUnlocked = audio.getSnapshot().unlocked;
    audio.unlock();
    if (!wasUnlocked) {
      hud.showToast('音效已开启 · 按 [M] 静音', 2.4);
    } else {
      const muted = audio.toggleMute();
      hud.showToast(muted ? '已静音所有游戏音效' : '已恢复游戏音效与背景音乐', 2.4);
    }
  });
  police.setApproachingCallback(() => hud.showToast('警方正在接近，保持移动', 3.0));
  let lastWantedBanner: string | null = null;
  let lastMissionBanner: string | null = null;
  let previousWantedStars = 0;
  let previousWantedState = wanted.state;
  let footArrestActive = false;
  let officerNearest = Infinity;
  let officerArrestDistance = Infinity;

  const respawnPlayer = (toast?: string): void => {
    if (interaction.activeVehicle) {
      interaction.exitVehicle(engine.input, player, world.collision, camera);
    }
    engine.input.clearHeldKeys();
    interaction.wantedLevel = 0;
    footArrestActive = false;
    const ground = world.collision.getGroundHeight(SPAWN_X, SPAWN_Z);
    player.respawn(SPAWN_X, ground, SPAWN_Z, SPAWN_YAW);
    player.combat.cancelAction();
    player.root.position.copy(player.position);
    player.root.rotation.y = SPAWN_YAW;
    player.root.visible = true;
    camera.yaw = SPAWN_YAW;
    camera.pitch = 0.16;
    camera.distance = 4.6;
    camera.snap(engine.input, player.position, world.collision);
    engine.camera.fov = 58;
    engine.camera.updateProjectionMatrix();
    engine.setShadowFocus(SPAWN_X, SPAWN_Z);
    if (toast) hud.showToast(toast, 3);
  };

  const handleBusted = (): void => {
    delivery.cancelOnBusted();
    respawnPlayer();
  };

  let nearest: Interactable | null = null;
  let fps = 60;
  let twilightFactor = 0;
  let twilightTarget = 0;

  const findNearestInteractable = (): Interactable | null => {
    let best: Interactable | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const entry of world.interactables) {
      const distance = Math.hypot(entry.x - player.position.x, entry.z - player.position.z);
      if (distance <= entry.radius && distance < bestDistance) {
        best = entry;
        bestDistance = distance;
      }
    }
    return best;
  };

  const toggleTwilight = (): void => {
    twilightTarget = twilightTarget > 0.5 ? 0 : 1;
    const isDusk = twilightTarget > 0.5;
    hud.showToast(isDusk ? '已切换至霓虹暮色 · 招牌与灯火增强' : '已恢复黄金落日模式', 2.8);
  };

  window.__sunsetDebug = {
    getPlayerPos: () => ({
      x: Number(player.position.x.toFixed(2)),
      y: Number(player.position.y.toFixed(2)),
      z: Number(player.position.z.toFixed(2)),
    }),
    getDrawCalls: () => engine.sceneCalls,
    getRendererInfo: () => {
      const gl = engine.renderer.getContext();
      const debug = gl.getExtension('WEBGL_debug_renderer_info') as {
        UNMASKED_RENDERER_WEBGL: number;
        UNMASKED_VENDOR_WEBGL: number;
      } | null;
      return {
        renderer: String(gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER)),
        vendor: String(gl.getParameter(debug?.UNMASKED_VENDOR_WEBGL ?? gl.VENDOR)),
        version: String(gl.getParameter(gl.VERSION)),
        draws: engine.sceneCalls,
        triangles: engine.sceneTriangles,
        pixelRatio: engine.renderer.getPixelRatio(),
      };
    },
    getNearestInteractable: () => (nearest ? nearest.label : null),
    teleportPlayer: (x, z, yaw) => {
      if (interaction.activeVehicle) {
        interaction.exitVehicle(engine.input, player, world.collision, camera);
      }
      const resolved = world.collision.resolveHorizontalCircle(x, z, player.radius);
      player.position.set(
        resolved.x,
        world.collision.getGroundHeight(resolved.x, resolved.z),
        resolved.z,
      );
      if (yaw !== undefined) {
        camera.yaw = yaw;
        player.yaw = yaw;
      }
      camera.snap(engine.input, player.position, world.collision);
      engine.setShadowFocus(player.position.x, player.position.z);
    },
    getVehicleState: () => {
      const vehicle = interaction.activeVehicle;
      if (!vehicle) {
        return {
          driving: false,
          typeId: null,
          speedKmh: 0,
          surface: null,
          isDrifting: false,
          durability: 0,
          x: Number(player.position.x.toFixed(2)),
          y: Number(player.position.y.toFixed(2)),
          z: Number(player.position.z.toFixed(2)),
          forwardSpeed: 0,
          velX: 0,
          velZ: 0,
          grounded: player.grounded,
        };
      }
      return {
        driving: true,
        typeId: vehicle.typeId,
        speedKmh: Math.round(vehicle.physics.totalSpeed * 3.6),
        surface: vehicle.physics.surface,
        isDrifting: vehicle.physics.isDrifting,
        durability: Math.ceil(vehicle.durability.points),
        x: Number(vehicle.physics.position.x.toFixed(2)),
        y: Number(vehicle.physics.position.y.toFixed(2)),
        z: Number(vehicle.physics.position.z.toFixed(2)),
        forwardSpeed: Number(vehicle.physics.forwardSpeed.toFixed(2)),
        velX: Number(vehicle.physics.velX.toFixed(2)),
        velZ: Number(vehicle.physics.velZ.toFixed(2)),
        grounded: vehicle.physics.grounded,
      };
    },
    enterNearestVehicle: () => {
      if (interaction.activeVehicle) return true;
      const nearest = interaction.findNearestVehicle(player.position.x, player.position.z, 15);
      if (!nearest) return false;
      interaction.enterVehicle(nearest, player, camera, twilightFactor);
      return true;
    },
    getStats: () => ({
      triangles: engine.sceneTriangles,
      calls: engine.sceneCalls,
      fps,
    }),
    getAudioSnapshot: () => audio.getSnapshot(),
    getAiStatus: () => {
      const trafficList = traffic.getVehiclesDebug();
      const policeList = police.getUnits();
      return {
        trafficCount: trafficList.length,
        trafficOnBeachOrRamp: trafficList.filter((v) => v.x >= 59 || v.isBeachRamp).length,
        policeCount: policeList.length,
        policeOnBeach: policeList.filter((u) => u.physics.position.x >= SEAWALL_X - 0.5).length,
        pedestrianCount: pedestrians.getCount(),
        stuckPedestrians: pedestrians.getStuckCount(),
        fleeingPedestrians: pedestrians.getFleeCount(),
        wantedStars: wanted.stars,
        wantedHeat: Number(wanted.heat.toFixed(2)),
        wantedCash: wanted.cash,
        bustedProgress: wanted.getSnapshot().bustedProgress,
        footArrest: footArrestActive,
        officerDistance: Number(officerNearest.toFixed(2)),
        officerArrestDistance: Number(officerArrestDistance.toFixed(2)),
        playerHealth: Math.ceil(player.combat.health.points),
      };
    },
    triggerWantedForTest: (stars = 1) => {
      const target = Math.max(0, Math.min(3, stars));
      for (let i = 0; i < 6 && wanted.stars < target; i++) {
        wanted.reportCarjack();
      }
    },
    toggleTwilight,
  };

  engine.start((dt, elapsed) => {
    if (dt > 0) fps = Math.round(1 / Math.max(dt, 0.001));

    if (engine.input.consumePressed('KeyP')) {
      engine.input.clearHeldKeys();
      if (photo.active) {
        photo.exit(engine.camera, engine.input);
        hud.setPhotoMode(false);
      } else {
        const focus = interaction.activeVehicle
          ? interaction.activeVehicle.physics.position
          : player.position;
        photo.enter(engine.camera, focus);
        hud.setPhotoMode(true, twilightTarget > 0.5);
      }
    }

    if (engine.input.consumePressed('KeyT')) {
      toggleTwilight();
      if (photo.active) {
        hud.setPhotoTwilight(twilightTarget > 0.5);
        hud.showPhotoStatus(twilightTarget > 0.5 ? '氛围：霓虹暮色' : '氛围：黄金落日');
      }
    }

    if (twilightFactor !== twilightTarget) {
      const step = dt / TWILIGHT_DURATION;
      if (twilightFactor < twilightTarget) {
        twilightFactor = Math.min(twilightTarget, twilightFactor + step);
      } else {
        twilightFactor = Math.max(twilightTarget, twilightFactor - step);
      }
      engine.setTwilight(twilightFactor);
      world.setTwilightFactor(twilightFactor);
      world.setSunDirection(engine.sunDirection);
    }

    if (photo.active) {
      if (engine.input.consumePressed('Escape')) {
        photo.exit(engine.camera, engine.input);
        engine.input.clearHeldKeys();
        hud.setPhotoMode(false);
        return;
      }
      if (engine.input.consumePressed('Enter')) {
        try {
          const link = document.createElement('a');
          link.href = engine.captureFrame();
          link.download = `sunset-coast-${Date.now()}.png`;
          link.click();
          hud.showPhotoStatus('照片已保存');
        } catch {
          hud.showPhotoStatus('照片保存失败');
        }
      }
      photo.update(dt, engine.input, engine.camera);
      return;
    }

    if (engine.input.consumePressed('Escape')) {
      engine.input.exitPointerLock();
    }

    if (engine.input.consumePressed('KeyM')) {
      audio.unlock();
      const muted = audio.toggleMute();
      hud.showToast(muted ? '已静音所有游戏音效' : '已恢复游戏音效与背景音乐', 2.4);
    }

    if (engine.input.consumePressed('KeyN')) {
      const rotating = hud.toggleMinimapMode();
      hud.showToast(rotating ? '雷达已切换为旋转模式' : '雷达已恢复北向模式', 2.2);
    }

    const combat = player.combat;
    if (!combat.health.points) {
      delivery.cancelOnBusted();
      wanted.clearPursuit();
      respawnPlayer('已重返海岸 · 生命值已恢复');
    }
    const attacking = combat.update(dt, engine.input, !interaction.activeVehicle);
    if (!interaction.activeVehicle) {
      player.update(dt, engine.input, world.collision, camera.yaw);
      const pedestrianResolved = pedestrians.resolvePlayerCollision(
        player.position.x,
        player.position.z,
        player.radius,
        world.collision,
      );
      const propResolved = destructibles.resolvePlayerCollision(
        pedestrianResolved.x,
        pedestrianResolved.z,
        player.radius,
      );
      const staticResolved = world.collision.resolveHorizontalCircle(
        propResolved.x,
        propResolved.z,
        player.radius,
      );
      player.position.x = staticResolved.x;
      player.position.z = staticResolved.z;
      if (player.grounded) player.position.y = world.collision.getGroundHeight(staticResolved.x, staticResolved.z);
      player.root.position.copy(player.position);
    }

    nearest = findNearestInteractable();
    if (engine.input.consumePressed('KeyF') && player.grounded) {
      if (interaction.activeVehicle) {
        interaction.exitVehicle(engine.input, player, world.collision, camera);
      } else {
        const nearestVehicle = interaction.findNearestVehicle(
          player.position.x,
          player.position.z,
        );
        if (nearestVehicle) {
          interaction.enterVehicle(nearestVehicle, player, camera, twilightFactor);
        } else if (nearest) {
          hud.showToast(nearest.detail, 3.4);
        }
      }
    }

    // On foot H buys a medkit; behind the wheel H stays the horn.
    if (!interaction.activeVehicle && engine.input.consumePressed('KeyH')) {
      if (combat.health.points >= MAX_HEALTH) {
        hud.showToast('生命值已满 · 无需使用医疗包', 2.4);
      } else if (!wanted.trySpend(MEDKIT_COST)) {
        hud.showToast(`现金不足 · 医疗包需要 $${MEDKIT_COST}`, 2.6);
      } else {
        const healed = combat.health.heal(MEDKIT_HEAL);
        hud.showToast(`使用医疗包 · 生命 +${healed} · -$${MEDKIT_COST}`, 2.6);
      }
    }

    if (!interaction.activeVehicle) {
      camera.update(
        dt,
        engine.input,
        player.position,
        player.movementHeading,
        player.isMoving,
        engine.input.isAnyDown(['KeyW', 'ArrowUp']) ? 1 : 0,
        world.collision,
      );
    }

    if (attacking && !interaction.activeVehicle) {
      combat.strike(engine.camera, player.position, world.collision, pedestrians.liveTargets(),
        id => interaction.vehicles.find(car => car.id === id)?.durability);
      // Melee and gunfire can also wreck beach furniture on foot.
      const aim = engine.camera.getWorldDirection(new THREE.Vector3());
      if (Math.hypot(aim.x, aim.z) < 0.05) {
        aim.set(Math.sin(player.yaw), 0, Math.cos(player.yaw));
      }
      const propHit = world.beachDressing.strike(
        player.position.x,
        player.position.z,
        aim.x,
        aim.z,
        combat.equipment === 'fists' ? 2.2 : 24,
        interaction.skidAndSmoke,
      );
      if (propHit) wanted.reportPropHit(propHit);
    }
    interaction.update(dt, engine.input, world.collision, engine.camera, twilightFactor);
    let focusPosition = interaction.activeVehicle
      ? interaction.activeVehicle.physics.position
      : player.position;
    const playerVelocity = interaction.activeVehicle
      ? {
          vx: interaction.activeVehicle.physics.velX,
          vz: interaction.activeVehicle.physics.velZ,
        }
      : { vx: player.velocity.x, vz: player.velocity.z };
    let playerSpeed = Math.hypot(playerVelocity.vx, playerVelocity.vz);
    engine.setShadowFocus(focusPosition.x, focusPosition.z);

    interaction.refreshCollisionBoxes(world.collision);
    traffic.update(
      dt,
      interaction.vehicles,
      focusPosition,
      !interaction.activeVehicle,
      world.collision,
      twilightFactor,
      () => interaction.refreshCollisionBoxes(world.collision),
    );
    police.update(
      dt,
      wanted,
      focusPosition,
      playerVelocity,
      world.collision,
      !interaction.activeVehicle,
      engine.camera,
      twilightFactor,
      footArrestActive,
    );
    interaction.resolveVehicleImpacts(world.collision);
    damage.update(dt, focusPosition);
    if (!interaction.activeVehicle) {
      focusPosition = player.position;
      playerSpeed = player.horizontalSpeed;
    }
    if (!combat.health.points) {
      interaction.refreshCollisionBoxes(world.collision);
      return;
    }

    interaction.refreshCollisionBoxes(world.collision);

    const movingVehicles = interaction.vehicles.filter(v => v.durability.points && v.driverMode !== 'pool');
    const vehicleCandidates = movingVehicles.map((vehicle) => ({
      physics: vehicle.physics,
      isPlayerControlled: vehicle === interaction.activeVehicle,
    }));
    destructibles.step(
      dt,
      vehicleCandidates,
      world.collision,
      interaction.skidAndSmoke,
      ({ prop, byPlayer }) => {
        audio.playCrash(5.5);
        if (byPlayer) wanted.reportPropHit(prop.kind);
      },
    );
    world.beachDressing.step(
      dt,
      vehicleCandidates,
      world.collision,
      interaction.skidAndSmoke,
      ({ kind, byPlayer }) => {
        if (byPlayer) wanted.reportPropHit(kind);
      },
    );

    const threats = movingVehicles.map((vehicle) => ({
      physics: vehicle.physics,
      isSirenActive: vehicle.visuals.lightbarActive,
      isPlayerControlled: vehicle === interaction.activeVehicle,
    }));
    const patrol = {
      vehicle: interaction.activeVehicle?.durability,
      vehicleId: interaction.activeVehicle?.id,
      get stars() { return wanted.stars; },
      focus: focusPosition,
      camera: engine.camera,
      nearest: Infinity,
      contact: false,
      onFoot: !interaction.activeVehicle,
      arrestDistance: Infinity,
    };
    const gunArmed = !interaction.activeVehicle && combat.equipment !== 'fists';
    pedestrians.update(
      dt,
      threats,
      world.collision,
      focusPosition.x,
      focusPosition.z,
      combat.health,
      !interaction.activeVehicle,
      patrol,
      {
        x: player.position.x,
        z: player.position.z,
        armed: gunArmed,
        aiming: gunArmed && engine.input.isPointerLocked(),
        firing: gunArmed && attacking,
      },
    );
    officerNearest = patrol.nearest;
    officerArrestDistance = patrol.arrestDistance;
    // Return fire can destroy a driven car after the physics pass.
    if (patrol.vehicle && !patrol.vehicle.points) {
      damage.resolveExplosions();
      focusPosition = player.position;
      playerSpeed = player.horizontalSpeed;
      interaction.refreshCollisionBoxes(world.collision);
    }
    // Resolve lethal foot patrol damage before any arrest or mission payout.
    if (!combat.health.points) return;
    const collected = pickups.update(dt, !interaction.activeVehicle && player.grounded ? player.position : null);
    if (collected) wanted.addCash(collected);

    if (
      interaction.activeVehicle &&
      interaction.activeVehicle.physics.surface === 'cobble' &&
      !interaction.activeVehicle.physics.isBraking &&
      interaction.activeVehicle.physics.forwardSpeed > 11.5
    ) {
      wanted.reportSidewalkSpeeding(dt, interaction.activeVehicle.physics.forwardSpeed, true);
    }

    const policeResult = police.contact(
      focusPosition,
      world.collision,
      !interaction.activeVehicle,
    );
    const footArrest = !interaction.activeVehicle && wanted.stars > 0 &&
      patrol.arrestDistance < Infinity;
    footArrestActive = footArrest;
    wanted.update(
      dt,
      playerSpeed,
      policeResult.minPoliceDistance,
      policeResult.hasVisualContact || patrol.contact,
      {
        onBusted: handleBusted,
      },
      patrol.nearest,
      footArrest,
      policeResult.arrestDistance,
    );
    interaction.wantedLevel = wanted.stars;
    const mission = delivery.update(dt, elapsed, engine.input, focusPosition, wanted);
    // Delivery consumes E first, including when the focus is a driven vehicle.
    const serviceHint = mission.nearbyPickup ? null : serviceAction(
      focusPosition, interaction.activeVehicle, combat.health, wanted,
      engine.input.consumePressed('KeyE'), message => hud.showToast(message, 2.4),
    );
    const wantedSnapshot = wanted.getSnapshot();
    if (wantedSnapshot.state === 'busted') {
      focusPosition = player.position;
      playerSpeed = 0;
    }

    if (wantedSnapshot.stars > previousWantedStars) {
      audio.playWantedTrigger();
      hud.showBanner(
        `被通缉 · 通缉等级提升 ${'★'.repeat(wantedSnapshot.stars)}`,
        2.8,
        'wanted',
      );
    } else if (wantedSnapshot.state === 'escaped' && previousWantedState !== 'escaped') {
      hud.showBanner('已甩开 · 摆脱通缉', 2.4, 'escaped');
    } else if (
      wantedSnapshot.stars > 0 &&
      wantedSnapshot.state === 'chased' &&
      (previousWantedState === 'clear' || previousWantedState === 'escaped' || previousWantedState === 'busted')
    ) {
      hud.showBanner('被通缉', 2.0, 'wanted');
    }
    previousWantedStars = wantedSnapshot.stars;
    previousWantedState = wantedSnapshot.state;

    if (wantedSnapshot.bannerText && wantedSnapshot.bannerText !== lastWantedBanner) {
      hud.showToast(wantedSnapshot.bannerText, 3.2);
      lastWantedBanner = wantedSnapshot.bannerText;
    } else if (!wantedSnapshot.bannerText) {
      lastWantedBanner = null;
    }
    if (mission.bannerText && mission.bannerText !== lastMissionBanner) {
      hud.showToast(mission.bannerText, 3.2);
      lastMissionBanner = mission.bannerText;
    } else if (!mission.bannerText) {
      lastMissionBanner = null;
    }

    if (collected) hud.showToast(`拾取现金 +$${collected}`, 2);
    const driving = interaction.getHudSnapshot(player);
    if (!player.grounded) driving.nearestVehicle = null;
    const activeYaw = interaction.activeVehicle
      ? interaction.activeVehicle.physics.yaw
      : player.yaw;

    let throttleInput = 0;
    if (engine.input.isAnyDown(['KeyW', 'ArrowUp'])) throttleInput += 1;
    if (engine.input.isAnyDown(['KeyS', 'ArrowDown'])) throttleInput -= 1;
    const cameraRight = new THREE.Vector3(1, 0, 0).applyQuaternion(engine.camera.quaternion);
    const onFootGrounded = player.grounded;
    audio.update(dt, {
      playerX: focusPosition.x,
      playerZ: focusPosition.z,
      cameraRightX: cameraRight.x,
      cameraRightZ: cameraRight.z,
      isOnFoot: interaction.activeVehicle === null,
      onFootSpeed: playerSpeed,
      onFootGrounded,
      activeVehicle: interaction.activeVehicle,
      throttleInput,
      hornPressed: interaction.activeVehicle !== null && engine.input.isDown('KeyH'),
      inPursuit: wantedSnapshot.state === 'chased' || wantedSnapshot.state === 'evading',
      vehicles: interaction.vehicles,
    });

    hud.updateCombat(combat, !interaction.activeVehicle, engine.input.isPointerLocked());
    hud.update(dt, {
      serviceHint,
      officers: pedestrians.officers,
      bundles: pickups.markers,
      playerX: focusPosition.x,
      playerZ: focusPosition.z,
      playerYaw: activeYaw,
      twilightMode: twilightTarget > 0.5,
      pointerLocked: engine.input.isPointerLocked(),
      driving,
      nearestInteractable: nearest ? { label: nearest.label, prompt: nearest.prompt } : null,
      wanted: wantedSnapshot,
      mission,
      audio: audio.getSnapshot(),
    });

    const fog = engine.scene.fog as THREE.FogExp2;
    world.update(elapsed, engine.camera.position, fog.color);
  });

  window.__sunsetReady = true;
  loadingOverlay?.classList.add('hidden');
}

void bootstrap().catch((error) => {
  console.error('Sunset Coast initialization failed:', error);
});
