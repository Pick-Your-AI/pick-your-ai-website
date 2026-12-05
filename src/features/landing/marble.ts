/*
 * The live hero: a polished block of Phantom White marble on a dark studio floor, and the same
 * block as a cloud of Gaussian splats. Scroll dissolves the stone into the cloud, swirls it, and
 * re-forms it (see timeline.ts); dragging across the stone chisels it.
 *
 * - The solid is ray-marched: a bevelled box, minus the chiselled volume (a 60 × 80 × 52 voxel
 *   distance field updated on the CPU around each strike), minus the eroded volume (a field the
 *   splats share, so stone and points always agree on what has broken away). Polished faces carry
 *   the marble textures and reflect a studio of softboxes; cut and broken faces are matte.
 * - The floor is dark and glossy: it reflects the block, the points and the chips, darkens under
 *   the block, and catches the cloud's light.
 * - Inside, the stone is light: breaking faces glow, the cloud glows mint and aqua, and re-formed
 *   stone cools from glowing veins to white (GLSL_LIGHT).
 * - The splats (splat-gen.ts) are drawn as Gaussian point sprites. Each one works out in the
 *   vertex shader when it breaks away, where the flock takes it, and when it returns.
 * - Chisel strikes throw chips and sparks (a small CPU particle system).
 *
 * Frames are drawn on demand: on scroll, on a strike, while chips are still flying, while stone
 * cools, and while the flock coasts to rest after the last scroll or touch (COAST).
 */
import { BLOCK_HALF, SPLAT_FLOATS, bakeErosionSliced, breakTime, returnTime } from './splat-gen';

export type Vec3 = [number, number, number];

const B = BLOCK_HALF;
const CENTER: Vec3 = [0, B[1], 0];
const CELL = 0.05;
const RES = [
  Math.round((2 * B[0]) / CELL),
  Math.round((2 * B[1]) / CELL),
  Math.round((2 * B[2]) / CELL),
] as const;
const FIELD_RANGE = 0.3; // the field stores distances from -FIELD_RANGE to +FIELD_RANGE m
const MAX_CHIPS = 6000;
// The chunk's light, in display colours: the cloud's ramp (deep teal to pale aqua), and white.
const CHIP_HOT: Vec3 = [0.94, 1.0, 0.98];
const CHIP_GOLD: Vec3 = [0.75, 1.0, 0.9]; // the sparks
const CHIP_RAMP: Vec3[] = [
  [0.05, 0.29, 0.27],
  [0.18, 0.72, 0.6],
  [0.41, 0.9, 0.74],
  [0.78, 0.98, 0.91],
];
function chipColour(g: number): Vec3 {
  const x = g * (CHIP_RAMP.length - 1);
  const i = Math.min(CHIP_RAMP.length - 2, Math.floor(x));
  const f = x - i;
  const a = CHIP_RAMP[i]!;
  const b = CHIP_RAMP[i + 1]!;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}
/** The flow's noise: cells per side of its tiling 3D texture. */
const FLOW_CELLS = 32;
/** How long a strike's light pulses through the stone (s), and how many pulses can overlap. */
const PULSE_LIFE = 1.6;
const PULSES = 4;
/**
 * After the last scroll or touch the flock coasts to rest (WCAG 2.2.2): its drive decays with this
 * time constant, and the scene stops drawing when drive and energy are both below REST (~3 s).
 */
const COAST = 0.6;
const REST = 0.05;
const COOL = 1.6; // seconds for stone that has come back to cool from glowing veins to white

const smooth01 = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** The flock's heart, as flockCentre in the shaders (for the light it casts and the pointer). */
function flockCentre(orbit: number, live: number, e: number): Vec3 {
  const T = orbit * 2.4 + e * 0.6 + live;
  return [
    0.35 * Math.sin(T * 0.47) * e,
    B[1] + (0.25 + 0.25 * Math.sin(T * 0.61 + 0.8)) * e,
    0.3 * Math.sin(T * 0.39 + 2.0) * e,
  ];
}

/** What the story asks the scene to show; all 0 – 1 except where noted. */
export interface SceneState {
  /** How far the block has dissolved into the cloud (0 intact, 1.05 gone). */
  dissolve: number;
  /** How far the cloud has swirled while the block is apart. */
  orbit: number;
  /** How far the block has re-formed (0 not at all, 1.05 whole again). */
  reform: number;
  /** How far the cloud spreads from the block: 1 in the story, less while it assembles on arrival. */
  spread: number;
  /** Camera: angle round the block (radians), distance (m), eye and target heights (m). */
  yaw: number;
  distance: number;
  eyeY: number;
  targetY: number;
}

const GLSL_NOISE = `
float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float noise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
`;

// Marble albedo. One panoramic slab wraps the four sides (front, right, back continuous, so the
// veins run on round the corners the camera sees), the top has its own; mapped in metres so the
// stone keeps its scale. Inside the block (cut and broken faces) each point takes the nearest outer
// face's pattern, carried straight in, so veins run on into a cut and meet at its rim. The whole
// pattern flows slowly: the lookup is warped by an fBm field that drifts with uFlow.
const GLSL_MARBLE = `
uniform sampler2D uWrap, uTop;
uniform float uFlow;
// Tiling 3D value noise (FLOW_CELLS per side, three channels), the fBm's octaves.
uniform highp sampler3D uFlowNoise;
uniform highp sampler3D uErosion;
const vec3 B = vec3(${B[0].toFixed(3)}, ${B[1].toFixed(3)}, ${B[2].toFixed(3)});
// When the stone at p breaks away (x) and returns (y): breakTime / returnTime from splat-gen.ts,
// baked into a small 3D texture at start-up so the shaders only look them up.
vec2 erosion(vec3 p) { return textureLod(uErosion, (p - vec3(0.0, B.y, 0.0) + B) / (2.0 * B), 0.0).rg; }
// Distance round the block from the front face's left edge: front (+z), right (+x), back (-z),
// then left (-x). The slab spans the first three; the hidden left side takes it mirrored.
const float RUN = 2.0 * B.x + 2.0 * B.z + 2.0 * B.x;
vec3 wrapAt(float s, float y) {
  // The slab's first 3% is left out: the generated image has a straight mark along that edge.
  float u = 0.03 + 0.97 * (s <= RUN ? s / RUN : 1.0 - (s - RUN) / RUN);
  return texture(uWrap, vec2(u, 1.0 - y / (2.0 * B.y))).rgb;
}
vec3 texZ(vec3 p) { return wrapAt(p.z >= 0.0 ? p.x + B.x : 2.0 * B.x + 2.0 * B.z + (B.x - p.x), p.y); }
vec3 texX(vec3 p) { return wrapAt(p.x >= 0.0 ? 2.0 * B.x + (B.z - p.z) : RUN + (p.z + B.z), p.y); }
vec3 texT(vec3 p) { return texture(uTop, vec2((p.x + B.x) / (2.0 * B.x), (p.z + B.z) / (2.0 * B.z))).rgb; }
// The veins' slow drift: a 3D warp by fractal Brownian motion (three octaves, each twice as fine
// and half as strong), the same for every face and the inside, so they stay joined. A texture
// rather than computed noise: three lookups, and a shader the driver compiles quickly.
vec3 flowWarp(vec3 p) {
  vec3 q = (p * 0.7 + vec3(0.6, 1.0, -0.4) * uFlow) / ${FLOW_CELLS.toFixed(1)};
  vec3 w = textureLod(uFlowNoise, q, 0.0).rgb * 0.5
    + textureLod(uFlowNoise, q * 2.03 + 0.37, 0.0).rgb * 0.25
    + textureLod(uFlowNoise, q * 4.11 + 0.71, 0.0).rgb * 0.125;
  return w / 0.875 - 0.5;
}
// Polished Phantom White: lift the whites to white and keep the blacks black.
vec3 polish(vec3 c) { return clamp((c - 0.04) / 0.88, 0.0, 1.0); }
// One lookup for both (one call site, so the compiler inlines the warp once): the outer faces
// blend the projections by their normal; inside the block (inside = true) each projection is
// weighted by nearness to its outer face (sides, top), not by the cut's normal.
vec3 stone(vec3 p, vec3 n, bool inside) {
  vec3 d = vec3(B.x - abs(p.x), 2.0 * B.y - p.y, B.z - abs(p.z));
  float depth = min(d.x, min(d.y, d.z));
  vec3 w = inside ? exp(-(d - depth) * 12.0) : pow(abs(n), vec3(6.0));
  w /= (w.x + w.y + w.z + 1e-5);
  // Veins are sheets that lean through the block: inside, the pattern shifts with depth along a
  // dip (none at the surface, so a vein meets itself at a cut's rim), and the warp grows with it.
  float deep = inside ? depth : 0.0;
  vec3 f = p + flowWarp(p) * (0.07 + deep * 0.5) + vec3(0.35, -0.2, 0.35) * deep;
  return polish(texX(f) * w.x + texT(f) * w.y + texZ(f) * w.z);
}
`;

