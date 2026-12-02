import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

interface ModelEntry {
  id: string;
  file: string;
  path: string;
  bounds: {
    width: number;
    height: number;
    length: number;
    minY: number;
  };
  animations?: string[];
}

interface ManifestData {
  models: ModelEntry[];
}

const FALLBACK_MODELS: ModelEntry[] = [
  { id: 'player', file: 'player.glb', path: '/models/player.glb', bounds: { width: 0.5, height: 1.74, length: 0.34, minY: 0 }, animations: ['Idle', 'Walk', 'Run'] },
  { id: 'car_sport', file: 'car_sport.glb', path: '/models/car_sport.glb', bounds: { width: 2.0, height: 1.29, length: 4.2, minY: 0 } },
  { id: 'car_sedan', file: 'car_sedan.glb', path: '/models/car_sedan.glb', bounds: { width: 1.93, height: 1.25, length: 4.5, minY: 0 } },
  { id: 'car_suv', file: 'car_suv.glb', path: '/models/car_suv.glb', bounds: { width: 2.31, height: 1.67, length: 4.6, minY: 0 } },
  { id: 'car_police', file: 'car_police.glb', path: '/models/car_police.glb', bounds: { width: 2.14, height: 1.49, length: 4.5, minY: 0 } },
  { id: 'bldg_hotel', file: 'bldg_hotel.glb', path: '/models/bldg_hotel.glb', bounds: { width: 5.91, height: 15.0, length: 5.91, minY: 0 } },
  { id: 'bldg_apt', file: 'bldg_apt.glb', path: '/models/bldg_apt.glb', bounds: { width: 12.31, height: 10.0, length: 7.92, minY: 0 } },
  { id: 'bldg_shop', file: 'bldg_shop.glb', path: '/models/bldg_shop.glb', bounds: { width: 9.21, height: 6.5, length: 4.17, minY: 0 } },
  { id: 'bldg_villa', file: 'bldg_villa.glb', path: '/models/bldg_villa.glb', bounds: { width: 7.96, height: 5.5, length: 4.61, minY: 0 } },
  { id: 'prop_palm', file: 'prop_palm.glb', path: '/models/prop_palm.glb', bounds: { width: 4.37, height: 6.0, length: 4.21, minY: 0 } },
  { id: 'prop_hydrant', file: 'prop_hydrant.glb', path: '/models/prop_hydrant.glb', bounds: { width: 0.6, height: 0.9, length: 0.47, minY: 0 } },
  { id: 'prop_crate', file: 'prop_crate.glb', path: '/models/prop_crate.glb', bounds: { width: 0.8, height: 0.8, length: 0.8, minY: 0 } },
  { id: 'prop_umbrella', file: 'prop_umbrella.glb', path: '/models/prop_umbrella.glb', bounds: { width: 1.85, height: 2.4, length: 2.13, minY: 0 } },
  { id: 'prop_bench', file: 'prop_bench.glb', path: '/models/prop_bench.glb', bounds: { width: 1.9, height: 0.9, length: 0.69, minY: 0 } },
];

const SUN_DIR = new THREE.Vector3(-0.35, 0.22, -0.91).normalize();

