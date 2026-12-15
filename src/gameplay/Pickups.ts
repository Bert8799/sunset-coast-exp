import * as T from 'three';
import { getGroundHeight } from '../world/WorldLayout';

const LIMIT = 24;
const LIFE = 30;

function banknote() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#b5f4ad';
  c.fillRect(0, 0, 256, 128);
  c.strokeStyle = '#116044';
  c.lineWidth = 5;
  c.strokeRect(8, 8, 240, 112);
  c.lineWidth = 2;
  c.strokeRect(15, 15, 226, 98);
  c.fillStyle = '#116044';
  c.beginPath();
  c.ellipse(128, 64, 55, 44, 0, 0, Math.PI * 2);
  c.fill();
  c.font = 'bold 38px serif';
  c.textAlign = 'center';
  for (const x of [45, 211]) c.fillText('25', x, 77);
  c.fillStyle = '#faffdb';
  c.font = 'bold 72px serif';
  c.fillText('$', 128, 85);
  c.fillStyle = '#ffe393';
  c.fillRect(166, 0, 21, 128);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return map;
}

export class Pickups {
  readonly group = new T.Group();
  private readonly slots = Array.from({ length: LIMIT }, () => ({
    x: 0, z: 0, life: 0, mesh: new T.Group(),
  }));

  constructor() {
    const paper = new T.MeshBasicMaterial({ map: banknote() });
    const edge = new T.MeshStandardMaterial({ color: 0x69cb83 });
    const note = new T.BoxGeometry(.52, .064, .26);
    const ring = new T.TorusGeometry(.36, .014, 6, 32);
    const glow = new T.MeshBasicMaterial({ color: 0x65ffc5 });
    for (const { mesh } of this.slots) {
      const stack = new T.Mesh(note, [edge, edge, paper, paper, edge, edge]);
      stack.rotation.x = .55;
      const halo = new T.Mesh(ring, glow);
      halo.rotation.x = Math.PI / 2;
      halo.position.y = -.22;
      mesh.add(stack, halo);
      mesh.visible = false;
      this.group.add(mesh);
    }
  }

  get markers() { return this.slots.filter(slot => slot.life > 0); }

  drop(x: number, z: number) {
    const slot = this.slots.reduce((a, b) => a.life <= b.life ? a : b);
    slot.x = x;
    slot.z = z;
    slot.life = LIFE;
    slot.mesh.position.set(x, getGroundHeight(x, z) + .29, z);
    slot.mesh.visible = true;
  }

  update(dt: number, walker: T.Vector3 | null) {
    let cash = 0;
    for (const slot of this.slots) {
      if (slot.life <= 0) continue;
      slot.life -= dt;
      const { mesh } = slot;
      if (slot.life > 0 && walker && Math.hypot(slot.x - walker.x, slot.z - walker.z) <= 1.5) {
        slot.life = 0;
        cash += 25;
      }
      mesh.visible = slot.life > 0;
      mesh.rotation.y += dt * 1.8;
      mesh.children[0]!.position.y = .045 * Math.sin(slot.life * 4);
    }
    return cash;
  }
}
