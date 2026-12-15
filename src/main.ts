import * as THREE from 'three';
import { type AudioHudSnapshot, AudioManager } from './audio/AudioManager';
import { ThirdPersonCamera } from './camera/ThirdPersonCamera';
import { Engine } from './core/Engine';
import { PedestrianManager } from './entities/PedestrianManager';
import { PlayerController } from './entities/PlayerController';
import { DeliveryMission } from './gameplay/DeliveryMission';
import { WantedSystem } from './gameplay/WantedSystem';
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
        x: number;
        y: number;
        z: number;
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
        wantedStars: number;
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
  player.root.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      object.castShadow = true;
      object.receiveShadow = true;
    }
  });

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
  engine.scene.add(delivery.group);
  const police = new PoliceDirector(roadGraph, {
    acquirePoliceUnit: (x, z, yaw, collision) =>
      interaction.acquirePoliceUnit(x, z, yaw, collision),
    releasePoliceUnit: (entity) => interaction.releasePoliceUnit(entity),
    getAllVehicles: () => interaction.vehicles,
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
  interaction.onImpact = (impactSpeed) => {
    audio.playCrash(impactSpeed);
    const driven = interaction.activeVehicle;
    if (!driven || impactSpeed <= 5.0) return;
    const px = driven.physics.position.x;
    const pz = driven.physics.position.z;
    const hitTraffic = interaction.vehicles.some((other) => {
      if (other === driven) return false;
      const dx = other.physics.position.x - px;
      const dz = other.physics.position.z - pz;
      return dx * dx + dz * dz < 49;
    });
    if (hitTraffic) wanted.reportTrafficCrash(impactSpeed);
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
  let previousMissionActive = false;
  let previousMissionCash = 0;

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
          x: Number(player.position.x.toFixed(2)),
          y: Number(player.position.y.toFixed(2)),
          z: Number(player.position.z.toFixed(2)),
        };
      }
      return {
        driving: true,
        typeId: vehicle.typeId,
        speedKmh: Math.round(vehicle.physics.totalSpeed * 3.6),
        surface: vehicle.physics.surface,
        isDrifting: vehicle.physics.isDrifting,
        x: Number(vehicle.physics.position.x.toFixed(2)),
        y: Number(vehicle.physics.position.y.toFixed(2)),
        z: Number(vehicle.physics.position.z.toFixed(2)),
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
        wantedStars: wanted.stars,
      };
    },
    triggerWantedForTest: (stars = 1) => {
      for (let i = 0; i < stars; i++) wanted.reportCarjack();
    },
    toggleTwilight,
  };

  engine.start((dt, elapsed) => {
    if (dt > 0) fps = Math.round(1 / Math.max(dt, 0.001));

    if (engine.input.consumePressed('KeyP')) {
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
      player.position.y = world.collision.getGroundHeight(staticResolved.x, staticResolved.z);
      player.root.position.copy(player.position);
    }

    nearest = findNearestInteractable();
    if (engine.input.consumePressed('KeyF')) {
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

    interaction.update(dt, engine.input, world.collision, engine.camera, twilightFactor);
    const focusPosition = interaction.activeVehicle
      ? interaction.activeVehicle.physics.position
      : player.position;
    const playerVelocity = interaction.activeVehicle
      ? {
          vx: interaction.activeVehicle.physics.velX,
          vz: interaction.activeVehicle.physics.velZ,
        }
      : { vx: player.velocity.x, vz: player.velocity.z };
    const playerSpeed = Math.hypot(playerVelocity.vx, playerVelocity.vz);
    engine.setShadowFocus(focusPosition.x, focusPosition.z);

    interaction.refreshCollisionBoxes(world.collision, true);
    traffic.update(
      dt,
      interaction.vehicles,
      focusPosition,
      !interaction.activeVehicle,
      world.collision,
      twilightFactor,
    );
    const policeResult = police.update(
      dt,
      wanted,
      focusPosition,
      playerVelocity,
      world.collision,
      !interaction.activeVehicle,
      engine.camera,
      twilightFactor,
    );
    interaction.resolveVehicleImpacts();

    if (interaction.activeVehicle) {
      const activeVehicle = interaction.activeVehicle;
      for (const unit of police.getUnits()) {
        const dx = unit.physics.position.x - activeVehicle.physics.position.x;
        const dz = unit.physics.position.z - activeVehicle.physics.position.z;
        const distance = Math.hypot(dx, dz);
        if (distance > 4.8 || distance < 1e-3) continue;
        const toward = (activeVehicle.physics.velX * dx + activeVehicle.physics.velZ * dz) / distance;
        if (
          activeVehicle.physics.totalSpeed > 6.5 &&
          toward > 6.5 &&
          !activeVehicle.physics.isBraking
        ) {
          wanted.reportPoliceRam();
        }
        police.notifyPlayerImpact(unit, Math.abs(toward));
      }
    }

    interaction.refreshCollisionBoxes(world.collision, false);

    const vehicleCandidates = interaction.vehicles.map((vehicle) => ({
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
    );

    const threats = interaction.vehicles.map((vehicle) => ({
      physics: vehicle.physics,
      isSirenActive: vehicle.visuals.lightbarActive,
      isPlayerControlled: vehicle === interaction.activeVehicle,
    }));
    pedestrians.update(
      dt,
      threats,
      world.collision,
      focusPosition.x,
      focusPosition.z,
      (byPlayer) => {
        if (byPlayer) wanted.reportPedestrianHit();
      },
      !interaction.activeVehicle,
    );

    if (interaction.activeVehicle && interaction.activeVehicle.physics.surface === 'cobble') {
      wanted.reportSidewalkSpeeding(dt, interaction.activeVehicle.physics.totalSpeed);
    }

    wanted.update(
      dt,
      playerSpeed,
      policeResult.minPoliceDistance,
      policeResult.hasVisualContact,
      {
        onBusted: () => delivery.cancelOnBusted(),
      },
    );
    interaction.wantedLevel = wanted.stars;
    const mission = delivery.update(dt, elapsed, engine.input, focusPosition, wanted);
    const wantedSnapshot = wanted.getSnapshot();

    if (wantedSnapshot.stars > previousWantedStars) {
      audio.playWantedTrigger();
    }
    if (!previousMissionActive && mission.active) {
      audio.playMissionAccept();
    } else if (previousMissionActive && !mission.active) {
      if (wanted.cash > previousMissionCash) audio.playMissionComplete();
      else audio.playMissionFail();
    }
    previousMissionActive = mission.active;
    previousMissionCash = wanted.cash;

    if (wantedSnapshot.stars > previousWantedStars) {
      hud.showBanner(
        `被通缉 · 通缉等级提升 ${'★'.repeat(wantedSnapshot.stars)}`,
        2.8,
        'wanted',
      );
    } else if (wantedSnapshot.state === 'evading' && previousWantedState === 'chased') {
      hud.showBanner('已甩开', 2.0, 'escaped');
    } else if (
      wantedSnapshot.stars > 0 &&
      wantedSnapshot.state === 'chased' &&
      previousWantedState !== 'chased'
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

    const driving = interaction.getHudSnapshot(player);
    const activeYaw = interaction.activeVehicle
      ? interaction.activeVehicle.physics.yaw
      : player.yaw;

    let throttleInput = 0;
    if (engine.input.isAnyDown(['KeyW', 'ArrowUp'])) throttleInput += 1;
    if (engine.input.isAnyDown(['KeyS', 'ArrowDown'])) throttleInput -= 1;
    const cameraRight = new THREE.Vector3(1, 0, 0).applyQuaternion(engine.camera.quaternion);
    const onFootGrounded =
      player.position.y <= world.collision.getGroundHeight(player.position.x, player.position.z) + 0.08;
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

    hud.update(dt, {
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
