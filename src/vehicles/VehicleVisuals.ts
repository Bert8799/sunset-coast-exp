import * as THREE from 'three';
import { type AssetLoader } from '../core/AssetLoader';
import { type VehicleDefinition } from './VehicleCatalog';
import { type VehiclePhysics } from './VehiclePhysics';
import { SUN_SHADOW_DIR_X, SUN_SHADOW_DIR_Z, SUN_SHADOW_YAW } from '../world/SunShadow';

const BEAM_LENGTH = 11.5;
const BEAM_PITCH = 0.036;
const BEAM_YAW_SPREAD = 0.018;
const MIN_GROUND_OFFSET = 0;

const BRAKE_NAMES = new Set(['Brakelight', 'tail', 'brake3']);
const HEADLIGHT_NAMES = new Set(['Headlight', 'lens']);

interface WheelRig {
  steerPivot: THREE.Group;
  spinPivot: THREE.Group;
  wheelNode: THREE.Object3D;
}

interface LightAnchors {
  headLeft: THREE.Vector3;
  headRight: THREE.Vector3;
  brakeLeft: THREE.Vector3;
  brakeRight: THREE.Vector3;
}

function radialTexture(inner: string, middle: string, outer: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  if (context) {
    const gradient = context.createRadialGradient(64, 64, 3, 64, 64, 60);
    gradient.addColorStop(0, inner);
    gradient.addColorStop(0.36, middle);
    gradient.addColorStop(1, outer);
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

let headlightFlareTexture: THREE.CanvasTexture | null = null;
let brakeHaloTexture: THREE.CanvasTexture | null = null;
let reverseHaloTexture: THREE.CanvasTexture | null = null;

function getHeadlightFlareTexture(): THREE.CanvasTexture {
  if (!headlightFlareTexture) {
    headlightFlareTexture = radialTexture(
      'rgba(255, 250, 232, 0.95)',
      'rgba(255, 235, 175, 0.45)',
      'rgba(255, 224, 140, 0)',
    );
  }
  return headlightFlareTexture;
}

function getBrakeHaloTexture(): THREE.CanvasTexture {
  if (!brakeHaloTexture) {
    brakeHaloTexture = radialTexture(
      'rgba(255, 58, 68, 0.98)',
      'rgba(255, 18, 30, 0.48)',
      'rgba(220, 0, 16, 0)',
    );
  }
  return brakeHaloTexture;
}

function getReverseHaloTexture(): THREE.CanvasTexture {
  if (!reverseHaloTexture) {
    reverseHaloTexture = radialTexture(
      'rgba(255, 255, 246, 0.94)',
      'rgba(255, 244, 210, 0.42)',
      'rgba(255, 235, 190, 0)',
    );
  }
  return reverseHaloTexture;
}

let beamGeometry: THREE.CylinderGeometry | null = null;

function getBeamGeometry(): THREE.CylinderGeometry {
  if (!beamGeometry) {
    beamGeometry = new THREE.CylinderGeometry(0.085, 0.98, BEAM_LENGTH, 20, 5, true);
    beamGeometry.translate(0, -BEAM_LENGTH * 0.5, 0);
    beamGeometry.rotateX(-Math.PI / 2);
  }
  return beamGeometry;
}

function createBeamMaterial(originY: number): {
  material: THREE.ShaderMaterial;
  opacity: THREE.IUniform<number>;
} {
  const opacity: THREE.IUniform<number> = { value: 0 };
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uOpacity: opacity,
      uBeamLength: { value: BEAM_LENGTH },
      uOriginY: { value: originY },
      uColorNear: { value: new THREE.Color(0xfff5d6) },
      uColorFar: { value: new THREE.Color(0xffe19c) },
    },
    vertexShader: /* glsl */ `
      uniform float uBeamLength;
      uniform float uOriginY;
      varying float vProgress;
      varying float vRootY;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;

      void main() {
        vProgress = clamp(position.z / uBeamLength, 0.0, 1.0);
        vRootY = uOriginY + position.y - position.z * 0.036;
        vViewNormal = normalize(normalMatrix * normal);
        vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
        vViewDir = normalize(-viewPosition.xyz);
        gl_Position = projectionMatrix * viewPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      uniform vec3 uColorNear;
      uniform vec3 uColorFar;
      varying float vProgress;
      varying float vRootY;
      varying vec3 vViewNormal;
      varying vec3 vViewDir;

      vec3 safeNormalize(vec3 v, vec3 fallback) {
        float lenSq = dot(v, v);
        return lenSq > 1e-8 ? v * inversesqrt(lenSq) : fallback;
      }

      void main() {
        float rim = pow(
          max(
            abs(dot(
              safeNormalize(vViewNormal, vec3(0.0, 0.0, 1.0)),
              safeNormalize(vViewDir, vec3(0.0, 0.0, 1.0))
            )),
            0.0001
          ),
          1.65
        );
        float distanceFade =
          pow(max(1.0 - vProgress, 0.0001), 1.65) * smoothstep(0.0, 0.035, vProgress + 0.02);
        float groundFade = smoothstep(-0.04, 0.24, vRootY);
        float alpha = uOpacity * distanceFade * rim * groundFade;
        if (alpha <= 0.002) discard;
        gl_FragColor = vec4(mix(uColorNear, uColorFar, smoothstep(0.0, 0.85, vProgress)), alpha);
      }
    `,
  });
  return { material, opacity };
}

