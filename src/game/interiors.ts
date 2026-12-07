import * as THREE from 'three';
import type { ColliderWorld } from './collision.ts';

export type InteriorId = 'clinic' | 'gunshop';

export interface InteriorDef {
  id: InteriorId;
  name: string;
  /** Street-level door on the building facade. */
  doorX: number;
  doorZ: number;
  /** Interior room centre (far away from the city so it never overlaps). */
  roomX: number;
  roomZ: number;
  price: number;
  counterLabel: string;
  color: number;
}

export const INTERIORS: InteriorDef[] = [
  {
    id: 'clinic',
    name: '诊所',
    doorX: 63.7,
    doorZ: 21,
    roomX: 300,
    roomZ: 300,
    price: 300,
    counterLabel: '治疗（回满生命）',
    color: 0x7df7b8,
  },
  {
    id: 'gunshop',
    name: '枪店',
    doorX: 63.7,
    doorZ: -21,
    roomX: 340,
    roomZ: 300,
    price: 400,
    counterLabel: '补给（补满弹药）',
    color: 0xffd166,
  },
];

/** A small shop room plus its street door. */
export class Interior {
  readonly counterPos: THREE.Vector3;
  readonly exitPos: THREE.Vector3;
  readonly spawnPos: THREE.Vector3;

  constructor(
    readonly def: InteriorDef,
    scene: THREE.Scene,
    colliders: ColliderWorld,
  ) {
    this.buildDoorFrame(scene);
    this.buildRoom(scene, colliders);
    this.counterPos = new THREE.Vector3(def.roomX, 0, def.roomZ - 3.4);
    this.exitPos = new THREE.Vector3(def.roomX, 0, def.roomZ + 4.4);
    this.spawnPos = new THREE.Vector3(def.roomX, 0, def.roomZ + 1.9);
  }

