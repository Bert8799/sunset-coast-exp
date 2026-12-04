import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

export type AssetId =
  | 'player'
  | 'car_sport'
  | 'car_sedan'
  | 'car_suv'
  | 'car_police'
  | 'prop_hydrant'
  | 'prop_crate';

export type TextureSetId =
  | 'aerial_beach_03'
  | 'asphalt_01'
  | 'blue_plaster_wall'
  | 'cobblestone_01';

export interface TextureSet {
  map: THREE.Texture;
  normal: THREE.Texture;
  roughness: THREE.Texture;
}

const ASSET_PATHS: Record<AssetId, string> = {
  player: '/models/player.glb',
  car_sport: '/models/car_sport.glb',
  car_sedan: '/models/car_sedan.glb',
  car_suv: '/models/car_suv.glb',
  car_police: '/models/car_police.glb',
  prop_hydrant: '/models/prop_hydrant.glb',
  prop_crate: '/models/prop_crate.glb',
};

const TEXTURE_FOLDERS: TextureSetId[] = [
  'aerial_beach_03',
  'asphalt_01',
  'blue_plaster_wall',
  'cobblestone_01',
];

/** Loads every shared asset exactly once and hands out clones afterwards. */
export class AssetLibrary {
  readonly models = new Map<AssetId, GLTF>();
  readonly textures = new Map<TextureSetId, TextureSet>();
  hdrTexture: THREE.Texture | null = null;
  environment: THREE.Texture | null = null;
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private pmrem: THREE.PMREMGenerator | null = null;

  async load(renderer: THREE.WebGLRenderer): Promise<void> {
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    const textureLoader = new THREE.TextureLoader();
    const textureJobs = TEXTURE_FOLDERS.map(async (folder) => {
      const load = async (kind: 'diff' | 'nor_gl' | 'rough', srgb: boolean) => {
        const texture = await textureLoader.loadAsync(
          `/textures/${folder}/${folder}_${kind}_1k.jpg`,
        );
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        texture.anisotropy = maxAnisotropy;
        if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
        return texture;
      };
      try {
        const [map, normal, roughness] = await Promise.all([
          load('diff', true),
          load('nor_gl', false),
          load('rough', false),
        ]);
        this.textures.set(folder, { map, normal, roughness });
      } catch (error) {
        console.warn(`Texture set ${folder} unavailable; using procedural fallback.`, error);
      }
    });

    const dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath('/draco/');
    const gltfLoader = new GLTFLoader();
    gltfLoader.setDRACOLoader(dracoLoader);
    const modelJobs = (Object.keys(ASSET_PATHS) as AssetId[]).map(async (id) => {
      try {
        const gltf = await gltfLoader.loadAsync(ASSET_PATHS[id]);
        this.models.set(id, gltf);
      } catch (error) {
        console.warn(`Model ${id} unavailable; using same-volume proxy.`, error);
      }
    });

    const hdrJob = (async () => {
      try {
        const hdr = await new RGBELoader().loadAsync('/env/sunset.hdr');
        hdr.mapping = THREE.EquirectangularReflectionMapping;
        this.hdrTexture = hdr;
        this.pmrem = new THREE.PMREMGenerator(renderer);
        this.pmrem.compileEquirectangularShader();
        this.envTarget = this.pmrem.fromEquirectangular(hdr);
        this.environment = this.envTarget.texture;
      } catch (error) {
        console.warn('Sunset HDR unavailable; preserving procedural sky fallback.', error);
      }
    })();

    await Promise.all([...textureJobs, ...modelJobs, hdrJob]);
    dracoLoader.dispose();
  }

  model(id: AssetId): GLTF | null {
    return this.models.get(id) ?? null;
  }

  textureSet(id: TextureSetId): TextureSet | null {
    return this.textures.get(id) ?? null;
  }

  dispose(): void {
    for (const gltf of this.models.values()) {
      gltf.scene.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          const materials = Array.isArray(object.material)
            ? object.material
            : [object.material];
          for (const material of materials) material.dispose();
        }
      });
    }
    this.models.clear();
    for (const set of this.textures.values()) {
      set.map.dispose();
      set.normal.dispose();
      set.roughness.dispose();
    }
    this.textures.clear();
    this.envTarget?.dispose();
    this.hdrTexture?.dispose();
    this.pmrem?.dispose();
    this.environment = null;
    this.hdrTexture = null;
    this.envTarget = null;
  }
}
