import * as THREE from 'three';
import { type Input } from '../core/Input';
import { getGroundHeight } from '../world/WorldLayout';
import { type WantedSystem } from './WantedSystem';

export interface DeliverySpot {
  id: string;
  label: string;
  x: number;
  z: number;
}

export interface DeliveryHudSnapshot {
  active: boolean;
  targetLabel: string | null;
  targetX: number | null;
  targetZ: number | null;
  timeRemaining: number;
  timeTotal: number;
  reward: number;
  nearbyPickup: { label: string; rewardPreview: string } | null;
  pickupBlips: { x: number; z: number }[];
  bannerText: string | null;
}

const DELIVERY_SPOTS: readonly DeliverySpot[] = [
  { id: 'carlyle', label: 'The Carlyle 露天咖啡座', x: 25.5, z: 74.0 },
  { id: 'crescent', label: 'Crescent 精品咖啡厅', x: 25.5, z: 46.0 },
  { id: 'colony', label: 'Colony 霓虹咖啡廊', x: 25.5, z: -46.0 },
  { id: 'ocean_plaza', label: 'Ocean Plaza 酒店正门', x: 25.5, z: -74.0 },
  { id: 'pavilion_s', label: '南滩海滨咖啡亭', x: 59.5, z: 55.0 },
  { id: 'pavilion_n', label: '北滩海滨咖啡亭', x: 59.5, z: -55.0 },
  { id: 'tower_6st', label: '6 ST 救生员塔', x: 106.5, z: -125.0 },
  { id: 'tower_10st', label: '10 ST 救生员塔', x: 106.5, z: 0.0 },
  { id: 'tower_14st', label: '14 ST 救生员塔', x: 106.5, z: 125.0 },
  { id: 'starlight', label: '装饰艺术西区 Starlight', x: -85.0, z: 55.0 },
  { id: 'astor', label: '装饰艺术西区 Astor', x: -145.0, z: -55.0 },
  { id: 'roundabout', label: '中心棕榈环岛广场', x: 17.5, z: 16.5 },
];

const PICKUP_RADIUS = 5.0;
const DROPOFF_RADIUS = 6.0;

interface BeaconVisual {
  group: THREE.Group;
  ring: THREE.Mesh;
  beam: THREE.Mesh;
  ringMat: THREE.MeshBasicMaterial;
  beamMat: THREE.MeshBasicMaterial;
}

function createBeaconVisual(colorHex: number, height: number, radius: number): BeaconVisual {
  const group = new THREE.Group();

  const ringMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const ringGeo = new THREE.RingGeometry(radius * 0.72, radius, 32);
  ringGeo.rotateX(-Math.PI / 2);
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 0.12;

  const beamMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.24,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const beamGeo = new THREE.CylinderGeometry(radius * 0.42, radius * 0.65, height, 20, 1, true);
  beamGeo.translate(0, height * 0.5, 0);
  const beam = new THREE.Mesh(beamGeo, beamMat);

  group.add(ring, beam);
  return { group, ring, beam, ringMat, beamMat };
}

export class DeliveryMission {
  public readonly group = new THREE.Group();

  private active = false;
  private dropoffSpot: DeliverySpot | null = null;
  private timeRemaining = 0;
  private timeTotal = 60;
  private reward = 0;

  private activePickups: DeliverySpot[] = [];
  private readonly pickupBeacons: BeaconVisual[] = [];
  private readonly dropoffBeacon: BeaconVisual;

  private bannerTimer = 0;
  private bannerText: string | null = null;
  private toastCallback: ((msg: string, dur?: number) => void) | null = null;

  constructor() {
    this.group.name = 'DeliveryBeacons';

    for (let i = 0; i < 3; i++) {
      const b = createBeaconVisual(0xffd166, 9.5, 2.5);
      this.pickupBeacons.push(b);
      this.group.add(b.group);
    }

    this.dropoffBeacon = createBeaconVisual(0x38f2e6, 16.0, 3.2);
    this.dropoffBeacon.group.visible = false;
    this.group.add(this.dropoffBeacon.group);

    this.refreshPickupSpots();
  }

  public setToastCallback(cb: (msg: string, dur?: number) => void): void {
    this.toastCallback = cb;
  }

  public isActive(): boolean {
    return this.active;
  }

  public cancelOnBusted(): void {
    if (!this.active) return;
    this.active = false;
    this.dropoffSpot = null;
    this.dropoffBeacon.group.visible = false;
    this.refreshPickupSpots();
  }

  public getPickupSpots(): readonly DeliverySpot[] {
    return this.active ? [] : this.activePickups;
  }

  public getActiveTarget(): { x: number; z: number; label: string } | null {
    if (!this.active || !this.dropoffSpot) return null;
    return {
      x: this.dropoffSpot.x,
      z: this.dropoffSpot.z,
      label: this.dropoffSpot.label,
    };
  }

  private refreshPickupSpots(): void {
    // Fisher-Yates shuffle all landmarks so each startup and post-mission set is freshly randomized
    const pool = [...DELIVERY_SPOTS];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = pool[i]!;
      pool[i] = pool[j]!;
      pool[j] = tmp;
    }

    const chosen: DeliverySpot[] = [];
    for (const spot of pool) {
      if (chosen.length >= 3) break;
      const wellSpaced = chosen.every((c) => Math.hypot(c.x - spot.x, c.z - spot.z) >= 45);
      if (wellSpaced) {
        chosen.push(spot);
      }
    }
    for (const spot of pool) {
      if (chosen.length >= 3) break;
      if (!chosen.includes(spot)) {
        chosen.push(spot);
      }
    }