/**
 * Some showroom GLBs bake a steering pose into the front wheel vertices.
 * Find the axle direction from the smallest XZ covariance eigenvector and
 * rotate the wheel mesh back onto the car's local X axis.
 */
function detectBakedWheelYaw(wheel: THREE.Object3D): number {
  wheel.updateMatrixWorld(true);
  const inverse = new THREE.Matrix4().copy(wheel.matrixWorld).invert();
  const transform = new THREE.Matrix4();
  const vertex = new THREE.Vector3();
  const tireMeshes: THREE.Mesh[] = [];
  const allMeshes: THREE.Mesh[] = [];

  wheel.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    allMeshes.push(object);
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    if (materials.some((material) => /tire|tyre/i.test(material?.name ?? ''))) {
      tireMeshes.push(object);
    }
  });

  const meshes = tireMeshes.length > 0 ? tireMeshes : allMeshes;
  const pointsX: number[] = [];
  const pointsZ: number[] = [];
  let sumX = 0;
  let sumZ = 0;

  for (const mesh of meshes) {
    const positions = mesh.geometry.getAttribute('position');
    if (!positions) continue;
    transform.multiplyMatrices(inverse, mesh.matrixWorld);
    for (let i = 0; i < positions.count; i++) {
      vertex.fromBufferAttribute(positions, i).applyMatrix4(transform);
      pointsX.push(vertex.x);
      pointsZ.push(vertex.z);
      sumX += vertex.x;
      sumZ += vertex.z;
    }
  }

  const count = pointsX.length;
  if (count < 6) return 0;
  const meanX = sumX / count;
  const meanZ = sumZ / count;
  let xx = 0;
  let zz = 0;
  let xz = 0;
  for (let i = 0; i < count; i++) {
    const dx = pointsX[i]! - meanX;
    const dz = pointsZ[i]! - meanZ;
    xx += dx * dx;
    zz += dz * dz;
    xz += dx * dz;
  }
  xx /= count;
  zz /= count;
  xz /= count;

  const halfTrace = 0.5 * (xx + zz);
  const difference = 0.5 * (xx - zz);
  const discriminant = Math.sqrt(difference * difference + xz * xz);
  const minimum = halfTrace - discriminant;
  const maximum = halfTrace + discriminant;
  if (minimum <= 1e-7 || maximum < minimum * 1.35) return 0;

  const candidateAX = minimum - zz;
  const candidateAZ = xz;
  const candidateBX = xz;
  const candidateBZ = minimum - xx;
  const lengthA = candidateAX * candidateAX + candidateAZ * candidateAZ;
  const lengthB = candidateBX * candidateBX + candidateBZ * candidateBZ;
  let axleX = lengthA >= lengthB ? candidateAX : candidateBX;
  let axleZ = lengthA >= lengthB ? candidateAZ : candidateBZ;
  const length = Math.hypot(axleX, axleZ);
  if (length < 1e-8) return 0;
  axleX /= length;
  axleZ /= length;
  if (axleX < 0) {
    axleX = -axleX;
    axleZ = -axleZ;
  }

  const yaw = Math.atan2(axleZ, axleX);
  return Math.abs(yaw) > 0.04 ? yaw : 0;
}

