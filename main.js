import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

THREE.ColorManagement.enabled = false;

// ---------------------------------------------------------------------------
// Renderer / scene / camera
// ---------------------------------------------------------------------------

const app = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
renderer.setClearColor(0x010208);
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 1200);
camera.position.set(0, 2.2, 8.5);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 3;
controls.maxDistance = 60;

// ---------------------------------------------------------------------------
// Shared GLSL: simplex noise + fbm
// ---------------------------------------------------------------------------

const NOISE_GLSL = /* glsl */ `
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);

  vec3 i  = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);

  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);

  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;

  i = mod289(i);
  vec4 p = permute(permute(permute(
        i.z + vec4(0.0, i1.z, i2.z, 1.0))
      + i.y + vec4(0.0, i1.y, i2.y, 1.0))
      + i.x + vec4(0.0, i1.x, i2.x, 1.0));

  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;

  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);

  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);

  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);

  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);

  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));

  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;

  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);

  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x;
  p1 *= norm.y;
  p2 *= norm.z;
  p3 *= norm.w;

  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

float fbm(vec3 p, int oct) {
  float f = 0.0;
  float a = 0.55;
  for (int i = 0; i < 6; i++) {
    if (i >= oct) break;
    f += a * snoise(p);
    p = p * 2.07 + vec3(13.7);
    a *= 0.5;
  }
  return f;
}
`;

// Terrain: domain-warped continents + ridged mountain ranges + fine detail.
const HEIGHT_GLSL = /* glsl */ `
uniform float uScale;
uniform float uStretch;
uniform float uWarp;
uniform float uRidge;
uniform vec3 uSeed;

float terrainHeight(vec3 p) {
  vec3 q = vec3(p.x, p.y * uStretch, p.z) * uScale + uSeed;
  float w1 = fbm(q + vec3(5.2, 1.3, 9.1), 3);
  float w2 = fbm(q + vec3(8.7, 4.1, 2.6), 3);
  vec3 qw = q + vec3(w1, w2, w1 * 0.6) * uWarp;
  float continents = fbm(qw * 0.6, 4);
  float detail = fbm(qw * 2.6, 5) * 0.3;
  float ridge = (1.0 - abs(snoise(qw * 1.7))) * (1.0 - abs(snoise(qw * 3.4 + vec3(7.0))));
  float mountains = ridge * smoothstep(0.05, 0.5, continents + detail);
  return continents + detail + mountains * uRidge;
}
`;

// Cloud field shared by the cloud layer and the surface (for cast shadows).
const CLOUD_GLSL = /* glsl */ `
uniform float uCloudDensity;

float cloudField(vec3 p, vec3 seed, float t) {
  vec3 q = p * 2.2 + seed * 1.7;
  q.x += t * 0.012;
  float w1 = fbm(q * 0.8 + vec3(17.3), 3);
  float w2 = fbm(q * 0.8 + vec3(43.7), 3);
  vec3 qw = q + vec3(w1, w2, w1 * 0.7) * 1.4;
  float d = fbm(qw, 5);
  float thr = mix(0.75, -0.3, uCloudDensity);
  return smoothstep(thr, thr + 0.4, d);
}
`;

// ---------------------------------------------------------------------------
// Planet surface shader
// ---------------------------------------------------------------------------

const PLANET_RADIUS = 2;

const planetUniforms = {
  uScale: { value: 1.7 },
  uStretch: { value: 1.0 },
  uWarp: { value: 0.9 },
  uRidge: { value: 0.5 },
  uSeed: { value: new THREE.Vector3(0, 0, 0) },
  uSea: { value: 0.03 },
  uMountains: { value: 0.07 },
  uIceLine: { value: 0.82 },
  uWaterGlow: { value: 0.0 },
  uCity: { value: 0.0 },
  uAtmTint: { value: 1.0 },
  uAtmColor: { value: new THREE.Color('#7ec8ff') },
  uCloudDensity: { value: 0.55 },
  uCloudRot: { value: 0.0 },
  uTime: { value: 0.0 },
  uRadius: { value: PLANET_RADIUS },
  uSunDir: { value: new THREE.Vector3(1, 0.3, 0.5).normalize() },
  uCamPos: { value: new THREE.Vector3() },
  uColDeep: { value: new THREE.Color('#06294d') },
  uColShallow: { value: new THREE.Color('#1573a8') },
  uColLow: { value: new THREE.Color('#d6c189') },
  uColMid: { value: new THREE.Color('#3e7a36') },
  uColHigh: { value: new THREE.Color('#7a715f') },
  uColPeak: { value: new THREE.Color('#ffffff') },
};

const planetVertex = /* glsl */ `
${NOISE_GLSL}
${HEIGHT_GLSL}
uniform float uSea;
uniform float uMountains;
varying vec3 vP;
varying float vE;

void main() {
  vec3 p = normalize(position);
  float e = terrainHeight(p);
  vP = p;
  vE = e;
  float land = max(e - uSea, 0.0);
  vec3 displaced = position * (1.0 + land * uMountains);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
}
`;

