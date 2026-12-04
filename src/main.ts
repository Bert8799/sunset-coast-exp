import * as THREE from 'three';
import { AssetLibrary } from './world/AssetLibrary';
import { World } from './world/World';
import { PlayerEntity } from './entities/PlayerEntity';
import { MissionBeaconEntity } from './entities/MissionBeaconEntity';
import { PlayerController } from './systems/PlayerController';
import { CameraSystem } from './systems/CameraSystem';
import { VehicleSystem } from './systems/VehicleSystem';
import { VehicleLights } from './systems/VehicleLights';
import { DriftFX } from './systems/DriftFX';
import { PedSystem } from './systems/PedSystem';
import { PropSystem } from './systems/PropSystem';
import { WantedSystem } from './systems/WantedSystem';
import {
  MissionSystem,
  MISSION_REWARD,
} from './systems/MissionSystem';
import { AudioManager } from './systems/AudioManager';
import { InputSource } from './input/InputSource';
import { HudOverlay } from './ui/HudOverlay';
import type {
  DebugBridge,
  GameSnapshot,
  MissionSnapshot,
  PlayerSnapshot,
  VehicleSnapshot,
  WantedSnapshot,
} from './types/protocol';

declare global {
  interface Window {
    __GAME_DEBUG__?: DebugBridge;
  }
}

const FIXED_STEP = 1 / 60;
const MAX_FRAME_DELTA = 0.12;
const SEED = 42;
const SPAWN_X = -4.0;
const SPAWN_Z = 0.0;
const SPAWN_YAW = Math.PI / 2;

