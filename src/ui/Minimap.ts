import { type VehicleMapBlip } from '../core/InteractionController';
import { type DeliveryHudSnapshot } from '../gameplay/DeliveryMission';
import {
  LIFEGUARD_TOWER_COORDS,
  OCEAN_DRIVE_HALF_WIDTH,
  RAMP_HALF_WIDTH,
  RAMP_TOP_X,
  RAMP_ZS,
  ROUNDABOUT_OUTER_R,
  SEAWALL_X,
  getOceanDriveCenterX,
} from '../world/WorldLayout';

export interface MinimapRenderState {
  playerX: number;
  playerZ: number;
  playerYaw: number;
  isDriving: boolean;
  elapsed: number;
  delivery: DeliveryHudSnapshot;
  vehicleBlips: readonly VehicleMapBlip[];
}

export class Minimap {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly compassEl: HTMLElement;
  private readonly cssSize: number;
  private rotatingMode = false;

  constructor(canvas: HTMLCanvasElement, compassEl: HTMLElement, cssSize = 156) {
    this.canvas = canvas;
    this.compassEl = compassEl;
    this.cssSize = cssSize;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(cssSize * dpr);
    this.canvas.height = Math.round(cssSize * dpr);
    this.canvas.style.width = `${cssSize}px`;
    this.canvas.style.height = `${cssSize}px`;
    this.ctx = this.canvas.getContext('2d');
    if (this.ctx) {
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  public isRotatingMode(): boolean {
    return this.rotatingMode;
  }

  public toggleMode(): boolean {
    this.rotatingMode = !this.rotatingMode;
    return this.rotatingMode;
  }

  public render(state: MinimapRenderState): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const size = this.cssSize;
    const half = size * 0.5;
    const scale = 0.72;
    const mapRotation = this.rotatingMode ? state.playerYaw - Math.PI : 0;

    ctx.clearRect(0, 0, size, size);
    ctx.save();
    ctx.beginPath();
    ctx.arc(half, half, half - 2, 0, Math.PI * 2);
    ctx.clip();

    // City block backdrop
    ctx.fillStyle = '#202435';
    ctx.fillRect(0, 0, size, size);

    ctx.save();
    ctx.translate(half, half);
    if (mapRotation !== 0) {
      ctx.rotate(mapRotation);
    }

    const toLocal = (wx: number, wz: number): [number, number] => [
      (wx - state.playerX) * scale,
      (wz - state.playerZ) * scale,
    ];

    // Beach & Ocean (large vertical extent to stay covered when rotated)
    const [beachX] = toLocal(SEAWALL_X, 0);
    const [oceanX] = toLocal(153, 0);
    const span = size * 2.2;
    ctx.fillStyle = '#d9c5a0';
    ctx.fillRect(beachX, -span, Math.max(0, oceanX - beachX), span * 2);
    ctx.fillStyle = '#1b5f6e';
    ctx.fillRect(oceanX, -span, span, span * 2);

    // Subtle shoreline foam line
    ctx.strokeStyle = 'rgba(255, 245, 225, 0.55)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(oceanX, -span);
    ctx.lineTo(oceanX, span);
    ctx.stroke();

    // Coastal grass park strip
    const [parkLeft] = toLocal(50, 0);
    ctx.fillStyle = '#386647';
    ctx.fillRect(parkLeft, -span, Math.max(0, beachX - parkLeft), span * 2);

    // West N-S avenues
    ctx.strokeStyle = '#585f78';
    ctx.lineWidth = 10 * scale;
    for (const ax of [-205, -145, -85, -32]) {
      const [mx, my0] = toLocal(ax, -190);
      const [, my1] = toLocal(ax, 190);
      ctx.beginPath();
      ctx.moveTo(mx, my0);
      ctx.lineTo(mx, my1);
      ctx.stroke();
    }

    // West E-W avenues & ramp connectors
    for (const az of [-185, -110, 0, 110, 185]) {
      const [mx0, my] = toLocal(-210, az);
      const isRamp = az === -110 || az === 0 || az === 110;
      const [mx1] = toLocal(isRamp ? SEAWALL_X : 42, az);
      ctx.lineWidth = (az === 0 ? 14 : 10) * scale;
      ctx.beginPath();
      ctx.moveTo(mx0, my);
      ctx.lineTo(mx1, my);
      ctx.stroke();
    }

    // Highlighted seawall ramps onto the beach
    ctx.fillStyle = '#7c849f';
    for (const rz of RAMP_ZS) {
      const [rx0, ry0] = toLocal(RAMP_TOP_X, rz - RAMP_HALF_WIDTH);
      const [rx1, ry1] = toLocal(SEAWALL_X, rz + RAMP_HALF_WIDTH);
      ctx.fillRect(rx0, ry0, rx1 - rx0, ry1 - ry0);
    }

    // Winding Ocean Drive
    ctx.strokeStyle = '#737b96';
    ctx.lineWidth = OCEAN_DRIVE_HALF_WIDTH * 2 * scale;
    ctx.beginPath();
    for (let z = -210; z <= 210; z += 10) {
      const [mx, my] = toLocal(getOceanDriveCenterX(z), z);
      if (z === -210) ctx.moveTo(mx, my);
      else ctx.lineTo(mx, my);
    }
    ctx.stroke();

    // Central Palm Roundabout
    const [rx, ry] = toLocal(0, 0);
    ctx.beginPath();
    ctx.arc(rx, ry, (ROUNDABOUT_OUTER_R - 7) * scale, 0, Math.PI * 2);
    ctx.lineWidth = 14 * scale;
    ctx.stroke();

    // Lifeguard towers
    ctx.fillStyle = '#38f2e6';
    for (const lt of LIFEGUARD_TOWER_COORDS) {
      const [lx, ly] = toLocal(lt.x, lt.z);
      ctx.fillRect(lx - 2.5, ly - 2.5, 5, 5);
    }

    // Delivery pickup beacons (pulsing gold)
    const pickupPulse = 4.0 + Math.sin(state.elapsed * 4.5) * 0.9;
    for (const p of state.delivery.pickupBlips) {
      const [px, py] = toLocal(p.x, p.z);
      ctx.fillStyle = 'rgba(255, 209, 102, 0.25)';
      ctx.beginPath();
      ctx.arc(px, py, pickupPulse + 2.4, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffd166';
      ctx.strokeStyle = '#181422';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(px, py, 4.0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Active delivery dropoff target (with radar-rim clamp when distant)
    if (
      state.delivery.active &&
      state.delivery.targetX !== null &&
      state.delivery.targetZ !== null
    ) {
      const [rawX, rawY] = toLocal(state.delivery.targetX, state.delivery.targetZ);
      const dist = Math.hypot(rawX, rawY);
      const maxR = half - 10;
      let tx = rawX;
      let ty = rawY;
      if (dist > maxR) {
        tx = (rawX / dist) * maxR;
        ty = (rawY / dist) * maxR;
      }
      ctx.fillStyle = 'rgba(56, 242, 230, 0.26)';
      ctx.beginPath();
      ctx.arc(tx, ty, 8 + Math.sin(state.elapsed * 6) * 1.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#38f2e6';
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(tx, ty, 5.0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Vehicles (flashing red/blue police blips + civilian/parked blips)
    const sirenFlash = Math.floor(state.elapsed * 7) % 2 === 0;
    for (const v of state.vehicleBlips) {
      if (v.isCurrent) continue;
      const [vx, vy] = toLocal(v.x, v.z);
      if (v.driverMode === 'police') {
        if (v.lightbarActive) {
          ctx.fillStyle = sirenFlash ? 'rgba(255, 46, 99, 0.35)' : 'rgba(56, 189, 248, 0.35)';
          ctx.beginPath();
          ctx.arc(vx, vy, 7.2, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = v.lightbarActive ? (sirenFlash ? '#ff2e63' : '#38bdf8') : '#38bdf8';
        ctx.beginPath();
        ctx.arc(vx, vy, v.lightbarActive ? 4.0 : 3.0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = v.driverMode === 'traffic' ? '#f4dc8d' : '#ffd166';
        ctx.beginPath();
        ctx.arc(vx, vy, 2.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();

    // Player / Driven Vehicle heading arrow at center
    ctx.save();
    ctx.translate(half, half);
    const arrowRot = this.rotatingMode ? Math.PI : -state.playerYaw;
    ctx.rotate(arrowRot);
    ctx.fillStyle = state.isDriving ? '#38f2e6' : '#ff2e63';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, 7);
    ctx.lineTo(-5, -5);
    ctx.lineTo(0, -2.5);
    ctx.lineTo(5, -5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Subtle inner rim vignette
    const vig = ctx.createRadialGradient(half, half, half * 0.65, half, half, half);
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, 'rgba(8, 10, 18, 0.42)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, size, size);

    ctx.restore();

    // Update compass 'N' indicator position along radar edge
    if (this.rotatingMode) {
      const northAngle = mapRotation - Math.PI * 0.5;
      const r = half - 10;
      const nx = half + Math.cos(northAngle) * r;
      const ny = half + Math.sin(northAngle) * r;
      this.compassEl.style.left = `${nx}px`;
      this.compassEl.style.top = `${ny}px`;
      this.compassEl.style.transform = 'translate(-50%, -50%)';
    } else {
      this.compassEl.style.left = '50%';
      this.compassEl.style.top = '5px';
      this.compassEl.style.transform = 'translateX(-50%)';
    }
  }
}
