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

export interface PbrMaterialOptions {
  folder: 'asphalt_01' | 'cobblestone_01' | 'aerial_beach_03' | 'blue_plaster_wall';
  repeatX: number;
  repeatY: number;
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
  private readonly textureCache = new Map<string, THREE.Texture>();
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
    const entry = manifest.models.find((m) => m.id === id);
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
      const envRT = pmrem.fromEquirectangular(hdr);
      hdr.dispose();
      return envRT.texture;
    } finally {
      pmrem.dispose();
    }
  }

  public loadPbrMaterial(opts: PbrMaterialOptions): THREE.MeshStandardMaterial {
    const anisotropy = opts.anisotropy ?? 8;
    const loadMap = (suffix: 'diff' | 'rough' | 'nor_gl', srgb: boolean): THREE.Texture => {
      const url = `/textures/${opts.folder}/${opts.folder}_${suffix}_1k.jpg`;
      const cacheKey = `${url}:${opts.repeatX}:${opts.repeatY}:${anisotropy}`;
      const existing = this.textureCache.get(cacheKey);
      if (existing) return existing;

      const baseKey = url;
      let baseTex = this.textureCache.get(baseKey);
      if (!baseTex) {
        baseTex = this.textureLoader.load(url);
        baseTex.wrapS = THREE.RepeatWrapping;
        baseTex.wrapT = THREE.RepeatWrapping;
        if (srgb) {
          baseTex.colorSpace = THREE.SRGBColorSpace;
        }
        this.textureCache.set(baseKey, baseTex);
      }

      const tex = baseTex.clone();
      tex.needsUpdate = true;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(opts.repeatX, opts.repeatY);
      tex.anisotropy = anisotropy;
      if (srgb) {
        tex.colorSpace = THREE.SRGBColorSpace;
      }
      this.textureCache.set(cacheKey, tex);
      return tex;
    };

    const nScale = opts.normalScale ?? 0.75;
    return new THREE.MeshStandardMaterial({
      map: loadMap('diff', true),
      roughnessMap: loadMap('rough', false),
      normalMap: loadMap('nor_gl', false),
      normalScale: new THREE.Vector2(nScale, nScale),
      color: opts.tintHex !== undefined ? new THREE.Color(opts.tintHex) : new THREE.Color(0xffffff),
      roughness: opts.roughness ?? 0.9,
      metalness: opts.metalness ?? 0.04,
    });
  }

  public dispose(): void {
    this.dracoLoader.dispose();
    for (const tex of this.textureCache.values()) {
      tex.dispose();
    }
    this.textureCache.clear();
  }
}