const planetFragment = /* glsl */ `
${NOISE_GLSL}
${HEIGHT_GLSL}
${CLOUD_GLSL}
uniform float uSea;
uniform float uMountains;
uniform float uIceLine;
uniform float uWaterGlow;
uniform float uCity;
uniform float uAtmTint;
uniform vec3 uAtmColor;
uniform float uCloudRot;
uniform float uTime;
uniform float uRadius;
uniform vec3 uSunDir;
uniform vec3 uCamPos;
uniform vec3 uColDeep;
uniform vec3 uColShallow;
uniform vec3 uColLow;
uniform vec3 uColMid;
uniform vec3 uColHigh;
uniform vec3 uColPeak;
varying vec3 vP;
varying float vE;

void main() {
  vec3 p = normalize(vP);
  float e = vE;
  float landMask = step(uSea, e);

  // Numeric gradient of the height field: bump normals + slope detection.
  vec3 up = abs(p.y) > 0.98 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 t1 = normalize(cross(up, p));
  vec3 t2 = normalize(cross(p, t1));
  float eps = 0.012;
  float h1 = terrainHeight(normalize(p + t1 * eps));
  float h2 = terrainHeight(normalize(p + t2 * eps));
  float gx = (h1 - e) / eps;
  float gy = (h2 - e) / eps;
  float slope = length(vec2(gx, gy));
  float bumpAmt = uMountains * 0.55;
  vec3 nLand = normalize(p - bumpAmt * gx * t1 - bumpAmt * gy * t2);
  vec3 n = normalize(mix(p, nLand, landMask));

  vec3 V = normalize(uCamPos - p * uRadius);

  // Ocean: depth color, fresnel, animated ripple glint, surf foam at shore.
  float depth = clamp((uSea - e) / 0.4, 0.0, 1.0);
  vec3 waterCol = mix(uColShallow, uColDeep, smoothstep(0.0, 1.0, depth));
  float fres = pow(1.0 - clamp(dot(p, V), 0.0, 1.0), 3.0);
  waterCol += waterCol * fres * 0.6;

  float r1 = snoise(p * 60.0 + vec3(uTime * 0.08));
  float r2 = snoise(p * 110.0 - vec3(uTime * 0.06));
  vec3 nWater = normalize(p + (t1 * r1 + t2 * r2) * 0.013);
  vec3 H = normalize(uSunDir + V);
  float spec = pow(clamp(dot(nWater, H), 0.0, 1.0), 140.0) * (0.06 + 0.94 * fres) * 3.5;

  float shore = 1.0 - smoothstep(0.0, 0.03, uSea - e);
  float foamN = snoise(p * 42.0 + uSeed * 2.0 + vec3(uTime * 0.12)) * 0.5 + 0.5;
  waterCol += vec3(0.8) * shore * smoothstep(0.45, 0.8, foamN) * 0.5;

  // Land: palette ramp + exposed rock on steep slopes + latitude snow line.
  float hn = clamp((e - uSea) / max(1.0 - uSea, 0.001), 0.0, 1.0);
  vec3 landCol = mix(uColLow, uColMid, smoothstep(0.05, 0.32, hn));
  landCol = mix(landCol, uColHigh, smoothstep(0.30, 0.58, hn));
  float rockMix = smoothstep(1.5, 3.2, slope) * 0.55;
  landCol = mix(landCol, uColHigh * 0.85, rockMix);
  float snowLine = mix(0.68, 0.42, smoothstep(0.55, 0.95, abs(p.y)));
  float snow = smoothstep(snowLine, snowLine + 0.12, hn) * (1.0 - rockMix * 0.7);
  landCol = mix(landCol, uColPeak, snow);
  landCol *= mix(0.72, 1.0, smoothstep(0.0, 0.025, e - uSea));

  // Polar ice caps with a noisy edge.
  float capNoise = snoise(p * 6.0 + uSeed) * 0.06;
  float cap = smoothstep(uIceLine, uIceLine + 0.07, abs(p.y) + capNoise);

  vec3 base = mix(waterCol, landCol, landMask);
  base = mix(base, vec3(0.93, 0.95, 1.0), cap);

  float diffLand = clamp(dot(n, uSunDir), 0.0, 1.0);
  float diffWater = clamp(dot(p, uSunDir), 0.0, 1.0);
  float diffuse = mix(diffWater, diffLand, landMask);

  // Shadows cast by the cloud layer (rotated into cloud space).
  float ca = uCloudRot;
  vec3 cp = vec3(cos(ca) * p.x + sin(ca) * p.z, p.y, -sin(ca) * p.x + cos(ca) * p.z);
  float cloudShadow = cloudField(cp, uSeed, uTime) * 0.45;

  // Warm tint near the terminator, scaled by atmosphere thickness.
  vec3 sunTint = mix(vec3(1.25, 0.55, 0.28), vec3(1.0), smoothstep(0.0, 0.35, diffuse));
  sunTint = mix(vec3(1.0), sunTint, clamp(uAtmTint, 0.0, 1.0));

  vec3 col = base * (vec3(0.030, 0.034, 0.045) + 1.05 * diffuse * (1.0 - cloudShadow) * sunTint);
  col += vec3(1.0, 0.95, 0.85) * spec * (1.0 - landMask) * (1.0 - cap) * diffWater * (1.0 - cloudShadow);
  col += waterCol * uWaterGlow * (1.0 - landMask) * (1.2 - diffuse);

  // Aerial perspective: atmosphere haze at grazing view angles.
  float haze = pow(1.0 - clamp(dot(p, V), 0.0, 1.0), 2.5);
  col = mix(col, uAtmColor * (0.05 + 0.95 * diffWater), haze * 0.5 * uAtmTint);

  // City lights: clustered amber dots on night-side lowlands.
  float nightMask = 1.0 - smoothstep(-0.12, 0.08, dot(p, uSunDir));
  float lowland = (1.0 - smoothstep(0.35, 0.6, hn)) * landMask * (1.0 - cap);
  float clusters = smoothstep(0.1, 0.5, fbm(p * 6.0 + uSeed * 0.7, 3));
  float dots = smoothstep(0.3, 0.85, snoise(p * 90.0 + uSeed));
  col += vec3(1.0, 0.72, 0.38) * clusters * dots * lowland * nightMask * uCity * 3.2 * (1.0 - cloudShadow);

  gl_FragColor = vec4(col, 1.0);
}
`;

const planetMesh = new THREE.Mesh(
  new THREE.SphereGeometry(PLANET_RADIUS, 160, 160),
  new THREE.ShaderMaterial({
    uniforms: planetUniforms,
    vertexShader: planetVertex,
    fragmentShader: planetFragment,
  })
);
scene.add(planetMesh);

// ---------------------------------------------------------------------------
// Clouds (self-shadowing, warm terminator light)
// ---------------------------------------------------------------------------

const cloudUniforms = {
  uSeed: { value: new THREE.Vector3(0, 0, 0) },
  uCloudDensity: { value: 0.55 },
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(1, 0.3, 0.5).normalize() },
};

const cloudMesh = new THREE.Mesh(
  new THREE.SphereGeometry(PLANET_RADIUS * 1.025, 96, 96),
  new THREE.ShaderMaterial({
    uniforms: cloudUniforms,
    vertexShader: /* glsl */ `
      varying vec3 vP;
      void main() {
        vP = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${NOISE_GLSL}
      ${CLOUD_GLSL}
      uniform vec3 uSeed;
      uniform float uTime;
      uniform vec3 uSunDir;
      varying vec3 vP;

      void main() {
        vec3 p = normalize(vP);
        float cf = cloudField(p, uSeed, uTime);
        float diff = clamp(dot(p, uSunDir) * 0.9 + 0.1, 0.0, 1.0);
        vec3 sunTint = mix(vec3(1.2, 0.6, 0.35), vec3(1.0), smoothstep(0.0, 0.35, diff));

        // Self-shadowing: a denser sample toward the sun darkens cloud bases.
        float cf2 = cloudField(p + uSunDir * 0.06, uSeed, uTime);
        float occl = clamp((cf2 - cf) * 1.2, 0.0, 1.0);

        vec3 col = vec3(1.0) * (0.05 + diff) * sunTint * (1.0 - occl * 0.45);
        col = max(col, vec3(0.015, 0.018, 0.028));
        gl_FragColor = vec4(col, cf * 0.92);
      }
    `,
    transparent: true,
    depthWrite: false,
  })
);
cloudMesh.renderOrder = 1;
scene.add(cloudMesh);

// ---------------------------------------------------------------------------
// Atmosphere glow (sun-side weighted, warm at the terminator)
// ---------------------------------------------------------------------------

const atmoUniforms = {
  uColor: { value: new THREE.Color('#7ec8ff') },
  uIntensity: { value: 1.0 },
  uSunDirWorld: { value: new THREE.Vector3(1, 0.3, 0.5).normalize() },
};

const atmoMesh = new THREE.Mesh(
  new THREE.SphereGeometry(PLANET_RADIUS * 1.18, 64, 64),
  new THREE.ShaderMaterial({
    uniforms: atmoUniforms,
    vertexShader: /* glsl */ `
      varying vec3 vNormalV;
      varying vec3 vWorldPos;
      void main() {
        vNormalV = normalize(normalMatrix * normal);
        vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uIntensity;
      uniform vec3 uSunDirWorld;
      varying vec3 vNormalV;
      varying vec3 vWorldPos;
      void main() {
        float rim = pow(0.72 - dot(normalize(vNormalV), vec3(0.0, 0.0, 1.0)), 4.0);
        vec3 dir = normalize(vWorldPos);
        float sunDot = dot(dir, uSunDirWorld);
        float day = clamp(sunDot * 1.2 + 0.5, 0.04, 1.0);
        float term = exp(-pow((sunDot + 0.05) / 0.18, 2.0));
        vec3 col = mix(uColor, vec3(1.0, 0.45, 0.22), term * 0.65);
        gl_FragColor = vec4(col, 1.0) * rim * uIntensity * day;
      }
    `,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  })
);
atmoMesh.renderOrder = 2;
scene.add(atmoMesh);

