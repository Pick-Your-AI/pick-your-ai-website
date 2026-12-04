/*
 * The live hero: a polished block of Phantom White marble on a dark studio floor, and the same
 * block as a cloud of Gaussian splats. Scroll dissolves the stone into the cloud, swirls it, and
 * re-forms it (see timeline.ts); dragging across the stone chisels it.
 *
 * - The solid is ray-marched: a bevelled box, minus the chiselled volume (a 60 × 80 × 52 voxel
 *   distance field updated on the CPU around each strike), minus the eroded volume (a field the
 *   splats share, so stone and points always agree on what has broken away). Polished faces carry
 *   the marble textures and reflect a studio of softboxes; cut and broken faces are matte.
 * - The floor is dark and glossy: it reflects the block and darkens under it.
 * - The splats (splat-gen.ts) are drawn as Gaussian point sprites. Each one works out in the
 *   vertex shader when it breaks away, where the cloud takes it, and when it returns.
 * - Chisel strikes throw chips and sparks (a small CPU particle system).
 *
 * Frames are drawn on demand: on scroll, on a strike, while chips are still flying.
 */
import {
  BLOCK_HALF,
  SPLAT_FLOATS,
  bakeErosion,
  breakTime,
  generateSplats,
  returnTime,
} from './splat-gen';

type Vec3 = [number, number, number];

const B = BLOCK_HALF;
const CENTER: Vec3 = [0, B[1], 0];
const CELL = 0.05;
const RES = [
  Math.round((2 * B[0]) / CELL),
  Math.round((2 * B[1]) / CELL),
  Math.round((2 * B[2]) / CELL),
] as const;
const FIELD_RANGE = 0.3; // the field stores distances from -FIELD_RANGE to +FIELD_RANGE m
const MAX_CHIPS = 2400;

/** What the story asks the scene to show; all 0 – 1 except where noted. */
export interface SceneState {
  /** How far the block has dissolved into the cloud (0 intact, 1.05 gone). */
  dissolve: number;
  /** How far the cloud has swirled while the block is apart. */
  orbit: number;
  /** How far the block has re-formed (0 not at all, 1.05 whole again). */
  reform: number;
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
// stone keeps its scale. Cut faces inside blend the projections by their normal (the same stone).
const GLSL_MARBLE = `
uniform sampler2D uWrap, uTop;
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
vec3 stone(vec3 p, vec3 n) {
  vec3 w = pow(abs(n), vec3(6.0));
  w /= (w.x + w.y + w.z + 1e-5);
  vec3 c = texX(p) * w.x + texT(p) * w.y + texZ(p) * w.z;
  // Polished Phantom White: lift the whites to white and keep the blacks black.
  return clamp((c - 0.04) / 0.88, 0.0, 1.0);
}
`;

const VERT = `#version 300 es
in vec2 aPos;
out vec2 vNdc;
void main() { vNdc = aPos; gl_Position = vec4(aPos, 0.0, 1.0); }`;

const FRAG = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 vNdc;
out vec4 outColor;
uniform vec3 uEye, uRight, uUp, uFwd;
uniform vec2 uTan, uShift;
uniform mat4 uViewProj;
uniform sampler3D uCarve;
uniform float uDissolve, uReform, uErode, uSolid;
uniform int uBounces; // 2; a uniform so the shader compiler keeps one copy of the loop body
const float FR = ${FIELD_RANGE.toFixed(3)};
${GLSL_NOISE}
${GLSL_MARBLE}

float sdBox(vec3 p, vec3 b) { vec3 q = abs(p) - b; return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0); }
float carveField(vec3 p) {
  vec3 uv = (p - vec3(0.0, B.y, 0.0) + B) / (2.0 * B);
  // textureLod: no gradients, so the D3D compiler can keep the march a loop instead of unrolling it.
  return (textureLod(uCarve, uv, 0.0).r * 2.0 - 1.0) * FR;
}
// x: distance; y: 0 polished face, 1 broken or cut stone
vec2 map(vec3 p) {
  float box = sdBox(p - vec3(0.0, B.y, 0.0), B - 0.012) - 0.012;
  float c = carveField(p);
  // Near a cut, chisel scallops: ridged noise, sharp-edged hollows like conchoidal fracture.
  float cut = c < 0.15 ? c + 0.03 * (abs(noise(p * 6.5) * 2.0 - 1.0) - 0.5) + 0.005 * (noise(p * 24.0) - 0.5) : c;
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
  float h = broken > 0.5 ? 0.006 : 0.0015;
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
  vec3 alb = stone(p, n);
  alb = pow(alb, vec3(2.2)); // textures are sRGB-encoded bytes in a linear sampler
  if (broken > 0.5) alb = mix(alb, vec3(0.8, 0.8, 0.79), 0.12); // fresh-broken stone is a touch paler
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
  return col;
}

