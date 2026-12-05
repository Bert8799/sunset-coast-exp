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

/**
 * Parents a pistol to the character's right hand.
 * Mixamo bone local +Y runs toward the fingers, so rotating -90° about X aims
 * the barrel down the arm.
 */
export function attachPistol(model: THREE.Object3D): THREE.Group {
  let hand: THREE.Object3D | null = null;
  model.traverse((o) => {
    if (!hand && /RightHand$/.test(o.name)) hand = o;
  });

  const gun = buildPistol();
  if (hand) {
    const target = hand as THREE.Object3D;
    target.add(gun);
    gun.rotation.set(-Math.PI / 2, 0, 0);
    gun.position.set(0, 0.055, 0.0);
    gun.scale.setScalar(1.15);
  } else {
    model.add(gun);
    gun.position.set(0.3, 1.12, 0.24);
  }
  return gun;
}
