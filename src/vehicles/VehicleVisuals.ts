import * as THREE from 'three';
import { type AssetLoader } from '../core/AssetLoader';
import { type VehicleDefinition } from './VehicleCatalog';
import { type VehiclePhysics } from './VehiclePhysics';

const HEADLIGHT_BEAM_LENGTH = 11.5;
const HEADLIGHT_BEAM_PITCH = 0.036; // slight ~2.1 deg downward tilt, kept above ground via shader fade

let sharedBeamGeometry: THREE.CylinderGeometry | null = null;
let sharedHeadFlareTexture: THREE.CanvasTexture | null = null;
let sharedBrakeHaloTexture: THREE.CanvasTexture | null = null;

function getHeadlightBeamGeometry(): THREE.CylinderGeometry {
  if (sharedBeamGeometry) return sharedBeamGeometry;
  const geo = new THREE.CylinderGeometry(0.085, 0.98, HEADLIGHT_BEAM_LENGTH, 24, 6, true);
  // Move top apex (r=0.085) to local origin and point bottom (r=0.98) forward along +Z
  geo.translate(0, -HEADLIGHT_BEAM_LENGTH * 0.5, 0);
  geo.rotateX(-Math.PI / 2);
  sharedBeamGeometry = geo;
  return sharedBeamGeometry;
}

function createRadialGlowTexture(innerRgba: string, midRgba: string, outerRgba: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 3, 64, 64, 60);
    grad.addColorStop(0.0, innerRgba);
    grad.addColorStop(0.35, midRgba);
    grad.addColorStop(1.0, outerRgba);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function getHeadFlareTexture(): THREE.CanvasTexture {
  if (!sharedHeadFlareTexture) {
    sharedHeadFlareTexture = createRadialGlowTexture(
      'rgba(255, 250, 232, 0.95)',
      'rgba(255, 235, 175, 0.45)',
      'rgba(255, 224, 140, 0.0)',
    );
  }
  return sharedHeadFlareTexture;
}

function getBrakeHaloTexture(): THREE.CanvasTexture {
  if (!sharedBrakeHaloTexture) {
    sharedBrakeHaloTexture = createRadialGlowTexture(
      'rgba(255, 58, 68, 0.98)',
      'rgba(255, 18, 30, 0.48)',
      'rgba(220, 0, 16, 0.0)',
    );
  }
  return sharedBrakeHaloTexture;
}

