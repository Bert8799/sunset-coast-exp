import * as THREE from 'three';

/** Reusable procedural textures. All are created once and shared. */

const cache = new Map<string, THREE.Texture>();

function canvasTexture(
  key: string,
  width: number,
  height: number,
  paint: (ctx: CanvasRenderingContext2D) => void,
  options: { srgb?: boolean; repeat?: boolean } = {},
): THREE.Texture {
  const cached = cache.get(key);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');
  paint(ctx);
  const texture = new THREE.CanvasTexture(canvas);
  if (options.srgb !== false) texture.colorSpace = THREE.SRGBColorSpace;
  if (options.repeat !== false) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
  }
  texture.needsUpdate = true;
  cache.set(key, texture);
  return texture;
}

/** Soft round contact shadow used beneath characters, cars and props. */
export function contactShadowTexture(): THREE.Texture {
  return canvasTexture('contact-shadow', 128, 128, (ctx) => {
    const gradient = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    gradient.addColorStop(0, 'rgba(24, 12, 8, 0.72)');
    gradient.addColorStop(0.55, 'rgba(30, 16, 10, 0.34)');
    gradient.addColorStop(1, 'rgba(30, 16, 10, 0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
  }, { srgb: false, repeat: false });
}

/** Warm sprite bloom used for neon, street lamps and the low sun. */
export function glowTexture(): THREE.Texture {
  return canvasTexture('glow', 128, 128, (ctx) => {
    const gradient = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.16, 'rgba(255,255,255,0.9)');
    gradient.addColorStop(0.42, 'rgba(255,255,255,0.28)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
  }, { srgb: false, repeat: false });
}

/** Warm Miami sidewalk pavers: soft stucco tone with quiet expansion joints. */
export function pavementTexture(): THREE.Texture {
  return canvasTexture('pavement', 1024, 1024, (ctx) => {
    ctx.fillStyle = '#d9c8ab';
    ctx.fillRect(0, 0, 1024, 1024);
    let seed = 23;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 90; i += 1) {
      const x = rand() * 1024;
      const y = rand() * 1024;
      const r = 40 + rand() * 170;
      const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
      const warm = rand() > 0.5;
      gradient.addColorStop(
        0,
        warm ? 'rgba(244, 226, 194, 0.16)' : 'rgba(160, 141, 114, 0.11)',
      );
      gradient.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    for (let i = 0; i < 14000; i += 1) {
      const tone = 130 + rand() * 80;
      ctx.fillStyle = `rgba(${tone}, ${tone - 12}, ${tone - 30}, ${0.04 + rand() * 0.11})`;
      ctx.fillRect(rand() * 1024, rand() * 1024, 1 + rand() * 2.5, 1 + rand() * 2.5);
    }
    ctx.strokeStyle = 'rgba(118, 102, 82, 0.28)';
    ctx.lineWidth = 2.4;
    for (let tile = 0; tile <= 4; tile += 1) {
      const p = tile * 256;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, 1024);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(1024, p);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255, 247, 228, 0.24)';
    ctx.lineWidth = 1;
    for (let tile = 0; tile <= 4; tile += 1) {
      const p = tile * 256 + 2;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, 1024);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(1024, p);
      ctx.stroke();
    }
  });
}

