import * as THREE from 'three';
import { OCEAN_Y, SHORE_X, getShoreX } from './WorldLayout';

export interface OceanSystem {
  mesh: THREE.Mesh;
  update: (elapsed: number, cameraPosition: THREE.Vector3, fogColor: THREE.Color) => void;
  setTwilightFactor: (factor: number) => void;
  setSunDirection: (direction: THREE.Vector3) => void;
}

// One indexed surface. Fine spacing covers the playable coast, then the
// polynomial tails continue beyond the far clip without a separate horizon mesh.
function oceanGrid(): THREE.PlaneGeometry {
  const columns = 164;
  const rows = 392;
  const geometry = new THREE.PlaneGeometry(1, 1, columns, rows);
  const positions = geometry.getAttribute('position');
  for (let row = 0; row <= rows; row++) {
    const j = row - rows / 2;
    const tail = Math.max(0, (Math.abs(j) - 164) / 32);
    const z = j * 1.36 + Math.sign(j) * 1100 * tail ** 4;
    const shore = getShoreX(z);
    for (let col = 0; col <= columns; col++) {
      const offshore = Math.max(0, (col - 90) / (columns - 90));
      const x = shore - 6 + col * .36 + 1150 * offshore ** 5;
      positions.setXYZ(row * (columns + 1) + col, x, OCEAN_Y, z);
    }
  }
  return geometry;
}

const shoreline = /* glsl */ `
  float shoreX(float z) {
    return uShoreX + sin(z * .045) * 1.6 + sin(z * .13 + 1.7) * .55;
  }
`;

