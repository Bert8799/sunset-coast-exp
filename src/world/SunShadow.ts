import * as THREE from 'three';

// Golden-hour sun sits low in the east, so props throw long west-southwest shadows.
const RAW_X = -0.82;
const RAW_Z = 0.57;
const LENGTH = Math.hypot(RAW_X, RAW_Z);

export const SUN_SHADOW_DIR_X = RAW_X / LENGTH;
export const SUN_SHADOW_DIR_Z = RAW_Z / LENGTH;
export const SUN_SHADOW_YAW = Math.atan2(SUN_SHADOW_DIR_X, SUN_SHADOW_DIR_Z);

/**
 * A tapered palm shadow: thin trunk line from the base, feathered crown at the far end.
 * The plane is stretched along local Z so the same texture works at any length.
 */
export function createPalmSunShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 512;
  const context = canvas.getContext('2d');
  if (context) {
    context.clearRect(0, 0, 128, 512);

    // Broad, feathered band so the raking shadow reads at promenade scale.
    const vertical = context.createLinearGradient(0, 0, 0, 512);
    vertical.addColorStop(0, 'rgba(7, 10, 16, 0.44)');
    vertical.addColorStop(0.44, 'rgba(7, 10, 16, 0.26)');
    vertical.addColorStop(0.78, 'rgba(7, 10, 16, 0.32)');
    vertical.addColorStop(1, 'rgba(7, 10, 16, 0)');
    context.fillStyle = vertical;
    context.fillRect(0, 0, 128, 512);

    const horizontal = context.createLinearGradient(0, 0, 128, 0);
    horizontal.addColorStop(0, 'rgba(0, 0, 0, 0)');
    horizontal.addColorStop(0.22, 'rgba(0, 0, 0, 1)');
    horizontal.addColorStop(0.78, 'rgba(0, 0, 0, 1)');
    horizontal.addColorStop(1, 'rgba(0, 0, 0, 0)');
    context.globalCompositeOperation = 'destination-in';
    context.fillStyle = horizontal;
    context.fillRect(0, 0, 128, 512);
    context.globalCompositeOperation = 'source-over';

    const trunk = context.createLinearGradient(0, 10, 0, 470);
    trunk.addColorStop(0, 'rgba(7, 10, 16, 0.52)');
    trunk.addColorStop(0.5, 'rgba(7, 10, 16, 0.34)');
    trunk.addColorStop(0.82, 'rgba(7, 10, 16, 0.32)');
    trunk.addColorStop(1, 'rgba(7, 10, 16, 0)');
    context.fillStyle = trunk;
    context.fillRect(55, 8, 18, 460);

    context.shadowColor = 'rgba(7, 10, 16, 0.5)';
    context.shadowBlur = 10;
    for (let i = 0; i < 6; i++) {
      const angle = -1.05 + i * 0.42;
      const length = 44 + (i % 3) * 12;
      const x = 64 + Math.cos(angle) * length;
      const y = 432 + Math.sin(angle) * length * 0.55;
      context.strokeStyle = 'rgba(7, 10, 16, 0.3)';
      context.lineWidth = 9;
      context.beginPath();
      context.moveTo(64, 424);
      context.lineTo(x, y);
      context.stroke();
    }

    const crown = context.createRadialGradient(64, 438, 4, 64, 438, 68);
    crown.addColorStop(0, 'rgba(7, 10, 16, 0.48)');
    crown.addColorStop(0.58, 'rgba(7, 10, 16, 0.28)');
    crown.addColorStop(1, 'rgba(7, 10, 16, 0)');
    context.fillStyle = crown;
    context.beginPath();
    context.ellipse(64, 438, 68, 54, 0, 0, Math.PI * 2);
    context.fill();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}
