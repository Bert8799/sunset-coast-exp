import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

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
}

interface ManifestData {
  models: ModelEntry[];
}

const FALLBACK_MODELS: ModelEntry[] = [
  { id: 'player', file: 'player.glb', path: '/models/player.glb', bounds: { width: 0.51, height: 1.75, length: 0.3, minY: 0 } },
  { id: 'car_sport', file: 'car_sport.glb', path: '/models/car_sport.glb', bounds: { width: 2.0, height: 1.29, length: 4.2, minY: 0 } },
  { id: 'car_sedan', file: 'car_sedan.glb', path: '/models/car_sedan.glb', bounds: { width: 1.93, height: 1.25, length: 4.5, minY: 0 } },
  { id: 'car_suv', file: 'car_suv.glb', path: '/models/car_suv.glb', bounds: { width: 2.31, height: 1.67, length: 4.6, minY: 0 } },
  { id: 'car_police', file: 'car_police.glb', path: '/models/car_police.glb', bounds: { width: 2.14, height: 1.49, length: 4.5, minY: 0 } },
  { id: 'bldg_house', file: 'bldg_house.glb', path: '/models/bldg_house.glb', bounds: { width: 5.55, height: 6.5, length: 5.53, minY: 0 } },
  { id: 'bldg_shop', file: 'bldg_shop.glb', path: '/models/bldg_shop.glb', bounds: { width: 7.26, height: 8.5, length: 7.23, minY: 0 } },
  { id: 'prop_palm', file: 'prop_palm.glb', path: '/models/prop_palm.glb', bounds: { width: 4.37, height: 6.0, length: 4.21, minY: 0 } },
  { id: 'prop_hydrant', file: 'prop_hydrant.glb', path: '/models/prop_hydrant.glb', bounds: { width: 0.6, height: 0.9, length: 0.47, minY: 0 } },
  { id: 'prop_crate', file: 'prop_crate.glb', path: '/models/prop_crate.glb', bounds: { width: 0.8, height: 0.8, length: 0.8, minY: 0 } },
];

function createSkyDome(): THREE.Mesh {
  const skyGeo = new THREE.SphereGeometry(220, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x4a4e69) },
      horizonColor: { value: new THREE.Color(0xff9e7d) },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      varying vec3 vWorldPos;
      void main() {
        float h = clamp(normalize(vWorldPos).y, 0.0, 1.0);
        vec3 col = mix(horizonColor, topColor, pow(h, 0.6));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  return new THREE.Mesh(skyGeo, skyMat);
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
  mesh.position.y = 0.015;
  return mesh;
}

function createForwardArrow(length: number): THREE.Group {
  const group = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });

  const shaftLen = Math.max(length * 0.72, 0.8);
  const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.04, shaftLen), mat);
  shaft.position.set(0, 0.025, shaftLen * 0.5);
  group.add(shaft);

  const head = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.48, 8), mat);
  head.rotation.x = Math.PI / 2;
  head.position.set(0, 0.04, shaftLen + 0.2);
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
  scene.add(createSkyDome());

  const hemiLight = new THREE.HemisphereLight(0xff9e7d, 0x4a4e69, 1.1);
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(0xffd166, 2.4);
  sunLight.position.set(-60, 35, -40);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.left = -50;
  sunLight.shadow.camera.right = 50;
  sunLight.shadow.camera.top = 50;
  sunLight.shadow.camera.bottom = -50;
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 180;
  sunLight.shadow.bias = -0.0001;
  sunLight.shadow.normalBias = 0.02;
  scene.add(sunLight);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(240, 240),
    new THREE.MeshStandardMaterial({ color: 0x3a3b47, roughness: 0.92, metalness: 0.0 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.002;
  ground.receiveShadow = true;
  scene.add(ground);

  const grid = new THREE.GridHelper(120, 120, 0xd9cdb6, 0x56596b);
  grid.position.y = 0.001;
  scene.add(grid);

  const camera = new THREE.PerspectiveCamera(
    55,
    window.innerWidth / window.innerHeight,
    0.1,
    400,
  );
  camera.position.set(0, 11, 28);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.target.set(0, 1.5, 0);
  controls.update();

  const models = await fetchManifest();
  const gaps = 2.6;
  const widths = models.map((m) => Math.max(m.bounds.width, 2.2));
  const totalSpan =
    widths.reduce((acc, w) => acc + w, 0) + Math.max(0, models.length - 1) * gaps;

  let cursorX = -totalSpan / 2;
  const loader = new GLTFLoader();

  models.forEach((entry, idx) => {
    const slotW = widths[idx] ?? 2.5;
    const xPos = cursorX + slotW / 2;
    cursorX += slotW + gaps;

    const holder = new THREE.Group();
    holder.position.set(xPos, 0, 0);
    scene.add(holder);

    const arrowStartZ = entry.bounds.length / 2 + 0.35;
    const arrow = createForwardArrow(Math.max(1.4, entry.bounds.length * 0.45));
    arrow.position.z = arrowStartZ;
    holder.add(arrow);

    const dimsText = `${entry.bounds.width.toFixed(2)}×${entry.bounds.height.toFixed(2)}×${entry.bounds.length.toFixed(2)}m`;
    const label = createLabelPlane(entry.file, dimsText);
    label.position.z = arrowStartZ + 2.4;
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
      },
      undefined,
      (err) => {
        console.warn(`Failed to load ${entry.path}, using wireframe fallback:`, err);
        holder.add(createFallbackWireframe(entry));
      },
    );
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  const animate = (): void => {
    requestAnimationFrame(animate);
    controls.update();
    renderer.render(scene, camera);
  };
  animate();
}

void initViewer();