function createSkyDome(forEnvBake = false): THREE.Mesh {
  const skyGeo = new THREE.SphereGeometry(260, 48, 32);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x4a4e69) },
      midColor: { value: new THREE.Color(0xc96b78) },
      horizonColor: { value: new THREE.Color(0xff9e7d) },
      sunDir: { value: SUN_DIR },
      sunColor: { value: new THREE.Color(0xffe5a3) },
      sunPeak: { value: forEnvBake ? 1.15 : 2.1 },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 horizonColor;
      uniform vec3 sunDir;
      uniform vec3 sunColor;
      uniform float sunPeak;
      varying vec3 vWorldDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        vec3 d = normalize(vWorldDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 sky = mix(horizonColor, midColor, smoothstep(0.0, 0.28, h));
        sky = mix(sky, topColor, smoothstep(0.24, 0.85, h));

        // Stylized layered twilight clouds
        if (d.y > 0.03) {
          vec2 uv = d.xz / (d.y + 0.25) * 1.4;
          float c = noise(uv * 2.2) * 0.65 + noise(uv * 4.5 + 3.1) * 0.35;
          float band = smoothstep(0.54, 0.78, c) * smoothstep(0.03, 0.16, d.y) * (1.0 - smoothstep(0.42, 0.85, d.y));
          vec3 cloudCol = mix(vec3(1.0, 0.72, 0.56), vec3(0.95, 0.82, 0.78), clamp(dot(d, sunDir) * 0.5 + 0.5, 0.0, 1.0));
          sky = mix(sky, cloudCol, band * 0.55);
        }

        // Glowing low sunset sun disc + warm halo
        float sunDot = max(dot(d, normalize(sunDir)), 0.0);
        float halo = pow(sunDot, 10.0) * 0.55;
        float core = smoothstep(0.9962, 0.9982, sunDot);
        sky += sunColor * halo * (sunPeak * 0.48);
        sky = mix(sky, sunColor * sunPeak, core);

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
  return new THREE.Mesh(skyGeo, skyMat);
}

function createAsphaltMaterial(): THREE.MeshStandardMaterial {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const ctx = colorCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rctx = roughCanvas.getContext('2d');

  if (ctx && rctx) {
    ctx.fillStyle = '#3A3B47';
    ctx.fillRect(0, 0, size, size);
    rctx.fillStyle = '#d8d8d8';
    rctx.fillRect(0, 0, size, size);

    // Subtle aggregate grain
    for (let i = 0; i < 9000; i++) {
      const x = (i * 73) % size;
      const y = ((i * 197) + Math.floor(i / 7)) % size;
      const shade = (i % 3 === 0) ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.07)';
      ctx.fillStyle = shade;
      ctx.fillRect(x, y, 2, 2);
      rctx.fillStyle = (i % 2 === 0) ? '#c8c8c8' : '#ebebeb';
      rctx.fillRect(x, y, 2, 2);
    }

    // Center dashed lane markings & crisp edge lines
    ctx.fillStyle = '#ffd166';
    ctx.fillRect(0, size * 0.5 - 4, size * 0.42, 8);
    ctx.fillRect(size * 0.55, size * 0.5 - 4, size * 0.42, 8);

    ctx.fillStyle = 'rgba(255, 244, 230, 0.65)';
    ctx.fillRect(0, 14, size, 6);
    ctx.fillRect(0, size - 20, size, 6);

    // Zebra crosswalk accent band at tile seam
    ctx.fillStyle = 'rgba(255, 244, 230, 0.55)';
    for (let y = 38; y < size - 48; y += 44) {
      ctx.fillRect(14, y, 26, 22);
    }
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(9, 1);

  const roughMap = new THREE.CanvasTexture(roughCanvas);
  roughMap.wrapS = THREE.RepeatWrapping;
  roughMap.wrapT = THREE.RepeatWrapping;
  roughMap.repeat.set(9, 1);

  return new THREE.MeshStandardMaterial({
    map,
    roughnessMap: roughMap,
    bumpMap: roughMap,
    bumpScale: 0.03,
    roughness: 0.88,
    metalness: 0.04,
  });
}