// ---------------------------------------------------------------------------
// Rings (with the planet's cast shadow)
// ---------------------------------------------------------------------------

const RING_INNER = PLANET_RADIUS * 1.45;
const RING_OUTER = PLANET_RADIUS * 2.35;

const ringUniforms = {
  uSeed: { value: new THREE.Vector3(0, 0, 0) },
  uColor: { value: new THREE.Color('#cfc4ae') },
  uInner: { value: RING_INNER },
  uOuter: { value: RING_OUTER },
  uSunDir: { value: new THREE.Vector3(1, 0.3, 0.5).normalize() },
  uPlanetR: { value: PLANET_RADIUS },
};

const ringMesh = new THREE.Mesh(
  new THREE.RingGeometry(RING_INNER, RING_OUTER, 160, 8),
  new THREE.ShaderMaterial({
    uniforms: ringUniforms,
    vertexShader: /* glsl */ `
      varying vec3 vP;
      void main() {
        vP = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${NOISE_GLSL}
      uniform vec3 uSeed;
      uniform vec3 uColor;
      uniform float uInner;
      uniform float uOuter;
      uniform vec3 uSunDir;
      uniform float uPlanetR;
      varying vec3 vP;

      void main() {
        float t = (length(vP.xy) - uInner) / (uOuter - uInner);
        float s = snoise(vec3(t * 9.0, uSeed.x * 0.1, uSeed.z * 0.1)) * 0.5 + 0.5;
        float s2 = snoise(vec3(t * 28.0, uSeed.y * 0.1, 4.2)) * 0.5 + 0.5;
        float edge = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.9, 1.0, t));
        float alpha = edge * (0.2 + 0.65 * s) * (0.55 + 0.45 * s2) * 0.9;
        vec3 col = uColor * (0.55 + 0.5 * s);

        // Planet shadow: occluded when the ring point sits behind the planet
        // relative to the sun.
        float tproj = dot(vP, uSunDir);
        vec3 perp = vP - uSunDir * tproj;
        float shadow = tproj < 0.0
          ? 1.0 - smoothstep(uPlanetR * 0.9, uPlanetR * 1.08, length(perp))
          : 0.0;
        col *= mix(1.0, 0.08, shadow);

        gl_FragColor = vec4(col, alpha);
      }
    `,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
  })
);
ringMesh.rotation.x = -Math.PI / 2 + THREE.MathUtils.degToRad(12);
ringMesh.renderOrder = 3;
scene.add(ringMesh);

// ---------------------------------------------------------------------------
// Moons: procedural cratered surfaces with bump lighting
// ---------------------------------------------------------------------------

const moonsGroup = new THREE.Group();
scene.add(moonsGroup);

const MOON_ORBITS = [
  { dist: 5.4, speed: 0.45, size: 0.3, tilt: 0.12, tint: '#9d9b96' },
  { dist: 7.0, speed: 0.3, size: 0.2, tilt: -0.22, tint: '#8d8478' },
  { dist: 8.6, speed: 0.2, size: 0.25, tilt: 0.3, tint: '#a3a3b0' },
  { dist: 10.2, speed: 0.14, size: 0.16, tilt: -0.08, tint: '#7d7468' },
];

const moonPivots = [];
const moonEntries = [];

const moonVertex = /* glsl */ `
varying vec3 vP;
void main() {
  vP = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const moonFragment = /* glsl */ `
${NOISE_GLSL}
uniform vec3 uSeed;
uniform vec3 uSunDir;
uniform vec3 uTint;
varying vec3 vP;

float moonHeight(vec3 p) {
  float h = fbm(p * 5.0 + uSeed, 4);
  float c = 1.0 - abs(snoise(p * 7.0 + uSeed * 1.3));
  return h - smoothstep(0.75, 0.97, c) * 0.5;
}

void main() {
  vec3 p = normalize(vP);
  float h = moonHeight(p);
  vec3 up = abs(p.y) > 0.98 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 t1 = normalize(cross(up, p));
  vec3 t2 = normalize(cross(p, t1));
  float eps = 0.03;
  float h1 = moonHeight(normalize(p + t1 * eps));
  float h2 = moonHeight(normalize(p + t2 * eps));
  vec3 n = normalize(p - 0.04 * ((h1 - h) / eps) * t1 - 0.04 * ((h2 - h) / eps) * t2);
  float diff = clamp(dot(n, uSunDir), 0.0, 1.0);
  float albedo = 0.55 + 0.3 * h;
  vec3 col = uTint * albedo * (0.012 + diff);
  gl_FragColor = vec4(col, 1.0);
}
`;

function buildMoons(count) {
  while (moonsGroup.children.length) {
    const pivot = moonsGroup.children[0];
    pivot.traverse((o) => {
      if (o.isMesh) {
        o.geometry.dispose();
        o.material.dispose();
      }
    });
    moonsGroup.remove(pivot);
  }
  moonPivots.length = 0;
  moonEntries.length = 0;

  for (let i = 0; i < count; i++) {
    const o = MOON_ORBITS[i];
    const pivot = new THREE.Object3D();
    pivot.rotation.z = o.tilt;
    pivot.rotation.y = Math.random() * Math.PI * 2;
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uSeed: { value: new THREE.Vector3(i * 13.1 + 4.2, i * 7.7 + 1.9, i * 3.3 + 8.5) },
        uSunDir: { value: new THREE.Vector3(1, 0, 0) },
        uTint: { value: new THREE.Color(o.tint) },
      },
      vertexShader: moonVertex,
      fragmentShader: moonFragment,
    });
    const moon = new THREE.Mesh(new THREE.SphereGeometry(o.size, 48, 48), material);
    moon.position.x = o.dist;
    pivot.add(moon);
    pivot.userData.speed = o.speed;
    moonsGroup.add(pivot);
    moonPivots.push(pivot);
    moonEntries.push({ mesh: moon, material });
  }
}

// ---------------------------------------------------------------------------
// Sun sprite, stars, milky way nebula
// ---------------------------------------------------------------------------

function makeSunSprite() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255, 255, 245, 1)');
  grad.addColorStop(0.18, 'rgba(255, 240, 200, 0.9)');
  grad.addColorStop(0.45, 'rgba(255, 200, 120, 0.25)');
  grad.addColorStop(1, 'rgba(255, 180, 90, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: new THREE.CanvasTexture(canvas),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
    })
  );
  sprite.scale.setScalar(30);
  return sprite;
}

const sunSprite = makeSunSprite();
scene.add(sunSprite);

const BAND_NORMAL = new THREE.Vector3(0.4, 1, 0.3).normalize();

function starLayer(count, size, opacity, bandNormal) {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const tint = new THREE.Color();
  const dir = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const r = 160 + Math.random() * 220;
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(2 * Math.random() - 1);
    dir.set(
      Math.sin(phi) * Math.cos(theta),
      Math.cos(phi),
      Math.sin(phi) * Math.sin(theta)
    );
    if (bandNormal) {
      const d = dir.dot(bandNormal);
      dir.addScaledVector(bandNormal, -d * 0.88);
      dir.normalize();
      dir.x += (Math.random() - 0.5) * 0.12;
      dir.y += (Math.random() - 0.5) * 0.12;
      dir.z += (Math.random() - 0.5) * 0.12;
      dir.normalize();
    }
    positions[i * 3] = dir.x * r;
    positions[i * 3 + 1] = dir.y * r;
    positions[i * 3 + 2] = dir.z * r;
    const w = 0.5 + Math.random() * 0.5;
    tint.setRGB(w, w, w * (0.85 + Math.random() * 0.3));
    colors[i * 3] = tint.r;
    colors[i * 3 + 1] = tint.g;
    colors[i * 3 + 2] = tint.b;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return new THREE.Points(
    geo,
    new THREE.PointsMaterial({
      size,
      vertexColors: true,
      sizeAttenuation: false,
      transparent: true,
      opacity,
    })
  );
}

scene.add(starLayer(2500, 1.2, 0.85));
scene.add(starLayer(350, 2.4, 1.0));
scene.add(starLayer(2400, 1.0, 0.5, BAND_NORMAL));

const nebulaMesh = new THREE.Mesh(
  new THREE.SphereGeometry(500, 32, 32),
  new THREE.ShaderMaterial({
    uniforms: { uBand: { value: BAND_NORMAL } },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${NOISE_GLSL}
      uniform vec3 uBand;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float bd = exp(-pow(dot(d, uBand) / 0.22, 2.0));
        float n = fbm(d * 2.5 + vec3(31.7, 7.3, 91.1), 4) * 0.5 + 0.5;
        float n2 = fbm(d * 6.0 + vec3(7.1), 3) * 0.5 + 0.5;
        vec3 col = mix(vec3(0.35, 0.3, 0.5), vec3(0.6, 0.48, 0.4), n) * bd * (0.04 + 0.18 * n * n2);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
  })
);
scene.add(nebulaMesh);

// ---------------------------------------------------------------------------
// Post-processing: HDR bloom + ACES filmic tone map + vignette + grain
// ---------------------------------------------------------------------------

const renderTarget = new THREE.WebGLRenderTarget(window.innerWidth, window.innerHeight, {
  type: THREE.HalfFloatType,
  samples: 4,
});
const composer = new EffectComposer(renderer, renderTarget);
composer.addPass(new RenderPass(scene, camera));

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.55,
  0.65,
  0.88
);
composer.addPass(bloomPass);

const finalPass = new ShaderPass({
  uniforms: {
    tDiffuse: { value: null },
    uExposure: { value: 1.25 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uExposure;
    varying vec2 vUv;

    vec3 aces(vec3 x) {
      return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
    }

    void main() {
      vec3 col = aces(texture2D(tDiffuse, vUv).rgb * uExposure);
      float d = distance(vUv, vec2(0.5));
      col *= 1.0 - smoothstep(0.45, 0.85, d) * 0.32;
      float g = fract(sin(dot(vUv * 1234.5, vec2(12.9898, 78.233))) * 43758.5453);
      col += (g - 0.5) * 0.012;
      gl_FragColor = vec4(col, 1.0);
    }
  `,
});
composer.addPass(finalPass);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});