function createHeadlightBeamMaterial(originY: number): {
  material: THREE.ShaderMaterial;
  opacityUniform: THREE.IUniform<number>;
} {
  const opacityUniform: THREE.IUniform<number> = { value: 0.0 };
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uOpacity: opacityUniform,
      uBeamLength: { value: HEADLIGHT_BEAM_LENGTH },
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

      vec3 safeNormalize(vec3 v, vec3 fallback) {
        float lenSq = dot(v, v);
        return lenSq > 1e-8 ? v * inversesqrt(lenSq) : fallback;
      }

      void main() {
        vProgress = clamp(position.z / uBeamLength, 0.0, 1.0);
        // Track height in vehicle-root space across the fixed ~2.1 deg downward pitch
        vRootY = uOriginY + position.y * 0.99935 - position.z * 0.03599;
        vViewNormal = safeNormalize(normalMatrix * normal, vec3(0.0, 1.0, 0.0));
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewDir = safeNormalize(-mvPos.xyz, vec3(0.0, 0.0, 1.0));
        gl_Position = projectionMatrix * mvPos;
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
        vec3 n = safeNormalize(vViewNormal, vec3(0.0, 1.0, 0.0));
        vec3 v = safeNormalize(vViewDir, vec3(0.0, 0.0, 1.0));
        float ndotv = abs(dot(n, v));
        float fresnel = pow(max(ndotv, 1e-4), 1.65);
        float distFade = pow(max(1.0 - vProgress, 1e-4), 1.65) * smoothstep(0.0, 0.035, vProgress + 0.02);
        float groundFade = smoothstep(-0.04, 0.24, vRootY);
        float alpha = clamp(uOpacity * distFade * fresnel * groundFade, 0.0, 1.0);
        if (alpha <= 0.002) discard;
        vec3 col = mix(uColorNear, uColorFar, smoothstep(0.0, 0.85, vProgress));
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  return { material, opacityUniform };
}

interface WheelRig {
  steerPivot: THREE.Group;
  spinPivot: THREE.Group;
  wheelNode: THREE.Object3D;
}

/**
 * Estimates any baked Y-axis steering yaw inside a wheel's vertices via 2x2 XZ covariance
 * (e.g. car_sport.glb front wheels have a ~30 deg showroom pose baked into their mesh).
 * Returns the rotation.y needed to straighten the wheel axle back onto +X.
 */
function detectWheelUnbakeYaw(wheelNode: THREE.Object3D): number {
  wheelNode.updateMatrixWorld(true);
  const invWheel = new THREE.Matrix4().copy(wheelNode.matrixWorld).invert();
  const toWheel = new THREE.Matrix4();
  const v = new THREE.Vector3();

  const tireMeshes: THREE.Mesh[] = [];
  const allMeshes: THREE.Mesh[] = [];

  const hasTireMat = (mat: THREE.Material | THREE.Material[]): boolean => {
    const mats = Array.isArray(mat) ? mat : [mat];
    return mats.some((m) => /tire|tyre/i.test(m.name));
  };

  wheelNode.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry) {
      allMeshes.push(obj);
      if (hasTireMat(obj.material)) {
        tireMeshes.push(obj);
      }
    }
  });

  const sourceMeshes = tireMeshes.length > 0 ? tireMeshes : allMeshes;
  if (sourceMeshes.length === 0) return 0;

  let count = 0;
  let sumX = 0;
  let sumZ = 0;
  const xs: number[] = [];
  const zs: number[] = [];

  for (const mesh of sourceMeshes) {
    const pos = mesh.geometry.getAttribute('position');
    if (!pos) continue;
    toWheel.multiplyMatrices(invWheel, mesh.matrixWorld);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(toWheel);
      xs.push(v.x);
      zs.push(v.z);
      sumX += v.x;
      sumZ += v.z;
      count++;
    }
  }

  if (count < 6) return 0;

  const mx = sumX / count;
  const mz = sumZ / count;
  let cxx = 0;
  let czz = 0;
  let cxz = 0;
  for (let i = 0; i < count; i++) {
    const dx = xs[i]! - mx;
    const dz = zs[i]! - mz;
    cxx += dx * dx;
    czz += dz * dz;
    cxz += dx * dz;
  }
  cxx /= count;
  czz /= count;
  cxz /= count;

  const halfTrace = 0.5 * (cxx + czz);
  const diff = 0.5 * (cxx - czz);
  const disc = Math.sqrt(diff * diff + cxz * cxz);
  const lambdaMin = halfTrace - disc;
  const lambdaMax = halfTrace + disc;

  // Require clear cylinder anisotropy (diameter variance > axle width variance)
  if (lambdaMin <= 1e-7 || lambdaMax < lambdaMin * 1.35) return 0;

  // Eigenvector of smallest variance = wheel axle direction
  const ax1 = lambdaMin - czz;
  const az1 = cxz;
  const ax2 = cxz;
  const az2 = lambdaMin - cxx;
  const lenSq1 = ax1 * ax1 + az1 * az1;
  const lenSq2 = ax2 * ax2 + az2 * az2;

  let ax = lenSq1 >= lenSq2 ? ax1 : ax2;
  let az = lenSq1 >= lenSq2 ? az1 : az2;
  const len = Math.hypot(ax, az);
  if (len < 1e-8) return 0;
  ax /= len;
  az /= len;

  if (ax < 0) {
    ax = -ax;
    az = -az;
  }

  // Rotation around +Y by theta maps (ax, az) -> (ax*cos(theta)+az*sin(theta), -ax*sin(theta)+az*cos(theta)).
  // Solving -ax*sin(theta)+az*cos(theta) = 0 aligns the axle with +X.
  const unbakeYaw = Math.atan2(az, ax);
  return Math.abs(unbakeYaw) > 0.04 ? unbakeYaw : 0;
}

