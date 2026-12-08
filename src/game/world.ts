import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { OCEAN_UNIFORMS, createOceanGeometry, createOceanMaterial } from './ocean.ts';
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
  /** Test hooks: freeze the sea so wave motion can be measured in isolation. */
  wavesPaused = false;

  setWaveTime(t: number): void {
    OCEAN_UNIFORMS.uTime.value = t;
  }

  waterInfo(): { shader: boolean; vertices: number; time: number; waves: number } {
    return {
      shader: this.oceanMaterial?.isShaderMaterial === true,
      vertices: this.oceanVertices,
      time: Math.round((OCEAN_UNIFORMS.uTime.value ?? 0) * 100) / 100,
      waves: 3,
    };
  }

  /** Bookkeeping so the compliance tests can verify the brief's landmarks. */
  readonly features = {
    park: false,
    cafes: 0,
    portholes: 0,
    skyline: false,
    roundabout: false,
    seawall: false,
    curvedBoulevard: false,
  };

  private sky: THREE.Mesh | null = null;
  private foam: THREE.Mesh | null = null;
  private oceanMaterial: THREE.ShaderMaterial | null = null;
  oceanVertices = 0;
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
    this.buildSeawall();
    this.buildPark();
    this.buildPalms(rng);
    this.buildCafeSeating();
    this.buildRoundabout();
    this.buildFurniture(rng);
    this.buildSkyline();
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
    // so no two road quads ever overlap (avoids z-fighting). The coastal
    // boulevard (x = 72) is a gentle S-curve that meets every block corner dead
    // on, so the cross streets and the road graph stay valid.
    for (const x of WORLD.roadCoords) {
      if (x === 72) {
        const ribbon = this.buildCurvedBoulevard(x, half);
        if (ribbon) {
          geos.push(ribbon);
          this.features.curvedBoulevard = true;
        }
      } else {
        geos.push(planeXZ(WORLD.road, half * 2, x, 0, 0.16));
      }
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

  /** Lateral offset of the winding boulevard at a given z (0 at intersections). */
  boulevardOffset(z: number): number {
    return 2.4 * Math.sin((Math.PI * 2 * z) / 72);
  }

  private buildCurvedBoulevard(x: number, half: number): THREE.BufferGeometry | null {
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const step = 2;
    let vi = 0;
    for (let z = -half; z <= half; z += step) {
      const cx = x + this.boulevardOffset(z);
      positions.push(cx - WORLD.road / 2, 0, z, cx + WORLD.road / 2, 0, z);
      uvs.push(0, z * 0.16, 1, z * 0.16);
      if (vi > 0) {
        const a = vi - 2;
        const b = vi - 1;
        const c = vi;
        const d = vi + 1;
        indices.push(a, c, b, b, c, d);
      }
      vi += 2;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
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
        const dx = x === 72 ? this.boulevardOffset(z) : 0;
        dashGeos.push(planeXZ(0.22, dashLen, x + dx, z, 1));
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
        this.features.portholes += (group.userData.portholes as number) ?? 0;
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
      this.features.portholes += (group.userData.portholes as number) ?? 0;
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
      104 - WORLD.beachStartX,
      300,
      (WORLD.beachStartX + 104) / 2,
      0,
      0.1,
    );
    const beachMat = new THREE.MeshStandardMaterial({ map: sand, color: 0xf3e2c2, roughness: 0.95 });
    const beach = new THREE.Mesh(beachGeo, beachMat);
    beach.name = 'beach';
    beach.position.y = 0.008;
    beach.receiveShadow = true;
    this.scene.add(beach);

    const oceanMat = createOceanMaterial();
    this.oceanMaterial = oceanMat;
    this.oceanVertices = createOceanGeometry().attributes.position?.count ?? 0;
    const ocean = new THREE.Mesh(createOceanGeometry(), oceanMat);
    ocean.name = 'ocean';
    ocean.position.set(WORLD.waterlineX + 215, -0.3, 0);
    ocean.frustumCulled = false;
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
        // The centre junction is a roundabout: no through node, so A* routes
        // around the island instead of driving into it.
        if (i === 2 && j === 2) return;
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
      nodeAt(-36, 36),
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


  /** Sloped seawall from the sand down to the waterline, with a low lip. */
  private buildSeawall(): void {
    this.features.seawall = true;
    const startX = 104;
    const endX = 110;
    const drop = 0.3;
    const length = 260;

    // Ramp face.
    const rampGeo = new THREE.PlaneGeometry(endX - startX, length, 1, 1);
    rampGeo.rotateX(-Math.PI / 2);
    const pos = rampGeo.attributes.position;
    if (pos) {
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i) + (startX + endX) / 2;
        const t = (x - startX) / (endX - startX);
        pos.setY(i, -drop * t);
      }
    }
    const ramp = new THREE.Mesh(
      rampGeo,
      new THREE.MeshStandardMaterial({ color: 0xd8ccb4, roughness: 0.9 }),
    );
    ramp.position.set((startX + endX) / 2, 0.02, 0);
    ramp.receiveShadow = true;
    this.scene.add(ramp);

    // Lip along the top of the slope, with two gaps used as beach stairs.
    const lipMat = new THREE.MeshStandardMaterial({ color: 0xe8e0cf, roughness: 0.8 });
    const geos: THREE.BufferGeometry[] = [];
    for (let z = -length / 2; z < length / 2; z += 4) {
      if (Math.abs(z - 20) < 3 || Math.abs(z + 40) < 3) continue;
      const g = new THREE.BoxGeometry(0.5, 0.32, 3.6);
      g.translate(startX, 0.16, z + 2);
      geos.push(g);
    }
    // Stairs at the two gaps.
    for (const z0 of [20, -40]) {
      for (let i = 0; i < 4; i++) {
        const g = new THREE.BoxGeometry(0.9, 0.09, 5.4);
        g.translate(startX + 0.6 + i * 0.9, 0.06 - i * 0.07, z0);
        geos.push(g);
      }
    }
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (merged) {
      const mesh = new THREE.Mesh(merged, lipMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    }
  }

  /** Green seaside park between the boulevard and the sand. */
  private buildPark(): void {
    this.features.park = true;
    const cx = 89;
    const cz = -42;
    const w = 22;
    const d = 34;

    const grass = new THREE.Mesh(
      new THREE.BoxGeometry(w, 0.12, d),
      new THREE.MeshStandardMaterial({ color: 0x3f7a44, roughness: 0.95 }),
    );
    grass.position.set(cx, 0.07, cz);
    grass.receiveShadow = true;
    this.scene.add(grass);

    // Path crossing the lawn.
    const pathMat = new THREE.MeshStandardMaterial({ color: 0xd9cbb0, roughness: 0.9 });
    const pathA = new THREE.Mesh(new THREE.BoxGeometry(w - 2, 0.14, 2.4), pathMat);
    pathA.position.set(cx, 0.09, cz);
    pathA.receiveShadow = true;
    this.scene.add(pathA);
    const pathB = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.14, d - 2), pathMat);
    pathB.position.set(cx, 0.09, cz);
    pathB.receiveShadow = true;
    this.scene.add(pathB);

    // Trees: trunk + two canopy blobs.
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4c33, roughness: 0.9 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x4c8a4f, roughness: 0.9 });
    const spots: [number, number][] = [
      [cx - 7, cz - 12],
      [cx + 7, cz - 12],
      [cx - 7, cz + 12],
      [cx + 7, cz + 12],
      [cx, cz - 15],
    ];
    for (const [x, z] of spots) {
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.32, 3.2, 7), trunkMat);
      trunk.position.set(x, 1.6, z);
      trunk.castShadow = true;
      this.scene.add(trunk);
      for (const [dy, r] of [
        [3.6, 1.9],
        [4.6, 1.4],
      ] as const) {
        const canopy = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0), leafMat);
        canopy.position.set(x, dy, z);
        canopy.castShadow = true;
        this.scene.add(canopy);
      }
      this.colliders.addSquare(x, z, 0.4, 'palm');
    }

    // Benches along the paths.
    const benchMat = new THREE.MeshStandardMaterial({ color: 0x8a6a45, roughness: 0.85 });
    for (const [x, z, rot] of [
      [cx - 3, cz - 6, 0],
      [cx + 3, cz + 6, 0],
      [cx - 3, cz + 6, Math.PI],
      [cx + 3, cz - 6, Math.PI],
    ] as const) {
      const bench = new THREE.Group();
      const seat = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.12, 0.6), benchMat);
      seat.position.y = 0.45;
      const back = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.5, 0.1), benchMat);
      back.position.set(0, 0.7, -0.25);
      bench.add(seat, back);
      for (const side of [-1, 1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.45, 0.12), benchMat);
        leg.position.set(side * 0.8, 0.22, 0);
        bench.add(leg);
      }
      bench.position.set(x, 0.12, z);
      bench.rotation.y = rot;
      bench.castShadow = true;
      this.scene.add(bench);
    }
  }

  /** Cafe terraces along the boulevard: table, chairs, umbrella, cups. */
  private buildCafeSeating(): void {
    const tableMat = new THREE.MeshStandardMaterial({ color: 0xf1e6d2, roughness: 0.6 });
    const chairMat = new THREE.MeshStandardMaterial({ color: 0x2f6f6a, roughness: 0.8 });
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xe8e2d4, roughness: 0.5 });
    const rng = mulberry32(4242);
    const colors = [0xff9f7a, 0xffd166, 0x7dd3c0, 0xf5a3c7];

    for (let z = -60; z <= 60; z += 24) {
      const x = 65.1;
      const group = new THREE.Group();
      const table = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 0.07, 14), tableMat);
      table.position.y = 0.74;
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 0.72, 8), chairMat);
      leg.position.y = 0.36;
      group.add(table, leg);

      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + 0.4;
        const chair = new THREE.Group();
        const seat = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.06, 0.44), chairMat);
        seat.position.y = 0.45;
        const back = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.42, 0.05), chairMat);
        back.position.set(0, 0.66, -0.2);
        chair.add(seat, back);
        chair.position.set(Math.cos(a) * 0.95, 0, Math.sin(a) * 0.95);
        chair.rotation.y = -a + Math.PI / 2;
        group.add(chair);
      }

      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 2.6, 6), poleMat);
      pole.position.y = 1.3;
      const canopy = new THREE.Mesh(
        new THREE.ConeGeometry(1.5, 0.45, 10),
        new THREE.MeshStandardMaterial({ color: pick(rng, colors), roughness: 0.75, side: THREE.DoubleSide }),
      );
      canopy.position.y = 2.55;
      canopy.castShadow = true;
      group.add(pole, canopy);

      // Cups on the table.
      for (let i = 0; i < 2; i++) {
        const cup = new THREE.Mesh(
          new THREE.CylinderGeometry(0.06, 0.05, 0.12, 8),
          new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 }),
        );
        cup.position.set((i - 0.5) * 0.3, 0.84, 0.16);
        group.add(cup);
      }

      group.position.set(x, 0.14, z);
      this.scene.add(group);
      this.colliders.addSquare(x, z, 0.5, 'prop');
      this.features.cafes++;
    }
  }

  /** Central palm roundabout: paved ring, kerb, planted island with palms. */
  private buildRoundabout(): void {
    this.features.roundabout = true;
    const ring = new THREE.Mesh(
      new THREE.CylinderGeometry(3.4, 3.6, 0.34, 28),
      new THREE.MeshStandardMaterial({ color: 0xd9cdb6, roughness: 0.85 }),
    );
    ring.position.set(0, 0.17, 0);
    ring.receiveShadow = true;
    ring.castShadow = true;
    this.scene.add(ring);
    this.colliders.addSquare(0, 0, 3.4, 'barrier');

    const soil = new THREE.Mesh(
      new THREE.CylinderGeometry(2.7, 2.7, 0.2, 24),
      new THREE.MeshStandardMaterial({ color: 0x3f7a44, roughness: 0.95 }),
    );
    soil.position.set(0, 0.4, 0);
    this.scene.add(soil);

    const fountain = new THREE.Mesh(
      new THREE.CylinderGeometry(0.9, 1.1, 0.7, 16),
      new THREE.MeshStandardMaterial({ color: 0xbfe4ef, roughness: 0.35, metalness: 0.2 }),
    );
    fountain.position.set(0, 0.75, 0);
    this.scene.add(fountain);

    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.4;
      this.palmSpots.push({
        x: Math.cos(a) * 2.1,
        z: Math.sin(a) * 2.1,
        scale: randRange(mulberry32(31 + i), 0.8, 0.95),
        yaw: a,
      });
    }
  }

  /** Distant skyline: low-poly towers fading into the haze. */
  private buildSkyline(): void {
    const rng = mulberry32(9090);
    const mat = new THREE.MeshStandardMaterial({ color: 0x8b96ab, roughness: 0.95 });
    const geos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 46; i++) {
      const a = (i / 46) * Math.PI * 2 + randRange(rng, -0.03, 0.03);
      const r = randRange(rng, 235, 330);
      const x = Math.cos(a) * r - 20;
      const z = Math.sin(a) * r;
      if (x > 120) continue;
      const w = randRange(rng, 10, 22);
      const d = randRange(rng, 10, 22);
      const h = randRange(rng, 18, 74);
      const g = new THREE.BoxGeometry(w, h, d);
      g.translate(x, h / 2 - 0.3, z);
      geos.push(g);
    }
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (merged) {
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = 'skyline';
      this.scene.add(mesh);
      this.features.skyline = true;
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

    if (this.oceanMaterial && !this.wavesPaused) {
      OCEAN_UNIFORMS.uTime.value += dt;
    }
    if (this.foam) {
      this.foam.position.x = this.foamBaseX + Math.sin(this.elapsed * 0.55) * 1.4;
      const mat = this.foam.material;
      if (mat instanceof THREE.MeshBasicMaterial && mat.map) {
        mat.map.offset.x = (this.elapsed * 0.012) % 1;
      }
    }
  }
}