function createSidewalkMaterial(): THREE.MeshStandardMaterial {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const ctx = colorCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bctx = bumpCanvas.getContext('2d');

  if (ctx && bctx) {
    ctx.fillStyle = '#D9CDB6';
    ctx.fillRect(0, 0, size, size);
    bctx.fillStyle = '#e0e0e0';
    bctx.fillRect(0, 0, size, size);

    const step = 64;
    for (let gy = 0; gy < size; gy += step) {
      for (let gx = 0; gx < size; gx += step) {
        const delta = (((gx / step) + (gy / step)) % 2 === 0) ? 5 : -5;
        ctx.fillStyle = `rgb(${217 + delta}, ${205 + delta}, ${182 + delta})`;
        ctx.fillRect(gx + 2, gy + 2, step - 4, step - 4);
      }
    }

    ctx.strokeStyle = 'rgba(92, 82, 68, 0.28)';
    ctx.lineWidth = 3;
    bctx.strokeStyle = '#606060';
    bctx.lineWidth = 3;
    for (let p = 0; p <= size; p += step) {
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(size, p);
      ctx.stroke();

      bctx.beginPath();
      bctx.moveTo(p, 0);
      bctx.lineTo(p, size);
      bctx.stroke();
      bctx.beginPath();
      bctx.moveTo(0, p);
      bctx.lineTo(size, p);
      bctx.stroke();
    }
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(16, 4);

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(16, 4);

  return new THREE.MeshStandardMaterial({
    map,
    bumpMap,
    bumpScale: 0.025,
    roughness: 0.82,
    metalness: 0.02,
  });
}

function createOceanMesh(): { mesh: THREE.Mesh; uniforms: { uTime: { value: number } } } {
  const uniforms = {
    uTime: { value: 0 },
    uDeepColor: { value: new THREE.Color(0x1f5678) },
    uShallowColor: { value: new THREE.Color(0x2a6f97) },
    uSunColor: { value: new THREE.Color(0xffd166) },
    uSunDir: { value: SUN_DIR },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      uniform float uTime;
      varying vec3 vWorldPos;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 pos = position;
        pos.z += sin(pos.x * 0.22 + uTime * 1.6) * 0.08 + cos(pos.y * 0.35 + uTime * 1.2) * 0.06;
        vec4 worldPos = modelMatrix * vec4(pos, 1.0);
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSunColor;
      uniform vec3 uSunDir;
      varying vec3 vWorldPos;
      varying vec2 vUv;

      void main() {
        vec2 p = vWorldPos.xz;
        float w1 = sin(p.x * 0.45 + uTime * 1.5) * cos(p.y * 0.35 - uTime * 1.1);
        float w2 = sin(p.x * 0.9 - p.y * 0.65 + uTime * 2.1);
        vec3 normal = normalize(vec3((w1 + w2 * 0.5) * 0.14, 1.0, (w2 - w1 * 0.5) * 0.16));

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        vec3 halfVec = normalize(normalize(uSunDir) + viewDir);
        float spec = pow(max(dot(normal, halfVec), 0.0), 64.0);

        float shoreDist = clamp(vUv.y, 0.0, 1.0);
        vec3 waterCol = mix(uShallowColor, uDeepColor, smoothstep(0.0, 0.45, shoreDist));

        // Animated shoreline foam edge near seawall
        float foamWave = sin(p.x * 0.35 + uTime * 2.0) * 0.012;
        float foam = 1.0 - smoothstep(0.015 + foamWave, 0.055 + foamWave, shoreDist);
        waterCol = mix(waterCol, vec3(0.95, 0.96, 0.98), foam * 0.72);

        // Golden sunset specular glint
        waterCol += uSunColor * spec * 1.65;
        gl_FragColor = vec4(waterCol, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(240, 110, 48, 32), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(0, -0.35, -72);
  return { mesh, uniforms };
}

function createLabelPlane(title: string, subtitle: string): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = 'rgba(22, 24, 34, 0.88)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);

    ctx.fillStyle = '#fff4e6';
    ctx.font = 'bold 34px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, canvas.width / 2, 56);

    ctx.fillStyle = '#ffd166';
    ctx.font = '600 24px monospace';
    ctx.fillText(subtitle, canvas.width / 2, 112);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshBasicMaterial({ map: texture, transparent: true });
  const geo = new THREE.PlaneGeometry(3.2, 1.0);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.025;
  return mesh;
}

function createForwardArrow(length: number): THREE.Group {
  const group = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });

  const shaftLen = Math.max(length * 0.72, 0.8);
  const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.04, shaftLen), mat);
  shaft.position.set(0, 0.03, shaftLen * 0.5);
  group.add(shaft);

  const head = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.48, 8), mat);
  head.rotation.x = Math.PI / 2;
  head.position.set(0, 0.045, shaftLen + 0.2);
  group.add(head);

  return group;
}

