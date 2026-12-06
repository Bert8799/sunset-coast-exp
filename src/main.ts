import * as THREE from 'three';
import { AudioManager, type AudioHudSnapshot } from './audio/AudioManager';
import { PedestrianManager } from './ai/PedestrianManager';
import { PoliceDirector } from './ai/PoliceDirector';
import { RoadGraph } from './ai/RoadGraph';
import { TrafficManager } from './ai/TrafficManager';
import { Engine } from './core/Engine';
import { InteractionController, type VehicleSpawnSpec } from './core/InteractionController';
import { PostProcessPipeline } from './core/PostProcess';
import { PlayerController } from './entities/PlayerController';
import { DeliveryMission, type DeliveryHudSnapshot } from './gameplay/DeliveryMission';
import { type WantedSnapshot, WantedSystem } from './gameplay/WantedSystem';
import { WorldCollider } from './physics/WorldCollider';
import { HudOverlay } from './ui/HudOverlay';
import { buildArtDecoDistrict } from './world/ArtDecoBuilder';
import { DestructibleProps } from './world/DestructibleProps';
import { buildLandmarks } from './world/Landmarks';
import { createSunsetOcean } from './world/OceanShader';
import { buildTerrain } from './world/TerrainBuilder';
import {
  OCEAN_DRIVE_HALF_WIDTH,
  RAMP_HALF_WIDTH,
  getOceanDriveCenterX,
  getOceanDriveTangentYaw,
} from './world/WorldLayout';

declare global {
  interface Window {
    __sunsetReady?: boolean;
    __sunsetDebug?: {
      getPlayerPos: () => { x: number; y: number; z: number };
      getDrawCalls: () => number;
      teleportPlayer: (x: number, z: number, yaw?: number) => void;
      getVehicleState: () => {
        isDriving: boolean;
        typeId: string | null;
        speedKmh: number;
        surface: string | null;
        isDrifting: boolean;
        x: number;
        y: number;
        z: number;
      };
      enterNearestVehicle: () => boolean;
      getWantedState: () => WantedSnapshot;
      getMissionState: () => DeliveryHudSnapshot;
      getAiStats: () => {
        trafficCount: number;
        policeCount: number;
        pedestrianCount: number;
        intactProps: number;
      };
      getAudioState: () => AudioHudSnapshot;
      isBloomEnabled: () => boolean;
      setBloomEnabled: (enabled: boolean) => void;
    };
  }
}

