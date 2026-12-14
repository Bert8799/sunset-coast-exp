import * as THREE from 'three';
import { ThirdPersonCamera } from './camera/ThirdPersonCamera';
import { Engine } from './core/Engine';
import { PlayerController } from './entities/PlayerController';
import { buildWorld, type World } from './world/World';
import { type Interactable } from './world/Landmarks';
import {
  CITY_BLOCKS,
  OCEAN_DRIVE_HALF_WIDTH,
  ROUNDABOUT_INNER_R,
  ROUNDABOUT_OUTER_R,
  SEAWALL_X,
  getOceanDriveCenterX,
} from './world/WorldLayout';

declare global {
  interface Window {
    __sunsetReady?: boolean;
    __sunsetDebug?: {
      getPlayerPos: () => { x: number; y: number; z: number };
      getDrawCalls: () => number;
      getNearestInteractable: () => string | null;
      teleportPlayer: (x: number, z: number, yaw?: number) => void;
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

function element<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing #${id} element`);
  return node as T;
}

interface LandmarkBlip {
  x: number;
  z: number;
  color: string;
}

const MAP_LANDMARKS: readonly LandmarkBlip[] = [
  { x: 19, z: 60, color: '#f4c96b' },
  { x: 19, z: 128, color: '#ff6b7a' },
  { x: 110, z: 120, color: '#39e6d0' },
];

async function bootstrap(): Promise<void> {
  const container = document.getElementById('app');
  if (!container) return;

  window.__sunsetReady = false;
  const loadingOverlay = element<HTMLDivElement>('loading-overlay');
  const toast = element<HTMLDivElement>('toast');
  const lockHint = element<HTMLDivElement>('lock-hint');
  const modeLabel = element<HTMLSpanElement>('mode-label');
  const contextSlot = element<HTMLSpanElement>('context-slot');
  const contextText = element<HTMLSpanElement>('context-text');
  const minimapCanvas = element<HTMLCanvasElement>('minimap');
  const minimapContext = minimapCanvas.getContext('2d');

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

  const camera = new ThirdPersonCamera(engine.camera, SPAWN_YAW);
  camera.distance = 4.6;
  camera.pitch = 0.16;
  camera.snap(engine.input, player.position, world.collision);
  engine.setShadowFocus(player.position.x, player.position.z);
  engine.setTwilight(0);
  world.setTwilightFactor(0);
  world.setSunDirection(engine.sunDirection);

  let toastTimer = 0;
  let nearest: Interactable | null = null;
  let fps = 60;
  let twilightFactor = 0;
  let twilightTarget = 0;
  let minimapAccumulator = 0;

  const showToast = (message: string, duration = 3.0): void => {
    toast.textContent = message;
    toast.classList.add('visible');
    toastTimer = duration;
  };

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
    modeLabel.textContent = isDusk ? '☾ 霓虹暮色' : '☀ 黄金落日';
    modeLabel.classList.toggle('twilight', isDusk);
    showToast(isDusk ? '已切换至霓虹暮色' : '已恢复黄金落日模式', 2.8);
  };

  const drawMinimap = (elapsed: number): void => {
    const context = minimapContext;
    if (!context) return;
    const size = minimapCanvas.width;
    const half = size * 0.5;
    const span = 210;
    const scale = size / span;

    context.clearRect(0, 0, size, size);
    context.save();
    context.beginPath();
    context.arc(half, half, half - 4, 0, Math.PI * 2);
    context.clip();

    context.fillStyle = '#0c1422';
    context.fillRect(0, 0, size, size);

    const toX = (x: number): number => half + (x - player.position.x) * scale;
    const toY = (z: number): number => half + (z - player.position.z) * scale;
    const rect = (minX: number, maxX: number, color: string): void => {
      const left = Math.min(toX(minX), toX(maxX));
      const right = Math.max(toX(minX), toX(maxX));
      context.fillStyle = color;
      context.fillRect(left, 0, Math.max(1, right - left), size);
    };

    // City blocks and the coastal bands.
    rect(-220, 18, '#111927');
    for (const block of CITY_BLOCKS) {
      context.fillStyle = '#1b2434';
      context.fillRect(
        toX(block.minX),
        toY(block.minZ),
        (block.maxX - block.minX) * scale,
        (block.maxZ - block.minZ) * scale,
      );
    }
    rect(48, SEAWALL_X, '#2e5c43');
    rect(SEAWALL_X, 148, '#cdb58f');
    rect(148, 174, '#1c6a73');
    context.strokeStyle = 'rgba(255, 244, 224, 0.5)';
    context.lineWidth = 1.2;
    context.beginPath();
    context.moveTo(toX(148), 0);
    context.lineTo(toX(148), size);
    context.stroke();

    const traceCoast = (offset: number, lineWidthWorld: number, color: string): void => {
      context.strokeStyle = color;
      context.lineWidth = lineWidthWorld * scale;
      context.beginPath();
      for (let z = player.position.z - 120; z <= player.position.z + 120; z += 5) {
        const x = getOceanDriveCenterX(z) + offset;
        if (z === player.position.z - 120) context.moveTo(toX(x), toY(z));
        else context.lineTo(toX(x), toY(z));
      }
      context.stroke();
    };

    traceCoast(0, OCEAN_DRIVE_HALF_WIDTH * 2, '#3b4252');
    traceCoast(10.5, 4.0, '#4d5363');
    traceCoast(9.6, 2.5, '#4d8f62');

    // West avenues.
    context.strokeStyle = '#343b4b';
    for (const avenueX of [-150, -90]) {
      context.lineWidth = 12 * scale;
      context.beginPath();
      context.moveTo(toX(avenueX), toY(player.position.z - 118));
      context.lineTo(toX(avenueX), toY(player.position.z + 118));
      context.stroke();
    }
    for (const avenueZ of [0, 130]) {
      context.lineWidth = 14 * scale;
      context.beginPath();
      context.moveTo(toX(-220), toY(avenueZ));
      context.lineTo(toX(getOceanDriveCenterX(avenueZ) - 8), toY(avenueZ));
      context.stroke();
    }

    // Roundabout ring.
    const roundaboutX = toX(0);
    const roundaboutY = toY(0);
    context.strokeStyle = '#3b4252';
    context.lineWidth = (ROUNDABOUT_OUTER_R - ROUNDABOUT_INNER_R) * scale;
    context.beginPath();
    context.arc(
      roundaboutX,
      roundaboutY,
      ((ROUNDABOUT_OUTER_R + ROUNDABOUT_INNER_R) * 0.5) * scale,
      0,
      Math.PI * 2,
    );
    context.stroke();

    for (const blip of MAP_LANDMARKS) {
      const bx = toX(blip.x);
      const by = toY(blip.z);
      if (Math.hypot(bx - half, by - half) > half - 14) continue;
      context.fillStyle = blip.color;
      context.strokeStyle = '#0b111d';
      context.lineWidth = 2;
      context.beginPath();
      context.arc(bx, by, 8, 0, Math.PI * 2);
      context.fill();
      context.stroke();
    }

    context.restore();

    // North-up player arrow.
    context.save();
    context.translate(half, half);
    context.rotate(Math.PI - player.yaw);
    context.fillStyle = '#ff6b7a';
    context.strokeStyle = '#ffe9b0';
    context.lineWidth = 2.4;
    context.beginPath();
    context.moveTo(0, 17);
    context.lineTo(-9, -10);
    context.lineTo(0, -4);
    context.lineTo(9, -10);
    context.closePath();
    context.fill();
    context.stroke();
    context.restore();

    const vignette = context.createRadialGradient(half, half, half * 0.6, half, half, half);
    vignette.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vignette.addColorStop(1, 'rgba(6, 10, 18, 0.5)');
    context.fillStyle = vignette;
    context.beginPath();
    context.arc(half, half, half, 0, Math.PI * 2);
    context.fill();

    context.strokeStyle = 'rgba(244, 201, 107, 0.18)';
    context.lineWidth = 1;
    context.beginPath();
    context.arc(half, half, half - 8, 0, Math.PI * 2);
    context.stroke();

    void elapsed;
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
    getStats: () => ({
      triangles: engine.renderer.info.render.triangles,
      calls: engine.renderer.info.render.calls,
      fps,
    }),
    toggleTwilight,
  };

  lockHint.classList.add('visible');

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

    player.update(dt, engine.input, world.collision, camera.yaw);
    camera.update(
      dt,
      engine.input,
      player.position,
      player.movementHeading,
      player.isMoving,
      engine.input.isAnyDown(['KeyW', 'ArrowUp']) ? 1 : 0,
      world.collision,
    );
    engine.setShadowFocus(player.position.x, player.position.z);

    nearest = findNearestInteractable();
    if (nearest) {
      contextText.textContent = `${nearest.prompt} · ${nearest.label}`;
      contextSlot.classList.remove('hidden');
    } else {
      contextText.textContent = '';
      contextSlot.classList.add('hidden');
    }
    if (nearest && engine.input.consumePressed('KeyF')) {
      showToast(nearest.detail, 3.4);
    }

    lockHint.classList.toggle('visible', !engine.input.isPointerLocked());

    if (toastTimer > 0) {
      toastTimer -= dt;
      if (toastTimer <= 0) toast.classList.remove('visible');
    }

    minimapAccumulator += dt;
    if (minimapAccumulator >= 0.08) {
      minimapAccumulator = 0;
      drawMinimap(elapsed);
    }

    const fog = engine.scene.fog as THREE.FogExp2;
    world.update(elapsed, engine.camera.position, fog.color);
  });

  window.__sunsetReady = true;
  loadingOverlay.classList.add('hidden');
  lockHint.classList.add('visible');
}

void bootstrap().catch((error) => {
  console.error('Sunset Coast initialization failed:', error);
});