function setupWheelRig(wheelNode: THREE.Object3D | null): WheelRig | null {
  if (!wheelNode || !wheelNode.parent) return null;
  const parent = wheelNode.parent;

  const unbakeYaw = detectWheelUnbakeYaw(wheelNode);

  const steerPivot = new THREE.Group();
  steerPivot.name = `${wheelNode.name}_steer`;
  steerPivot.position.copy(wheelNode.position);

  const spinPivot = new THREE.Group();
  spinPivot.name = `${wheelNode.name}_spin`;

  steerPivot.add(spinPivot);
  parent.add(steerPivot);

  wheelNode.position.set(0, 0, 0);
  wheelNode.rotation.set(0, unbakeYaw, 0);
  spinPivot.add(wheelNode);

  return { steerPivot, spinPivot, wheelNode };
}

interface LightAnchors {
  headLeft: THREE.Vector3;
  headRight: THREE.Vector3;
  brakeLeft: THREE.Vector3;
  brakeRight: THREE.Vector3;
}

interface LightClusterAccum {
  sumX: number;
  sumY: number;
  extremeZ: number;
  count: number;
}

function detectLightAnchors(root: THREE.Object3D, def: VehicleDefinition): LightAnchors {
  root.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const toRoot = new THREE.Matrix4();
  const v = new THREE.Vector3();

  const headL: LightClusterAccum = { sumX: 0, sumY: 0, extremeZ: -Infinity, count: 0 };
  const headR: LightClusterAccum = { sumX: 0, sumY: 0, extremeZ: -Infinity, count: 0 };
  const brakeL: LightClusterAccum = { sumX: 0, sumY: 0, extremeZ: Infinity, count: 0 };
  const brakeR: LightClusterAccum = { sumX: 0, sumY: 0, extremeZ: Infinity, count: 0 };

  const hasMat = (mat: THREE.Material | THREE.Material[], names: readonly string[]): boolean => {
    const mats = Array.isArray(mat) ? mat : [mat];
    return mats.some((m) => names.includes(m.name));
  };

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry || !obj.material) return;
    const isHead = hasMat(obj.material, ['Headlight', 'lens']);
    const isBrake = hasMat(obj.material, ['Brakelight', 'tail']);
    if (!isHead && !isBrake) return;

    const pos = obj.geometry.getAttribute('position');
    if (!pos) return;

    toRoot.multiplyMatrices(invRoot, obj.matrixWorld);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(toRoot);
      if (isHead && v.z > 0.5) {
        if (v.x > 0.05) {
          headL.sumX += v.x;
          headL.sumY += v.y;
          headL.extremeZ = Math.max(headL.extremeZ, v.z);
          headL.count++;
        } else if (v.x < -0.05) {
          headR.sumX += v.x;
          headR.sumY += v.y;
          headR.extremeZ = Math.max(headR.extremeZ, v.z);
          headR.count++;
        }
      }
      if (isBrake && v.z < -0.5) {
        if (v.x > 0.05) {
          brakeL.sumX += v.x;
          brakeL.sumY += v.y;
          brakeL.extremeZ = Math.min(brakeL.extremeZ, v.z);
          brakeL.count++;
        } else if (v.x < -0.05) {
          brakeR.sumX += v.x;
          brakeR.sumY += v.y;
          brakeR.extremeZ = Math.min(brakeR.extremeZ, v.z);
          brakeR.count++;
        }
      }
    }
  });

  const w = def.entry.bounds.width;
  const h = def.entry.bounds.height;
  const l = def.entry.bounds.length;

  const headLeft =
    headL.count > 0
      ? new THREE.Vector3(headL.sumX / headL.count, headL.sumY / headL.count, headL.extremeZ + 0.02)
      : new THREE.Vector3(w * 0.3, h * 0.52, l * 0.46);
  const headRight =
    headR.count > 0
      ? new THREE.Vector3(headR.sumX / headR.count, headR.sumY / headR.count, headR.extremeZ + 0.02)
      : new THREE.Vector3(-w * 0.3, h * 0.52, l * 0.46);
  const brakeLeft =
    brakeL.count > 0
      ? new THREE.Vector3(brakeL.sumX / brakeL.count, brakeL.sumY / brakeL.count, brakeL.extremeZ - 0.075)
      : new THREE.Vector3(w * 0.3, h * 0.56, -l * 0.48);
  const brakeRight =
    brakeR.count > 0
      ? new THREE.Vector3(brakeR.sumX / brakeR.count, brakeR.sumY / brakeR.count, brakeR.extremeZ - 0.075)
      : new THREE.Vector3(-w * 0.3, h * 0.56, -l * 0.48);

  return { headLeft, headRight, brakeLeft, brakeRight };
}

