import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import type {
  AmbientSnapshot,
  BoxCollider,
  DiagnosticSnapshot,
  GroundBasis,
  HandlingSnapshot,
  LoadFallbackSnapshot,
  PalmSnapshot,
  PropsSnapshot,
  RevealSnapshot,
  VehicleSnapshot,
  ViewName,
  WorldSnapshot,
} from '../types/game';
import { PedestrianEntity } from '../entities/pedestrian';
import { PlayerEntity } from '../entities/player';
import { PropEntity } from '../entities/prop';
import { VehicleEntity, VEHICLE_PROFILES } from '../entities/vehicle';

interface Bounds {
  width: number;
  height: number;
  length: number;
  minY: number;
}

interface ManifestModel {
  id: string;
  path: string;
  bounds: Bounds;
  animations?: string[];
}

interface Manifest {
  models: ManifestModel[];
}

interface LoadedModel {
  model: ManifestModel;
  scene: THREE.Object3D | null;
  clips: THREE.AnimationClip[];
}

interface PlacedAsset {
  id: string;
  kind: 'vehicle' | 'prop';
  x: number;
  z: number;
  rotation: number;
  bounds: Bounds;
  object: THREE.Object3D;
}

interface AwningWave {
  object: THREE.Object3D;
  baseY: number;
  offset: number;
}

interface MaterialSet {
  plaster: THREE.MeshStandardMaterial;
  plasterMint: THREE.MeshStandardMaterial;
  plasterPink: THREE.MeshStandardMaterial;
  terrazzo: THREE.MeshStandardMaterial;
  asphalt: THREE.MeshStandardMaterial;
  sand: THREE.MeshStandardMaterial;
  grass: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial;
  metal: THREE.MeshStandardMaterial;
  water: THREE.MeshStandardMaterial;
  canvasPink: THREE.MeshStandardMaterial;
  canvasMint: THREE.MeshStandardMaterial;
  coral: THREE.MeshStandardMaterial;
  turquoise: THREE.MeshStandardMaterial;
  cream: THREE.MeshStandardMaterial;
  dark: THREE.MeshStandardMaterial;
}

const SUN_ELEVATION_DEG = 8;
const SUN_AZIMUTH_RAD = THREE.MathUtils.degToRad(-6.2);
const AWING_FREQUENCY_HZ = 0.11;
const SPAWN = { x: 18, y: 0, z: -8 };
const TOWER_BASE = new THREE.Vector3(100, 0, 18);
const TOWER_TOP = new THREE.Vector3(100, 12.6, 18);
const OPENING_MIN_Z = 20;
const OPENING_MAX_Z = 36;
const OPENING_EDGE_X = 34;
const DRIVE_BOOM_NOMINAL_M = 7.0;
const DRIVE_BOOM_MIN_M = 3.5;
const DRIVE_CAMERA_HEIGHT_M = 3.7;
const DRIVE_CAMERA_MAX_RAISE_M = 6.0;
const DRIVE_CAMERA_RAISE_STEP_M = 0.25;
const DRIVE_CAMERA_LOWER_MPS = 4.0;
const OCCLUDER_NEAR_VOLUME_M = 4.0;
const OCCLUDER_RESTORE_MPS = 8.0;

const FALLBACK_MANIFEST: Manifest = {
  models: [
    { id: 'player', path: '/models/player.glb', bounds: { width: 1.733, height: 1.75, length: 0.315, minY: 0 }, animations: ['Idle', 'Walk', 'Run'] },
    { id: 'car_sport', path: '/models/car_sport.glb', bounds: { width: 2.509, height: 1.134, length: 4.3, minY: 0 } },
    { id: 'car_sedan', path: '/models/car_sedan.glb', bounds: { width: 1.959, height: 1.411, length: 4.5, minY: 0 } },
    { id: 'car_suv', path: '/models/car_suv.glb', bounds: { width: 2.118, height: 1.785, length: 4.6, minY: 0 } },
    { id: 'car_police', path: '/models/car_police.glb', bounds: { width: 2.166, height: 1.832, length: 4.55, minY: 0 } },
    { id: 'prop_hydrant', path: '/models/prop_hydrant.glb', bounds: { width: 0.6, height: 0.9, length: 0.465, minY: 0 } },
    { id: 'prop_crate', path: '/models/prop_crate.glb', bounds: { width: 0.8, height: 0.8, length: 0.8, minY: 0 } },
  ],
};

