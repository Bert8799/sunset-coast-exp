import * as THREE from 'three';

/** Simple low-poly pistol, barrel along +Z. */
export function buildPistol(): THREE.Group {
  const g = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({ color: 0x24262c, roughness: 0.45, metalness: 0.65 });
  const gripMat = new THREE.MeshStandardMaterial({ color: 0x15161a, roughness: 0.75 });

  const slide = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.07, 0.24), dark);
  slide.position.set(0, 0.03, 0.1);
  const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.04, 0.1), dark);
  barrel.position.set(0, 0.02, 0.24);
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.15, 0.07), gripMat);
  grip.position.set(0, -0.07, -0.02);
  grip.rotation.x = -0.22;
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.016, 0.06), dark);
  guard.position.set(0, -0.03, 0.05);

  g.add(slide, barrel, grip, guard);
  return g;
}

/** Simple low-poly rifle, barrel along +Z. */
export function buildRifle(): THREE.Group {
  const g = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({ color: 0x22242a, roughness: 0.5, metalness: 0.6 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x4a3524, roughness: 0.8 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.09, 0.5), dark);
  body.position.set(0, 0.03, 0.14);
  const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.032, 0.34), dark);
  barrel.position.set(0, 0.045, 0.52);
  const handguard = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 0.26), wood);
  handguard.position.set(0, 0.02, 0.36);
  const magazine = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.18, 0.09), dark);
  magazine.position.set(0, -0.09, 0.12);
  magazine.rotation.x = 0.16;
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.1, 0.26), wood);
  stock.position.set(0, 0.005, -0.16);
  const scope = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.04, 0.14), dark);
  scope.position.set(0, 0.1, 0.1);

  g.add(body, barrel, handguard, magazine, stock, scope);
  return g;
}

export interface WeaponModels {
  pistol: THREE.Group;
  rifle: THREE.Group;
}

/**
 * Parents pistol + rifle to the character's right hand.
 * Mixamo bone local +Y runs toward the fingers, so rotating -90° about X aims
 * the barrels down the arm.
 */
export function attachWeapons(model: THREE.Object3D): WeaponModels {
  let hand: THREE.Object3D | null = null;
  model.traverse((o) => {
    if (!hand && /RightHand$/.test(o.name)) hand = o;
  });

  const pistol = buildPistol();
  const rifle = buildRifle();
  const anchor = hand ?? model;

  // Mixamo skeletons often carry a 0.01 scale on the bones, which would shrink
  // a 24cm pistol to 2mm. Compensate so the gun is real-world sized.
  model.updateMatrixWorld(true);
  const ws = new THREE.Vector3();
  anchor.getWorldScale(ws);
  const k = 1 / (ws.x || 1);

  for (const [gun, y, z] of [
    [pistol, 0.06, 0.0],
    [rifle, 0.08, 0.02],
  ] as const) {
    anchor.add(gun);
    gun.rotation.set(-Math.PI / 2, 0, 0);
    gun.scale.setScalar(k);
    gun.position.set(0, y * k, z * k);
    if (!hand) {
      gun.scale.setScalar(1);
      gun.position.set(0.3, 1.12 + y, 0.24);
      gun.rotation.set(0, 0, 0);
    }
  }
  rifle.visible = false;
  return { pistol, rifle };
}

/** Backwards-compatible single-pistol attach (used for foot cops). */
export function attachPistol(model: THREE.Object3D): THREE.Group {
  return attachWeapons(model).pistol;
}
