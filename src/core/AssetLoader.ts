import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { type GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

export interface ModelBounds {
  width: number;
  height: number;
  length: number;
  minY: number;
}

export interface WheelPositionEntry {
  center: [number, number, number];
  radius: number;
}

export interface WheelMetadata {
  nodes: string[];
  radius: number;
  positions: Record<string, WheelPositionEntry>;
}

export interface ModelEntry {
  id: string;
  file: string;
  path: string;
  source: string;
  license: string;
  bytes: number;
  bounds: ModelBounds;
  animations?: string[];
  tintableMaterial?: string;
  wheels?: WheelMetadata;
}

export interface ModelManifest {
  version: number;
  units: string;
  upAxis: string;
  forwardAxis: string;
  origin: string;
  totalBytes: number;
  models: ModelEntry[];
}

export type TextureFolder =
  | 'asphalt_01'
  | 'cobblestone_01'
  | 'aerial_beach_03'
  | 'blue_plaster_wall';

export interface PbrMaterialOptions {
  folder: TextureFolder;
  tintHex?: string | number;
  roughness?: number;
  metalness?: number;
  normalScale?: number;
  anisotropy?: number;
}

export class AssetLoader {
  private readonly textureLoader = new THREE.TextureLoader();
  private readonly dracoLoader = new DRACOLoader();
  private readonly gltfLoader = new GLTFLoader();
  private readonly rgbeLoader = new RGBELoader();
  private readonly gltfCache = new Map<string, Promise<GLTF>>();
  private readonly mapCache = new Map<string, THREE.Texture>();
  private readonly materials = new Set<THREE.Material>();
  private manifestPromise: Promise<ModelManifest> | null = null;

  constructor() {
    this.dracoLoader.setDecoderPath('/draco/');
    this.gltfLoader.setDRACOLoader(this.dracoLoader);
  }

  public async loadManifest(): Promise<ModelManifest> {
    if (!this.manifestPromise) {
      this.manifestPromise = fetch('/models/manifest.json').then(async (res) => {
        if (!res.ok) {
          throw new Error(`Failed to fetch /models/manifest.json: ${res.status}`);
        }
        return (await res.json()) as ModelManifest;
      });
    }
    return this.manifestPromise;
  }

  public async getModelEntry(id: string): Promise<ModelEntry> {
    const manifest = await this.loadManifest();
    const entry = manifest.models.find((model) => model.id === id);
    if (!entry) {
      throw new Error(`Model "${id}" not found in /models/manifest.json`);
    }
    return entry;
  }

  public async loadGltfById(id: string): Promise<GLTF> {
    const entry = await this.getModelEntry(id);
    return this.loadGltf(entry.path);
  }

  public loadGltf(path: string): Promise<GLTF> {
    let cached = this.gltfCache.get(path);
    if (!cached) {
      cached = this.gltfLoader.loadAsync(path);
      this.gltfCache.set(path, cached);
    }
    return cached;
  }

  public async loadSunsetEnvironment(renderer: THREE.WebGLRenderer): Promise<THREE.Texture> {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    try {
      const hdr = await this.rgbeLoader.loadAsync('/env/sunset.hdr');
      const env = pmrem.fromEquirectangular(hdr);
      hdr.dispose();
      return env.texture;
    } finally {
      pmrem.dispose();
    }
  }

  public loadPbrMaterial(options: PbrMaterialOptions): THREE.MeshStandardMaterial {
    const anisotropy = options.anisotropy ?? 8;
    const normalScale = options.normalScale ?? 0.7;
    const material = new THREE.MeshStandardMaterial({
      map: this.loadMap(options.folder, 'diff', true, anisotropy),
      roughnessMap: this.loadMap(options.folder, 'rough', false, anisotropy),
      normalMap: this.loadMap(options.folder, 'nor_gl', false, anisotropy),
      normalScale: new THREE.Vector2(normalScale, normalScale),
      color: new THREE.Color(options.tintHex ?? 0xffffff),
      roughness: options.roughness ?? 0.75,
      metalness: options.metalness ?? 0,
    });
    this.materials.add(material);
    return material;
  }

  public trackMaterial<T extends THREE.Material>(material: T): T {
    this.materials.add(material);
    return material;
  }

  public dispose(): void {
    this.dracoLoader.dispose();
    for (const texture of this.mapCache.values()) {
      texture.dispose();
    }
    this.mapCache.clear();
    for (const material of this.materials) {
      material.dispose();
    }
    this.materials.clear();
  }

  private loadMap(
    folder: TextureFolder,
    suffix: 'diff' | 'rough' | 'nor_gl',
    srgb: boolean,
    anisotropy: number,
  ): THREE.Texture {
    const url = `/textures/${folder}/${folder}_${suffix}_1k.jpg`;
    let texture = this.mapCache.get(url);
    if (!texture) {
      texture = this.textureLoader.load(url);
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.anisotropy = anisotropy;
      if (srgb) {
        texture.colorSpace = THREE.SRGBColorSpace;
      }
      this.mapCache.set(url, texture);
    }
    return texture;
  }
}