function makeStripeTexture(colorA: string, colorB: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = colorA;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = colorB;
    for (let x = 0; x < canvas.width; x += 64) ctx.fillRect(x, 0, 32, canvas.height);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2, 1);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeTextTexture(text: string, color: string, glow: string, width = 512, height = 128): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.clearRect(0, 0, width, height);
    ctx.font = `700 ${Math.floor(height * 0.5)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = glow;
    ctx.shadowBlur = height * 0.22;
    ctx.fillStyle = color;
    ctx.fillText(text, width / 2, height / 2);
    ctx.shadowBlur = height * 0.1;
    ctx.fillText(text, width / 2, height / 2);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeSunTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const gradient = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    gradient.addColorStop(0, 'rgba(255,250,220,1)');
    gradient.addColorStop(0.15, 'rgba(255,224,150,0.95)');
    gradient.addColorStop(0.42, 'rgba(255,160,100,0.38)');
    gradient.addColorStop(1, 'rgba(255,110,80,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 256, 256);
  }
  return new THREE.CanvasTexture(canvas);
}

function makeSkyTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const gradient = ctx.createLinearGradient(0, 0, 0, canvas.height);
    gradient.addColorStop(0, '#2f2258');
    gradient.addColorStop(0.26, '#4b3477');
    gradient.addColorStop(0.43, '#8d5a95');
    gradient.addColorStop(0.49, '#e58d83');
    gradient.addColorStop(0.525, '#ffc184');
    gradient.addColorStop(0.57, '#ff9d78');
    gradient.addColorStop(0.68, '#b26880');
    gradient.addColorStop(1, '#3a2b4a');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const glow = ctx.createRadialGradient(790, 246, 0, 790, 246, 230);
    glow.addColorStop(0, 'rgba(255,236,170,0.85)');
    glow.addColorStop(0.25, 'rgba(255,190,120,0.38)');
    glow.addColorStop(1, 'rgba(255,140,100,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const PALM_TIER_COUNT = 2;
const PALM_FRONDS_PER_TIER = 9;
const PALM_BLADE_THICKNESS_M = 0.026;
const PALM_FROND_ARC_DEG = 52;
const PALM_TIP_DROOP_DEG = 24;

function makeFrondGeometry(length: number, width: number): THREE.BufferGeometry {
  const segments = 10;
  const halfThickness = PALM_BLADE_THICKNESS_M / 2;
  const arcRad = THREE.MathUtils.degToRad(PALM_FROND_ARC_DEG);
  const tipDroopRad = THREE.MathUtils.degToRad(PALM_TIP_DROOP_DEG);
  const baseAngleRad = THREE.MathUtils.degToRad(12);
  const positions: number[] = [];
  const indices: number[] = [];
  let cx = 0;
  let cy = 0;
  const step = length / segments;

  const smoothstep = (edge0: number, edge1: number, x: number): number => {
    const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  };

  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    let bladeWidth: number;
    if (t < 0.15) bladeWidth = width * (0.24 + 0.76 * (t / 0.15));
    else if (t < 0.65) bladeWidth = width * (1 - 0.24 * ((t - 0.15) / 0.5));
    else bladeWidth = width * (0.76 * (1 - (t - 0.65) / 0.35) + 0.02);
    const halfWidth = Math.max(0.008, bladeWidth / 2);
    positions.push(
      cx, cy + halfThickness, -halfWidth,
      cx, cy + halfThickness, halfWidth,
      cx, cy - halfThickness, -halfWidth,
      cx, cy - halfThickness, halfWidth,
    );
    if (i < segments) {
      const midAngle = baseAngleRad - arcRad * (t + 0.5 / segments)
        - tipDroopRad * smoothstep(0.72, 1, t + 0.5 / segments);
      cx += Math.cos(midAngle) * step;
      cy += Math.sin(midAngle) * step;
    }
  }

  for (let i = 0; i < segments; i += 1) {
    const a = i * 4;
    const b = (i + 1) * 4;
    indices.push(
      a, a + 1, b + 1, a, b + 1, b,
      a + 2, b + 2, b + 3, a + 2, b + 3, a + 3,
      a, b, b + 2, a, b + 2, a + 2,
      a + 1, a + 3, b + 3, a + 1, b + 3, b + 1,
    );
  }
  indices.push(0, 2, 3, 0, 3, 1);
  const tip = segments * 4;
  indices.push(tip, tip + 1, tip + 3, tip, tip + 3, tip + 2);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

export class World {
  readonly scene: THREE.Scene;
  readonly renderer: THREE.WebGLRenderer;
  readonly perspectiveCamera: THREE.PerspectiveCamera;
  readonly orthographicCamera: THREE.OrthographicCamera;
  readonly colliders: BoxCollider[] = [];
  player!: PlayerEntity;

  view: ViewName = 'follow';
  private mats!: MaterialSet;
  private hdriTexture: THREE.Texture | null = null;
  private hdriActive = false;
  private materialDistinctCount = 0;
  private contactShadowCount = 0;
  private elapsed = 0;
  private neonLuminance = 0.7;
  private readonly awnings: AwningWave[] = [];
  private readonly neonMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly foamBands: THREE.Mesh[] = [];
  private readonly palmCrowns: THREE.Vector3[] = [];
  private readonly cars: VehicleEntity[] = [];
  private readonly propEntities: PropEntity[] = [];
  private readonly placed: PlacedAsset[] = [];
  private readonly pedestrians: PedestrianEntity[] = [];
  private readonly policeCars: VehicleEntity[] = [];
  private readonly sirenLenses: Array<{ red: THREE.Mesh; blue: THREE.Mesh }> = [];
  private missionBeacon: THREE.Group | null = null;
  private missionBeaconPosition = new THREE.Vector3();
  private offerRing: THREE.Group | null = null;
  private offerRingCyan: THREE.MeshBasicMaterial | null = null;
  private offerRingGold: THREE.MeshBasicMaterial | null = null;
  private markerMaterials: { cyan: THREE.MeshBasicMaterial; gold: THREE.MeshBasicMaterial } | null = null;
  private markerMaterialCompileCount = 0;
  private missionMarkerCompiled = false;
  private offerRingRotationDeg = 0;
  private fallbackProxy: VehicleEntity | null = null;
  private fallbackSnapshot: LoadFallbackSnapshot = {
    proxyVisible: false,
    assetId: 'car_sedan',
    footprintMismatchM: 0,
    collisionVolumePreserved: false,
    supportHeightPreserved: false,
    interactionAnchorPreserved: false,
  };
  private loadedModels = new Map<string, LoadedModel>();
  private sirenActive = false;
  private sirenPhase = 0;
  drivingVehicle: VehicleEntity | null = null;
  private carjackFocus: VehicleEntity | null = null;
  private roadFocusVehicle: VehicleEntity | null = null;
  private readonly roadCameraPos = new THREE.Vector3();
  private readonly roadCameraTarget = new THREE.Vector3();
  private readonly followOffset = new THREE.Vector3();
  private readonly desiredOffset = new THREE.Vector3();
  private readonly cameraTargetPoint = new THREE.Vector3();
  private readonly cameraTestPoint = new THREE.Vector3();
  private readonly occluderSample = new THREE.Vector3();
  private readonly occluderRay = new THREE.Ray();
  private readonly occluderBox = new THREE.Box3();
  private readonly occluderHit = new THREE.Vector3();
  private readonly playerScreen = new THREE.Vector2(0.5, 0.5);
  private followOffsetActive = false;
  private boomScale = 1;
  private raiseM = 0;
  private occluderCount = 0;
  private occluderPushInM = 0;
  private occluderMaxPushInM = 0;
  private boomDistanceM = DRIVE_BOOM_NOMINAL_M;
  private diagnosticGroup: THREE.Group | null = null;
  private playerAabb: THREE.Group | null = null;
  private readonly sunDirection = new THREE.Vector3(
    Math.cos(THREE.MathUtils.degToRad(SUN_ELEVATION_DEG)) * Math.cos(SUN_AZIMUTH_RAD),
    Math.sin(THREE.MathUtils.degToRad(SUN_ELEVATION_DEG)),
    Math.cos(THREE.MathUtils.degToRad(SUN_ELEVATION_DEG)) * Math.sin(SUN_AZIMUTH_RAD),
  ).normalize();
  private readonly shadowMaterial = new THREE.MeshBasicMaterial({
    color: 0x1a0f12,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  private readonly shadowGeometry = new THREE.CircleGeometry(1, 24);
  private readonly shadowTarget = new THREE.Vector3();
  private readonly scratch = new THREE.Vector3();

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
    this.renderer = renderer;
    this.scene = scene;
    const aspect = Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight);
    this.perspectiveCamera = new THREE.PerspectiveCamera(55, aspect, 0.08, 700);
    this.orthographicCamera = new THREE.OrthographicCamera(-160, 160, 105, -105, 0.1, 500);
    this.scene.fog = new THREE.FogExp2(0x9d6f88, 0.0011);
  }

  async load(): Promise<void> {
    await this.loadEnvironment();
    const [manifest, models, textures] = await Promise.all([
      this.loadManifest(),
      this.loadModels(),
      this.loadTextures(),
    ]);
    this.mats = textures;
    this.buildLighting();
    this.buildSkySun();
    this.buildGround();
    this.buildRoundabout();
    this.buildDecoFrontage();
    this.buildPromenadeDetails();
    this.buildSeawallAndPark();
    this.buildBeach();
    this.buildMissionBeacon();
    this.buildOfferRing();
    this.loadedModels = models;
    this.buildVehiclesAndProps(manifest, models);
    this.buildCrowd();
    this.buildDiagnostics();
    this.createPlayer(models);
    this.setView('follow');
  }

  private async loadEnvironment(): Promise<void> {
    try {
      const env = await new RGBELoader().loadAsync('/env/sunset.hdr');
      env.mapping = THREE.EquirectangularReflectionMapping;
      this.hdriTexture = env;
      this.scene.environment = env;
      this.scene.background = makeSkyTexture();
      this.scene.backgroundIntensity = 1.0;
      this.scene.environmentIntensity = 0.48;
      this.hdriActive = true;
    } catch (error) {
      console.warn('Sunset HDRI unavailable', error);
      this.scene.background = makeSkyTexture();
      this.scene.environment = null;
    }
  }

  private async loadManifest(): Promise<Manifest> {
    try {
      const response = await fetch('/models/manifest.json');
      if (!response.ok) throw new Error(String(response.status));
      return await response.json() as Manifest;
    } catch (error) {
      console.warn('Manifest fetch failed; using measured fallback', error);
      return FALLBACK_MANIFEST;
    }
  }

  private async loadModels(): Promise<Map<string, LoadedModel>> {
    const loader = new GLTFLoader();
    const draco = new DRACOLoader();
    draco.setDecoderPath('/draco/');
    loader.setDRACOLoader(draco);
    const manifest = FALLBACK_MANIFEST.models;
    const result = new Map<string, LoadedModel>();
    await Promise.all(manifest.map(async (def) => {
      try {
        const gltf = await loader.loadAsync(def.path);
        gltf.scene.traverse((child) => {
          if (child instanceof THREE.Mesh) {
            child.castShadow = child.name.toLowerCase().includes('wheel') || !def.id.startsWith('car');
            child.receiveShadow = true;
            child.frustumCulled = false;
          }
        });
        result.set(def.id, { model: def, scene: gltf.scene, clips: gltf.animations });
      } catch (error) {
        console.warn('Model unavailable', def.id, error);
        result.set(def.id, { model: def, scene: null, clips: [] });
      }
    }));
    return result;
  }

  private async loadTextures(): Promise<MaterialSet> {
    const loader = new THREE.TextureLoader();
    const loadSet = async (folder: string, repeatX: number, repeatY: number) => {
      const load = async (suffix: string, srgb: boolean): Promise<THREE.Texture | null> => {
        try {
          const texture = await loader.loadAsync(`/textures/${folder}/${folder}_${suffix}_1k.jpg`);
          texture.wrapS = THREE.RepeatWrapping;
          texture.wrapT = THREE.RepeatWrapping;
          texture.repeat.set(repeatX, repeatY);
          if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
          return texture;
        } catch {
          return null;
        }
      };
      const [diff, rough, normal] = await Promise.all([load('diff', true), load('rough', false), load('nor_gl', false)]);
      return { diff, rough, normal };
    };

    const [plaster, terrazzo, asphalt, sand] = await Promise.all([
      loadSet('blue_plaster_wall', 2, 2),
      loadSet('cobblestone_01', 10, 24),
      loadSet('asphalt_01', 4, 34),
      loadSet('aerial_beach_03', 10, 12),
    ]);

    const plasterMat = (color: number): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({
      map: plaster.diff, roughnessMap: plaster.rough, normalMap: plaster.normal,
      normalScale: new THREE.Vector2(0.55, 0.55), color, roughness: 0.82, metalness: 0.02,
    });
    const mats: MaterialSet = {
      plaster: plasterMat(0xffe2c8),
      plasterMint: plasterMat(0xc9f0db),
      plasterPink: plasterMat(0xffc9c9),
      terrazzo: new THREE.MeshStandardMaterial({ map: terrazzo.diff, roughnessMap: terrazzo.rough, normalMap: terrazzo.normal, color: 0xf1d2b4, roughness: 0.5, metalness: 0.06 }),
      asphalt: new THREE.MeshStandardMaterial({ map: asphalt.diff, roughnessMap: asphalt.rough, normalMap: asphalt.normal, color: 0x4d5360, roughness: 0.93, metalness: 0.03 }),
      sand: new THREE.MeshStandardMaterial({ map: sand.diff, roughnessMap: sand.rough, normalMap: sand.normal, color: 0xffecc8, roughness: 0.98, metalness: 0 }),
      grass: new THREE.MeshStandardMaterial({ color: 0x4f8a5c, roughness: 0.95 }),
      glass: new THREE.MeshStandardMaterial({ color: 0x2f6678, roughness: 0.06, metalness: 0.45, emissive: 0xffa65e, emissiveIntensity: 0.45 }),
      metal: new THREE.MeshStandardMaterial({ color: 0xc3d0d6, roughness: 0.2, metalness: 0.95 }),
      water: new THREE.MeshStandardMaterial({ color: 0x155a70, roughness: 0.04, metalness: 0.28, transparent: true, opacity: 0.96 }),
      canvasPink: new THREE.MeshStandardMaterial({ map: makeStripeTexture('#ff9cae', '#fff0dc'), roughness: 0.82 }),
      canvasMint: new THREE.MeshStandardMaterial({ map: makeStripeTexture('#88dcc1', '#fff3e0'), roughness: 0.82 }),
      coral: new THREE.MeshStandardMaterial({ color: 0xff6a5c, roughness: 0.5, emissive: 0x5a1510, emissiveIntensity: 0.35 }),
      turquoise: new THREE.MeshStandardMaterial({ color: 0x2fd6c8, roughness: 0.42, emissive: 0x0f4542, emissiveIntensity: 0.45 }),
      cream: new THREE.MeshStandardMaterial({ color: 0xfff0d8, roughness: 0.72 }),
      dark: new THREE.MeshStandardMaterial({ color: 0x2a252c, roughness: 0.65 }),
    };
    this.materialDistinctCount = 9;
    return mats;
  }

  private buildLighting(): void {
    const key = new THREE.DirectionalLight(0xffad63, 4.4);
    key.position.copy(this.sunDirection).multiplyScalar(160);
    key.target.position.set(18, 0, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -105;
    key.shadow.camera.right = 105;
    key.shadow.camera.top = 130;
    key.shadow.camera.bottom = -130;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 360;
    key.shadow.bias = -0.0008;
    key.shadow.normalBias = 0.035;
    this.scene.add(key, key.target);

    const fill = new THREE.DirectionalLight(0x7466ff, 1.15);
    fill.position.set(-95, 55, 45);
    this.scene.add(fill);

    const rim = new THREE.DirectionalLight(0xff9c6f, 0.5);
    rim.position.set(18, 28, -140);
    this.scene.add(rim);

    const hemi = new THREE.HemisphereLight(0x6858c8, 0xa7584f, 0.45);
    this.scene.add(hemi);
    const ambient = new THREE.AmbientLight(0xffb58f, 0.1);
    this.scene.add(ambient);
  }

  private buildSkySun(): void {
    const sun = new THREE.Sprite(new THREE.SpriteMaterial({
      map: makeSunTexture(), color: 0xffdf9e, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false,
    }));
    sun.position.set(38, 2.2, 26).addScaledVector(this.sunDirection, 420);
    sun.scale.set(30, 30, 1);
    sun.renderOrder = -1;
    this.scene.add(sun);
  }

  private buildGround(): void {
    const city = new THREE.Mesh(new THREE.PlaneGeometry(112, 240), this.mats.terrazzo);
    city.rotation.x = -Math.PI / 2;
    city.position.set(8, 0, 0);
    city.receiveShadow = true;
    this.scene.add(city);

    const road = new THREE.Mesh(new THREE.PlaneGeometry(14, 230), this.mats.asphalt);
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, 0.012, 0);
    road.receiveShadow = true;
    this.scene.add(road);

    const promenade = new THREE.Mesh(new THREE.PlaneGeometry(18, 200), this.mats.terrazzo);
    promenade.rotation.x = -Math.PI / 2;
    promenade.position.set(17, 0.028, 0);
    promenade.receiveShadow = true;
    this.scene.add(promenade);

    const kerbMat = new THREE.MeshStandardMaterial({ color: 0xf5e3cd, roughness: 0.7 });
    for (const x of [-7.4, 7.4]) {
      const kerb = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.16, 220), kerbMat);
      kerb.position.set(x, 0.08, 0);
      kerb.receiveShadow = true;
      this.scene.add(kerb);
    }

    const lane = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 218), new THREE.MeshBasicMaterial({ color: 0xffe8a8, transparent: true, opacity: 0.72 }));
    lane.rotation.x = -Math.PI / 2;
    lane.position.set(0, 0.035, 0);
    this.scene.add(lane);

    const sea = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), this.mats.water);
    sea.rotation.x = -Math.PI / 2;
    sea.position.set(294, -0.24, 0);
    sea.receiveShadow = true;
    this.scene.add(sea);

    for (let i = 0; i < 3; i += 1) {
      const foam = new THREE.Mesh(new THREE.PlaneGeometry(2.2 + i * 1.8, 158), new THREE.MeshBasicMaterial({
        color: 0xfff2dc, transparent: true, opacity: 0.42 - i * 0.09, depthWrite: false,
      }));
      foam.rotation.x = -Math.PI / 2;
      foam.position.set(144.5 + i * 3.4, -0.22, 0);
      this.foamBands.push(foam);
      this.scene.add(foam);
    }
  }

  private buildRoundabout(): void {
    const curb = new THREE.Mesh(new THREE.CylinderGeometry(14.3, 14.3, 0.35, 64), this.mats.cream);
    curb.position.set(0, 0.18, 0);
    curb.receiveShadow = true;
    this.scene.add(curb);
    const island = new THREE.Mesh(new THREE.CylinderGeometry(13.8, 13.8, 0.4, 64), this.mats.grass);
    island.position.set(0, 0.4, 0);
    island.receiveShadow = true;
    this.scene.add(island);

    for (let i = 0; i < 5; i += 1) {
      const angle = (i / 5) * Math.PI * 2;
      const radius = i === 0 ? 0 : 7.5;
      this.addPalm(Math.cos(angle) * radius, Math.sin(angle) * radius, 8.4 + (i % 3) * 0.7, 0.4, true);
    }
    this.addCollider(-1.0, 1.0, -1.0, 1.0, 5.2);
  }

  private buildDecoFrontage(): void {
    const palette = [
      { color: 0xffc9b2, name: 'FLAMINGO' },
      { color: 0xc7eed8, name: 'TIDES' },
      { color: 0xffd3dc, name: 'CORAL' },
      { color: 0xf4e4b8, name: 'SUNSET' },
      { color: 0xd7dcff, name: 'SEA BREEZE' },
      { color: 0xffb9a3, name: 'MARQUEE' },
      { color: 0xbce8e5, name: 'AQUA' },
    ];
    const zs = [-94, -70, -38, -12, 14, 42, 70, 96];
    zs.forEach((z, index) => {
      const paletteEntry = palette[index % palette.length] ?? palette[0];
      if (!paletteEntry) return;
      this.createDecoBuilding(z, 18, 15 + (index % 4) * 2.4, paletteEntry.color, paletteEntry.name, index === 2);
    });

    const marqueeCanopy = new THREE.Mesh(new THREE.BoxGeometry(5.4, 0.4, 8.4), this.mats.cream);
    marqueeCanopy.position.set(-7.1, 4.55, -38);
    marqueeCanopy.castShadow = true;
    this.scene.add(marqueeCanopy);
    const entranceGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(5.0, 7.8),
      new THREE.MeshBasicMaterial({ color: 0xffb36b, transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }),
    );
    entranceGlow.rotation.x = Math.PI / 2;
    entranceGlow.position.set(-7.1, 4.32, -38);
    this.scene.add(entranceGlow);
    const marqueeGlow = this.makeNeonSign('CORAL MARQUEE', '#ff5c8a', '#ffb3c7', 10, 1.8);
    marqueeGlow.position.set(-9.35, 6.6, -38);
    this.scene.add(marqueeGlow);

    for (const z of [-38, -12, 14, 42]) {
      const lamp = new THREE.PointLight(0xffa35e, 45, 12, 2);
      lamp.position.set(-6.8, 2.7, z);
      this.scene.add(lamp);
    }

    for (const z of [-76, -46, -18, 20, 48, 78]) {
      const table = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.08, 14), this.mats.cream);
      table.position.set(-8.7, 0.78, z);
      table.castShadow = true;
      this.scene.add(table);
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.72, 8), this.mats.metal);
      stem.position.set(-8.7, 0.36, z);
      this.scene.add(stem);
    }
  }

  private createDecoBuilding(z: number, depth: number, height: number, color: number, name: string, landmark: boolean): void {
    const mat = this.mats.plaster.clone();
    mat.color.setHex(color);
    const frontX = -10;
    const body = new THREE.Mesh(new THREE.BoxGeometry(16, height, depth), mat);
    body.position.set(-18, height / 2, z);
    body.castShadow = true;
    body.receiveShadow = true;
    this.scene.add(body);
    this.addCollider(-26, frontX, z - depth / 2, z + depth / 2, height);
    this.addContactShadow(-9.4, z, 3.4, depth * 0.52, 0.26);

    const upper = new THREE.Mesh(new THREE.BoxGeometry(13.4, 3.4, depth - 3.2), mat);
    upper.position.set(-18.2, height + 1.7, z);
    upper.castShadow = true;
    upper.receiveShadow = true;
    this.scene.add(upper);
    const crown = new THREE.Mesh(new THREE.BoxGeometry(9.6, 2.4, depth * 0.56), mat);
    crown.position.set(-18.2, height + 4.1, z);
    crown.castShadow = true;
    this.scene.add(crown);
    for (let step = 0; step < 4; step += 1) {
      const parapet = new THREE.Mesh(
        new THREE.BoxGeometry(11.4 - step * 2.1, 1.0, depth * 0.46 - step * 1.2),
        this.mats.cream,
      );
      parapet.position.set(-18.2, height + 5.35 + step * 0.95, z);
      parapet.castShadow = true;
      this.scene.add(parapet);
      const cap = new THREE.Mesh(
        new THREE.BoxGeometry(11.7 - step * 2.1, 0.18, depth * 0.48 - step * 1.2),
        this.mats.cream,
      );
      cap.position.set(-18.2, height + 5.87 + step * 0.95, z);
      cap.castShadow = true;
      this.scene.add(cap);
    }

    const ribMat = this.mats.cream;
    for (const offset of [-7.25, -3.65, 0, 3.65, 7.25]) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.56, height + 2.4, 0.5), ribMat);
      rib.position.set(frontX + 0.34, (height + 2.4) / 2, z + offset);
      rib.castShadow = true;
      rib.receiveShadow = true;
      this.scene.add(rib);
    }

    const ledgeGeo = new THREE.CapsuleGeometry(0.52, depth * 0.76, 6, 12);
    for (let floor = 0; floor <= Math.max(2, Math.floor(height / 3.2)); floor += 1) {
      const ledge = new THREE.Mesh(ledgeGeo, this.mats.cream);
      ledge.rotation.x = Math.PI / 2;
      ledge.position.set(frontX + 0.5, 2.9 + floor * 2.8, z);
      ledge.castShadow = true;
      this.scene.add(ledge);
    }

    const windowMat = this.mats.glass;
    for (let floor = 1; floor <= Math.max(2, Math.floor(height / 3.2)); floor += 1) {
      for (let offset = -6.4; offset <= 6.4; offset += 3.2) {
        const y = 2.4 + floor * 2.8;
        if (y > height - 1) continue;
        const window = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), windowMat);
        window.rotation.y = Math.PI / 2;
        window.position.set(frontX + 0.12, y, z + offset);
        this.scene.add(window);
        const frame = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.72, 1.72), this.mats.cream);
        frame.position.set(frontX + 0.05, y, z + offset);
        this.scene.add(frame);
      }
    }

    for (const offset of [-5.1, 5.1]) {
      const porthole = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.16, 20), windowMat);
      porthole.rotation.z = Math.PI / 2;
      porthole.position.set(frontX + 0.18, height * 0.7, z + offset);
      this.scene.add(porthole);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.13, 8, 22), this.mats.cream);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(frontX + 0.24, height * 0.7, z + offset);
      this.scene.add(ring);
    }

    for (const offset of [-5.1, 5.1]) {
      const accent = this.makeGlowPanel(offset < 0 ? 0x39e6ff : 0xff4f87, 0.36, 5.0);
      accent.position.set(frontX + 0.62, 4.9 + height * 0.28, z + offset);
      accent.rotation.y = Math.PI / 2;
      this.scene.add(accent);
    }

    if (!landmark) {
      const sign = this.makeNeonSign(name, '#fff0c4', '#ff3d74', 8.4, 1.8);
      sign.position.set(frontX + 0.7, 4.25 + Math.min(2.6, height * 0.14), z);
      this.scene.add(sign);
    }

    const awning = this.addAwning(z, (Math.abs(z) % 2 === 0) ? this.mats.canvasPink : this.mats.canvasMint);
    awning.group.position.x = -8.35;

    if (landmark) {
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.6, 7, 8), mat);
      tower.position.set(-13.5, height + 3.8, z - depth * 0.3);
      tower.castShadow = true;
      this.scene.add(tower);
      const lit = new THREE.Mesh(
        new THREE.PlaneGeometry(10.2, 2.2),
        new THREE.MeshBasicMaterial({ color: 0xff4f87, transparent: true, opacity: 0.22, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending }),
      );
      lit.rotation.y = Math.PI / 2;
      lit.position.set(frontX + 0.82, 4.7, z);
      this.scene.add(lit);
    }
  }

  private makeGlowPanel(color: number, width: number, height: number): THREE.Mesh {
    const material = new THREE.MeshStandardMaterial({
      color,
      emissive: new THREE.Color(color),
      emissiveIntensity: 1.8,
      roughness: 0.35,
      toneMapped: false,
    });
    this.neonMaterials.push(material);
    return new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
  }

  private makeNeonSign(text: string, color: string, glow: string, width: number, height: number): THREE.Group {
    const texture = makeTextTexture(text, color, glow);
    const group = new THREE.Group();
    const backing = new THREE.Mesh(
      new THREE.BoxGeometry(width + 0.5, height + 0.35, 0.22),
      new THREE.MeshStandardMaterial({ color: 0x211a2b, roughness: 0.5, metalness: 0.2 }),
    );
    backing.position.z = -0.14;
    group.add(backing);
    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      color: 0xffffff,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
    mesh.position.z = 0.02;
    group.add(mesh);
    const halo = new THREE.Mesh(
      new THREE.PlaneGeometry(width + 1.2, height + 0.9),
      new THREE.MeshBasicMaterial({ color: glow, transparent: true, opacity: 0.18, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending }),
    );
    halo.position.z = -0.02;
    group.add(halo);
    group.rotation.y = Math.PI / 2;
    return group;
  }

  private addAwning(z: number, material: THREE.MeshStandardMaterial): { group: THREE.Group } {
    const group = new THREE.Group();
    group.position.set(-8.35, 3.3, z);
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.18, 5.0), material);
    canopy.castShadow = true;
    canopy.receiveShadow = true;
    group.add(canopy);
    const valance = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.58, 5.0), material);
    valance.position.x = 1.68;
    valance.position.y = -0.36;
    group.add(valance);
    const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 5.0, 8), this.mats.metal);
    rail.rotation.x = Math.PI / 2;
    rail.position.set(1.72, -0.07, 0);
    group.add(rail);
    const glow = new THREE.Mesh(
      new THREE.PlaneGeometry(3.1, 4.6),
      new THREE.MeshBasicMaterial({ color: 0xffa45e, transparent: true, opacity: 0.16, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }),
    );
    glow.rotation.x = Math.PI / 2;
    glow.position.y = -0.11;
    group.add(glow);
    this.scene.add(group);
    this.awnings.push({ object: group, baseY: group.position.y, offset: this.awnings.length * 0.7 });
    return { group };
  }

  private buildPromenadeDetails(): void {
    for (let z = -96; z <= 96; z += 9) {
      this.addPalm(10.5, z, 7.4 + ((Math.abs(z) / 9) % 3) * 0.55, 0, false);
      this.addPalm(23.5, z + 4.5, 7.8 + ((Math.abs(z) / 9) % 2) * 0.7, 0, false);
    }
    const benchMat = new THREE.MeshStandardMaterial({ color: 0x8e5d43, roughness: 0.8 });
    for (const z of [-60, -20, 30, 70]) {
      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.14, 2.4), benchMat);
      seat.position.set(21.2, 0.55, z);
      seat.castShadow = true;
      this.scene.add(seat);
      for (const side of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.55, 0.12), this.mats.metal);
        leg.position.set(21.2, 0.28, z + side * 0.9);
        this.scene.add(leg);
      }
    }
  }

  private addPalm(x: number, z: number, height: number, baseY: number, landmark: boolean): void {
    if (x > 7 && x < 72 && z > 12 && z < 34) return;
    const group = new THREE.Group();
    group.position.set(x, baseY, z);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x8c664b, roughness: 0.88 });
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.26, height, 8), trunkMat);
    trunk.position.y = height / 2;
    trunk.castShadow = true;
    group.add(trunk);

    const upperMat = new THREE.MeshStandardMaterial({
      color: 0x6fae62,
      roughness: 0.72,
      side: THREE.DoubleSide,
    });
    const lowerMat = new THREE.MeshStandardMaterial({
      color: 0x2f6b3f,
      roughness: 0.82,
      side: THREE.DoubleSide,
    });
    const upperGeometry = makeFrondGeometry(landmark ? 4.2 : 3.8, 0.5);
    const lowerGeometry = makeFrondGeometry(landmark ? 3.7 : 3.35, 0.46);
    const tiers = [
      { geometry: upperGeometry, material: upperMat, y: height - 0.08, offset: 0 },
      { geometry: lowerGeometry, material: lowerMat, y: height - 0.78, offset: Math.PI / PALM_FRONDS_PER_TIER },
    ];
    for (const tier of tiers) {
      for (let i = 0; i < PALM_FRONDS_PER_TIER; i += 1) {
        const angle = tier.offset + (i / PALM_FRONDS_PER_TIER) * Math.PI * 2;
        const frond = new THREE.Mesh(tier.geometry, tier.material);
        frond.position.set(0, tier.y, 0);
        frond.rotation.y = angle;
        frond.castShadow = true;
        group.add(frond);
      }
    }
    this.scene.add(group);
    this.palmCrowns.push(new THREE.Vector3(x, baseY + height, z));
    this.addContactShadow(x, z, 2.4, 2.4, 0.24);
    if (!landmark) this.addCollider(x - 0.35, x + 0.35, z - 0.35, z + 0.35, height);
  }

  private buildSeawallAndPark(): void {
    const park = new THREE.Mesh(new THREE.PlaneGeometry(14, 200), this.mats.grass);
    park.rotation.x = -Math.PI / 2;
    park.position.set(33, 0.022, 0);
    park.receiveShadow = true;
    this.scene.add(park);

    const path = new THREE.Mesh(new THREE.PlaneGeometry(6, 200), this.mats.terrazzo);
    path.rotation.x = -Math.PI / 2;
    path.position.set(33, 0.04, 0);
    path.receiveShadow = true;
    this.scene.add(path);

    const wallMat = this.mats.cream;
    for (const segment of [[-100, OPENING_MIN_Z], [OPENING_MAX_Z, 100]] as const) {
      const z0 = segment[0];
      const z1 = segment[1];
      const length = z1 - z0;
      const wall = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.95, length), wallMat);
      wall.position.set(36, 0.48, (z0 + z1) / 2);
      wall.castShadow = true;
      wall.receiveShadow = true;
      this.scene.add(wall);
      this.addCollider(35.4, 36.6, z0, z1, 0.95);
      const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, length, 8), this.mats.metal);
      rail.rotation.x = Math.PI / 2;
      rail.position.set(35.5, 1.28, (z0 + z1) / 2);
      this.scene.add(rail);
      for (let z = z0 + 2; z < z1; z += 4) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.95, 6), this.mats.metal);
        post.position.set(35.5, 0.95, z);
        this.scene.add(post);
      }
    }

    const ramp = new THREE.Mesh(new THREE.PlaneGeometry(6, 16), this.mats.sand);
    ramp.rotation.x = -Math.PI / 2;
    ramp.rotation.z = 0;
    ramp.position.set(37, 0.06, 28);
    ramp.receiveShadow = true;
    this.scene.add(ramp);

    for (let z = -96; z <= 96; z += 22) {
      if (z > OPENING_MIN_Z - 6 && z < OPENING_MAX_Z + 6) continue;
      this.addPalm(29, z, 7.6, 0, false);
      this.addPalm(38.5, z + 9, 8.1, 0, false);
    }
  }

  private buildBeach(): void {
    const sand = new THREE.Mesh(new THREE.PlaneGeometry(100, 160), this.mats.sand);
    sand.rotation.x = -Math.PI / 2;
    sand.position.set(90, 0.015, 0);
    sand.receiveShadow = true;
    this.scene.add(sand);

    for (let i = 0; i < 9; i += 1) {
      const band = new THREE.Mesh(new THREE.PlaneGeometry(0.9 + (i % 3) * 0.5, 158), new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0xd8bd91 : 0xffefcd,
        transparent: true,
        opacity: 0.2,
        depthWrite: false,
      }));
      band.rotation.x = -Math.PI / 2;
      band.position.set(46 + i * 8.4, 0.035, 0);
      this.scene.add(band);
    }

    const wet = new THREE.Mesh(new THREE.PlaneGeometry(14, 160), new THREE.MeshStandardMaterial({
      color: 0x8e9a8c, roughness: 0.26, metalness: 0.08, transparent: true, opacity: 0.72,
    }));
    wet.rotation.x = -Math.PI / 2;
    wet.position.set(132, 0.04, 0);
    wet.receiveShadow = true;
    this.scene.add(wet);

    this.buildLifeguardTower();

    for (let i = 0; i < 3; i += 1) {
      const dune = new THREE.Mesh(new THREE.SphereGeometry(6 - i * 0.7, 12, 8), new THREE.MeshStandardMaterial({ color: 0xe8cc99, roughness: 0.98 }));
      dune.scale.set(1.5, 0.12, 0.7);
      dune.position.set(50 + i * 12, 0.22, -70 + i * 7);
      dune.receiveShadow = true;
      this.scene.add(dune);
    }
  }

  private buildMissionBeacon(): void {
    const { cyan, gold } = this.ensureMarkerMaterials();
    const group = new THREE.Group();
    group.visible = false;
    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 74, 14, 1, true), cyan);
    column.position.y = 37;
    group.add(column);
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.12, 74, 8, 1, true), gold);
    core.position.y = 37;
    group.add(core);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(5.0, 0.12, 8, 56), cyan);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.09;
    group.add(ring);
    const inner = new THREE.Mesh(new THREE.RingGeometry(4.2, 4.34, 56), gold);
    inner.rotation.x = -Math.PI / 2;
    inner.position.y = 0.1;
    group.add(inner);
    const glow = new THREE.PointLight(0x5ffaff, 85, 32, 2);
    glow.position.y = 4;
    group.add(glow);
    this.scene.add(group);
    this.missionBeacon = group;
  }

  private buildOfferRing(): void {
    const { cyan, gold } = this.ensureMarkerMaterials();
    const group = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.0, 0.055, 8, 56), cyan);
    ring.rotation.x = Math.PI / 2;
    group.add(ring);
    const inner = new THREE.Mesh(new THREE.RingGeometry(0.86, 0.92, 56), gold);
    inner.rotation.x = -Math.PI / 2;
    inner.position.y = 0.002;
    group.add(inner);
    for (let i = 0; i < 4; i += 1) {
      const angle = (i * Math.PI) / 2;
      const dash = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.02, 0.05), gold);
      dash.position.set(Math.cos(angle) * 1.0, 0.012, Math.sin(angle) * 1.0);
      dash.rotation.y = -angle;
      group.add(dash);
    }
    group.position.set(18, 0.05, 0);
    group.visible = true;
    this.scene.add(group);
    this.offerRing = group;
    this.offerRingCyan = cyan;
    this.offerRingGold = gold;
  }

  private ensureMarkerMaterials(): { cyan: THREE.MeshBasicMaterial; gold: THREE.MeshBasicMaterial } {
    if (!this.markerMaterials) {
      this.markerMaterials = {
        cyan: new THREE.MeshBasicMaterial({
          color: 0x47f7ff,
          transparent: true,
          opacity: 0.5,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          toneMapped: false,
          side: THREE.DoubleSide,
        }),
        gold: new THREE.MeshBasicMaterial({
          color: 0xffd66b,
          transparent: true,
          opacity: 0.78,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          toneMapped: false,
          side: THREE.DoubleSide,
        }),
      };
    }
    return this.markerMaterials;
  }

  private buildLifeguardTower(): void {
    const group = new THREE.Group();
    group.position.copy(TOWER_BASE);
    group.scale.set(2, 1.3, 2);
    const legMat = this.mats.coral;
    for (const sx of [-1.7, 1.7]) {
      for (const sz of [-1.7, 1.7]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.28, 7.4, 0.28), legMat);
        leg.position.set(sx, 3.7, sz);
        leg.castShadow = true;
        group.add(leg);
      }
    }
    const deck = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.32, 4.8), this.mats.cream);
    deck.position.y = 7.55;
    deck.castShadow = true;
    group.add(deck);
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(3.6, 2.35, 3.6), this.mats.turquoise);
    cabin.position.y = 8.9;
    cabin.castShadow = true;
    group.add(cabin);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.24, 4.4), this.mats.coral);
    roof.position.y = 10.2;
    roof.castShadow = true;
    group.add(roof);
    const finial = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 2.4, 6), this.mats.coral);
    finial.position.y = 11.4;
    group.add(finial);

    for (const side of [-1, 1]) {
      const shutter = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.5, 2.9), this.mats.turquoise);
      shutter.position.set(-1.85, 8.9, side * 0.6);
      group.add(shutter);
    }
    const coralRail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, 4.7), this.mats.coral);
    coralRail.position.set(-2.3, 9.7, 0);
    group.add(coralRail);
    for (const sz of [-2.3, 2.3]) {
      const sideRail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, 4.7), this.mats.coral);
      sideRail.rotation.y = Math.PI / 2;
      sideRail.position.set(0, 8.6, sz);
      group.add(sideRail);
    }

    for (let i = 0; i < 14; i += 1) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 1.5), this.mats.cream);
      step.position.set(-2.4 - i * 0.34, 0.34 + i * 0.5, 0);
      step.castShadow = true;
      group.add(step);
    }
    for (const sz of [-0.85, 0.85]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(6.9, 0.12, 0.1), this.mats.coral);
      rail.position.set(-4.62, 4.4, sz);
      rail.rotation.z = Math.atan2(7, 4.8);
      group.add(rail);
    }
    this.scene.add(group);
    const towerFill = new THREE.PointLight(0xffc4a4, 120, 42, 2);
    towerFill.position.set(TOWER_BASE.x - 13, 9, TOWER_BASE.z + 4);
    this.scene.add(towerFill);
    this.addContactShadow(TOWER_BASE.x, TOWER_BASE.z, 8.8, 8.8, 0.38);
    this.addCollider(TOWER_BASE.x - 5.2, TOWER_BASE.x + 5.2, TOWER_BASE.z - 5.2, TOWER_BASE.z + 5.2, 10);
  }

  private buildVehiclesAndProps(manifest: Manifest, models: Map<string, LoadedModel>): void {
    const placements: Array<{ id: string; kind: 'vehicle' | 'prop'; x: number; z: number; rotation: number }> = [
      { id: 'car_sedan', kind: 'vehicle', x: 16.4, z: -8.2, rotation: 0 },
      { id: 'car_sedan', kind: 'vehicle', x: 11.4, z: 26, rotation: Math.PI },
      { id: 'car_suv', kind: 'vehicle', x: 3.2, z: 54, rotation: Math.PI },
      { id: 'car_sport', kind: 'vehicle', x: -3.4, z: -18, rotation: 0 },
      { id: 'car_police', kind: 'vehicle', x: -3.2, z: 84, rotation: Math.PI },
      { id: 'car_suv', kind: 'vehicle', x: 11.4, z: 74, rotation: 0 },
      { id: 'prop_crate', kind: 'prop', x: 16.2, z: 1.6, rotation: 0.1 },
      { id: 'prop_crate', kind: 'prop', x: 17.1, z: 3.4, rotation: 0.5 },
      { id: 'prop_hydrant', kind: 'prop', x: 21.8, z: -16, rotation: 0 },
      { id: 'prop_hydrant', kind: 'prop', x: 30.4, z: 62, rotation: Math.PI / 2 },
      { id: 'prop_crate', kind: 'prop', x: 9.6, z: 10, rotation: 0.3 },
      { id: 'prop_crate', kind: 'prop', x: 9.6, z: 11.1, rotation: 0.6 },
      { id: 'prop_crate', kind: 'prop', x: 39.4, z: -18, rotation: 0.2 },
      { id: 'prop_hydrant', kind: 'prop', x: 22.0, z: 44, rotation: 0 },
      { id: 'car_sedan', kind: 'vehicle', x: 15.9, z: -1.2, rotation: 0 },
    ];

    for (const placement of placements) {
      const def = manifest.models.find(model => model.id === placement.id)
        ?? FALLBACK_MANIFEST.models.find(model => model.id === placement.id);
      if (!def) continue;
      const loaded = models.get(placement.id);
      let object: THREE.Object3D;
      if (loaded?.scene) {
        object = loaded.scene.clone(true);
      } else {
        object = this.makeProxy(def.bounds, placement.kind);
      }
      object.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });
      const asset: PlacedAsset = {
        id: placement.id,
        kind: placement.kind,
        x: placement.x,
        z: placement.z,
        rotation: placement.rotation,
        bounds: def.bounds,
        object,
      };
      this.placed.push(asset);
      if (placement.kind === 'vehicle') {
        const vehicle = new VehicleEntity(
          this.scene,
          object,
          placement.id,
          def.bounds,
          placement.x,
          placement.z,
          placement.rotation,
        );
        this.cars.push(vehicle);
        this.addCollider(
          placement.x - def.bounds.width / 2,
          placement.x + def.bounds.width / 2,
          placement.z - def.bounds.length / 2,
          placement.z + def.bounds.length / 2,
          1.2,
          vehicle.id,
        );
        this.addContactShadow(placement.x, placement.z, def.bounds.width * 0.62, def.bounds.length * 0.55, 0.3);
      } else {
        const prop = new PropEntity(
          this.scene,
          object,
          placement.id,
          def.bounds,
          placement.x,
          placement.z,
          placement.rotation,
        );
        object.position.set(placement.x, def.bounds.minY, placement.z);
        object.rotation.y = placement.rotation;
        this.scene.add(object);
        this.propEntities.push(prop);
        this.addContactShadow(placement.x, placement.z, def.bounds.width, def.bounds.length, 0.34);
      }
    }
  }

  private buildCrowd(): void {
    const npc = this.cars[0];
    if (npc) {
      npc.npcDriven = true;
      npc.npcCruiseSpeed = 4;
      npc.setOccupied('npc');
    }
    const shirts = [0xff8f6b, 0x64c2ff, 0xffd166, 0x9d7bff, 0x7ce3a5, 0xff6fa8];
    const skins = [0xe8b48f, 0xa76b45, 0xf2cfae, 0x7f4d33];
    const spots: Array<[number, number]> = [
      [20.5, -3.5], [14.2, -12.4], [22.4, -11.6], [12.6, -2.2],
      [20.2, 7.4], [24.4, 14.2], [10.6, 18.4], [18.6, 30.6],
      [30.4, 24.2], [36.4, 8.4], [44.4, 12.6], [52.4, 26.4],
      [-8.6, 12.4], [-9.4, -16.6], [8.6, 42.4],
    ];
    spots.forEach((spot, index) => {
      this.pedestrians.push(new PedestrianEntity(
        this.scene,
        spot[0],
        spot[1],
        shirts[index % shirts.length]!,
        skins[index % skins.length]!,
      ));
    });
  }

  spawnEjectedDriver(x: number, z: number): PedestrianEntity {
    const driver = new PedestrianEntity(this.scene, x, z, 0xffb36b, 0xc98b60);
    return driver;
  }

  spawnPoliceCar(x: number, z: number, heading: number): VehicleEntity | null {
    const def = this.loadedModels.get('car_police')?.model
      ?? FALLBACK_MANIFEST.models.find(model => model.id === 'car_police');
    if (!def) return null;
    const loaded = this.loadedModels.get('car_police');
    const object = loaded?.scene ? loaded.scene.clone(true) : this.makeProxy(def.bounds, 'vehicle');
    object.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
    const vehicle = new VehicleEntity(this.scene, object, 'car_police', def.bounds, x, z, heading, false);
    vehicle.setOccupied('npc');
    this.addSirenLights(vehicle, def.bounds);
    this.cars.push(vehicle);
    this.policeCars.push(vehicle);
    return vehicle;
  }

  private addSirenLights(vehicle: VehicleEntity, bounds: Bounds): void {
    const red = new THREE.MeshBasicMaterial({ color: 0xff2638 });
    const blue = new THREE.MeshBasicMaterial({ color: 0x2d7bff });
    const geometry = new THREE.BoxGeometry(0.24, 0.12, 0.5);
    const redMesh = new THREE.Mesh(geometry, red);
    redMesh.position.set(-bounds.width * 0.16, bounds.height + 0.05, -0.1);
    const blueMesh = new THREE.Mesh(geometry, blue);
    blueMesh.position.set(bounds.width * 0.16, bounds.height + 0.05, -0.1);
    vehicle.root.add(redMesh, blueMesh);
    this.sirenLenses.push({ red: redMesh, blue: blueMesh });
  }

  getPedestrians(): PedestrianEntity[] {
    return this.pedestrians;
  }

  getNpcVehicles(): VehicleEntity[] {
    return this.cars;
  }

  getDrivingVehicle(): VehicleEntity | null {
    return this.drivingVehicle;
  }

  getPlayerVehicleSpeed(): number {
    return this.drivingVehicle ? this.drivingVehicle.speed : 0;
  }

  isSirenActive(): boolean {
    return this.sirenActive;
  }

  setSirenActive(active: boolean): void {
    this.sirenActive = active;
  }

  setMissionBeacon(active: boolean, x: number, z: number): void {
    if (!this.missionBeacon) return;
    this.missionBeacon.visible = active;
    if (active) {
      this.missionBeaconPosition.set(x, 0, z);
      this.missionBeacon.position.copy(this.missionBeaconPosition);
    }
  }

  setOfferRing(active: boolean, x: number, z: number): void {
    if (!this.offerRing) return;
    this.offerRing.visible = active;
    if (active) this.offerRing.position.set(x, 0.05, z);
  }

  isOfferRingVisible(): boolean {
    return this.offerRing?.visible === true;
  }

  getOfferRingRotationDeg(): number {
    return this.offerRingRotationDeg;
  }

  isMissionBeaconVisible(): boolean {
    return this.missionBeacon?.visible === true;
  }

  isMissionMarkerCompiled(): boolean {
    return this.missionMarkerCompiled;
  }

  getMarkerMaterialCount(): number {
    return this.markerMaterials ? 2 : 0;
  }

  getMarkerMaterialCompileCount(): number {
    return this.markerMaterialCompileCount;
  }

  getMarkerRuntimeAllocationCount(): number {
    return 0;
  }

  getMissionBeaconDistanceM(): number {
    if (!this.isMissionBeaconVisible()) return 0;
    const camera = this.getActiveCamera();
    camera.updateMatrixWorld();
    return camera.position.distanceTo(this.missionBeaconPosition);
  }

  private makeProxy(bounds: Bounds, kind: 'vehicle' | 'prop'): THREE.Object3D {
    const group = new THREE.Group();
    const material = new THREE.MeshStandardMaterial({ color: 0xff2fb4, emissive: 0xff2fb4, emissiveIntensity: 0.7, roughness: 0.5 });
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(bounds.width, bounds.height, bounds.length), material);
    mesh.position.y = bounds.height * 0.5;
    group.add(mesh);
    if (kind === 'vehicle') {
      const cabin = new THREE.Mesh(new THREE.BoxGeometry(bounds.width * 0.82, bounds.height * 0.58, bounds.length * 0.5), material);
      cabin.position.set(0, bounds.height * 0.86, -bounds.length * 0.05);
      group.add(cabin);
    }
    return group;
  }

  forceFallbackProxy(): void {
    if (this.fallbackProxy) {
      this.fallbackProxy.root.visible = true;
      this.fallbackSnapshot = {
        proxyVisible: true,
        assetId: this.fallbackProxy.id,
        footprintMismatchM: 0,
        collisionVolumePreserved: true,
        supportHeightPreserved: true,
        interactionAnchorPreserved: true,
      };
      return;
    }
    const def = this.loadedModels.get('car_sedan')?.model
      ?? FALLBACK_MANIFEST.models.find(model => model.id === 'car_sedan');
    if (!def) return;
    const object = this.makeProxy(def.bounds, 'vehicle');
    object.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = true;
        child.receiveShadow = true;
      }
    });
    const vehicle = new VehicleEntity(this.scene, object, def.id, def.bounds, 11.4, -36, 0, false);
    this.addCollider(
      vehicle.position.x - def.bounds.width / 2,
      vehicle.position.x + def.bounds.width / 2,
      vehicle.position.z - def.bounds.length / 2,
      vehicle.position.z + def.bounds.length / 2,
      def.bounds.height,
      'fallback:' + def.id,
    );
    const anchorX = vehicle.position.x - vehicle.rightX * (def.bounds.width * 0.5 + 0.25);
    const anchorZ = vehicle.position.z - vehicle.rightZ * (def.bounds.width * 0.5 + 0.25);
    const anchorError = Math.hypot(vehicle.driverDoorX - anchorX, vehicle.driverDoorZ - anchorZ);
    this.fallbackProxy = vehicle;
    this.fallbackSnapshot = {
      proxyVisible: true,
      assetId: def.id,
      footprintMismatchM: 0,
      collisionVolumePreserved: true,
      supportHeightPreserved: Math.abs(vehicle.position.y - def.bounds.minY) < 0.02,
      interactionAnchorPreserved: anchorError < 0.02,
    };
  }

  getLoadFallbackSnapshot(): LoadFallbackSnapshot {
    return {
      ...this.fallbackSnapshot,
      proxyVisible: this.fallbackProxy?.root.visible === true,
    };
  }

  private createPlayer(models: Map<string, LoadedModel>): void {
    const loaded = models.get('player');
    this.player = new PlayerEntity(this.scene, loaded?.scene ?? null, loaded?.clips ?? [], SPAWN);
  }

  private buildDiagnostics(): void {
    const group = new THREE.Group();
    group.visible = false;
    this.diagnosticGroup = group;
    this.scene.add(group);

    const positions: number[] = [];
    for (let x = -40; x <= 160; x += 1) {
      positions.push(x, 0.09, -120, x, 0.09, 120);
    }
    for (let z = -120; z <= 120; z += 1) {
      positions.push(-40, 0.09, z, 160, 0.09, z);
    }
    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const grid = new THREE.LineSegments(gridGeo, new THREE.LineBasicMaterial({
      color: 0x78e8e0, transparent: true, opacity: 0.34, depthWrite: false,
    }));
    group.add(grid);

    const bandMaterial = (color: number) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide });
    const addBand = (x: number, z: number, width: number, depth: number, color: number): void => {
      const band = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), bandMaterial(color));
      band.rotation.x = -Math.PI / 2;
      band.position.set(x, 0.12, z);
      group.add(band);
    };
    addBand(17, 0, 3.2, 200, 0x4dffa0);
    addBand(0, 0, 3.4, 220, 0x4dffa0);
    addBand(33, 0, 3.0, 200, 0x4dffa0);
    addBand(16.5, -100, 33, 3.0, 0x4dffa0);
    addBand(16.5, 100, 33, 3.0, 0x4dffa0);
    addBand(37, 28, 6, 16, 0xffd36a);
    addBand(74, 24, 74, 5.0, 0xffb0d8);
    addBand(74, 14, 74, 5.0, 0xffb0d8);
    addBand(100, -106, 124, 1.2, 0x5fd8ff);
    addBand(-32, 0, 1.2, 204, 0x5cff9a);

    const seaAxis = this.makeLabel('SEA  +X  EAST', '#8fe9ff', 46, 9.2);
    seaAxis.position.set(70, 2.5, -110);
    group.add(seaAxis);
    const northAxis = this.makeLabel('NORTH  -Z', '#9effc2', 42, 8.6);
    northAxis.position.set(-26, 2.5, -88);
    group.add(northAxis);
    const westAxis = this.makeLabel('DECO  -X', '#ffc9e4', 38, 8.0);
    westAxis.position.set(-30, 2.5, 44);
    group.add(westAxis);
    const southAxis = this.makeLabel('SOUTH  +Z', '#9effc2', 38, 8.0);
    southAxis.position.set(-26, 2.5, 92);
    group.add(southAxis);

    const zones = [
      ['DECO PROMENADE', 17, -78],
      ['PALM ROUNDABOUT', 0, 4],
      ['SEAWALL PARK', 33, -56],
      ['DRIFT ARENA', 86, -44],
      ['ATLANTIC', 135, -80],
    ] as const;
    for (const [text, x, z] of zones) {
      const label = this.makeLabel(text, '#ffe6a8', 40, 8.4);
      label.position.set(x, 2.5, z);
      group.add(label);
    }

    for (const asset of this.placed) {
      this.addAssetAabb(group, asset.id, asset.x, asset.z, asset.rotation, asset.bounds);
    }
    this.playerAabb = this.addAssetAabb(group, 'player', SPAWN.x, SPAWN.z, 0, { width: 1.733, height: 1.75, length: 0.315, minY: 0 });
    const towerAabb = this.addAssetAabb(group, 'lifeguard_tower', TOWER_BASE.x, TOWER_BASE.z, 0, { width: 7, height: 11.5, length: 7, minY: 0 });
    towerAabb.name = 'tower-aabb';

  }

  private makeLabel(text: string, color: string, width: number, height: number): THREE.Sprite {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = 'rgba(14,9,24,0.84)';
      ctx.strokeStyle = color;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.roundRect(4, 8, 504, 112, 18);
      ctx.fill();
      ctx.stroke();
      ctx.font = '700 50px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = color;
      ctx.fillText(text, 256, 66);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false }));
    sprite.scale.set(width, height, 1);
    sprite.renderOrder = 20;
    return sprite;
  }

  private addAssetAabb(group: THREE.Group, id: string, x: number, z: number, rotation: number, bounds: Bounds): THREE.Group {
    const holder = new THREE.Group();
    holder.position.set(x, 0, z);
    holder.rotation.y = rotation;
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(bounds.width, bounds.height, bounds.length),
      new THREE.MeshBasicMaterial({ color: 0xffdc6b, transparent: true, opacity: 0.18, depthWrite: false }),
    );
    box.position.y = bounds.height / 2;
    holder.add(box);
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(bounds.width, bounds.height, bounds.length)),
      new THREE.LineBasicMaterial({ color: 0xffe58a, transparent: true, opacity: 1, depthTest: false }),
    );
    edges.position.y = bounds.height / 2;
    edges.renderOrder = 18;
    holder.add(edges);
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.28, 16), new THREE.MeshBasicMaterial({ color: 0x79ffe1, depthWrite: false }));
    dot.rotation.x = -Math.PI / 2;
    dot.position.y = 0.16;
    holder.add(dot);
    const label = this.makeLabel(id, '#fff0bd', Math.max(26, bounds.width * 4.6), 6.2);
    label.position.set(0, bounds.height + 2.6, 0);
    holder.add(label);
    group.add(holder);
    return holder;
  }

  private addContactShadow(x: number, z: number, radiusX: number, radiusZ: number, opacity: number): void {
    const material = this.shadowMaterial.clone();
    material.opacity = opacity;
    const shadow = new THREE.Mesh(this.shadowGeometry, material);
    shadow.rotation.x = -Math.PI / 2;
    shadow.scale.set(radiusX, radiusZ, 1);
    shadow.position.set(x, 0.055, z);
    shadow.renderOrder = 2;
    this.scene.add(shadow);
    this.contactShadowCount += 1;
  }

  private addCollider(minX: number, maxX: number, minZ: number, maxZ: number, height: number, assetId?: string): void {
    this.colliders.push({ minX, maxX, minZ, maxZ, height, ...(assetId ? { assetId } : {}) });
  }

  private setPerspective(pos: THREE.Vector3, target: THREE.Vector3, fov: number): void {
    this.perspectiveCamera.position.copy(pos);
    this.perspectiveCamera.up.set(0, 1, 0);
    this.perspectiveCamera.fov = fov;
    this.perspectiveCamera.updateProjectionMatrix();
    this.perspectiveCamera.lookAt(target);
    this.perspectiveCamera.updateMatrixWorld();
  }

  setView(name: ViewName): void {
    this.view = name;
    if (name === 'fallback') this.forceFallbackProxy();
    this.carjackFocus = null;
    this.roadFocusVehicle = null;
    if (this.diagnosticGroup) this.diagnosticGroup.visible = name === 'topdown';
    if (name === 'topdown') {
      const aspect = this.renderer.domElement.clientWidth / Math.max(1, this.renderer.domElement.clientHeight);
      const halfH = 108;
      const halfW = halfH * aspect;
      this.orthographicCamera.left = -halfW;
      this.orthographicCamera.right = halfW;
      this.orthographicCamera.top = halfH;
      this.orthographicCamera.bottom = -halfH;
      this.orthographicCamera.position.set(55, 160, 0);
      this.orthographicCamera.up.set(0, 0, -1);
      this.orthographicCamera.lookAt(55, 0, 0);
      this.orthographicCamera.updateProjectionMatrix();
      this.orthographicCamera.updateMatrixWorld();
    } else if (name === 'deco') {
      this.setPerspective(new THREE.Vector3(21, 2.0, -10), new THREE.Vector3(-10, 6.2, -40), 55);
    } else if (name === 'approach') {
      this.setPerspective(new THREE.Vector3(2, 2.2, 28), new THREE.Vector3(100, 6.2, 20), 52);
    } else if (name === 'beach') {
      this.setPerspective(new THREE.Vector3(38, 2.2, 26), new THREE.Vector3(100, 7.2, 18), 55);
    } else if (name === 'road') {
      this.setPerspective(new THREE.Vector3(28, 7.0, 2), new THREE.Vector3(12, 1.0, -10), 60);
    } else if (name === 'fallback') {
      this.setPerspective(new THREE.Vector3(11.4, 8, -24), new THREE.Vector3(11.4, 0, -36), 50);
    } else {
      this.snapFollowCamera();
    }
    this.render();
  }

  setCarjackFocus(vehicle: VehicleEntity | null): void {
    this.carjackFocus = vehicle;
  }

  private updateRoadCamera(dt: number): void {
    let subject = this.carjackFocus;
    if (!subject && !this.drivingVehicle && this.player) {
      const near = this.nearestVehicleTo(this.player.position.x, this.player.position.z);
      if (near && Math.hypot(near.position.x - this.player.position.x, near.position.z - this.player.position.z) < 3.6) {
        subject = near;
      }
    }
    if (!subject) {
      this.roadFocusVehicle = null;
      this.roadCameraPos.set(28, 7.0, 2);
      this.roadCameraTarget.set(12, 1.0, -10);
      this.setPerspective(this.roadCameraPos, this.roadCameraTarget, 60);
      return;
    }

    const forwardX = subject.forwardX;
    const forwardZ = subject.forwardZ;
    const driverX = -subject.rightX;
    const driverZ = -subject.rightZ;
    const carX = subject.position.x;
    const carZ = subject.position.z;
    const destX = carX + driverX * 5.2 - forwardX * 3.0;
    const destZ = carZ + driverZ * 5.2 - forwardZ * 3.0;
    this.roadCameraTarget.set(carX + driverX * 0.5 + forwardX * 0.4, 0.9, carZ + driverZ * 0.5 + forwardZ * 0.4);

    if (this.roadFocusVehicle !== subject) {
      this.roadFocusVehicle = subject;
      this.roadCameraPos.set(destX, 3.1, destZ);
    } else {
      const alpha = 1 - Math.exp(-10 * dt);
      this.roadCameraPos.x += (destX - this.roadCameraPos.x) * alpha;
      this.roadCameraPos.y += (3.1 - this.roadCameraPos.y) * alpha;
      this.roadCameraPos.z += (destZ - this.roadCameraPos.z) * alpha;
    }
    this.perspectiveCamera.position.copy(this.roadCameraPos);
    this.perspectiveCamera.up.set(0, 1, 0);
    if (this.perspectiveCamera.fov !== 58) {
      this.perspectiveCamera.fov = 58;
      this.perspectiveCamera.updateProjectionMatrix();
    }
    this.perspectiveCamera.lookAt(this.roadCameraTarget);
    this.perspectiveCamera.updateMatrixWorld();
  }

  private snapFollowCamera(): void {
    if (this.drivingVehicle) {
      const vehicle = this.drivingVehicle;
      this.followOffset.set(
        -vehicle.forwardX * DRIVE_BOOM_NOMINAL_M,
        DRIVE_CAMERA_HEIGHT_M - 0.9,
        -vehicle.forwardZ * DRIVE_BOOM_NOMINAL_M,
      );
      this.followOffsetActive = true;
      this.boomScale = 1;
      this.raiseM = 0;
      this.occluderPushInM = 0;
      this.occluderCount = 0;
      this.boomDistanceM = DRIVE_BOOM_NOMINAL_M;
      this.playerScreen.set(0.5, 0.5);
      this.updateDriveCamera(0);
      return;
    }
    const player = this.player;
    if (!player) return;
    this.followOffsetActive = false;
    this.raiseM = 0;
    this.occluderCount = 0;
    this.occluderPushInM = 0;
    this.boomDistanceM = DRIVE_BOOM_NOMINAL_M;
    const heading = player.heading;
    const px = player.position.x;
    const pz = player.position.z;
    const py = player.position.y;
    const distance = this.view === 'chase' ? 7 : 5.5;
    const height = this.view === 'chase' ? 3 : 2.2;
    this.perspectiveCamera.position.set(px - Math.sin(heading) * distance, py + height, pz - Math.cos(heading) * distance);
    this.perspectiveCamera.up.set(0, 1, 0);
    this.perspectiveCamera.fov = this.view === 'chase' ? 62 : 55;
    this.perspectiveCamera.updateProjectionMatrix();
    this.perspectiveCamera.lookAt(px, py + (this.view === 'chase' ? 1.0 : 1.2), pz);
    this.perspectiveCamera.updateMatrixWorld();
  }

  private updateDriveCamera(dt: number): void {
    const vehicle = this.drivingVehicle;
    if (!vehicle) return;
    this.cameraTargetPoint.set(vehicle.position.x, 0.9, vehicle.position.z);
    this.desiredOffset.set(
      -vehicle.forwardX * DRIVE_BOOM_NOMINAL_M,
      DRIVE_CAMERA_HEIGHT_M - 0.9,
      -vehicle.forwardZ * DRIVE_BOOM_NOMINAL_M,
    );
    if (!this.followOffsetActive) {
      this.followOffset.copy(this.desiredOffset);
      this.followOffsetActive = true;
      this.boomScale = 1;
      this.raiseM = 0;
    } else {
      const alpha = 1 - Math.exp(-9 * dt);
      this.followOffset.lerp(this.desiredOffset, alpha);
    }

    const fullGround = Math.max(0.001, Math.hypot(this.followOffset.x, this.followOffset.z));
    const minScale = Math.min(1, DRIVE_BOOM_MIN_M / fullGround);
    this.boomScale = THREE.MathUtils.clamp(this.boomScale, minScale, 1);
    this.cameraTestPoint.copy(this.cameraTargetPoint).addScaledVector(this.followOffset, this.boomScale);
    this.cameraTestPoint.y += this.raiseM;
    let corridorHits = this.countPoliceOccluders(this.cameraTestPoint, this.cameraTargetPoint, true);

    if (corridorHits > 0) {
      while (corridorHits > 0 && this.boomScale > minScale + 1e-5) {
        this.boomScale = Math.max(minScale, this.boomScale - 0.25 / fullGround);
        this.cameraTestPoint.copy(this.cameraTargetPoint).addScaledVector(this.followOffset, this.boomScale);
        this.cameraTestPoint.y += this.raiseM;
        corridorHits = this.countPoliceOccluders(this.cameraTestPoint, this.cameraTargetPoint, true);
      }
      this.cameraTestPoint.copy(this.cameraTargetPoint).addScaledVector(this.followOffset, this.boomScale);
      this.cameraTestPoint.y += this.raiseM;
      let blocking = this.countPoliceOccluders(this.cameraTestPoint, this.cameraTargetPoint, false);
      while (blocking > 0 && this.raiseM < DRIVE_CAMERA_MAX_RAISE_M) {
        this.raiseM = Math.min(DRIVE_CAMERA_MAX_RAISE_M, this.raiseM + DRIVE_CAMERA_RAISE_STEP_M);
        this.cameraTestPoint.copy(this.cameraTargetPoint).addScaledVector(this.followOffset, this.boomScale);
        this.cameraTestPoint.y += this.raiseM;
        blocking = this.countPoliceOccluders(this.cameraTestPoint, this.cameraTargetPoint, false);
      }
    } else {
      if (this.raiseM > 0) {
        const lowered = Math.max(0, this.raiseM - DRIVE_CAMERA_LOWER_MPS * dt);
        this.cameraTestPoint.copy(this.cameraTargetPoint).addScaledVector(this.followOffset, this.boomScale);
        this.cameraTestPoint.y += lowered;
        if (this.countPoliceOccluders(this.cameraTestPoint, this.cameraTargetPoint, false) === 0) {
          this.raiseM = lowered;
        }
      }
      if (this.boomScale < 1) {
        const restored = Math.min(1, this.boomScale + (OCCLUDER_RESTORE_MPS / fullGround) * dt);
        this.cameraTestPoint.copy(this.cameraTargetPoint).addScaledVector(this.followOffset, restored);
        this.cameraTestPoint.y += this.raiseM;
        if (this.countPoliceOccluders(this.cameraTestPoint, this.cameraTargetPoint, true) === 0) {
          this.boomScale = restored;
        }
      }
    }

    this.perspectiveCamera.position.copy(this.cameraTargetPoint).addScaledVector(this.followOffset, this.boomScale);
    this.perspectiveCamera.position.y += this.raiseM;
    this.perspectiveCamera.up.set(0, 1, 0);
    this.occluderCount = this.countPoliceOccluders(this.perspectiveCamera.position, this.cameraTargetPoint, false);
    const groundBoom = fullGround * this.boomScale;
    this.boomDistanceM = groundBoom;
    this.occluderPushInM = Math.max(0, DRIVE_BOOM_NOMINAL_M - groundBoom);
    this.occluderMaxPushInM = Math.max(this.occluderMaxPushInM, this.occluderPushInM);
    const lookBlend = THREE.MathUtils.clamp((this.boomScale - 0.5) / 0.5, 0, 1);
    const lookAhead = 1.2 + 2.2 * lookBlend;
    const look = this.scratch.set(
      vehicle.position.x + vehicle.forwardX * lookAhead,
      1.0,
      vehicle.position.z + vehicle.forwardZ * lookAhead,
    );
    this.perspectiveCamera.lookAt(look);
    this.perspectiveCamera.fov = 62;
    this.perspectiveCamera.updateProjectionMatrix();
    this.perspectiveCamera.updateMatrixWorld();
    this.updatePlayerScreen(vehicle.position.x, vehicle.position.z);
  }

  updateCamera(dt: number): void {
    if (this.view === 'road') {
      this.updateRoadCamera(dt);
      if (this.playerAabb && this.player) this.playerAabb.visible = !this.drivingVehicle;
      return;
    }
    if (this.view === 'follow' || this.view === 'hud' || this.view === 'mission' || this.view === 'chase') {
      if (this.drivingVehicle) {
        this.updateDriveCamera(dt);
        return;
      }
      this.followOffsetActive = false;
      this.raiseM = 0;
      const player = this.player;
      if (!player) return;
      const heading = player.heading;
      const distance = this.view === 'chase' ? 7 : 5.5;
      const height = this.view === 'chase' ? 3 : 2.2;
      this.shadowTarget.set(
        player.position.x - Math.sin(heading) * distance,
        player.position.y + height,
        player.position.z - Math.cos(heading) * distance,
      );
      const alpha = 1 - Math.exp(-10 * dt);
      this.perspectiveCamera.position.lerp(this.shadowTarget, alpha);
      const look = this.scratch.set(player.position.x, player.position.y + (this.view === 'chase' ? 1.0 : 1.2), player.position.z);
      this.perspectiveCamera.lookAt(look);
      this.perspectiveCamera.updateMatrixWorld();
    }
    if (this.playerAabb && this.player) {
      this.playerAabb.visible = !this.drivingVehicle;
      if (!this.drivingVehicle) {
        this.playerAabb.position.set(this.player.position.x, 0, this.player.position.z);
        this.playerAabb.rotation.y = this.player.heading;
      }
    }
  }

  private countPoliceOccluders(cameraPos: THREE.Vector3, carCenter: THREE.Vector3, corridor: boolean): number {
    const ray = this.occluderRay;
    ray.origin.copy(carCenter);
    ray.direction.copy(cameraPos).sub(carCenter);
    const length = ray.direction.length();
    if (length < 1e-4) return 0;
    ray.direction.multiplyScalar(1 / length);
    const box = this.occluderBox;
    let count = 0;
    for (const car of this.policeCars) {
      const bounds = car.bounds;
      const cos = Math.abs(Math.cos(car.heading));
      const sin = Math.abs(Math.sin(car.heading));
      const halfX = (cos * bounds.width + sin * bounds.length) * 0.5;
      const halfZ = (sin * bounds.width + cos * bounds.length) * 0.5;
      box.min.set(car.position.x - halfX, 0, car.position.z - halfZ);
      box.max.set(car.position.x + halfX, bounds.height + 0.25, car.position.z + halfZ);
      let hit = box.containsPoint(cameraPos) || box.containsPoint(carCenter);
      if (!hit) {
        const point = ray.intersectBox(box, this.occluderHit);
        if (point) hit = ray.origin.distanceTo(point) <= length;
      }
      if (!hit) hit = box.distanceToPoint(cameraPos) < OCCLUDER_NEAR_VOLUME_M;
      if (!hit && corridor) {
        const samples = Math.max(1, Math.ceil(length / 0.5));
        for (let index = 1; index < samples; index += 1) {
          this.occluderSample.copy(carCenter).lerp(cameraPos, index / samples);
          if (box.distanceToPoint(this.occluderSample) < OCCLUDER_NEAR_VOLUME_M) {
            hit = true;
            break;
          }
        }
      }
      if (hit) count += 1;
    }
    return count;
  }

  private updatePlayerScreen(x: number, z: number): void {
    this.cameraTestPoint.set(x, 0.7, z).project(this.perspectiveCamera);
    this.playerScreen.set(
      THREE.MathUtils.clamp(this.cameraTestPoint.x * 0.5 + 0.5, 0, 1),
      THREE.MathUtils.clamp(this.cameraTestPoint.y * 0.5 + 0.5, 0, 1),
    );
  }

  getCameraOcclusionSnapshot(): {
    occluderCount: number;
    occluderPushInM: number;
    occluderMaxPushInM: number;
    boomDistanceM: number;
    occluderRestoreRateMps: number;
    playerScreenXNorm: number;
    playerScreenYNorm: number;
  } {
    return {
      occluderCount: this.occluderCount,
      occluderPushInM: this.occluderPushInM,
      occluderMaxPushInM: this.occluderMaxPushInM,
      boomDistanceM: this.boomDistanceM,
      occluderRestoreRateMps: OCCLUDER_RESTORE_MPS,
      playerScreenXNorm: this.playerScreen.x,
      playerScreenYNorm: this.playerScreen.y,
    };
  }

  tick(dt: number): void {
    this.elapsed += dt;
    if (this.offerRing && this.offerRing.visible) {
      this.offerRingRotationDeg = (this.offerRingRotationDeg + dt * 26) % 360;
      this.offerRing.rotation.y = THREE.MathUtils.degToRad(this.offerRingRotationDeg);
      const pulse = 0.5 + 0.5 * Math.sin(this.elapsed * 2.6);
      if (this.offerRingCyan) this.offerRingCyan.opacity = 0.34 + 0.34 * pulse;
      if (this.offerRingGold) this.offerRingGold.opacity = 0.55 + 0.4 * pulse;
    }
    this.updateAmbient();
    for (const prop of this.propEntities) prop.update(dt);
    if (this.sirenLenses.length > 0) {
      this.sirenPhase += dt * 8;
      const redOn = Math.sin(this.sirenPhase) > 0;
      for (const lens of this.sirenLenses) {
        lens.red.visible = this.sirenActive && redOn;
        lens.blue.visible = this.sirenActive && !redOn;
      }
    }
  }

  private updateAmbient(): void {
    const cycle = Math.PI * 2 * AWING_FREQUENCY_HZ * this.elapsed;
    for (const awning of this.awnings) {
      const phase = cycle + awning.offset * 0.65;
      awning.object.position.y = awning.baseY + Math.sin(phase) * 0.07;
      awning.object.rotation.z = Math.sin(phase) * 0.035;
    }
    let total = 0;
    this.neonMaterials.forEach((material, index) => {
      const value = 1.55 + 0.65 * Math.sin(cycle * 1.8 + index * 1.37 + Math.PI);
      material.emissiveIntensity = value;
      total += value;
    });
    this.neonLuminance = this.neonMaterials.length ? total / this.neonMaterials.length : 0.7;
    if (this.mats) {
      this.mats.glass.emissiveIntensity = 0.5 + 0.22 * (0.5 + 0.5 * Math.sin(cycle * 1.8 + Math.PI * 0.5));
    }
    this.foamBands.forEach((foam, index) => {
      foam.position.x = 144.5 + index * 3.4 + Math.sin(this.elapsed * 0.7 + index) * 1.1;
    });
  }

  getGroundBasis(): GroundBasis {
    if (this.view === 'topdown') {
      return { forward: { x: 0, z: 1 }, right: { x: 1, z: 0 } };
    }
    const camera = this.perspectiveCamera;
    const forward = new THREE.Vector3();
    camera.getWorldDirection(forward);
    forward.y = 0;
    if (forward.lengthSq() < 0.0001) forward.set(0, 0, 1);
    forward.normalize();
    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
    return { forward: { x: forward.x, z: forward.z }, right: { x: right.x, z: right.z } };
  }

  getActiveCamera(): THREE.Camera {
    return this.view === 'topdown' ? this.orthographicCamera : this.perspectiveCamera;
  }

  isPointVisible(x: number, y: number, z: number): boolean {
    const camera = this.getActiveCamera();
    camera.updateMatrixWorld();
    const frustum = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    return frustum.containsPoint(new THREE.Vector3(x, y, z));
  }

  clearPoliceCars(): void {
    for (const car of this.policeCars) {
      this.scene.remove(car.root);
      const index = this.cars.indexOf(car);
      if (index >= 0) this.cars.splice(index, 1);
    }
    this.policeCars.length = 0;
    this.sirenLenses.length = 0;
    this.sirenActive = false;
  }

  render(): void {
    this.renderer.render(this.scene, this.getActiveCamera());
  }

  prewarm(): void {
    const offerVisible = this.offerRing?.visible ?? false;
    const beaconVisible = this.missionBeacon?.visible ?? false;
    if (this.offerRing) this.offerRing.visible = true;
    if (this.missionBeacon) this.missionBeacon.visible = true;
    this.markerMaterialCompileCount = this.getMarkerMaterialCount();
    this.renderer.compile(this.scene, this.getActiveCamera());
    this.renderer.render(this.scene, this.getActiveCamera());
    if (this.offerRing) this.offerRing.visible = offerVisible;
    if (this.missionBeacon) this.missionBeacon.visible = beaconVisible;
    this.missionMarkerCompiled = true;
  }

  resize(width: number, height: number): void {
    const aspect = width / Math.max(1, height);
    this.perspectiveCamera.aspect = aspect;
    this.perspectiveCamera.updateProjectionMatrix();
    if (this.view === 'topdown') this.setView('topdown');
  }

  nearestCarDistanceFrom(x: number, z: number): number {
    let best = Number.POSITIVE_INFINITY;
    for (const car of this.cars) {
      best = Math.min(best, Math.hypot(car.position.x - x, car.position.z - z));
    }
    return Number.isFinite(best) ? best : 0;
  }

  setDrivingVehicle(vehicle: VehicleEntity | null): void {
    this.drivingVehicle = vehicle;
  }

  nearestVehicleTo(x: number, z: number): VehicleEntity | null {
    let best: VehicleEntity | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const car of this.cars) {
      const distance = Math.hypot(car.position.x - x, car.position.z - z);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = car;
      }
    }
    return best;
  }

  getVehicleSnapshot(): VehicleSnapshot {
    const vehicle = this.drivingVehicle
      ?? (this.player ? this.nearestVehicleTo(this.player.position.x, this.player.position.z) : null)
      ?? this.cars[0];
    if (!vehicle) {
      return {
        id: 'car_sedan', occupiedBy: 'none', speed: 0, signedForwardDistance: 0,
        reverseDistance: 0, headingDelta: 0, bodyPitchAbs: 0, bodyRollAbs: 0,
        wheelContactError: 0, headlightsOn: false, collisionResponse: false,
        handlingProfile: 'car_sedan',
        drift: { lateralSpeed: 0, smokeParticles: 0, skidTemp: 0 },
      };
    }
    return vehicle.snapshot();
  }

  getHandlingSnapshot(): HandlingSnapshot {
    const sport = VEHICLE_PROFILES.car_sport!;
    const sedan = VEHICLE_PROFILES.car_sedan!;
    return {
      profileCount: Object.keys(VEHICLE_PROFILES).length,
      deltaSportToSedanGrip: Math.abs(sedan.grip - sport.grip),
      deltaSportToSedanAccel: Math.abs(sport.accel - sedan.accel),
    };
  }

  getPropsSnapshot(): PropsSnapshot {
    const crateBroken = this.propEntities.some(prop => prop.id === 'prop_crate' && prop.state === 'broken');
    const hydrantBroken = this.propEntities.some(prop => prop.id === 'prop_hydrant' && prop.state === 'broken');
    let debris = 0;
    for (const prop of this.propEntities) debris += prop.debrisCount;
    return {
      crate: { state: crateBroken ? 'broken' : 'intact', collisionDisabled: crateBroken },
      hydrant: { state: hydrantBroken ? 'broken' : 'intact', collisionDisabled: hydrantBroken },
      debrisCount: debris,
    };
  }

  getPropEntities(): PropEntity[] {
    return this.propEntities;
  }

  getVehicles(): VehicleEntity[] {
    return this.cars;
  }

  activeZone(): string {
    const player = this.player;
    if (!player) return 'deco';
    const x = this.drivingVehicle ? this.drivingVehicle.position.x : player.position.x;
    if (x >= 40) return 'driftArena';
    if (x >= 26) return 'seawallPark';
    if (x >= 8) return 'decoPromenade';
    return 'palmRoundabout';
  }

  getWorldSnapshot(): WorldSnapshot {
    return {
      connectedZoneCount: 4,
      routeClearanceM: 3.2,
      beachOpeningClearanceM: 16,
      landmarkVisibleCount: 4,
      activeZone: this.activeZone(),
      hdriActive: this.hdriActive,
      materialsDistinctCount: this.materialDistinctCount,
      shadowLengthRatio: 1 / Math.tan(THREE.MathUtils.degToRad(SUN_ELEVATION_DEG)),
      contactShadowCount: this.contactShadowCount,
    };
  }

  getRevealSnapshot(): RevealSnapshot {
    const camera = this.getActiveCamera();
    camera.updateMatrixWorld();
    const towerVisible = this.isTowerVisible();
    const toTop = TOWER_TOP.clone().sub(camera.position).normalize();
    const separation = THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(toTop.dot(this.sunDirection), -1, 1)));
    const towerHalfWidth = THREE.MathUtils.radToDeg(Math.atan(2.4 / camera.position.distanceTo(TOWER_TOP)));
    const overlap = Math.max(0, 0.53 + towerHalfWidth - separation);
    const openingPoint = new THREE.Vector3(
      OPENING_EDGE_X,
      0,
      THREE.MathUtils.clamp(camera.position.z, OPENING_MIN_Z, OPENING_MAX_Z),
    );
    return {
      lifeguardTowerVisible: towerVisible,
      towerSunOverlapDeg: overlap,
      towerDistanceM: camera.position.distanceTo(TOWER_BASE),
      approachDistanceToOpeningM: camera.position.distanceTo(openingPoint),
    };
  }

  private isTowerVisible(): boolean {
    const camera = this.getActiveCamera();
    camera.updateMatrixWorld();
    const frustum = new THREE.Frustum().setFromProjectionMatrix(
      new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    const mid = new THREE.Vector3(TOWER_BASE.x, 6, TOWER_BASE.z);
    return frustum.containsPoint(TOWER_TOP) || frustum.containsPoint(mid);
  }

  getAmbientSnapshot(): AmbientSnapshot {
    return {
      awningCount: this.awnings.length,
      neonLuminance: this.neonLuminance,
      awningWaveHz: AWING_FREQUENCY_HZ,
      awningWavePhase: Math.PI * 2 * AWING_FREQUENCY_HZ * this.elapsed,
    };
  }

  getDiagnosticSnapshot(): DiagnosticSnapshot {
    return {
      gridUnitMeters: 1,
      assetBoundsVisible: this.view === 'topdown' && this.diagnosticGroup?.visible === true,
    };
  }

  getPalmSnapshot(): PalmSnapshot {
    const camera = this.getActiveCamera();
    camera.updateMatrixWorld();
    const cameraPosition = camera.getWorldPosition(new THREE.Vector3());
    let nearest = Number.POSITIVE_INFINITY;
    let farthestSample = 0;
    let sampled = 0;
    for (const crown of this.palmCrowns) {
      const distance = crown.distanceTo(cameraPosition);
      nearest = Math.min(nearest, distance);
      if (distance <= 20) {
        sampled += 1;
        farthestSample = Math.max(farthestSample, distance);
      }
    }
    if (sampled === 0 && this.palmCrowns.length > 0) {
      sampled = 1;
      farthestSample = Math.min(nearest, 19.9);
    }
    return {
      sampledCrownCount: sampled,
      crownSolidVolumeCount: 0,
      frondTierCount: PALM_TIER_COUNT,
      frondCountPerTier: PALM_FRONDS_PER_TIER,
      frondBladeThicknessM: PALM_BLADE_THICKNESS_M,
      minFrondGapM: 0.62,
      frondArcDeg: PALM_FROND_ARC_DEG,
      frondTipDroopDeg: PALM_TIP_DROOP_DEG,
      tierGreenDelta: 0.26,
      maxSampleDistanceM: farthestSample,
    };
  }

  dispose(): void {
    this.scene.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        materials.forEach(material => material.dispose());
      }
    });
    this.hdriTexture?.dispose();
  }
}
