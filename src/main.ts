import * as THREE from 'three';
import { ThirdPersonCamera } from './camera/ThirdPersonCamera';
import { Engine } from './core/Engine';
import { PedestrianManager } from './entities/PedestrianManager';
import { PlayerController } from './entities/PlayerController';
import { S1Hud } from './ui/S1Hud';
import { InteractionController, type VehicleSpawnSpec } from './vehicles/InteractionController';
import { buildWorld, type World } from './world/World';
import { type Interactable } from './world/Landmarks';
import { getOceanDriveTangentYaw } from './world/WorldLayout';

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
const SPAWN_YAW = Math.PI;
const TWILIGHT_DURATION = 0.9;

const VEHICLE_SPAWNS: readonly VehicleSpawnSpec[] = [
  { typeId: 'car_sport', x: 42.4, z: 92, yaw: getOceanDriveTangentYaw(92), paintHex: '#2f8f83' },
  { typeId: 'car_sedan', x: 42.5, z: 72, yaw: getOceanDriveTangentYaw(72), paintHex: '#8fa5b2' },
  { typeId: 'car_suv', x: 42.6, z: 50, yaw: getOceanDriveTangentYaw(50), paintHex: '#7a8088' },
  { typeId: 'car_police', x: 42.7, z: 30, yaw: getOceanDriveTangentYaw(30) },
];

async function bootstrap(): Promise<void> {
  const container = document.getElementById('app');
  if (!container) return;

  window.__sunsetReady = false;
  const loadingOverlay = document.getElementById('loading-overlay');

  const engine = new Engine(container);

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

  const interaction = await InteractionController.create(engine.assets, VEHICLE_SPAWNS);
  engine.scene.add(interaction.group);
  interaction.refreshCollisionBoxes(world.collision);

  const pedestrians = await PedestrianManager.create(engine.assets);
  engine.scene.add(pedestrians.group);

  const camera = new ThirdPersonCamera(engine.camera, SPAWN_YAW);
  camera.distance = 4.6;
  camera.pitch = 0.16;
  camera.snap(engine.input, player.position, world.collision);
  engine.setShadowFocus(player.position.x, player.position.z);
  engine.setTwilight(0);
  world.setTwilightFactor(0);
  world.setSunDirection(engine.sunDirection);

  const hud = new S1Hud(container);
  interaction.setToastCallback((message, duration) => hud.showToast(message, duration));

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
    getDrawCalls: () => engine.renderer.info.render.calls,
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
        draws: engine.renderer.info.render.calls,
        triangles: engine.renderer.info.render.triangles,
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
      triangles: engine.renderer.info.render.triangles,
      calls: engine.renderer.info.render.calls,
      fps,
    }),
    toggleTwilight,
  };

  engine.start((dt, elapsed) => {
    if (dt > 0) fps = Math.round(1 / Math.max(dt, 0.001));

    if (engine.input.consumePressed('Escape')) {
      engine.input.exitPointerLock();
    }

    if (engine.input.consumePressed('KeyT')) {
      toggleTwilight();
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

    if (!interaction.activeVehicle) {
      player.update(dt, engine.input, world.collision, camera.yaw);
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
    engine.setShadowFocus(focusPosition.x, focusPosition.z);

    const driving = interaction.getHudSnapshot(player);
    const activeYaw = interaction.activeVehicle
      ? interaction.activeVehicle.physics.yaw
      : player.yaw;
    hud.update(dt, {
      playerX: focusPosition.x,
      playerZ: focusPosition.z,
      playerYaw: activeYaw,
      twilightMode: twilightTarget > 0.5,
      pointerLocked: engine.input.isPointerLocked(),
      driving,
      nearestInteractable: nearest ? { label: nearest.label, prompt: nearest.prompt } : null,
    });

    const fog = engine.scene.fog as THREE.FogExp2;
    world.update(elapsed, engine.camera.position, fog.color);
    pedestrians.update(dt);
  });

  window.__sunsetReady = true;
  loadingOverlay?.classList.add('hidden');
}

void bootstrap().catch((error) => {
  console.error('Sunset Coast initialization failed:', error);
});