// ---------------------------------------------------------------------------
// Visual parameters (driven by the game, editable in creative mode)
// ---------------------------------------------------------------------------

const params = {
  seed: [3.7, 11.2, 27.9],
  scale: 1.8,
  mountains: 0.06,
  sea: -0.88,
  stretch: 1.0,
  warp: 0.9,
  ridges: 0.45,
  ice: 0,
  clouds: 0,
  atmosphere: 0.12,
  waterGlow: 0,
  cityLights: 0,
  ringsOn: false,
  ringSize: 1.0,
  ringTilt: 18,
  moons: 0,
  spin: 0.6,
  sunAngle: 35,
  colors: {
    deep: '#d92b00', shallow: '#ffb300',
    low: '#6b5a48', mid: '#7a6a55', high: '#5a5248', peak: '#8a847c',
    atmo: '#c9a27a', ring: '#cfc4ae',
  },
};

const PRESETS = {
  earth: {
    label: 'Earth-like',
    scale: 1.7, mountains: 0.07, sea: 0.03, stretch: 1.0, warp: 0.9, ridges: 0.5,
    ice: 0.42, clouds: 0.55, atmosphere: 1.0, waterGlow: 0, cityLights: 0.4,
    ringsOn: false, ringSize: 1.0, ringTilt: 12, moons: 1,
    colors: {
      deep: '#06294d', shallow: '#1573a8',
      low: '#d6c189', mid: '#3e7a36', high: '#7a715f', peak: '#ffffff',
      atmo: '#7ec8ff', ring: '#cfc4ae',
    },
  },
  mars: {
    label: 'Mars',
    scale: 2.2, mountains: 0.09, sea: -0.75, stretch: 1.0, warp: 0.7, ridges: 0.7,
    ice: 0.25, clouds: 0.06, atmosphere: 0.45, waterGlow: 0, cityLights: 0,
    ringsOn: false, ringSize: 1.0, ringTilt: 8, moons: 2,
    colors: {
      deep: '#3a1c10', shallow: '#5a2c18',
      low: '#7a3b22', mid: '#a35531', high: '#c2754a', peak: '#e8b88a',
      atmo: '#d9925f', ring: '#b89a7a',
    },
  },
  ice: {
    label: 'Ice world',
    scale: 1.9, mountains: 0.06, sea: 0.1, stretch: 1.0, warp: 0.8, ridges: 0.45,
    ice: 0.7, clouds: 0.35, atmosphere: 0.8, waterGlow: 0, cityLights: 0,
    ringsOn: false, ringSize: 1.0, ringTilt: 18, moons: 1,
    colors: {
      deep: '#0d3a5c', shallow: '#2c7ea8',
      low: '#a8c8d8', mid: '#cfe5f2', high: '#e8f4fb', peak: '#ffffff',
      atmo: '#bfe3ff', ring: '#d8e8f4',
    },
  },
  lava: {
    label: 'Lava world',
    scale: 2.4, mountains: 0.08, sea: -0.05, stretch: 1.0, warp: 1.1, ridges: 0.6,
    ice: 0, clouds: 0.12, atmosphere: 0.9, waterGlow: 0.85, cityLights: 0,
    ringsOn: false, ringSize: 1.0, ringTilt: 0, moons: 0,
    colors: {
      deep: '#d92b00', shallow: '#ffb300',
      low: '#2a2023', mid: '#3a2f2c', high: '#241f1f', peak: '#4a4344',
      atmo: '#ff7a3c', ring: '#8a5a3a',
    },
  },
  alien: {
    label: 'Alien',
    scale: 2.0, mountains: 0.08, sea: 0.0, stretch: 1.0, warp: 1.2, ridges: 0.55,
    ice: 0.2, clouds: 0.4, atmosphere: 1.4, waterGlow: 0.1, cityLights: 0.2,
    ringsOn: true, ringSize: 1.1, ringTilt: 25, moons: 3,
    colors: {
      deep: '#3c0a54', shallow: '#7a2fa0',
      low: '#cfae62', mid: '#3da08a', high: '#7a4f9e', peak: '#f2e8ff',
      atmo: '#c77dff', ring: '#b08ad4',
    },
  },
  gas: {
    label: 'Gas giant',
    scale: 1.5, mountains: 0.0, sea: -0.9, stretch: 6.5, warp: 1.5, ridges: 0.25,
    ice: 0, clouds: 0.1, atmosphere: 0.8, waterGlow: 0, cityLights: 0,
    ringsOn: true, ringSize: 1.25, ringTilt: 20, moons: 2,
    colors: {
      deep: '#5a3a1e', shallow: '#7a5028',
      low: '#8a5a2c', mid: '#d8a86a', high: '#f0d8a8', peak: '#fdf2d8',
      atmo: '#e8c89a', ring: '#d8c0a0',
    },
  },
};