// The light inside the stone, shared by the solid and the splats: the brand's mint, from deep teal
// to cool white (linear RGB)
// and the flock's clock and heart (flockCentre in TypeScript mirrors flockCentre here).
const GLSL_LIGHT = `
const vec3 WHITE = vec3(0.82, 1.0, 0.94);
const vec3 AQUA = vec3(0.4, 1.0, 0.78);
const vec3 MINT = vec3(0.14, 0.78, 0.51);
const vec3 TEAL = vec3(0.05, 0.62, 0.45);
const vec3 SPARK = vec3(0.7, 1.0, 0.92);
const vec3 DEEP = vec3(0.02, 0.32, 0.27);
// The flock's phase: scroll is its clock (so a scroll position always shows the same cloud at
// rest), plus a live swing that only exists while someone is scrolling or reaching in.
float flockTime(float orbit, float live, float e) { return orbit * 2.4 + e * 0.6 + live; }
vec3 flockCentre(float T, float e) {
  return vec3(0.0, B.y, 0.0) + vec3(0.35 * sin(T * 0.47), 0.25 + 0.25 * sin(T * 0.61 + 0.8), 0.3 * sin(T * 0.39 + 2.0)) * e;
}
`;

const VERT = `#version 300 es
layout(location = 0) in vec2 aPos;
out vec2 vNdc;
void main() { vNdc = aPos; gl_Position = vec4(aPos, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 vNdc;
out vec4 outColor;
uniform vec3 uEye, uRight, uUp, uFwd;
uniform vec2 uTan, uShift;
uniform float uPixAng; // a pixel's angular size: to turn a ray's near miss into pixels
uniform mat4 uViewProj;
uniform sampler3D uCarve;
uniform float uDissolve, uReform, uErode, uSolid;
// The light inside: how much of the cloud is out (0 – 1), where its heart is, and how warm the
// re-formed stone still is (1 as it closes, cooling to 0).
uniform float uGlow, uWarm;
uniform vec3 uGlowPos;
// Strikes: where (xyz) and how long ago (w, s); w >= PULSE_LIFE is spent.
uniform vec4 uPulse[${PULSES}];
uniform int uBounces; // 2; a uniform so the shader compiler keeps one copy of the loop body
const float FR = ${FIELD_RANGE.toFixed(3)};
${GLSL_NOISE}
${GLSL_MARBLE}
${GLSL_LIGHT}

float sdBox(vec3 p, vec3 b) { vec3 q = abs(p) - b; return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0); }
float carveField(vec3 p) {
  vec3 uv = (p - vec3(0.0, B.y, 0.0) + B) / (2.0 * B);
  // textureLod: no gradients, so the D3D compiler can keep the march a loop instead of unrolling it.
  return textureLod(uCarve, uv, 0.0).r; // metres, clamped to +-FR
}
// x: distance; y: 0 polished face, 1 broken or cut stone
vec2 map(vec3 p) {
  float box = sdBox(p - vec3(0.0, B.y, 0.0), B - 0.004) - 0.004;
  float c = carveField(p);
  // Near a cut, chisel scallops: ridged noise, sharp-edged hollows like conchoidal fracture.
  // Faded in, not switched on at a threshold: a hard switch left a contour ring on cut surfaces.
  float near = 1.0 - smoothstep(0.1, 0.16, c);
  float cut = c + near * (0.03 * (abs(noise(p * 6.5) * 2.0 - 1.0) - 0.5) + 0.005 * (noise(p * 24.0) - 0.5));
  float d = max(box, -cut);
  float broken = -cut;
  if (uErode > 0.5) {
    // Solid where the stone has not yet broken away, or has already returned. Not a true distance:
    // divided by a bound on its gradient so the march stays safe.
    vec2 er = erosion(p);
    // Stone returns where its points have landed (see the splats' 'back'): continuous from
    // uReform = 0, when nothing has returned, to 1.05, when everything has.
    float gone = min(uDissolve - er.x, er.y + 0.22 - uReform * 1.22) / 1.6;
    gone += 0.006 * (noise(p * 18.0) - 0.5);
    d = max(d, gone);
    broken = max(broken, gone);
  }
  return vec2(d, broken > box - 0.0005 ? 1.0 : 0.0);
}
vec3 normalAt(vec3 p, float broken) {
  // Polished faces want a crisp normal; broken stone a softer one, or it glitters like foil.
  // Four taps (tetrahedron), not six: every map() call is inlined by the D3D shader compiler.
  // (Wider on cuts: the carve field's voxels would otherwise show as facets.)
  float h = broken > 0.5 ? 0.014 : 0.0015;
  vec2 k = vec2(1.0, -1.0);
  return normalize(k.xyy * map(p + k.xyy * h).x + k.yyx * map(p + k.yyx * h).x + k.yxy * map(p + k.yxy * h).x + k.xxx * map(p + k.xxx * h).x);
}

// The studio: a dark room lit by one large softbox up front left and two strip lights.
float softbox(vec3 d, vec3 n, vec2 size) {
  float k = dot(d, n);
  if (k <= 0.0) return 0.0;
  vec3 t1 = normalize(cross(n, abs(n.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0)));
  vec3 t2 = cross(t1, n);
  vec2 q = abs(vec2(dot(d, t1), dot(d, t2)) / k);
  return (1.0 - smoothstep(size.x * 0.8, size.x, q.x)) * (1.0 - smoothstep(size.y * 0.8, size.y, q.y));
}
const vec3 KEY = vec3(-0.5, 0.72, 0.48);
vec3 env(vec3 d) {
  vec3 c = mix(vec3(0.010, 0.011, 0.013), vec3(0.035, 0.037, 0.042), smoothstep(-0.3, 0.7, d.y));
  c += softbox(d, normalize(KEY), vec2(0.62, 0.42)) * vec3(6.0, 5.8, 5.5);
  c += softbox(d, normalize(vec3(0.95, 0.2, -0.25)), vec2(0.07, 0.75)) * vec3(3.2, 3.4, 3.8);
  c += softbox(d, normalize(vec3(-0.75, 0.35, -0.6)), vec2(0.05, 0.6)) * vec3(2.2);
  return c;
}

// Hollows are dark: how deep in carved space a point a little way out along the normal still is.
float occlusion(vec3 p, vec3 n) {
  return clamp(0.45 + 0.55 * (0.12 - carveField(p + n * 0.12)) / 0.24, 0.35, 1.0);
}
vec3 shade(vec3 p, vec3 n, vec3 rd, float broken) {
  vec3 alb = stone(p, n, broken > 0.5);
  alb = pow(alb, vec3(2.2)); // textures are sRGB-encoded bytes in a linear sampler
  // Light from within. Where the story is breaking the stone open or closing it, the fresh faces
  // glow (they are the edge of the light inside); stone that has just come back keeps the glow
  // in its veins and cools; and the cloud lights what is left of the block from above.
  vec3 emit = vec3(0.0);
  vec2 er = erosion(p);
  if (uErode > 0.5) {
    float gone = min(uDissolve - er.x, er.y + 0.22 - uReform * 1.22);
    float edge = broken > 0.5 ? 1.0 - smoothstep(0.0, 0.03, abs(gone)) : 0.0;
    // The deeper into the block a broken face lies, the brighter: light from its heart, seeping
    // out along fissures.
    float inside = clamp(-sdBox(p - vec3(0.0, B.y, 0.0), B) / 0.55, 0.0, 1.0);
    float fissure = pow(1.0 - abs(noise(p * 7.0) * 2.0 - 1.0), 6.0);
    vec3 glowIn = mix(MINT * 0.35, AQUA * 0.9, inside) + WHITE * fissure * (0.8 + 1.2 * inside);
    emit += edge * glowIn * 1.5;
    alb *= 1.0 - 0.8 * edge; // the light, not the stone's white, is what a fresh break shows
  }
  // Stone that has just come back glows in its veins (the most recently landed most), as long as
  // the block is still closing; uWarm cools it to white once it stops.
  float landed = max(uReform * 1.22 - er.y - 0.22, 0.0);
  float warm = uWarm * exp(-landed * 2.5);
  if (broken < 0.5 && warm > 0.002) {
    float vein = pow(1.0 - clamp(dot(alb, vec3(0.3333)) * 1.6, 0.0, 1.0), 1.5);
    emit += warm * vein * mix(AQUA, WHITE, 0.35) * 1.5;
  }
  // A strike sends light through the stone: a glow at the blow and two soft rings spreading from
  // it, strongest where the marble is white (thin, translucent), fading as they go.
  for (int i = 0; i < ${PULSES}; i++) {
    float a = uPulse[i].w;
    if (a >= ${PULSE_LIFE.toFixed(1)}) continue;
    float d = length(p - uPulse[i].xyz);
    float r1 = 0.08 + a * 1.1;
    float r2 = 0.08 + max(a - 0.3, 0.0) * 1.1;
    float w = 0.12 + a * 0.12;
    float rings = exp(-pow((d - r1) / w, 2.0)) + 0.55 * exp(-pow((d - r2) / w, 2.0)) * step(0.3, a);
    float core = exp(-d * d / 0.05) * exp(-a * 3.0);
    float fade = (1.0 - smoothstep(0.5, ${PULSE_LIFE.toFixed(1)}, a)) * smoothstep(0.0, 0.04, a);
    // Only the white stone (thin, translucent) lets it through; the black veins keep their colour.
    float through = broken > 0.5 ? 1.0 : smoothstep(0.35, 0.75, dot(alb, vec3(0.3333)));
    emit += mix(AQUA, WHITE, 0.3) * through * (rings * 0.7 + core * 1.4) * fade;
  }
  vec3 toGlow = uGlowPos - p;
  float gl2 = dot(toGlow, toGlow);
  vec3 glowLight = AQUA * uGlow * 2.2 * max(dot(n, toGlow * inversesqrt(gl2 + 1e-4)), 0.0) / (1.0 + gl2 * 0.35);
  vec3 L = normalize(KEY);
  float diff = max(dot(n, L), 0.0);
  float wrap = max(dot(n, L) * 0.5 + 0.5, 0.0);
  float amb = 0.16 + 0.12 * n.y;
  float rim = max(dot(n, normalize(vec3(0.95, 0.2, -0.25))), 0.0) * 0.35;
  // Broken stone is matte and sugary: flatter light, no mirror.
  vec3 col = broken > 0.5
    ? alb * (0.3 + 0.12 * n.y + 0.55 * wrap + 0.4 * diff) * occlusion(p, n)
    : alb * (amb + 0.95 * diff + 0.18 * wrap + rim);
  float nv = clamp(dot(n, -rd), 0.0, 1.0);
  float F = 0.04 + 0.96 * pow(1.0 - nv, 5.0);
  if (broken > 0.5) col += F * 0.25 * vec3(0.12);
  else col += F * env(reflect(rd, n)) * 0.9;
  return col + alb * glowLight + emit;
}

bool hitBox(vec3 ro, vec3 rd, out float tn, out float tf) {
  // 15 cm of margin: a ray that only grazes the block is sampled long enough on its way past to
  // measure how near it came (edge coverage).
  vec3 lo = vec3(-B.x, 0.0, -B.z) - 0.15, hi = vec3(B.x, 2.0 * B.y, B.z) + 0.15;
  vec3 inv = 1.0 / rd;
  vec3 t0 = (lo - ro) * inv, t1 = (hi - ro) * inv;
  vec3 a = min(t0, t1), b = max(t0, t1);
  tn = max(max(a.x, a.y), a.z);
  tf = min(min(b.x, b.y), b.z);
  return tf > max(tn, 0.0);
}
// near: the smallest angle (distance over range) by which the ray passes the stone; for edges.
bool march(vec3 ro, vec3 rd, out vec3 p, out float kind, inout float near) {
  float tn, tf;
  if (uSolid < 0.5 || !hitBox(ro, rd, tn, tf)) return false;
  float t = max(tn, 0.0);
  float ph = 1e10;
  for (int i = 0; i < 110; i++) {
    vec2 h = map(ro + rd * t);
    // The closest approach between this sample and the last (Quilez's improved soft-shadow
    // estimate): the samples alone overstate a near miss by up to ~40%.
    float y = h.x * h.x / (2.0 * ph);
    // Measured to where a ray counts as a hit (the march's tolerance below), not to the stone.
    near = min(near, (sqrt(max(h.x * h.x - y * y, 0.0)) - 0.0008 * (t + 1.0)) / max(t - y, 0.1));
    ph = h.x;
    if (h.x < 0.0008 * (t + 1.0)) { p = ro + rd * t; kind = h.y; return true; }
    t += h.x * 0.85;
    if (t > tf) break;
  }
  return false;
}

vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }

void main() {
  vec2 ndc = vNdc - uShift;
  vec3 rd = normalize(uFwd + ndc.x * uTan.x * uRight + ndc.y * uTan.y * uUp);
  vec3 ro = uEye;
  float depth = 1.0;
  // The studio wall, darker towards the edges.
  float wall = smoothstep(-0.2, 0.6, rd.y);
  vec3 bg = mix(vec3(0.020, 0.021, 0.024), vec3(0.008, 0.008, 0.010), wall);
  bg += vec3(0.018, 0.018, 0.02) * exp(-dot(ndc + uShift * 0.6, ndc + uShift * 0.6) * 1.2);
  vec3 col = bg;
  float weight = 1.0; // what the next hit contributes: 1 for the eye ray, less for the floor's mirror
  vec3 floorCol = vec3(0.0);
  float far = 1.0;
  float nearPx = 9.0; // how far (px) the eye ray passed the stone, if it missed
  // Two rays at most, through one march and one shade (each call site is inlined, so keep them
  // single): the eye ray, and, if it meets the floor, the floor's reflection.
  for (int bounce = 0; bounce < uBounces; bounce++) {
    vec3 p; float kind;
    float near = 1e9;
    bool hit = march(ro, rd, p, kind, near);
    if (bounce == 0) nearPx = near / uPixAng;
    if (hit) {
      vec3 n = normalAt(p, kind);
      vec3 c = shade(p, n, rd, kind);
      if (bounce == 0) {
        col = c;
        vec4 clip = uViewProj * vec4(p, 1.0);
        depth = clip.z / clip.w * 0.5 + 0.5;
      } else floorCol += c * weight * exp(-p.y * 0.55);
      break;
    }
    if (bounce == 1 || rd.y >= 0.0) break;
    // The polished floor: dark, darker under the block, mirroring it.
    float tf = -ro.y / rd.y;
    vec3 fp = ro + rd * tf;
    vec2 q = abs(fp.xz) - B.xz;
    float d2 = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    float occ = 1.0 - 0.9 * exp(-max(d2, 0.0) * 2.6) * uSolid;
    floorCol = vec3(0.016, 0.017, 0.019) * occ;
    // The cloud's light pools on the floor beneath it.
    vec2 g = fp.xz - uGlowPos.xz;
    floorCol += AQUA * uGlow * 0.16 * exp(-dot(g, g) * 0.22) / (1.0 + uGlowPos.y * 0.25);
    float F = 0.04 + 0.96 * pow(1.0 - clamp(-rd.y, 0.0, 1.0), 5.0);
    weight = 0.1 + 0.5 * F;
    far = smoothstep(9.0, 26.0, tf);
    ro = fp + vec3(0.0, 0.002, 0.0);
    rd = reflect(rd, vec3(0.0, 1.0, 0.0));
  }
  if (far < 1.0) col = mix(floorCol, bg, far);
  // The air round the cloud's heart glows a little (less in front of stone).
  vec3 rd0 = normalize(uFwd + ndc.x * uTan.x * uRight + ndc.y * uTan.y * uUp);
  vec3 toG = uGlowPos - uEye;
  float along = max(dot(toG, rd0), 0.0);
  vec3 miss = toG - rd0 * along;
  col += mix(TEAL, AQUA, 0.6) * uGlow * (depth < 1.0 ? 0.02 : 0.05) * exp(-dot(miss, miss) * 0.45);
  col = aces(col * 1.05);
  // Alpha: 1 on the block; off it, how near the eye ray passed the stone (0.5 touching, falling to
  // 0 two pixels out), so the edge pass knows each edge pixel's true coverage.
  float a = depth < 1.0 ? 1.0 : 0.5 * (1.0 - clamp(nearPx * 0.5, 0.0, 1.0));
  outColor = vec4(pow(col, vec3(1.0 / 2.2)), a);
  gl_FragDepth = depth;
}`;

