import * as THREE from 'three';
import { type AssetLoader } from '../core/AssetLoader';
import { type BoxCollider, type OrientedBoxCollider, type SolidCollider } from './CollisionWorld';
import { getGroundHeight, getOceanDriveTangentYaw } from './WorldLayout';

export interface ParkedCarResult {
  group: THREE.Group;
  boxes: BoxCollider[];
  solids: SolidCollider[];
  orientedBoxes: OrientedBoxCollider[];
}

interface ParkedCarSpec {
  id: 'car_sport' | 'car_sedan' | 'car_suv';
  x: number;
  z: number;
  paint: string;
}

const PARKED_CARS: readonly ParkedCarSpec[] = [
  { id: 'car_sport', x: 42.4, z: 92, paint: '#2f8f83' },
  { id: 'car_sedan', x: 42.5, z: 72, paint: '#8fa5b2' },
  { id: 'car_suv', x: 42.6, z: 50, paint: '#7a8088' },
];

const BODY_WIDTH_FACTOR = 0.85;
const BODY_LENGTH_FACTOR = 0.96;

function createCarShadow(assets: AssetLoader, width: number, length: number): THREE.Mesh {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  if (context) {
    const gradient = context.createRadialGradient(64, 64, 8, 64, 64, 62);
    gradient.addColorStop(0, 'rgba(4, 7, 11, 0.7)');
    gradient.addColorStop(0.58, 'rgba(4, 7, 11, 0.32)');
    gradient.addColorStop(1, 'rgba(4, 7, 11, 0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = assets.trackMaterial(
    new THREE.MeshBasicMaterial({
      map: texture,
      color: 0x0a0d12,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -5,
    }),
  );
  const geometry = new THREE.PlaneGeometry(width * 1.15, length * 1.08);
  geometry.rotateX(-Math.PI / 2);
  const shadow = new THREE.Mesh(geometry, material);
  shadow.renderOrder = 3;
  return shadow;
}

function paintCar(root: THREE.Object3D, paintHex: string, assets: AssetLoader): void {
  const paintColor = new THREE.Color(paintHex);
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    object.castShadow = true;
    object.receiveShadow = true;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    const painted = materials.map((material) => {
      if (!(material instanceof THREE.MeshStandardMaterial)) return material;
      const lower = material.name.toLowerCase();
      if (!lower.includes('paint')) return material;
      const clone = material.clone();
      clone.color.copy(paintColor);
      clone.metalness = 0.55;
      clone.roughness = 0.34;
      return assets.trackMaterial(clone);
    });
    object.material = Array.isArray(object.material) ? painted : painted[0]!;
  });
}

interface WheelPoint {
  x: number;
  z: number;
}

function sampleWheelFootprint(wheel: THREE.Object3D): WheelPoint[] {
  const points: WheelPoint[] = [];
  wheel.updateMatrixWorld(true);
  const inverse = new THREE.Matrix4().copy(wheel.matrixWorld).invert();
  const transform = new THREE.Matrix4();
  const vertex = new THREE.Vector3();

  wheel.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const positions = object.geometry.getAttribute('position');
    if (!positions) return;
    transform.multiplyMatrices(inverse, object.matrixWorld);
    const stride = Math.max(1, Math.ceil(positions.count / 1400));
    for (let i = 0; i < positions.count; i += stride) {
      vertex.fromBufferAttribute(positions, i).applyMatrix4(transform);
      points.push({ x: vertex.x, z: vertex.z });
    }
  });

  return points;
}

function footprintWidth(points: readonly WheelPoint[], angle: number): number {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  let minimum = Number.POSITIVE_INFINITY;
  let maximum = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    const projected = point.x * cos + point.z * sin;
    if (projected < minimum) minimum = projected;
    if (projected > maximum) maximum = projected;
  }
  return maximum - minimum;
}

/**
 * The sport car ships its front wheels with steering baked into the mesh.
 * Find the yaw that gives the narrowest footprint, i.e. the wheel pointing
 * straight down the car's local +Z, and return it as a correction angle.
 */
