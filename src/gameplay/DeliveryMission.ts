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
  nearbyPickup: { label: string } | null;
  pickupBlips: { x: number; z: number }[];
  bannerText: string | null;
}

const SPOTS: readonly DeliverySpot[] = [
  { id: 'carlyle', label: 'Carlyle 露天咖啡座', x: 25, z: 60 },
  { id: 'crescent', label: 'Crescent 咖啡厅', x: 25, z: -62 },
  { id: 'ocean_plaza', label: 'Ocean Plaza 正门', x: 20, z: 128 },
  { id: 'kiosk_n', label: '北滩咖啡亭', x: 62, z: -55 },
  { id: 'kiosk_s', label: '南滩咖啡亭', x: 62, z: 55 },
  { id: 'tower_6', label: '6 ST 救生塔', x: 107, z: -120 },
  { id: 'tower_10', label: '10 ST 救生塔', x: 107, z: 0 },
  { id: 'tower_14', label: '14 ST 救生塔', x: 107, z: 120 },
  { id: 'starlight', label: '西区 Starlight', x: -85, z: 55 },
  { id: 'astor', label: '西区 Astor', x: -145, z: -55 },
  { id: 'roundabout', label: '棕榈环岛广场', x: 17, z: 16 },
];

const PICKUP_RADIUS = 5;
const DROPOFF_RADIUS = 6;

interface Beacon {
  group: THREE.Group;
  ring: THREE.Mesh;
  beam: THREE.Mesh;
  ringMaterial: THREE.MeshBasicMaterial;
  beamMaterial: THREE.MeshBasicMaterial;
}

function createBeacon(color: number, height: number, radius: number): Beacon {
  const group = new THREE.Group();
  const ringMaterial = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const ringGeometry = new THREE.RingGeometry(radius * 0.72, radius, 32);
  ringGeometry.rotateX(-Math.PI / 2);
  const ring = new THREE.Mesh(ringGeometry, ringMaterial);
  ring.position.y = 0.12;

  const beamMaterial = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.24,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const beamGeometry = new THREE.CylinderGeometry(radius * 0.42, radius * 0.65, height, 20, 1, true);
  beamGeometry.translate(0, height * 0.5, 0);
  const beam = new THREE.Mesh(beamGeometry, beamMaterial);
  group.add(ring, beam);
  return { group, ring, beam, ringMaterial, beamMaterial };
}

export class DeliveryMission {
  public readonly group = new THREE.Group();

  onOutcome?: (event: 'accepted' | 'completed' | 'failed') => void;
  private active = false;
  private dropoff: DeliverySpot | null = null;
  private timeRemaining = 0;
  private timeTotal = 60;
  private reward = 0;
  private pickups: DeliverySpot[] = [];
  private readonly pickupBeacons: Beacon[] = [];
  private readonly dropoffBeacon: Beacon;
  private bannerTimer = 0;
  private bannerText: string | null = null;
  private toastCallback: ((message: string, duration?: number) => void) | null = null;

  constructor() {
    this.group.name = 'DeliveryBeacons';
    for (let i = 0; i < 3; i++) {
      const beacon = createBeacon(0xffd166, 9, 2.5);
      this.pickupBeacons.push(beacon);
      this.group.add(beacon.group);
    }
    this.dropoffBeacon = createBeacon(0x35e6d0, 15, 3.2);
    this.dropoffBeacon.group.visible = false;
    this.group.add(this.dropoffBeacon.group);
    this.refreshPickups();
  }

  public setToastCallback(callback: (message: string, duration?: number) => void): void {
    this.toastCallback = callback;
  }

  public cancelOnBusted(): void {
    if (!this.active) return;
    this.onOutcome?.('failed');
    this.active = false;
    this.dropoff = null;
    this.dropoffBeacon.group.visible = false;
    this.refreshPickups();
  }

  public getActiveTarget(): { x: number; z: number; label: string } | null {
    if (!this.active || !this.dropoff) return null;
    return { x: this.dropoff.x, z: this.dropoff.z, label: this.dropoff.label };
  }

