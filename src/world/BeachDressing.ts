import * as THREE from 'three';
import { type AssetLoader } from '../core/AssetLoader';
import { type BoxCollider, type CircleCollider, type CollisionWorld } from './CollisionWorld';
import { getGroundHeight } from './WorldLayout';
import { SUN_SHADOW_DIR_X, SUN_SHADOW_DIR_Z, SUN_SHADOW_YAW } from './SunShadow';
import { type VehiclePhysics } from '../vehicles/VehiclePhysics';
import { type SkidAndSmoke } from '../vehicles/SkidAndSmoke';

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

export interface BeachVehicleCandidate {
  physics: VehiclePhysics;
  isPlayerControlled: boolean;
}

export type BeachPropKind = 'umbrella' | 'lounger';

export interface BeachPropHit {
  kind: BeachPropKind;
  byPlayer: boolean;
}

type BeachBodyKind = 'pole' | 'canopy' | 'lounger';

interface BeachBody {
  kind: BeachBodyKind;
  instanceIndex: number;
  spotIndex: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  pitch: number;
  yaw: number;
  roll: number;
  angPitch: number;
  angYaw: number;
  angRoll: number;
  intact: boolean;
  settled: boolean;
  pivotY: number;
  localMinX: number;
  localMinY: number;
  localMinZ: number;
  localMaxX: number;
  localMaxY: number;
  localMaxZ: number;
}

interface UmbrellaProp {
  x: number;
  z: number;
  yaw: number;
  circle: CircleCollider;
  pole: BeachBody;
  canopy: BeachBody;
}

interface LoungerProp {
  x: number;
  z: number;
  yaw: number;
  box: BoxCollider;
  body: BeachBody;
}

const FLOOR_EPSILON = 0.002;
const GRAVITY = 15.5;
const RESTITUTION = 0.28;
const MAX_BEACH_X = 123;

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

function createLoungerGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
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
  parts.push(seat, back, leg, legTwo);
  const merged = mergeParts(parts);
  merged.computeBoundingBox();
  return merged;
}

