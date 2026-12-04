import * as THREE from 'three';

function puffTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
    g.addColorStop(0, 'rgba(255,250,240,0.95)');
    g.addColorStop(0.5, 'rgba(240,232,220,0.45)');
    g.addColorStop(1, 'rgba(240,232,220,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Pooled tyre marks drawn as instanced quads on the tarmac. */
export class SkidMarks {
  private readonly mesh: THREE.InstancedMesh;
  private cursor = 0;
  private readonly matrix = new THREE.Matrix4();
  private readonly quat = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3(1, 1, 1);
  private readonly pos = new THREE.Vector3();

  constructor(scene: THREE.Scene, capacity = 260) {
    const geo = new THREE.PlaneGeometry(0.34, 0.55);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x14151a,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, capacity);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < capacity; i++) {
      this.mesh.setMatrixAt(i, new THREE.Matrix4().makeScale(0, 0, 0));
    }
    scene.add(this.mesh);
  }

  add(x: number, z: number, yaw: number, width = 1): void {
    this.quat.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    this.scale.set(width, 1, 1);
    this.pos.set(x, 0.028, z);
    this.matrix.compose(this.pos, this.quat, this.scale);
    this.mesh.setMatrixAt(this.cursor, this.matrix);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.cursor = (this.cursor + 1) % this.mesh.count;
  }
}

interface Puff {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

/** Lightweight tyre-smoke / dust / debris particle cloud. */
export class SmokeTrail {
  private readonly points: THREE.Points;
  private readonly puffs: Puff[] = [];
  private readonly positions: Float32Array;

  constructor(scene: THREE.Scene, capacity = 160) {
    this.positions = new Float32Array(capacity * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    const mat = new THREE.PointsMaterial({
      size: 1.25,
      map: puffTexture(),
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      color: 0xd9d2c6,
      sizeAttenuation: true,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
    for (let i = 0; i < capacity; i++) {
      this.puffs.push({
        pos: new THREE.Vector3(0, -999, 0),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
      });
    }
  }

  emit(x: number, y: number, z: number, strength = 1): void {
    const puff = this.puffs.find((p) => p.life <= 0);
    if (!puff) return;
    puff.pos.set(x, y, z);
    puff.vel.set((Math.random() - 0.5) * 1.6, 0.8 + Math.random() * 0.8, (Math.random() - 0.5) * 1.6);
    puff.maxLife = 0.7 + Math.random() * 0.6;
    puff.life = puff.maxLife * Math.min(1, strength);
  }

  update(dt: number): void {
    let i = 0;
    for (const puff of this.puffs) {
      if (puff.life > 0) {
        puff.life -= dt;
        puff.pos.addScaledVector(puff.vel, dt);
        puff.vel.multiplyScalar(1 - 1.6 * dt);
        puff.vel.y += 0.6 * dt;
      }
      const idx = i * 3;
      if (puff.life > 0) {
        this.positions[idx] = puff.pos.x;
        this.positions[idx + 1] = puff.pos.y;
        this.positions[idx + 2] = puff.pos.z;
      } else {
        this.positions[idx] = 0;
        this.positions[idx + 1] = -999;
        this.positions[idx + 2] = 0;
      }
      i++;
    }
    const attr = this.points.geometry.getAttribute('position');
    if (attr) attr.needsUpdate = true;
  }
}