// Edges: the ray-marched block is drawn to a texture and anti-aliased on its way to the screen;
// its depth goes along, so the points (drawn after, sharp) still hide behind the stone. Coverage
// is analytic: a pixel just off the block knows how near its ray passed the stone (alpha), so it
// takes that much of the stone beside it; a pixel on the block gives up as much to the studio as
// its neighbours' distances leave it, across the edge's normal. Only the silhouette changes; the
// veins are never blurred.
const AAFRAG = `#version 300 es
precision highp float;
in vec2 vNdc;
uniform sampler2D uColor;
uniform highp sampler2D uDepth;
uniform vec2 uTexel;
uniform float uSuper; // 1: the block was drawn at 2x; average each 2x2
out vec4 outColor;
// Off-block pixels: distance (px) from the pixel's centre to the stone's edge.
float gap(float a) { return a <= 0.0 ? 9.0 : (1.0 - a * 2.0) * 2.0; }
void main() {
  vec2 uv = vNdc * 0.5 + 0.5;
  if (uSuper > 0.5) {
    // This pixel's centre is the shared corner of its four samples: one linear fetch averages
    // them. Depth: the nearest of the four, so points behind any of the stone stay hidden.
    outColor = vec4(textureLod(uColor, uv, 0.0).rgb, 1.0);
    vec2 h = uTexel * 0.5;
    gl_FragDepth = min(
      min(textureLod(uDepth, uv + vec2(-h.x, -h.y), 0.0).r, textureLod(uDepth, uv + vec2(h.x, -h.y), 0.0).r),
      min(textureLod(uDepth, uv + vec2(-h.x, h.y), 0.0).r, textureLod(uDepth, uv + vec2(h.x, h.y), 0.0).r)
    );
    return;
  }
  gl_FragDepth = textureLod(uDepth, uv, 0.0).r;
  vec4 c = textureLod(uColor, uv, 0.0);
  vec2 off[4] = vec2[4](vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0));
  vec4 nb[4];
  for (int i = 0; i < 4; i++) nb[i] = textureLod(uColor, uv + off[i] * uTexel, 0.0);
  if (c.a > 0.99) {
    // On the block: the edge's normal from which neighbours are off it.
    vec2 g = vec2(0.0);
    for (int i = 0; i < 4; i++) if (nb[i].a <= 0.99) g -= off[i];
    if (dot(g, g) < 0.5) { outColor = vec4(c.rgb, 1.0); return; }
    vec2 n = normalize(g); // pointing into the block
    float inside = 9.0;
    vec3 studio = vec3(0.0);
    float k = 0.0;
    for (int i = 0; i < 4; i++) {
      if (nb[i].a > 0.99) continue;
      inside = min(inside, abs(dot(n, off[i])) - gap(nb[i].a));
      studio += nb[i].rgb;
      k += 1.0;
    }
    float cover = clamp(0.5 + inside, 0.5, 1.0);
    outColor = vec4(mix(studio / k, c.rgb, cover), 1.0);
  } else {
    float cover = clamp(0.5 - gap(c.a), 0.0, 0.5);
    vec3 stone = vec3(0.0);
    float k = 0.0;
    for (int i = 0; i < 4; i++) if (nb[i].a > 0.99) { stone += nb[i].rgb; k += 1.0; }
    outColor = vec4(k > 0.0 && cover > 0.0 ? mix(c.rgb, stone / k, cover) : c.rgb, 1.0);
  }
}`;

