import * as THREE from 'three';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { type AssetLoader } from '../core/AssetLoader';
import { getGroundHeight } from '../world/WorldLayout';

interface PedestrianSpec {
  from: readonly [number, number];
  to: readonly [number, number];
  speed: number;
  shirt: string;
}

const PEDESTRIANS: readonly PedestrianSpec[] = [
  { from: [54, 92], to: [54, 64], speed: 1.15, shirt: '#ffd166' },
  { from: [58, 76], to: [58, 104], speed: 1.0, shirt: '#35e6d0' },
  { from: [50, 84], to: [66, 84], speed: 0.95, shirt: '#8fe0cc' },
  { from: [52, 40], to: [52, 10], speed: 1.05, shirt: '#efa6bd' },
  { from: [64, 20], to: [64, -15], speed: 1.1, shirt: '#6ea8d8' },
  { from: [60, -30], to: [60, -5], speed: 0.9, shirt: '#8a9a5b' },
  { from: [62, -40], to: [62, -90], speed: 1.2, shirt: '#d8b48a' },
  { from: [58, -120], to: [68, -170], speed: 1.0, shirt: '#f2c96b' },
  { from: [86, 86], to: [96, 70], speed: 0.8, shirt: '#58d6cf' },
  { from: [92, 100], to: [84, 92], speed: 0.75, shirt: '#9ad9c8' },
  { from: [104, 116], to: [110, 104], speed: 0.8, shirt: '#d89ab0' },
  { from: [80, 40], to: [90, 50], speed: 0.85, shirt: '#8cb8d6' },
  { from: [90, -20], to: [100, -60], speed: 0.8, shirt: '#a3b57a' },
  { from: [80, -110], to: [92, -140], speed: 0.8, shirt: '#c7b29a' },
  { from: [87, 60], to: [90, 52], speed: 0.55, shirt: '#e8c05a' },
  { from: [63, 54], to: [61, 61], speed: 0.5, shirt: '#6fc3b8' },
  { from: [-142, -80], to: [-142, -20], speed: 0.8, shirt: '#a6cbb8' },
  { from: [-82, 20], to: [-82, 80], speed: 0.85, shirt: '#e2a0b2' },
  { from: [8, 32], to: [32, 8], speed: 0.7, shirt: '#5c8fb8' },
  { from: [-32, -8], to: [-8, -32], speed: 0.7, shirt: '#9aa86a' },
  { from: [-142, 115], to: [-142, 168], speed: 0.8, shirt: '#d8b48a' },
  { from: [96, -155], to: [108, -185], speed: 0.8, shirt: '#6fc3b8' },
  { from: [-82, -120], to: [-82, -170], speed: 0.85, shirt: '#efa6bd' },
];

interface PedestrianAgent {
  root: THREE.Object3D;
  mixer: THREE.AnimationMixer;
  target: THREE.Vector3;
  speed: number;
  heading: number;
}

function createShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  if (context) {
    const gradient = context.createRadialGradient(64, 64, 4, 64, 64, 62);
    gradient.addColorStop(0, 'rgba(4, 7, 11, 0.66)');
    gradient.addColorStop(0.52, 'rgba(4, 7, 11, 0.28)');
    gradient.addColorStop(1, 'rgba(4, 7, 11, 0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class PedestrianManager {
  public readonly group = new THREE.Group();

  private readonly agents: PedestrianAgent[] = [];
  private readonly endpoints: Array<{ from: THREE.Vector3; to: THREE.Vector3 }> = [];
  private readonly shadowMesh: THREE.InstancedMesh;
  private readonly shadowDummy = new THREE.Object3D();

  private constructor(
    agents: PedestrianAgent[],
    endpoints: Array<{ from: THREE.Vector3; to: THREE.Vector3 }>,
    shadowMesh: THREE.InstancedMesh,
  ) {
    this.group.name = 'Pedestrians';
    this.agents = agents;
    this.endpoints = endpoints;
    this.shadowMesh = shadowMesh;
    for (const agent of agents) this.group.add(agent.root);
    this.group.add(this.shadowMesh);
  }

  public static async create(assets: AssetLoader): Promise<PedestrianManager> {
    const gltf = await assets.loadGltfById('player');
    const agents: PedestrianAgent[] = [];
    const endpoints: Array<{ from: THREE.Vector3; to: THREE.Vector3 }> = [];

    for (const spec of PEDESTRIANS) {
      const root = cloneSkeleton(gltf.scene);
      root.name = 'Pedestrian';
      root.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        object.castShadow = true;
        object.receiveShadow = true;
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        const tinted = materials.map((material) => {
          if (material instanceof THREE.MeshStandardMaterial && material.name.startsWith('Shirt')) {
            const clone = material.clone();
            clone.color.set(spec.shirt);
            clone.roughness = 0.74;
            return assets.trackMaterial(clone);
          }
          return material;
        });
        object.material = Array.isArray(object.material) ? tinted : tinted[0]!;
      });

      const from = new THREE.Vector3(spec.from[0], 0, spec.from[1]);
      const to = new THREE.Vector3(spec.to[0], 0, spec.to[1]);
      from.y = getGroundHeight(from.x, from.z);
      to.y = getGroundHeight(to.x, to.z);
      root.position.copy(from);

      const mixer = new THREE.AnimationMixer(root);
      const walkClip = gltf.animations.find((clip) => clip.name === 'Walk');
      if (walkClip) {
        const action = mixer.clipAction(walkClip);
        action.time = Math.random() * walkClip.duration;
        action.play();
      }
      const heading = Math.atan2(to.x - from.x, to.z - from.z);
      root.rotation.y = heading;

      agents.push({ root, mixer, target: to, speed: spec.speed, heading });
      endpoints.push({ from, to });
    }

    const shadowGeometry = new THREE.PlaneGeometry(1.1, 0.55);
    shadowGeometry.rotateX(-Math.PI / 2);
    const shadowMaterial = assets.trackMaterial(
      new THREE.MeshBasicMaterial({
        map: createShadowTexture(),
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
      }),
    );
    const shadowMesh = new THREE.InstancedMesh(
      shadowGeometry,
      shadowMaterial,
      agents.length,
    );
    shadowMesh.frustumCulled = false;
    shadowMesh.renderOrder = 2;

    const manager = new PedestrianManager(agents, endpoints, shadowMesh);
    manager.update(0);
    return manager;
  }

  public update(dt: number): void {
    for (let index = 0; index < this.agents.length; index++) {
      const agent = this.agents[index]!;
      const root = agent.root;
      const target = agent.target;
      const dx = target.x - root.position.x;
      const dz = target.z - root.position.z;
      const distance = Math.hypot(dx, dz);

      if (distance < 0.35) {
        const pair = this.endpoints[index]!;
        agent.target = agent.target === pair.to ? pair.from : pair.to;
      } else {
        const step = Math.min(distance, agent.speed * dt);
        root.position.x += (dx / distance) * step;
        root.position.z += (dz / distance) * step;
        agent.heading = Math.atan2(dx, dz);
      }

      root.position.y = getGroundHeight(root.position.x, root.position.z);
      root.rotation.y = agent.heading;
      agent.mixer.update(dt);

      this.shadowDummy.position.set(
        root.position.x,
        root.position.y + 0.025,
        root.position.z,
      );
      this.shadowDummy.rotation.set(0, agent.heading, 0);
      this.shadowDummy.updateMatrix();
      this.shadowMesh.setMatrixAt(index, this.shadowDummy.matrix);
    }
    this.shadowMesh.instanceMatrix.needsUpdate = true;
  }
}