function setupWheelRig(
  root: THREE.Object3D,
  name: string,
  center: { x: number; y: number; z: number },
  radius: number,
): WheelRig | null {
  const wheelNode = root.getObjectByName(name);
  if (!wheelNode) return null;

  const bakedYaw = detectBakedWheelYaw(wheelNode);
  const steerPivot = new THREE.Group();
  steerPivot.name = `${name}_steer`;
  steerPivot.position.set(center.x, center.y, center.z);

  const spinPivot = new THREE.Group();
  spinPivot.name = `${name}_spin`;

  root.add(steerPivot);
  steerPivot.add(spinPivot);
  spinPivot.add(wheelNode);
  wheelNode.position.set(0, 0, 0);
  wheelNode.rotation.set(0, bakedYaw, 0);
  wheelNode.scale.setScalar(1);

  wheelNode.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(wheelNode);
  const size = bounds.getSize(new THREE.Vector3());
  const measuredRadius = Math.max(size.y, size.z) * 0.5;
  if (measuredRadius > 1e-4) {
    wheelNode.scale.setScalar(radius / measuredRadius);
  }

  return { steerPivot, spinPivot, wheelNode };
}

interface LightCluster {
  sumX: number;
  sumY: number;
  extremeZ: number;
  count: number;
}

function detectLightAnchors(root: THREE.Object3D, definition: VehicleDefinition): LightAnchors {
  root.updateMatrixWorld(true);
  const inverse = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const transform = new THREE.Matrix4();
  const vertex = new THREE.Vector3();

  const headLeft: LightCluster = { sumX: 0, sumY: 0, extremeZ: -Infinity, count: 0 };
  const headRight: LightCluster = { sumX: 0, sumY: 0, extremeZ: -Infinity, count: 0 };
  const brakeLeft: LightCluster = { sumX: 0, sumY: 0, extremeZ: Infinity, count: 0 };
  const brakeRight: LightCluster = { sumX: 0, sumY: 0, extremeZ: Infinity, count: 0 };

  const materialNames = (object: THREE.Mesh): string[] => {
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    return materials.map((material) => material?.name ?? '');
  };

  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const names = materialNames(object);
    const head = names.some((name) => HEADLIGHT_NAMES.has(name));
    const brake = names.some((name) => BRAKE_NAMES.has(name));
    if (!head && !brake) return;
    const positions = object.geometry.getAttribute('position');
    if (!positions) return;
    transform.multiplyMatrices(inverse, object.matrixWorld);
    for (let i = 0; i < positions.count; i++) {
      vertex.fromBufferAttribute(positions, i).applyMatrix4(transform);
      if (head && vertex.z > 0.5) {
        const cluster = vertex.x > 0.05 ? headLeft : vertex.x < -0.05 ? headRight : null;
        if (cluster) {
          cluster.sumX += vertex.x;
          cluster.sumY += vertex.y;
          cluster.extremeZ = Math.max(cluster.extremeZ, vertex.z);
          cluster.count++;
        }
      }
      if (brake && vertex.z < -0.5) {
        const cluster = vertex.x > 0.05 ? brakeLeft : vertex.x < -0.05 ? brakeRight : null;
        if (cluster) {
          cluster.sumX += vertex.x;
          cluster.sumY += vertex.y;
          cluster.extremeZ = Math.min(cluster.extremeZ, vertex.z);
          cluster.count++;
        }
      }
    }
  });

  const { width, height, length } = definition.entry.bounds;
  return {
    headLeft:
      headLeft.count > 0
        ? new THREE.Vector3(
            headLeft.sumX / headLeft.count,
            headLeft.sumY / headLeft.count,
            headLeft.extremeZ + 0.02,
          )
        : new THREE.Vector3(width * 0.3, height * 0.52, length * 0.46),
    headRight:
      headRight.count > 0
        ? new THREE.Vector3(
            headRight.sumX / headRight.count,
            headRight.sumY / headRight.count,
            headRight.extremeZ + 0.02,
          )
        : new THREE.Vector3(-width * 0.3, height * 0.52, length * 0.46),
    brakeLeft:
      brakeLeft.count > 0
        ? new THREE.Vector3(
            brakeLeft.sumX / brakeLeft.count,
            brakeLeft.sumY / brakeLeft.count,
            brakeLeft.extremeZ - 0.075,
          )
        : new THREE.Vector3(width * 0.3, height * 0.56, -length * 0.48),
    brakeRight:
      brakeRight.count > 0
        ? new THREE.Vector3(
            brakeRight.sumX / brakeRight.count,
            brakeRight.sumY / brakeRight.count,
            brakeRight.extremeZ - 0.075,
          )
        : new THREE.Vector3(-width * 0.3, height * 0.56, -length * 0.48),
  };
}