// Splats: every one knows its rest position; the story decides where it is now. One program draws
// them three ways: in the floor's mirror (uMirror), as soft halos of light (uHalo), and as points.
const SVERT = `#version 300 es
precision highp float;
in vec3 aRest;
in vec3 aNormal;
in float aSeed;
uniform mat4 uViewProj;
uniform vec3 uEye, uFwd;
uniform float uPixel, uDissolve, uOrbit, uReform, uSpread;
// Life: the flock's live swing, how alive it is now (0 at rest), and a clock for sparks' twinkle.
uniform float uLive, uLife, uPhase;
uniform vec3 uPointer;
uniform float uPointerOn, uMirror, uHalo;
out vec3 vCol;
out float vAlpha;
out float vCover;
${GLSL_NOISE}
${GLSL_MARBLE}
${GLSL_LIGHT}
vec3 rotY(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z); }
void hide() { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vCol = vec3(0.0); vAlpha = 0.0; vCover = 0.0; }
void main() {
  if (uHalo > 0.5 && fract(aSeed * 7.13) > 0.12) { hide(); return; }
  vec2 er = erosion(aRest);
  float bt = er.x;
  float rt = er.y;
  float back = smoothstep(rt, rt + 0.22, uReform * 1.22);
  if (uDissolve <= bt || back > 0.999) { hide(); return; }
  float age = uDissolve - bt;
  float e0 = smoothstep(0.0, 0.45, age);
  float e = e0 * uSpread; // how far out it is: everything spatial follows this
  vec3 c = vec3(0.0, B.y, 0.0);
  vec3 local = aRest - c;
  vec3 out1 = normalize(local + aNormal * 0.8 + 1e-3);
  vec3 curl = vec3(noise(aRest * 1.3 + aSeed * 7.0), noise(aRest * 1.3 + 17.0), noise(aRest * 1.3 + 31.0)) - 0.5;
  // The skin peels off in sheets and lifts on a slow curl, so the stone's pattern stays legible...
  vec3 flow = vec3(noise(aRest * 0.6), noise(aRest * 0.6 + 17.0), noise(aRest * 0.6 + 31.0)) - 0.5;
  vec3 q = local * (1.0 + 0.1 * e) + out1 * (0.15 + 0.35 * noise(aRest * 0.8 + 5.0)) * e
    + vec3(0.0, 0.2, 0.0) * e + flow * 0.38 * e + curl * 0.03 * e;
  // ...then moves like a murmuration: one body that stretches along a turning axis, folds, and
  // carries waves of density through itself, every point wandering a little on its own.
  float T = flockTime(uOrbit, uLive, e);
  vec3 ax = normalize(vec3(cos(T * 0.53), 0.35 * sin(T * 0.71), sin(T * 0.53)));
  // Round the box off into a body first: a flock has no corners.
  q = mix(q, normalize(q + 1e-4) * (0.55 + 0.55 * length(q)), 0.45 * e);
  // Near the floor the flock gathers in rather than fanning out into flat wings.
  float base = mix(0.35, 1.0, smoothstep(0.0, 1.6, aRest.y));
  q += ax * dot(q, ax) * (0.42 * sin(T * 0.9) + 0.15) * e * base;
  q = rotY(q, q.y * 0.85 * sin(T * 0.62 + 1.3) * e * base);
  vec3 wd = normalize(vec3(sin(T * 0.31 + 0.4), 0.45, cos(T * 0.31 + 0.4)));
  float ph = dot(q, wd) * 2.4 - T * 2.4;
  q += wd * 0.28 * sin(ph) * e;
  q += (vec3(noise(aRest * 2.1 + T * 0.8), noise(aRest * 2.1 + 17.0 + T * 0.8), noise(aRest * 2.1 + 31.0 + T * 0.8)) - 0.5) * 0.2 * e;
  float swirl = (1.1 * e + 1.6 * uOrbit) * (0.55 + 0.45 * aRest.y / (2.0 * B.y));
  vec3 cloud = flockCentre(T, e) + rotY(q, swirl);
  // The skirt's edge frays, and nothing sinks through the floor.
  cloud.xz += (vec2(noise(aRest * 5.0 + 11.0), noise(aRest * 5.0 + 23.0)) - 0.5) * 0.3 * e * (1.0 - base);
  cloud.y = max(cloud.y, 0.015 + 0.03 * fract(aSeed * 3.7));
  // The same fBm that moves the veins carries the cloud: a slow drift, also while nothing else moves.
  cloud += flowWarp(cloud * 0.6 + vec3(0.0, uFlow * 3.0, 0.0)) * 0.36 * e0 * (1.0 - back);
  // A hand in the flock: along the pointer's line of sight the points part round it and curl
  // past it (measured across the view, so the near and far sides of the cloud both open), and
  // brighten.
  vec3 dp = cloud - uPointer;
  dp -= uFwd * dot(dp, uFwd);
  // A flock parts unevenly: each point has its own reach and its own push.
  float reach = 0.12 + 0.3 * noise(aRest * 4.0 + 3.0);
  float touch = uPointerOn * exp(-dot(dp, dp) / reach) * (1.0 - back);
  float ragged = 0.5 + noise(aRest * 3.0 + T * 0.5);
  cloud += (dp * 0.6 * ragged + cross(uFwd, dp) * 1.6 + uFwd * 0.25 * (ragged - 1.0)) * touch;
  vec3 pos = mix(cloud, aRest, back);

  vec3 n = length(aNormal) > 0.5 ? aNormal : normalize(local / B);
  vec3 alb = pow(stone(aRest, n, false), vec3(3.0)) * 1.25; // more contrast: the bands must read
  float lum = clamp(dot(alb, vec3(0.3333)), 0.0, 1.0);
  // Colour: the stone's own pattern, lit from inside. White stone glows pale aqua, the veins mint
  // and deep teal; a point is white as it breaks free and as light ripples through the flock.
  float open = e0 * (1.0 - back);
  float kindled = smoothstep(0.0, 0.12, age) * (1.0 - back); // colour catches fast; shape takes longer
  // Deep teal to cool white: the flock's troughs and the stone's veins deep teal, its crests and the
  // white stone mint turning aqua, so light ripples through it with the waves.
  float shimmer = 0.5 + 0.5 * cos(ph);
  float g = clamp(0.5 * smoothstep(0.05, 0.6, lum) + 0.7 * shimmer * e0 - 0.1, 0.0, 1.0);
  vec3 lit = mix(DEEP, TEAL, smoothstep(0.0, 0.4, g));
  lit = mix(lit, MINT, smoothstep(0.35, 0.7, g));
  // The crests vary a little from point to point, mint to aqua, like light through glass.
  lit = mix(lit, AQUA * vec3(1.0, 1.0, 0.85 + 0.3 * fract(aSeed * 5.1)), smoothstep(0.65, 1.0, g));
  // Kept below the tone curve's shoulder, where the hue holds.
  lit *= 0.6 + 0.35 * g;
  float heat = exp(-age * 6.0) * (1.0 - back) + touch * 0.5;
  vec3 col = mix(alb * 1.15, lit, kindled) + mix(AQUA, WHITE, 0.5) * heat * 1.6;
  // A few points are sparks, pale aqua and white, each twinkling at its own pace.
  float tw = 0.8 + 0.2 * uLife * sin(uPhase * (2.0 + 3.0 * fract(aSeed * 31.0)) + aSeed * 40.0);
  if (aSeed > 0.97) col = (fract(aSeed * 57.0) < 0.35 ? SPARK * 2.4 : WHITE * 3.0) * tw * (0.4 + 0.6 * open);
  // Bright points are opaque specks of aqua; the dim ones thin veils of teal.
  float alpha = mix(0.95, mix(0.3, 0.95, g), e0 * kindled) * (0.35 + 0.65 * smoothstep(0.0, 0.06, age));
  float cover = mix(1.0, 0.75, open); // mostly over, a little added: dense parts stay saturated // glowing points add light more than they hide what is behind

  float size = mix(0.024, 0.05, fract(aSeed * 13.7));
  if (uHalo > 0.5) {
    size *= 6.0;
    col = lit * (0.6 + heat);
    alpha = 0.025 * open;
    cover = 0.0;
  }
  if (uMirror > 0.5) {
    // In the floor's mirror: below it, dimmer the higher the point, fading with distance.
    float y = pos.y;
    pos.y = -pos.y;
    float far = smoothstep(9.0, 26.0, length(pos - uEye));
    alpha *= 0.36 * exp(-y * 0.55) * (1.0 - far);
    cover *= 0.5;
  }
  vec4 clip = uViewProj * vec4(pos, 1.0);
  gl_Position = clip;
  gl_PointSize = clamp(size * uPixel / clip.w, 1.0, uHalo > 0.5 ? 160.0 : 48.0);
  vCol = col;
  vAlpha = alpha;
  vCover = cover;
}`;
const SFRAG = `#version 300 es
precision mediump float;
in vec3 vCol;
in float vAlpha;
in float vCover;
out vec4 outColor;
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r = dot(d, d);
  if (r > 1.0) discard;
  float a = vAlpha * exp(-r * 3.0);
  outColor = vec4(pow(aces(vCol), vec3(1.0 / 2.2)) * a, a * vCover);
}`;