const sunDirWorld = new THREE.Vector3(1, 0.35, 0.5).normalize();

function updateSun() {
  const a = THREE.MathUtils.degToRad(params.sunAngle);
  sunDirWorld.set(Math.cos(a), 0.35, Math.sin(a)).normalize();
  sunSprite.position.copy(sunDirWorld).multiplyScalar(180);
  atmoUniforms.uSunDirWorld.value.copy(sunDirWorld);
}

function applyParams() {
  planetUniforms.uScale.value = params.scale;
  planetUniforms.uStretch.value = params.stretch;
  planetUniforms.uWarp.value = params.warp;
  planetUniforms.uRidge.value = params.ridges;
  planetUniforms.uSeed.value.fromArray(params.seed);
  planetUniforms.uSea.value = params.sea;
  planetUniforms.uMountains.value = params.mountains;
  planetUniforms.uIceLine.value = 1.05 - params.ice * 0.55;
  planetUniforms.uWaterGlow.value = params.waterGlow;
  planetUniforms.uCity.value = params.cityLights;
  planetUniforms.uAtmTint.value = Math.min(params.atmosphere, 1);
  planetUniforms.uAtmColor.value.set(params.colors.atmo);
  planetUniforms.uCloudDensity.value = params.clouds;
  planetUniforms.uColDeep.value.set(params.colors.deep);
  planetUniforms.uColShallow.value.set(params.colors.shallow);
  planetUniforms.uColLow.value.set(params.colors.low);
  planetUniforms.uColMid.value.set(params.colors.mid);
  planetUniforms.uColHigh.value.set(params.colors.high);
  planetUniforms.uColPeak.value.set(params.colors.peak);

  cloudUniforms.uSeed.value.fromArray(params.seed);
  cloudUniforms.uCloudDensity.value = params.clouds;

  atmoUniforms.uColor.value.set(params.colors.atmo);
  atmoUniforms.uIntensity.value = params.atmosphere;

  ringMesh.visible = params.ringsOn;
  ringMesh.scale.setScalar(params.ringSize);
  ringMesh.rotation.x = -Math.PI / 2 + THREE.MathUtils.degToRad(params.ringTilt);
  ringUniforms.uSeed.value.fromArray(params.seed);
  ringUniforms.uColor.value.set(params.colors.ring);
  ringUniforms.uPlanetR.value = PLANET_RADIUS / params.ringSize;

  if (moonPivots.length !== params.moons) buildMoons(params.moons);

  updateSun();
}

function reseed() {
  params.seed = [Math.random() * 200 - 100, Math.random() * 200 - 100, Math.random() * 200 - 100];
}

function randHex(h, s, l) {
  return '#' + new THREE.Color().setHSL((h % 1 + 1) % 1, s, l).getHexString();
}

// ---------------------------------------------------------------------------
// Creative mode UI (unlocked at the final stage)
// ---------------------------------------------------------------------------

const uiBindings = [];

function addSlider(groupId, label, key, min, max, step, format) {
  const group = document.getElementById(groupId);
  const row = document.createElement('div');
  row.className = 'row';
  const id = `ctl-${key}`;
  row.innerHTML = `<label for="${id}">${label}</label><input type="range" id="${id}" min="${min}" max="${max}" step="${step}"><output></output>`;
  group.appendChild(row);
  const input = row.querySelector('input');
  const output = row.querySelector('output');
  const fmt = format || ((v) => v.toFixed(2));
  input.addEventListener('input', () => {
    params[key] = parseFloat(input.value);
    output.value = fmt(params[key]);
    applyParams();
    setActiveChip(null);
  });
  uiBindings.push(() => {
    input.value = params[key];
    output.value = fmt(params[key]);
  });
}

function addCheckbox(groupId, label, key) {
  const group = document.getElementById(groupId);
  const row = document.createElement('div');
  row.className = 'row checkbox';
  const id = `ctl-${key}`;
  row.innerHTML = `<label for="${id}">${label}</label><input type="checkbox" id="${id}">`;
  group.appendChild(row);
  const input = row.querySelector('input');
  input.addEventListener('change', () => {
    params[key] = input.checked;
    applyParams();
    setActiveChip(null);
  });
  uiBindings.push(() => {
    input.checked = params[key];
  });
}

function syncUI() {
  uiBindings.forEach((fn) => fn());
}

addSlider('g-terrain', 'Terrain scale', 'scale', 0.5, 4, 0.01);
addSlider('g-terrain', 'Mountains', 'mountains', 0, 0.15, 0.001);
addSlider('g-terrain', 'Ridges', 'ridges', 0, 1, 0.01);
addSlider('g-terrain', 'Warping', 'warp', 0, 2, 0.01);
addSlider('g-terrain', 'Sea level', 'sea', -1, 0.45, 0.01);
addSlider('g-terrain', 'Banding', 'stretch', 1, 8, 0.05);
addSlider('g-terrain', 'Ice caps', 'ice', 0, 1, 0.01);

addSlider('g-sky', 'Cloud cover', 'clouds', 0, 1, 0.01);
addSlider('g-sky', 'Atmosphere', 'atmosphere', 0, 2, 0.01);
addSlider('g-sky', 'Ocean glow', 'waterGlow', 0, 1, 0.01);
addSlider('g-sky', 'City lights', 'cityLights', 0, 1, 0.01);

addCheckbox('g-rings', 'Rings', 'ringsOn');
addSlider('g-rings', 'Ring size', 'ringSize', 0.7, 1.6, 0.01);
addSlider('g-rings', 'Ring tilt', 'ringTilt', -45, 45, 1, (v) => `${v.toFixed(0)}°`);
addSlider('g-rings', 'Moons', 'moons', 0, 4, 1, (v) => v.toFixed(0));

addSlider('g-motion', 'Spin speed', 'spin', -3, 3, 0.05);
addSlider('g-motion', 'Sun angle', 'sunAngle', 0, 360, 1, (v) => `${v.toFixed(0)}°`);

const presetsEl = document.getElementById('presets');
for (const [key, p] of Object.entries(PRESETS)) {
  const chip = document.createElement('button');
  chip.className = 'chip';
  chip.dataset.key = key;
  chip.textContent = p.label;
  chip.addEventListener('click', () => loadPreset(key));
  presetsEl.appendChild(chip);
}

function setActiveChip(key) {
  presetsEl.querySelectorAll('.chip').forEach((c) => {
    c.classList.toggle('active', c.dataset.key === key);
  });
}

function loadPreset(key) {
  const p = PRESETS[key];
  for (const k of ['scale', 'mountains', 'sea', 'stretch', 'warp', 'ridges', 'ice', 'clouds', 'atmosphere', 'waterGlow', 'cityLights', 'ringsOn', 'ringSize', 'ringTilt', 'moons']) {
    params[k] = p[k];
  }
  params.colors = { ...p.colors };
  reseed();
  syncUI();
  applyParams();
  setActiveChip(key);
}

