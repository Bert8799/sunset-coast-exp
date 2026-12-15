import * as THREE from 'three';
import { OCEAN_Y, SHORE_X } from './WorldLayout';

export interface OceanSystem {
  mesh: THREE.Mesh;
  update: (elapsed: number, cameraPosition: THREE.Vector3, fogColor: THREE.Color) => void;
  setTwilightFactor: (factor: number) => void;
  setSunDirection: (direction: THREE.Vector3) => void;
}

export function createSunsetOcean(
  sunDirection: THREE.Vector3,
  fogColor: THREE.Color,
  fogDensity: number,
): OceanSystem {
  const width = 640;
  const depth = 1280;
  const geometry = new THREE.PlaneGeometry(width, depth, 130, 160);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(SHORE_X - 6 + width * 0.5, OCEAN_Y, 0);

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
    depthWrite: true,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorldPosition;
      varying float vCrest;

      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        float shoreBlend = smoothstep(114.0, 148.0, world.x);
        float waveA = sin(world.x * 0.26 + uTime * 1.7 + sin(world.z * 0.09) * 0.65) * 0.26;
        float waveB = sin(world.z * 0.2 - uTime * 1.15 + world.x * 0.13) * 0.14;
        float waveC = cos((world.x - world.z) * 0.4 + uTime * 2.2) * 0.07;
        float waveD = sin(world.z * 0.58 - uTime * 2.8 + world.x * 0.21) * 0.055;
        float horizonFade =
          (1.0 - smoothstep(460.0, 760.0, world.x)) *
          (1.0 - smoothstep(420.0, 700.0, abs(world.z)));
        float displacement = (waveA + waveB + waveC + waveD) * (0.35 + 0.65 * shoreBlend);
        world.y += displacement * (0.45 + 0.55 * horizonFade);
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
            (n1 - 0.5) * 0.28 + sin(p.x * 0.32 + uTime * 1.6) * 0.075,
            1.0,
            (n2 - 0.5) * 0.24 + cos(p.y * 0.28 - uTime * 1.3) * 0.06
          ),
          vec3(0.0, 1.0, 0.0)
        );

        vec3 viewDirection = safeNormalize(uCameraPos - vWorldPosition, vec3(0.0, 1.0, 0.0));
        float nDotV = max(dot(viewDirection, normal), 0.08);
        float fresnel = pow(max(1.0 - nDotV, 0.0001), 2.6);
        float distanceToCamera = length(uCameraPos - vWorldPosition);

        float shoreX = uShoreX + sin(p.y * 0.045) * 1.6 + sin(p.y * 0.13 + 1.7) * 0.55;
        float shoreDistance = vWorldPosition.x - shoreX;
        float depthFactor = smoothstep(shoreX + 2.0, shoreX + 62.0, vWorldPosition.x);
        vec3 bodyColor = mix(uShallowColor, uMidColor, smoothstep(0.0, 0.5, depthFactor));
        bodyColor = mix(bodyColor, uDeepColor, smoothstep(0.4, 1.0, depthFactor));
        vec3 color = mix(bodyColor, uSkyColor, clamp(fresnel * 0.34, 0.0, 0.34));

        // Long golden specular path toward the low sun.
        vec3 sunDirection = safeNormalize(uSunDir, vec3(0.0, 1.0, 0.0));
        vec3 halfVector = safeNormalize(sunDirection + viewDirection, normal);
        float nDotH = max(dot(normal, halfVector), 0.0);
        float tight = pow(max(nDotH, 0.0001), 190.0) * 1.7;
        float broad = pow(max(nDotH, 0.0001), 22.0) * 0.24;
        float glitter = pow(max(nDotH, 0.0001), 46.0) * smoothstep(0.44, 0.9, n1) * 0.75;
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
        float horizonGlow = smoothstep(120.0, 360.0, distanceToCamera);
        color += uSunColor * (tight + broad + glitter + sunLine * 0.14 * (0.4 + depthFactor));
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
        color += uSunColor * sunPath * (0.05 + 0.09 * depthFactor) * (1.0 + horizonGlow * 1.6);

        // A subtle darker nearshore band separates the water from the wet sand.
        float nearshore =
          (1.0 - smoothstep(0.0, 11.0, shoreDistance)) * smoothstep(-2.0, 1.5, shoreDistance);
        color = mix(color, uMidColor * 0.86, nearshore * 0.32);

        // Rolling shore foam, breaking surf bands and open-water whitecaps.
        float waveLine = sin(shoreDistance * 0.9 + uTime * 2.3 + sin(p.y * 0.15) * 1.8);
        float secondBand = sin(shoreDistance * 0.38 - uTime * 1.5 + sin(p.y * 0.1) * 1.4);
        float breaker = sin(shoreDistance * 1.6 + uTime * 3.2 + sin(p.y * 0.22) * 2.0);
        float shoreFoam =
          (1.0 - smoothstep(-1.0, 10.0, shoreDistance)) *
          smoothstep(0.1, 0.7, waveLine + n1 * 0.55);
        float secondFoam =
          (1.0 - smoothstep(5.0, 22.0, shoreDistance)) *
          smoothstep(0.52, 0.84, secondBand + n2 * 0.3) * 0.5;
        float breakerFoam =
          (1.0 - smoothstep(-0.5, 7.5, shoreDistance)) *
          smoothstep(0.64, 0.9, breaker + n2 * 0.28) * 0.42;
        float edgeFoam =
          (1.0 - smoothstep(-1.0, 6.5, shoreDistance)) * (0.46 + 0.22 * n2);
        float crestFoam = smoothstep(0.66, 0.95, vCrest + n2 * 0.25) * 0.38;
        float whitecap = smoothstep(20.0, 70.0, shoreDistance) * smoothstep(0.75, 0.97, n1 + vCrest * 0.35) * 0.2;
        float foam = clamp(
          max(max(shoreFoam, secondFoam), max(breakerFoam, edgeFoam)) + crestFoam + whitecap,
          0.0,
          1.0
        );
        color = mix(color, uFoamColor, foam * 0.7);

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