// Chips and sparks from the chisel.
const CVERT = `#version 300 es
in vec4 aP;
in vec4 aC;
uniform mat4 uViewProj;
uniform float uPixel, uMirror;
out vec4 vC;
void main() {
  vec3 p = aP.xyz;
  vC = aC;
  if (uMirror > 0.5) {
    vC.a *= 0.36 * exp(-p.y * 0.55);
    p.y = -p.y;
  }
  vec4 c = uViewProj * vec4(p, 1.0);
  gl_Position = c;
  gl_PointSize = clamp(aP.w * uPixel / c.w, 1.0, 64.0);
}`;
const CFRAG = `#version 300 es
precision mediump float;
in vec4 vC;
out vec4 outColor;
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r = dot(d, d);
  if (r > 1.0) discard;
  float a = vC.a * exp(-r * 2.5);
  outColor = vec4(vC.rgb * a, a * 0.6); // light: adds more than it hides
}`;

/** Starts compiling and linking; check the result with `linked` once the driver is done. */
function compile(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const prog = gl.createProgram()!;
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ] as const) {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    gl.attachShader(prog, sh);
  }
  gl.linkProgram(prog);
  return prog;
}
function linked(gl: WebGL2RenderingContext, prog: WebGLProgram): WebGLProgram {
  if (gl.getProgramParameter(prog, gl.LINK_STATUS)) return prog;
  const logs = gl.getAttachedShaders(prog)?.map((sh) => gl.getShaderInfoLog(sh)) ?? [];
  throw new Error([gl.getProgramInfoLog(prog), ...logs].filter(Boolean).join('\n') || 'link');
}
/**
 * Resolves once the driver has finished the programs. With KHR_parallel_shader_compile that
 * happens off the main thread, so the page stays responsive while the big shader compiles.
 */
async function compiled(gl: WebGL2RenderingContext, progs: WebGLProgram[]): Promise<void> {
  const ext = gl.getExtension('KHR_parallel_shader_compile');
  if (!ext) return;
  const done = () => progs.every((p) => gl.getProgramParameter(p, ext.COMPLETION_STATUS_KHR));
  while (!done()) await new Promise((r) => setTimeout(r, 16));
}

function uniforms(gl: WebGL2RenderingContext, prog: WebGLProgram) {
  const map: Record<string, WebGLUniformLocation | null> = {};
  const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(prog, i);
    if (info) map[info.name] = gl.getUniformLocation(prog, info.name);
  }
  return map;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3, s = 1): Vec3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

export interface MarbleTextures {
  /** The four sides, unrolled: front, right, back. */
  wrap: TexImageSource;
  top: TexImageSource;
}

export class MarbleScene {
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private sprog: WebGLProgram;
  private cprog: WebGLProgram;
  private u: Record<string, WebGLUniformLocation | null>;
  private su: Record<string, WebGLUniformLocation | null>;
  private cu: Record<string, WebGLUniformLocation | null>;
  private aprog: WebGLProgram;
  private au: Record<string, WebGLUniformLocation | null>;
  private fbo: WebGLFramebuffer;
  private colorTex: WebGLTexture;
  private depthTex: WebGLTexture;
  private ssaa = false;
  private stateDirty = false;
  private ssaaAllowed = true;
  private fboW = 1;
  private fboH = 1;
  private quad: WebGLVertexArrayObject;
  private svao: WebGLVertexArrayObject;
  private cvao: WebGLVertexArrayObject;
  private cbuf: WebGLBuffer;
  private carveTex: WebGLTexture;
  private erosionTex: WebGLTexture;
  private flowTex: WebGLTexture;
  private faces: WebGLTexture[];
  private splats: number;
  private field: Float32Array;
  private fieldDirty = false;
  private dirtyLo = [Infinity, Infinity, Infinity];
  private dirtyHi = [-Infinity, -Infinity, -Infinity];
  private eye: Vec3 = [0, 0, 0];
  private right: Vec3 = [1, 0, 0];
  private up: Vec3 = [0, 1, 0];
  private fwd: Vec3 = [0, 0, -1];
  private tanY = Math.tan((30 * Math.PI) / 360);
  private aspect = 1;
  private shift: [number, number] = [0, 0];
  private vp = new Float32Array(16);
  private width = 1;
  private height = 1;
  private state: SceneState = {
    dissolve: 0,
    orbit: 0,
    reform: 0,
    spread: 1,
    yaw: 0.62,
    distance: 11.5,
    eyeY: 1.4,
    targetY: 2.0,
  };
  private chips = new Float32Array(MAX_CHIPS * 8); // x y z size r g b a
  private vel = new Float32Array(MAX_CHIPS * 4); // vx vy vz life
  private meta = new Float32Array(MAX_CHIPS * 5); // base r g b, full life, spark
  // Strikes' pulses of light through the stone: x y z, age (s); age >= PULSE_LIFE is spent.
  private pulses = new Float32Array(PULSES * 4).fill(PULSE_LIFE);
  private nextPulse = 0;
  // The veins' flow: a clock that runs while flow is on (not paused, on screen, motion allowed).
  private flowOn = false;
  private flowTime = 0;
  private live = 0;
  strikes = 0;
  // Life. Scrolling or reaching into the cloud drives it; the drive decays (COAST) and the flock's
  // energy follows it smoothly, swinging the flock round its scroll-keyed shape and back to rest.
  private drive = 0;
  private energy = 0;
  private phase = 0;
  private warm = 0;
  private pointerTarget: Vec3 = [0, 0, 0];
  private pointerAt: Vec3 = [0, 0, 0];
  private pointerOn = false;
  private pointerAmount = 0;

  /**
   * Builds the scene in a context that may already be drawing (the opening cloud shares it): the
   * shaders compile in the background where the driver allows, and the CPU work is sliced so the
   * context's other frames keep coming. `splats` are the cloud's own points (the same seeds).
   */
  static async create(
    gl: WebGL2RenderingContext,
    canvas: HTMLCanvasElement | OffscreenCanvas,
    textures: Promise<MarbleTextures>,
    splats: Float32Array,
    reduced: boolean,
  ): Promise<MarbleScene> {
    const progs = [
      compile(gl, VERT, FRAG),
      compile(gl, SVERT, SFRAG),
      compile(gl, CVERT, CFRAG),
      compile(gl, VERT, AAFRAG),
    ];
    // The CPU work overlaps the driver's compile and the textures' download.
    const [faces, erosion] = await Promise.all([
      textures,
      bakeErosionSliced(),
      compiled(gl, progs),
    ]);
    const baked = { splats, erosion };
    const [prog, sprog, cprog, aprog] = progs.map((p) => linked(gl, p)) as [
      WebGLProgram,
      WebGLProgram,
      WebGLProgram,
      WebGLProgram,
    ];
    return new MarbleScene(gl, canvas, [prog, sprog, cprog, aprog], faces, baked, reduced);
  }

  private constructor(
    gl: WebGL2RenderingContext,
    private canvas: HTMLCanvasElement | OffscreenCanvas,
    [prog, sprog, cprog, aprog]: [WebGLProgram, WebGLProgram, WebGLProgram, WebGLProgram],
    textures: MarbleTextures,
    baked: { splats: Float32Array; erosion: Awaited<ReturnType<typeof bakeErosionSliced>> },
    private reduced: boolean,
  ) {
    this.gl = gl;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    this.software = /swiftshader|llvmpipe|software|basic render/i.test(renderer);
    // Supersampling quadruples the ray-march: not where the "GPU" is the CPU.
    this.ssaaAllowed = !this.software;
    this.prog = prog;
    this.sprog = sprog;
    this.cprog = cprog;
    this.u = uniforms(gl, this.prog);
    this.su = uniforms(gl, this.sprog);
    this.cu = uniforms(gl, this.cprog);
    this.aprog = aprog;
    this.au = uniforms(gl, aprog);
    // The block's offscreen target (sized in resize): colour for FXAA, depth for the points.
    this.fbo = gl.createFramebuffer()!;
    this.colorTex = gl.createTexture()!;
    this.depthTex = gl.createTexture()!;

    // Full-screen triangle.
    this.quad = gl.createVertexArray()!;
    gl.bindVertexArray(this.quad);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); // aPos, at location 0 in both full-screen programs
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    // Splats.
    const data = baked.splats;
    this.splats = data.length / SPLAT_FLOATS;
    this.svao = gl.createVertexArray()!;
    gl.bindVertexArray(this.svao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const stride = SPLAT_FLOATS * 4;
    for (const [name, size, offset] of [
      ['aRest', 3, 0],
      ['aNormal', 3, 12],
      ['aSeed', 1, 24],
    ] as const) {
      const loc = gl.getAttribLocation(this.sprog, name);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, offset);
    }