function randomizePlanet() {
  reseed();
  const gas = Math.random() < 0.25;
  params.stretch = gas ? 4 + Math.random() * 4 : 1;
  params.scale = 1 + Math.random() * 2;
  params.warp = 0.4 + Math.random() * 1.2;
  params.ridges = gas ? Math.random() * 0.3 : Math.random() * 0.9;
  params.mountains = gas ? 0 : 0.02 + Math.random() * 0.1;
  params.sea = gas ? -0.9 : -0.2 + Math.random() * 0.35;
  params.ice = gas ? 0 : Math.random() * 0.7;
  params.clouds = Math.random() * 0.7;
  params.atmosphere = 0.3 + Math.random() * 1.3;
  params.waterGlow = Math.random() < 0.15 ? 0.6 + Math.random() * 0.4 : 0;
  params.cityLights = !gas && Math.random() < 0.4 ? 0.2 + Math.random() * 0.5 : 0;
  params.ringsOn = Math.random() < 0.4;
  params.ringSize = 0.85 + Math.random() * 0.5;
  params.ringTilt = Math.random() * 50 - 25;
  params.moons = Math.floor(Math.random() * 5);

  const hWater = Math.random();
  const hLand = Math.random();
  params.colors = {
    deep: randHex(hWater, 0.7, 0.18),
    shallow: randHex(hWater + 0.04, 0.6, 0.42),
    low: randHex(hLand, 0.4, 0.55),
    mid: randHex(hLand + 0.08, 0.45, 0.4),
    high: randHex(hLand + 0.14, 0.3, 0.35),
    peak: randHex(hLand + 0.18, 0.15, 0.9),
    atmo: randHex(hWater + 0.1, 0.7, 0.7),
    ring: randHex(hLand + 0.05, 0.25, 0.7),
  };
  syncUI();
  applyParams();
  setActiveChip(null);
}

document.getElementById('btn-random').addEventListener('click', randomizePlanet);
document.getElementById('btn-seed').addEventListener('click', () => {
  reseed();
  applyParams();
});

// ===========================================================================
// GAME: Planet Forge
// ===========================================================================

const SAVE_KEY = 'planetForgeSave';

const UPGRADES = {
  heat: {
    name: 'Core Heat', icon: '🔥', max: 5, base: 10, growth: 2.1,
    desc: 'Molten veins energize the crust',
    rate: (l) => l * 1, click: (l) => l * 2, requires: null,
  },
  tect: {
    name: 'Tectonics', icon: '⛰️', max: 3, base: 30, growth: 2.4,
    desc: 'Raise jagged mountain ranges',
    rate: (l) => l * 2, requires: { heat: 1 },
  },
  water: {
    name: 'Oceans', icon: '💧', max: 5, base: 25, growth: 2.3,
    desc: 'Melt comet ice into rising seas',
    rate: (l) => l * 1.5, requires: { heat: 1 },
  },
  atmo: {
    name: 'Atmosphere', icon: '🌫️', max: 5, base: 25, growth: 2.3,
    desc: 'Trap gases, shield the surface',
    rate: (l) => l * 1.5, requires: { water: 1 },
  },
  clouds: {
    name: 'Clouds', icon: '☁️', max: 5, base: 40, growth: 2.2,
    desc: 'Weather systems and rain',
    rate: (l) => l * 2, requires: { atmo: 2 },
  },
  ice: {
    name: 'Ice Caps', icon: '🧊', max: 3, base: 60, growth: 2.2,
    desc: 'Frost gathers at the poles',
    rate: (l) => l * 1, requires: { water: 2 },
  },
  life: {
    name: 'Life', icon: '🌱', max: 5, base: 100, growth: 2.4,
    desc: 'Seed the lands with green',
    rate: (l) => l * 4, requires: { water: 2, atmo: 2 },
  },
  civ: {
    name: 'Civilization', icon: '🏙️', max: 5, base: 250, growth: 2.5,
    desc: 'Cities sparkle on the night side',
    rate: (l) => l * 8, click: (l) => l * 3, requires: { life: 3 },
  },
  moons: {
    name: 'Moons', icon: '🌙', max: 4, base: 150, growth: 3.0,
    desc: 'Capture orbiting companions',
    rate: (l) => l * 5, requires: { civ: 1 },
  },
  rings: {
    name: 'Rings', icon: '💫', max: 3, base: 400, growth: 2.6,
    desc: 'A halo of ice and dust',
    rate: (l) => l * 3, requires: { civ: 2 },
  },
};

const STAGES = [
  { at: 0, name: 'Barren Rock', icon: '🪨' },
  { at: 2, name: 'Geologically Active', icon: '🌋' },
  { at: 5, name: 'Blue World', icon: '🌊' },
  { at: 9, name: 'Breathing World', icon: '💨' },
  { at: 14, name: 'Living World', icon: '🌍' },
  { at: 19, name: 'Civilized World', icon: '🏙️' },
  { at: 26, name: 'Jewel of the Galaxy', icon: '👑' },
];

const state = {
  energy: 10,
  upgrades: Object.fromEntries(Object.keys(UPGRADES).map((k) => [k, 0])),
  name: '',
  muted: false,
  customizing: false,
};

function genPlanetName() {
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const a = ['Ke', 'Vor', 'Ael', 'Tau', 'Nys', 'Ory', 'Zeph', 'Cal', 'Eri', 'Lum', 'Tha', 'Vel'];
  const b = ['ra', 'dan', 'mir', 'thos', 'vex', 'ion', 'ara', 'is', 'une', 'or', 'eth', 'ys'];
  const c = [' Prime', ' II', ' III', ' IV', ' V', ' Minor', ' Major'];
  return pick(a) + pick(b) + (Math.random() < 0.55 ? pick(c) : '');
}

function totalLevels() {
  return Object.values(state.upgrades).reduce((a, b) => a + b, 0);
}

function stageIndex() {
  const total = totalLevels();
  let idx = 0;
  STAGES.forEach((s, i) => {
    if (total >= s.at) idx = i;
  });
  return idx;
}

function energyRate() {
  let rate = 0.5;
  for (const [k, def] of Object.entries(UPGRADES)) {
    if (def.rate) rate += def.rate(state.upgrades[k]);
  }
  return rate;
}

function clickPower() {
  let power = 1;
  for (const [k, def] of Object.entries(UPGRADES)) {
    if (def.click) power += def.click(state.upgrades[k]);
  }
  return power;
}

function upgradeCost(key) {
  const def = UPGRADES[key];
  return Math.round(def.base * Math.pow(def.growth, state.upgrades[key]));
}

function isUnlocked(key) {
  const req = UPGRADES[key].requires;
  if (!req) return true;
  return Object.entries(req).every(([k, lvl]) => state.upgrades[k] >= lvl);
}

function missingReqText(key) {
  const req = UPGRADES[key].requires;
  const missing = Object.entries(req).filter(([k, lvl]) => state.upgrades[k] < lvl);
  return missing.map(([k, lvl]) => `${UPGRADES[k].name} ${lvl}`).join(' + ');
}

// --- Map upgrade levels onto the planet's visual parameters ----------------

function lerpHex(a, b, t) {
  return '#' + new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString();
}

