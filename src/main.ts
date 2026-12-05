import * as THREE from 'three';
import { Engine } from './core/Engine';
import { InteractionController, type VehicleSpawnSpec } from './core/InteractionController';
import { PlayerController } from './entities/PlayerController';
import { WorldCollider } from './physics/WorldCollider';
import { S1Hud } from './ui/S1Hud';
import { buildArtDecoDistrict } from './world/ArtDecoBuilder';
import { buildLandmarks } from './world/Landmarks';
import { createSunsetOcean } from './world/OceanShader';
import { buildStreetDressing } from './world/StreetDressing';
import { buildTerrain } from './world/TerrainBuilder';
import { OCEAN_DRIVE_HALF_WIDTH, getOceanDriveCenterX } from './world/WorldLayout';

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

  const [, dressing] = await Promise.all([
    engine.initEnvironment(),
    buildStreetDressing(engine.assets),
  ]);
  engine.scene.add(dressing.group);

  const collider = new WorldCollider({
    buildings: artDeco.colliders,
    seawalls: terrain.seawallColliders,
    landmarkBoxes: [...landmarks.boxColliders, ...dressing.boxColliders],
    landmarkCircles: [...landmarks.circleColliders, ...dressing.circleColliders],
  });

  const vehicleSpawns: readonly VehicleSpawnSpec[] = [
    // Right beside player spawn on Ocean Drive
    {
      typeId: 'car_sport',
      x: getOceanDriveCenterX(92) + OCEAN_DRIVE_HALF_WIDTH - 2.0,
      z: 92,
      yaw: Math.PI + 0.08,
    },
    // Parked by South Beach Ramp (Z=110) for immediate SUV beach/ramp testing
    {
      typeId: 'car_suv',
      x: getOceanDriveCenterX(104) + OCEAN_DRIVE_HALF_WIDTH - 2.0,
      z: 104,
      yaw: Math.PI * 0.55,
    },
    // Outside The Carlyle & Crescent
    {
      typeId: 'car_sedan',
      x: getOceanDriveCenterX(64) - OCEAN_DRIVE_HALF_WIDTH + 2.0,
      z: 64,
      yaw: 0.04,
    },
    // Near Central Palm Roundabout & Colony
    {
      typeId: 'car_police',
      x: 24.5,
      z: -16.0,
      yaw: Math.PI * 0.88,
    },
    // North Ocean Drive & West District variety
    {
      typeId: 'car_sedan',
      x: getOceanDriveCenterX(-48) - OCEAN_DRIVE_HALF_WIDTH + 2.0,
      z: -48,
      yaw: 0.02,
      paintHex: '#a8d8c9',
    },
    {
      typeId: 'car_sport',
      x: getOceanDriveCenterX(-74) + OCEAN_DRIVE_HALF_WIDTH - 2.0,
      z: -74,
      yaw: Math.PI - 0.04,
      paintHex: '#ffb703',
    },
    {
      typeId: 'car_suv',
      x: -42.0,
      z: 4.5,
      yaw: Math.PI * 0.5,
      paintHex: '#4ea8de',
    },
  ];

  const [player, interaction] = await Promise.all([
    PlayerController.create(engine.assets, collider, 50.6, 98.0),
    InteractionController.create(engine.assets, vehicleSpawns, dressing.knockableProps),
  ]);

  player.yaw = Math.PI * 0.96;
  player.orbitYaw = Math.PI * 0.96;
  player.snapCamera(collider, engine.camera);
  engine.scene.add(player.root);
  engine.scene.add(interaction.vehiclesGroup);
  engine.scene.add(interaction.skidAndSmoke.group);
  engine.setShadowFocus(player.position.x, player.position.z);

  const hud = new S1Hud(container);
  interaction.setToastCallback((msg, dur) => hud.showToast(msg, dur));
  let twilightMode = false;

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
      interaction.enterVehicle(nearest, player);
      return true;
    },
  };

  engine.start((dt, elapsed) => {
    const twilightFactor = engine.getTwilightFactor();

    player.update(
      dt,
      engine.input,
      collider,
      engine.camera,
      interaction.resolvePlayerDynamicObstacles,
    );

    interaction.update(dt, engine.input, player, collider, engine.camera, twilightFactor);

    const focus = interaction.getCameraFocusPosition(player);
    engine.setShadowFocus(focus.x, focus.z);

    if (engine.input.consumePressed('KeyT')) {
      twilightMode = !twilightMode;
      engine.setTwilightMode(twilightMode);
      hud.showToast(twilightMode ? '已切换至霓虹暮色 · 招牌与灯火增强' : '已恢复黄金落日模式');
    }

    artDeco.setTwilightFactor(twilightFactor);
    landmarks.setTwilightFactor(twilightFactor);

    ocean.update(elapsed, engine.camera.position, fog.color);
    landmarks.update(elapsed);
    dressing.update(dt);

    const driving = interaction.getHudSnapshot(player);
    const activeYaw = interaction.activeVehicle
      ? interaction.activeVehicle.physics.yaw
      : player.yaw;

    hud.update(dt, {
      playerX: focus.x,
      playerZ: focus.z,
      playerYaw: activeYaw,
      twilightMode,
      pointerLocked: engine.input.isPointerLocked(),
      driving,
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
