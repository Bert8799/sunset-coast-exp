import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { Pedestrian, TrafficCar, type PedContext } from './ai.ts';
import { CombatFx, PickupManager } from './combat.ts';
import { GameAudio } from './audio.ts';
import { ChaseCamera } from './camera.ts';
import { SkidMarks, SmokeTrail } from './effects.ts';
import { GAMEPLAY, PLAYER, SERVICES, WORLD, type CarId } from './constants.ts';
import { Hud } from './hud.ts';
import { Input } from './input.ts';
import { Interiors, type Interior } from './interiors.ts';
import { clamp } from './math.ts';
import { Missions } from './missions.ts';
import { Player } from './player.ts';
import { PoliceUnit } from './police.ts';
import { ServicePoints } from './shops.ts';
import { attachPistol, attachWeapons } from './weapon-model.ts';
import { Vehicle, loadCarModel, makeVehicle, preloadCars } from './vehicles.ts';
import { World } from './world.ts';

interface PropBody {
  root: THREE.Object3D;
  kind: 'hydrant' | 'crate';
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  collider: { enabled: boolean };
  alive: boolean;
}

export type GameMode = 'walk' | 'drive';

const LOW_FX = new URLSearchParams(window.location.search).has('lowfx');
const gltfLoader = new GLTFLoader();
const draco = new DRACOLoader();
draco.setDecoderPath('/draco/');
gltfLoader.setDRACOLoader(draco);

export class Game {
  readonly scene = new THREE.Scene();
  readonly audio = new GameAudio();
  readonly vehicles: Vehicle[] = [];
  readonly parked: Vehicle[] = [];
  readonly traffic: TrafficCar[] = [];
  readonly police: PoliceUnit[] = [];
  readonly peds: Pedestrian[] = [];
  readonly props: PropBody[] = [];

  renderer!: THREE.WebGLRenderer;
  composer: EffectComposer | null = null;
  cam!: ChaseCamera;
  world!: World;
  input!: Input;
  player!: Player;
  hud!: Hud;
  missions!: Missions;
  services!: ServicePoints;
  interiors!: Interiors;
  skids!: SkidMarks;
  smoke!: SmokeTrail;

  mode: GameMode = 'walk';
  playerCar: Vehicle | null = null;
  wanted = 0;
  cash = 0;
  destroyedProps = 0;
  busts = 0;
  frames = 0;
  elapsed = 0;

  private ready = false;
  private clock = new THREE.Clock();
  private lastDown = new Set<string>();
  private bustedTimer = 0;
  private bustedSequence = 0;
  private decayTimer = 0;
  private stepDist = 0;
  private combo = 0;
  private lastPurchase = 'none';
  private upgrade = 0;
  private policeHitCooldown = 0;
  private playerModel: THREE.Object3D | null = null;
  private playerClips: THREE.AnimationClip[] = [];
  private policeModel: THREE.Object3D | null = null;
  health = 250;
  /** Rounds in the magazine / reserve, per firearm. */
  private mags: Record<'pistol' | 'rifle', number> = { pistol: 12, rifle: 30 };
  private reserves: Record<'pistol' | 'rifle', number> = { pistol: 48, rifle: 90 };
  kills = 0;
  private readonly maxHealth = 250;
  private fireCooldown = 0;
  private lastDamageAt = -99;
  private wastedSequence = 0;
  private copSpawnTimer = 0;
  insideInterior: Interior | null = null;
  private outsideReturn = { x: 0, z: 0, yaw: 0 };
  private punchCooldown = 0;
  private combatFx!: CombatFx;
  private pickups!: PickupManager;
  private readonly scratch: Vehicle[] = [];
  private readonly tmpVec = new THREE.Vector3();
  private raf = 0;
  private loadingEl: HTMLDivElement | null = null;

