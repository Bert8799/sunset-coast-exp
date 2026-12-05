import * as THREE from 'three';
import { Engine } from './core/Engine';
import { PlayerController } from './entities/PlayerController';
import { WorldCollider } from './physics/WorldCollider';
import { S1Hud } from './ui/S1Hud';
import { buildArtDecoDistrict } from './world/ArtDecoBuilder';
import { buildLandmarks } from './world/Landmarks';
import { createSunsetOcean } from './world/OceanShader';
import { buildStreetDressing } from './world/StreetDressing';
import { buildTerrain } from './world/TerrainBuilder';

declare global {
  interface Window {
    __sunsetReady?: boolean;
    __sunsetDebug?: {
      getPlayerPos: () => { x: number; y: number; z: number };
      getDrawCalls: () => number;
      teleportPlayer: (x: number, z: number, yaw?: number) => void;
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

  const player = await PlayerController.create(engine.assets, collider, 50.6, 98.0);
  player.yaw = Math.PI * 0.96;
  player.orbitYaw = Math.PI * 0.96;
  player.snapCamera(collider, engine.camera);
  engine.scene.add(player.root);
  engine.setShadowFocus(player.position.x, player.position.z);

  const hud = new S1Hud(container);
  let twilightMode = false;

  window.__sunsetDebug = {
    getPlayerPos: () => ({
      x: Number(player.position.x.toFixed(2)),
      y: Number(player.position.y.toFixed(2)),
      z: Number(player.position.z.toFixed(2)),
    }),
    getDrawCalls: () => engine.renderer.info.render.calls,
    teleportPlayer: (x: number, z: number, yaw?: number) => {
      const resolved = collider.resolveHorizontalCircle(x, z, 0.42);
      const y = collider.getGroundHeight(resolved.x, resolved.z);
      player.position.set(resolved.x, y, resolved.z);
      if (yaw !== undefined) {
        player.yaw = yaw;
        player.orbitYaw = yaw;
      }
      player.snapCamera(collider, engine.camera);
    },
  };

  engine.start((dt, elapsed) => {
    player.update(dt, engine.input, collider, engine.camera);
    engine.setShadowFocus(player.position.x, player.position.z);

    if (engine.input.consumePressed('KeyT')) {
      twilightMode = !twilightMode;
      engine.setTwilightMode(twilightMode);
      hud.showToast(twilightMode ? '已切换至霓虹暮色 · 招牌与灯火增强' : '已恢复黄金落日模式');
    }

    if (engine.input.consumePressed('KeyF')) {
      const toggledCar = dressing.toggleNearestVehicleLights(player.position.x, player.position.z);
      if (toggledCar) {
        hud.showToast(
          `${toggledCar.label} ${toggledCar.lightsOn ? '车灯已开启' : '车灯已关闭'}（上车/抢车将于 S2 开放）`,
        );
      } else {
        hud.showToast('附近暂无可互动车辆（靠近车辆按 F 检视，S2 将开放上车）', 2.6);
      }
    }

    const twilightFactor = engine.getTwilightFactor();
    artDeco.setTwilightFactor(twilightFactor);
    landmarks.setTwilightFactor(twilightFactor);

    ocean.update(elapsed, engine.camera.position, fog.color);
    landmarks.update(elapsed);
    dressing.update(dt);

    const nearestVehicle = dressing.findNearestVehicle(player.position.x, player.position.z);
    hud.update(dt, {
      playerX: player.position.x,
      playerZ: player.position.z,
      playerYaw: player.yaw,
      twilightMode,
      pointerLocked: engine.input.isPointerLocked(),
      nearestVehicle,
      parkedVehicles: dressing.parkedVehicles,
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