async function boot(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const gcaTest = params.get('gcaTest') === '1';
  const root = document.getElementById('app');
  if (!root) throw new Error('#app mount missing');

  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    powerPreference: 'high-performance',
    alpha: false,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.setAttribute('aria-label', 'Sunset Coast 3D view');
  root.appendChild(renderer.domElement);

  const hud = new HudOverlay(root);
  const assets = new AssetLibrary();
  hud.setLoadingNote('正在加载落日光照与共享资产…');
  await assets.load(renderer);

  hud.setLoadingNote('正在搭建海洋大道与棕榈海岸…');
  const world = new World(assets);
  const propSystem = new PropSystem(world.scene, assets, world, world.colliders);
  const playerEntity = new PlayerEntity(world.scene, assets.model('player'));
  const vehicleSystem = new VehicleSystem(world.scene, assets, world);
  const pedSystem = new PedSystem(world.scene, assets, world, vehicleSystem);
  const controller = new PlayerController(playerEntity, world, vehicleSystem, pedSystem);
  const wantedSystem = new WantedSystem();
  const missionSystem = new MissionSystem();
  const missionBeacon = new MissionBeaconEntity(
    world.scene,
    missionSystem.pickup,
    missionSystem.dropoff,
  );
  missionBeacon.setActive(false);
  const cameraSystem = new CameraSystem(window.innerWidth / window.innerHeight);
  const driftFX = new DriftFX(world.scene);
  const vehicleLights = new VehicleLights(world.scene, vehicleSystem);
  const input = new InputSource(renderer.domElement);
  const audio = new AudioManager();

  const focus = new THREE.Vector3();
  let bannerTimer = 0;
  let hudTick = 0;
  const showBanner = (text: string, alert: boolean): void => {
    hud.setBanner(text, alert);
    bannerTimer = 4.0;
  };
  const render = (): void => {
    renderer.render(world.scene, cameraSystem.camera);
  };

  const vehicleSnapshot = (): VehicleSnapshot => {
    const snapshot = vehicleSystem.snapshot();
    if (!snapshot.activeId) return snapshot;
    return {
      ...snapshot,
      skidMarkCount: driftFX.skidMarkCount,
      smokeCount: driftFX.smokeCount,
      sandSprayCount: driftFX.sandSprayCount,
    };
  };

  const missionLabel = (
    wanted: WantedSnapshot,
    mission: MissionSnapshot,
  ): string => {
    if (mission.active) {
      const stage = Math.min(mission.checkpointIndex + 1, mission.checkpointTotal);
      return `限时送达 · ${Math.ceil(mission.timeLeft)}秒 · 途经点 ${stage}/${mission.checkpointTotal} · ${missionSystem.targetLabel}`;
    }
    if (wanted.stars > 0) return '通缉中 · 甩开警察';
    if (mission.completedCount > 0) return '自由漫步 · 送达完成';
    return '自由漫步 · 海洋大道';
  };

  const missionTarget = (): { x: number; z: number } => {
    const checkpoint = missionSystem.nextCheckpoint;
    return checkpoint ?? missionSystem.dropoff;
  };

  const updateHud = (player: PlayerSnapshot, forceMinimap = false): void => {
    const wanted = wantedSystem.snapshot();
    const mission = missionSystem.snapshot();
    const label = missionLabel(wanted, mission);
    hud.setStatus(player.cash, wanted.stars, label);
    hud.setAudioStatus(
      audio.engineActive,
      wanted.stars > 0 && vehicleSystem.activePursuers() > 0,
    );
    hud.setArrestProgress(wantedSystem.arrestProgress);
    hud.setMissionTimer(
      mission.active,
      mission.timeLeft,
      missionSystem.timeLimit,
      `${missionSystem.targetLabel} · ${Math.round(
        missionSystem.distanceToTarget(player),
      )}m`,
    );
    hudTick += 1;
    if (forceMinimap || hudTick % 3 === 0) {
      const target = missionTarget();
      hud.updateMinimap({
        playerX: player.x,
        playerZ: player.z,
        playerYaw: player.yaw,
        vehicles: vehicleSystem.blips(),
        missionActive: mission.active,
        pickupX: missionSystem.pickup.x,
        pickupZ: missionSystem.pickup.z,
        dropoffX: target.x,
        dropoffZ: target.z,
      });
    }
    if (bannerTimer > 0) {
      bannerTimer = Math.max(0, bannerTimer - FIXED_STEP);
      if (bannerTimer === 0) hud.setBanner(null);
    }
    if (player.mode === 'driving') {
      hud.setPrompt('驾驶中', '[F] 下车 · [Space] 手刹 · [L] 车灯 · [H] 喇叭', true);
      return;
    }
    if (missionSystem.insidePickup(player)) {
      hud.setPrompt(
        '限时送达',
        '[E] 接取任务 · 45秒内送达棕榈环岛',
        false,
      );
      return;
    }
    const nearest = vehicleSystem.nearestEnterable(player.x, player.z, 3.2);
    if (nearest) {
      const moving = vehicleSystem.isMovingCivilian(nearest);
      if (mission.active) {
        hud.setPrompt('任务车辆', '[F] 上车 · 送往棕榈环岛', false);
      } else {
        hud.setPrompt('车辆', moving ? '[F] 抢车 · 车主逃逸' : '[F] 上车', false);
      }
      return;
    }
    if (mission.active) {
      hud.setPrompt('接送任务', '前往棕榈环岛的送达点', false);
      return;
    }
    hud.setPrompt(null, null, false);
  };

  const stepSimulation = (): void => {
    const cameraYaw = cameraSystem.orbitYaw;
    const playerBefore = controller.snapshot();
    vehicleSystem.update(FIXED_STEP, input, playerBefore, wantedSystem.wantedStars);
    const lights = vehicleSystem.consumeLightToggle();
    if (lights !== null) {
      showBanner(lights ? '车灯已开启' : '车灯已关闭', false);
    }
    controller.update(FIXED_STEP, input, cameraYaw);

    const carjack = vehicleSystem.consumeCarjack();
    if (carjack) {
      wantedSystem.addStars(1);
      pedSystem.ejectDriver(carjack.x, carjack.z, carjack.yaw);
      pedSystem.panicNear(carjack.x, carjack.z, 26);
      showBanner('车辆被抢！通缉 +1', true);
      audio.crash(6);
    }
    for (const hit of vehicleSystem.consumePropHits()) {
      const knocked = propSystem.hit(hit);
      if (!knocked) continue;
      wantedSystem.addStars(1);
      pedSystem.panicNear(hit.x, hit.z, 22);
      if (hit.id === 'prop_hydrant') {
        driftFX.spawnGeyser(knocked.x, knocked.y, knocked.z);
      }
      audio.crash(hit.impactSpeed);
      showBanner('破坏公物！通缉 +1', true);
    }

    let player = controller.snapshot();
    let vehicle = vehicleSnapshot();
    pedSystem.update(FIXED_STEP, wantedSystem.wantedStars, player.x, player.z);
    for (const impact of pedSystem.consumeImpacts()) {
      driftFX.spawnImpact(
        impact.x,
        world.heightAt(impact.x, impact.z),
        impact.z,
        impact.vx,
        impact.vz,
      );
      audio.crash(impact.speed);
    }
    for (const crash of vehicleSystem.consumeCrashes()) {
      driftFX.spawnImpact(
        crash.x,
        world.heightAt(crash.x, crash.z),
        crash.z,
        0,
        0,
      );
      audio.crash(crash.impactSpeed);
    }
    propSystem.update(FIXED_STEP);

    wantedSystem.update(FIXED_STEP, {
      playerSpeed: player.mode === 'driving' ? vehicle.speed : player.speed,
      nearestPoliceDistance: vehicleSystem.nearestPoliceDistance(player.x, player.z),
      activePursuers: vehicleSystem.activePursuers(),
    });
    if (wantedSystem.consumeArrest()) {
      vehicleSystem.exit();
      controller.respawn(SPAWN_X, SPAWN_Z, SPAWN_YAW);
      showBanner('被捕 · 罚款 $200', true);
      player = controller.snapshot();
      vehicle = vehicleSnapshot();
    } else if (wantedSystem.evaded) {
      showBanner('已甩开警察', false);
    }

    missionSystem.update(FIXED_STEP, input, player);
    if (missionSystem.started) {
      showBanner('接送任务开始 · 途经 2 个检查点 · 45秒内送达棕榈环岛', false);
    }
    if (missionSystem.reachedCheckpoint) {
      const route = missionSystem.routeProgress;
      showBanner(
        route.index < route.total
          ? `途经点 ${route.index}/${route.total} · 前往${missionSystem.targetLabel}`
          : '最后一段 · 前往棕榈环岛',
        false,
      );
      audio.chime();
    }
    if (missionSystem.completed) {
      controller.addCash(MISSION_REWARD);
      showBanner('送达完成 · 奖励 $500', false);
      audio.chime();
      player = controller.snapshot();
    }
    if (missionSystem.failed) {
      showBanner('任务超时 · 未获得奖励', true);
    }
    missionBeacon.setActive(missionSystem.isActive);
    if (missionSystem.completed) missionBeacon.flashComplete();
    missionBeacon.update(FIXED_STEP);

    audio.update(
      FIXED_STEP,
      {
        playerMode: player.mode,
        playerSpeed: player.speed,
        vehicle,
        wantedStars: wantedSystem.wantedStars,
        nearestPoliceDistance: vehicleSystem.nearestPoliceDistance(player.x, player.z),
        activePursuers: vehicleSystem.activePursuers(),
      },
      input,
    );

    vehicleLights.update(FIXED_STEP);
    driftFX.update(FIXED_STEP, vehicle);
    cameraSystem.update(FIXED_STEP, player, input, world);
    focus.set(player.x, player.y, player.z);
    world.update(FIXED_STEP, focus, cameraSystem.camera.position);
    playerEntity.update(FIXED_STEP, world.heightAt(player.x, player.z));
    updateHud(player);
    input.endStep();
  };

  const snapshot = (): GameSnapshot => {
    const player = controller.snapshot();
    const wanted = wantedSystem.snapshot();
    return {
      player,
      camera: cameraSystem.snapshot(),
      vehicle: vehicleSnapshot(),
      carjack: { ejectedCount: vehicleSystem.ejectedCount },
      peds: { panickingCount: pedSystem.panickingCount, hitCount: pedSystem.hitCount },
      props: { destroyedCount: propSystem.destroyedCount },
      wanted,
      police: {
        activePursuers: vehicleSystem.activePursuers(),
        nearestDistance: vehicleSystem.nearestPoliceDistance(player.x, player.z),
      },
      mission: missionSystem.snapshot(),
      hud: {
        minimapVisible: true,
        language: 'zh-CN',
        missionLabel: missionLabel(wanted, missionSystem.snapshot()),
      },
      audio: audio.snapshot(),
      bounds: { outOfWorldCount: controller.outOfWorlds },
      replay: { seed: SEED, deterministic: true },
    };
  };

  const bridge: DebugBridge = {
    advance(frames: number): void {
      const count = Math.max(0, Math.floor(frames));
      for (let frame = 0; frame < count; frame += 1) stepSimulation();
      render();
    },
    setView(name: string): void {
      cameraSystem.setView(name, controller.snapshot(), world);
      focus.set(playerEntity.state.x, playerEntity.state.y, playerEntity.state.z);
      world.update(0, focus, cameraSystem.camera.position);
      render();
    },
    snapshot,
  };

  cameraSystem.setView('follow', controller.snapshot(), world);
  focus.set(playerEntity.state.x, playerEntity.state.y, playerEntity.state.z);
  world.update(0, focus, cameraSystem.camera.position);
  vehicleLights.update(0);
  missionBeacon.update(0);
  updateHud(controller.snapshot(), true);
  playerEntity.update(0, world.heightAt(playerEntity.state.x, playerEntity.state.z));
  // Warm every material (including the still-hidden mission beacon) while the
  // loading card is up, so the first E press never compiles shaders mid-frame.
  renderer.compile(world.scene, cameraSystem.camera);
  render();
  window.__GAME_DEBUG__ = bridge;
  hud.setReady(gcaTest);

  const onResize = (): void => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.setSize(width, height);
    cameraSystem.updateAspect(width / height);
    render();
  };
  window.addEventListener('resize', onResize);

  if (!gcaTest) {
    let accumulator = 0;
    let last = performance.now();
    const tick = (now: number): void => {
      const delta = Math.min(MAX_FRAME_DELTA, Math.max(0, (now - last) / 1000));
      last = now;
      accumulator += delta;
      let steps = 0;
      while (accumulator >= FIXED_STEP && steps < 7) {
        stepSimulation();
        accumulator -= FIXED_STEP;
        steps += 1;
      }
      if (steps === 0) playerEntity.update(delta, world.heightAt(playerEntity.state.x, playerEntity.state.z));
      render();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  window.addEventListener(
    'pagehide',
    () => {
      input.dispose();
      audio.dispose();
      hud.dispose();
      driftFX.dispose();
      pedSystem.dispose();
      propSystem.dispose();
      missionBeacon.dispose();
      vehicleLights.dispose();
      vehicleSystem.dispose();
      playerEntity.dispose();
      world.dispose();
      renderer.dispose();
    },
    { once: true },
  );
}

void boot().catch((error) => {
  console.error(error);
  const root = document.getElementById('app');
  if (root) {
    root.innerHTML = `<div style="display:grid;place-items:center;height:100%;font:16px/1.6 system-ui;background:#3a2c44;text-align:center;padding:24px;color:#fff3df">
      <div><div style="font-size:28px;letter-spacing:.18em;margin-bottom:12px">SUNSET COAST</div>
      <div>场景初始化失败，请刷新重试。</div></div>
    </div>`;
  }
});