bool hitBox(vec3 ro, vec3 rd, out float tn, out float tf) {
  vec3 lo = vec3(-B.x, 0.0, -B.z) - 0.02, hi = vec3(B.x, 2.0 * B.y, B.z) + 0.02;
  vec3 inv = 1.0 / rd;
  vec3 t0 = (lo - ro) * inv, t1 = (hi - ro) * inv;
  vec3 a = min(t0, t1), b = max(t0, t1);
  tn = max(max(a.x, a.y), a.z);
  tf = min(min(b.x, b.y), b.z);
  return tf > max(tn, 0.0);
}
bool march(vec3 ro, vec3 rd, out vec3 p, out float kind) {
  float tn, tf;
  if (uSolid < 0.5 || !hitBox(ro, rd, tn, tf)) return false;
  float t = max(tn, 0.0);
  for (int i = 0; i < 110; i++) {
    vec2 h = map(ro + rd * t);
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
  // Two rays at most, through one march and one shade (each call site is inlined, so keep them
  // single): the eye ray, and, if it meets the floor, the floor's reflection.
  for (int bounce = 0; bounce < uBounces; bounce++) {
    vec3 p; float kind;
    if (march(ro, rd, p, kind)) {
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
    float F = 0.04 + 0.96 * pow(1.0 - clamp(-rd.y, 0.0, 1.0), 5.0);
    weight = 0.1 + 0.5 * F;
    far = smoothstep(9.0, 26.0, tf);
    ro = fp + vec3(0.0, 0.002, 0.0);
    rd = reflect(rd, vec3(0.0, 1.0, 0.0));
  }
  if (far < 1.0) col = mix(floorCol, bg, far);
  col = aces(col * 1.05);
  outColor = vec4(pow(col, vec3(1.0 / 2.2)), 1.0);
  gl_FragDepth = depth;
}`;

// Splats: every one knows its rest position; the story decides where it is now.
const SVERT = `#version 300 es
precision highp float;
in vec3 aRest;
in vec3 aNormal;
in float aSeed;
uniform mat4 uViewProj;
uniform float uPixel, uDissolve, uOrbit, uReform;
out vec3 vCol;
out float vAlpha;
${GLSL_NOISE}
${GLSL_MARBLE}
vec3 rotY(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z); }
void main() {
  vec2 er = erosion(aRest);
  float bt = er.x;
  float rt = er.y;
  float back = smoothstep(rt, rt + 0.22, uReform * 1.22);
  if (uDissolve <= bt || back > 0.999) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
  float age = uDissolve - bt;
  float e = smoothstep(0.0, 0.45, age);
  vec3 c = vec3(0.0, B.y, 0.0);
  vec3 local = aRest - c;
  vec3 out1 = normalize(local + aNormal * 0.8 + 1e-3);
  vec3 curl = vec3(noise(aRest * 1.3 + aSeed * 7.0), noise(aRest * 1.3 + 17.0), noise(aRest * 1.3 + 31.0)) - 0.5;
  // Coherent motion keeps the stone's pattern legible in the cloud: the skin peels off in sheets,
  // lifts on a slow curl, and twists round the block's axis, faster higher up.
  vec3 flow = vec3(noise(aRest * 0.6), noise(aRest * 0.6 + 17.0), noise(aRest * 0.6 + 31.0)) - 0.5;
  vec3 spread = local * (1.0 + 0.1 * e) + out1 * (0.15 + 0.35 * noise(aRest * 0.8 + 5.0)) * e
    + vec3(0.0, 0.2, 0.0) * e + flow * 0.38 * e + curl * 0.03 * e;
  float swirl = (1.1 * e + 1.6 * uOrbit) * (0.55 + 0.45 * aRest.y / (2.0 * B.y));
  vec3 cloud = c + rotY(spread, swirl);
  vec3 pos = mix(cloud, aRest, back);
  vec4 clip = uViewProj * vec4(pos, 1.0);
  gl_Position = clip;
  float size = mix(0.024, 0.05, fract(aSeed * 13.7));
  gl_PointSize = clamp(size * uPixel / clip.w, 1.0, 48.0);
  vec3 n = length(aNormal) > 0.5 ? aNormal : normalize(local / B);
  vec3 alb = pow(stone(aRest, n), vec3(3.0)) * 1.25; // more contrast: the bands must read
  // A few splats burn bright as they break: the stone giving up its light.
  float spark = step(0.9, aSeed) * (1.0 - back);
  vCol = mix(alb * 1.15, vec3(0.75, 0.92, 1.0) * 2.2, spark);
  vAlpha = mix(0.95, 0.55, e) * (0.35 + 0.65 * smoothstep(0.0, 0.06, age));
}`;
const SFRAG = `#version 300 es
precision mediump float;
in vec3 vCol;
in float vAlpha;
out vec4 outColor;
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
void main() {
  vec2 d = gl_PointCoord * 2.0 - 1.0;
  float r = dot(d, d);
  if (r > 1.0) discard;
  float a = vAlpha * exp(-r * 3.0);
  outColor = vec4(pow(aces(vCol), vec3(1.0 / 2.2)) * a, a);
}`;

// Chips and sparks from the chisel.
const CVERT = `#version 300 es
in vec4 aP;
in vec4 aC;
uniform mat4 uViewProj;
uniform float uPixel;
out vec4 vC;
void main() {
  vec4 c = uViewProj * vec4(aP.xyz, 1.0);
  gl_Position = c;
  gl_PointSize = clamp(aP.w * uPixel / c.w, 1.0, 64.0);
  vC = aC;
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
  outColor = vec4(vC.rgb * a, a);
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
  private quad: WebGLVertexArrayObject;
  private svao: WebGLVertexArrayObject;
  private cvao: WebGLVertexArrayObject;
  private cbuf: WebGLBuffer;
  private carveTex: WebGLTexture;
  private erosionTex: WebGLTexture;
  private faces: WebGLTexture[];
  private splats: number;
  private field: Uint8Array;
  private fieldDirty = true;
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
    yaw: 0.62,
    distance: 11.5,
    eyeY: 1.4,
    targetY: 2.0,
  };
  private chips = new Float32Array(MAX_CHIPS * 8); // x y z size r g b a
  private vel = new Float32Array(MAX_CHIPS * 4); // vx vy vz life
  private live = 0;
  strikes = 0;

  /** Builds the scene; the shaders compile in the background where the driver allows. */
  static async create(
    canvas: HTMLCanvasElement | OffscreenCanvas,
    textures: Promise<MarbleTextures>,
    reduced: boolean,
  ): Promise<MarbleScene> {
    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
    });
    if (!gl) throw new Error('WebGL2 unavailable');
    const progs = [compile(gl, VERT, FRAG), compile(gl, SVERT, SFRAG), compile(gl, CVERT, CFRAG)];
    // The CPU work overlaps the driver's compile and the textures' download.
    const baked = { splats: generateSplats(), erosion: bakeErosion() };
    const [faces] = await Promise.all([textures, compiled(gl, progs)]);
    const [prog, sprog, cprog] = progs.map((p) => linked(gl, p)) as [
      WebGLProgram,
      WebGLProgram,
      WebGLProgram,
    ];
    return new MarbleScene(gl, canvas, prog, sprog, cprog, faces, baked, reduced);
  }

  private constructor(
    gl: WebGL2RenderingContext,
    private canvas: HTMLCanvasElement | OffscreenCanvas,
    prog: WebGLProgram,
    sprog: WebGLProgram,
    cprog: WebGLProgram,
    textures: MarbleTextures,
    baked: { splats: Float32Array; erosion: ReturnType<typeof bakeErosion> },
    private reduced: boolean,
  ) {
    this.gl = gl;
    this.prog = prog;
    this.sprog = sprog;
    this.cprog = cprog;
    this.u = uniforms(gl, this.prog);
    this.su = uniforms(gl, this.sprog);
    this.cu = uniforms(gl, this.cprog);

    // Full-screen triangle.
    this.quad = gl.createVertexArray()!;
    gl.bindVertexArray(this.quad);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const ap = gl.getAttribLocation(this.prog, 'aPos');
    gl.enableVertexAttribArray(ap);
    gl.vertexAttribPointer(ap, 2, gl.FLOAT, false, 0, 0);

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
    this.field = new Uint8Array(RES[0] * RES[1] * RES[2]).fill(255);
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
      gl.R8,
      RES[0],
      RES[1],
      RES[2],
      0,
      gl.RED,
      gl.UNSIGNED_BYTE,
      this.field,
    );

    // The erosion fields, baked once.
    const er = baked.erosion;
    this.erosionTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, this.erosionTex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    for (const w of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R])
      gl.texParameteri(gl.TEXTURE_3D, w, gl.CLAMP_TO_EDGE);
    gl.texImage3D(
      gl.TEXTURE_3D,
      0,
      gl.RG8,
      er.size[0],
      er.size[1],
      er.size[2],
      0,
      gl.RG,
      gl.UNSIGNED_BYTE,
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
    if (changed) {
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
    return (v / 255) * 2 * FIELD_RANGE - FIELD_RANGE;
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
          const v = Math.round(
            ((Math.max(-FIELD_RANGE, Math.min(FIELD_RANGE, d)) + FIELD_RANGE) / (2 * FIELD_RANGE)) *
              255,
          );
          const k = x + y * RES[0] + z * RES[0] * RES[1];
          if (v < this.field[k]!) {
            if (this.field[k]! >= 128 && v < 128) carved++;
            this.field[k] = v;
          }
        }
    if (!carved) return false;
    this.fieldDirty = true;
    this.strikes++;
    if (!this.reduced) this.spray(p, radius);
    return true;
  }

  private spray(p: Vec3, radius: number) {
    const out = norm(add(norm(sub(p, CENTER)), norm(sub(this.eye, p)), 0.8));
    for (let i = 0; i < 110; i++) {
      const k = this.live < MAX_CHIPS ? this.live++ : Math.floor(Math.random() * MAX_CHIPS);
      const spark = Math.random() < 0.5;
      const dir = norm([
        out[0] + (Math.random() - 0.5) * 1.6,
        out[1] + Math.random() * 0.9,
        out[2] + (Math.random() - 0.5) * 1.6,
      ]);
      const speed = (spark ? 1.6 : 1.0) + Math.random() * 2;
      const o = k * 8;
      const r = Math.random() * radius * 0.6;
      this.chips.set(
        [
          p[0] + dir[0] * r,
          p[1] + dir[1] * r,
          p[2] + dir[2] * r,
          spark ? 0.026 : 0.02 + Math.random() * 0.035,
        ],
        o,
      );
      if (spark) this.chips.set([0.85, 0.95, 1.0, 1], o + 4);
      else {
        const g = Math.random() < 0.4 ? 0.06 : 0.82;
        this.chips.set([g, g, g * 0.98, 0.95], o + 4);
      }
      this.vel.set(
        [
          dir[0] * speed,
          dir[1] * speed,
          dir[2] * speed,
          spark ? 0.6 + Math.random() * 0.7 : 1.6 + Math.random(),
        ],
        k * 4,
      );
    }
  }

  /** Advance chips and sparks; true while any are still in the air or on the floor. */
  step(dt: number): boolean {
    let alive = 0;
    for (let i = 0; i < this.live; i++) {
      const v = i * 4;
      const o = i * 8;
      const life = this.vel[v + 3]! - dt;
      this.vel[v + 3] = life;
      if (life <= 0) {
        this.chips[o + 7] = 0;
        continue;
      }
      alive++;
      const spark = this.chips[o + 4]! > 0.84 && this.chips[o + 6]! > 0.99;
      this.vel[v + 1] = this.vel[v + 1]! - (spark ? 2.5 : 9.8) * dt;
      const drag = spark ? 0.97 : 0.995;
      for (let a = 0; a < 3; a++) {
        this.vel[v + a] = this.vel[v + a]! * drag;
        this.chips[o + a] = this.chips[o + a]! + this.vel[v + a]! * dt;
      }
      const floor = this.chips[o + 3]! * 0.5;
      if (this.chips[o + 1]! < floor) {
        this.chips[o + 1] = floor;
        this.vel[v] = this.vel[v]! * 0.4;
        this.vel[v + 1] = 0;
        this.vel[v + 2] = this.vel[v + 2]! * 0.4;
      }
      this.chips[o + 7] = Math.min(1, life * (spark ? 1.6 : 1.2));
    }
    if (!alive) this.live = 0;
    return alive > 0;
  }

  render() {
    const gl = this.gl;
    const s = this.state;
    gl.viewport(0, 0, this.width, this.height);
    if (this.fieldDirty) {
      gl.bindTexture(gl.TEXTURE_3D, this.carveTex);
      gl.texSubImage3D(
        gl.TEXTURE_3D,
        0,
        0,
        0,
        0,
        RES[0],
        RES[1],
        RES[2],
        gl.RED,
        gl.UNSIGNED_BYTE,
        this.field,
      );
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
    };

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.ALWAYS);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.useProgram(this.prog);
    gl.uniform3fv(this.u.uEye!, this.eye);
    gl.uniform3fv(this.u.uRight!, this.right);
    gl.uniform3fv(this.u.uUp!, this.up);
    gl.uniform3fv(this.u.uFwd!, this.fwd);
    gl.uniform2f(this.u.uTan!, this.tanY * this.aspect, this.tanY);
    gl.uniform2f(this.u.uShift!, this.shift[0], this.shift[1]);
    gl.uniformMatrix4fv(this.u.uViewProj!, false, this.vp);
    gl.uniform1f(this.u.uDissolve!, s.dissolve);
    gl.uniform1f(this.u.uReform!, s.reform);
    gl.uniform1f(this.u.uErode!, s.dissolve > 0 && s.reform < 1.05 ? 1 : 0);
    gl.uniform1f(this.u.uSolid!, solid ? 1 : 0);
    gl.uniform1i(this.u.uBounces!, 2);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_3D, this.carveTex);
    gl.uniform1i(this.u.uCarve!, 0);
    bindFaces(this.u);
    gl.bindVertexArray(this.quad);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.depthFunc(gl.LESS);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    if (s.dissolve > 0 && s.reform < 1.05) {
      gl.useProgram(this.sprog);
      gl.uniformMatrix4fv(this.su.uViewProj!, false, this.vp);
      gl.uniform1f(this.su.uPixel!, pixel);
      gl.uniform1f(this.su.uDissolve!, s.dissolve);
      gl.uniform1f(this.su.uOrbit!, s.orbit);
      gl.uniform1f(this.su.uReform!, s.reform);
      bindFaces(this.su);
      gl.bindVertexArray(this.svao);
      gl.drawArrays(gl.POINTS, 0, this.splats);
    }
    if (this.live) {
      gl.useProgram(this.cprog);
      gl.uniformMatrix4fv(this.cu.uViewProj!, false, this.vp);
      gl.uniform1f(this.cu.uPixel!, pixel);
      gl.bindVertexArray(this.cvao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.cbuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.chips, 0, this.live * 8);
      gl.drawArrays(gl.POINTS, 0, this.live);
    }
    gl.depthMask(true);
    gl.bindVertexArray(null);
  }

  dispose() {
    const gl = this.gl;
    for (const p of [this.prog, this.sprog, this.cprog]) gl.deleteProgram(p);
    for (const t of [this.carveTex, this.erosionTex, ...this.faces]) gl.deleteTexture(t);
    gl.deleteBuffer(this.cbuf);
    for (const v of [this.quad, this.svao, this.cvao]) gl.deleteVertexArray(v);
  }
}
