import * as THREE from 'three';
import { OCEAN_Y } from './WorldLayout';

export interface OceanSystem {
  mesh: THREE.Mesh;
  update: (elapsed: number, cameraPos: THREE.Vector3, fogColor?: THREE.Color) => void;
}

export function createSunsetOcean(sunDir: THREE.Vector3, fogColor: THREE.Color, fogDensity: number): OceanSystem {
  const width = 340;
  const depth = 820;
  const geo = new THREE.PlaneGeometry(width, depth, 110, 150);
  geo.rotateX(-Math.PI / 2);

  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDir.clone().normalize() },
    uCameraPos: { value: new THREE.Vector3() },
    uShallowColor: { value: new THREE.Color(0x1f6f78) },
    uDeepColor: { value: new THREE.Color(0x0e3b49) },
    uSunColor: { value: new THREE.Color(0xffd59e) },
    uSkyColor: { value: new THREE.Color(0x4b748f) },
    uFogColor: { value: fogColor.clone() },
    uFogDensity: { value: fogDensity },
    uShoreX: { value: 151.0 },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorldPos;
      varying float vWaveCrest;

      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        float shoreAtten = smoothstep(144.0, 166.0, world.x);
        float w1 = sin(world.x * 0.24 + uTime * 1.65 + sin(world.z * 0.08) * 0.6) * 0.14;
        float w2 = sin(world.z * 0.18 - uTime * 1.15 + world.x * 0.12) * 0.08;
        float w3 = cos((world.x - world.z) * 0.35 + uTime * 2.1) * 0.04;
        float disp = (w1 + w2 + w3) * (0.35 + 0.65 * shoreAtten);
        world.y += disp;
        vWorldPos = world.xyz;
        vWaveCrest = clamp((w1 + w2) * 3.5 + 0.5, 0.0, 1.0);
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uCameraPos;
      uniform vec3 uShallowColor;
      uniform vec3 uDeepColor;
      uniform vec3 uSunColor;
      uniform vec3 uSkyColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uShoreX;

      varying vec3 vWorldPos;
      varying float vWaveCrest;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      vec3 safeNormalize(vec3 v, vec3 fallback) {
        float lenSq = dot(v, v);
        return lenSq > 1e-8 ? v * inversesqrt(lenSq) : fallback;
      }

      void main() {
        vec2 p = vWorldPos.xz;
        float n1 = noise(p * 0.22 + vec2(uTime * 0.45, uTime * 0.12));
        float n2 = noise(p * 0.65 - vec2(uTime * 0.72, uTime * 0.35));
        float ripple = (n1 * 0.6 + n2 * 0.4) - 0.5;

        vec3 normal = safeNormalize(vec3(
          ripple * 0.26 + sin(p.x * 0.35 + uTime * 1.8) * 0.08,
          1.0,
          (n2 - 0.5) * 0.22 + cos(p.y * 0.28 - uTime * 1.4) * 0.07
        ), vec3(0.0, 1.0, 0.0));

        vec3 viewDir = safeNormalize(uCameraPos - vWorldPos, vec3(0.0, 1.0, 0.0));
        float fresnel = pow(max(1.0 - max(dot(viewDir, normal), 0.0), 1e-4), 3.4);

        float depthFactor = smoothstep(uShoreX - 4.0, uShoreX + 52.0, vWorldPos.x);
        vec3 baseWater = mix(uShallowColor, uDeepColor, depthFactor);
        vec3 color = mix(baseWater, uSkyColor, clamp(fresnel * 0.42, 0.0, 0.48));

        // Sunset specular path
        vec3 sunD = safeNormalize(uSunDir, vec3(0.0, 1.0, 0.0));
        vec3 halfVec = safeNormalize(sunD + viewDir, normal);
        float ndoth = max(dot(normal, halfVec), 0.0);
        float specTight = pow(max(ndoth, 1e-4), 160.0) * 2.2;
        float specBroad = pow(max(ndoth, 1e-4), 22.0) * 0.35;
        color += uSunColor * (specTight + specBroad);

        // Rolling shoreline foam bands
        float shoreDist = vWorldPos.x - uShoreX;
        float waveLine = sin(shoreDist * 0.9 + uTime * 2.2 + sin(p.y * 0.14) * 1.5);
        float shoreFoam = smoothstep(7.5, -1.5, shoreDist) * smoothstep(-0.15, 0.65, waveLine + n1 * 0.55);
        float edgeFoam = smoothstep(2.2, -0.8, shoreDist) * (0.55 + 0.45 * n2);
        float crestFoam = smoothstep(0.84, 1.0, vWaveCrest + n2 * 0.25) * 0.25 * depthFactor;
        float foam = clamp(max(shoreFoam, edgeFoam) + crestFoam, 0.0, 1.0);
        color = mix(color, vec3(0.98, 0.96, 0.93), foam * 0.82);

        // Exponential distance fog matching Three.js FogExp2
        float dist = length(uCameraPos - vWorldPos);
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
        color = mix(color, uFogColor, clamp(fogFactor, 0.0, 1.0));

        float alpha = smoothstep(-5.0, 2.5, shoreDist + n1 * 1.4);
        gl_FragColor = vec4(color, clamp(alpha, 0.0, 1.0));
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(138 + width * 0.5, OCEAN_Y, 0);
  mesh.name = 'SunsetOcean';
  mesh.receiveShadow = false;

  return {
    mesh,
    update: (elapsed: number, cameraPos: THREE.Vector3, currentFogColor?: THREE.Color) => {
      uniforms.uTime.value = elapsed;
      uniforms.uCameraPos.value.copy(cameraPos);
      if (currentFogColor) {
        uniforms.uFogColor.value.copy(currentFogColor);
      }
    },
  };
}