  private refreshPickups(): void {
    const pool = [...SPOTS];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const temp = pool[i]!;
      pool[i] = pool[j]!;
      pool[j] = temp;
    }
    const chosen: DeliverySpot[] = [];
    for (const spot of pool) {
      if (chosen.length >= 3) break;
      if (chosen.every((other) => Math.hypot(other.x - spot.x, other.z - spot.z) >= 45)) {
        chosen.push(spot);
      }
    }
    for (const spot of pool) {
      if (chosen.length >= 3) break;
      if (!chosen.includes(spot)) chosen.push(spot);
    }
    this.pickups = chosen;
    this.pickupBeacons.forEach((beacon, index) => {
      const spot = this.pickups[index];
      if (spot && !this.active) {
        beacon.group.position.set(spot.x, getGroundHeight(spot.x, spot.z), spot.z);
        beacon.group.visible = true;
      } else {
        beacon.group.visible = false;
      }
    });
  }

  private startJob(from: DeliverySpot): void {
    const candidates = SPOTS.filter(
      (spot) => spot.id !== from.id && Math.hypot(spot.x - from.x, spot.z - from.z) >= 95,
    );
    const pool = candidates.length > 0 ? candidates : SPOTS.filter((spot) => spot.id !== from.id);
    const target = pool[Math.floor(Math.random() * pool.length)]!;
    const distance = Math.hypot(target.x - from.x, target.z - from.z);
    const normalized = THREE.MathUtils.clamp((distance - 95) / 160, 0, 1);
    this.active = true;
    this.onOutcome?.('accepted');
    this.dropoff = target;
    this.timeTotal = Math.round(THREE.MathUtils.lerp(45, 75, normalized));
    this.timeRemaining = this.timeTotal;
    this.reward = Math.round(THREE.MathUtils.lerp(250, 600, normalized) / 10) * 10;
    this.bannerTimer = 0;
    this.bannerText = null;
    for (const beacon of this.pickupBeacons) beacon.group.visible = false;
    this.dropoffBeacon.group.position.set(target.x, getGroundHeight(target.x, target.z), target.z);
    this.dropoffBeacon.group.visible = true;
    this.toastCallback?.(
      `已接取送达任务：${this.timeTotal}秒内送往「${target.label}」（$${this.reward}）`,
      4,
    );
  }

  public update(
    dt: number,
    elapsed: number,
    input: Input,
    playerPosition: { x: number; z: number },
    wanted: WantedSystem,
  ): DeliveryHudSnapshot {
    const step = Math.min(dt, 0.05);
    if (this.bannerTimer > 0) {
      this.bannerTimer -= step;
      if (this.bannerTimer <= 0) this.bannerText = null;
    }

    const pulse = 0.85 + Math.sin(elapsed * 4.2) * 0.15;
    this.pickupBeacons.forEach((beacon, index) => {
      if (!beacon.group.visible) return;
      beacon.ring.scale.setScalar(pulse);
      beacon.beamMaterial.opacity = 0.2 + Math.sin(elapsed * 3.5 + index) * 0.08;
    });
    if (this.dropoffBeacon.group.visible) {
      this.dropoffBeacon.ring.scale.setScalar(0.88 + Math.sin(elapsed * 5.2) * 0.14);
      this.dropoffBeacon.beamMaterial.opacity = 0.28 + Math.sin(elapsed * 4.5) * 0.1;
    }

    if (this.active && this.dropoff) {
      this.timeRemaining -= step;
      const distance = Math.hypot(playerPosition.x - this.dropoff.x, playerPosition.z - this.dropoff.z);
      if (distance <= DROPOFF_RADIUS) {
        wanted.addCash(this.reward);
        this.onOutcome?.('completed');
        this.toastCallback?.(`成功送达「${this.dropoff.label}」！获得 $${this.reward}`, 3.8);
        this.bannerText = `送达完成！+$${this.reward}`;
        this.bannerTimer = 3.2;
        this.active = false;
        this.dropoff = null;
        this.dropoffBeacon.group.visible = false;
        this.refreshPickups();
      } else if (this.timeRemaining <= 0) {
        this.onOutcome?.('failed');
        this.toastCallback?.('未能在规定时间内送达，任务失败', 3.2);
        this.bannerText = '送达超时，任务失败';
        this.bannerTimer = 2.8;
        this.active = false;
        this.dropoff = null;
        this.dropoffBeacon.group.visible = false;
        this.refreshPickups();
      }

      return {
        active: this.active,
        targetLabel: this.dropoff?.label ?? null,
        targetX: this.dropoff?.x ?? null,
        targetZ: this.dropoff?.z ?? null,
        timeRemaining: Math.max(0, this.timeRemaining),
        timeTotal: this.timeTotal,
        reward: this.reward,
        nearbyPickup: null,
        pickupBlips: [],
        bannerText: this.bannerText,
      };
    }

    let nearby: DeliverySpot | null = null;
    let nearest = PICKUP_RADIUS;
    for (const spot of this.pickups) {
      const distance = Math.hypot(playerPosition.x - spot.x, playerPosition.z - spot.z);
      if (distance <= nearest) {
        nearest = distance;
        nearby = spot;
      }
    }
    if (nearby && input.consumePressed('KeyE')) this.startJob(nearby);

    return {
      active: this.active,
      targetLabel: null,
      targetX: null,
      targetZ: null,
      timeRemaining: 0,
      timeTotal: this.timeTotal,
      reward: 0,
      nearbyPickup: nearby ? { label: nearby.label } : null,
      pickupBlips: this.active ? [] : this.pickups.map((spot) => ({ x: spot.x, z: spot.z })),
      bannerText: this.bannerText,
    };
  }
}