export class VehicleVisuals {
  public readonly root: THREE.Object3D;
  public lightsOn = false;
  public lightbarActive = false;

  private readonly bodyNode: THREE.Object3D | null;
  private readonly bodyBaseY: number;
  private readonly wheelFL: WheelRig | null;
  private readonly wheelFR: WheelRig | null;
  private readonly wheelRL: WheelRig | null;
  private readonly wheelRR: WheelRig | null;

  private readonly headlightMats: THREE.MeshStandardMaterial[] = [];
  private readonly brakelightMats: THREE.MeshStandardMaterial[] = [];
  private readonly lightbarRedMats: THREE.MeshStandardMaterial[] = [];
  private readonly lightbarBlueMats: THREE.MeshStandardMaterial[] = [];

  private readonly headlightRig: THREE.Group;
  private readonly beamMat: THREE.ShaderMaterial;
  private readonly beamOpacityUniform: THREE.IUniform<number>;
  private readonly headFlareMat: THREE.SpriteMaterial;
  private readonly brakeHaloMat: THREE.SpriteMaterial;
  private readonly brakeHaloL: THREE.Sprite;
  private readonly brakeHaloR: THREE.Sprite;
  private readonly lightAnchors: LightAnchors;
  private lightbarTimer = 0;

  private constructor(
    root: THREE.Object3D,
    def: VehicleDefinition,
    paintHex?: string,
  ) {
    this.root = root;
    this.root.rotation.order = 'YXZ';

    this.bodyNode = root.getObjectByName('car_body') ?? null;
    this.bodyBaseY = this.bodyNode ? this.bodyNode.position.y : 0;
    if (this.bodyNode) {
      this.bodyNode.rotation.order = 'YXZ';
    }

    // Wrap each wheel in clean steerPivot (Y) -> spinPivot (X) -> wheelNode (unbaked Y)
    this.wheelFL = setupWheelRig(root.getObjectByName('wheel_fl') ?? null);
    this.wheelFR = setupWheelRig(root.getObjectByName('wheel_fr') ?? null);
    this.wheelRL = setupWheelRig(root.getObjectByName('wheel_rl') ?? null);
    this.wheelRR = setupWheelRig(root.getObjectByName('wheel_rr') ?? null);

    // Clone emissive / paint materials per vehicle instance so lighting/braking stays independent
    const clonedMatCache = new Map<THREE.Material, THREE.Material>();
    const cloneIfSpecial = (mat: THREE.Material): THREE.Material => {
      const existing = clonedMatCache.get(mat);
      if (existing) return existing;
      if (!(mat instanceof THREE.MeshStandardMaterial)) return mat;

      const name = mat.name;
      const isHead = name === 'Headlight' || name === 'lens';
      const isBrake = name === 'Brakelight' || name === 'tail' || name === 'brake3';
      const isRedBar = name === 'LightbarRed';
      const isBlueBar = name === 'LightbarBlue';
      const isPaint = Boolean(paintHex) && (name === 'paint' || name === 'Paint 1 Carmine');

      if (!isHead && !isBrake && !isRedBar && !isBlueBar && !isPaint) {
        return mat;
      }

      const cloned = mat.clone();
      clonedMatCache.set(mat, cloned);

      if (isPaint && paintHex) {
        cloned.color.set(paintHex);
      }
      if (isHead) {
        cloned.emissive.setHex(0xffe8a8);
        cloned.emissiveIntensity = 0.25;
        this.headlightMats.push(cloned);
      }
      if (isBrake) {
        if (cloned.emissiveMap) {
          cloned.emissiveMap = null;
          cloned.needsUpdate = true;
        }
        cloned.color.setHex(0xb80010);
        cloned.emissive.setHex(0xff000a);
        cloned.emissiveIntensity = 0.25;
        this.brakelightMats.push(cloned);
      }
      if (isRedBar) {
        cloned.emissive.setHex(0xff1a3c);
        cloned.emissiveIntensity = 0.25;
        this.lightbarRedMats.push(cloned);
      }
      if (isBlueBar) {
        cloned.emissive.setHex(0x2488ff);
        cloned.emissiveIntensity = 0.25;
        this.lightbarBlueMats.push(cloned);
      }

      return cloned;
    };

    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        if (Array.isArray(obj.material)) {
          obj.material = obj.material.map(cloneIfSpecial);
        } else if (obj.material) {
          obj.material = cloneIfSpecial(obj.material);
        }
      }
    });

    this.lightAnchors = detectLightAnchors(root, def);

    // Dual left & right forward volumetric headlight beams attached to root (immune to bodyRoll/bodyPitch)
    const beamAvgY = (this.lightAnchors.headLeft.y + this.lightAnchors.headRight.y) * 0.5;
    const beamSetup = createHeadlightBeamMaterial(beamAvgY);
    this.beamMat = beamSetup.material;
    this.beamOpacityUniform = beamSetup.opacityUniform;
    this.headFlareMat = new THREE.SpriteMaterial({
      map: getHeadFlareTexture(),
      color: 0xfff2c6,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    this.headlightRig = new THREE.Group();
    this.headlightRig.name = 'HeadlightBeams';
    this.headlightRig.visible = false;

    const beamGeo = getHeadlightBeamGeometry();
    for (const [anchor, yawSpread] of [
      [this.lightAnchors.headLeft, 0.018],
      [this.lightAnchors.headRight, -0.018],
    ] as const) {
      const cone = new THREE.Mesh(beamGeo, this.beamMat);
      cone.position.copy(anchor);
      cone.rotation.set(HEADLIGHT_BEAM_PITCH, yawSpread, 0);
      cone.renderOrder = 6;
      this.headlightRig.add(cone);

      const flare = new THREE.Sprite(this.headFlareMat);
      flare.position.copy(anchor);
      flare.scale.set(0.46, 0.32, 1);
      flare.renderOrder = 7;
      this.headlightRig.add(flare);
    }
    this.root.add(this.headlightRig);

    // Subtle left & right rear brake glow halos attached to bodyNode
    this.brakeHaloMat = new THREE.SpriteMaterial({
      map: getBrakeHaloTexture(),
      color: 0xff101c,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.brakeHaloL = new THREE.Sprite(this.brakeHaloMat);
    this.brakeHaloL.position.copy(this.lightAnchors.brakeLeft);
    this.brakeHaloL.scale.set(0.72, 0.44, 1);
    this.brakeHaloL.renderOrder = 7;
    this.brakeHaloL.visible = false;

    this.brakeHaloR = new THREE.Sprite(this.brakeHaloMat);
    this.brakeHaloR.position.copy(this.lightAnchors.brakeRight);
    this.brakeHaloR.scale.set(0.72, 0.44, 1);
    this.brakeHaloR.renderOrder = 7;
    this.brakeHaloR.visible = false;

    const brakeParent = this.bodyNode ?? this.root;
    brakeParent.add(this.brakeHaloL);
    brakeParent.add(this.brakeHaloR);
  }

  public static createSync(def: VehicleDefinition, paintHex?: string): VehicleVisuals {
    const cloned = def.gltf.scene.clone(true);
    cloned.name = `Vehicle_${def.tuning.id}`;
    return new VehicleVisuals(cloned, def, paintHex);
  }

  public static async create(
    assets: AssetLoader,
    def: VehicleDefinition,
    paintHex?: string,
  ): Promise<VehicleVisuals> {
    const gltf = await assets.loadGltf(def.entry.path);
    const cloned = gltf.scene.clone(true);
    cloned.name = `Vehicle_${def.tuning.id}`;
    return new VehicleVisuals(cloned, def, paintHex);
  }

  public getHeadlightWorldAnchors(
    leftOut: THREE.Vector3,
    rightOut: THREE.Vector3,
    forwardDirOut: THREE.Vector3,
  ): void {
    this.root.updateMatrixWorld(true);
    leftOut.copy(this.lightAnchors.headLeft).applyMatrix4(this.root.matrixWorld);
    rightOut.copy(this.lightAnchors.headRight).applyMatrix4(this.root.matrixWorld);
    forwardDirOut.set(0, -0.09, 1).normalize().transformDirection(this.root.matrixWorld);
  }

  public sync(physics: VehiclePhysics, dt: number, twilightFactor: number): void {
    const minYOffset = physics.def.entry.bounds.minY;
    this.root.position.set(
      physics.position.x,
      physics.position.y - minYOffset,
      physics.position.z,
    );
    this.root.rotation.set(physics.terrainPitch, physics.yaw, physics.terrainRoll);

    if (this.bodyNode) {
      this.bodyNode.position.y = this.bodyBaseY + physics.bodyHeave;
      this.bodyNode.rotation.x = physics.bodyPitch;
      this.bodyNode.rotation.z = physics.bodyRoll;
    }

    // Keep headlight rig level with terrain/heave, unaffected by bodyPitch/bodyRoll
    this.headlightRig.position.y = physics.bodyHeave;

    // Ackermann front wheel steer (steerPivot.Y) + clean axle rolling spin (spinPivot.X)
    const steer = physics.steerAngle;
    if (this.wheelFL) {
      this.wheelFL.steerPivot.rotation.y = steer > 0 ? steer * 1.08 : steer * 0.92;
      this.wheelFL.spinPivot.rotation.x = physics.frontWheelSpin;
    }
    if (this.wheelFR) {
      this.wheelFR.steerPivot.rotation.y = steer < 0 ? steer * 1.08 : steer * 0.92;
      this.wheelFR.spinPivot.rotation.x = physics.frontWheelSpin;
    }
    if (this.wheelRL) {
      this.wheelRL.spinPivot.rotation.x = physics.rearWheelSpin;
    }
    if (this.wheelRR) {
      this.wheelRR.spinPivot.rotation.x = physics.rearWheelSpin;
    }

    // Headlights & dual forward volumetric beams
    const headIntensity = this.lightsOn ? THREE.MathUtils.lerp(2.4, 3.8, twilightFactor) : 0.2;
    for (const m of this.headlightMats) {
      m.emissiveIntensity = headIntensity;
    }
    this.headlightRig.visible = this.lightsOn;
    if (this.lightsOn) {
      this.beamOpacityUniform.value = THREE.MathUtils.lerp(0.32, 0.56, twilightFactor);
      this.headFlareMat.opacity = THREE.MathUtils.lerp(0.45, 0.72, twilightFactor);
    } else {
      this.beamOpacityUniform.value = 0.0;
      this.headFlareMat.opacity = 0.0;
    }

    // Brakelights & subtle left/right rear glow halos (keep intensity <=2.8 so ACES keeps vivid crimson red)
    const brakingActive = physics.isBraking || physics.handbrake;
    const brakeIntensity = brakingActive
      ? 2.8
      : physics.isReversing
        ? 1.5
        : this.lightsOn
          ? 1.05
          : 0.25;
    for (const m of this.brakelightMats) {
      m.emissiveIntensity = brakeIntensity;
    }

    const haloOpacity = brakingActive
      ? THREE.MathUtils.lerp(0.7, 0.9, twilightFactor)
      : physics.isReversing
        ? 0.22
        : this.lightsOn
          ? THREE.MathUtils.lerp(0.14, 0.24, twilightFactor)
          : 0.0;
    this.brakeHaloMat.opacity = haloOpacity;
    const showHalos = haloOpacity > 0.01;
    this.brakeHaloL.visible = showHalos;
    this.brakeHaloR.visible = showHalos;

    // Police lightbar alternating double strobe
    if (physics.def.tuning.hasLightbar) {
      if (this.lightbarActive) {
        this.lightbarTimer += dt;
        const cycle = (this.lightbarTimer * 3.4) % 1;
        const redOn = (cycle >= 0.0 && cycle < 0.16) || (cycle >= 0.22 && cycle < 0.38);
        const blueOn = (cycle >= 0.5 && cycle < 0.66) || (cycle >= 0.72 && cycle < 0.88);
        for (const m of this.lightbarRedMats) {
          m.emissiveIntensity = redOn ? 6.2 : 0.3;
        }
        for (const m of this.lightbarBlueMats) {
          m.emissiveIntensity = blueOn ? 6.2 : 0.3;
        }
      } else {
        for (const m of this.lightbarRedMats) {
          m.emissiveIntensity = 0.25;
        }
        for (const m of this.lightbarBlueMats) {
          m.emissiveIntensity = 0.25;
        }
      }
    }
  }
}