function createBody(
  kind: BeachBodyKind,
  instanceIndex: number,
  spotIndex: number,
  geometry: THREE.BufferGeometry,
  x: number,
  ground: number,
  z: number,
  yaw: number,
): BeachBody {
  const bounds = geometry.boundingBox ?? new THREE.Box3().setFromBufferAttribute(
    geometry.getAttribute('position') as THREE.BufferAttribute,
  );
  const pivotY = (bounds.min.y + bounds.max.y) * 0.5;
  return {
    kind,
    instanceIndex,
    spotIndex,
    x,
    y: ground + pivotY,
    z,
    vx: 0,
    vy: 0,
    vz: 0,
    pitch: 0,
    yaw,
    roll: 0,
    angPitch: 0,
    angYaw: 0,
    angRoll: 0,
    intact: true,
    settled: false,
    pivotY,
    localMinX: bounds.min.x,
    localMinY: bounds.min.y - pivotY,
    localMinZ: bounds.min.z,
    localMaxX: bounds.max.x,
    localMaxY: bounds.max.y - pivotY,
    localMaxZ: bounds.max.z,
  };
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

  private readonly umbrellas: UmbrellaProp[] = [];
  private readonly loungers: LoungerProp[] = [];
  private readonly bodies: BeachBody[] = [];

  private readonly dummy = new THREE.Object3D();
  private readonly color = new THREE.Color();
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpQuaternion = new THREE.Quaternion();
  private readonly tmpMatrix = new THREE.Matrix4();
  private readonly tmpOffset = new THREE.Matrix4();
  private readonly tmpVector = new THREE.Vector3();
  private readonly corners: THREE.Vector3[] = [];

  public constructor(assets: AssetLoader) {
    this.group.name = 'BeachDressing';

    const canopyGeometry = new THREE.ConeGeometry(1.2, 0.38, 10, 1, true);
    canopyGeometry.translate(0, 2.02, 0);
    canopyGeometry.computeBoundingBox();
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
    this.canopy.frustumCulled = false;
    this.canopy.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const poleGeometry = new THREE.CylinderGeometry(0.035, 0.05, 1.9, 8);
    poleGeometry.translate(0, 0.95, 0);
    poleGeometry.computeBoundingBox();
    const poleMaterial = assets.trackMaterial(
      new THREE.MeshStandardMaterial({ color: 0xece3d4, roughness: 0.5, metalness: 0.05 }),
    );
    this.pole = new THREE.InstancedMesh(poleGeometry, poleMaterial, BEACH_SPOTS.length);
    this.pole.castShadow = true;
    this.pole.frustumCulled = false;
    this.pole.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const loungerGeometry = createLoungerGeometry();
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
    this.lounger.frustumCulled = false;
    this.lounger.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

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
    this.shadow.frustumCulled = false;
    this.shadow.renderOrder = 2;
    this.shadow.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    let loungerIndex = 0;
    BEACH_SPOTS.forEach((spot, index) => {
      const ground = getGroundHeight(spot.x, spot.z);
      const circle: CircleCollider = { x: spot.x, z: spot.z, radius: 0.19 };
      this.circles.push(circle);
      const poleBody = createBody(
        'pole',
        index,
        index,
        poleGeometry,
        spot.x,
        ground,
        spot.z,
        spot.yaw,
      );
      const canopyBody = createBody(
        'canopy',
        index,
        index,
        canopyGeometry,
        spot.x,
        ground,
        spot.z,
        spot.yaw,
      );
      const umbrella: UmbrellaProp = {
        x: spot.x,
        z: spot.z,
        yaw: spot.yaw,
        circle,
        pole: poleBody,
        canopy: canopyBody,
      };
      this.umbrellas.push(umbrella);
      this.bodies.push(poleBody, canopyBody);

      this.color.set(spot.color);
      this.canopy.setColorAt(index, this.color);

      this.dummy.position.set(spot.x, ground + 0.015, spot.z);
      this.dummy.rotation.set(0, spot.yaw + 0.4, 0);
      this.dummy.scale.setScalar(1);
      this.dummy.updateMatrix();
      this.towel.setMatrixAt(index, this.dummy.matrix);
      this.towel.setColorAt(index, this.color.clone().multiplyScalar(0.9));

      if (spot.lounger) {
        const loungerYaw = spot.yaw + 0.25;
        const cos = Math.abs(Math.cos(loungerYaw));
        const sin = Math.abs(Math.sin(loungerYaw));
        const halfX = 0.35 * cos + 1.05 * sin;
        const halfZ = 0.35 * sin + 1.05 * cos;
        const loungerX = spot.x + 1.15;
        const loungerZ = spot.z + 0.25;
        const box: BoxCollider = {
          minX: loungerX - halfX,
          maxX: loungerX + halfX,
          minZ: loungerZ - halfZ,
          maxZ: loungerZ + halfZ,
        };
        this.boxes.push(box);
        const body = createBody(
          'lounger',
          loungerIndex,
          index,
          loungerGeometry,
          loungerX,
          getGroundHeight(loungerX, loungerZ),
          loungerZ,
          loungerYaw,
        );
        this.loungers.push({
          x: loungerX,
          z: loungerZ,
          yaw: loungerYaw,
          box,
          body,
        });
        this.bodies.push(body);
        loungerIndex++;
      }
    });

    this.towel.instanceMatrix.needsUpdate = true;
    this.towel.instanceColor!.needsUpdate = true;
    this.boxes.push(...BEACH_STRUCTURE_BOXES);

    this.corners.push(
      new THREE.Vector3(),
      new THREE.Vector3(),
      new THREE.Vector3(),
      new THREE.Vector3(),
      new THREE.Vector3(),
      new THREE.Vector3(),
      new THREE.Vector3(),
      new THREE.Vector3(),
    );
    this.syncInstances();
    this.group.add(this.shadow, this.towel, this.pole, this.canopy, this.lounger);
  }

  public step(
    dt: number,
    vehicles: readonly BeachVehicleCandidate[],
    collision: CollisionWorld,
    skidAndSmoke?: SkidAndSmoke,
    onHit?: (hit: BeachPropHit) => void,
  ): void {
    const step = Math.min(dt, 0.05);
    let changed = false;

    for (const umbrella of this.umbrellas) {
      if (!umbrella.pole.intact) continue;
      for (const candidate of vehicles) {
        const physics = candidate.physics;
        if (physics.totalSpeed < 1.8) continue;
        if (!this.vehicleTouchesCircle(physics, umbrella.x, umbrella.z, 0.55)) continue;
        this.knockUmbrella(umbrella, physics.velX, physics.velZ,
          physics.position.x, physics.position.z, physics.totalSpeed);
        skidAndSmoke?.emitImpactDust(umbrella.x, getGroundHeight(umbrella.x, umbrella.z) + 0.4, umbrella.z, 0.8);
        onHit?.({ kind: 'umbrella', byPlayer: candidate.isPlayerControlled && physics.totalSpeed >= 2.0 });
        changed = true;
        break;
      }
    }

    for (const lounger of this.loungers) {
      if (!lounger.body.intact) continue;
      for (const candidate of vehicles) {
        const physics = candidate.physics;
        if (physics.totalSpeed < 1.8) continue;
        if (!this.vehicleTouchesBox(physics, lounger.box, 0.45)) continue;
        this.knockLounger(lounger, physics.velX, physics.velZ,
          physics.position.x, physics.position.z, physics.totalSpeed);
        skidAndSmoke?.emitImpactDust(lounger.x, getGroundHeight(lounger.x, lounger.z) + 0.3, lounger.z, 0.7);
        onHit?.({ kind: 'lounger', byPlayer: candidate.isPlayerControlled && physics.totalSpeed >= 2.0 });
        changed = true;
        break;
      }
    }

    for (const body of this.bodies) {
      if (body.intact || body.settled) continue;
      this.stepBody(body, step, collision);
      changed = true;
    }

    if (changed) this.syncInstances();
  }

  /**
   * Melee or gunshot destruction on foot. Returns the destroyed prop kind so
   * the caller can route heat through the shared WantedSystem prop report.
   */
  public strike(
    x: number,
    z: number,
    directionX: number,
    directionZ: number,
    reach: number,
    skidAndSmoke?: SkidAndSmoke,
  ): BeachPropKind | null {
    const length = Math.hypot(directionX, directionZ);
    if (length < 1e-4 || reach <= 0) return null;
    const dirX = directionX / length;
    const dirZ = directionZ / length;
    let best = Infinity;
    const hit: {
      target:
        | { kind: 'umbrella'; prop: UmbrellaProp }
        | { kind: 'lounger'; prop: LoungerProp }
        | null;
    } = { target: null };

    const consider = (
      kind: BeachPropKind,
      px: number,
      pz: number,
      halfWidth: number,
      prop: UmbrellaProp | LoungerProp,
    ): void => {
      const dx = px - x;
      const dz = pz - z;
      const forward = dx * dirX + dz * dirZ;
      if (forward < 0.15 || forward > reach) return;
      const lateral = Math.abs(dx * -dirZ + dz * dirX);
      if (lateral > halfWidth + 0.9) return;
      const score = forward + lateral * 0.4;
      if (score < best) {
        best = score;
        hit.target = kind === 'umbrella'
          ? { kind, prop: prop as UmbrellaProp }
          : { kind, prop: prop as LoungerProp };
      }
    };

    for (const umbrella of this.umbrellas) {
      if (umbrella.pole.intact) consider('umbrella', umbrella.x, umbrella.z, 1.2, umbrella);
    }
    for (const lounger of this.loungers) {
      if (lounger.body.intact) consider('lounger', lounger.x, lounger.z, 0.9, lounger);
    }
    if (!hit.target) return null;
    const chosen = hit.target;

    const speed = 5.2;
    if (chosen.kind === 'umbrella') {
      this.knockUmbrella(chosen.prop, dirX * speed, dirZ * speed, x, z, speed);
      skidAndSmoke?.emitImpactDust(chosen.prop.x, getGroundHeight(chosen.prop.x, chosen.prop.z) + 0.4, chosen.prop.z, 0.7);
    } else {
      this.knockLounger(chosen.prop, dirX * speed, dirZ * speed, x, z, speed);
      skidAndSmoke?.emitImpactDust(chosen.prop.x, getGroundHeight(chosen.prop.x, chosen.prop.z) + 0.3, chosen.prop.z, 0.6);
    }
    this.syncInstances();
    return chosen.kind;
  }

  private vehicleTouchesCircle(
    physics: VehiclePhysics,
    x: number,
    z: number,
    extraMargin: number,
  ): boolean {
    const forwardX = Math.sin(physics.yaw);
    const forwardZ = Math.cos(physics.yaw);
    const halfSpan = physics.getAxleHalfSpan();
    const hitRadius = physics.getAxleRadius() + extraMargin;
    for (const sign of [1, -1] as const) {
      const axleX = physics.position.x + forwardX * halfSpan * sign;
      const axleZ = physics.position.z + forwardZ * halfSpan * sign;
      if (Math.hypot(x - axleX, z - axleZ) < hitRadius) return true;
    }
    return false;
  }

  private vehicleTouchesBox(
    physics: VehiclePhysics,
    box: BoxCollider,
    extraMargin: number,
  ): boolean {
    const forwardX = Math.sin(physics.yaw);
    const forwardZ = Math.cos(physics.yaw);
    const halfSpan = physics.getAxleHalfSpan();
    const axleRadius = physics.getAxleRadius();
    for (const sign of [1, -1] as const) {
      const axleX = physics.position.x + forwardX * halfSpan * sign;
      const axleZ = physics.position.z + forwardZ * halfSpan * sign;
      const closestX = Math.max(box.minX, Math.min(axleX, box.maxX));
      const closestZ = Math.max(box.minZ, Math.min(axleZ, box.maxZ));
      if (Math.hypot(axleX - closestX, axleZ - closestZ) < axleRadius + extraMargin) {
        return true;
      }
    }
    return false;
  }

  private knockUmbrella(
    umbrella: UmbrellaProp,
    velocityX: number,
    velocityZ: number,
    originX: number,
    originZ: number,
    speed: number,
  ): void {
    umbrella.pole.intact = false;
    umbrella.canopy.intact = false;
    umbrella.pole.settled = false;
    umbrella.canopy.settled = false;
    umbrella.circle.radius = 0;
    umbrella.circle.x = 99999;
    umbrella.circle.z = 99999;

    const outX = umbrella.x - originX;
    const outZ = umbrella.z - originZ;
    const length = Math.max(0.1, Math.hypot(outX, outZ));
    const directionX = outX / length;
    const directionZ = outZ / length;

    const pole = umbrella.pole;
    pole.vx = velocityX * 0.85 + directionX * (2.4 + speed * 0.16);
    pole.vz = velocityZ * 0.85 + directionZ * (2.4 + speed * 0.16);
    pole.vy = 2.6 + Math.min(4.2, speed * 0.18);
    pole.angPitch = (Math.random() - 0.5) * 8;
    pole.angYaw = (Math.random() - 0.5) * 6;
    pole.angRoll = (Math.random() - 0.5) * 8;

    const canopy = umbrella.canopy;
    canopy.vx = velocityX * 1.05 + directionX * (3.2 + speed * 0.22);
    canopy.vz = velocityZ * 1.05 + directionZ * (3.2 + speed * 0.22);
    canopy.vy = 3.4 + Math.min(4.8, speed * 0.2);
    canopy.angPitch = (Math.random() - 0.5) * 10;
    canopy.angYaw = (Math.random() - 0.5) * 7;
    canopy.angRoll = (Math.random() - 0.5) * 10;
  }

  private knockLounger(
    lounger: LoungerProp,
    velocityX: number,
    velocityZ: number,
    originX: number,
    originZ: number,
    speed: number,
  ): void {
    const body = lounger.body;
    body.intact = false;
    body.settled = false;
    lounger.box.minX = 99999;
    lounger.box.maxX = 99999;
    lounger.box.minZ = 99999;
    lounger.box.maxZ = 99999;

    const outX = lounger.x - originX;
    const outZ = lounger.z - originZ;
    const length = Math.max(0.1, Math.hypot(outX, outZ));
    body.vx = velocityX * 0.95 + (outX / length) * (2.3 + speed * 0.18);
    body.vz = velocityZ * 0.95 + (outZ / length) * (2.3 + speed * 0.18);
    body.vy = 2.8 + Math.min(4.2, speed * 0.18);
    body.angPitch = (Math.random() - 0.5) * 7;
    body.angYaw = (Math.random() - 0.5) * 5;
    body.angRoll = (Math.random() - 0.5) * 7;
  }

  private stepBody(body: BeachBody, dt: number, collision: CollisionWorld): void {
    body.vy -= GRAVITY * dt;
    body.x += body.vx * dt;
    body.y += body.vy * dt;
    body.z += body.vz * dt;
    body.pitch += body.angPitch * dt;
    body.yaw += body.angYaw * dt;
    body.roll += body.angRoll * dt;

    if (body.x > MAX_BEACH_X) {
      body.x = MAX_BEACH_X;
      body.vx *= -0.35;
    }
    if (body.x < 73) {
      body.x = 73;
      body.vx *= -0.35;
    }

    const resolved = collision.resolveHorizontalCircle(body.x, body.z, 0.3);
    if (resolved.collided) {
      body.x = resolved.x;
      body.z = resolved.z;
      body.vx *= -0.35;
      body.vz *= -0.35;
    }

    const quaternion = this.tmpQuaternion.setFromEuler(
      this.tmpEuler.set(body.pitch, body.yaw, body.roll, 'YXZ'),
    );
    const minOffset = this.computeLowestPoint(body, quaternion);
    const ground = getGroundHeight(body.x, body.z) + FLOOR_EPSILON;
    if (body.y + minOffset < ground) {
      body.y = ground - minOffset;
      if (body.vy < -0.65) {
        body.vy = -body.vy * RESTITUTION;
        body.vx *= 0.68;
        body.vz *= 0.68;
        body.angPitch *= 0.62;
        body.angYaw *= 0.62;
        body.angRoll *= 0.62;
      } else {
        body.vy = 0;
        body.vx *= Math.exp(-5.5 * dt);
        body.vz *= Math.exp(-5.5 * dt);
        body.angPitch *= Math.exp(-6 * dt);
        body.angYaw *= Math.exp(-6 * dt);
        body.angRoll *= Math.exp(-6 * dt);
        if (
          Math.hypot(body.vx, body.vz) < 0.1 &&
          Math.abs(body.vy) < 0.2 &&
          Math.abs(body.angPitch) + Math.abs(body.angYaw) + Math.abs(body.angRoll) < 0.12
        ) {
          body.vx = 0;
          body.vz = 0;
          body.vy = 0;
          body.angPitch = 0;
          body.angYaw = 0;
          body.angRoll = 0;
          body.settled = true;
        }
      }
    }
  }

  private computeLowestPoint(body: BeachBody, quaternion: THREE.Quaternion): number {
    let index = 0;
    for (const x of [body.localMinX, body.localMaxX]) {
      for (const y of [body.localMinY, body.localMaxY]) {
        for (const z of [body.localMinZ, body.localMaxZ]) {
          this.corners[index]!.set(x, y, z).applyQuaternion(quaternion);
          index++;
        }
      }
    }
    let lowest = Number.POSITIVE_INFINITY;
    for (const corner of this.corners) {
      if (corner.y < lowest) lowest = corner.y;
    }
    return lowest;
  }

  private syncInstances(): void {
    for (const body of this.bodies) {
      const quaternion = this.tmpQuaternion.setFromEuler(
        this.tmpEuler.set(body.pitch, body.yaw, body.roll, 'YXZ'),
      );
      this.tmpMatrix.compose(
        this.tmpVector.set(body.x, body.y, body.z),
        quaternion,
        new THREE.Vector3(1, 1, 1),
      );
      this.tmpOffset.makeTranslation(0, -body.pivotY, 0);
      this.tmpMatrix.multiply(this.tmpOffset);
      if (body.kind === 'pole') {
        this.pole.setMatrixAt(body.instanceIndex, this.tmpMatrix);
      } else if (body.kind === 'canopy') {
        this.canopy.setMatrixAt(body.instanceIndex, this.tmpMatrix);
      } else {
        this.lounger.setMatrixAt(body.instanceIndex, this.tmpMatrix);
      }
    }
    this.pole.instanceMatrix.needsUpdate = true;
    this.canopy.instanceMatrix.needsUpdate = true;
    this.lounger.instanceMatrix.needsUpdate = true;
    if (this.canopy.instanceColor) this.canopy.instanceColor.needsUpdate = true;

    for (const umbrella of this.umbrellas) {
      const pole = umbrella.pole;
      const ground = getGroundHeight(pole.x, pole.z);
      const scale = pole.intact ? 1 : 0.72;
      this.dummy.position.set(
        pole.x + SUN_SHADOW_DIR_X * 1.7 * scale,
        ground + 0.028,
        pole.z + SUN_SHADOW_DIR_Z * 1.7 * scale,
      );
      this.dummy.rotation.set(0, SUN_SHADOW_YAW, 0);
      this.dummy.scale.set(1.2 * scale, 1, 2.25 * scale);
      this.dummy.updateMatrix();
      this.shadow.setMatrixAt(umbrella.pole.spotIndex, this.dummy.matrix);
    }
    this.shadow.instanceMatrix.needsUpdate = true;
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
