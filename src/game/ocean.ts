import * as THREE from 'three';

/**
 * Gerstner-style ocean: real vertex displacement (three summed waves), analytic
 * normals via finite differences, fresnel sky reflection, sun glitter, shoreline
 * foam and matched exponential fog.
 */
export const OCEAN_UNIFORMS = {
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(-0.6, 0.46, -0.65).normalize() },
  uSunColor: { value: new THREE.Color(0xffd27d) },
  uShallow: { value: new THREE.Color(0x2b8fb4) },
  uDeep: { value: new THREE.Color(0x12455f) },
  uSkyTop: { value: new THREE.Color(0x415274) },
  uSkyHorizon: { value: new THREE.Color(0xffb48a) },
  uFogColor: { value: new THREE.Color(0xffb48a) },
  uFogDensity: { value: 0.0034 },
  uShoreX: { value: 110.0 },
};

const vertexShader = /* glsl */ `
  uniform float uTime;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vCrest;

  const float L1 = 31.0;
  const float A1 = 0.42;
  const float S1 = 0.55;
  const float L2 = 17.0;
  const float A2 = 0.2;
  const float S2 = 0.82;
  const float L3 = 9.5;
  const float A3 = 0.075;
  const float S3 = 1.15;

  vec2 dir1 = normalize(vec2(0.94, 0.34));
  vec2 dir2 = normalize(vec2(0.72, 0.69));
  vec2 dir3 = normalize(vec2(0.99, -0.12));

  float heightAt(vec2 p, float t) {
    float h = 0.0;
    h += A1 * sin(dot(p, dir1) * (6.28318 / L1) + t * S1);
    h += A2 * sin(dot(p, dir2) * (6.28318 / L2) + t * S2);
    h += A3 * sin(dot(p, dir3) * (6.28318 / L3) + t * S3);
    return h;
  }

  void main() {
    vec3 pos = position;
    vec4 world = modelMatrix * vec4(pos, 1.0);
    float h = heightAt(world.xz, uTime);
    world.y += h;
    vWorld = world.xyz;
    vCrest = h;

    float e = 0.6;
    float hx = heightAt(world.xz + vec2(e, 0.0), uTime) - heightAt(world.xz - vec2(e, 0.0), uTime);
    float hz = heightAt(world.xz + vec2(0.0, e), uTime) - heightAt(world.xz - vec2(0.0, e), uTime);
    vec3 n = normalize(vec3(-hx / (2.0 * e), 1.0, -hz / (2.0 * e)));
    vNormal = normalize(mat3(modelMatrix) * n);

    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const fragmentShader = /* glsl */ `
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uShallow;
  uniform vec3 uDeep;
  uniform vec3 uSkyTop;
  uniform vec3 uSkyHorizon;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uShoreX;

  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vCrest;

  void main() {
    vec3 N = normalize(vNormal);
    vec3 V = normalize(cameraPosition - vWorld);
    float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);

    vec3 refl = reflect(-V, N);
    vec3 sky = mix(uSkyHorizon, uSkyTop, clamp(refl.y, 0.0, 1.0));

    float depthTint = clamp(vCrest * 1.6 + 0.5, 0.0, 1.0);
    vec3 base = mix(uDeep, uShallow, depthTint);
    vec3 col = mix(base, sky, 0.05 + 0.38 * fres);

    // Sun glitter.
    vec3 H = normalize(uSunDir + V);
    float spec = pow(max(dot(N, H), 0.0), 180.0);
    col += uSunColor * spec * 1.2;

    // Foam: wave crests near the shoreline.
    float shore = 1.0 - smoothstep(uShoreX - 16.0, uShoreX - 1.0, vWorld.x);
    float crest = smoothstep(0.06, 0.3, vCrest);
    float bands = 0.5 + 0.5 * sin(vWorld.x * 2.6 - uTime * 2.2 + vWorld.z * 0.35);
    float foam = clamp(shore * (crest * 0.9 + 0.18 * bands), 0.0, 0.85);
    col = mix(col, vec3(0.96, 0.98, 1.0), foam);

    // Exponential-squared fog, matched to the scene.
    float dist = length(cameraPosition - vWorld);
    float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
    col = mix(col, mix(uFogColor, vec3(0.52, 0.6, 0.7), 0.35), clamp(fogFactor, 0.0, 1.0));

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createOceanMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: OCEAN_UNIFORMS,
    vertexShader,
    fragmentShader,
    toneMapped: true,
    fog: false,
  });
}

export function createOceanGeometry(): THREE.PlaneGeometry {
  // Dense enough for the wave crests to read.
  const geo = new THREE.PlaneGeometry(430, 1700, 132, 260);
  geo.rotateX(-Math.PI / 2);
  return geo;
}