function applyUpgradesToParams() {
  const u = state.upgrades;
  const lifeT = u.life / 5;
  params.scale = 1.8;
  params.stretch = 1;
  params.warp = 0.9;
  params.mountains = 0.06 + u.tect * 0.02;
  params.ridges = 0.45 + u.tect * 0.15;
  params.sea = [-0.88, -0.5, -0.3, -0.15, -0.04, 0.06][u.water];
  params.ice = [0, 0.3, 0.55, 0.75][u.ice];
  params.clouds = [0, 0.18, 0.32, 0.45, 0.58, 0.72][u.clouds];
  params.atmosphere = [0.12, 0.35, 0.6, 0.85, 1.05, 1.3][u.atmo];
  params.cityLights = u.civ * 0.2;
  params.waterGlow = u.water === 0 ? u.heat * 0.16 : 0;
  params.moons = u.moons;
  params.ringsOn = u.rings > 0;
  params.ringSize = 0.85 + u.rings * 0.2;
  params.ringTilt = 18;
  params.colors = {
    deep: u.water === 0 ? '#d92b00' : '#06294d',
    shallow: u.water === 0 ? '#ffb300' : '#1573a8',
    low: lerpHex('#6b5a48', '#d6c189', lifeT),
    mid: lerpHex('#7a6a55', '#3e7a36', lifeT),
    high: lerpHex('#5a5248', '#7a715f', lifeT),
    peak: lerpHex('#8a847c', '#ffffff', lifeT),
    atmo: lerpHex('#c9a27a', '#7ec8ff', Math.max(lifeT, u.atmo / 8)),
    ring: '#cfc4ae',
  };
}

// --- Audio ------------------------------------------------------------------

let audioCtx = null;

function blip(freq, dur = 0.07, type = 'sine', gain = 0.04) {
  if (state.muted) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.setValueAtTime(gain, audioCtx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
    o.connect(g).connect(audioCtx.destination);
    o.start();
    o.stop(audioCtx.currentTime + dur);
  } catch (e) {
    // Audio is non-essential; ignore autoplay/context errors.
  }
}

function purchaseSound() {
  blip(520, 0.08, 'triangle', 0.05);
  setTimeout(() => blip(780, 0.1, 'triangle', 0.04), 70);
}

function stageSound() {
  [440, 554, 659, 880].forEach((f, i) => {
    setTimeout(() => blip(f, 0.16, 'triangle', 0.05), i * 110);
  });
}

// --- Toasts & floating numbers ----------------------------------------------

const toastsEl = document.getElementById('toasts');
const floatLayer = document.getElementById('float-layer');

function toast(text, cls = '') {
  const div = document.createElement('div');
  div.className = `toast ${cls}`;
  div.textContent = text;
  toastsEl.appendChild(div);
  setTimeout(() => div.remove(), 3400);
}

function floatNum(x, y, text) {
  const span = document.createElement('span');
  span.className = 'float-num';
  span.textContent = text;
  span.style.left = `${x + (Math.random() * 24 - 12)}px`;
  span.style.top = `${y + (Math.random() * 10 - 5)}px`;
  floatLayer.appendChild(span);
  setTimeout(() => span.remove(), 950);
}

// --- Save / load --------------------------------------------------------------

function save() {
  localStorage.setItem(SAVE_KEY, JSON.stringify({
    v: 1,
    energy: state.energy,
    upgrades: state.upgrades,
    seed: params.seed,
    name: state.name,
    muted: state.muted,
    ts: Date.now(),
  }));
}

function load() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return false;
    const data = JSON.parse(raw);
    if (data.v !== 1) return false;
    state.energy = data.energy || 0;
    for (const k of Object.keys(UPGRADES)) {
      state.upgrades[k] = Math.min(data.upgrades?.[k] || 0, UPGRADES[k].max);
    }
    state.name = data.name || genPlanetName();
    state.muted = !!data.muted;
    if (Array.isArray(data.seed) && data.seed.length === 3) params.seed = data.seed;

    // Offline earnings at 50% efficiency, capped at 2 hours.
    const elapsed = Math.min(Math.max((Date.now() - (data.ts || Date.now())) / 1000, 0), 7200);
    const gained = elapsed * energyRate() * 0.5;
    if (gained >= 5) {
      state.energy += gained;
      setTimeout(() => toast(`While you were away: +${fmt(gained)} ⚡`), 600);
    }
    return true;
  } catch (e) {
    return false;
  }
}

// --- Formatting ----------------------------------------------------------------

function fmt(n) {
  if (n < 1000) return Math.floor(n).toString();
  if (n < 1e6) return (n / 1e3).toFixed(1) + 'k';
  if (n < 1e9) return (n / 1e6).toFixed(1) + 'M';
  return (n / 1e9).toFixed(1) + 'B';
}

// --- Game DOM ---------------------------------------------------------------

const upgradesEl = document.getElementById('upgrades');
const energyNumEl = document.getElementById('energy-num');
const energyRateEl = document.getElementById('energy-rate');
const clickHintEl = document.getElementById('click-hint');
const nameEl = document.getElementById('planet-name');
const levelBadgeEl = document.getElementById('level-badge');
const stageNameEl = document.getElementById('stage-name');
const stageIconEl = document.getElementById('stage-icon');
const xpFillEl = document.getElementById('xp-fill');

const upgradeRows = {};

function buildUpgradeRows() {
  upgradesEl.innerHTML = '';
  for (const [key, def] of Object.entries(UPGRADES)) {
    const row = document.createElement('div');
    row.className = 'upg';
    row.dataset.key = key;
    row.innerHTML = `
      <span class="upg-icon">${def.icon}</span>
      <div class="upg-body">
        <div class="upg-name">${def.name} <span class="upg-pips"></span></div>
        <div class="upg-desc">${def.desc}</div>
      </div>
      <button class="buy"></button>
    `;
    row.querySelector('.buy').addEventListener('click', () => buyUpgrade(key));
    upgradesEl.appendChild(row);
    upgradeRows[key] = row;
  }
}

function refreshUpgradeRows() {
  for (const [key, def] of Object.entries(UPGRADES)) {
    const row = upgradeRows[key];
    const lvl = state.upgrades[key];
    const unlocked = isUnlocked(key);
    const maxed = lvl >= def.max;
    const cost = upgradeCost(key);
    const btn = row.querySelector('.buy');
    row.classList.toggle('locked', !unlocked && !maxed);
    row.querySelector('.upg-pips').textContent = `${lvl}/${def.max}`;
    btn.classList.toggle('maxed', maxed);
    btn.classList.toggle('lockedbtn', !unlocked && !maxed);
    if (maxed) {
      btn.textContent = 'MAX';
      btn.disabled = true;
    } else if (!unlocked) {
      btn.textContent = `🔒 ${missingReqText(key)}`;
      btn.disabled = true;
    } else {
      btn.textContent = `${fmt(cost)} ⚡`;
      btn.disabled = state.energy < cost;
    }
  }
}

function refreshHeader() {
  const total = totalLevels();
  const idx = stageIndex();
  const stage = STAGES[idx];
  const next = STAGES[idx + 1];
  nameEl.textContent = `🪐 ${state.name}`;
  levelBadgeEl.textContent = `LVL ${total}`;
  stageNameEl.textContent = stage.name;
  stageIconEl.textContent = stage.icon;
  xpFillEl.style.width = next
    ? `${Math.min(((total - stage.at) / (next.at - stage.at)) * 100, 100)}%`
    : '100%';
  clickHintEl.textContent = `Click your planet: +${fmt(clickPower())} ⚡ · Drag to orbit · Scroll to zoom`;
}

function refreshStats() {
  energyNumEl.textContent = fmt(state.energy);
  energyRateEl.textContent = `+${energyRate().toFixed(1)}/s`;
}

// --- Purchases ------------------------------------------------------------------

let pulse = 0;