  private buildDoorFrame(scene: THREE.Scene): void {
    const g = new THREE.Group();
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x262a33,
      roughness: 0.5,
      metalness: 0.6,
    });
    const glowMat = new THREE.MeshStandardMaterial({
      color: this.def.color,
      emissive: this.def.color,
      emissiveIntensity: 1.8,
    });

    const postL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 2.7, 0.16), frameMat);
    postL.position.set(-1.25, 1.35, 0);
    const postR = postL.clone();
    postR.position.x = 1.25;
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.2, 0.2), frameMat);
    lintel.position.set(0, 2.75, 0);
    const glowBar = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.08, 0.08), glowMat);
    glowBar.position.set(0, 2.55, 0.12);
    const mat = new THREE.Mesh(
      new THREE.BoxGeometry(2.1, 2.4, 0.08),
      new THREE.MeshStandardMaterial({
        color: 0x0e1116,
        emissive: this.def.color,
        emissiveIntensity: 0.18,
        roughness: 0.9,
      }),
    );
    mat.position.set(0, 1.2, -0.04);

    g.add(postL, postR, lintel, glowBar, mat);
    g.position.set(this.def.doorX, 0, this.def.doorZ);
    g.rotation.y = Math.PI / 2;
    scene.add(g);

    // Sign above the door.
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = 'rgba(10,12,16,0.9)';
      ctx.fillRect(0, 0, 256, 64);
      ctx.font = '700 40px "Microsoft YaHei", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#' + this.def.color.toString(16).padStart(6, '0');
      ctx.fillText(this.def.name, 128, 34);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(2.2, 0.55),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: false }),
    );
    sign.position.set(this.def.doorX - 0.16, 3.15, this.def.doorZ);
    sign.rotation.y = -Math.PI / 2;
    scene.add(sign);
  }

  private buildRoom(scene: THREE.Scene, colliders: ColliderWorld): void {
    const { roomX: cx, roomZ: cz } = this.def;
    const g = new THREE.Group();
    g.position.set(cx, 0, cz);

    const floorMat = new THREE.MeshStandardMaterial({ color: 0x2a2f39, roughness: 0.85 });
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xdfd6c4, roughness: 0.9 });
    const trimMat = new THREE.MeshStandardMaterial({
      color: this.def.color,
      emissive: this.def.color,
      emissiveIntensity: 0.5,
      roughness: 0.6,
    });

    const floor = new THREE.Mesh(new THREE.BoxGeometry(14, 0.2, 10), floorMat);
    floor.position.set(0, -0.1, 0);
    floor.receiveShadow = true;
    g.add(floor);

    const ceiling = new THREE.Mesh(new THREE.BoxGeometry(14, 0.2, 10), floorMat);
    ceiling.position.set(0, 3.4, 0);
    g.add(ceiling);

    const wallH = 3.4;
    const walls: [number, number, number, number, number][] = [
      // w, h, d, x, z
      [14, wallH, 0.3, 0, -5],
      [0.3, wallH, 10, -7, 0],
      [0.3, wallH, 10, 7, 0],
    ];
    for (const [w, h, d, x, z] of walls) {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wallMat);
      mesh.position.set(x, h / 2, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      g.add(mesh);
      colliders.add(cx + x - w / 2, cx + x + w / 2, cz + z - d / 2, cz + z + d / 2, 'building');
    }

    // South wall with a 2.4m door gap in the middle.
    for (const side of [-1, 1]) {
      const w = 5.8;
      const x = side * (1.2 + w / 2);
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, wallH, 0.3), wallMat);
      mesh.position.set(x, wallH / 2, 5);
      mesh.castShadow = true;
      g.add(mesh);
      colliders.add(
        cx + x - w / 2,
        cx + x + w / 2,
        cz + 5 - 0.15,
        cz + 5 + 0.15,
        'building',
      );
    }

    // Threshold collider across the door gap (leave via E, not by walking out).
    colliders.add(cx - 1.25, cx + 1.25, cz + 5.02, cz + 5.4, 'building');

    // Counter.
    const counter = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.05, 1.0), trimMat);
    counter.position.set(0, 0.52, -3.4);
    counter.castShadow = true;
    counter.receiveShadow = true;
    g.add(counter);
    colliders.add(cx - 2.1, cx + 2.1, cz - 3.9, cz - 2.9, 'building');

    const stool = new THREE.Mesh(
      new THREE.CylinderGeometry(0.3, 0.3, 0.7, 10),
      new THREE.MeshStandardMaterial({ color: 0x8a8f99, roughness: 0.6 }),
    );
    stool.position.set(2.6, 0.35, -2.6);
    g.add(stool);

    // Neon strip along the back wall.
    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(9, 0.12, 0.12),
      new THREE.MeshStandardMaterial({
        color: this.def.color,
        emissive: this.def.color,
        emissiveIntensity: 2.2,
      }),
    );
    strip.position.set(0, 2.6, -4.8);
    g.add(strip);

    // Lighting.
    const lamp = new THREE.PointLight(this.def.color, 18, 18, 2);
    lamp.position.set(0, 2.9, 0);
    g.add(lamp);
    const fill = new THREE.PointLight(0xfff1e0, 8, 16, 2);
    fill.position.set(0, 2.4, 3);
    g.add(fill);

    // Exit door frame (inside).
    const exitFrame = new THREE.Group();
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x262a33,
      roughness: 0.5,
      metalness: 0.6,
    });
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.4, 0.14), frameMat);
      post.position.set(side * 1.2, 1.2, 0);
      exitFrame.add(post);
    }
    const head = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.16, 0.16), frameMat);
    head.position.set(0, 2.42, 0);
    exitFrame.add(head);
    exitFrame.position.set(0, 0, 5);
    g.add(exitFrame);

    scene.add(g);
  }
}

export class Interiors {
  readonly items: Interior[];

  constructor(scene: THREE.Scene, colliders: ColliderWorld, defs: InteriorDef[] = INTERIORS) {
    this.items = defs.map((def) => new Interior(def, scene, colliders));
  }

  /** Street door the player is standing at. */
  nearDoor(x: number, z: number): Interior | null {
    for (const item of this.items) {
      if (Math.hypot(item.def.doorX - x, item.def.doorZ - z) < 2.4) return item;
    }
    return null;
  }

  /** Interior whose counter the player is facing. */
  nearCounter(x: number, z: number): Interior | null {
    for (const item of this.items) {
      if (
        Math.abs(item.def.roomX - x) < 14 &&
        Math.abs(item.def.roomZ - z) < 10 &&
        item.counterPos.distanceTo(new THREE.Vector3(x, 0, z)) < 3.2
      ) {
        return item;
      }
    }
    return null;
  }

  nearExit(interior: Interior, x: number, z: number): boolean {
    return Math.hypot(interior.exitPos.x - x, interior.exitPos.z - z) < 2.2;
  }
}