export class VehicleVisuals {
  /** Extinguish every light without changing the car's paint into a burnt shell. */
  setDestroyed() {
    this.lightbarActive = this.lightsOn = false;
    this.headlightRig.visible = false;
    this.beamOpacity.value = 0;
    this.flareMaterial.opacity = 0;
    this.brakeHaloMaterial.opacity = 0;
    this.reverseHaloMaterial.opacity = 0;
    for (const halo of [...this.brakeHalos, ...this.reverseHalos]) halo.visible = false;
    for (const material of this.headlightMaterials) material.emissiveIntensity = 0;
    for (const material of this.brakeMaterials) material.emissiveIntensity = 0;
    for (const material of this.lightbarRedMaterials) material.emissiveIntensity = 0;
    for (const material of this.lightbarBlueMaterials) material.emissiveIntensity = 0;
  }

  public readonly root: THREE.Object3D;
  public readonly shadow: THREE.Mesh;
  public lightsOn = false;
  public lightbarActive = false;

  private readonly definition: VehicleDefinition;
  private readonly bodyNode: THREE.Object3D | null;
  private readonly bodyBaseY: number;
  private readonly wheelFL: WheelRig | null;
  private readonly wheelFR: WheelRig | null;
  private readonly wheelRL: WheelRig | null;
  private readonly wheelRR: WheelRig | null;
  private readonly anchors: LightAnchors;
  private readonly headlightRig: THREE.Group;
  private readonly headlightMaterial: THREE.ShaderMaterial;
  private readonly beamOpacity: THREE.IUniform<number>;
  private readonly flareMaterial: THREE.SpriteMaterial;
  private readonly brakeHaloMaterial: THREE.SpriteMaterial;
  private readonly brakeHalos: THREE.Sprite[] = [];
  private readonly reverseHaloMaterial: THREE.SpriteMaterial;
  private readonly reverseHalos: THREE.Sprite[] = [];
  private readonly headlightMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly brakeMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly lightbarRedMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly lightbarBlueMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly groundOffset: number;
  private lightbarTime = 0;