function buyUpgrade(key) {
  const def = UPGRADES[key];
  const cost = upgradeCost(key);
  if (state.upgrades[key] >= def.max || !isUnlocked(key) || state.energy < cost) return;

  const prevUnlocked = Object.keys(UPGRADES).filter(isUnlocked);
  const prevStage = stageIndex();

  state.energy -= cost;
  state.upgrades[key]++;
  purchaseSound();
  pulse = Math.max(pulse, 1);

  if (key === 'water' && state.upgrades.water === 1) toast('🌊 Oceans are forming!');
  if (key === 'life' && state.upgrades.life === 1) toast('🌱 Life takes hold!');
  if (key === 'civ' && state.upgrades.civ === 1) toast('🏙️ Civilization rises — watch the night side');

  const nowUnlocked = Object.keys(UPGRADES).filter(isUnlocked);
  for (const k of nowUnlocked) {
    if (!prevUnlocked.includes(k)) toast(`🔓 ${UPGRADES[k].name} unlocked!`);
  }

  const newStage = stageIndex();
  if (newStage > prevStage) {
    toast(`${STAGES[newStage].icon} Stage up: ${STAGES[newStage].name}!`, 'stage');
    stageSound();
    pulse = 2;
  }

  applyUpgradesToParams();
  applyParams();
  refreshHeader();
  refreshUpgradeRows();
  refreshStats();
  save();
}

// --- Planet clicking ----------------------------------------------------------

const raycaster = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2();
let downPos = null;
let downTime = 0;

renderer.domElement.addEventListener('pointerdown', (e) => {
  downPos = { x: e.clientX, y: e.clientY };
  downTime = performance.now();
});

renderer.domElement.addEventListener('pointerup', (e) => {
  if (!downPos) return;
  const moved = Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y);
  const dt = performance.now() - downTime;
  downPos = null;
  if (moved > 7 || dt > 400) return;

  pointerNDC.set(
    (e.clientX / window.innerWidth) * 2 - 1,
    -(e.clientY / window.innerHeight) * 2 + 1
  );
  raycaster.setFromCamera(pointerNDC, camera);
  if (raycaster.intersectObject(planetMesh).length > 0) {
    const power = clickPower();
    state.energy += power;
    pulse = Math.max(pulse, 0.55);
    floatNum(e.clientX, e.clientY, `+${fmt(power)}`);
    blip(380 + Math.random() * 120, 0.05, 'triangle', 0.025);
    refreshStats();
    refreshUpgradeRows();
  }
});

// --- Game / creative mode switching ---------------------------------------------

const creativeSection = document.getElementById('creative');
const gameSections = [document.getElementById('stats'), document.getElementById('game-upgrades')];

const tabForge = document.getElementById('tab-forge');
const tabCustom = document.getElementById('tab-custom');

function setTab(custom) {
  state.customizing = custom;
  tabForge.classList.toggle('active', !custom);
  tabCustom.classList.toggle('active', custom);
  creativeSection.classList.toggle('hidden', !custom);
  gameSections.forEach((s) => s.classList.toggle('hidden', custom));
  if (custom) {
    syncUI();
  } else {
    applyUpgradesToParams();
    applyParams();
  }
}

tabForge.addEventListener('click', () => setTab(false));
tabCustom.addEventListener('click', () => setTab(true));

// --- Footer buttons --------------------------------------------------------------

document.getElementById('btn-snapshot').addEventListener('click', () => {
  const link = document.createElement('a');
  link.download = `${state.name || 'planet'}.png`;
  link.href = renderer.domElement.toDataURL('image/png');
  link.click();
});

const muteBtn = document.getElementById('btn-mute');
muteBtn.addEventListener('click', () => {
  state.muted = !state.muted;
  muteBtn.textContent = state.muted ? '🔇' : '🔊';
  save();
});

document.getElementById('btn-reset').addEventListener('click', () => {
  if (!confirm('Abandon this planet and start a new one?')) return;
  localStorage.removeItem(SAVE_KEY);
  state.energy = 10;
  for (const k of Object.keys(UPGRADES)) state.upgrades[k] = 0;
  state.name = genPlanetName();
  setTab(false);
  reseed();
  applyUpgradesToParams();
  applyParams();
  refreshHeader();
  refreshUpgradeRows();
  refreshStats();
  save();
  toast(`🪐 Welcome to ${state.name}`);
});

document.getElementById('panel-toggle').addEventListener('click', () => {
  document.getElementById('panel').classList.toggle('hidden');
});

window.addEventListener('beforeunload', save);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) save();
});

// Debug handle (also used by automated tests).
window.game = { state, buy: buyUpgrade, fmt };

// ---------------------------------------------------------------------------
// Animation loop
// ---------------------------------------------------------------------------

const tmpQ = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const clock = new THREE.Clock();
let uiAccum = 0;
let saveAccum = 0;

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.1);
  const t = clock.elapsedTime;

  // Passive energy always ticks; pause the day/night drift while customizing
  // so the sun-angle slider isn't fighting the animation.
  state.energy += energyRate() * dt;
  if (!state.customizing) {
    params.sunAngle = (params.sunAngle + dt * 1.5) % 360;
    updateSun();
  }

  uiAccum += dt;
  if (uiAccum > 0.15) {
    uiAccum = 0;
    refreshStats();
    refreshUpgradeRows();
  }

  saveAccum += dt;
  if (saveAccum > 10) {
    saveAccum = 0;
    save();
  }

  // Click pulse: a quick, decaying scale bounce.
  pulse *= Math.exp(-dt * 7);
  const s = 1 + pulse * 0.03;
  planetMesh.scale.setScalar(s);
  cloudMesh.scale.setScalar(s);

  planetMesh.rotation.y += params.spin * dt * 0.15;
  cloudMesh.rotation.y += (params.spin * 0.15 * 1.35 + 0.004) * dt;
  cloudUniforms.uTime.value = t;
  planetUniforms.uTime.value = t;
  planetUniforms.uCloudRot.value = planetMesh.rotation.y - cloudMesh.rotation.y;

  for (const pivot of moonPivots) {
    pivot.rotation.y += pivot.userData.speed * dt;
  }

  // Sun direction & camera position in each mesh's object space (for shaders).
  planetMesh.updateWorldMatrix(true, false);
  tmpQ.copy(planetMesh.quaternion).invert();
  planetUniforms.uSunDir.value.copy(sunDirWorld).applyQuaternion(tmpQ);
  tmpV.copy(camera.position);
  planetMesh.worldToLocal(tmpV);
  planetUniforms.uCamPos.value.copy(tmpV);

  tmpQ.copy(cloudMesh.quaternion).invert();
  cloudUniforms.uSunDir.value.copy(sunDirWorld).applyQuaternion(tmpQ);

  tmpQ.copy(ringMesh.quaternion).invert();
  ringUniforms.uSunDir.value.copy(sunDirWorld).applyQuaternion(tmpQ);

  for (const entry of moonEntries) {
    entry.mesh.getWorldQuaternion(tmpQ).invert();
    entry.material.uniforms.uSunDir.value.copy(sunDirWorld).applyQuaternion(tmpQ);
  }

  controls.update();
  composer.render();
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

buildUpgradeRows();

if (!load()) {
  state.name = genPlanetName();
  reseed();
  save();
  setTimeout(() => toast(`🪐 Welcome to ${state.name} — click it to gather energy`), 800);
}

muteBtn.textContent = state.muted ? '🔇' : '🔊';

applyUpgradesToParams();
applyParams();
refreshHeader();
refreshUpgradeRows();
refreshStats();
animate();
