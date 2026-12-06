import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

type PresetId = 'showroom' | 'vehicles' | 'character';

interface CameraPreset {
  pos: [number, number, number];
  target: [number, number, number];
}

interface VehicleRig {
  root: THREE.Object3D;
  frontWheels: THREE.Object3D[];
  rearWheels: THREE.Object3D[];
}

declare global {
  interface Window {
    __viewerReady?: boolean;
    __setCameraPreset?: (name: PresetId) => void;
  }
}

const SUN_DIR = new THREE.Vector3(-0.45, 0.24, -0.86).normalize();

function createSkyDome(): THREE.Mesh {
  const skyGeo = new THREE.SphereGeometry(260, 48, 32);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x415274) },
      midColor: { value: new THREE.Color(0xc97b74) },
      horizonColor: { value: new THREE.Color(0xffb48a) },
      sunDir: { value: SUN_DIR },
      sunColor: { value: new THREE.Color(0xffe6a8) },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 horizonColor;
      uniform vec3 sunDir;
      uniform vec3 sunColor;
      varying vec3 vWorldDir;

      vec3 safeNormalize(vec3 v, vec3 fallback) {
        float lenSq = dot(v, v);
        return lenSq > 1e-8 ? v * inversesqrt(lenSq) : fallback;
      }

      void main() {
        vec3 d = safeNormalize(vWorldDir, vec3(0.0, 1.0, 0.0));
        float h = clamp(d.y, 0.0, 1.0);
        vec3 sky = mix(horizonColor, midColor, smoothstep(0.0, 0.28, h));
        sky = mix(sky, topColor, smoothstep(0.24, 0.85, h));

        float sunDot = max(dot(d, safeNormalize(sunDir, vec3(0.0, 1.0, 0.0))), 0.0);
        float halo = pow(max(sunDot, 1e-4), 10.0) * 0.45;
        float core = smoothstep(0.9965, 0.9985, sunDot);
        sky += sunColor * halo;
        sky = mix(sky, sunColor * 1.9, core);
        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
  return new THREE.Mesh(skyGeo, skyMat);
}

function loadPbrMaterial(
  texLoader: THREE.TextureLoader,
  folder: string,
  repeatX: number,
  repeatY: number,
  tintHex?: string,
  roughness = 0.9,
): THREE.MeshStandardMaterial {
  const loadMap = (suffix: string, srgb: boolean): THREE.Texture => {
    const tex = texLoader.load(`/textures/${folder}/${folder}_${suffix}_1k.jpg`);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };
  return new THREE.MeshStandardMaterial({
    map: loadMap('diff', true),
    roughnessMap: loadMap('rough', false),
    normalMap: loadMap('nor_gl', false),
    normalScale: new THREE.Vector2(0.75, 0.75),
    color: tintHex ? new THREE.Color(tintHex) : new THREE.Color(0xffffff),
    roughness,
    metalness: 0.04,
  });
}

function setupAudioButtons(): void {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('.audio-btn'));
  let activeAudio: HTMLAudioElement | null = null;
  let activeBtn: HTMLButtonElement | null = null;

  const stopActive = (): void => {
    if (activeAudio) {
      activeAudio.pause();
      activeAudio.currentTime = 0;
      activeAudio = null;
    }
    if (activeBtn) {
      const label = activeBtn.dataset.label ?? '';
      activeBtn.textContent = `▶ ${label}`;
      activeBtn.classList.remove('active');
      activeBtn = null;
    }
  };

  for (const btn of buttons) {
    const cleanLabel = (btn.textContent ?? '').trim().replace(/^[▶■]\s*/, '');
    btn.dataset.label = cleanLabel;

    btn.addEventListener('click', () => {
      const src = btn.dataset.audio;
      if (!src) return;
      if (activeBtn === btn) {
        stopActive();
        return;
      }
      stopActive();
      const audio = new Audio(src);
      audio.loop = btn.dataset.loop === 'true';
      audio.addEventListener('ended', () => {
        if (!audio.loop && activeBtn === btn) stopActive();
      });
      void audio.play().catch((err) => {
        console.warn(`Audio playback failed for ${src}:`, err);
        stopActive();
      });
      activeAudio = audio;
      activeBtn = btn;
      btn.textContent = `■ ${cleanLabel}`;
      btn.classList.add('active');
    });
  }
}