function estimateBakedWheelYaw(points: readonly WheelPoint[]): number {
  if (points.length === 0) return 0;

  const straightWidth = footprintWidth(points, 0);
  let bestAngle = 0;
  let bestWidth = straightWidth;

  for (let degrees = -60; degrees <= 60; degrees += 1) {
    const angle = THREE.MathUtils.degToRad(degrees);
    const width = footprintWidth(points, angle);
    if (width < bestWidth) {
      bestWidth = width;
      bestAngle = angle;
    }
  }

  const coarseAngle = bestAngle;
  for (let step = -10; step <= 10; step++) {
    const angle = coarseAngle + THREE.MathUtils.degToRad(step * 0.1);
    const width = footprintWidth(points, angle);
    if (width < bestWidth) {
      bestWidth = width;
      bestAngle = angle;
    }
  }

  // Ignore sub-3% tooling asymmetry on wheels that are already straight.
  return bestWidth < straightWidth * 0.97 ? bestAngle : 0;
}

function setupWheel(
  root: THREE.Object3D,
  wheel: THREE.Object3D,
  center: readonly [number, number, number],
  radius: number,
): THREE.Object3D {
  const pivot = new THREE.Group();
  pivot.name = `${wheel.name}_pivot`;
  pivot.position.set(center[0], center[1], center[2]);
  root.add(pivot);

  pivot.add(wheel);
  wheel.position.set(0, 0, 0);
  wheel.rotation.set(0, 0, 0);
  wheel.scale.setScalar(1);
  root.updateMatrixWorld(true);

  const footprint = sampleWheelFootprint(wheel);
  wheel.rotation.y = estimateBakedWheelYaw(footprint);
  root.updateMatrixWorld(true);

  const wheelBounds = new THREE.Box3().setFromObject(wheel);
  const wheelSize = wheelBounds.getSize(new THREE.Vector3());
  const measuredRadius = Math.max(wheelSize.y, wheelSize.z) * 0.5;
  if (measuredRadius > 1e-4) {
    wheel.scale.setScalar(radius / measuredRadius);
  }

  return wheel;
}

export async function buildParkedCars(assets: AssetLoader): Promise<ParkedCarResult> {
  const group = new THREE.Group();
  group.name = 'ParkedOceanDriveCars';
  const boxes: BoxCollider[] = [];
  const solids: SolidCollider[] = [];
  const orientedBoxes: OrientedBoxCollider[] = [];

  const entries = await Promise.all(
    PARKED_CARS.map(async (spec) => ({
      spec,
      entry: await assets.getModelEntry(spec.id),
      gltf: await assets.loadGltfById(spec.id),
    })),
  );

  for (const { spec, entry, gltf } of entries) {
    const root = gltf.scene.clone(true);
    root.name = `Parked_${spec.id}`;
    paintCar(root, spec.paint, assets);

    const ground = getGroundHeight(spec.x, spec.z);
    const yaw = getOceanDriveTangentYaw(spec.z);
    const wheelNodes = (entry.wheels?.nodes ?? [])
      .map((nodeName) => ({ nodeName, wheel: root.getObjectByName(nodeName) }))
      .filter(
        (candidate): candidate is { nodeName: string; wheel: THREE.Object3D } =>
          candidate.wheel !== undefined,
      );

    for (const { nodeName, wheel } of wheelNodes) {
      const wheelInfo = entry.wheels?.positions[nodeName];
      const fallbackCenter: [number, number, number] = [
        wheel.position.x,
        wheel.position.y,
        wheel.position.z,
      ];
      setupWheel(
        root,
        wheel,
        wheelInfo?.center ?? fallbackCenter,
        wheelInfo?.radius ?? entry.wheels?.radius ?? 0.35,
      );
    }

    root.position.set(spec.x, 0, spec.z);
    root.rotation.y = yaw;
    root.updateMatrixWorld(true);

    let wheelBottom = Number.POSITIVE_INFINITY;
    for (const { wheel } of wheelNodes) {
      const bounds = new THREE.Box3().setFromObject(wheel);
      wheelBottom = Math.min(wheelBottom, bounds.min.y);
    }
    if (!Number.isFinite(wheelBottom)) {
      wheelBottom = entry.bounds.minY;
    }
    root.position.y = ground - wheelBottom;
    root.updateMatrixWorld(true);
    group.add(root);

    const shadow = createCarShadow(assets, entry.bounds.width, entry.bounds.length);
    shadow.position.set(spec.x, ground + 0.018, spec.z);
    shadow.rotation.y = yaw;
    group.add(shadow);

    orientedBoxes.push({
      x: spec.x,
      z: spec.z,
      halfWidth: entry.bounds.width * BODY_WIDTH_FACTOR * 0.5,
      halfLength: entry.bounds.length * BODY_LENGTH_FACTOR * 0.5,
      yaw,
      minY: ground,
      maxY: ground + entry.bounds.height,
    });
  }

  return { group, boxes, solids, orientedBoxes };
}
