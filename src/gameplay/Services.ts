import type { Health } from './Combat';
import type { WantedSystem } from './WantedSystem';
import type { VehicleEntity } from '../vehicles/InteractionController';

export const SERVICES = [
  { kind: 'cafe', x: 19.8, z: -85, radius: 2.25, price: 50, name: '海风咖啡', color: '#ff7294' },
  { kind: 'garage', x: -83.5, z: 100, radius: 3.5, price: 100, name: '西区修车厂', color: '#35e6d0' },
] as const;

export function serviceAction(
  position: { x: number; z: number }, vehicle: VehicleEntity | null, health: Health,
  wallet: WantedSystem, pressed: boolean, toast: (message: string) => void,
): string | null {
  const site = SERVICES.find(s => Math.hypot(position.x - s.x, position.z - s.z) <= s.radius);
  if (!site) return null;
  const cafe = site.kind === 'cafe';
  const action = cafe ? '恢复全部生命' : '修复车辆';
  const price = `$${site.price}`;
  const condition = cafe && vehicle ? '请下车' : !cafe && !vehicle ? '请驾车进入'
    : vehicle && vehicle.physics.totalSpeed > .25 ? '请停车' : null;
  if (condition) return `${condition} · ${action} ${price}`;
  const meter = vehicle?.durability ?? health;
  if (pressed) {
    if (meter.points >= meter.maxPoints) toast(cafe ? '生命值已满' : '车辆无需维修');
    else if (wallet.cash < site.price) toast(`现金不足 · 需要 ${price}`);
    else {
      wallet.addCash(-site.price);
      meter.points = meter.maxPoints;
      toast(`${cafe ? '生命已恢复' : '车辆已修复'} · −${price}`);
    }
  }
  return `[E] ${action} · ${price}`;
}