/** Fine grain for park turf, keeps large lawns from reading as flat planes. */
export function lawnTexture(): THREE.Texture {
  const texture = canvasTexture('lawn', 512, 512, (ctx) => {
    ctx.fillStyle = '#57703f';
    ctx.fillRect(0, 0, 512, 512);
    let seed = 91;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 9000; i += 1) {
      const x = rand() * 512;
      const y = rand() * 512;
      const tone = 45 + rand() * 50;
      ctx.fillStyle = `rgba(${tone + 22}, ${tone + 48}, ${tone + 18}, ${0.12 + rand() * 0.24})`;
      ctx.fillRect(x, y, 1 + rand() * 3, 1 + rand() * 2);
    }
    for (let i = 0; i < 34; i += 1) {
      const x = rand() * 512;
      const y = rand() * 512;
      const r = 20 + rand() * 70;
      const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
      gradient.addColorStop(0, 'rgba(150, 168, 100, 0.12)');
      gradient.addColorStop(1, 'rgba(150, 168, 100, 0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
  });
  texture.repeat.set(9, 24);
  texture.anisotropy = 4;
  return texture;
}

/** Sand ripples multiplied over the scanned beach albedo. */
export function sandRippleTexture(): THREE.Texture {
  const texture = canvasTexture('sand-ripple', 512, 512, (ctx) => {
    ctx.fillStyle = '#f7ead4';
    ctx.fillRect(0, 0, 512, 512);
    for (let row = 0; row < 64; row += 1) {
      const y = (row / 64) * 512;
      const alpha = 0.1 + (row % 3) * 0.025;
      ctx.strokeStyle = `rgba(255,249,228,${alpha})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      for (let x = 0; x <= 512; x += 8) {
        const wave = Math.sin(x * 0.055 + row * 1.7) * 2.4;
        if (x === 0) ctx.moveTo(x, y + wave);
        else ctx.lineTo(x, y + wave);
      }
      ctx.stroke();
    }
    let seed = 7;
    const rand = (): number => {
      seed = (seed * 1103515245 + 12345) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 2600; i += 1) {
      ctx.fillStyle = `rgba(${220 + rand() * 30}, ${198 + rand() * 30}, ${160 + rand() * 30}, ${0.1 + rand() * 0.18})`;
      ctx.fillRect(rand() * 512, rand() * 512, 1 + rand() * 2, 1 + rand() * 2);
    }
  });
  texture.repeat.set(8, 28);
  texture.anisotropy = 4;
  return texture;
}

/** Soft layered clouds for the low sunset horizon. */
export function cloudTexture(): THREE.Texture {
  return canvasTexture('cloud', 512, 256, (ctx) => {
    ctx.clearRect(0, 0, 512, 256);
    const puffs = [
      [90, 150, 120, 44],
      [160, 126, 150, 48],
      [250, 142, 190, 58],
      [350, 120, 150, 46],
      [420, 148, 130, 40],
      [305, 100, 95, 30],
      [200, 166, 180, 34],
    ] as const;
    for (const [x, y, rx, ry] of puffs) {
      const gradient = ctx.createRadialGradient(x, y, 2, x, y, rx);
      gradient.addColorStop(0, 'rgba(255,255,255,0.72)');
      gradient.addColorStop(0.42, 'rgba(255,255,255,0.38)');
      gradient.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(1, ry / rx);
      ctx.translate(-x, -y);
      ctx.fillStyle = gradient;
      ctx.fillRect(x - rx, y - rx, rx * 2, rx * 2);
      ctx.restore();
    }
  }, { repeat: false });
}

/** Scattered dry seaweed line for the sand's high-tide mark. */
export function wrackTexture(): THREE.Texture {
  return canvasTexture('wrack', 256, 512, (ctx) => {
    ctx.clearRect(0, 0, 256, 512);
    let seed = 61;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 420; i += 1) {
      const x = 128 + Math.sin(i * 0.11) * 22 + (rand() - 0.5) * 58;
      const y = rand() * 512;
      const length = 1.5 + rand() * 7;
      ctx.strokeStyle = `rgba(${58 + rand() * 30}, ${44 + rand() * 24}, ${28 + rand() * 18}, ${0.2 + rand() * 0.42})`;
      ctx.lineWidth = 0.7 + rand() * 1.8;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (rand() - 0.5) * 9, y + length);
      ctx.stroke();
    }
    for (let i = 0; i < 60; i += 1) {
      ctx.fillStyle = `rgba(${70 + rand() * 30}, ${58 + rand() * 26}, ${38 + rand() * 20}, ${0.18 + rand() * 0.3})`;
      ctx.beginPath();
      ctx.ellipse(
        128 + Math.sin(i * 0.15) * 28 + (rand() - 0.5) * 48,
        rand() * 512,
        1 + rand() * 3,
        0.6 + rand() * 1.5,
        rand() * Math.PI,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  });
}

/** Art Deco neon marquee face. */
export function neonSignTexture(text: string, color: string): THREE.Texture {
  return canvasTexture(`sign-${text}-${color}`, 1024, 256, (ctx) => {
    ctx.clearRect(0, 0, 1024, 256);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'italic 700 118px Georgia, serif';
    ctx.shadowColor = color;
    ctx.shadowBlur = 42;
    ctx.fillStyle = color;
    ctx.fillText(text, 512, 132);
    ctx.shadowBlur = 16;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.fillText(text, 512, 132);
    ctx.shadowBlur = 0;
    ctx.font = '600 28px Futura, Trebuchet MS, sans-serif';
    ctx.fillStyle = 'rgba(255, 240, 220, 0.75)';
    ctx.fillText('OCEAN DRIVE', 512, 218);
  }, { repeat: false });
}

/** Warm cafe interior seen through Ocean Drive storefront glazing. */
export function storefrontTexture(): THREE.Texture {
  return canvasTexture('storefront-interior', 512, 512, (ctx) => {
    const backdrop = ctx.createLinearGradient(0, 0, 0, 512);
    backdrop.addColorStop(0, '#412820');
    backdrop.addColorStop(0.45, '#6d3f2b');
    backdrop.addColorStop(1, '#2a1a16');
    ctx.fillStyle = backdrop;
    ctx.fillRect(0, 0, 512, 512);

    // Back-bar shelving and bottle silhouettes.
    ctx.fillStyle = 'rgba(28, 16, 12, 0.7)';
    ctx.fillRect(48, 120, 416, 150);
    for (let shelf = 0; shelf < 3; shelf += 1) {
      const y = 155 + shelf * 42;
      ctx.fillStyle = 'rgba(216, 168, 108, 0.35)';
      ctx.fillRect(58, y, 396, 4);
      for (let bottle = 0; bottle < 18; bottle += 1) {
        const bx = 70 + bottle * 21 + (shelf % 2) * 5;
        const bh = 12 + ((bottle * 7 + shelf * 5) % 18);
        ctx.fillStyle = `rgba(${90 + ((bottle * 13) % 50)}, ${46 + ((bottle * 7) % 30)}, 26, ${0.6 + ((bottle + shelf) % 3) * 0.12})`;
        ctx.fillRect(bx, y - bh, 6, bh);
      }
    }

    // Hanging pendant lamps.
    for (const [x, y] of [[116, 88], [256, 62], [396, 92]] as const) {
      ctx.strokeStyle = 'rgba(255, 214, 154, 0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, y - 18);
      ctx.stroke();
      const halo = ctx.createRadialGradient(x, y, 2, x, y, 46);
      halo.addColorStop(0, 'rgba(255, 241, 202, 0.95)');
      halo.addColorStop(0.22, 'rgba(255, 193, 112, 0.55)');
      halo.addColorStop(1, 'rgba(255, 160, 90, 0)');
      ctx.fillStyle = halo;
      ctx.fillRect(x - 50, y - 50, 100, 100);
      ctx.fillStyle = '#ffe8bd';
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.fill();
    }

    // Counter, tables and seated silhouettes.
    ctx.fillStyle = 'rgba(48, 27, 20, 0.82)';
    ctx.fillRect(40, 300, 432, 36);
    ctx.fillStyle = 'rgba(229, 176, 114, 0.28)';
    ctx.fillRect(40, 300, 432, 5);
    for (const x of [112, 256, 400]) {
      ctx.fillStyle = 'rgba(36, 20, 16, 0.74)';
      ctx.fillRect(x - 52, 366, 104, 42);
      ctx.fillStyle = 'rgba(32, 18, 14, 0.8)';
      ctx.fillRect(x - 60, 408, 120, 16);
      ctx.beginPath();
      ctx.arc(x - 62, 358, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(x - 72, 368, 22, 40);
    }

    // Glass reflection streaks and a soft warm floor bounce.
    const glass = ctx.createLinearGradient(0, 0, 512, 512);
    glass.addColorStop(0, 'rgba(255, 233, 196, 0.14)');
    glass.addColorStop(0.32, 'rgba(255, 233, 196, 0.02)');
    glass.addColorStop(0.55, 'rgba(120, 190, 206, 0.1)');
    glass.addColorStop(1, 'rgba(255, 176, 112, 0.06)');
    ctx.fillStyle = glass;
    ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle = 'rgba(220, 244, 255, 0.18)';
    ctx.lineWidth = 11;
    ctx.beginPath();
    ctx.moveTo(76, 512);
    ctx.lineTo(236, 0);
    ctx.stroke();
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(110, 512);
    ctx.lineTo(270, 0);
    ctx.stroke();
    const floorGlow = ctx.createRadialGradient(256, 470, 8, 256, 470, 240);
    floorGlow.addColorStop(0, 'rgba(255, 188, 116, 0.22)');
    floorGlow.addColorStop(1, 'rgba(255, 160, 90, 0)');
    ctx.fillStyle = floorGlow;
    ctx.fillRect(0, 260, 512, 252);
  });
}

/** Vertical facade wash used by the lime pilaster uplights. */
export function uplightTexture(color: string): THREE.Texture {
  return canvasTexture(`uplight-${color}`, 64, 512, (ctx) => {
    const gradient = ctx.createLinearGradient(0, 512, 0, 0);
    gradient.addColorStop(0, 'rgba(255,255,255,0.95)');
    gradient.addColorStop(0.12, 'rgba(255,255,255,0.55)');
    gradient.addColorStop(0.55, 'rgba(255,255,255,0.12)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 64, 512);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 512);
  }, { repeat: false });
}

/** Small street blade sign. */
export function streetSignTexture(text: string): THREE.Texture {
  return canvasTexture(`street-${text}`, 512, 128, (ctx) => {
    ctx.fillStyle = '#1e3d38';
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = '#d6e7d5';
    ctx.lineWidth = 8;
    ctx.strokeRect(10, 10, 492, 108);
    ctx.fillStyle = '#f6f2df';
    ctx.font = '700 58px Futura, Trebuchet MS, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 256, 68);
  }, { repeat: false });
}

/** Warm striped awning canvas. */
export function awningTexture(colorA: string, colorB: string): THREE.Texture {
  return canvasTexture(`awning-${colorA}-${colorB}`, 256, 128, (ctx) => {
    ctx.fillStyle = colorA;
    ctx.fillRect(0, 0, 256, 128);
    ctx.fillStyle = colorB;
    for (let i = 0; i < 8; i += 2) ctx.fillRect(i * 32, 0, 32, 128);
    const gradient = ctx.createLinearGradient(0, 0, 0, 128);
    gradient.addColorStop(0, 'rgba(255,255,255,0.2)');
    gradient.addColorStop(1, 'rgba(20,10,20,0.28)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 256, 128);
  });
}

export function disposeProceduralTextures(): void {
  for (const texture of cache.values()) texture.dispose();
  cache.clear();
}