async function bootstrap(): Promise<void> {
  const container = document.getElementById('app');
  if (!container) return;

  window.__sunsetReady = false;
  const engine = new Engine(container);

  const terrain = buildTerrain(engine.assets);
  engine.scene.add(terrain.group);

  const fog = engine.scene.fog as THREE.FogExp2;
  const ocean = createSunsetOcean(engine.sunDirection, fog.color, fog.density);
  engine.scene.add(ocean.mesh);

  const artDeco = buildArtDecoDistrict(engine.assets);
  engine.scene.add(artDeco.group);

  const landmarks = buildLandmarks();
  engine.scene.add(landmarks.group);

  const [, destructibles, pedestrians] = await Promise.all([
    engine.initEnvironment(),
    DestructibleProps.create(engine.assets),
    PedestrianManager.create(engine.assets),
  ]);
  engine.scene.add(destructibles.group);
  engine.scene.add(pedestrians.group);

  const collider = new WorldCollider({
    buildings: artDeco.colliders,
    seawalls: terrain.seawallColliders,
    landmarkBoxes: landmarks.boxColliders,
    landmarkCircles: landmarks.circleColliders,
  });

  const parkedVehicleSpawns: readonly VehicleSpawnSpec[] = [
    // Right beside player spawn on Ocean Drive East curb
    {
      typeId: 'car_sport',
      x: getOceanDriveCenterX(92) + OCEAN_DRIVE_HALF_WIDTH - 1.5,
      z: 92,
      yaw: getOceanDriveTangentYaw(92, false),
    },
    // Parked neatly along South Beach Ramp approach edge (Z=110) facing East toward beach
    {
      typeId: 'car_suv',
      x: 55.0,
      z: 110 + RAMP_HALF_WIDTH - 1.35,
      yaw: Math.PI * 0.5,
    },
    // Outside The Carlyle & Crescent along Ocean Drive West curb
    {
      typeId: 'car_sedan',
      x: getOceanDriveCenterX(64) - OCEAN_DRIVE_HALF_WIDTH + 1.3,
      z: 64,
      yaw: getOceanDriveTangentYaw(64, true),
    },
    // Parked along Ocean Drive West curb outside Colony, clear of roundabout
    {
      typeId: 'car_police',
      x: getOceanDriveCenterX(-38) - OCEAN_DRIVE_HALF_WIDTH + 1.3,
      z: -38,
      yaw: getOceanDriveTangentYaw(-38, true),
    },
    // North Ocean Drive & West District curb-aligned variety
    {
      typeId: 'car_sedan',
      x: getOceanDriveCenterX(-64) - OCEAN_DRIVE_HALF_WIDTH + 1.3,
      z: -64,
      yaw: getOceanDriveTangentYaw(-64, true),
      paintHex: '#a8d8c9',
    },
    {
      typeId: 'car_sport',
      x: getOceanDriveCenterX(-74) + OCEAN_DRIVE_HALF_WIDTH - 1.5,
      z: -74,
      yaw: getOceanDriveTangentYaw(-74, false),
      paintHex: '#ffb703',
    },
    {
      typeId: 'car_suv',
      x: -58.5,
      z: 7.0 - 1.3,
      yaw: Math.PI * 0.5,
      paintHex: '#4ea8de',
    },
  ];

  const [player, interaction] = await Promise.all([
    PlayerController.create(engine.assets, collider, 50.6, 98.0),
    InteractionController.create(engine.assets, parkedVehicleSpawns, destructibles),
  ]);

  const roadGraph = new RoadGraph();
  const traffic = new TrafficManager(roadGraph);
  const trafficSpawns = traffic.generateInitialSpawns([
    { x: player.position.x, z: player.position.z },
    ...parkedVehicleSpawns.map((s) => ({ x: s.x, z: s.z })),
  ]);
  for (const sp of trafficSpawns) {
    const entity = interaction.spawnDynamicVehicle(
      sp.typeId,
      sp.x,
      sp.z,
      sp.yaw,
      'traffic',
      sp.paintHex,
    );
    traffic.registerVehicle(entity, sp);
  }

  const wanted = new WantedSystem();
  const police = new PoliceDirector(roadGraph, {
    spawnDynamicVehicle: (typeId, x, z, yaw, driverMode) =>
      interaction.spawnDynamicVehicle(typeId, x, z, yaw, driverMode),
    removeDynamicVehicle: interaction.removeDynamicVehicle,
    getAllVehicles: interaction.getAllVehicles,
  });

  const delivery = new DeliveryMission();
  engine.scene.add(delivery.group);

  player.yaw = Math.PI * 0.96;
  player.orbitYaw = Math.PI * 0.96;
  player.snapCamera(collider, engine.camera);
  engine.scene.add(player.root);
  engine.scene.add(interaction.vehiclesGroup);
  engine.scene.add(interaction.skidAndSmoke.group);
  engine.setShadowFocus(player.position.x, player.position.z);

  const hud = new HudOverlay(container);
  const audio = new AudioManager();
  const postProcess = new PostProcessPipeline(engine);
  wanted.setToastCallback((msg, dur) => hud.showToast(msg, dur));
  delivery.setToastCallback((msg, dur) => hud.showToast(msg, dur));

  interaction.setCallbacks({
    onToast: (msg, dur) => hud.showToast(msg, dur),
    onCarjack: (vehicle, prevMode, ejectX, ejectZ, awayYaw) => {
      const { shirtHex } = traffic.releaseCarjacked(vehicle);
      pedestrians.spawnPanickedDriver(
        ejectX,
        ejectZ,
        awayYaw,
        collider,
        prevMode === 'police' ? '#1e3a8a' : shirtHex,
      );
      wanted.reportCarjack();
      audio.playCrash(7.5);
    },
    onPropDestroyed: (prop, byPlayer) => {
      if (byPlayer) {
        wanted.reportPropHit(prop.kind);
        audio.playCrash(7.0);
      }
    },
    onPoliceRam: () => {
      wanted.reportPoliceRam();
    },
    onTrafficCrash: (impactSpeed) => {
      wanted.reportTrafficCrash(impactSpeed);
    },
    onPoliceImpact: (policeVehicle, impactSpeed) => {
      police.notifyPlayerImpact(policeVehicle, impactSpeed);
    },
    onVehicleImpact: (impactSpeed, isPlayerInvolved) => {
      if (isPlayerInvolved) {
        audio.playCrash(impactSpeed);
      }
    },
  });

  const camRight = new THREE.Vector3();

  let twilightMode = false;
  let lastDeliverySnap: DeliveryHudSnapshot = {
    active: false,
    targetLabel: null,
    targetX: null,
    targetZ: null,
    timeRemaining: 0,
    timeTotal: 60,
    reward: 0,
    nearbyPickup: null,
    pickupBlips: [],
    bannerText: null,
  };

  window.__sunsetDebug = {
    getPlayerPos: () => {
      const focus = interaction.getCameraFocusPosition(player);
      const y = interaction.activeVehicle
        ? interaction.activeVehicle.physics.position.y
        : player.position.y;
      return {
        x: Number(focus.x.toFixed(2)),
        y: Number(y.toFixed(2)),
        z: Number(focus.z.toFixed(2)),
      };
    },
    getDrawCalls: () => engine.renderer.info.render.calls,
    teleportPlayer: (x: number, z: number, yaw?: number) => {
      if (interaction.activeVehicle) {
        interaction.exitVehicle(player, collider);
      }
      const resolved = collider.resolveHorizontalCircle(x, z, 0.42);
      const y = collider.getGroundHeight(resolved.x, resolved.z);
      player.position.set(resolved.x, y, resolved.z);
      if (yaw !== undefined) {
        player.yaw = yaw;
        player.orbitYaw = yaw;
      }
      player.snapCamera(collider, engine.camera);
    },
    getVehicleState: () => {
      const v = interaction.activeVehicle;
      if (!v) {
        return {
          isDriving: false,
          typeId: null,
          speedKmh: 0,
          surface: null,
          isDrifting: false,
          x: Number(player.position.x.toFixed(2)),
          y: Number(player.position.y.toFixed(2)),
          z: Number(player.position.z.toFixed(2)),
        };
      }
      return {
        isDriving: true,
        typeId: v.typeId,
        speedKmh: Math.round(v.physics.totalSpeed * 3.6),
        surface: v.physics.surface,
        isDrifting: v.physics.isDrifting,
        x: Number(v.physics.position.x.toFixed(2)),
        y: Number(v.physics.position.y.toFixed(2)),
        z: Number(v.physics.position.z.toFixed(2)),
      };
    },
    enterNearestVehicle: () => {
      if (interaction.activeVehicle) return true;
      const nearest = interaction.findNearestVehicle(player.position.x, player.position.z, 15.0);
      if (!nearest) return false;
      interaction.enterVehicle(nearest, player, engine.getTwilightFactor());
      return true;
    },
    getWantedState: () => wanted.getSnapshot(),
    getMissionState: () => lastDeliverySnap,
    getAiStats: () => ({
      trafficCount: traffic.getActiveCount(),
      policeCount: police.getActiveCount(),
      pedestrianCount: pedestrians.getCount(),
      intactProps: destructibles.getIntactCount(),
    }),
    getAudioState: () => audio.getSnapshot(),
    isBloomEnabled: () => postProcess.isEnabled(),
    setBloomEnabled: (enabled: boolean) => postProcess.setEnabled(enabled),
  };

  engine.start((dt, elapsed) => {
    const twilightFactor = engine.getTwilightFactor();
    const prevStars = wanted.stars;
    const prevCash = wanted.cash;
    const prevMissionActive = lastDeliverySnap.active;

    player.update(
      dt,
      engine.input,
      collider,
      engine.camera,
      (x, z, radius) => {
        const vehProp = interaction.resolvePlayerDynamicObstacles(x, z, radius);
        return pedestrians.resolvePlayerCollision(vehProp.x, vehProp.z, radius, collider);
      },
    );

    interaction.stepPlayerAndParkedVehicles(dt, engine.input, player, collider, twilightFactor);

    const activeVeh = interaction.activeVehicle;
    if (
      activeVeh &&
      activeVeh.physics.surface === 'cobble' &&
      activeVeh.physics.totalSpeed > 11.0 &&
      activeVeh.physics.position.x >= -215 &&
      activeVeh.physics.position.x <= 52 &&
      Math.abs(activeVeh.physics.position.z) <= 215
    ) {
      wanted.reportSidewalkSpeeding(dt, activeVeh.physics.totalSpeed);
    }

    const isPlayerOnFoot = interaction.activeVehicle === null;
    const focus = interaction.getCameraFocusPosition(player);
    const playerVel = interaction.getPlayerVelocity(player);

    traffic.update(
      dt,
      interaction.vehicles,
      focus,
      isPlayerOnFoot,
      collider,
      twilightFactor,
    );

    const policeStatus = police.update(dt, wanted, focus, playerVel, collider, isPlayerOnFoot);

    wanted.update(
      dt,
      playerVel.speed,
      policeStatus.minPoliceDist,
      policeStatus.hasAnyVisualContact,
      {
        onEscaped: () => {
          hud.showToast('成功摆脱警方追捕！通缉已清除', 3.4);
        },
        onBusted: (fine) => {
          if (interaction.activeVehicle) {
            interaction.exitVehicle(player, collider);
          }
          police.clearAllUnits();
          delivery.cancelOnBusted();

          const respawnX = 26.0;
          const respawnZ = 24.0;
          const resolved = collider.resolveHorizontalCircle(respawnX, respawnZ, 0.42);
          const ry = collider.getGroundHeight(resolved.x, resolved.z);
          player.position.set(resolved.x, ry, resolved.z);
          player.yaw = Math.PI * 0.5;
          player.orbitYaw = Math.PI * 0.5;
          player.snapCamera(collider, engine.camera);

          hud.showToast(
            fine > 0 ? `已被逮捕！扣除保释金 $${fine} 并押送至南滩广场` : '已被逮捕！警方将你押送回南滩广场',
            4.0,
          );
        },
      },
    );

    pedestrians.update(
      dt,
      interaction.vehicles.map((v) => ({
        physics: v.physics,
        isSirenActive: v.driverMode === 'police' && v.visuals.lightbarActive,
        isPlayerControlled: v === interaction.activeVehicle,
      })),
      collider,
      focus.x,
      focus.z,
      (byPlayer) => {
        if (byPlayer) {
          wanted.reportPedestrianHit();
        }
      },
      isPlayerOnFoot,
    );

    interaction.finalizeFrame(dt, engine.input, collider, engine.camera, twilightFactor);

    const updatedFocus = interaction.getCameraFocusPosition(player);
    engine.setShadowFocus(updatedFocus.x, updatedFocus.z);

    lastDeliverySnap = delivery.update(dt, elapsed, engine.input, updatedFocus, wanted);

    if (wanted.stars > prevStars) {
      audio.playWantedTrigger();
    }
    if (!prevMissionActive && lastDeliverySnap.active) {
      audio.playMissionAccept();
    } else if (prevMissionActive && !lastDeliverySnap.active && wanted.state !== 'busted') {
      if (wanted.cash > prevCash) {
        audio.playMissionComplete();
      } else {
        audio.playMissionFail();
      }
    }

    if (engine.input.consumePressed('KeyT')) {
      twilightMode = !twilightMode;
      engine.setTwilightMode(twilightMode);
      hud.showToast(twilightMode ? '已切换至霓虹暮色 · 招牌与灯火增强' : '已恢复黄金落日模式');
    }

    if (engine.input.consumePressed('KeyM')) {
      const nowMuted = audio.toggleMute();
      hud.showToast(nowMuted ? '已静音所有游戏音效' : '已恢复游戏音效与背景音乐', 2.2);
    }

    if (engine.input.consumePressed('KeyN')) {
      const rotating = hud.toggleMinimapMode();
      hud.showToast(rotating ? '小地图已切换为车头朝上旋转模式' : '小地图已恢复正北朝上模式', 2.2);
    }

    artDeco.setTwilightFactor(twilightFactor);
    landmarks.setTwilightFactor(twilightFactor);
    postProcess.setTwilightFactor(twilightFactor);

    ocean.update(elapsed, engine.camera.position, fog.color);
    landmarks.update(elapsed);

    let throttleInput = 0;
    if (engine.input.isAnyDown(['KeyW', 'ArrowUp'])) throttleInput += 1;
    if (engine.input.isAnyDown(['KeyS', 'ArrowDown'])) throttleInput -= 1;
    const hornPressed = interaction.activeVehicle !== null && engine.input.isDown('KeyH');

    camRight.set(1, 0, 0).applyQuaternion(engine.camera.quaternion);
    audio.update(dt, {
      playerX: updatedFocus.x,
      playerZ: updatedFocus.z,
      cameraRightX: camRight.x,
      cameraRightZ: camRight.z,
      isOnFoot: interaction.activeVehicle === null,
      onFootSpeed: Math.hypot(player.velocityX, player.velocityZ),
      onFootGrounded: player.isGrounded,
      activeVehicle: interaction.activeVehicle,
      throttleInput,
      hornPressed,
      vehicles: interaction.vehicles,
    });

    const driving = interaction.getHudSnapshot(player);
    const activeYaw = interaction.activeVehicle
      ? interaction.activeVehicle.physics.yaw
      : player.yaw;

    hud.update(dt, {
      playerX: updatedFocus.x,
      playerZ: updatedFocus.z,
      playerYaw: activeYaw,
      twilightMode,
      pointerLocked: engine.input.isPointerLocked(),
      driving,
      wanted: wanted.getSnapshot(),
      delivery: lastDeliverySnap,
      audio: audio.getSnapshot(),
      hornActive: hornPressed,
      elapsed,
      fps: dt > 0 ? Math.round(1 / dt) : 60,
    });
  });

  const overlay = document.getElementById('loading-overlay');
  if (overlay) {
    overlay.classList.add('hidden');
  }
  window.__sunsetReady = true;
}

void bootstrap().catch((err) => {
  console.error('Sunset Coast initialization failed:', err);
});
