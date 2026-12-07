import * as THREE from 'three';
import type { DebugApi, KeyCode, ViewName } from './types/game';
import { World } from './world/world';
import { GameSimulation } from './systems/gameSimulation';
import { createHud } from './ui/hud';

declare global {
  interface Window {
    __GAME_DEBUG__?: DebugApi;
  }
}

const KEYS: readonly KeyCode[] = [
  'KeyW', 'KeyA', 'KeyS', 'KeyD',
  'ShiftLeft', 'ShiftRight',
  'Space', 'KeyF', 'KeyG', 'KeyH',
];

function isKeyCode(code: string): code is KeyCode {
  return (KEYS as readonly string[]).includes(code);
}

async function boot(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) return;
  root.innerHTML = '';

  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;display:block;';
  root.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const world = new World(renderer, scene);
  try {
    await world.load();
  } catch (error) {
    console.warn('World load recovered with fallback', error);
  }

  const simulation = new GameSimulation(world, world.player);
  const hud = createHud(root);
  const ambientAudio = new Audio('/audio/bgm_sunset.mp3');
  ambientAudio.loop = true;
  ambientAudio.preload = 'auto';
  const engineAudio = new Audio('/audio/sfx_engine.mp3');
  engineAudio.loop = true;
  engineAudio.preload = 'auto';
  const sirenAudio = new Audio('/audio/sfx_siren.mp3');
  sirenAudio.loop = true;
  sirenAudio.preload = 'auto';
  let audioContext: AudioContext | null = null;
  let driftGain: GainNode | null = null;
  let audioStarted = false;
  const startAudio = (): void => {
    if (audioStarted) return;
    audioStarted = true;
    ambientAudio.volume = 0.32;
    engineAudio.volume = 0.2;
    sirenAudio.volume = 0.24;
    void ambientAudio.play().catch(() => {});
    void engineAudio.play().catch(() => {});
    void sirenAudio.play().catch(() => {});
    try {
      audioContext = new AudioContext();
      const length = audioContext.sampleRate;
      const buffer = audioContext.createBuffer(1, length, audioContext.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) data[i] = (Math.random() * 2 - 1) * 0.24;
      const source = audioContext.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      driftGain = audioContext.createGain();
      driftGain.gain.value = 0;
      source.connect(driftGain);
      driftGain.connect(audioContext.destination);
      source.start();
      void audioContext.resume().catch(() => {});
    } catch {
      audioContext = null;
      driftGain = null;
    }
  };
  const syncAudio = (snapshot: ReturnType<GameSimulation['snapshot']>): void => {
    ambientAudio.volume = Math.min(1, snapshot.audio.ambientGain);
    engineAudio.volume = Math.min(1, snapshot.audio.engineGain);
    sirenAudio.volume = Math.min(1, snapshot.audio.sirenGain);
    if (driftGain && audioContext) {
      driftGain.gain.setTargetAtTime(snapshot.audio.driftGain, audioContext.currentTime, 0.03);
    }
  };
  const refresh = (): void => {
    const snapshot = simulation.snapshot();
    hud.update(snapshot);
    syncAudio(snapshot);
  };
  refresh();

  const advance = (frames: number): void => {
    simulation.advance(frames);
    refresh();
  };
  const setView = (name: ViewName): void => {
    simulation.setView(name);
    refresh();
  };

  window.__GAME_DEBUG__ = {
    snapshot: () => simulation.snapshot(),
    advance,
    setView,
  };

  window.addEventListener('keydown', (event) => {
    if (!isKeyCode(event.code)) return;
    startAudio();
    if (event.code === 'Space') event.preventDefault();
    simulation.keyDown(event.code);
  });
  window.addEventListener('keyup', (event) => {
    if (!isKeyCode(event.code)) return;
    simulation.keyUp(event.code);
  });
  window.addEventListener('blur', () => simulation.resetHeld());

  window.addEventListener('resize', () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    world.resize(window.innerWidth, window.innerHeight);
    world.render();
  });

  const replay = new URLSearchParams(window.location.search).get('gcaTest') === '1';
  world.setView('follow');
  world.render();

  if (!replay) {
    let previous = performance.now();
    let accumulator = 0;
    const frame = (now: number): void => {
      const delta = Math.min(0.1, (now - previous) / 1000);
      previous = now;
      accumulator += delta;
      let steps = 0;
      while (accumulator >= 1 / 60) {
        accumulator -= 1 / 60;
        steps += 1;
      }
      simulation.advance(steps);
      refresh();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }
}

void boot();