  async init(container: HTMLElement): Promise<void> {
    this.loadingEl = document.createElement('div');
    this.loadingEl.style.cssText =
      'position:fixed;inset:0;display:grid;place-items:center;z-index:50;background:#201a24;color:#fff4e6;font:600 20px/1.6 system-ui;letter-spacing:2px;';
    this.loadingEl.textContent = '正在生成落日海岸…';
    container.appendChild(this.loadingEl);

    const renderer = new THREE.WebGLRenderer({
      antialias: !LOW_FX,
      powerPreference: 'high-performance',
    });
    this.renderer = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, LOW_FX ? 0.75 : 1.5));
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = !LOW_FX;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    this.cam = new ChaseCamera(window.innerWidth / window.innerHeight);
    this.input = new Input(renderer.domElement);
    this.hud = new Hud(container);

    this.world = new World(this.scene);
    await this.world.build(renderer);
    this.cam.setBlocker((x, z) => this.world.colliders.blocked(x, z, 0.45, ['prop', 'palm']));

    this.skids = new SkidMarks(this.scene);
    this.smoke = new SmokeTrail(this.scene);
    this.combatFx = new CombatFx(this.scene);
    this.pickups = new PickupManager(this.scene);

    await this.loadActors();

    this.spawnFootCop(true);
    this.spawnFootCop(true);

    this.missions = new Missions(
      this.scene,
      WORLD.missionPickup,
      this.pickDropCandidates(),
      GAMEPLAY.missionTime,
    );
    this.services = new ServicePoints(this.scene, SERVICES);
    this.interiors = new Interiors(this.scene, this.world.colliders);

    // Audio unlock + pointer-lock hint management.
    const unlock = (): void => {
      this.audio.enable();
      if (this.input.locked) this.hud.hideHint();
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    document.addEventListener('pointerlockchange', () => {
      if (this.input.locked) this.hud.hideHint();
      else this.hud.setHint('点击画面锁定视角 · Esc 释放鼠标');
    });

    this.setupComposer();
    window.addEventListener('resize', () => this.onResize());

    this.player.spawnAt(WORLD.playerSpawn.x, WORLD.playerSpawn.z, Math.PI * 0.5);
    this.cam.reset(this.player.pos, this.player.yaw);
    this.hud.setCash(this.cash);
    this.hud.setStars(this.wanted);
    this.hud.subtitle('鼠标转视角 · WASD 移动 · F 上下车 · 空格跳跃 · 1 步枪 / 2 手枪 / 3 拳头', 6);
    this.hud.toast('接单赚钱 → 蓝色光柱买车 / 紫色光柱买通警察', 'info');

    this.installDebugApi();
    this.loadingEl.remove();
    this.loadingEl = null;
    this.ready = true;
    this.clock.start();
    this.loop();
  }

  private setupComposer(): void {
    if (LOW_FX) return;
    const size = new THREE.Vector2(window.innerWidth, window.innerHeight);
    const target = new THREE.WebGLRenderTarget(size.x, size.y, {
      samples: 4,
      type: THREE.HalfFloatType,
    });
    const composer = new EffectComposer(this.renderer, target);
    composer.addPass(new RenderPass(this.scene, this.cam.camera));
    const bloom = new UnrealBloomPass(size, 0.32, 0.5, 0.92);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
    this.composer = composer;
  }

  private async loadActors(): Promise<void> {
    const [playerGltf] = await Promise.all([
      gltfLoader.loadAsync('/models/player.glb'),
      preloadCars(),
    ]);
    this.playerModel = playerGltf.scene;
    this.playerClips = playerGltf.animations;
    const playerRoot = SkeletonUtils.clone(playerGltf.scene);
    playerRoot.userData.clips = this.playerClips;
    playerRoot.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
    const playerGuns = attachWeapons(playerRoot);
    this.player = new Player(playerRoot);
    this.player.setGuns(playerGuns);
    this.scene.add(this.player.root);
    this.policeModel = await loadCarModel('police');

    // Parked cars.
    for (const spot of this.world.parkedCars) {
      const v = makeVehicle(spot.id, this.scene, this.skids, this.smoke, await loadCarModel(spot.id));
      v.placeAt(spot.x, spot.z, spot.yaw);
      v.driver = 'none';
      this.parked.push(v);
      this.vehicles.push(v);
    }

    // Cruising traffic.
    const trafficIds: CarId[] = ['sedan', 'suv', 'sport', 'sedan'];
    for (let i = 0; i < GAMEPLAY.trafficCount; i++) {
      const id = trafficIds[i % trafficIds.length] ?? 'sedan';
      const loop = this.world.trafficLoops[i % this.world.trafficLoops.length];
      if (!loop || loop.length < 2) continue;
      const v = makeVehicle(id, this.scene, this.skids, this.smoke, await loadCarModel(id));
      const start = loop[0] ?? new THREE.Vector2();
      v.placeAt(start.x, start.y, 0);
      v.driver = 'ai';
      const car = new TrafficCar(v, loop);
      car.routeIndex = 1 % loop.length;
      this.traffic.push(car);
      this.vehicles.push(v);
    }

    // A police cruiser on patrol even when nobody is wanted.
    const patrolLoop = this.world.trafficLoops[1] ?? this.world.trafficLoops[0];
    if (patrolLoop) {
      const patrol = makeVehicle('police', this.scene, this.skids, this.smoke, await loadCarModel('police'));
      const start = patrolLoop[0] ?? new THREE.Vector2();
      patrol.placeAt(start.x, start.y, 0);
      patrol.driver = 'ai';
      patrol.sirenOn = false;
      const car = new TrafficCar(patrol, patrolLoop);
      car.routeIndex = 1 % patrolLoop.length;
      this.traffic.push(car);
      this.vehicles.push(patrol);
    }

    // Pedestrians around the block sidewalks.
    for (let i = 0; i < GAMEPLAY.pedCount; i++) {
      const loop = this.world.pedLoops[i % this.world.pedLoops.length];
      if (!loop) continue;
      const model = SkeletonUtils.clone(playerGltf.scene);
      model.userData.clips = this.playerClips;
      model.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          const next = mats.map((m) => {
            if (m instanceof THREE.MeshStandardMaterial && m.name.startsWith('Shirt')) {
              const c = m.clone();
              c.color.setHSL((i * 0.13) % 1, 0.55, 0.55);
              return c;
            }
            return m;
          });
          o.material = Array.isArray(o.material) ? next : (next[0] ?? o.material);
        }
      });
      const ped = new Pedestrian(model, loop.points, i % loop.points.length);
      this.scene.add(ped.root);
      this.peds.push(ped);
    }

    // Destructible street props.
    const [hydrantGltf, crateGltf] = await Promise.all([
      gltfLoader.loadAsync('/models/prop_hydrant.glb'),
      gltfLoader.loadAsync('/models/prop_crate.glb'),
    ]);
    for (const spot of this.world.propSpots) {
      const src = spot.kind === 'hydrant' ? hydrantGltf.scene : crateGltf.scene;
      const root = src.clone(true);
      root.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      root.position.set(spot.x, 0, spot.z);
      root.rotation.y = spot.yaw;
      this.scene.add(root);
      // Props block the player but not cars (cars smash them on contact).
      const collider = this.world.colliders.add(
        spot.x - 0.42,
        spot.x + 0.42,
        spot.z - 0.42,
        spot.z + 0.42,
        'prop',
        root,
      );
      this.props.push({
        root,
        kind: spot.kind,
        pos: new THREE.Vector3(spot.x, 0, spot.z),
        vel: new THREE.Vector3(),
        spin: new THREE.Vector3(),
        collider,
        alive: true,
      });
    }
  }

  private pickDropCandidates(): { x: number; z: number }[] {
    const out: { x: number; z: number }[] = [];
    for (const n of this.world.nodes) {
      const d = Math.hypot(n.x - WORLD.missionPickup.x, n.z - WORLD.missionPickup.z);
      if (d > 40 && d < 150) out.push({ x: n.x + 3, z: n.z + 3 });
    }
    return out.length > 0 ? out : [{ x: 36, z: 36 }];
  }

  private loop = (): void => {
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    this.elapsed += dt;
    this.frames++;
    this.update(dt);
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.cam.camera);
  };

  private update(dt: number): void {
    const down = new Set<string>();
    for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'KeyF', 'KeyR', 'Space', 'ShiftLeft', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Digit1', 'Digit2', 'Digit3']) {
      if (this.input.isDown(code)) down.add(code);
    }
    const pressed = (code: string): boolean => down.has(code) && !this.lastDown.has(code);

    if (this.bustedSequence > 0) {
      this.bustedSequence -= dt;
      if (this.bustedSequence <= 0) this.hud.hideBusted();
    }
    if (this.wastedSequence > 0) {
      this.wastedSequence -= dt;
      if (this.wastedSequence <= 0) this.hud.hideWasted();
    }

    const lockInput = this.bustedSequence > 0 || this.wastedSequence > 0;

    if (!lockInput && pressed('KeyF')) this.toggleVehicle();
    if (!lockInput && pressed('KeyR')) {
      if (this.mode === 'drive' && this.playerCar) this.resetCar();
      else this.reload();
    }
    if (!lockInput && pressed('KeyE')) {
      if (this.insideInterior) {
        this.interactInterior();
      } else if (this.mode === 'walk') {
        const door = this.interiors.nearDoor(this.player.pos.x, this.player.pos.z);
        if (door) this.enterInterior(door);
        else this.tryPurchase();
      } else {
        this.tryPurchase();
      }
    }
    if (!lockInput && pressed('Space') && this.mode === 'walk') this.player.jump();
    if (!lockInput && pressed('Digit1')) this.selectWeapon('rifle');
    if (!lockInput && pressed('Digit2')) this.selectWeapon('pistol');
    if (!lockInput && pressed('Digit3')) this.selectWeapon('fists');
    if (!lockInput && this.mode === 'walk' && this.input.firing) {
      if (this.player.weapon.current === 'fists') this.punch();
      else this.tryShoot();
    }

    const look = this.input.consumeLook();
    const camYaw = this.cam.yaw;

    if (this.mode === 'drive' && this.playerCar) {
      const car = this.playerCar;
      const throttle = lockInput ? 0 : down.has('KeyW') || down.has('ArrowUp') ? 1 : down.has('KeyS') || down.has('ArrowDown') ? -1 : 0;
      // Positive steer = positive yaw = turn left on screen, so A maps to +1.
      const steer = lockInput ? 0 : (down.has('KeyA') || down.has('ArrowLeft') ? 1 : 0) - (down.has('KeyD') || down.has('ArrowRight') ? 1 : 0);
      const handbrake = !lockInput && down.has('Space');
      car.update(dt, { throttle, steer, handbrake }, this.world.colliders, true);
      this.player.pos.copy(car.pos);
      this.player.yaw = car.yaw;
      if (car.impact > 2.5) {
        this.cam.kick(clamp(car.impact / 26, 0.05, 0.9));
        this.audio.crash(clamp(car.impact / 24, 0.1, 1));
      }
      if (car.impact > 10) this.damagePlayer(Math.min(35, (car.impact - 10) * 1.2));
      const impactNow = car.impact;
      car.impact = 0;
      if (impactNow > 6 && car.damage(impactNow * 1.1)) this.explodeVehicle(car);
    } else if (!lockInput) {
      const forward = down.has('KeyW') || down.has('ArrowUp') ? 1 : 0;
      const back = down.has('KeyS') || down.has('ArrowDown') ? 1 : 0;
      const right = down.has('KeyD') || down.has('ArrowRight') ? 1 : 0;
      const left = down.has('KeyA') || down.has('ArrowLeft') ? 1 : 0;
      const moveF = forward - back;
      const moveR = right - left;
      const fx = Math.sin(camYaw);
      const fz = Math.cos(camYaw);
      // Screen-right for a camera looking along (sin,cos) is (-cos, sin).
      const rx = -Math.cos(camYaw);
      const rz = Math.sin(camYaw);
      this.player.update(
        dt,
        fx * moveF + rx * moveR,
        fz * moveF + rz * moveR,
        down.has('ShiftLeft') || down.has('ShiftRight'),
        this.world.colliders,
      );
    } else {
      this.player.update(dt, 0, 0, false, this.world.colliders);
    }

    if (this.mode === 'walk') this.resolvePlayerVsCars();

    // Parked cars still settle so they can be shoved around by impacts.
    for (const v of this.parked) {
      v.update(dt, { throttle: 0, steer: 0, handbrake: true }, this.world.colliders, false);
    }

    // Traffic and pedestrians.
    const focus = this.mode === 'drive' && this.playerCar ? this.playerCar.pos : this.player.pos;
    for (const car of this.traffic) {
      car.update(dt, focus, this.mode === 'walk', this.world.colliders);
    }

    const sirenNear = this.nearestPoliceDistance(focus) < 45 || this.wanted > 0;
    const threat = this.mode === 'drive' && this.playerCar
      ? { x: this.playerCar.pos.x, z: this.playerCar.pos.z, radius: 13, strength: sirenNear || this.playerCar.speed > 6 ? 1 : 0 }
      : { x: this.player.pos.x, z: this.player.pos.z, radius: 7, strength: 0 };
    const pedCtx: PedContext = {
      threat,
      colliders: this.world.colliders,
      player: this.player.pos,
      onShoot: (fx, fz) => this.copShoot(fx, fz),
    };
    for (const ped of this.peds) ped.update(dt, pedCtx);

    // Police.
    const target = focus;
    const targetSpeed = this.playerCar?.speed ?? 0;
    let spawnGuard = 0;
    while (this.police.length < this.wanted && spawnGuard++ < 4) this.spawnPolice(target);
    while (this.police.length > this.wanted) {
      const unit = this.police.pop();
      if (unit) {
        const idx = this.vehicles.indexOf(unit.vehicle);
        if (idx >= 0) this.vehicles.splice(idx, 1);
        unit.vehicle.dispose();
      }
    }
    for (const unit of this.police) {
      unit.update(dt, target, targetSpeed, this.world.nodes, this.world.colliders);
    }

    this.resolveCarCollisions();
    this.updateHumanoids(dt);
    this.updateProps(dt);
    this.updatePickups(dt);
    this.updateHealth(dt);
    this.combatFx.update(dt);
    this.updateWanted(dt, target);
    this.updateMission(dt, focus);
    this.services.update(dt);
    this.updateCamera(dt, focus, look);
    this.updateHud(dt, focus);
    this.updateAudio();
    this.world.update(dt, focus);

    this.lastDown = down;
  }

  private updateCamera(dt: number, focus: THREE.Vector3, look: { dx: number; dy: number }): void {
    const driving = this.mode === 'drive' && this.playerCar;
    const heading = driving && this.playerCar ? this.playerCar.yaw : this.player.yaw;
    const speed = driving && this.playerCar ? this.playerCar.speed : this.player.speed;
    const maxSpeed = driving && this.playerCar ? this.playerCar.spec.maxSpeed : 8;
    this.cam.setMode(driving ? 'drive' : 'walk');
    const focusPoint = this.tmpVec.set(focus.x, focus.y + (driving ? 1.15 : 1.35), focus.z);
    this.cam.update(dt, focusPoint, heading, speed, maxSpeed, look);
  }

  private updateHud(dt: number, focus: THREE.Vector3): void {
    this.hud.update(dt);
    this.hud.setCash(this.cash);
    this.hud.setStars(this.wanted);
    this.hud.setTimer(this.missions.active ? this.missions.timeLeft : null);
    this.hud.setSpeed((this.playerCar?.speed ?? this.player.speed) * 3.6, this.mode === 'drive');
    this.hud.setHealth(this.health, this.maxHealth);
    this.hud.setWeapon(this.player.weapon.current);
    this.hud.setAmmo(this.currentMag(), this.currentReserve());
    this.hud.setCrosshair(this.mode === 'walk');
    this.hud.setCarHealth(
      this.playerCar ? (this.playerCar.health / this.playerCar.maxHealth) * 100 : null,
    );

    if (this.insideInterior) {
      const room = this.insideInterior;
      if (this.interiors.nearExit(room, this.player.pos.x, this.player.pos.z)) {
        this.hud.setPrompt('离开', 'E');
      } else if (
        Math.hypot(room.counterPos.x - this.player.pos.x, room.counterPos.z - this.player.pos.z) < 3.2
      ) {
        this.hud.setPrompt(room.def.counterLabel + ' $' + room.def.price, 'E');
      } else {
        this.hud.setPrompt(null);
      }
      return;
    }
    if (this.mode === 'walk') {
      const door = this.interiors.nearDoor(this.player.pos.x, this.player.pos.z);
      if (door) {
        this.hud.setPrompt('进入' + door.def.name, 'E');
        return;
      }
    }
    const service = this.mode === 'walk' ? this.services.nearest(this.player.pos.x, this.player.pos.z) : null;
    if (service) {
      this.hud.setPrompt(`${service.label} $${service.price}`, 'E');
    } else if (this.mode === 'walk') {
      const near = this.nearestEnterable();
      if (near) {
        const label = near.driver === 'ai' ? '抢车' : '上车';
        this.hud.setPrompt(`${label} · ${near.spec.label}`);
      } else {
        this.hud.setPrompt(null);
      }
    } else {
      this.hud.setPrompt(this.playerCar && this.playerCar.speed < 2 ? '下车' : null);
    }

    const trafficDots = this.traffic.map((t) => ({ x: t.vehicle.pos.x, z: t.vehicle.pos.z }));
    this.hud.drawMap({
      playerX: focus.x,
      playerZ: focus.z,
      yaw: this.mode === 'drive' && this.playerCar ? this.playerCar.yaw : this.player.yaw,
      onFoot: this.mode === 'walk',
      police: this.police.map((p) => ({ x: p.vehicle.pos.x, z: p.vehicle.pos.z })),
      traffic: trafficDots,
      pickup: WORLD.missionPickup,
      drop: this.missions.active ? this.missions.drop : null,
    });
  }

  private updateAudio(): void {
    const car = this.playerCar;
    const sirenDistance = this.nearestPoliceDistance(car ? car.pos : this.player.pos);
    let drifting = 0;
    if (car) {
      const rx = Math.cos(car.yaw);
      const rz = -Math.sin(car.yaw);
      drifting = Math.abs(car.vel.x * rx + car.vel.y * rz) / 6;
    }
    // Footsteps while walking.
    if (this.mode === 'walk' && this.player.speed > 1.4) {
      this.stepDist += this.player.speed * (1 / 60);
      if (this.stepDist > 0.95) {
        this.stepDist = 0;
        this.audio.footstep();
      }
    }
    this.audio.update({
      speed: car ? car.speed : 0,
      throttle: car ? clamp(car.forwardSpeed / car.spec.maxSpeed, -1, 1) : 0,
      maxSpeed: car ? car.spec.maxSpeed : 1,
      sirenDistance: this.wanted > 0 ? sirenDistance : 300,
      drifting,
    });
  }

  /**
   * On foot the player is a circle; cars are oriented boxes. Resolve the
   * overlap so walking into a parked or moving car actually blocks you.
   */
  private resolvePlayerVsCars(): void {
    const p = this.player.pos;
    const r = PLAYER.radius;
    for (const v of this.vehicles) {
      const dx = p.x - v.pos.x;
      const dz = p.z - v.pos.z;
      if (dx * dx + dz * dz > 64) continue;
      const c = Math.cos(v.yaw);
      const s = Math.sin(v.yaw);
      let lx = dx * c - dz * s;
      let lz = dx * s + dz * c;
      const hw = v.spec.width / 2 + r;
      const hl = v.spec.length / 2 + r;
      if (Math.abs(lx) >= hw || Math.abs(lz) >= hl) continue;
      const penX = hw - Math.abs(lx);
      const penZ = hl - Math.abs(lz);
      if (penX < penZ) lx = (lx < 0 ? -1 : 1) * hw;
      else lz = (lz < 0 ? -1 : 1) * hl;
      p.x = v.pos.x + c * lx + s * lz;
      p.z = v.pos.z - s * lx + c * lz;
    }
    // A push must never leave the player inside a wall.
    const hit = this.world.colliders.resolveCircle(p.x, p.z, r);
    p.x = hit.x;
    p.z = hit.z;
    this.player.syncVisual();
  }

  /** Coarse 2D line of sight against building footprints only. */
  private lineOfSightBlocked(ax: number, az: number, bx: number, bz: number): boolean {
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 1) return false;
    const steps = Math.min(48, Math.ceil(len / 2.4));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = ax + dx * t;
      const z = az + dz * t;
      for (const b of this.world.colliders.boxes) {
        if (b.kind !== 'building' || !b.enabled) continue;
        if (x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ) return true;
      }
    }
    return false;
  }

  private nearestPoliceDistance(pos: THREE.Vector3): number {
    let best = Infinity;
    for (const unit of this.police) {
      const d = Math.hypot(unit.vehicle.pos.x - pos.x, unit.vehicle.pos.z - pos.z);
      if (d < best) best = d;
    }
    return best;
  }

  /** Teleport a cruiser to a road node near the player (rubber-banding). */
  private relocatePolice(unit: PoliceUnit): void {
    const target = this.mode === 'drive' && this.playerCar ? this.playerCar.pos : this.player.pos;
    let best: { x: number; z: number } | null = null;
    let bestD = Infinity;
    for (const n of this.world.nodes) {
      const d = Math.hypot(n.x - target.x, n.z - target.z);
      if (d > 55 && d < 78 && d < bestD) {
        bestD = d;
        best = n;
      }
    }
    if (!best) return;
    unit.vehicle.placeAt(
      best.x + 3,
      best.z + 3,
      Math.atan2(target.x - best.x, target.z - best.z),
    );
    unit.vehicle.sirenOn = true;
    unit.resetRoute();
  }

  private enterInterior(room: Interior): void {
    this.outsideReturn = { x: this.player.pos.x, z: this.player.pos.z, yaw: this.player.yaw };
    this.insideInterior = room;
    this.cam.interior = true;
    this.player.farBounds = true;
    this.player.spawnAt(room.spawnPos.x, room.spawnPos.z, Math.PI);
    this.cam.reset(this.player.pos, Math.PI);
    this.hud.subtitle('进入' + room.def.name + ' · 走到柜台按 E', 2.2);
    this.audio.blip(520, 0.1);
  }

  private exitInterior(): void {
    const room = this.insideInterior;
    if (!room) return;
    this.insideInterior = null;
    this.cam.interior = false;
    this.player.farBounds = false;
    this.player.spawnAt(this.outsideReturn.x, this.outsideReturn.z, this.outsideReturn.yaw);
    this.cam.reset(this.player.pos, this.outsideReturn.yaw);
    this.hud.subtitle('回到街上', 1.2);
  }

  private interactInterior(): void {
    const room = this.insideInterior;
    if (!room) return;
    if (this.interiors.nearExit(room, this.player.pos.x, this.player.pos.z)) {
      this.exitInterior();
      return;
    }
    const atCounter =
      Math.hypot(room.counterPos.x - this.player.pos.x, room.counterPos.z - this.player.pos.z) < 3.2;
    if (!atCounter) return;
    this.buyFromInterior(room);
  }

  private buyFromInterior(room: Interior): void {
    if (room.def.id === 'clinic') {
      if (this.health >= this.maxHealth) {
        this.hud.toast('你不需要治疗', 'info');
        return;
      }
      if (this.cash < room.def.price) {
        this.hud.toast('现金不足 · 需 $' + room.def.price, 'bad');
        return;
      }
      this.cash -= room.def.price;
      this.health = this.maxHealth;
      this.hud.setCash(this.cash);
      this.hud.setHealth(this.health, this.maxHealth);
      this.hud.toast('治疗完成 · 生命已回满', 'good');
      this.audio.blip(880, 0.12);
      return;
    }
    const full =
      this.mags.pistol >= 12 &&
      this.mags.rifle >= 30 &&
      this.reserves.pistol >= 48 &&
      this.reserves.rifle >= 90;
    if (full) {
      this.hud.toast('弹药已满', 'info');
      return;
    }
    if (this.cash < room.def.price) {
      this.hud.toast('现金不足 · 需 $' + room.def.price, 'bad');
      return;
    }
    this.cash -= room.def.price;
    this.mags = { pistol: 12, rifle: 30 };
    this.reserves = { pistol: 48, rifle: 90 };
    this.hud.setCash(this.cash);
    this.hud.setAmmo(this.currentMag(), this.currentReserve());
    this.hud.toast('弹药补给完成', 'good');
    this.audio.blip(760, 0.12);
  }

  /** Stand on a service pad and press E. */
  private tryPurchase(): void {
    const px = this.mode === 'drive' && this.playerCar ? this.playerCar.pos.x : this.player.pos.x;
    const pz = this.mode === 'drive' && this.playerCar ? this.playerCar.pos.z : this.player.pos.z;
    const svc = this.services.nearest(px, pz);
    if (!svc) {
      this.lastPurchase = 'no-service';
      return;
    }
    if (svc.id === 'lawyer' && this.wanted === 0) {
      this.hud.toast('你没有被通缉', 'info');
      return;
    }
    if (this.cash < svc.price) {
      this.hud.toast(`现金不足 · 需 $${svc.price}`, 'bad');
      this.audio.blip(220, 0.2);
      return;
    }
    this.lastPurchase = 'bought:' + svc.id;
    this.cash -= svc.price;
    this.hud.setCash(this.cash);
    if (svc.id === 'lawyer') {
      this.setWanted(0);
      this.hud.toast('通缉已清除', 'good');
      this.audio.blip(920, 0.14);
      return;
    }
    if (this.upgrade >= 3) {
      this.lastPurchase = 'max-upgrade';
      this.cash += svc.price;
      this.hud.setCash(this.cash);
      this.hud.toast('引擎已是满级', 'info');
      return;
    }
    this.upgrade++;
    if (this.playerCar) this.applyUpgrades(this.playerCar);
    this.hud.toast(`引擎改装 Lv.${this.upgrade} · 动力 +12%`, 'good');
    this.audio.blip(980, 0.16);
  }

  /** Garage tuning applies to whatever the player drives. */
  private applyUpgrades(v: Vehicle): void {
    v.power = 1 + this.upgrade * 0.12;
    v.topSpeed = 1 + this.upgrade * 0.06;
  }

  // ---------------------------------------------------------------- combat
  /** Bodies, run-overs and foot patrols. */
  private updateHumanoids(dt: number): void {
    for (let i = this.peds.length - 1; i >= 0; i--) {
      const ped = this.peds[i];
      if (!ped) continue;
      if (ped.dead && ped.deadTimer <= 0) {
        ped.root.removeFromParent();
        this.peds.splice(i, 1);
      }
    }

    for (const car of this.scratch) {
      if (car.speed < 6) continue;
      for (const ped of this.peds) {
        if (ped.dead) continue;
        let hit = false;
        for (const circle of car.collisionCircles()) {
          if (Math.hypot(circle.x - ped.pos.x, circle.z - ped.pos.z) <= circle.r + 0.45) {
            hit = true;
            break;
          }
        }
        if (!hit) continue;
        const died = ped.hurt(200, car.pos.x, car.pos.z);
        this.cam.kick(0.18);
        if (died) {
          this.kills++;
          this.addWanted(1);
          this.dropLoot(ped);
          this.audio.crash(0.4);
        }
      }
    }

    const livingCops = this.peds.filter((p) => p.role === 'cop' && !p.dead).length;
    this.copSpawnTimer -= dt;
    if (this.wanted > 0) {
      for (const ped of this.peds) {
        if (ped.role === 'cop' && !ped.dead && ped.patrolling) ped.patrolling = false;
      }
    }
    if (this.wanted > 0 && livingCops < Math.min(2, this.wanted) && this.copSpawnTimer <= 0) {
      this.copSpawnTimer = 5;
      this.spawnFootCop();
    }
    if (this.wanted === 0) {
      let patrols = 0;
      for (let i = this.peds.length - 1; i >= 0; i--) {
        const ped = this.peds[i];
        if (!ped || ped.role !== 'cop' || ped.dead) continue;
        if (ped.patrolling) {
          patrols++;
          continue;
        }
        if (patrols < 2) {
          const route = this.world.pedLoops[Math.floor(Math.random() * this.world.pedLoops.length)];
          if (route) ped.startPatrol(route.points);
          patrols++;
        } else {
          ped.root.removeFromParent();
          this.peds.splice(i, 1);
        }
      }
    }
  }

  private spawnFootCop(patrol = false): void {
    if (!this.playerModel) return;
    const target = this.mode === 'drive' && this.playerCar ? this.playerCar.pos : this.player.pos;
    let best: { x: number; z: number } | null = null;
    let bestD = Infinity;
    if (patrol) {
      // Somewhere on the boulevard beat.
      const candidates = [
        { x: 70, z: 26 },
        { x: 70, z: -6 },
        { x: -18, z: 20 },
        { x: 36, z: 40 },
      ];
      best = candidates[Math.floor(Math.random() * candidates.length)] ?? candidates[0] ?? null;
    } else {
      for (const n of this.world.nodes) {
        const d = Math.hypot(n.x - target.x, n.z - target.z);
        if (d > 24 && d < 48 && d < bestD) {
          bestD = d;
          best = n;
        }
      }
    }
    if (!best) return;
    const model = SkeletonUtils.clone(this.playerModel);
    model.userData.clips = this.playerClips;
    model.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        const next = mats.map((m) => {
          if (m instanceof THREE.MeshStandardMaterial && m.name.startsWith('Shirt')) {
            const c = m.clone();
            c.color.setHex(0x1f3a68);
            return c;
          }
          return m;
        });
        o.material = Array.isArray(o.material) ? next : (next[0] ?? o.material);
      }
    });
    attachPistol(model);
    const route = this.world.pedLoops[Math.floor(Math.random() * this.world.pedLoops.length)];
    const loop = route
      ? route.points
      : [new THREE.Vector2(best.x, best.z), new THREE.Vector2(best.x, best.z)];
    const ped = new Pedestrian(model, loop, 0, 'cop');
    ped.pos.set(best.x, 0, best.z);
    ped.root.position.set(best.x, 0, best.z);
    ped.root.position.y = 0;
    if (patrol) ped.startPatrol(loop);
    this.scene.add(ped.root);
    this.peds.push(ped);
    if (!patrol) this.hud.subtitle('巡警正在步行包抄', 1.6);
  }

  private copShoot(fromX: number, fromZ: number): void {
    const px = this.player.pos.x;
    const pz = this.player.pos.z;
    const dist = Math.hypot(px - fromX, pz - fromZ);
    const muzzle = new THREE.Vector3(fromX, 1.25, fromZ);
    const aim = new THREE.Vector3(
      px + (Math.random() - 0.5) * 1.3,
      1.2,
      pz + (Math.random() - 0.5) * 1.3,
    );
    this.combatFx.tracer(muzzle, aim);
    this.combatFx.impact(aim);
    this.audio.shot();
    const hitChance = clamp(0.85 - dist / 26, 0.12, 0.78);
    if (Math.random() < hitChance) this.damagePlayer(9 + Math.random() * 4);
  }

  private selectWeapon(weapon: 'fists' | 'pistol' | 'rifle'): void {
    this.player.setWeapon(weapon);
    this.hud.setWeapon(weapon);
    this.hud.setAmmo(this.currentMag(), this.currentReserve());
    this.audio.blip(weapon === 'fists' ? 300 : weapon === 'rifle' ? 420 : 520, 0.06);
  }

  private get activeGun(): 'pistol' | 'rifle' | null {
    const w = this.player.weapon.current;
    return w === 'fists' ? null : w;
  }

  private currentMag(): number {
    const g = this.activeGun;
    return g ? this.mags[g] : 0;
  }

  private currentReserve(): number {
    const g = this.activeGun;
    return g ? this.reserves[g] : 0;
  }

  private magSizeOf(gun: 'pistol' | 'rifle'): number {
    return gun === 'rifle' ? 30 : 12;
  }

  /** Melee: short reach, no ammo, still knocks people out and drops loot. */
  private punch(): void {
    if (this.punchCooldown > 0) return;
    this.punchCooldown = 0.34;
    this.player.punch();
    this.player.yaw = this.cam.yaw;
    this.audio.blip(320, 0.07);
    this.cam.kick(0.05);

    const fx = Math.sin(this.cam.yaw);
    const fz = Math.cos(this.cam.yaw);
    const px = this.player.pos.x + fx * 1.1;
    const pz = this.player.pos.z + fz * 1.1;
    this.combatFx.impact(new THREE.Vector3(px, 1.15, pz));

    let target: Pedestrian | null = null;
    let best = 1.5;
    for (const ped of this.peds) {
      if (ped.dead) continue;
      const d = Math.hypot(ped.pos.x - px, ped.pos.z - pz);
      if (d < best) {
        best = d;
        target = ped;
      }
    }
    if (!target) return;
    const died = target.hurt(36, this.player.pos.x, this.player.pos.z);
    this.cam.kick(0.14);
    if (died) {
      this.kills++;
      this.dropLoot(target);
      if (target.role === 'cop') this.addWanted(1);
    } else if (target.role === 'cop' && this.policeHitCooldown <= 0) {
      this.policeHitCooldown = 3;
      this.addWanted(1);
    }
  }

  private tryShoot(): void {
    const gun = this.activeGun;
    if (!gun) return;
    if (this.fireCooldown > 0) return;
    if (this.mags[gun] <= 0) {
      this.reload();
      return;
    }
    const rifle = gun === 'rifle';
    this.player.fireKick();
    this.fireCooldown = rifle ? 0.1 : 0.2;
    this.mags[gun] -= 1;
    this.hud.setAmmo(this.currentMag(), this.currentReserve());
    this.audio.shot();

    const cam = this.cam.camera;
    const origin = cam.position.clone();
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion).normalize();
    if (rifle) {
      // Slight spread for the automatic weapon.
      dir.x += (Math.random() - 0.5) * 0.012;
      dir.y += (Math.random() - 0.5) * 0.012;
      dir.normalize();
    }
    this.fireRay(origin, dir, rifle ? 26 : 38);
  }

  /** Hitscan along a ray: humans, cars, then static geometry. */
  private fireRay(origin: THREE.Vector3, dir: THREE.Vector3, damage = 38): void {
    let bestT = 70;
    let hitPed: Pedestrian | null = null;
    for (const ped of this.peds) {
      if (ped.dead) continue;
      const t = raySphere(origin, dir, ped.pos.x, ped.pos.y + 1.0, ped.pos.z, 0.6);
      if (t !== null && t < bestT) {
        bestT = t;
        hitPed = ped;
      }
    }
    let hitVehicle: Vehicle | null = null;
    for (const v of this.vehicles) {
      if (v.dead) continue;
      const t = raySphere(origin, dir, v.pos.x, v.pos.y + 0.75, v.pos.z, 1.45);
      if (t !== null && t < bestT) {
        bestT = t;
        hitPed = null;
        hitVehicle = v;
      }
    }
    const dist = Math.min(bestT, this.rayWorld(origin, dir, bestT));
    const end = origin.clone().addScaledVector(dir, dist);

    const muzzle = this.player.pos.clone();
    muzzle.y += 1.35;
    muzzle.x += dir.x * 0.7;
    muzzle.z += dir.z * 0.7;
    this.combatFx.tracer(muzzle, end);
    this.combatFx.impact(end);
    this.cam.kick(0.05);

    if (hitVehicle && hitVehicle.damage(damage)) {
      this.explodeVehicle(hitVehicle);
    }
    if (hitPed) {
      const died = hitPed.hurt(damage, this.player.pos.x, this.player.pos.z);
      if (died) {
        this.kills++;
        this.dropLoot(hitPed);
        if (hitPed.role === 'cop') this.addWanted(1);
      } else if (hitPed.role === 'cop' && this.policeHitCooldown <= 0) {
        this.policeHitCooldown = 3;
        this.addWanted(1);
      }
    }
  }

  private rayWorld(origin: THREE.Vector3, dir: THREE.Vector3, maxT: number): number {
    for (let t = 0.8; t < maxT; t += 0.6) {
      const x = origin.x + dir.x * t;
      const y = origin.y + dir.y * t;
      const z = origin.z + dir.z * t;
      if (y < 0.05) return t;
      if (this.world.colliders.blocked(x, z, 0)) return t;
    }
    return maxT;
  }

  private reload(): void {
    if (this.mode !== 'walk') return;
    const gun = this.activeGun;
    if (!gun) return;
    const size = this.magSizeOf(gun);
    if (this.mags[gun] >= size || this.reserves[gun] <= 0) return;
    const take = Math.min(size - this.mags[gun], this.reserves[gun]);
    this.mags[gun] += take;
    this.reserves[gun] -= take;
    this.hud.setAmmo(this.currentMag(), this.currentReserve());
    this.audio.blip(620, 0.08);
  }

  private damagePlayer(amount: number): void {
    if (this.wastedSequence > 0 || this.health <= 0) return;
    this.health = Math.max(0, this.health - amount);
    this.lastDamageAt = this.elapsed;
    this.hud.setHealth(this.health, this.maxHealth);
    this.cam.kick(Math.min(0.45, amount / 70));
    this.audio.blip(150, 0.1);
    if (this.health <= 0) this.wasted();
  }

  private wasted(): void {
    const car = this.playerCar;
    if (car) {
      car.driver = 'none';
      car.vel.set(0, 0);
      this.parked.push(car);
      this.playerCar = null;
    }
    this.cash = Math.max(0, Math.round(this.cash * 0.8));
    this.hud.setCash(this.cash);
    this.hud.showWasted();
    this.wastedSequence = 2.6;
    this.combo = 0;
    this.health = this.maxHealth;
    this.mags = { pistol: 12, rifle: 30 };
    this.reserves = { pistol: 48, rifle: 90 };
    this.hud.setHealth(this.health, this.maxHealth);
    this.hud.setAmmo(this.currentMag(), this.currentReserve());
    this.missions.cancel();
    this.mode = 'walk';
    this.player.setVisible(true);
    this.cam.setMode('walk');
    this.player.spawnAt(WORLD.playerSpawn.x, WORLD.playerSpawn.z, Math.PI * 0.5);
    this.setWanted(0);
    this.hud.setPrompt(null);
    this.audio.blip(110, 0.8);
  }

  private dropLoot(ped: Pedestrian): void {
    const x = ped.pos.x;
    const z = ped.pos.z;
    if (ped.role === 'cop') {
      this.pickups.spawn('cash', x, z, 60 + Math.floor(Math.random() * 80));
      if (Math.random() < 0.55) this.pickups.spawn('ammo', x + 0.7, z, 8);
    } else {
      this.pickups.spawn('cash', x, z, 15 + Math.floor(Math.random() * 45));
      if (Math.random() < 0.15) this.pickups.spawn('health', x + 0.6, z, 20);
    }
  }

  private updatePickups(dt: number): void {
    const collectable = this.mode === 'walk';
    const got = this.pickups.update(
      dt,
      collectable ? this.player.pos.x : 9999,
      collectable ? this.player.pos.z : 9999,
    );
    for (const item of got) {
      if (item.kind === 'cash') {
        this.cash += item.amount;
        this.hud.setCash(this.cash);
        this.hud.toast('+$' + item.amount, 'good');
      } else if (item.kind === 'health') {
        this.health = Math.min(this.maxHealth, this.health + item.amount);
        this.hud.setHealth(this.health, this.maxHealth);
        this.hud.toast('+' + item.amount + ' 生命', 'good');
      } else {
        const gun = this.activeGun ?? 'pistol';
        this.reserves[gun] += item.amount;
        this.hud.setAmmo(this.currentMag(), this.currentReserve());
        this.hud.toast('+' + item.amount + ' 发子弹', 'good');
      }
      this.audio.blip(880, 0.09);
    }
  }

  private updateHealth(dt: number): void {
    if (this.fireCooldown > 0) this.fireCooldown -= dt;
    if (this.punchCooldown > 0) this.punchCooldown -= dt;
    if (this.wastedSequence > 0) return;
    if (this.health < this.maxHealth && this.elapsed - this.lastDamageAt > 6) {
      this.health = Math.min(this.maxHealth, this.health + 8 * dt);
      this.hud.setHealth(this.health, this.maxHealth);
    }
    if (this.mode === 'walk') {
      for (const v of this.vehicles) {
        if (v.speed < 6) continue;
        let hit = false;
        for (const c of v.collisionCircles()) {
          if (Math.hypot(c.x - this.player.pos.x, c.z - this.player.pos.z) < c.r + 0.3) {
            hit = true;
            break;
          }
        }
        if (hit && this.elapsed - this.lastDamageAt > 0.8) {
          this.damagePlayer(28);
          break;
        }
      }
    }
  }

  private nearestEnterable(): Vehicle | null {
    let best: Vehicle | null = null;
    let bestD = GAMEPLAY.enterRadius;
    for (const v of this.parked) {
      const d = Math.hypot(v.pos.x - this.player.pos.x, v.pos.z - this.player.pos.z);
      if (d < bestD) {
        bestD = d;
        best = v;
      }
    }
    for (const t of this.traffic) {
      const d = Math.hypot(t.vehicle.pos.x - this.player.pos.x, t.vehicle.pos.z - this.player.pos.z);
      if (d < bestD) {
        bestD = d;
        best = t.vehicle;
      }
    }
    return best;
  }

  private toggleVehicle(): void {
    if (this.mode === 'drive' && this.playerCar) {
      this.exitVehicle();
      return;
    }
    const near = this.nearestEnterable();
    if (near) this.enterVehicle(near);
  }

  private enterVehicle(v: Vehicle): void {
    if (v.driver === 'ai') {
      this.ejectDriver(v);
      const idx = this.traffic.findIndex((t) => t.vehicle === v);
      if (idx >= 0) this.traffic.splice(idx, 1);
      this.addWanted(1);
      this.hud.toast('抢车成功 · 通缉 +1', 'bad');
      this.audio.blip(300, 0.18);
    } else {
      const idx = this.parked.indexOf(v);
      if (idx >= 0) this.parked.splice(idx, 1);
    }
    v.driver = 'player';
    this.applyUpgrades(v);
    this.playerCar = v;
    this.mode = 'drive';
    this.player.setVisible(false);
    this.cam.setMode('drive');
    this.hud.subtitle(`${v.spec.label} · 空格手刹漂移 · F 下车`, 3);
    this.audio.horn();
  }

  private exitVehicle(): void {
    const v = this.playerCar;
    if (!v) return;
    const rightX = Math.cos(v.yaw);
    const rightZ = -Math.sin(v.yaw);
    const offset = v.spec.width / 2 + 0.95;
    for (const side of [1, -1]) {
      const px = v.pos.x + rightX * offset * side;
      const pz = v.pos.z + rightZ * offset * side;
      if (!this.world.colliders.blocked(px, pz, 0.5)) {
        this.player.placeBeside(px, pz, v.yaw + Math.PI / 2);
        break;
      }
    }
    this.player.setVisible(true);
    v.driver = 'none';
    v.steer = 0;
    this.playerCar = null;
    this.mode = 'walk';
    this.parked.push(v);
    this.cam.setMode('walk');
  }

  /** +1 or -1: which side of the car the player is standing on. */
  private playerSideOf(v: Vehicle): number {
    const dx = this.player.pos.x - v.pos.x;
    const dz = this.player.pos.z - v.pos.z;
    const rightX = Math.cos(v.yaw);
    const rightZ = -Math.sin(v.yaw);
    return dx * rightX + dz * rightZ >= 0 ? 1 : -1;
  }

  /** Yank the NPC driver out of the door and let them bolt down the street. */
  private ejectDriver(v: Vehicle): void {
    if (!this.playerModel || this.peds.length > 26) return;
    const model = SkeletonUtils.clone(this.playerModel);
    model.userData.clips = this.playerClips;
    const side = this.playerSideOf(v);
    const rightX = Math.cos(v.yaw) * side;
    const rightZ = -Math.sin(v.yaw) * side;
    const startX = v.pos.x + rightX * 1.5;
    const startZ = v.pos.z + rightZ * 1.5;
    const loop = [
      new THREE.Vector2(startX, startZ),
      new THREE.Vector2(startX + rightX * 9, startZ + rightZ * 9),
      new THREE.Vector2(startX + rightX * 19, startZ + rightZ * 19),
    ];
    const ped = new Pedestrian(model, loop, 0);
    ped.fleeing = 4;
    this.scene.add(ped.root);
    this.peds.push(ped);
    this.hud.subtitle('司机被拽出车外，惊慌逃窜', 1.8);
    this.audio.blip(520, 0.12);
  }

  private resetCar(): void {
    const car = this.playerCar;
    if (!car) return;
    const node = this.world.nearestNode(car.pos.x, car.pos.z);
    car.placeAt(node.x, node.z, 0);
    this.hud.subtitle('车辆已重置到最近路口', 1.6);
  }

  private resolveCarCollisions(): void {
    this.scratch.length = 0;
    for (const t of this.traffic) this.scratch.push(t.vehicle);
    for (const p of this.police) this.scratch.push(p.vehicle);
    for (const v of this.parked) if (v !== this.playerCar) this.scratch.push(v);
    if (this.playerCar) this.scratch.push(this.playerCar);

    const exploded: Vehicle[] = [];
    for (let i = 0; i < this.scratch.length; i++) {
      const a = this.scratch[i];
      if (!a) continue;
      for (let j = i + 1; j < this.scratch.length; j++) {
        const b = this.scratch[j];
        if (!b) continue;
        // Closest pair of body circles decides the contact (nose-to-nose or side).
        let pen = 0;
        let nx = 0;
        let nz = 0;
        for (const ca of a.collisionCircles()) {
          for (const cb of b.collisionCircles()) {
            const dx = cb.x - ca.x;
            const dz = cb.z - ca.z;
            const dist = Math.hypot(dx, dz);
            const min = ca.r + cb.r;
            if (dist > min || dist < 0.0001) continue;
            const depth = min - dist;
            if (depth > pen) {
              pen = depth;
              nx = dx / dist;
              nz = dz / dist;
            }
          }
        }
        if (pen <= 0) continue;

        const total = a.spec.mass + b.spec.mass;
        a.pos.x -= nx * pen * (b.spec.mass / total);
        a.pos.z -= nz * pen * (b.spec.mass / total);
        b.pos.x += nx * pen * (a.spec.mass / total);
        b.pos.z += nz * pen * (a.spec.mass / total);

        const rvx = b.vel.x - a.vel.x;
        const rvz = b.vel.y - a.vel.y;
        const vn = rvx * nx + rvz * nz;
        if (vn < 0) {
          const impulse = (-(1.25) * vn) / total;
          a.vel.x -= nx * impulse * b.spec.mass;
          a.vel.y -= nz * impulse * b.spec.mass;
          b.vel.x += nx * impulse * a.spec.mass;
          b.vel.y += nz * impulse * a.spec.mass;
          const mag = Math.abs(vn);
          if (mag > 4) {
            if (a.damage(mag * 0.9)) exploded.push(a);
            if (b.damage(mag * 0.9)) exploded.push(b);
          }
          if (mag > 3) {
            a.impact = Math.max(a.impact, mag);
            b.impact = Math.max(b.impact, mag);
            this.smoke.emit((a.pos.x + b.pos.x) / 2, 0.6, (a.pos.z + b.pos.z) / 2, 0.8);
            if (a === this.playerCar || b === this.playerCar) {
              this.damagePlayer((mag - 3) * 1.2);
            }
            const policeInvolved =
              (this.police.some((p) => p.vehicle === a) || this.police.some((p) => p.vehicle === b)) &&
              (a === this.playerCar || b === this.playerCar);
            if (policeInvolved && this.policeHitCooldown <= 0) {
              this.policeHitCooldown = 2;
              this.addWanted(1);
            }
          }
        }
      }
    }
    for (const veh of exploded) this.explodeVehicle(veh);
  }

  /** Blow a car up: fireball, player damage, police heat, chain reaction. */
  private explodeVehicle(v: Vehicle, chain = 0): void {
    if (!v.markExploded()) return;
    this.combatFx.explosion(new THREE.Vector3(v.pos.x, 0.9, v.pos.z));
    for (let i = 0; i < 8; i++) {
      this.smoke.emit(
        v.pos.x + (Math.random() - 0.5) * 2,
        1 + Math.random(),
        v.pos.z + (Math.random() - 0.5) * 2,
        1,
      );
    }
    this.audio.crash(1);
    const near = Math.hypot(v.pos.x - this.player.pos.x, v.pos.z - this.player.pos.z);
    if (near < 12) this.cam.kick(0.55 * (1 - near / 12));
    if (near < 9) this.damagePlayer(Math.max(10, 55 * (1 - near / 9)));

    if (v === this.playerCar) this.exitVehicle();

    const unitIndex = this.police.findIndex((p) => p.vehicle === v);
    if (unitIndex >= 0) {
      this.police.splice(unitIndex, 1);
      this.addWanted(1);
    }

    if (chain < 2) {
      for (const other of this.vehicles) {
        if (other === v || other.dead) continue;
        if (Math.hypot(other.pos.x - v.pos.x, other.pos.z - v.pos.z) > 7) continue;
        if (other.damage(70)) this.explodeVehicle(other, chain + 1);
      }
    }
    this.hud.subtitle('车辆爆炸', 1.4);
  }

  private updateProps(dt: number): void {
    for (const prop of this.props) {
      if (prop.alive) {
        for (const car of this.scratch) {
          if (car.speed < 3.0) continue;
          const d = pointSegmentDistance(
            prop.pos.x,
            prop.pos.z,
            car.prev.x,
            car.prev.y,
            car.pos.x,
            car.pos.z,
          );
          if (d < car.spec.width * 0.5 + 1.25) {
            this.destroyProp(prop, car);
            break;
          }
        }
      } else {
        prop.vel.y -= 22 * dt;
        prop.pos.addScaledVector(prop.vel, dt);
        prop.root.rotation.x += prop.spin.x * dt;
        prop.root.rotation.y += prop.spin.y * dt;
        prop.root.rotation.z += prop.spin.z * dt;
        if (prop.pos.y < 0.0) {
          prop.pos.y = 0;
          prop.vel.y = Math.abs(prop.vel.y) * 0.32;
          prop.vel.x *= 0.62;
          prop.vel.z *= 0.62;
          prop.spin.multiplyScalar(0.55);
        }
        prop.root.position.copy(prop.pos);
      }
    }
  }

  private destroyProp(prop: PropBody, car: Vehicle): void {
    prop.alive = false;
    prop.collider.enabled = false;
    prop.vel.set(car.vel.x * 0.65 + (Math.random() - 0.5) * 4, 6.5, car.vel.y * 0.65 + (Math.random() - 0.5) * 4);
    prop.spin.set((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 10);
    this.destroyedProps++;
    this.audio.crash(0.55);
    this.cam.kick(0.28);
    this.smoke.emit(prop.pos.x, 0.4, prop.pos.z, 1);
    if (this.destroyedProps % GAMEPLAY.propsToDestroyPerStar === 0) {
      this.addWanted(1);
    }
    this.hud.toast(this.destroyedProps % 2 === 0 ? '街区破坏 · 通缉 +1' : '撞飞道具', 'bad');
  }

  private updateWanted(dt: number, target: THREE.Vector3): void {
    if (this.policeHitCooldown > 0) this.policeHitCooldown -= dt;
    if (this.wanted <= 0) {
      this.decayTimer = 0;
      this.bustedTimer = 0;
      return;
    }

    const near = this.nearestPoliceDistance(target);
    for (const unit of this.police) {
      const d = Math.hypot(unit.vehicle.pos.x - target.x, unit.vehicle.pos.z - target.z);
      if (unit.relocateRequest) {
        unit.relocateRequest = false;
        this.relocatePolice(unit);
      }
      void d;
    }
    // Lose them by distance or by breaking line of sight behind buildings.
    const spotted = this.police.some((unit) => {
      const d = Math.hypot(unit.vehicle.pos.x - target.x, unit.vehicle.pos.z - target.z);
      if (d <= GAMEPLAY.wantedRadius) return true;
      if (d > 90) return false;
      return !this.lineOfSightBlocked(unit.vehicle.pos.x, unit.vehicle.pos.z, target.x, target.z);
    });
    if (!spotted) {
      this.decayTimer += dt;
      this.hud.setEscape(this.decayTimer / GAMEPLAY.wantedDecay);
      if (this.decayTimer > GAMEPLAY.wantedDecay) {
        this.decayTimer = 0;
        this.setWanted(this.wanted - 1);
        this.hud.toast('甩开警察 · 通缉 -1', 'good');
      }
    } else {
      this.decayTimer = 0;
      this.hud.setEscape(null);
    }
    void near;

    const playerSpeed = this.playerCar?.speed ?? 0;
    const close = near < GAMEPLAY.bustedRadius && playerSpeed < 2.6;
    if (close) {
      this.bustedTimer += dt;
      if (this.bustedTimer >= GAMEPLAY.bustedTime) this.busted();
    } else {
      this.bustedTimer = Math.max(0, this.bustedTimer - dt);
    }
  }

  private updateMission(dt: number, focus: THREE.Vector3): void {
    const event = this.missions.update(dt, focus);
    if (event === 'pickup') {
      this.missions.start();
      this.hud.toast('接单成功 · 35 秒内送达', 'info');
      this.audio.blip(760, 0.12);
    } else if (event === 'drop') {
      this.combo += 1;
      const reward = GAMEPLAY.missionReward + 100 * Math.min(this.combo - 1, 4);
      this.cash += reward;
      this.hud.setCash(this.cash);
      this.hud.toast(
        this.combo > 1 ? `+$${reward} · 连送 x${this.combo}` : `+$${reward}`,
        'good',
      );
      this.audio.blip(980, 0.16);
      if (this.wanted > 0) this.setWanted(this.wanted - 1);
    } else if (event === 'timeout') {
      this.combo = 0;
      this.hud.toast('送货超时', 'bad');
      this.audio.blip(220, 0.3);
    }
  }

  private addWanted(n: number): void {
    this.setWanted(clamp(this.wanted + n, 0, GAMEPLAY.maxStars));
  }

  private setWanted(n: number): void {
    const next = clamp(n, 0, GAMEPLAY.maxStars);
    if (next === this.wanted) return;
    const rising = next > this.wanted;
    this.wanted = next;
    this.hud.setStars(next);
    if (next === 0) this.hud.setEscape(null);
    if (rising && next > 0) {
      this.hud.toast(`通缉 ${next} 星 · 警车正在赶来`, 'bad');
      this.audio.blip(330, 0.18);
    }
  }

  private busted(): void {
    this.cash = Math.max(0, this.cash - GAMEPLAY.bustedFine);
    this.hud.setCash(this.cash);
    this.hud.showBusted();
    this.bustedSequence = 2.4;
    this.bustedTimer = 0;
    this.decayTimer = 0;
    this.combo = 0;
    this.busts++;
    this.missions.cancel();
    this.audio.blip(150, 0.6);

    const car = this.playerCar;
    if (car) {
      car.driver = 'none';
      car.vel.set(0, 0);
      this.parked.push(car);
      this.playerCar = null;
    }
    this.mode = 'walk';
    this.player.setVisible(true);
    this.cam.setMode('walk');
    this.player.spawnAt(WORLD.playerSpawn.x, WORLD.playerSpawn.z, Math.PI * 0.5);
    this.setWanted(0);
    this.hud.setPrompt(null);
  }

  private spawnPolice(target: THREE.Vector3): void {
    const source = this.policeModel;
    if (!source) return;
    // Spawn close enough that they are a threat, far enough to see them coming.
    const ranked = this.world.nodes
      .map((n) => ({ n, d: Math.hypot(n.x - target.x, n.z - target.z) }))
      .filter((o) => o.d > 32 && o.d < 78)
      .sort((a, b) => a.d - b.d);
    const fallback = this.world.nodes
      .map((n) => ({ n, d: Math.hypot(n.x - target.x, n.z - target.z) }))
      .sort((a, b) => a.d - b.d);
    const pool = ranked.length > 0 ? ranked : fallback;
    const entry = pool[this.police.length % pool.length];
    if (!entry) return;
    const node = entry.n;
    const model = source.clone(true);
    const v = makeVehicle('police', this.scene, this.skids, this.smoke, model);
    const side = this.police.length % 2 === 0 ? 1 : -1;
    v.placeAt(
      node.x + 3 * side,
      node.z + 3 * side,
      Math.atan2(target.x - node.x, target.z - node.z),
    );
    const unit = new PoliceUnit(v);
    this.police.push(unit);
    this.vehicles.push(v);
  }

  private onResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.cam.camera.aspect = w / h;
    this.cam.camera.updateProjectionMatrix();
    this.composer?.setSize(w, h);
  }

  private installDebugApi(): void {
    const api = {
      state: () => ({
        ready: this.ready,
        mode: this.mode,
        cash: this.cash,
        wanted: this.wanted,
        missionActive: this.missions.active,
        missionTime: this.missions.timeLeft,
        player: { x: this.player.pos.x, z: this.player.pos.z, yaw: this.player.yaw },
        car: this.playerCar
          ? {
              id: this.playerCar.spec.id,
              x: this.playerCar.pos.x,
              z: this.playerCar.pos.z,
              yaw: this.playerCar.yaw,
              speed: this.playerCar.speed,
              lateral: this.playerCar.lateralSpeed,
            }
          : null,
        traffic: this.traffic.length,
        police: this.police.length,
        peds: this.peds.length,
        props: this.props.length,
        propsDestroyed: this.destroyedProps,
        busts: this.busts,
        drawCalls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        frames: this.frames,
        elapsed: this.elapsed,
        stars: this.wanted,
        health: Math.round(this.health),
        maxHealth: this.maxHealth,
        inside: this.insideInterior ? this.insideInterior.def.id : null,
        carHealth: this.playerCar ? Math.round(this.playerCar.health) : null,
        ammo: this.currentMag(),
        reserve: this.currentReserve(),
        kills: this.kills,
        cops: this.peds.filter((p) => p.role === 'cop' && !p.dead).length,
        pickups: this.pickups.items.length,
        weapon: this.player.weapon.current,
        combo: this.combo,
        lastPurchase: this.lastPurchase,
        upgrade: this.upgrade,
        airborne: this.player.airborne,
        playerY: Math.round(this.player.pos.y * 100) / 100,
      }),
      setKey: (code: string, down: boolean) => this.input.setKey(code, down),
      releaseAll: () => this.input.releaseAll(),
      teleport: (x: number, z: number, yaw = 0) => {
        if (this.mode === 'drive') this.exitVehicle();
        this.player.spawnAt(x, z, yaw);
        this.cam.reset(this.player.pos, yaw);
      },
      teleportCar: (x: number, z: number, yaw?: number) => {
        if (this.playerCar) this.playerCar.placeAt(x, z, yaw ?? this.playerCar.yaw);
      },
      wanted: (n: number) => this.setWanted(n),
      cash: () => this.cash,
      startMission: () => this.missions.start(),
      /** Deterministic simulation stepping for the headless harness. */
      tick: (seconds: number, dt = 1 / 60) => {
        const steps = Math.min(1200, Math.max(1, Math.round(seconds / dt)));
        for (let i = 0; i < steps; i++) {
          this.elapsed += dt;
          this.frames++;
          this.update(dt);
        }
      },
      enterNearest: () => {
        const near = this.nearestEnterable();
        if (near) this.enterVehicle(near);
      },
      exitCar: () => this.exitVehicle(),
      props: () => this.props.map((p) => ({ kind: p.kind, x: p.pos.x, z: p.pos.z, alive: p.alive })),
      camInfo: () => {
        const p = new THREE.Vector3();
        this.player.root.getWorldPosition(p);
        const box = new THREE.Box3().setFromObject(this.player.root);
        return {
          cam: {
            x: Math.round(this.cam.camera.position.x * 10) / 10,
            y: Math.round(this.cam.camera.position.y * 10) / 10,
            z: Math.round(this.cam.camera.position.z * 10) / 10,
          },
          yaw: Math.round(this.cam.yaw * 100) / 100,
          playerWorld: { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10, z: Math.round(p.z * 10) / 10 },
          box: {
            min: [box.min.x, box.min.y, box.min.z].map((v) => Math.round(v * 10) / 10),
            max: [box.max.x, box.max.y, box.max.z].map((v) => Math.round(v * 10) / 10),
          },
          visible: this.player.visible,
        };
      },
      project: (x: number, y: number, z: number) => {
        const v = new THREE.Vector3(x, y, z).project(this.cam.camera);
        return { nx: Math.round(((v.x + 1) / 2) * 100) / 100, ny: Math.round(((1 - v.y) / 2) * 100) / 100 };
      },
      /** Raycast a normalised screen point (0..1) and report what is visible there. */
      probe: (nx: number, ny: number) => {
        this.scene.updateMatrixWorld(true);
        const ray = new THREE.Raycaster();
        ray.setFromCamera(new THREE.Vector2(nx * 2 - 1, -(ny * 2 - 1)), this.cam.camera);
        const hits = ray.intersectObjects(this.scene.children, true);
        for (const h of hits) {
          if (h.object instanceof THREE.Points) continue;
          const o = h.object;
          const mat = (o as THREE.Mesh).material;
          const m = Array.isArray(mat) ? mat[0] : mat;
          const color =
            m && 'color' in m && m.color instanceof THREE.Color ? `#${m.color.getHexString()}` : '';
          return {
            name: o.name || o.parent?.name || o.type,
            geo: (o as THREE.Mesh).geometry?.type ?? '',
            color,
            dist: Math.round(h.distance * 10) / 10,
          };
        }
        return null;
      },
      policePos: () => this.police.map((p) => ({ x: p.vehicle.pos.x, z: p.vehicle.pos.z })),
      trafficPos: () => this.traffic.map((t) => ({ x: t.vehicle.pos.x, z: t.vehicle.pos.z, id: t.vehicle.spec.id })),
      parkedPos: () => this.parked.map((v) => ({ x: v.pos.x, z: v.pos.z, id: v.spec.id })),
      /** Feed a look delta (pixels) exactly like a mouse move. */
      look: (dx: number, dy: number) => this.cam.applyLook(dx, dy),
      camYaw: () => Math.round(this.cam.yaw * 1000) / 1000,
      collidersNear: (x: number, z: number, radius: number) =>
        this.world.colliders
          .near(x, z, radius)
          .map((b) => ({ kind: b.kind, minX: b.minX, maxX: b.maxX, minZ: b.minZ, maxZ: b.maxZ })),
      missionDrop: () => (this.missions.active ? this.missions.drop : null),
      interiorInfo: () =>
        this.interiors.items.map((i) => ({
          id: i.def.id,
          door: { x: i.def.doorX, z: i.def.doorZ },
          counter: { x: i.counterPos.x, z: i.counterPos.z },
          spawn: { x: i.spawnPos.x, z: i.spawnPos.z },
          exit: { x: i.exitPos.x, z: i.exitPos.z },
          price: i.def.price,
        })),
      enterInterior: (id: string) => {
        const room = this.interiors.items.find((i) => i.def.id === id);
        if (room) this.enterInterior(room);
      },
      exitInterior: () => this.exitInterior(),
      interiorDebug: () => {
        const room = this.insideInterior;
        if (!room) return null;
        return {
          counterDist: Math.round(Math.hypot(room.counterPos.x - this.player.pos.x, room.counterPos.z - this.player.pos.z) * 100) / 100,
          exitDist: Math.round(Math.hypot(room.exitPos.x - this.player.pos.x, room.exitPos.z - this.player.pos.z) * 100) / 100,
          player: { x: this.player.pos.x, z: this.player.pos.z },
          counter: { x: room.counterPos.x, z: room.counterPos.z },
        };
      },
      services: () => SERVICES.map((s) => ({ id: s.id, x: s.x, z: s.z, price: s.price })),
      pedsInfo: () =>
        this.peds.map((p) => ({
          x: Math.round(p.pos.x * 100) / 100,
          z: Math.round(p.pos.z * 100) / 100,
          blocked: this.world.colliders.blocked(p.pos.x, p.pos.z, 0),
          role: p.role,
          dead: p.dead,
          health: Math.round(p.health),
        })),
      carClearance: () => {
        if (!this.playerCar) return null;
        let worst = 0;
        for (const c of this.playerCar.collisionCircles()) {
          const hit = this.world.colliders.resolveCircle(c.x, c.z, c.r, { skipKinds: ['prop'] });
          if (!hit.hit) continue;
          worst = Math.max(worst, Math.hypot(hit.x - c.x, hit.z - c.z));
        }
        return Math.round(worst * 100) / 100;
      },
      buy: () => this.tryPurchase(),
      debugKeys: () => ({
        e: this.input.isDown('KeyE'),
        lastE: this.lastDown.has('KeyE'),
        mode: this.mode,
        lock: this.bustedSequence > 0,
        reason: this.lastPurchase,
      }),
      jump: () => this.player.jump(),
      fire: () => this.tryShoot(),
      weapon: (w: 'fists' | 'pistol' | 'rifle') => this.selectWeapon(w),
      punch: () => this.punch(),
      gunInfo: () => this.player.gunInfo(),
      poseInfo: () => this.player.poseInfo(),
      gunWorld: () => this.player.gunWorld(),
      fireAt: (x: number, y: number, z: number) => {
        const o = new THREE.Vector3(this.player.pos.x, this.player.pos.y + 1.3, this.player.pos.z);
        const d = new THREE.Vector3(x - o.x, y - o.y, z - o.z).normalize();
        this.fireRay(o, d, 38);
      },
      reloadNow: () => this.reload(),
      hurtPlayer: (n: number) => this.damagePlayer(n),
      interiorCam: () => this.cam.interior,
      worldFeatures: () => ({ ...this.world.features, nodes: this.world.nodes.length }),
      waterInfo: () => this.world.waterInfo(),
      freezeWaves: (paused: boolean, t?: number) => {
        this.world.wavesPaused = paused;
        if (typeof t === 'number') this.world.setWaveTime(t);
      },
      healCar: () => {
        if (this.playerCar) this.playerCar.health = this.playerCar.maxHealth;
      },
      damageCar: (n: number) => {
        if (!this.playerCar) return;
        if (this.playerCar.damage(n)) this.explodeVehicle(this.playerCar);
      },
      spawnCop: () => this.spawnFootCop(),
      healPlayer: () => {
        this.health = this.maxHealth;
        this.hud.setHealth(this.health, this.maxHealth);
      },
      policeDistanceTo: (x: number, z: number) => {
        let best = Infinity;
        for (const u of this.police) {
          best = Math.min(best, Math.hypot(u.vehicle.pos.x - x, u.vehicle.pos.z - z));
        }
        return this.police.length === 0 ? 999 : Math.round(best);
      },
      policeDist: () => {
        const target = this.mode === 'drive' && this.playerCar ? this.playerCar.pos : this.player.pos;
        return this.police.map((p) =>
          Math.round(Math.hypot(p.vehicle.pos.x - target.x, p.vehicle.pos.z - target.z)),
        );
      },
      addCash: (n: number) => {
        this.cash = Math.max(0, this.cash + n);
        this.hud.setCash(this.cash);
      },
    };
    (window as unknown as { __game: typeof api }).__game = api;
    (window as unknown as { __gameState: () => unknown }).__gameState = () => api.state();
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.input.dispose();
  }
}


/** Distance from a point to a 2D segment. */
function pointSegmentDistance(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  if (len2 < 1e-6) return Math.hypot(px - ax, pz - az);
  let t = ((px - ax) * dx + (pz - az) * dz) / len2;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

/** Nearest positive hit distance between a ray and a sphere, or null. */
function raySphere(
  o: THREE.Vector3,
  d: THREE.Vector3,
  cx: number,
  cy: number,
  cz: number,
  r: number,
): number | null {
  const ox = o.x - cx;
  const oy = o.y - cy;
  const oz = o.z - cz;
  const b = ox * d.x + oy * d.y + oz * d.z;
  const c = ox * ox + oy * oy + oz * oz - r * r;
  const disc = b * b - c;
  if (disc < 0) return null;
  const t = -b - Math.sqrt(disc);
  return t > 0 ? t : null;
}