    this.activePickups = chosen;
    for (let i = 0; i < this.pickupBeacons.length; i++) {
      const beacon = this.pickupBeacons[i]!;
      const spot = this.activePickups[i];
      if (spot && !this.active) {
        const y = getGroundHeight(spot.x, spot.z);
        beacon.group.position.set(spot.x, y, spot.z);
        beacon.group.visible = true;
      } else {
        beacon.group.visible = false;
      }
    }
  }

  private startJob(from: DeliverySpot): void {
    const candidates = DELIVERY_SPOTS.filter((s) => {
      if (s.id === from.id) return false;
      const dist = Math.hypot(s.x - from.x, s.z - from.z);
      return dist >= 95;
    });
    const pool = candidates.length > 0 ? candidates : DELIVERY_SPOTS.filter((s) => s.id !== from.id);
    const target = pool[Math.floor(Math.random() * pool.length)]!;
    const dist = Math.hypot(target.x - from.x, target.z - from.z);

    // 45-75s timer and $250-$600 reward scaled by cross-town distance
    const distNorm = THREE.MathUtils.clamp((dist - 95) / 160, 0, 1);
    const timeLimit = Math.round(THREE.MathUtils.lerp(45, 75, distNorm));
    const reward = Math.round(THREE.MathUtils.lerp(250, 600, distNorm) / 10) * 10;

    this.active = true;
    this.dropoffSpot = target;
    this.timeTotal = timeLimit;
    this.timeRemaining = timeLimit;
    this.reward = reward;
    this.bannerTimer = 0;
    this.bannerText = null;

    for (const b of this.pickupBeacons) {
      b.group.visible = false;
    }
    const ty = getGroundHeight(target.x, target.z);
    this.dropoffBeacon.group.position.set(target.x, ty, target.z);
    this.dropoffBeacon.group.visible = true;

    this.toastCallback?.(
      `已接取送达任务：${timeLimit}秒内送往「${target.label}」（赏金 $${reward}）`,
      4.0,
    );
  }

  public update(
    dt: number,
    elapsed: number,
    input: Input,
    playerPos: { x: number; z: number },
    wanted: WantedSystem,
  ): DeliveryHudSnapshot {
    const clampedDt = Math.min(dt, 0.05);

    if (this.bannerTimer > 0) {
      this.bannerTimer -= clampedDt;
      if (this.bannerTimer <= 0) {
        this.bannerText = null;
      }
    }

    // Animate visible beacons
    const pulse = 0.85 + Math.sin(elapsed * 4.2) * 0.15;
    for (let i = 0; i < this.pickupBeacons.length; i++) {
      const b = this.pickupBeacons[i]!;
      if (!b.group.visible) continue;
      b.ring.scale.setScalar(pulse);
      b.beamMat.opacity = 0.2 + Math.sin(elapsed * 3.5 + i) * 0.08;
    }
    if (this.dropoffBeacon.group.visible) {
      this.dropoffBeacon.ring.scale.setScalar(0.88 + Math.sin(elapsed * 5.2) * 0.14);
      this.dropoffBeacon.beamMat.opacity = 0.28 + Math.sin(elapsed * 4.5) * 0.1;
    }

    if (this.active && this.dropoffSpot) {
      this.timeRemaining -= clampedDt;
      const distToDrop = Math.hypot(
        playerPos.x - this.dropoffSpot.x,
        playerPos.z - this.dropoffSpot.z,
      );

      if (distToDrop <= DROPOFF_RADIUS) {
        const earned = this.reward;
        const doneLabel = this.dropoffSpot.label;
        wanted.addCash(earned);
        this.active = false;
        this.dropoffSpot = null;
        this.dropoffBeacon.group.visible = false;
        this.bannerTimer = 3.2;
        this.bannerText = `送达完成！+${'$'}${earned}`;
        this.toastCallback?.(`成功送达「${doneLabel}」！获得赏金 $${earned}`, 3.8);
        this.refreshPickupSpots();
      } else if (this.timeRemaining <= 0) {
        this.active = false;
        this.dropoffSpot = null;
        this.dropoffBeacon.group.visible = false;
        this.bannerTimer = 2.8;
        this.bannerText = '送达超时，任务失败';
        this.toastCallback?.('未能在规定时间内送达，任务失败', 3.2);
        this.refreshPickupSpots();
      }

      return {
        active: this.active,
        targetLabel: this.dropoffSpot ? this.dropoffSpot.label : null,
        targetX: this.dropoffSpot ? this.dropoffSpot.x : null,
        targetZ: this.dropoffSpot ? this.dropoffSpot.z : null,
        timeRemaining: Math.max(0, this.timeRemaining),
        timeTotal: this.timeTotal,
        reward: this.reward,
        nearbyPickup: null,
        pickupBlips: [],
        bannerText: this.bannerText,
      };
    }

    // Check nearby pickup beacon & [E] accept
    let nearest: DeliverySpot | null = null;
    let nearestDist = PICKUP_RADIUS;
    for (const spot of this.activePickups) {
      const d = Math.hypot(playerPos.x - spot.x, playerPos.z - spot.z);
      if (d <= nearestDist) {
        nearestDist = d;
        nearest = spot;
      }
    }

    if (nearest && input.consumePressed('KeyE')) {
      this.startJob(nearest);
    }

    return {
      active: this.active,
      targetLabel: this.dropoffSpot ? this.dropoffSpot.label : null,
      targetX: this.dropoffSpot ? this.dropoffSpot.x : null,
      targetZ: this.dropoffSpot ? this.dropoffSpot.z : null,
      timeRemaining: 0,
      timeTotal: this.timeTotal,
      reward: 0,
      nearbyPickup: nearest ? { label: nearest.label, rewardPreview: '$250–$600' } : null,
      pickupBlips: this.active ? [] : this.activePickups.map((s) => ({ x: s.x, z: s.z })),
      bannerText: this.bannerText,
    };
  }
}