function createFallbackWireframe(entry: ModelEntry): THREE.LineSegments {
  const { width, height, length } = entry.bounds;
  const box = new THREE.BoxGeometry(
    Math.max(width, 0.5),
    Math.max(height, 0.5),
    Math.max(length, 0.5),
  );
  const edges = new THREE.EdgesGeometry(box);
  const wire = new THREE.LineSegments(
    edges,
    new THREE.LineBasicMaterial({ color: 0xff2a5f }),
  );
  wire.position.y = Math.max(height, 0.5) / 2;
  return wire;
}

async function fetchManifest(): Promise<ModelEntry[]> {
  try {
    const res = await fetch('/models/manifest.json');
    if (!res.ok) return FALLBACK_MODELS;
    const data = (await res.json()) as ManifestData;
    return Array.isArray(data.models) && data.models.length > 0
      ? data.models
      : FALLBACK_MODELS;
  } catch {
    return FALLBACK_MODELS;
  }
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
      const label = activeBtn.dataset.label ?? activeBtn.textContent?.replace(/^[▶■]\s*/, '') ?? '';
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
        if (!audio.loop && activeBtn === btn) {
          stopActive();
        }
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

async function initViewer(): Promise<void> {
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
  scene.fog = new THREE.FogExp2(0xff9e7d, 0.0085);

  // Bake IBL environment map from procedural sunset sky dome
  const skyDome = createSkyDome(false);
  scene.add(skyDome);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(createSkyDome(true));
  const envRT = pmrem.fromScene(envScene, 0.04);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.72;
  pmrem.dispose();

  const hemiLight = new THREE.HemisphereLight(0xff9e7d, 0x4a4e69, 1.1);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xffd166, 2.4);
  sunLight.position.set(-45, 32, -55);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.left = -55;
  sunLight.shadow.camera.right = 55;
  sunLight.shadow.camera.top = 55;
  sunLight.shadow.camera.bottom = -55;
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 200;
  sunLight.shadow.bias = -0.0001;
  sunLight.shadow.normalBias = 0.02;
  scene.add(sunLight);

  // Tiled promenade sidewalk (back & front showcase deck) + asphalt road lane
  const sidewalkMat = createSidewalkMaterial();
  const promenade = new THREE.Mesh(new THREE.BoxGeometry(110, 0.16, 24), sidewalkMat);
  promenade.position.set(0, -0.08, -4.5);
  promenade.receiveShadow = true;
  scene.add(promenade);

  const roadMat = createAsphaltMaterial();
  const roadStrip = new THREE.Mesh(new THREE.PlaneGeometry(110, 12), roadMat);
  roadStrip.rotation.x = -Math.PI / 2;
  roadStrip.position.set(0, -0.002, 13.5);
  roadStrip.receiveShadow = true;
  scene.add(roadStrip);

  // Subtle seawall curb & animated sunset ocean strip behind promenade
  const curb = new THREE.Mesh(
    new THREE.BoxGeometry(110, 0.35, 0.6),
    new THREE.MeshStandardMaterial({ color: 0xe8dfd0, roughness: 0.78 }),
  );
  curb.position.set(0, 0.08, -16.8);
  curb.castShadow = true;
  curb.receiveShadow = true;
  scene.add(curb);

  const ocean = createOceanMesh();
  scene.add(ocean.mesh);

  const grid = new THREE.GridHelper(110, 110, 0xd9cdb6, 0x62667a);
  grid.position.set(0, 0.004, 3);
  (grid.material as THREE.Material).transparent = true;
  (grid.material as THREE.Material).opacity = 0.18;
  scene.add(grid);

  const camera = new THREE.PerspectiveCamera(
    52,
    window.innerWidth / window.innerHeight,
    0.1,
    400,
  );
  camera.position.set(6, 13, 36);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.target.set(0, 2.5, 0);
  controls.update();

  // Selective Bloom postprocessing pipeline with WebGL2 4x MSAA
  const renderTarget = new THREE.WebGLRenderTarget(
    window.innerWidth,
    window.innerHeight,
    { samples: 4, type: THREE.HalfFloatType },
  );
  const composer = new EffectComposer(renderer, renderTarget);
  composer.addPass(new RenderPass(scene, camera));
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth, window.innerHeight),
    0.45,
    0.4,
    0.85,
  );
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());

  const models = await fetchManifest();
  const frontRowIds = new Set([
    'player',
    'car_sport',
    'car_sedan',
    'car_suv',
    'car_police',
    'prop_umbrella',
    'prop_bench',
    'prop_hydrant',
    'prop_crate',
  ]);
  const frontModels = models.filter((m) => frontRowIds.has(m.id));
  const backModels = models.filter((m) => !frontRowIds.has(m.id));

  let playerMixer: THREE.AnimationMixer | null = null;
  const playerActions = new Map<string, THREE.AnimationAction>();
  let activePlayerAction: THREE.AnimationAction | null = null;

  const setPlayerClip = (clipName: string): void => {
    const next = playerActions.get(clipName);
    if (!next || next === activePlayerAction) return;
    if (activePlayerAction) {
      activePlayerAction.fadeOut(0.2);
    }
    next.reset().fadeIn(0.2).play();
    activePlayerAction = next;
  };

  document.querySelectorAll<HTMLButtonElement>('.anim-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const clip = btn.dataset.clip;
      if (!clip) return;
      document.querySelectorAll('.anim-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      setPlayerClip(clip);
    });
  });

  const loader = new GLTFLoader();

  const placeRow = (rowModels: ModelEntry[], zPos: number, gap: number): void => {
    const widths = rowModels.map((m) => Math.max(m.bounds.width, 2.2));
    const total =
      widths.reduce((acc, w) => acc + w, 0) + Math.max(0, rowModels.length - 1) * gap;
    let cursorX = -total / 2;

    rowModels.forEach((entry, idx) => {
      const slotW = widths[idx] ?? 2.5;
      const xPos = cursorX + slotW / 2;
      cursorX += slotW + gap;

      const holder = new THREE.Group();
      holder.position.set(xPos, 0, zPos);
      scene.add(holder);

      const arrowStartZ = entry.bounds.length / 2 + 0.3;
      const arrow = createForwardArrow(Math.max(1.2, entry.bounds.length * 0.42));
      arrow.position.z = arrowStartZ;
      holder.add(arrow);

      const dimsText = `${entry.bounds.width.toFixed(2)}×${entry.bounds.height.toFixed(2)}×${entry.bounds.length.toFixed(2)}m`;
      const label = createLabelPlane(entry.file, dimsText);
      label.position.z = arrowStartZ + 2.2;
      holder.add(label);

      loader.load(
        entry.path,
        (gltf) => {
          gltf.scene.traverse((child) => {
            if (child instanceof THREE.Mesh) {
              child.castShadow = true;
              child.receiveShadow = true;
            }
          });
          holder.add(gltf.scene);

          if (entry.id === 'player' && gltf.animations.length > 0) {
            playerMixer = new THREE.AnimationMixer(gltf.scene);
            for (const clip of gltf.animations) {
              playerActions.set(clip.name, playerMixer.clipAction(clip));
            }
            const defaultClip = playerActions.has('Walk')
              ? 'Walk'
              : gltf.animations[0]?.name ?? 'Idle';
            const action = playerActions.get(defaultClip);
            if (action) {
              action.play();
              activePlayerAction = action;
            }
          }
        },
        undefined,
        (err) => {
          console.warn(`Failed to load ${entry.path}, using wireframe fallback:`, err);
          holder.add(createFallbackWireframe(entry));
        },
      );
    });
  };

  placeRow(frontModels, 11.5, 2.4);
  placeRow(backModels, -6.5, 3.2);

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
    ocean.uniforms.uTime.value += dt;
    if (playerMixer) {
      playerMixer.update(dt);
    }
    controls.update();
    composer.render();
  };
  animate();
}

void initViewer();