export function createSunsetOcean(
  sunDirection: THREE.Vector3,
  fogColor: THREE.Color,
  fogDensity: number,
): OceanSystem {
  const geometry = oceanGrid();
  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDirection.clone().normalize() },
    uCameraPos: { value: new THREE.Vector3() },
    uDeepColor: { value: new THREE.Color('#093c4b') },
    uMidColor: { value: new THREE.Color('#156c77') },
    uShallowColor: { value: new THREE.Color('#32a89c') },
    uFoamColor: { value: new THREE.Color('#f7efe0') },
    uSkyColor: { value: new THREE.Color('#4c788e') },
    uSunColor: { value: new THREE.Color('#ffc174') },
    uFogColor: { value: fogColor.clone() },
    uFogDensity: { value: fogDensity * 1.15 },
    uShoreX: { value: SHORE_X },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    forceSinglePass: true,
    depthWrite: true,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uShoreX;
      varying vec3 vWorldPosition;
      varying vec3 vNormalWater;
      varying vec3 vSurf;

      ${shoreline}

      // Positive phase speed along +X carries crests west. The horizontal
      // cosine packs samples toward the crest without overturning the mesh.
      vec3 wave(vec2 p, vec2 k, float speed, float amplitude, float push) {
        float phase = dot(p, k) + uTime * speed;
        vec2 drift = normalize(k) * push * cos(phase);
        return vec3(drift.x, amplitude * sin(phase), drift.y);
      }

      vec3 surface(vec2 p) {
        float d = p.x - shoreX(p.y);
        float fade = (1.0 - smoothstep(42.0, 82.0, d)) *
                     (1.0 - smoothstep(218.0, 280.0, abs(p.y)));
        float shoal = 1.0 - smoothstep(9.0, 35.0, d);
        float lift = smoothstep(-4.5, 9.0, d);
        float steep = smoothstep(0.0, 6.0, d) * (0.48 + 0.52 * shoal);
        vec3 swell = wave(p, vec2(0.46, 0.066), 1.87, 0.36, 1.12)
                   + wave(p, vec2(0.72, -0.125), 2.38, 0.155, 0.31);
        vec3 chop = wave(p, vec2(1.24, 0.52), 3.1, 0.074, 0.061)
                  + wave(p, vec2(1.79, -0.74), 3.92, 0.042, 0.027);
        vec3 offset = swell + chop * (1.0 - smoothstep(26.0, 46.0, d));
        offset.xz *= steep;
        offset.y *= lift * (1.0 + 0.18 * shoal);
        // Ease troughs into the sloping seabed while retaining the run-up.
        float clearance = 0.038 + max(d, 0.0) * 0.019;
        if (offset.y < 0.0) {
          offset.y *= clearance * inversesqrt(clearance * clearance + offset.y * offset.y);
        }
        return vec3(p.x, 0.0, p.y) + offset * fade;
      }

      void main() {
        vec2 p = position.xz;
        vec3 point = surface(p);
        // Differentiate the whole mapping, including shoaling and lateral drift.
        const float h = 0.045;
        vec3 dx = (surface(p + vec2(h, 0.0)) - point) / h;
        vec3 dz = (surface(p + vec2(0.0, h)) - point) / h;
        vec3 area = cross(dz, dx);
        vNormalWater = normalize(area);
        vSurf = vec3(point.y, 1.0 - area.y, dx.y);
        vWorldPosition = point + vec3(0.0, position.y, 0.0);
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPosition, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uCameraPos;
      uniform vec3 uDeepColor;
      uniform vec3 uMidColor;
      uniform vec3 uShallowColor;
      uniform vec3 uFoamColor;
      uniform vec3 uSkyColor;
      uniform vec3 uSunColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uShoreX;

      varying vec3 vWorldPosition;
      varying vec3 vNormalWater;
      varying vec3 vSurf;
      ${shoreline}

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      vec3 safeNormalize(vec3 v, vec3 fallback) {
        float lenSq = dot(v, v);
        return lenSq > 1e-8 ? v * inversesqrt(lenSq) : fallback;
      }

      void main() {
        vec2 p = vWorldPosition.xz;
        float d = p.x - shoreX(p.y);
        float distanceToCamera = length(uCameraPos - vWorldPosition);
        float footprint = length(fwidth(p));
        float detail = 1.0 - smoothstep(0.07, 0.48, footprint);
        vec2 flow = p + vec2(uTime * 1.65, -uTime * 0.18);
        float patches = noise(flow * vec2(.47, .68));
        float lace = mix(.5, noise(flow * 3.4), detail);
        vec2 ripple = vec2(lace, noise(p * vec2(2.1, 1.45) + uTime * .64)) - .5;
        vec3 normal = normalize(vNormalWater + vec3(ripple.x, 0.0, ripple.y) * .14 * detail);
        vec3 viewDir = safeNormalize(uCameraPos - vWorldPosition, vec3(0, 1, 0));
        float fresnel = pow(1.0 - clamp(dot(viewDir, normal), 0.0, 1.0), 3.2);
        float depth = smoothstep(0.0, 58.0, d);
        vec3 body = mix(uShallowColor, uMidColor, smoothstep(0.0, .42, depth));
        body = mix(body, uDeepColor, smoothstep(.36, 1.0, depth));
        body *= .74 + .5 * smoothstep(-.32, .52, vSurf.x);
        vec3 color = mix(body, uSkyColor, .42 * fresnel);

        // The view vector points toward the eye, opposite the sun's reflection path.
        vec3 halfDir = safeNormalize(uSunDir + viewDir, vec3(0, 1, 0));
        float spec = clamp(dot(normal, halfDir), 0.0, 1.0);
        float alignment = max(0.0, dot(-normalize(uSunDir.xz),
          viewDir.xz / max(length(viewDir.xz), .001)));
        float path = pow(alignment, 18.0);
        float glitter = pow(spec, mix(75.0, 260.0, detail)) * (1.2 + 2.8 * patches);
        float gold = glitter + path * (.13 + .64 * pow(spec, 20.0));
        color += uSunColor * gold;

        // Compression peaks at the lip. Positive slope marks its shore-facing side.
        float compression = max(vSurf.y, 0.0);
        float lip = compression + max(vSurf.z, 0.0) * .68;
        float bubbles = mix(.5, noise(flow * 11.0), 1.0 - smoothstep(.02, .10, footprint));
        float grain = patches * .24 + lace * .20 + bubbles * .14;
        float breaker = smoothstep(.61, .95, lip + grain) *
                        smoothstep(.02, .28, vSurf.x) * (1.0 - smoothstep(15.0, 42.0, d));
        // The first six metres of submerged sand fall 3 cm per metre.
        float waterDepth = .03 * d + vSurf.x;
        float wash = (1.0 - smoothstep(.01, .135, waterDepth)) *
                     (1.0 - smoothstep(1.0, 7.0, d));
        float fringe = 1.0 - smoothstep(.004, .035, waterDepth);
        float foam = max(breaker, wash * (.12 + .88 * smoothstep(.21, .45, grain)));
        foam = max(foam, fringe * wash * (.48 + .52 * lace));
        foam *= .69 + .31 * smoothstep(.16, .38, grain);
        color = mix(color, uFoamColor * (.77 + .23 * lace), foam * .92);

        float fog = uFogDensity * distanceToCamera;
        color = mix(color, uFogColor, 1.0 - exp(-fog * fog));
        float alpha = smoothstep(-.003, .072, waterDepth + .032 * foam);
        if (alpha < .001) discard;
        gl_FragColor = vec4(color, alpha);
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'SunsetOcean';
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;

  const baseColors = {
    deep: uniforms.uDeepColor.value.clone(),
    mid: uniforms.uMidColor.value.clone(),
    shallow: uniforms.uShallowColor.value.clone(),
    foam: uniforms.uFoamColor.value.clone(),
    sky: uniforms.uSkyColor.value.clone(),
    sun: uniforms.uSunColor.value.clone(),
  };
  const duskColors = {
    deep: new THREE.Color('#101a3c'),
    mid: new THREE.Color('#294d69'),
    shallow: new THREE.Color('#527e86'),
    foam: new THREE.Color('#e5cec8'),
    sky: new THREE.Color('#6b587f'),
    sun: new THREE.Color('#ffd59e'),
  };

  return {
    mesh,
    update: (elapsed, cameraPosition, currentFogColor) => {
      uniforms.uTime.value = elapsed;
      uniforms.uCameraPos.value.copy(cameraPosition);
      uniforms.uFogColor.value.copy(currentFogColor);
    },
    setTwilightFactor: (factor) => {
      const t = THREE.MathUtils.clamp(factor, 0, 1);
      uniforms.uDeepColor.value.copy(baseColors.deep).lerp(duskColors.deep, t);
      uniforms.uMidColor.value.copy(baseColors.mid).lerp(duskColors.mid, t);
      uniforms.uShallowColor.value.copy(baseColors.shallow).lerp(duskColors.shallow, t);
      uniforms.uFoamColor.value.copy(baseColors.foam).lerp(duskColors.foam, t);
      uniforms.uSkyColor.value.copy(baseColors.sky).lerp(duskColors.sky, t);
      uniforms.uSunColor.value.copy(baseColors.sun).lerp(duskColors.sun, t);
    },
    setSunDirection: (direction) => {
      uniforms.uSunDir.value.copy(direction).normalize();
    },
  };
}
