import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildArtDecoBuilding } from './buildings.ts';
import { ColliderWorld } from './collision.ts';
import { PALETTE, WORLD, type CarId } from './constants.ts';
import { mulberry32, pick, randRange } from './math.ts';

export interface RoadNode {
  x: number;
  z: number;
  next: number[];
}

export interface ParkedCarSpot {
  id: CarId;
  x: number;
  z: number;
  yaw: number;
}

export interface PropSpot {
  kind: 'hydrant' | 'crate';
  x: number;
  z: number;
  yaw: number;
}

export interface PedLoop {
  points: THREE.Vector2[];
}

const SUN_OFFSET = new THREE.Vector3(-58, 44, -62);

/** True when a coordinate falls on one of the cross streets (keep props off them). */
const crossStreet = (v: number): boolean => WORLD.roadCoords.some((c) => Math.abs(v - c) < 7);

function planeXZ(w: number, d: number, x: number, z: number, uvPerMeter: number): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(w, d);
  geo.rotateX(-Math.PI / 2);
  geo.translate(x, 0, z);
  const uv = geo.attributes.uv;
  if (uv) {
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, (uv.getX(i) ?? 0) * w * uvPerMeter, (uv.getY(i) ?? 0) * d * uvPerMeter);
    }
  }
  return geo;
}

function loadPbr(
  folder: string,
  uvPerMeter: number,
  tint?: number,
  roughness = 0.9,
): THREE.MeshStandardMaterial {
  const loader = new THREE.TextureLoader();
  const base = `/textures/${folder}/${folder}`;
  const map = loader.load(`${base}_diff_1k.jpg`);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(uvPerMeter, uvPerMeter);

  const rough = loader.load(`${base}_rough_1k.jpg`);
  rough.wrapS = THREE.RepeatWrapping;
  rough.wrapT = THREE.RepeatWrapping;
  rough.repeat.set(uvPerMeter, uvPerMeter);

  const normal = loader.load(`${base}_nor_gl_1k.jpg`);
  normal.wrapS = THREE.RepeatWrapping;
  normal.wrapT = THREE.RepeatWrapping;
  normal.repeat.set(uvPerMeter, uvPerMeter);

  return new THREE.MeshStandardMaterial({
    map,
    roughnessMap: rough,
    normalMap: normal,
    normalScale: new THREE.Vector2(0.7, 0.7),
    color: tint ?? 0xffffff,
    roughness,
    metalness: 0.03,
  });
}