function enableShadows(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });
}

function attachVehicleWheels(root: THREE.Object3D): VehicleRig {
  const fl = root.getObjectByName('wheel_fl');
  const fr = root.getObjectByName('wheel_fr');
  const rl = root.getObjectByName('wheel_rl');
  const rr = root.getObjectByName('wheel_rr');
  const frontWheels = [fl, fr].filter((w): w is THREE.Object3D => Boolean(w));
  const rearWheels = [rl, rr].filter((w): w is THREE.Object3D => Boolean(w));
  for (const w of [...frontWheels, ...rearWheels]) {
    w.rotation.order = 'YXZ';
  }
  return { root, frontWheels, rearWheels };
}

async function initViewer(): Promise<void> {
  window.__viewerReady = false;
  setupAudioButtons();

  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  document.body.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0xffb48a, 0.0062);
  scene.add(createSkyDome());

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const rgbeLoader = new RGBELoader();
  try {
    const hdrTex = await rgbeLoader.loadAsync('/env/sunset.hdr');
    const envRT = pmrem.fromEquirectangular(hdrTex);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.88;
    hdrTex.dispose();
  } catch (err) {
    console.warn('Failed to load /env/sunset.hdr:', err);
  } finally {
    pmrem.dispose();
  }

  const hemiLight = new THREE.HemisphereLight(0xffbe98, 0x5c6278, 1.15);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xffd27d, 2.4);
  sunLight.position.set(-36, 24, -48);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.left = -36;
  sunLight.shadow.camera.right = 36;
  sunLight.shadow.camera.top = 36;
  sunLight.shadow.camera.bottom = -36;
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 160;
  sunLight.shadow.bias = -0.00015;
  sunLight.shadow.normalBias = 0.02;
  scene.add(sunLight);

  // Clean PBR showroom runway: asphalt_01 vehicle lane + cobblestone_01 pedestrian/prop deck
  const texLoader = new THREE.TextureLoader();
  const asphaltMat = loadPbrMaterial(texLoader, 'asphalt_01', 10, 2.5, undefined, 0.88);
  const cobbleMat = loadPbrMaterial(texLoader, 'cobblestone_01', 12, 3, '#efe7d8', 0.86);

  const asphaltRunway = new THREE.Mesh(new THREE.PlaneGeometry(52, 13), asphaltMat);
  asphaltRunway.rotation.x = -Math.PI / 2;
  asphaltRunway.position.set(0, 0, -2.5);
  asphaltRunway.receiveShadow = true;
  scene.add(asphaltRunway);

  const cobbleDeck = new THREE.Mesh(new THREE.BoxGeometry(52, 0.16, 10), cobbleMat);
  cobbleDeck.position.set(0, -0.08, 9.0);
  cobbleDeck.receiveShadow = true;
  scene.add(cobbleDeck);

  // Subtle dashed center stripe & stone curb separating runway and sidewalk
  const dashMat = new THREE.MeshStandardMaterial({ color: 0xffd166, roughness: 0.55 });
  for (let x = -22; x <= 22; x += 4.5) {
    const dash = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 0.16), dashMat);
    dash.rotation.x = -Math.PI / 2;
    dash.position.set(x, 0.005, -2.5);
    scene.add(dash);
  }
  const curb = new THREE.Mesh(
    new THREE.BoxGeometry(52, 0.22, 0.36),
    new THREE.MeshStandardMaterial({ color: 0xe4dccb, roughness: 0.78 }),
  );
  curb.position.set(0, 0.06, 4.0);
  curb.castShadow = true;
  curb.receiveShadow = true;
  scene.add(curb);

  const oceanFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(420, 420),
    new THREE.MeshStandardMaterial({ color: 0x2a6686, roughness: 0.35, metalness: 0.25 }),
  );
  oceanFloor.rotation.x = -Math.PI / 2;
  oceanFloor.position.set(0, -0.45, 0);
  scene.add(oceanFloor);

  const camera = new THREE.PerspectiveCamera(
    46,
    window.innerWidth / window.innerHeight,
    0.1,
    450,
  );
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;

  const renderTarget = new THREE.WebGLRenderTarget(
    window.innerWidth,
    window.innerHeight,
    { samples: 4, type: THREE.HalfFloatType },
  );
  const composer = new EffectComposer(renderer, renderTarget);
  composer.addPass(new RenderPass(scene, camera));
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth, window.innerHeight),
    0.42,
    0.38,
    0.88,
  );
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());

  const dracoLoader = new DRACOLoader();
  dracoLoader.setDecoderPath('/draco/');
  const gltfLoader = new GLTFLoader();
  gltfLoader.setDRACOLoader(dracoLoader);

  // Load 4 smooth vehicles angled cleanly along the asphalt runway
  const vehicleSpecs = [
    { path: '/models/car_sport.glb', x: -10.5, z: -2.5, yaw: Math.PI * 0.28 },
    { path: '/models/car_sedan.glb', x: -4.2, z: -2.5, yaw: Math.PI * 0.28 },
    { path: '/models/car_suv.glb', x: 2.1, z: -2.5, yaw: Math.PI * 0.28 },
    { path: '/models/car_police.glb', x: 8.6, z: -2.5, yaw: Math.PI * 0.28 },
  ];
  const loadedVehicles: VehicleRig[] = [];
  const vehicleGltfs = await Promise.all(vehicleSpecs.map((v) => gltfLoader.loadAsync(v.path)));
  vehicleGltfs.forEach((gltf, idx) => {
    const spec = vehicleSpecs[idx]!;
    const root = gltf.scene;
    root.position.set(spec.x, 0, spec.z);
    root.rotation.y = spec.yaw;
    enableShadows(root);
    scene.add(root);
    loadedVehicles.push(attachVehicleWheels(root));
  });

  // Load destructible props onto the cobblestone promenade
  const [hydrantGltf, crateGltf] = await Promise.all([
    gltfLoader.loadAsync('/models/prop_hydrant.glb'),
    gltfLoader.loadAsync('/models/prop_crate.glb'),
  ]);
  const hydrant = hydrantGltf.scene;
  hydrant.position.set(-7.5, 0, 6.2);
  enableShadows(hydrant);
  scene.add(hydrant);

  const crate = crateGltf.scene;
  crate.position.set(6.5, 0, 6.2);
  crate.rotation.y = 0.4;
  enableShadows(crate);
  scene.add(crate);

  // Load tattoo-free player.glb + SkeletonUtils.clone NPC on the cobblestone deck
  const playerGltf = await gltfLoader.loadAsync('/models/player.glb');
  const playerRoot = playerGltf.scene;
  playerRoot.position.set(-1.5, 0, 6.5);
  playerRoot.rotation.y = Math.PI * 0.16;
  enableShadows(playerRoot);
  scene.add(playerRoot);

  const playerMixer = new THREE.AnimationMixer(playerRoot);
  const playerActions = new Map<string, THREE.AnimationAction>();
  let activeAction: THREE.AnimationAction | null = null;
  for (const clip of playerGltf.animations) {
    playerActions.set(clip.name, playerMixer.clipAction(clip));
  }
  const initialAction = playerActions.get('Walk') ?? playerActions.get('Idle');
  if (initialAction) {
    initialAction.play();
    activeAction = initialAction;
  }

  const npcRoot = SkeletonUtils.clone(playerRoot);
  npcRoot.position.set(2.2, 0, 7.0);
  npcRoot.rotation.y = -Math.PI * 0.18;
  npcRoot.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const nextMats = mats.map((m) => {
        if (m instanceof THREE.MeshStandardMaterial && m.name.startsWith('Shirt')) {
          const cloned = m.clone();
          cloned.color.set('#38BDF8');
          return cloned;
        }
        return m;
      });
      obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
    }
  });
  scene.add(npcRoot);
  const npcMixer = new THREE.AnimationMixer(npcRoot);
  const npcIdle = playerGltf.animations.find((c) => c.name === 'Idle');
  if (npcIdle) npcMixer.clipAction(npcIdle).play();

  document.querySelectorAll<HTMLButtonElement>('.anim-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const clipName = btn.dataset.clip;
      if (!clipName) return;
      const next = playerActions.get(clipName);
      if (!next || next === activeAction) return;
      document.querySelectorAll('.anim-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      if (activeAction) activeAction.fadeOut(0.2);
      next.reset().fadeIn(0.2).play();
      activeAction = next;
    });
  });

  let spinEnabled = true;
  let steerMode: 'straight' | 'left' | 'right' = 'straight';
  const btnSpin = document.getElementById('btn-spin') as HTMLButtonElement | null;
  const btnSteer = document.getElementById('btn-steer') as HTMLButtonElement | null;
  btnSpin?.addEventListener('click', () => {
    spinEnabled = !spinEnabled;
    btnSpin.classList.toggle('active', spinEnabled);
    btnSpin.textContent = spinEnabled ? 'Wheels: Spin' : 'Wheels: Paused';
  });
  btnSteer?.addEventListener('click', () => {
    steerMode = steerMode === 'straight' ? 'left' : steerMode === 'left' ? 'right' : 'straight';
    const steerLabel = steerMode === 'straight' ? 'Straight' : steerMode === 'left' ? 'Left +26°' : 'Right -26°';
    btnSteer.classList.toggle('active', steerMode !== 'straight');
    btnSteer.textContent = `Steer: ${steerLabel}`;
    const targetYaw = steerMode === 'left' ? 0.45 : steerMode === 'right' ? -0.45 : 0.0;
    for (const rig of loadedVehicles) {
      for (const fw of rig.frontWheels) fw.rotation.y = targetYaw;
    }
  });

  const presets: Record<PresetId, CameraPreset> = {
    showroom: { pos: [-3.5, 4.4, 16.8], target: [-0.8, 1.15, 0.5] },
    vehicles: { pos: [-1.5, 3.1, 8.2], target: [-1.0, 0.85, -2.5] },
    character: { pos: [-0.4, 1.65, 10.6], target: [0.3, 1.0, 6.6] },
  };

  const applyPreset = (id: PresetId): void => {
    const preset = presets[id] ?? presets.showroom;
    camera.position.set(...preset.pos);
    controls.target.set(...preset.target);
    controls.update();
    document.querySelectorAll<HTMLButtonElement>('.cam-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === id);
    });
  };

  document.querySelectorAll<HTMLButtonElement>('.cam-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = (btn.dataset.preset as PresetId) ?? 'showroom';
      applyPreset(id);
    });
  });

  const urlPreset = new URLSearchParams(window.location.search).get('preset') as PresetId | null;
  applyPreset(urlPreset && urlPreset in presets ? urlPreset : 'showroom');
  window.__setCameraPreset = applyPreset;

  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
    composer.setSize(w, h);
    bloomPass.resolution.set(w, h);
  });

  const clock = new THREE.Clock();
  const animate = (): void => {
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);
    playerMixer.update(dt);
    npcMixer.update(dt);
    if (spinEnabled) {
      for (const rig of loadedVehicles) {
        for (const w of [...rig.frontWheels, ...rig.rearWheels]) {
          w.rotation.x += dt * 4.5;
        }
      }
    }
    controls.update();
    composer.render();
    window.__viewerReady = true;
  };
  animate();
}

void initViewer();