    // Chips.
    this.cvao = gl.createVertexArray()!;
    gl.bindVertexArray(this.cvao);
    this.cbuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.cbuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.chips.byteLength, gl.DYNAMIC_DRAW);
    const aP = gl.getAttribLocation(this.cprog, 'aP');
    const aC = gl.getAttribLocation(this.cprog, 'aC');
    gl.enableVertexAttribArray(aP);
    gl.vertexAttribPointer(aP, 4, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(aC);
    gl.vertexAttribPointer(aC, 4, gl.FLOAT, false, 32, 16);
    gl.bindVertexArray(null);

    // The chiselled volume.
    // Distances in metres (half floats on the GPU): 8-bit steps stair-stepped the crater rims.
    this.field = new Float32Array(RES[0] * RES[1] * RES[2]).fill(FIELD_RANGE);
    this.carveTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, this.carveTex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R])
      gl.texParameteri(gl.TEXTURE_3D, w, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(
      gl.TEXTURE_3D,
      0,
      gl.R16F,
      RES[0],
      RES[1],
      RES[2],
      0,
      gl.RED,
      gl.FLOAT,
      this.field,
    );

    // The erosion fields, baked once.
    const er = baked.erosion;
    // The flow's noise: random values (a fixed seed, so every visit flows alike), tiling, linear.
    const cells = FLOW_CELLS ** 3;
    const noise = new Uint8Array(cells * 4);
    let seed = 0x2f6b9a1;
    for (let i = 0; i < noise.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      noise[i] = seed >>> 24;
    }
    this.flowTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, this.flowTex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R])
      gl.texParameteri(gl.TEXTURE_3D, w, gl.REPEAT);
    gl.texImage3D(
      gl.TEXTURE_3D,
      0,
      gl.RGBA8,
      FLOW_CELLS,
      FLOW_CELLS,
      FLOW_CELLS,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      noise,
    );

    this.erosionTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, this.erosionTex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R])
      gl.texParameteri(gl.TEXTURE_3D, w, gl.CLAMP_TO_EDGE);
    gl.texImage3D(
      gl.TEXTURE_3D,
      0,
      gl.RG16F,
      er.size[0],
      er.size[1],
      er.size[2],
      0,
      gl.RG,
      gl.FLOAT,
      er.data,
    );

    // The marble.
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    this.faces = [textures.wrap, textures.top].map((img) => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
      return t;
    });
    this.updateCamera();
  }

  /** Set the story's state; returns true if it changed (and a frame is needed). */
  setState(next: SceneState): boolean {
    const s = this.state;
    const changed = (Object.keys(next) as (keyof SceneState)[]).some(
      (k) => Math.abs(next[k] - s[k]) > 1e-5,
    );
    if (changed && !this.reduced) {
      // The block closing (the story's re-forming, or its arrival) keeps its veins glowing.
      if (next.reform > s.reform + 1e-4 && next.reform > 0.02) this.warm = 1;
      // Real movement drives the flock; the scroll's last tiny catch-up steps do not.
      const moved =
        Math.abs(next.dissolve - s.dissolve) +
        Math.abs(next.orbit - s.orbit) +
        Math.abs(next.reform - s.reform);
      if (moved > 1e-3 && this.cloudOut(next) > 0) this.drive = 1;
    }
    if (changed) {
      this.stateDirty = true;
      this.state = { ...next };
      this.updateCamera();
    }
    return changed;
  }

  /**
   * Frame the block for the viewport: on wide screens it stands right of centre (copy on the
   * left), on upright screens high in the frame (copy below), with the lens widened to fit.
   */
  resize(cssW: number, cssH: number, dpr: number) {
    this.width = Math.max(1, Math.round(cssW * dpr));
    this.height = Math.max(1, Math.round(cssH * dpr));
    this.canvas.width = this.width;
    this.canvas.height = this.height;
    // On screens of about one device pixel per CSS pixel the block is drawn at twice the size and
    // scaled down: four samples a pixel, so every edge (outline, bevel, cut rims) is smooth. Denser
    // screens are sharp enough as they are. Costs what a 2x screen does; dropped first if slow.
    this.ssaa = this.ssaaAllowed && dpr < 1.25;
    const k = this.ssaa ? 2 : 1;
    this.fboW = this.width * k;
    this.fboH = this.height * k;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.colorTex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA8,
      this.fboW,
      this.fboH,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      null,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, this.depthTex);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.DEPTH_COMPONENT24,
      this.fboW,
      this.fboH,
      0,
      gl.DEPTH_COMPONENT,
      gl.UNSIGNED_INT,
      null,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.colorTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.depthTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.aspect = cssW / Math.max(1, cssH);
    const portrait = this.aspect < 0.8;
    const halfY = portrait
      ? Math.atan(Math.tan((19 * Math.PI) / 180) / this.aspect)
      : (15 * Math.PI) / 180;
    this.tanY = Math.tan(halfY);
    this.shift = portrait ? [0, 0.42] : this.aspect > 1.15 ? [0.42, -0.02] : [0.2, 0];
    this.updateCamera();
  }

  private updateCamera() {
    const s = this.state;
    const eye: Vec3 = [Math.sin(s.yaw) * s.distance, s.eyeY, Math.cos(s.yaw) * s.distance];
    const target: Vec3 = [0, s.targetY, 0];
    this.fwd = norm(sub(target, eye));
    this.right = norm(cross(this.fwd, [0, 1, 0]));
    this.up = cross(this.right, this.fwd);
    this.eye = eye;
    // View-projection with the lens shift applied after projection (clip.xy += shift · w).
    const near = 0.5;
    const far = 60;
    const p00 = 1 / (this.tanY * this.aspect);
    const p11 = 1 / this.tanY;
    const a = (far + near) / (near - far);
    const b = (2 * far * near) / (near - far);
    const rows = [this.right, this.up, [-this.fwd[0], -this.fwd[1], -this.fwd[2]] as Vec3];
    const t = rows.map((r) => -dot(r, eye));
    const m = this.vp;
    for (let c = 0; c < 3; c++) {
      const w = -rows[2]![c]!;
      m[c * 4] = p00 * rows[0]![c]! + this.shift[0] * w;
      m[c * 4 + 1] = p11 * rows[1]![c]! + this.shift[1] * w;
      m[c * 4 + 2] = a * rows[2]![c]!;
      m[c * 4 + 3] = w;
    }
    const w = -t[2]!;
    m[12] = p00 * t[0]! + this.shift[0] * w;
    m[13] = p11 * t[1]! + this.shift[1] * w;
    m[14] = a * t[2]! + b;
    m[15] = w;
  }

  /** How much of the block is out as the cloud (0 – 1). */
  private cloudOut(s: SceneState = this.state): number {
    return smooth01(0, 0.6, s.dissolve) * (1 - smooth01(0.55, 1.05, s.reform));
  }
  /** The flock's live swing round its scroll-keyed shape: 0 at rest. */
  private liveSwing(): number {
    // Squared: the swing fades smoothly to nothing well before the loop stops at REST.
    return this.energy * this.energy * 0.8 * Math.sin(this.phase);
  }
  private heart(): Vec3 {
    const e = smooth01(0.1, 0.8, this.state.dissolve) * this.state.spread;
    return flockCentre(this.state.orbit, this.liveSwing(), e);
  }

  /** The veins flow (true) or hold still. Never under reduced motion. */
  setFlow(on: boolean) {
    this.flowOn = on && !this.reduced;
  }
  /** Is the stone flowing (so frames are needed, at a gentle rate)? */
  get flowing(): boolean {
    return this.flowOn;
  }
  /**
   * Milliseconds between frames while only the veins flow: 30 a second on a GPU; 8 a second where
   * WebGL is emulated on the CPU (SwiftShader, llvmpipe), so the flow does not starve the page.
   */
  get flowInterval(): number {
    return this.software ? 125 : 31;
  }
  private software = false;

  /** Reduced motion switched on or off mid-visit: on, everything alive stops at once. */
  setReduced(reduced: boolean) {
    this.reduced = reduced;
    if (!reduced) return;
    this.flowOn = false;
    this.drive = this.energy = this.warm = this.pointerAmount = 0;
    this.pointerOn = false;
    for (let i = 0; i < PULSES; i++) this.pulses[i * 4 + 3] = PULSE_LIFE;
  }

  /**
   * The pointer over the stage (CSS px), or gone: the flock parts round it. Its point is where the
   * pointer's ray meets the plane through the flock's heart, facing the camera.
   */
  pointer(x: number, y: number, on: boolean, cssW: number, cssH: number) {
    if (this.reduced) return;
    this.pointerOn = on;
    if (!on) return;
    const nx = (x / cssW) * 2 - 1 - this.shift[0];
    const ny = 1 - (y / cssH) * 2 - this.shift[1];
    const rd = norm(
      add(add(this.fwd, this.right, nx * this.tanY * this.aspect), this.up, ny * this.tanY),
    );
    const t = dot(sub(this.heart(), this.eye), this.fwd) / Math.max(1e-3, dot(rd, this.fwd));
    this.pointerTarget = add(this.eye, rd, t);
    if (this.pointerAmount < 0.01) this.pointerAt = this.pointerTarget;
    if (this.cloudOut() > 0) this.drive = 1;
  }

  /** Has the story changed the scene since the last frame (scroll: draw it now, not capped)? */
  takeDirty(): boolean {
    const d = this.stateDirty;
    this.stateDirty = false;
    return d;
  }

  /** For a device that cannot keep up: stop supersampling (true if it was on). */
  dropSupersampling(cssW: number, cssH: number, dpr: number): boolean {
    if (!this.ssaa) return false;
    this.ssaaAllowed = false;
    this.resize(cssW, cssH, dpr);
    return true;
  }

  /** CSS px position of a world point. */
  project(p: Vec3, cssW: number, cssH: number): [number, number] {
    const m = this.vp;
    const x = m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!;
    const y = m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!;
    const w = m[3]! * p[0] + m[7]! * p[1] + m[11]! * p[2] + m[15]!;
    return [((x / w) * 0.5 + 0.5) * cssW, (0.5 - (y / w) * 0.5) * cssH];
  }

  // -- the chisel --------------------------------------------------------------------------------
  private fieldAt(p: Vec3): number {
    const g = [0, 1, 2].map((i) => ((p[i]! - CENTER[i]! + B[i]!) / (2 * B[i]!)) * RES[i]! - 0.5);
    const i0 = g.map((x, i) => Math.max(0, Math.min(RES[i]! - 2, Math.floor(x))));
    const f = g.map((x, i) => Math.max(0, Math.min(1, x - i0[i]!)));
    let v = 0;
    for (let dz = 0; dz < 2; dz++)
      for (let dy = 0; dy < 2; dy++)
        for (let dx = 0; dx < 2; dx++) {
          const w = (dx ? f[0]! : 1 - f[0]!) * (dy ? f[1]! : 1 - f[1]!) * (dz ? f[2]! : 1 - f[2]!);
          v +=
            w * this.field[i0[0]! + dx + (i0[1]! + dy) * RES[0] + (i0[2]! + dz) * RES[0] * RES[1]]!;
        }
    return v;
  }

  /** Is the stone at p still there (not chiselled, not broken away by the story)? */
  private solidAt(p: Vec3): number {
    const q = [Math.abs(p[0]) - B[0], Math.abs(p[1] - B[1]) - B[1], Math.abs(p[2]) - B[2]];
    const box =
      Math.hypot(Math.max(q[0]!, 0), Math.max(q[1]!, 0), Math.max(q[2]!, 0)) +
      Math.min(Math.max(q[0]!, q[1]!, q[2]!), 0);
    let d = Math.max(box, -this.fieldAt(p));
    const s = this.state;
    if (s.dissolve > 0 && s.reform < 1.05)
      d = Math.max(
        d,
        Math.min(s.dissolve - breakTime(...p), returnTime(...p) + 0.22 - s.reform * 1.22) / 1.6,
      );
    return d;
  }

  /** The point on the stone under a pixel (CSS px from the canvas's top left), or null. */
  pick(x: number, y: number, cssW: number, cssH: number): Vec3 | null {
    const nx = (x / cssW) * 2 - 1 - this.shift[0];
    const ny = 1 - (y / cssH) * 2 - this.shift[1];
    const rd = norm(
      add(add(this.fwd, this.right, nx * this.tanY * this.aspect), this.up, ny * this.tanY),
    );
    let t = 0;
    for (let i = 0; i < 200 && t < 40; i++) {
      const p = add(this.eye, rd, t);
      const d = this.solidAt(p);
      if (d < 0.004) return p;
      t += Math.max(d * 0.85, 0.01);
    }
    return null;
  }

  /** A point on the visible stone, aimed across the block's silhouette (ax, ay in [-1, 1]). */
  aimPoint(ax: number, ay: number, cssW: number, cssH: number): Vec3 | null {
    const c = this.project(CENTER, cssW, cssH);
    const top = this.project([0, 2 * B[1], 0], cssW, cssH);
    const span = Math.abs(c[1] - top[1]);
    return this.pick(c[0] + ax * span * 0.7, c[1] - ay * span * 0.9, cssW, cssH);
  }

  /** Remove a rough ball of stone at p; false if there was nothing there to remove. */
  strike(p: Vec3, radius = 0.26 + Math.random() * 0.12): boolean {
    const reach = radius + FIELD_RANGE;
    const lo = [0, 1, 2].map((i) =>
      Math.max(0, Math.floor(((p[i]! - CENTER[i]! - reach + B[i]!) / (2 * B[i]!)) * RES[i]!)),
    );
    const hi = [0, 1, 2].map((i) =>
      Math.min(
        RES[i]! - 1,
        Math.ceil(((p[i]! - CENTER[i]! + reach + B[i]!) / (2 * B[i]!)) * RES[i]!),
      ),
    );
    const s: Vec3 = [
      0.8 + Math.random() * 0.4,
      0.8 + Math.random() * 0.4,
      0.8 + Math.random() * 0.4,
    ];
    let carved = 0;
    for (let z = lo[2]!; z <= hi[2]!; z++)
      for (let y = lo[1]!; y <= hi[1]!; y++)
        for (let x = lo[0]!; x <= hi[0]!; x++) {
          const c: Vec3 = [
            ((x + 0.5) / RES[0]) * 2 * B[0] - B[0],
            ((y + 0.5) / RES[1]) * 2 * B[1] - B[1] + CENTER[1],
            ((z + 0.5) / RES[2]) * 2 * B[2] - B[2],
          ];
          const d =
            Math.hypot((c[0] - p[0]) * s[0], (c[1] - p[1]) * s[1], (c[2] - p[2]) * s[2]) - radius;
          const v = Math.max(-FIELD_RANGE, Math.min(FIELD_RANGE, d));
          const k = x + y * RES[0] + z * RES[0] * RES[1];
          if (v < this.field[k]!) {
            if (this.field[k]! >= 0 && v < 0) carved++;
            this.field[k] = v;
          }
        }
    if (!carved) return false;
    // Only the struck box goes up to the GPU (the union, if several strikes land in one frame).
    for (let i = 0; i < 3; i++) {
      this.dirtyLo[i] = Math.min(this.dirtyLo[i]!, lo[i]!);
      this.dirtyHi[i] = Math.max(this.dirtyHi[i]!, hi[i]!);
    }
    this.fieldDirty = true;
    this.strikes++;
    if (!this.reduced) {
      this.spray(p, radius);
      this.pulses.set([p[0], p[1], p[2], 0], this.nextPulse * 4);
      this.nextPulse = (this.nextPulse + 1) % PULSES;
    }
    return true;
  }

  /**
   * The chunk a strike takes out comes away as the same living light as the cloud: points from the
   * struck volume, white-hot at first and settling into the cloud's colours, drifting out on a slow
   * swirl and rising a little as they fade; a few bright sparks fall.
   */
  private spray(p: Vec3, radius: number) {
    const out = norm(add(norm(sub(p, CENTER)), norm(sub(this.eye, p)), 0.8));
    const side = norm(cross(out, [0, 1, 0]));
    for (let i = 0; i < 360; i++) {
      const k = this.live < MAX_CHIPS ? this.live++ : Math.floor(Math.random() * MAX_CHIPS);
      const spark = i < 24;
      // A point in the struck ball (the removed stone), towards its open face.
      let b: Vec3;
      do b = [Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1];
      while (dot(b, b) > 1);
      const at = add(add(p, b, radius * 0.8), out, -radius * 0.25);
      const dir = norm([
        out[0] + (Math.random() - 0.5) * (spark ? 1.6 : 1.1),
        out[1] + (spark ? Math.random() * 0.9 : (Math.random() - 0.3) * 0.8),
        out[2] + (Math.random() - 0.5) * (spark ? 1.6 : 1.1),
      ]);
      const speed = spark ? 1.6 + Math.random() * 2 : 0.4 + Math.random() * 1.2;
      // A swirl round the way out, so the chunk unravels instead of bursting.
      const swirl = spark ? 0 : (Math.random() - 0.3) * 0.9;
      this.chips.set([...at, spark ? 0.026 : 0.022 + Math.random() * 0.025], k * 8);
      const v = k * 4;
      this.vel.set(
        [
          dir[0] * speed + side[0] * swirl,
          dir[1] * speed + side[1] * swirl,
          dir[2] * speed + side[2] * swirl,
          spark ? 0.6 + Math.random() * 0.7 : 1.4 + Math.random(),
        ],
        v,
      );
      const base = spark ? CHIP_GOLD : chipColour(Math.random());
      this.meta.set([base[0], base[1], base[2], this.vel[v + 3]!, spark ? 1 : 0], k * 5);
    }
  }

  /**
   * Advance the flock, the pointer, the cooling stone, and the chips and sparks by `dt` seconds of
   * real time (so everything comes to rest on time however slow the frames); true while anything
   * is still moving (then another frame is needed).
   */
  step(dt: number): boolean {
    let busy = false;
    if (!this.reduced) {
      if (this.drive > REST || this.energy > REST) {
        if (this.energy <= REST) this.phase = 0; // starting from rest: the swing starts at 0
        this.drive *= Math.exp(-dt / COAST);
        this.energy += (this.drive - this.energy) * (1 - Math.exp(-dt * 5));
        this.phase += dt * 0.8;
        busy = true;
      } else this.drive = this.energy = 0;
      const want = this.pointerOn && this.cloudOut() > 0 ? 1 : 0;
      const k = 1 - Math.exp(-dt * 6);
      this.pointerAmount += (want - this.pointerAmount) * k;
      if (Math.abs(want - this.pointerAmount) < 0.005) this.pointerAmount = want;
      else busy = true;
      for (let a = 0; a < 3; a++) {
        const d = this.pointerTarget[a]! - this.pointerAt[a]!;
        this.pointerAt[a] = this.pointerAt[a]! + d * k;
        if (Math.abs(d) > 0.002 && this.pointerAmount > 0) busy = true;
      }
      if (this.warm > 0) {
        this.warm = Math.max(0, this.warm - dt / COOL);
        busy = true;
      }
    }
    if (this.flowOn) this.flowTime += dt;
    for (let i = 0; i < PULSES; i++) {
      const a = this.pulses[i * 4 + 3]!;
      if (a < PULSE_LIFE) {
        this.pulses[i * 4 + 3] = Math.min(PULSE_LIFE, a + dt);
        busy = true;
      }
    }
    return this.stepChips(Math.min(dt, 0.05)) || busy;
  }

  private stepChips(dt: number): boolean {
    let alive = 0;
    const drag = Math.exp(-dt * 1.2);
    for (let i = 0; i < this.live; i++) {
      const v = i * 4;
      const o = i * 8;
      const m = i * 5;
      const life = this.vel[v + 3]! - dt;
      this.vel[v + 3] = life;
      if (life <= 0) {
        this.chips[o + 7] = 0;
        continue;
      }
      alive++;
      const spark = this.meta[m + 4]! > 0.5;
      // Sparks fall; the light drifts, slowing, and rises a little.
      this.vel[v + 1] = this.vel[v + 1]! + (spark ? -2.5 : 0.35) * dt;
      for (let a = 0; a < 3; a++) {
        if (!spark) this.vel[v + a] = this.vel[v + a]! * drag;
        this.chips[o + a] = this.chips[o + a]! + this.vel[v + a]! * dt;
      }
      const floor = this.chips[o + 3]! * 0.5;
      if (this.chips[o + 1]! < floor) {
        this.chips[o + 1] = floor;
        this.vel[v] = this.vel[v]! * 0.4;
        this.vel[v + 1] = 0;
        this.vel[v + 2] = this.vel[v + 2]! * 0.4;
      }
      // White-hot as it leaves, then its own colour; fading out at the end of its life.
      const cool = Math.min(1, (this.meta[m + 3]! - life) / 0.35);
      for (let c = 0; c < 3; c++)
        this.chips[o + 4 + c] = CHIP_HOT[c]! + (this.meta[m + c]! - CHIP_HOT[c]!) * cool;
      this.chips[o + 7] = Math.min(1, life * (spark ? 1.6 : 1.4)) * (spark ? 1 : 0.85);
    }
    if (!alive) this.live = 0;
    return alive > 0;
  }

  render() {
    const gl = this.gl;
    const s = this.state;
    gl.viewport(0, 0, this.width, this.height);
    if (this.fieldDirty) {
      const [lo, hi] = [this.dirtyLo, this.dirtyHi];
      gl.bindTexture(gl.TEXTURE_3D, this.carveTex);
      gl.pixelStorei(gl.UNPACK_ROW_LENGTH, RES[0]);
      gl.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, RES[1]);
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, lo[0]!);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, lo[1]!);
      gl.pixelStorei(gl.UNPACK_SKIP_IMAGES, lo[2]!);
      gl.texSubImage3D(
        gl.TEXTURE_3D,
        0,
        lo[0]!,
        lo[1]!,
        lo[2]!,
        hi[0]! - lo[0]! + 1,
        hi[1]! - lo[1]! + 1,
        hi[2]! - lo[2]! + 1,
        gl.RED,
        gl.FLOAT,
        this.field,
      );
      for (const k of [
        gl.UNPACK_ROW_LENGTH,
        gl.UNPACK_IMAGE_HEIGHT,
        gl.UNPACK_SKIP_PIXELS,
        gl.UNPACK_SKIP_ROWS,
        gl.UNPACK_SKIP_IMAGES,
      ])
        gl.pixelStorei(k, 0);
      this.dirtyLo.fill(Infinity);
      this.dirtyHi.fill(-Infinity);
      this.fieldDirty = false;
    }
    const solid = s.dissolve < 1.04 || s.reform > 0.0;
    const pixel = this.height / (2 * this.tanY);
    const bindFaces = (u: Record<string, WebGLUniformLocation | null>) => {
      ['uWrap', 'uTop'].forEach((name, i) => {
        gl.activeTexture(gl.TEXTURE1 + i);
        gl.bindTexture(gl.TEXTURE_2D, this.faces[i]!);
        gl.uniform1i(u[name]!, 1 + i);
      });
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_3D, this.erosionTex);
      gl.uniform1i(u.uErosion!, 4);
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_3D, this.flowTex);
      gl.uniform1i(u.uFlowNoise!, 5);
      // Slow: the warp field drifts about 4 cm a second.
      gl.uniform1f(u.uFlow!, this.flowTime * 0.06);
    };

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.ALWAYS);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, this.fboW, this.fboH);
    gl.useProgram(this.prog);
    gl.uniform3fv(this.u.uEye!, this.eye);
    gl.uniform3fv(this.u.uRight!, this.right);
    gl.uniform3fv(this.u.uUp!, this.up);
    gl.uniform3fv(this.u.uFwd!, this.fwd);
    gl.uniform2f(this.u.uTan!, this.tanY * this.aspect, this.tanY);
    gl.uniform1f(this.u.uPixAng!, (2 * this.tanY) / this.fboH);
    gl.uniform2f(this.u.uShift!, this.shift[0], this.shift[1]);
    gl.uniformMatrix4fv(this.u.uViewProj!, false, this.vp);
    gl.uniform1f(this.u.uDissolve!, s.dissolve);
    gl.uniform1f(this.u.uReform!, s.reform);
    gl.uniform1f(this.u.uErode!, s.dissolve > 0 && s.reform < 1.05 ? 1 : 0);
    gl.uniform1f(this.u.uSolid!, solid ? 1 : 0);
    gl.uniform1i(this.u.uBounces!, 2);
    const out = this.cloudOut();
    const heart = this.heart();
    gl.uniform1f(this.u.uGlow!, this.reduced ? out * 0.6 : out);
    gl.uniform3fv(this.u.uGlowPos!, heart);
    // Cooling eases out: the glow lingers, then lets go.
    gl.uniform1f(this.u.uWarm!, this.warm * this.warm * (3 - 2 * this.warm));
    gl.uniform4fv(this.u['uPulse[0]']!, this.pulses);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_3D, this.carveTex);
    gl.uniform1i(this.u.uCarve!, 0);
    bindFaces(this.u);
    gl.bindVertexArray(this.quad);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // To the screen through FXAA, depth and all.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.useProgram(this.aprog);
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, this.colorTex);
    gl.uniform1i(this.au.uColor!, 6);
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_2D, this.depthTex);
    gl.uniform1i(this.au.uDepth!, 7);
    gl.uniform2f(this.au.uTexel!, 1 / this.fboW, 1 / this.fboH);
    gl.uniform1f(this.au.uSuper!, this.ssaa ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.depthFunc(gl.LESS);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    const cloud = s.dissolve > 0 && s.reform < 1.05;
    const splats = (mirror: number, halo: number) => {
      gl.useProgram(this.sprog);
      gl.uniformMatrix4fv(this.su.uViewProj!, false, this.vp);
      gl.uniform3fv(this.su.uEye!, this.eye);
      gl.uniform3fv(this.su.uFwd!, this.fwd);
      gl.uniform1f(this.su.uPixel!, pixel);
      gl.uniform1f(this.su.uDissolve!, s.dissolve);
      gl.uniform1f(this.su.uOrbit!, s.orbit);
      gl.uniform1f(this.su.uReform!, s.reform);
      gl.uniform1f(this.su.uSpread!, s.spread);
      gl.uniform1f(this.su.uLive!, this.liveSwing());
      gl.uniform1f(this.su.uLife!, this.energy * this.energy);
      gl.uniform1f(this.su.uPhase!, this.phase);
      gl.uniform3fv(this.su.uPointer!, this.pointerAt);
      gl.uniform1f(this.su.uPointerOn!, this.pointerAmount);
      gl.uniform1f(this.su.uMirror!, mirror);
      gl.uniform1f(this.su.uHalo!, halo);
      bindFaces(this.su);
      gl.bindVertexArray(this.svao);
      gl.drawArrays(gl.POINTS, 0, this.splats);
    };
    const chips = (mirror: number) => {
      gl.useProgram(this.cprog);
      gl.uniformMatrix4fv(this.cu.uViewProj!, false, this.vp);
      gl.uniform1f(this.cu.uPixel!, pixel);
      gl.uniform1f(this.cu.uMirror!, mirror);
      gl.bindVertexArray(this.cvao);
      gl.drawArrays(gl.POINTS, 0, this.live);
    };
    if (this.live) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.cbuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.chips, 0, this.live * 8);
    }
    // The floor's mirror first (the block, drawn above, hides what is behind it), then the light.
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (cloud) splats(1, 0);
    if (this.live) chips(1);
    if (cloud) splats(0, 1);
    if (cloud) splats(0, 0);
    if (this.live) chips(0);
    gl.depthMask(true);
    gl.bindVertexArray(null);
  }

  dispose() {
    const gl = this.gl;
    for (const p of [this.prog, this.sprog, this.cprog, this.aprog]) gl.deleteProgram(p);
    gl.deleteFramebuffer(this.fbo);
    for (const t of [this.colorTex, this.depthTex]) gl.deleteTexture(t);
    for (const t of [this.carveTex, this.erosionTex, this.flowTex, ...this.faces])
      gl.deleteTexture(t);
    gl.deleteBuffer(this.cbuf);
    for (const v of [this.quad, this.svao, this.cvao]) gl.deleteVertexArray(v);
  }
}