  private constructor(
    root: THREE.Object3D,
    definition: VehicleDefinition,
    paintHex: string | undefined,
    assets: AssetLoader,
  ) {
    this.root = root;
    this.definition = definition;
    this.root.rotation.order = 'YXZ';
    this.bodyNode = root.getObjectByName('car_body') ?? null;
    this.bodyBaseY = this.bodyNode?.position.y ?? 0;
    if (this.bodyNode) this.bodyNode.rotation.order = 'YXZ';

    this.wheelFL = setupWheelRig(root, 'wheel_fl', definition.wheels.fl, definition.wheels.fl.radius);
    this.wheelFR = setupWheelRig(root, 'wheel_fr', definition.wheels.fr, definition.wheels.fr.radius);
    this.wheelRL = setupWheelRig(root, 'wheel_rl', definition.wheels.rl, definition.wheels.rl.radius);
    this.wheelRR = setupWheelRig(root, 'wheel_rr', definition.wheels.rr, definition.wheels.rr.radius);

    const materialCache = new Map<THREE.Material, THREE.Material>();
    const tinted = (material: THREE.Material): THREE.Material => {
      const cached = materialCache.get(material);
      if (cached) return cached;
      if (!(material instanceof THREE.MeshStandardMaterial)) return material;

      const name = material.name;
      const isPaint = Boolean(paintHex) && /paint/i.test(name);
      const isHeadlight = HEADLIGHT_NAMES.has(name);
      const isBrake = BRAKE_NAMES.has(name);
      const isLightbarRed = name === 'LightbarRed';
      const isLightbarBlue = name === 'LightbarBlue';
      if (!isPaint && !isHeadlight && !isBrake && !isLightbarRed && !isLightbarBlue) {
        return material;
      }

      const clone = material.clone();
      materialCache.set(material, clone);
      if (isPaint && paintHex) clone.color.set(paintHex);
      if (isHeadlight) {
        clone.emissive.setHex(0xffe8a8);
        clone.emissiveIntensity = 0.25;
        this.headlightMaterials.push(clone);
      }
      if (isBrake) {
        clone.emissiveMap = null;
        clone.color.setHex(0xb80010);
        clone.emissive.setHex(0xff000a);
        clone.emissiveIntensity = 0.2;
        clone.needsUpdate = true;
        this.brakeMaterials.push(clone);
      }
      if (isLightbarRed) {
        clone.emissive.setHex(0xff1a3c);
        clone.emissiveIntensity = 0.2;
        this.lightbarRedMaterials.push(clone);
      }
      if (isLightbarBlue) {
        clone.emissive.setHex(0x2488ff);
        clone.emissiveIntensity = 0.2;
        this.lightbarBlueMaterials.push(clone);
      }
      return clone;
    };

    root.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      object.castShadow = true;
      object.receiveShadow = true;
      if (Array.isArray(object.material)) {
        object.material = object.material.map(tinted);
      } else if (object.material) {
        object.material = tinted(object.material);
      }
    });

    this.anchors = detectLightAnchors(root, definition);

    root.updateMatrixWorld(true);
    const wheelBottom = Math.min(
      ...[this.wheelFL, this.wheelFR, this.wheelRL, this.wheelRR]
        .filter((rig): rig is WheelRig => rig !== null)
        .map((rig) => new THREE.Box3().setFromObject(rig.wheelNode).min.y),
    );
    this.groundOffset = Number.isFinite(wheelBottom)
      ? Math.max(MIN_GROUND_OFFSET, -wheelBottom)
      : Math.max(0, -definition.entry.bounds.minY);

    const beamOriginY = (this.anchors.headLeft.y + this.anchors.headRight.y) * 0.5;
    const beam = createBeamMaterial(beamOriginY);
    this.headlightMaterial = beam.material;
    this.beamOpacity = beam.opacity;

    this.flareMaterial = new THREE.SpriteMaterial({
      map: getHeadlightFlareTexture(),
      color: 0xfff2c6,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.headlightRig = new THREE.Group();
    this.headlightRig.name = 'HeadlightBeams';
    this.headlightRig.visible = false;
    for (const [anchor, spread] of [
      [this.anchors.headLeft, BEAM_YAW_SPREAD],
      [this.anchors.headRight, -BEAM_YAW_SPREAD],
    ] as const) {
      const cone = new THREE.Mesh(getBeamGeometry(), this.headlightMaterial);
      cone.position.copy(anchor);
      cone.rotation.set(BEAM_PITCH, spread, 0);
      cone.renderOrder = 6;
      this.headlightRig.add(cone);

      const flare = new THREE.Sprite(this.flareMaterial);
      flare.position.copy(anchor);
      flare.scale.set(0.46, 0.32, 1);
      flare.renderOrder = 7;
      this.headlightRig.add(flare);
    }
    this.root.add(this.headlightRig);

    this.brakeHaloMaterial = new THREE.SpriteMaterial({
      map: getBrakeHaloTexture(),
      color: 0xff101c,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const brakeParent = this.bodyNode ?? this.root;
    for (const anchor of [this.anchors.brakeLeft, this.anchors.brakeRight]) {
      const halo = new THREE.Sprite(this.brakeHaloMaterial);
      halo.position.copy(anchor);
      halo.scale.set(0.7, 0.42, 1);
      halo.renderOrder = 7;
      halo.visible = false;
      brakeParent.add(halo);
      this.brakeHalos.push(halo);
    }

    this.reverseHaloMaterial = new THREE.SpriteMaterial({
      map: getReverseHaloTexture(),
      color: 0xfff8e8,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    for (const anchor of [this.anchors.brakeLeft, this.anchors.brakeRight]) {
      const halo = new THREE.Sprite(this.reverseHaloMaterial);
      halo.position.copy(anchor);
      halo.position.y -= 0.06;
      halo.scale.set(0.46, 0.3, 1);
      halo.renderOrder = 7;
      halo.visible = false;
      brakeParent.add(halo);
      this.reverseHalos.push(halo);
    }

    this.shadow = this.createShadow(assets);
  }

  public static async create(
    assets: AssetLoader,
    definition: VehicleDefinition,
    paintHex?: string,
  ): Promise<VehicleVisuals> {
    const gltf = await assets.loadGltfById(definition.handling.id);
    const root = gltf.scene.clone(true);
    root.name = `Vehicle_${definition.handling.id}`;
    return new VehicleVisuals(root, definition, paintHex, assets);
  }

  public getHeadlightWorldAnchors(
    leftOut: THREE.Vector3,
    rightOut: THREE.Vector3,
    forwardOut: THREE.Vector3,
  ): void {
    this.root.updateMatrixWorld(true);
    leftOut.copy(this.anchors.headLeft).applyMatrix4(this.root.matrixWorld);
    rightOut.copy(this.anchors.headRight).applyMatrix4(this.root.matrixWorld);
    forwardOut.set(0, -0.09, 1).normalize().transformDirection(this.root.matrixWorld);
  }

  public sync(physics: VehiclePhysics, dt: number, twilightFactor: number): void {
    this.root.position.set(
      physics.position.x,
      physics.position.y + this.groundOffset,
      physics.position.z,
    );
    this.root.rotation.set(physics.terrainPitch, physics.yaw, physics.terrainRoll);

    if (this.bodyNode) {
      this.bodyNode.position.y = this.bodyBaseY + physics.bodyHeave;
      this.bodyNode.rotation.x = physics.bodyPitch;
      this.bodyNode.rotation.z = physics.bodyRoll;
    }
    this.headlightRig.position.y = physics.bodyHeave;

    const steer = physics.steerAngle;
    if (this.wheelFL) {
      this.wheelFL.steerPivot.rotation.y = steer;
      this.wheelFL.spinPivot.rotation.x = physics.frontWheelSpin % (Math.PI * 2);
    }
    if (this.wheelFR) {
      this.wheelFR.steerPivot.rotation.y = steer;
      this.wheelFR.spinPivot.rotation.x = physics.frontWheelSpin % (Math.PI * 2);
    }
    if (this.wheelRL) {
      this.wheelRL.spinPivot.rotation.x = physics.rearWheelSpin % (Math.PI * 2);
    }
    if (this.wheelRR) {
      this.wheelRR.spinPivot.rotation.x = physics.rearWheelSpin % (Math.PI * 2);
    }

    const headIntensity = this.lightsOn
      ? THREE.MathUtils.lerp(2.4, 3.8, twilightFactor)
      : 0.2;
    for (const material of this.headlightMaterials) {
      material.emissiveIntensity = headIntensity;
    }
    this.headlightRig.visible = this.lightsOn;
    this.beamOpacity.value = this.lightsOn
      ? THREE.MathUtils.lerp(0.32, 0.56, twilightFactor)
      : 0;
    this.flareMaterial.opacity = this.lightsOn
      ? THREE.MathUtils.lerp(0.45, 0.72, twilightFactor)
      : 0;

    const braking = physics.isBraking || physics.handbrake;
    const brakeIntensity = braking ? 2.8 : physics.isReversing ? 1.5 : this.lightsOn ? 1.05 : 0.25;
    for (const material of this.brakeMaterials) {
      material.emissiveIntensity = brakeIntensity;
    }
    this.brakeHaloMaterial.opacity = braking
      ? THREE.MathUtils.lerp(0.7, 0.9, twilightFactor)
      : physics.isReversing
        ? 0.22
        : this.lightsOn
          ? THREE.MathUtils.lerp(0.14, 0.24, twilightFactor)
          : 0;
    const brakeHaloVisible = this.brakeHaloMaterial.opacity > 0.01;
    for (const halo of this.brakeHalos) halo.visible = brakeHaloVisible;

    const reversing = physics.isReversing && !braking;
    this.reverseHaloMaterial.opacity = reversing
      ? THREE.MathUtils.lerp(0.22, 0.5, twilightFactor)
      : 0;
    const reverseVisible = reversing;
    for (const halo of this.reverseHalos) halo.visible = reverseVisible;

    if (this.definition.handling.hasLightbar) {
      if (this.lightbarActive) {
        this.lightbarTime += dt;
        const cycle = (this.lightbarTime * 3.4) % 1;
        const redOn = (cycle >= 0 && cycle < 0.16) || (cycle >= 0.22 && cycle < 0.38);
        const blueOn = (cycle >= 0.5 && cycle < 0.66) || (cycle >= 0.72 && cycle < 0.88);
        for (const material of this.lightbarRedMaterials) {
          material.emissiveIntensity = redOn ? 6.2 : 0.3;
        }
        for (const material of this.lightbarBlueMaterials) {
          material.emissiveIntensity = blueOn ? 6.2 : 0.3;
        }
      } else {
        for (const material of this.lightbarRedMaterials) material.emissiveIntensity = 0.2;
        for (const material of this.lightbarBlueMaterials) material.emissiveIntensity = 0.2;
      }
    }

    const shadowLength = this.definition.entry.bounds.length;
    const shadowOffset = shadowLength * 0.12;
    this.shadow.position.set(
      physics.position.x + SUN_SHADOW_DIR_X * shadowOffset,
      physics.position.y + 0.022,
      physics.position.z + SUN_SHADOW_DIR_Z * shadowOffset,
    );
    this.shadow.rotation.y = SUN_SHADOW_YAW;
    this.shadow.scale.set(1.25, 1, 1.35);
  }

  private createShadow(assets: AssetLoader): THREE.Mesh {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const context = canvas.getContext('2d');
    if (context) {
      const gradient = context.createRadialGradient(64, 64, 8, 64, 64, 62);
      gradient.addColorStop(0, 'rgba(4, 7, 11, 0.82)');
      gradient.addColorStop(0.58, 'rgba(4, 7, 11, 0.42)');
      gradient.addColorStop(1, 'rgba(4, 7, 11, 0)');
      context.fillStyle = gradient;
      context.fillRect(0, 0, 128, 128);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = assets.trackMaterial(
      new THREE.MeshBasicMaterial({
        map: texture,
        color: 0x080b10,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        polygonOffset: true,
        polygonOffsetFactor: -6,
      }),
    );
    const geometry = new THREE.PlaneGeometry(
      this.definition.entry.bounds.width * 1.2,
      this.definition.entry.bounds.length * 1.12,
    );
    geometry.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = 3;
    return mesh;
  }
}
