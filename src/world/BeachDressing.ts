import * as THREE from 'three';
import { type AssetLoader } from '../core/AssetLoader';
import { type BoxCollider, type CircleCollider } from './CollisionWorld';
import { getGroundHeight } from './WorldLayout';

interface BeachSpot {
  x: number;
  z: number;
  color: string;
  yaw: number;
  lounger?: boolean;
}

const BEACH_SPOTS: readonly BeachSpot[] = [
  { x: 82, z: 92, color: '#ff6b7a', yaw: 0.3, lounger: true },
  { x: 88, z: 86, color: '#f4c96b', yaw: -0.5, lounger: true },
  { x: 95, z: 96, color: '#35e6d0', yaw: 0.9 },
  { x: 84, z: 78, color: '#f7f1e4', yaw: 0.1, lounger: true },
  { x: 98, z: 72, color: '#ee9a85', yaw: -0.7 },
  { x: 90, z: 64, color: '#f3d98c', yaw: 0.5, lounger: true },
  { x: 103, z: 88, color: '#a6d7c7', yaw: -0.2 },
  { x: 108, z: 96, color: '#ff6b7a', yaw: 0.8 },
  { x: 80, z: 58, color: '#35e6d0', yaw: 0.4, lounger: true },
  { x: 86, z: 50, color: '#f4c96b', yaw: -0.4 },
  { x: 100, z: 44, color: '#f7f1e4', yaw: 0.2, lounger: true },
  { x: 106, z: 62, color: '#ee9a85', yaw: -0.8 },
  { x: 78, z: 68, color: '#ff6b7a', yaw: 0.35, lounger: true },
  { x: 82, z: 62, color: '#f7f1e4', yaw: -0.25 },
  { x: 86, z: 56, color: '#35e6d0', yaw: 0.65, lounger: true },
  { x: 76, z: 58, color: '#f3d98c', yaw: -0.5 },
  { x: 82, z: 118, color: '#f3d98c', yaw: 0.6 },
  { x: 92, z: 128, color: '#35e6d0', yaw: -0.3, lounger: true },
  { x: 82, z: -30, color: '#ff6b7a', yaw: 0.2 },
  { x: 90, z: -44, color: '#f4c96b', yaw: -0.6, lounger: true },
  { x: 100, z: -20, color: '#a6d7c7', yaw: 0.7 },
  { x: 84, z: -78, color: '#ee9a85', yaw: -0.2, lounger: true },
  { x: 96, z: -96, color: '#f7f1e4', yaw: 0.4 },
];

const BEACH_STRUCTURE_BOXES: readonly BoxCollider[] = [
  { minX: 83.5, maxX: 88.5, minZ: 56.0, maxZ: 60.0 },
  { minX: 59.6, maxX: 64.4, minZ: -57.0, maxZ: -53.0 },
  { minX: 59.6, maxX: 64.4, minZ: 53.0, maxZ: 57.0 },
];

function createShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  if (context) {
    const gradient = context.createRadialGradient(64, 64, 4, 64, 64, 62);
    gradient.addColorStop(0, 'rgba(5, 8, 12, 0.48)');
    gradient.addColorStop(0.55, 'rgba(5, 8, 12, 0.18)');
    gradient.addColorStop(1, 'rgba(5, 8, 12, 0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class BeachDressing {
  public readonly group = new THREE.Group();
  public readonly circles: CircleCollider[] = [];
  public readonly boxes: BoxCollider[] = [];

  private readonly canopy: THREE.InstancedMesh;
  private readonly pole: THREE.InstancedMesh;
  private readonly lounger: THREE.InstancedMesh;
  private readonly towel: THREE.InstancedMesh;
  private readonly shadow: THREE.InstancedMesh;
  private readonly dummy = new THREE.Object3D();
  private readonly color = new THREE.Color();

  public constructor(assets: AssetLoader) {
    this.group.name = 'BeachDressing';

    const canopyGeometry = new THREE.ConeGeometry(1.2, 0.38, 10, 1, true);
    canopyGeometry.translate(0, 2.02, 0);
    const canopyMaterial = assets.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.74,
        metalness: 0.02,
        side: THREE.DoubleSide,
      }),
    );
    this.canopy = new THREE.InstancedMesh(
      canopyGeometry,
      canopyMaterial,
      BEACH_SPOTS.length,
    );
    this.canopy.castShadow = true;

    const poleGeometry = new THREE.CylinderGeometry(0.035, 0.05, 1.9, 8);
    poleGeometry.translate(0, 0.95, 0);
    const poleMaterial = assets.trackMaterial(
      new THREE.MeshStandardMaterial({ color: 0xece3d4, roughness: 0.5, metalness: 0.05 }),
    );
    this.pole = new THREE.InstancedMesh(poleGeometry, poleMaterial, BEACH_SPOTS.length);
    this.pole.castShadow = true;

    const loungerParts: THREE.BufferGeometry[] = [];
    const seat = new THREE.BoxGeometry(0.62, 0.08, 1.65);
    seat.rotateX(-0.1);
    seat.translate(0, 0.36, 0);
    const back = new THREE.BoxGeometry(0.62, 0.08, 0.66);
    back.rotateX(0.85);
    back.translate(0, 0.59, 0.79);
    const leg = new THREE.BoxGeometry(0.06, 0.34, 0.38);
    leg.translate(0.24, 0.17, 0.35);
    const legTwo = leg.clone();
    legTwo.translate(-0.48, 0, 0);
    loungerParts.push(seat, back, leg, legTwo);
    const loungerGeometry = mergeParts(loungerParts);
    const loungerMaterial = assets.trackMaterial(
      new THREE.MeshStandardMaterial({ color: 0xf3ead8, roughness: 0.66 }),
    );
    const loungerCount = BEACH_SPOTS.filter((spot) => spot.lounger).length;
    this.lounger = new THREE.InstancedMesh(
      loungerGeometry,
      loungerMaterial,
      loungerCount,
    );
    this.lounger.castShadow = true;

    const towelGeometry = new THREE.PlaneGeometry(1.7, 0.9);
    towelGeometry.rotateX(-Math.PI / 2);
    const towelMaterial = assets.trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.88,
        metalness: 0,
        side: THREE.DoubleSide,
      }),
    );
    this.towel = new THREE.InstancedMesh(towelGeometry, towelMaterial, BEACH_SPOTS.length);
    this.towel.receiveShadow = true;

    const shadowGeometry = new THREE.PlaneGeometry(2.4, 1.7);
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
    this.shadow = new THREE.InstancedMesh(
      shadowGeometry,
      shadowMaterial,
      BEACH_SPOTS.length,
    );
    this.shadow.renderOrder = 2;

    let loungerIndex = 0;
    BEACH_SPOTS.forEach((spot, index) => {
      const y = getGroundHeight(spot.x, spot.z);
      this.circles.push({ x: spot.x, z: spot.z, radius: 0.19 });
      if (spot.lounger) {
        const loungerYaw = spot.yaw + 0.25;
        const cos = Math.abs(Math.cos(loungerYaw));
        const sin = Math.abs(Math.sin(loungerYaw));
        const halfX = 0.35 * cos + 1.05 * sin;
        const halfZ = 0.35 * sin + 1.05 * cos;
        const loungerX = spot.x + 1.15;
        const loungerZ = spot.z + 0.25;
        this.boxes.push({
          minX: loungerX - halfX,
          maxX: loungerX + halfX,
          minZ: loungerZ - halfZ,
          maxZ: loungerZ + halfZ,
        });
      }
      this.dummy.position.set(spot.x, y, spot.z);
      this.dummy.rotation.set(0, spot.yaw, 0);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      this.pole.setMatrixAt(index, this.dummy.matrix);
      this.canopy.setMatrixAt(index, this.dummy.matrix);
      this.color.set(spot.color);
      this.canopy.setColorAt(index, this.color);

      this.dummy.position.y = y + 0.015;
      this.dummy.rotation.set(0, spot.yaw + 0.4, 0);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      this.towel.setMatrixAt(index, this.dummy.matrix);
      this.towel.setColorAt(index, this.color.clone().multiplyScalar(0.9));

      if (spot.lounger) {
        this.dummy.position.set(spot.x + 1.15, y, spot.z + 0.25);
        this.dummy.rotation.set(0, spot.yaw + 0.25, 0);
        this.dummy.scale.setScalar(1);
        this.dummy.updateMatrix();
        this.lounger.setMatrixAt(loungerIndex, this.dummy.matrix);
        loungerIndex++;
      }

      this.dummy.position.set(spot.x, y + 0.028, spot.z);
      this.dummy.rotation.set(0, spot.yaw, 0);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      this.shadow.setMatrixAt(index, this.dummy.matrix);
    });

    this.pole.instanceMatrix.needsUpdate = true;
    this.canopy.instanceMatrix.needsUpdate = true;
    this.canopy.instanceColor!.needsUpdate = true;
    this.lounger.instanceMatrix.needsUpdate = true;
    this.towel.instanceMatrix.needsUpdate = true;
    this.towel.instanceColor!.needsUpdate = true;
    this.shadow.instanceMatrix.needsUpdate = true;

    this.boxes.push(...BEACH_STRUCTURE_BOXES);

    this.group.add(this.shadow, this.towel, this.pole, this.canopy, this.lounger);
  }
}

function mergeParts(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = new THREE.BufferGeometry();
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  for (const geometry of geometries) {
    const source = geometry.index ? geometry.toNonIndexed() : geometry;
    const position = source.getAttribute('position');
    const normal = source.getAttribute('normal');
    const uv = source.getAttribute('uv');
    for (let i = 0; i < position.count; i++) {
      positions.push(position.getX(i), position.getY(i), position.getZ(i));
      if (normal) normals.push(normal.getX(i), normal.getY(i), normal.getZ(i));
      if (uv) uvs.push(uv.getX(i), uv.getY(i));
    }
    source.dispose();
    if (source !== geometry) geometry.dispose();
  }
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (normals.length > 0) {
    merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  }
  if (uvs.length > 0) merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return merged;
}
