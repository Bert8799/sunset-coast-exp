import * as THREE from 'three';
import { OCEAN_Y } from './WorldLayout';

export interface OceanSystem {
  mesh: THREE.Mesh;
  update: (elapsed: number, cameraPosition: THREE.Vector3, fogColor: THREE.Color) => void;
  setTwilightFactor: (factor: number) => void;
  setSunDirection: (direction: THREE.Vector3) => void;
}

function createShoreFoam(time: THREE.IUniform<number>): THREE.Mesh {
  const segments = 168;
  const columns = 4;
  const depth = 15;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const z = -212 + (424 * i) / segments;
    const inner = 147.1 + Math.sin(z * 0.045) * 1.5 + Math.sin(z * 0.13 + 1.2) * 0.45;
    for (let column = 0; column < columns; column++) {
      const t = column / (columns - 1);
      const x = inner + t * depth;
      positions.push(x, -1.385, z);
      uvs.push(t, (z + 212) / 424);
    }
  }
  for (let i = 0; i < segments; i++) {
    for (let column = 0; column < columns - 1; column++) {
      const a = i * columns + column;
      const b = a + columns;
      indices.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: time,
      uFoamColor: { value: new THREE.Color('#fff8ee') },
      uCrestColor: { value: new THREE.Color('#ffd8a6') },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying float vWorldZ;
      varying float vWave;

      void main() {
        vec3 transformed = position;
        float wave = sin(position.z * 0.34 + uTime * 2.1 + sin(position.z * 0.085) * 1.8) * 0.055;
        transformed.y += wave;
        vUv = uv;
        vWorldZ = position.z;
        vWave = wave;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(transformed, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uFoamColor;
      uniform vec3 uCrestColor;
      varying vec2 vUv;
      varying float vWorldZ;
      varying float vWave;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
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

      void main() {
        float across = vUv.x;
        float along = vWorldZ * 0.9 + uTime * 1.6;
        float band = sin(along + sin(vWorldZ * 0.12) * 2.2 + across * 5.0);
        float rip = noise(vec2(vWorldZ * 0.8 + uTime * 0.35, across * 14.0));
        float edge = smoothstep(0.0, 0.12, across) * (1.0 - smoothstep(0.55, 1.0, across));
        float crest = smoothstep(0.18, 0.72, band * 0.55 + rip * 0.55) * edge;
        float second = smoothstep(0.4, 0.8, sin(vWorldZ * 0.36 - uTime * 1.25 + across * 2.0) * 0.5 + 0.5) * edge * 0.38;
        float alpha = clamp(crest * 0.86 + second * 0.5 + vWave * 0.4, 0.0, 0.92) * 0.85;
        if (alpha <= 0.01) discard;
        vec3 color = mix(uFoamColor, uCrestColor, smoothstep(0.55, 0.95, crest));
        gl_FragColor = vec4(color, alpha);
      }
    `,
  });

  const foam = new THREE.Mesh(geometry, material);
  foam.name = 'ShoreFoam';
  foam.frustumCulled = false;
  foam.renderOrder = 5;
  return foam;
}

export function createSunsetOcean(
  sunDirection: THREE.Vector3,
  fogColor: THREE.Color,
  fogDensity: number,
): OceanSystem {
  const width = 560;
  const depth = 1120;
  const geometry = new THREE.PlaneGeometry(width, depth, 130, 160);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(146 + width * 0.5, OCEAN_Y, 0);

  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDirection.clone().normalize() },
    uCameraPos: { value: new THREE.Vector3() },
    uDeepColor: { value: new THREE.Color('#073b4b') },
    uMidColor: { value: new THREE.Color('#0f687a') },
    uShallowColor: { value: new THREE.Color('#39b6a6') },
    uFoamColor: { value: new THREE.Color('#fff8ee') },
    uSkyColor: { value: new THREE.Color('#4c7f8c') },
    uSunColor: { value: new THREE.Color('#ffd08a') },
    uFogColor: { value: fogColor.clone() },
    uFogDensity: { value: fogDensity * 0.8 },
    uShoreX: { value: 148.0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: true,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorldPosition;
      varying float vCrest;

      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        float shoreBlend = smoothstep(140.0, 174.0, world.x);
        float waveA = sin(world.x * 0.26 + uTime * 1.7 + sin(world.z * 0.09) * 0.65) * 0.26;
        float waveB = sin(world.z * 0.2 - uTime * 1.15 + world.x * 0.13) * 0.14;
        float waveC = cos((world.x - world.z) * 0.4 + uTime * 2.2) * 0.07;
        float waveD = sin(world.z * 0.58 - uTime * 2.8 + world.x * 0.21) * 0.055;
        float displacement = (waveA + waveB + waveC + waveD) * (0.35 + 0.65 * shoreBlend);
        world.y += displacement;
        vWorldPosition = world.xyz;
        vCrest = clamp((waveA + waveB + waveD) * 3.8 + 0.5, 0.0, 1.0);
        gl_Position = projectionMatrix * viewMatrix * world;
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
      varying float vCrest;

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
        float n1 = noise(p * 0.23 + vec2(uTime * 0.34, uTime * 0.1));
        float n2 = noise(p * 0.72 - vec2(uTime * 0.58, uTime * 0.26));

        vec3 normal = safeNormalize(
          vec3(
            (n1 - 0.5) * 0.62 + sin(p.x * 0.36 + uTime * 1.6) * 0.16,
            1.0,
            (n2 - 0.5) * 0.5 + cos(p.y * 0.31 - uTime * 1.3) * 0.12
          ),
          vec3(0.0, 1.0, 0.0)
        );

        vec3 viewDirection = safeNormalize(uCameraPos - vWorldPosition, vec3(0.0, 1.0, 0.0));
        float fresnel = pow(max(1.0 - max(dot(viewDirection, normal), 0.0), 0.0001), 3.0);

        float shoreX = uShoreX + sin(p.y * 0.045) * 1.6 + sin(p.y * 0.13 + 1.7) * 0.55;
        float shoreDistance = vWorldPosition.x - shoreX;
        float depthFactor = smoothstep(shoreX + 2.0, shoreX + 62.0, vWorldPosition.x);
        vec3 bodyColor = mix(uShallowColor, uMidColor, smoothstep(0.0, 0.5, depthFactor));
        bodyColor = mix(bodyColor, uDeepColor, smoothstep(0.4, 1.0, depthFactor));
        vec3 color = mix(bodyColor, uSkyColor, clamp(fresnel * 0.25, 0.0, 0.25));

        // Long golden specular path toward the low sun.
        vec3 sunDirection = safeNormalize(uSunDir, vec3(0.0, 1.0, 0.0));
        vec3 halfVector = safeNormalize(sunDirection + viewDirection, normal);
        float nDotH = max(dot(normal, halfVector), 0.0);
        float tight = pow(max(nDotH, 0.0001), 210.0) * 6.4;
        float broad = pow(max(nDotH, 0.0001), 24.0) * 1.15;
        float glitter = pow(max(nDotH, 0.0001), 50.0) * smoothstep(0.48, 0.92, n1) * 2.8;
        float sunLine = pow(
          max(
            dot(
              safeNormalize(vec3(viewDirection.x, 0.0, viewDirection.z), vec3(1.0, 0.0, 0.0)),
              safeNormalize(vec3(sunDirection.x, 0.0, sunDirection.z), vec3(1.0, 0.0, 0.0))
            ),
            0.0
          ),
          5.0
        );
        color += uSunColor * (tight + broad + glitter + sunLine * 0.35 * (0.4 + depthFactor));
        float sunPath = pow(
          max(
            dot(
              safeNormalize(vec3(viewDirection.x, 0.0, viewDirection.z), vec3(1.0, 0.0, 0.0)),
              safeNormalize(vec3(sunDirection.x, 0.0, sunDirection.z), vec3(1.0, 0.0, 0.0))
            ),
            0.0
          ),
          11.0
        );
        color += uSunColor * sunPath * (0.22 + 0.38 * depthFactor);

        // Rolling shore foam, breaking surf bands and open-water whitecaps.
        float waveLine = sin(shoreDistance * 0.9 + uTime * 2.3 + sin(p.y * 0.15) * 1.8);
        float secondBand = sin(shoreDistance * 0.38 - uTime * 1.5 + sin(p.y * 0.1) * 1.4);
        float breaker = sin(shoreDistance * 1.6 + uTime * 3.2 + sin(p.y * 0.22) * 2.0);
        float shoreFoam =
          (1.0 - smoothstep(-2.0, 16.0, shoreDistance)) *
          smoothstep(-0.25, 0.55, waveLine + n1 * 0.7);
        float secondFoam =
          (1.0 - smoothstep(4.0, 26.0, shoreDistance)) *
          smoothstep(0.45, 0.8, secondBand + n2 * 0.35) * 0.75;
        float breakerFoam =
          (1.0 - smoothstep(-0.5, 8.0, shoreDistance)) *
          smoothstep(0.62, 0.9, breaker + n2 * 0.3) * 0.6;
        float edgeFoam =
          (1.0 - smoothstep(-1.0, 9.0, shoreDistance)) * (0.8 + 0.2 * n2);
        float crestFoam = smoothstep(0.6, 0.95, vCrest + n2 * 0.25) * 0.62;
        float whitecap = smoothstep(18.0, 70.0, shoreDistance) * smoothstep(0.7, 0.97, n1 + vCrest * 0.35) * 0.34;
        float foam = clamp(
          max(max(shoreFoam, secondFoam), max(breakerFoam, edgeFoam)) + crestFoam + whitecap,
          0.0,
          1.0
        );
        color = mix(color, uFoamColor, foam);

        float distanceToCamera = length(uCameraPos - vWorldPosition);
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * distanceToCamera * distanceToCamera);
        color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));

        float alpha = smoothstep(-6.0, 1.2, shoreDistance + n1 * 1.3);
        gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0));
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'SunsetOcean';
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;

  const shoreTime: THREE.IUniform<number> = { value: 0 };
  const shoreFoam = createShoreFoam(shoreTime);
  mesh.add(shoreFoam);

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
      shoreTime.value = elapsed;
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