function createSkyDome(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(420, 48, 32);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: new THREE.Color(PALETTE.skyTop) },
      midColor: { value: new THREE.Color(PALETTE.skyMid) },
      horizonColor: { value: new THREE.Color(PALETTE.skyHorizon) },
      sunDir: { value: new THREE.Vector3(-0.42, 0.16, -0.72).normalize() },
      sunColor: { value: new THREE.Color(0xffe6a8) },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 horizonColor;
      uniform vec3 sunDir;
      uniform vec3 sunColor;
      varying vec3 vWorldDir;
      void main() {
        vec3 d = normalize(vWorldDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 sky = mix(horizonColor, midColor, smoothstep(0.0, 0.25, h));
        sky = mix(sky, topColor, smoothstep(0.22, 0.8, h));
        float sd = max(dot(d, normalize(sunDir)), 0.0);
        sky += sunColor * pow(sd, 12.0) * 0.5;
        float core = smoothstep(0.9968, 0.9986, sd);
        sky = mix(sky, sunColor * 2.0, core);
        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

export class World {
  readonly colliders = new ColliderWorld();
  readonly roadSegments: { x1: number; z1: number; x2: number; z2: number }[] = [];
  readonly blocks: { cx: number; cz: number }[] = [];
  readonly nodes: RoadNode[] = [];
  readonly trafficLoops: THREE.Vector2[][] = [];
  readonly pedLoops: PedLoop[] = [];
  readonly propSpots: PropSpot[] = [];
  readonly parkedCars: ParkedCarSpot[] = [];
  readonly sun = new THREE.DirectionalLight(PALETTE.sun, 2.6);
  readonly focus = new THREE.Vector3();

  private sky: THREE.Mesh | null = null;
  private foam: THREE.Mesh | null = null;
  private readonly foamBaseX = WORLD.waterlineX - 1.4;
  private elapsed = 0;

  constructor(private readonly scene: THREE.Scene) {
    scene.fog = new THREE.FogExp2(PALETTE.fog, 0.0034);
  }

  async build(renderer: THREE.WebGLRenderer): Promise<void> {
    const rng = mulberry32(20260704);
    this.buildSky();
    await this.buildEnvironment(renderer);
    this.buildLights();
    this.buildGround();
    this.buildRoads();
    this.buildBlocks(rng);
    this.buildBeach();
    this.buildPalms(rng);
    this.buildFurniture(rng);
    this.buildGraph();
    this.buildSpots(rng);
  }

  private buildSky(): void {
    this.sky = createSkyDome();
    this.scene.add(this.sky);
  }

  private async buildEnvironment(renderer: THREE.WebGLRenderer): Promise<void> {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    try {
      const hdr = await new RGBELoader().loadAsync('/env/sunset.hdr');
      const rt = pmrem.fromEquirectangular(hdr);
      this.scene.environment = rt.texture;
      this.scene.environmentIntensity = 0.9;
      hdr.dispose();
    } catch {
      // Keep going with analytic lights only.
    } finally {
      pmrem.dispose();
    }
  }

  private buildLights(): void {
    const hemi = new THREE.HemisphereLight(0xffbe98, 0x5c6278, 1.05);
    this.scene.add(hemi);

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.left = -52;
    this.sun.shadow.camera.right = 52;
    this.sun.shadow.camera.top = 52;
    this.sun.shadow.camera.bottom = -52;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 190;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);
  }

  private buildGround(): void {
    // Distant land filler, kept west of the waterline so it never hides the sea.
    const base = new THREE.Mesh(
      new THREE.PlaneGeometry(1600, 1600),
      new THREE.MeshStandardMaterial({ color: 0xd8c9a8, roughness: 1 }),
    );
    base.rotation.x = -Math.PI / 2;
    base.position.set(WORLD.waterlineX - 800, -0.03, 0);
    base.name = 'base-land';
    this.scene.add(base);

    const groundMat = loadPbr('cobblestone_01', 0.22, 0xcfc4ae, 0.92);
    const ground = new THREE.Mesh(
      planeXZ(WORLD.beachStartX + 94, 260, (WORLD.beachStartX - 94) / 2, 0, 0.22),
      groundMat,
    );
    ground.position.y = 0;
    ground.receiveShadow = true;
    ground.name = 'city-ground';
    this.scene.add(ground);
  }

  private buildRoads(): void {
    const asphaltMat = loadPbr('asphalt_01', 0.16, 0xececf2, 0.88);
    const geos: THREE.BufferGeometry[] = [];
    const half = WORLD.cityHalf;

    // Vertical roads run full length; horizontal roads are split at intersections
    // so no two road quads ever overlap (avoids z-fighting).
    for (const x of WORLD.roadCoords) {
      geos.push(planeXZ(WORLD.road, half * 2, x, 0, 0.16));
      this.roadSegments.push({ x1: x, z1: -half, x2: x, z2: half });
    }
    const xs = WORLD.roadCoords;
    for (const z of WORLD.roadCoords) {
      for (let i = 0; i < xs.length; i++) {
        const a = xs[i] ?? 0;
        const b = xs[i + 1];
        const start = i === 0 ? -half : a + WORLD.road / 2;
        const end = b === undefined ? half : b - WORLD.road / 2;
        if (end - start <= 0.01) continue;
        geos.push(planeXZ(end - start, WORLD.road, (start + end) / 2, z, 0.16));
        this.roadSegments.push({ x1: start, z1: z, x2: end, z2: z });
      }
    }
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (merged) {
      const mesh = new THREE.Mesh(merged, asphaltMat);
      mesh.name = 'roads';
      mesh.position.y = 0.02;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    }

    this.buildRoadMarkings();
  }

  private buildRoadMarkings(): void {
    const centroids: number[] = [];
    for (const x of WORLD.roadCoords) for (const z of WORLD.roadCoords) centroids.push(x, z);

    const dashGeos: THREE.BufferGeometry[] = [];
    const paintGeos: THREE.BufferGeometry[] = [];
    const half = WORLD.cityHalf;
    const dashLen = 2.4;
    const gap = 4.6;

    // Centre dashes, skipped near intersections.
    const nearIntersection = (v: number): boolean => {
      for (const c of WORLD.roadCoords) if (Math.abs(c - v) < WORLD.road / 2 + 1.6) return true;
      return false;
    };

    for (const x of WORLD.roadCoords) {
      for (let z = -half + 4; z < half - 4; z += gap) {
        if (nearIntersection(z)) continue;
        dashGeos.push(planeXZ(0.22, dashLen, x, z, 1));
      }
    }
    for (const z of WORLD.roadCoords) {
      for (let x = -half + 4; x < half - 4; x += gap) {
        if (nearIntersection(x)) continue;
        dashGeos.push(planeXZ(dashLen, 0.22, x, z, 1));
      }
    }

    // Zebra crossings on all four approaches of every intersection.
    for (let i = 0; i < WORLD.roadCoords.length; i++) {
      for (let j = 0; j < WORLD.roadCoords.length; j++) {
        const cx = WORLD.roadCoords[i] ?? 0;
        const cz = WORLD.roadCoords[j] ?? 0;
        const off = WORLD.road / 2 + 1.9;
        for (let b = -4; b <= 4; b++) {
          const t = b * 1.35;
          paintGeos.push(planeXZ(1.0, 2.2, cx + off, cz + t, 1));
          paintGeos.push(planeXZ(1.0, 2.2, cx - off, cz + t, 1));
          paintGeos.push(planeXZ(2.2, 1.0, cx + t, cz + off, 1));
          paintGeos.push(planeXZ(2.2, 1.0, cx + t, cz - off, 1));
        }
      }
    }

    const addMerged = (geos: THREE.BufferGeometry[], color: number, y: number): void => {
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) return;
      const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.65, metalness: 0.02 });
      const mesh = new THREE.Mesh(merged, mat);
      mesh.position.y = y;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    };
    addMerged(dashGeos, PALETTE.paint, 0.031);
    addMerged(paintGeos, PALETTE.paintWhite, 0.032);
  }

  private buildBlocks(rng: () => number): void {
    const blockMat = loadPbr('cobblestone_01', 0.55, 0xe6dcc4, 0.9);
    const curbMat = new THREE.MeshStandardMaterial({ color: PALETTE.curb, roughness: 0.8 });
    const plinthGeos: THREE.BufferGeometry[] = [];
    const curbGeos: THREE.BufferGeometry[] = [];

    for (const cx of [-54, -18, 18, 54] as const) {
      for (const cz of [-54, -18, 18, 54] as const) {
        this.blocks.push({ cx, cz });
        const g = new THREE.BoxGeometry(WORLD.block, 0.14, WORLD.block);
        g.translate(cx, 0.07, cz);
        plinthGeos.push(g);

        // Curb lip around the plinth.
        const t = 0.34;
        const s = WORLD.block / 2;
        const edges = [
          { w: WORLD.block + t, d: t, x: cx, z: cz - s },
          { w: WORLD.block + t, d: t, x: cx, z: cz + s },
          { w: t, d: WORLD.block + t, x: cx - s, z: cz },
          { w: t, d: WORLD.block + t, x: cx + s, z: cz },
        ];
        for (const e of edges) {
          const cg = new THREE.BoxGeometry(e.w, 0.26, e.d);
          cg.translate(e.x, 0.13, e.z);
          curbGeos.push(cg);
        }

        this.buildBlockBuildings(cx, cz, rng);

        // Palm on every other sidewalk corner.
        if (rng() > 0.45) {
          const px = cx + (rng() > 0.5 ? 1 : -1) * 8.6;
          const pz = cz + (rng() > 0.5 ? 1 : -1) * 8.6;
          this.palmSpots.push({ x: px, z: pz, scale: randRange(rng, 0.85, 1.1), yaw: rng() * 6.28 });
          this.colliders.addSquare(px, pz, 0.34, 'palm');
        }
      }
    }

    const mergedPlinth = mergeGeometries(plinthGeos, false);
    for (const g of plinthGeos) g.dispose();
    if (mergedPlinth) {
      const mesh = new THREE.Mesh(mergedPlinth, blockMat);
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    }
    const mergedCurb = mergeGeometries(curbGeos, false);
    for (const g of curbGeos) g.dispose();
    if (mergedCurb) {
      const mesh = new THREE.Mesh(mergedCurb, curbMat);
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    }
  }

  private buildBlockBuildings(cx: number, cz: number, rng: () => number): void {
    const facing = cx >= 0 ? 0 : 1;
    const beachSide = cx === 54;
    const split = rng() > 0.55 && !beachSide;

    if (split) {
      const w = 9.2;
      const h1 = randRange(rng, 8.5, 14);
      const h2 = randRange(rng, 9.5, 16);
      for (const [idx, dx] of [-5.2, 5.2].entries()) {
        const bx = cx + dx;
        const h = idx === 0 ? h1 : h2;
        const group = buildArtDecoBuilding({
          cx: bx,
          cz,
          width: w,
          depth: 18.4,
          height: h,
          facing,
          rng,
          seed: Math.floor(rng() * 997),
        });
        this.scene.add(group);
        this.colliders.addSquare(bx, cz, w / 2 + 0.1, 'building');
        this.addTowerCollider(group, bx, cz);
      }
    } else {
      const h = beachSide ? randRange(rng, 14, 30) : randRange(rng, 9, 20);
      const group = buildArtDecoBuilding({
        cx,
        cz,
        width: 18.4,
        depth: 18.4,
        height: h,
        facing,
        rng,
        seed: Math.floor(rng() * 997),
      });
      this.scene.add(group);
      this.colliders.addSquare(cx, cz, 9.3, 'building');
      this.addTowerCollider(group, cx, cz);
    }
  }

  /** Round corner towers stick out of the square footprint - collider them. */
  private addTowerCollider(group: THREE.Group, cx: number, cz: number): void {
    const tower = group.userData.tower as { x: number; z: number; r: number } | undefined;
    if (!tower) return;
    this.colliders.addSquare(cx + tower.x, cz + tower.z, tower.r * 0.8, 'building');
  }

  private buildBeach(): void {
    const sand = new THREE.TextureLoader().load('/textures/aerial_beach_03/aerial_beach_03_diff_1k.jpg');
    sand.colorSpace = THREE.SRGBColorSpace;
    sand.wrapS = THREE.RepeatWrapping;
    sand.wrapT = THREE.RepeatWrapping;
    sand.repeat.set(3, 14);

    const beachGeo = planeXZ(
      WORLD.beachEndX - WORLD.beachStartX,
      300,
      (WORLD.beachStartX + WORLD.beachEndX) / 2,
      0,
      0.1,
    );
    const beachMat = new THREE.MeshStandardMaterial({ map: sand, color: 0xf3e2c2, roughness: 0.95 });
    const beach = new THREE.Mesh(beachGeo, beachMat);
    beach.name = 'beach';
    beach.position.y = 0.008;
    beach.receiveShadow = true;
    this.scene.add(beach);

    const oceanGeo = new THREE.PlaneGeometry(430, 1700);
    oceanGeo.rotateX(-Math.PI / 2);
    const oceanMat = new THREE.MeshStandardMaterial({
      color: 0x2f7fa8,
      roughness: 0.36,
      metalness: 0.06,
      envMapIntensity: 0.65,
    });
    const ocean = new THREE.Mesh(oceanGeo, oceanMat);
    ocean.name = 'ocean';
    ocean.position.set(WORLD.waterlineX + 215, -0.3, 0);
    this.scene.add(ocean);

    // Foam line: an animated alpha strip riding the waterline.
    const foamCanvas = document.createElement('canvas');
    foamCanvas.width = 256;
    foamCanvas.height = 64;
    const fctx = foamCanvas.getContext('2d');
    if (fctx) {
      const grad = fctx.createLinearGradient(0, 0, 256, 0);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(0.45, 'rgba(255,255,255,0.85)');
      grad.addColorStop(0.7, 'rgba(255,255,255,0.35)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      fctx.fillStyle = grad;
      fctx.fillRect(0, 0, 256, 64);
      fctx.fillStyle = 'rgba(255,255,255,0.55)';
      for (let i = 0; i < 90; i++) {
        const x = Math.random() * 256;
        const y = Math.random() * 64;
        fctx.beginPath();
        fctx.arc(x, y, Math.random() * 3.4 + 0.6, 0, Math.PI * 2);
        fctx.fill();
      }
    }
    const foamTex = new THREE.CanvasTexture(foamCanvas);
    foamTex.colorSpace = THREE.SRGBColorSpace;
    foamTex.wrapS = THREE.RepeatWrapping;
    foamTex.wrapT = THREE.RepeatWrapping;
    foamTex.repeat.set(6, 1);
    const foamMat = new THREE.MeshBasicMaterial({
      map: foamTex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      toneMapped: false,
    });
    const foamGeo = new THREE.PlaneGeometry(7, 240);
    foamGeo.rotateX(-Math.PI / 2);
    const foam = new THREE.Mesh(foamGeo, foamMat);
    foam.name = 'foam';
    foam.position.set(this.foamBaseX, 0.02, 0);
    this.scene.add(foam);
    this.foam = foam;

    // Lifeguard towers: pastel huts on stilts, the signature South Beach prop.
    const towerColors = [0xffd6a5, 0xa8e6cf, 0xffaaa5, 0xffe156];
    for (const [i, z] of [-48, 4, 52].entries()) {
      this.buildLifeguardTower(97, z, towerColors[i % towerColors.length] ?? 0xffd6a5);
    }

    // Beach umbrellas + towels.
    const rng = mulberry32(778);
    for (let i = 0; i < 9; i++) {
      const x = randRange(rng, 84, 100);
      const z = randRange(rng, -80, 80);
      this.buildUmbrella(x, z, pick(rng, towerColors));
    }

    // Palm plaza near the beach entrance.
    this.buildPlaza(88, 0);
  }

  private buildLifeguardTower(x: number, z: number, color: number): void {
    const group = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.8 });
    const white = new THREE.MeshStandardMaterial({ color: 0xfdf6ea, roughness: 0.7 });
    const deck = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.22, 3.4), mat);
    deck.position.y = 2.4;
    deck.castShadow = true;
    group.add(deck);
    const hut = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.9, 2.6), white);
    hut.position.y = 3.5;
    hut.castShadow = true;
    group.add(hut);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.18, 3.1), mat);
    roof.position.y = 4.6;
    roof.castShadow = true;
    group.add(roof);
    for (const [dx, dz] of [
      [-1.4, -1.4],
      [1.4, -1.4],
      [-1.4, 1.4],
      [1.4, 1.4],
    ] as const) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.4, 0.16), white);
      leg.position.set(dx, 1.2, dz);
      leg.castShadow = true;
      group.add(leg);
    }
    const ramp = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.1, 4.4), mat);
    ramp.position.set(0, 1.3, 3.2);
    ramp.rotation.x = -0.55;
    group.add(ramp);
    group.position.set(x, 0, z);
    this.scene.add(group);
    this.colliders.addSquare(x, z, 1.8, 'tower');
  }

  private buildUmbrella(x: number, z: number, color: number): void {
    const group = new THREE.Group();
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.05, 2.4, 6),
      new THREE.MeshStandardMaterial({ color: 0xf5f2ea, roughness: 0.6 }),
    );
    pole.position.y = 1.2;
    group.add(pole);
    const canopy = new THREE.Mesh(
      new THREE.ConeGeometry(1.6, 0.62, 10, 1, true),
      new THREE.MeshStandardMaterial({ color, roughness: 0.72, side: THREE.DoubleSide }),
    );
    canopy.position.y = 2.5;
    canopy.castShadow = true;
    group.add(canopy);
    const towel = new THREE.Mesh(
      new THREE.BoxGeometry(1.0, 0.03, 2.0),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }),
    );
    towel.position.set(1.7, 0.02, 0.4);
    group.add(towel);
    group.position.set(x, 0, z);
    this.scene.add(group);
  }

  private buildPlaza(x: number, z: number): void {
    const plaza = new THREE.Mesh(
      new THREE.CylinderGeometry(9, 9.4, 0.34, 32),
      new THREE.MeshStandardMaterial({ color: 0xe9dfc8, roughness: 0.85 }),
    );
    plaza.position.set(x, 0.17, z);
    plaza.receiveShadow = true;
    this.scene.add(plaza);
    const fountain = new THREE.Mesh(
      new THREE.CylinderGeometry(2.4, 2.8, 0.9, 20),
      new THREE.MeshStandardMaterial({ color: 0xbfe4ef, roughness: 0.35, metalness: 0.2 }),
    );
    fountain.position.set(x, 0.5, z);
    this.scene.add(fountain);
    this.colliders.addSquare(x, z, 2.9, 'barrier');

    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      this.palmSpots.push({
        x: x + Math.cos(a) * 6.6,
        z: z + Math.sin(a) * 6.6,
        scale: randRange(mulberry32(i + 3), 0.9, 1.15),
        yaw: a,
      });
    }
  }

  private readonly palmSpots: { x: number; z: number; scale: number; yaw: number }[] = [];

  private buildPalms(rng: () => number): void {
    // Boulevard palms, kept clear of the cross streets.
    for (let z = -78; z <= 78; z += 11) {
      if (crossStreet(z)) continue;
      for (const x of [64.6, 79.4]) {
        if (crossStreet(x)) continue;
        this.palmSpots.push({
          x: x + randRange(rng, -0.5, 0.5),
          z: z + randRange(rng, -0.6, 0.6),
          scale: randRange(rng, 0.9, 1.25),
          yaw: rng() * Math.PI * 2,
        });
        this.colliders.addSquare(x, z, 0.36, 'palm');
      }
    }

    const count = this.palmSpots.length;
    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.34, 6.4, 7, 1);
    trunkGeo.translate(0, 3.2, 0);
    const frondGeo = this.buildFrondCluster();
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x9c7a54, roughness: 0.92 });
    const leafMat = new THREE.MeshStandardMaterial({
      color: PALETTE.palmLeaf,
      roughness: 0.85,
      side: THREE.DoubleSide,
    });

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
    const fronds = new THREE.InstancedMesh(frondGeo, leafMat, count);
    trunks.castShadow = true;
    fronds.castShadow = true;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      const spot = this.palmSpots[i];
      if (!spot) continue;
      p.set(spot.x, 0, spot.z);
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), spot.yaw);
      s.set(spot.scale, spot.scale, spot.scale);
      m.compose(p, q, s);
      trunks.setMatrixAt(i, m);
      fronds.setMatrixAt(i, m);
    }
    trunks.instanceMatrix.needsUpdate = true;
    fronds.instanceMatrix.needsUpdate = true;
    this.scene.add(trunks);
    this.scene.add(fronds);
  }

  private buildFrondCluster(): THREE.BufferGeometry {
    const geos: THREE.BufferGeometry[] = [];
    const leafCount = 9;
    for (let i = 0; i < leafCount; i++) {
      const leaf = new THREE.PlaneGeometry(0.62, 3.1, 1, 5);
      const pos = leaf.attributes.position;
      if (pos) {
        for (let v = 0; v < pos.count; v++) {
          const y = pos.getY(v) ?? 0;
          const t = (y + 1.55) / 3.1;
          pos.setZ(v, t * t * 1.5);
          pos.setX(v, (pos.getX(v) ?? 0) * (1 - t * 0.55));
        }
      }
      leaf.rotateX(-Math.PI / 2);
      leaf.translate(0, 6.2, 0);
      leaf.rotateY((i / leafCount) * Math.PI * 2);
      geos.push(leaf);
    }
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    return merged ?? new THREE.BufferGeometry();
  }

  private buildFurniture(rng: () => number): void {
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x3c3f47, roughness: 0.6, metalness: 0.4 });
    const glowMat = new THREE.MeshStandardMaterial({
      color: 0xfff0c8,
      emissive: 0xffc36b,
      emissiveIntensity: 2.2,
    });
    const poles: THREE.BufferGeometry[] = [];
    const heads: THREE.BufferGeometry[] = [];
    for (let z = -72; z <= 72; z += 18) {
      if (crossStreet(z)) continue;
      for (const x of [63.4, 80.6]) {
        if (crossStreet(x)) continue;
        const pole = new THREE.CylinderGeometry(0.09, 0.12, 5.4, 6);
        pole.translate(x, 2.7, z);
        poles.push(pole);
        const head = new THREE.SphereGeometry(0.22, 8, 6);
        head.translate(x, 5.5, z);
        heads.push(head);
        this.colliders.addSquare(x, z, 0.18, 'palm');
      }
    }
    const pm = mergeGeometries(poles, false);
    for (const g of poles) g.dispose();
    if (pm) {
      const mesh = new THREE.Mesh(pm, poleMat);
      mesh.castShadow = true;
      this.scene.add(mesh);
    }
    const hm = mergeGeometries(heads, false);
    for (const g of heads) g.dispose();
    if (hm) this.scene.add(new THREE.Mesh(hm, glowMat));

    // Guard rails closing the west / north / south edges of the district.
    const railMat = new THREE.MeshStandardMaterial({ color: 0xe8e2d6, roughness: 0.55, metalness: 0.3 });
    const railGeos: THREE.BufferGeometry[] = [];
    const half = WORLD.cityHalf + 1.2;
    for (let x = -half; x <= 78; x += 4) {
      const post = new THREE.BoxGeometry(0.12, 1.0, 0.12);
      post.translate(x, 0.5, -half);
      railGeos.push(post);
    }
    for (const z of [-half, half]) {
      const bar = new THREE.BoxGeometry(half + 79, 0.1, 0.1);
      bar.translate((-half + 78) / 2, 0.92, z);
      railGeos.push(bar);
    }
    const bar = new THREE.BoxGeometry(0.1, 0.1, half * 2);
    bar.translate(-half, 0.92, 0);
    railGeos.push(bar);
    const posts = new THREE.BoxGeometry(0.12, 1.0, 0.12);
    posts.translate(-half, 0.5, 0);
    railGeos.push(posts);
    const mergedRail = mergeGeometries(railGeos, false);
    for (const g of railGeos) g.dispose();
    if (mergedRail) {
      const mesh = new THREE.Mesh(mergedRail, railMat);
      mesh.castShadow = true;
      this.scene.add(mesh);
    }
    // Walls (invisible) instead of per-post colliders.
    this.colliders.add(-half - 1, -half, -half, half, 'barrier');
    this.colliders.add(-half, 78, half, half + 1, 'barrier');
    this.colliders.add(-half, 78, -half - 1, -half, 'barrier');
    // Deep-water boundary.
    this.colliders.add(WORLD.waterlineX + 2, WORLD.waterlineX + 60, -200, 200, 'barrier');

    // Parked cars along the coastal boulevard.
    const spots: { id: CarId; z: number }[] = [
      { id: 'sport', z: -34 },
      { id: 'sedan', z: -14 },
      { id: 'suv', z: 6 },
      { id: 'sedan', z: 26 },
      { id: 'suv', z: 46 },
      { id: 'police', z: -58 },
    ];
    for (const spot of spots) {
      this.parkedCars.push({ id: spot.id, x: 69.6, z: spot.z, yaw: Math.PI });
    }
    // A couple of cars parked inland so the grid does not feel empty.
    this.parkedCars.push({ id: 'sedan', x: -30.2, z: 0, yaw: Math.PI / 2 });
    this.parkedCars.push({ id: 'sport', x: 0, z: -30.2, yaw: 0 });
    void rng;
  }

  private buildGraph(): void {
    const coords = WORLD.roadCoords;
    const index = new Map<string, number>();
    coords.forEach((x, i) => {
      coords.forEach((z, j) => {
        index.set(`${i}:${j}`, this.nodes.length);
        this.nodes.push({ x, z, next: [] });
      });
    });
    const link = (a: number, b: number): void => {
      const na = this.nodes[a];
      const nb = this.nodes[b];
      if (!na || !nb) return;
      na.next.push(b);
      nb.next.push(a);
    };
    for (let i = 0; i < coords.length; i++) {
      for (let j = 0; j < coords.length; j++) {
        const id = index.get(`${i}:${j}`) ?? -1;
        if (id < 0) continue;
        const right = index.get(`${i + 1}:${j}`);
        const down = index.get(`${i}:${j + 1}`);
        if (right !== undefined) link(id, right);
        if (down !== undefined) link(id, down);
      }
    }

    const nodeAt = (x: number, z: number): THREE.Vector2 =>
      new THREE.Vector2(x, z);

    // Two rectangular traffic circuits, one hugging the beach, one inland.
    this.trafficLoops.push([
      nodeAt(72, -72),
      nodeAt(72, 72),
      nodeAt(36, 72),
      nodeAt(36, -72),
    ]);
    this.trafficLoops.push([
      nodeAt(-72, -36),
      nodeAt(-36, -36),
      nodeAt(-36, 0),
      nodeAt(0, 0),
      nodeAt(0, 36),
      nodeAt(-72, 36),
    ]);

    // Sidewalk loops for pedestrians: one rectangle per selected block.
    for (const [cx, cz] of [
      [-54, -18],
      [18, 54],
      [54, 18],
      [-18, -54],
      [54, -18],
      [-54, 54],
    ] as const) {
      const r = 10.8;
      this.pedLoops.push({
        points: [
          new THREE.Vector2(cx - r, cz - r),
          new THREE.Vector2(cx + r, cz - r),
          new THREE.Vector2(cx + r, cz + r),
          new THREE.Vector2(cx - r, cz + r),
        ],
      });
    }
  }

  private buildSpots(rng: () => number): void {
    // Destructible props hugging the coastal boulevard curbs (drivable line).
    for (let z = -70; z <= 70; z += 9) {
      if (crossStreet(z)) continue;
      this.propSpots.push({
        kind: z % 18 === 0 ? 'hydrant' : 'crate',
        x: 66.6,
        z: z + randRange(rng, -1.2, 1.2),
        yaw: rng() * 6.28,
      });
    }
    for (let x = -66; x <= 60; x += 22) {
      if (crossStreet(x)) continue;
      this.propSpots.push({
        kind: 'crate',
        x: x + randRange(rng, -2, 2),
        z: 28.2,
        yaw: rng() * 6.28,
      });
    }
  }

  nearestNode(x: number, z: number): RoadNode {
    let best = this.nodes[0] ?? { x: 0, z: 0, next: [] };
    let bestD = Infinity;
    for (const n of this.nodes) {
      const d = (n.x - x) ** 2 + (n.z - z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = n;
      }
    }
    return best;
  }

  /** Keeps the sky, sun and ocean foam anchored around the player. */
  update(dt: number, focus: THREE.Vector3): void {
    this.elapsed += dt;
    this.focus.copy(focus);
    this.sky?.position.set(focus.x, 0, focus.z);

    const sx = Math.round(focus.x / 4) * 4;
    const sz = Math.round(focus.z / 4) * 4;
    this.sun.position.set(sx + SUN_OFFSET.x, SUN_OFFSET.y, sz + SUN_OFFSET.z);
    this.sun.target.position.set(sx, 0, sz);
    this.sun.target.updateMatrixWorld();

    if (this.foam) {
      this.foam.position.x = this.foamBaseX + Math.sin(this.elapsed * 0.55) * 1.4;
      const mat = this.foam.material;
      if (mat instanceof THREE.MeshBasicMaterial && mat.map) {
        mat.map.offset.x = (this.elapsed * 0.012) % 1;
      }
    }
  }
}
