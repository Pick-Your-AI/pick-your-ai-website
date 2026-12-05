/*
 * The live hero: a cloud of mint light. About 91,000 Gaussian points move as one flock, carried by
 * a slow fractal Brownian motion (fBm) field, coloured from deep teal through mint and aqua to cool
 * white in bands that drift with the same field. Scroll blows the cloud wide, takes it apart into
 * seven layers and puts it back together (see timeline.ts); the pointer parts it.
 *
 * - The points (splat-gen.ts) are drawn as Gaussian point sprites. Each one works out its place in
 *   the vertex shader from the story's state, with no simulation state: a scroll position always
 *   comes to rest on the same cloud, forwards or backwards.
 * - A sparse second pass draws soft halos for the glow; a full-screen pass draws the dark studio
 *   behind, with the air round the cloud's heart lit a little.
 * - On arrival the points burst out of a seed of light at the heart (`burst`).
 *
 * Frames are drawn on demand: on scroll, while the flock coasts to rest after the last scroll or
 * touch (COAST), and at a capped rate while the flow runs (not paused, on screen, motion allowed).
 */
import { SHELL_HALF, SPLAT_FLOATS, generateSplats } from './splat-gen';

type Vec3 = [number, number, number];

const B = SHELL_HALF;
/** The flow's noise: cells per side of its tiling 3D texture. */
const FLOW_CELLS = 32;
/**
 * After the last scroll or touch the flock coasts to rest (WCAG 2.2.2): its drive decays with this
 * time constant, and the scene stops drawing when drive and energy are both below REST (~3 s).
 */
const COAST = 0.6;
const REST = 0.05;

/** The flock's heart, as flockCentre in the shaders (for the light it casts and the pointer). */
function flockCentre(orbit: number, live: number): Vec3 {
  const T = orbit * 2.4 + 0.6 + live;
  return [
    0.35 * Math.sin(T * 0.47),
    B[1] + 0.25 + 0.25 * Math.sin(T * 0.61 + 0.8),
    0.3 * Math.sin(T * 0.39 + 2.0),
  ];
}

/** What the story asks the scene to show; all 0 – 1 except the camera. */
export interface SceneState {
  /** Arrival: 0 a seed of light at the heart, 1 the cloud is out. 1 throughout the story. */
  burst: number;
  /** How far the cloud has blown wide ("There's a lot of AI"). */
  spread: number;
  /** How far the flock has swirled: its phase, keyed to scroll. */
  orbit: number;
  /** How far the points have sorted into seven layers ("We take it apart"). */
  layers: number;
  /** How far the layers have come back together into the cloud ("You put it back together"). */
  gather: number;
  /** Camera: angle round the cloud (radians), distance (m), eye and target heights (m). */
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

// The flow: a 3D warp by fractal Brownian motion (three octaves, each twice as fine and half as
// strong) that drifts with uFlow. It moves the points and the colour bands they carry. A texture
// rather than computed noise: three lookups, and a shader the driver compiles quickly.
const GLSL_FLOW = `
uniform float uFlow;
// Tiling 3D value noise (FLOW_CELLS per side, three channels), the fBm's octaves.
uniform highp sampler3D uFlowNoise;
vec3 flowWarp(vec3 p) {
  vec3 q = (p * 0.7 + vec3(0.6, 1.0, -0.4) * uFlow) / ${FLOW_CELLS.toFixed(1)};
  vec3 w = textureLod(uFlowNoise, q, 0.0).rgb * 0.5
    + textureLod(uFlowNoise, q * 2.03 + 0.37, 0.0).rgb * 0.25
    + textureLod(uFlowNoise, q * 4.11 + 0.71, 0.0).rgb * 0.125;
  return w / 0.875 - 0.5;
}
`;

// The light: the brand's mint, from deep teal to cool white (linear RGB), and the flock's clock and
// heart (flockCentre in TypeScript mirrors flockCentre here).
const GLSL_LIGHT = `
const vec3 B = vec3(${B[0].toFixed(3)}, ${B[1].toFixed(3)}, ${B[2].toFixed(3)});
const vec3 WHITE = vec3(0.82, 1.0, 0.94);
const vec3 AQUA = vec3(0.4, 1.0, 0.78);
const vec3 MINT = vec3(0.14, 0.78, 0.51);
const vec3 TEAL = vec3(0.05, 0.62, 0.45);
const vec3 SPARK = vec3(0.7, 1.0, 0.92);
const vec3 DEEP = vec3(0.02, 0.32, 0.27);
// The flock's phase: scroll is its clock (so a scroll position always shows the same cloud at
// rest), plus a live swing that only exists while someone is scrolling or reaching in.
float flockTime(float orbit, float live) { return orbit * 2.4 + 0.6 + live; }
vec3 flockCentre(float T) {
  return vec3(0.35 * sin(T * 0.47), B.y + 0.25 + 0.25 * sin(T * 0.61 + 0.8), 0.3 * sin(T * 0.39 + 2.0));
}
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
`;

const VERT = `#version 300 es
layout(location = 0) in vec2 aPos;
out vec2 vNdc;
void main() { vNdc = aPos; gl_Position = vec4(aPos, 0.0, 1.0); }`;

// The studio behind the cloud: dark, darker towards the top and the edges, and the air round the
// cloud's heart lit a little by it.
const FRAG = `#version 300 es
precision highp float;
in vec2 vNdc;
out vec4 outColor;
uniform vec3 uEye, uRight, uUp, uFwd;
uniform vec2 uTan, uShift;
// How much of the cloud is out (0 – 1), and where its heart is.
uniform float uGlow;
uniform vec3 uGlowPos;
${GLSL_LIGHT}
void main() {
  vec2 ndc = vNdc - uShift;
  vec3 rd = normalize(uFwd + ndc.x * uTan.x * uRight + ndc.y * uTan.y * uUp);
  vec3 col = mix(vec3(0.020, 0.021, 0.024), vec3(0.008, 0.008, 0.010), smoothstep(-0.2, 0.6, rd.y));
  col += vec3(0.018, 0.018, 0.02) * exp(-dot(ndc + uShift * 0.6, ndc + uShift * 0.6) * 1.2);
  vec3 toG = uGlowPos - uEye;
  vec3 miss = toG - rd * max(dot(toG, rd), 0.0);
  col += mix(TEAL, AQUA, 0.6) * uGlow * 0.05 * exp(-dot(miss, miss) * 0.45);
  outColor = vec4(pow(aces(col * 1.05), vec3(1.0 / 2.2)), 1.0);
}`;

// The points: every one knows its seed position; the story decides where it is now. One program
// draws them two ways: as soft halos of light (uHalo), and as points.
const SVERT = `#version 300 es
precision highp float;
in vec3 aRest;
in vec3 aNormal;
in float aSeed;
uniform mat4 uViewProj;
uniform vec3 uFwd;
uniform float uPixel, uBurst, uSpread, uOrbit, uLayers, uGather;
// Life: the flock's live swing, how alive it is now (0 at rest), and a clock for sparks' twinkle.
uniform float uLive, uLife, uPhase;
uniform vec3 uPointer;
uniform float uPointerOn, uHalo;
// Where the copy sits, in normalised device coordinates: points over it dim, so it stays legible.
// xy the direction towards the copy, z where dimming starts along it, w where it is full.
uniform vec4 uCopy;
out vec3 vCol;
out float vAlpha;
out float vCover;
${GLSL_NOISE}
${GLSL_FLOW}
${GLSL_LIGHT}
vec3 rotY(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(c * v.x + s * v.z, v.y, -s * v.x + c * v.z); }
void hide() { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vCol = vec3(0.0); vAlpha = 0.0; vCover = 0.0; }
void main() {
  if (uHalo > 0.5 && fract(aSeed * 7.13) > 0.12) { hide(); return; }
  // Arrival: each point leaves the seed of light at its own moment, the top first, ragged.
  float age = max(uBurst * 1.55 - (0.55 * fract(aSeed * 7.31 + 0.13) + 0.45 * (1.0 - aRest.y / (2.0 * B.y))), 0.0);
  float e0 = smoothstep(0.0, 0.45, age);
  vec3 local = aRest - vec3(0.0, B.y, 0.0);
  vec3 out1 = normalize(local + aNormal * 0.8 + 1e-3);
  vec3 curl = vec3(noise(aRest * 1.3 + aSeed * 7.0), noise(aRest * 1.3 + 17.0), noise(aRest * 1.3 + 31.0)) - 0.5;
  // The shell lifts off on a slow curl...
  vec3 flow = vec3(noise(aRest * 0.6), noise(aRest * 0.6 + 17.0), noise(aRest * 0.6 + 31.0)) - 0.5;
  vec3 q = local * 1.1 + out1 * (0.15 + 0.35 * noise(aRest * 0.8 + 5.0)) + vec3(0.0, 0.2, 0.0) + flow * 0.38 + curl * 0.03;
  // ...and moves like a murmuration: one body that stretches along a turning axis, folds, and
  // carries waves of density through itself, every point wandering a little on its own.
  float T = flockTime(uOrbit, uLive);
  vec3 ax = normalize(vec3(cos(T * 0.53), 0.35 * sin(T * 0.71), sin(T * 0.53)));
  // Round the shell off into a body first: a flock has no corners.
  q = mix(q, normalize(q + 1e-4) * (0.55 + 0.55 * length(q)), 0.45);
  // Low in the body the flock gathers in rather than fanning out into flat wings.
  float base = mix(0.35, 1.0, smoothstep(0.0, 1.6, aRest.y));
  q += ax * dot(q, ax) * (0.42 * sin(T * 0.9) + 0.15) * base;
  q = rotY(q, q.y * 0.85 * sin(T * 0.62 + 1.3) * base);
  vec3 wd = normalize(vec3(sin(T * 0.31 + 0.4), 0.45, cos(T * 0.31 + 0.4)));
  float ph = dot(q, wd) * 2.4 - T * 2.4;
  q += wd * 0.28 * sin(ph);
  q += (vec3(noise(aRest * 2.1 + T * 0.8), noise(aRest * 2.1 + 17.0 + T * 0.8), noise(aRest * 2.1 + 31.0 + T * 0.8)) - 0.5) * 0.2;
  float swirl = (1.1 + 1.6 * uOrbit) * (0.55 + 0.45 * aRest.y / (2.0 * B.y));
  vec3 heart = flockCentre(T);
  vec3 body = rotY(q, swirl);
  // Its lower edge frays.
  body.xz += (vec2(noise(aRest * 5.0 + 11.0), noise(aRest * 5.0 + 23.0)) - 0.5) * 0.3 * (1.0 - base);

  // Each point moves on its own schedule within a shared one, so the cloud streams, not slides.
  float lag = fract(aSeed * 23.7) * 0.35;
  float wide = smoothstep(lag, lag + 0.65, uSpread);
  float sorted = smoothstep(lag, lag + 0.65, uLayers);
  float home = smoothstep(lag, lag + 0.65, uGather);
  // Blown wide: out along its own line from the heart, scattered.
  vec3 p = body * (1.0 + 0.75 * wide) + curl * 1.6 * wide;
  // Taken apart: seven layers, one above the other, each a flattened slice of the flock turning
  // at its own pace.
  float k = floor(fract(aSeed * 91.7) * 7.0) - 3.0;
  vec3 slice = rotY(vec3(body.x, 0.0, body.z) * 1.05, uOrbit * (0.5 + 0.18 * k) + k * 0.9);
  slice.y = k * 0.62 + body.y * 0.05;
  p = mix(p, slice, sorted);
  // Put back together: home to its place in the flock.
  p = mix(p, body, home);
  float apart = sorted * (1.0 - home);
  vec3 cloud = heart + p;
  // The fBm carries the cloud: a slow drift, also while nothing else moves (less across the
  // layers, so they stay distinct).
  cloud += flowWarp(cloud * 0.6 + vec3(0.0, uFlow * 3.0, 0.0)) * 0.36 * (1.0 - 0.6 * apart);
  // A hand in the flock: along the pointer's line of sight the points part round it and curl
  // past it (measured across the view, so the near and far sides of the cloud both open), and
  // brighten.
  vec3 dp = cloud - uPointer;
  dp -= uFwd * dot(dp, uFwd);
  // A flock parts unevenly: each point has its own reach and its own push.
  float reach = 0.12 + 0.3 * noise(aRest * 4.0 + 3.0);
  float touch = uPointerOn * exp(-dot(dp, dp) / reach);
  float ragged = 0.5 + noise(aRest * 3.0 + T * 0.5);
  cloud += (dp * 0.6 * ragged + cross(uFwd, dp) * 1.6 + uFwd * 0.25 * (ragged - 1.0)) * touch;
  // Arrival: out of a ball of light at the heart, on a spiral.
  vec3 seedAt = normalize(local + 1e-4) * 0.16 * (0.3 + 0.7 * fract(aSeed * 3.3));
  vec3 pos = heart + seedAt * (1.0 - e0) + rotY(cloud - heart, (1.0 - e0) * 1.2) * e0;

  // Colour: bands like veins in stone, drawn by the same flow (so they drift with it), lit from
  // inside. Between the bands the points glow mint turning aqua; in them, deep teal. A point is
  // white as it leaves the heart and as light ripples through the flock.
  vec3 w = flowWarp(aRest * 0.8 + 3.1);
  float lum = smoothstep(0.012, 0.045, abs(w.x + 0.6 * w.y));
  float kindled = smoothstep(0.0, 0.12, age); // colour catches fast; shape takes longer
  float shimmer = 0.5 + 0.5 * cos(ph);
  float g = clamp(0.5 * lum + 0.7 * shimmer * e0 - 0.1, 0.0, 1.0);
  vec3 lit = mix(DEEP, TEAL, smoothstep(0.0, 0.4, g));
  lit = mix(lit, MINT, smoothstep(0.35, 0.7, g));
  // The crests vary a little from point to point, mint to aqua, like light through glass.
  lit = mix(lit, AQUA * vec3(1.0, 1.0, 0.85 + 0.3 * fract(aSeed * 5.1)), smoothstep(0.65, 1.0, g));
  // Kept below the tone curve's shoulder, where the hue holds.
  lit *= 0.6 + 0.35 * g;
  float heat = exp(-age * 6.0) + touch * 0.5;
  // Before it leaves, a point is part of the seed: aqua light, never grey.
  vec3 col = mix(AQUA * (0.9 + 0.4 * lum), lit, kindled) + mix(AQUA, WHITE, 0.35) * heat * 1.4;
  // A few points are sparks, pale aqua and white, each twinkling at its own pace.
  float tw = 0.8 + 0.2 * uLife * sin(uPhase * (2.0 + 3.0 * fract(aSeed * 31.0)) + aSeed * 40.0);
  if (aSeed > 0.97) col = (fract(aSeed * 57.0) < 0.35 ? SPARK * 2.4 : WHITE * 3.0) * tw * (0.4 + 0.6 * e0);
  // Bright points are opaque specks of aqua; the dim ones thin veils of teal.
  float alpha = mix(0.95, mix(0.3, 0.95, g), e0 * kindled) * (0.35 + 0.65 * smoothstep(0.0, 0.06, age));
  // Glowing points add light more than they hide what is behind: mostly over, a little added.
  float cover = mix(1.0, 0.75, e0);

  float size = mix(0.024, 0.05, fract(aSeed * 13.7));
  if (uHalo > 0.5) {
    size *= 6.0;
    col = lit * (0.6 + heat);
    alpha = 0.025 * e0;
    cover = 0.0;
  }
  vec4 clip = uViewProj * vec4(pos, 1.0);
  alpha *= 1.0 - 0.92 * smoothstep(uCopy.z, uCopy.w, dot(clip.xy / clip.w, uCopy.xy));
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
 * happens off the main thread, so the page stays responsive while the shaders compile.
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

export class CloudScene {
  private gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private sprog: WebGLProgram;
  private u: Record<string, WebGLUniformLocation | null>;
  private su: Record<string, WebGLUniformLocation | null>;
  private quad: WebGLVertexArrayObject;
  private svao: WebGLVertexArrayObject;
  private flowTex: WebGLTexture;
  private splats: number;
  private software: boolean;
  private stateDirty = false;
  private eye: Vec3 = [0, 0, 0];
  private right: Vec3 = [1, 0, 0];
  private up: Vec3 = [0, 1, 0];
  private fwd: Vec3 = [0, 0, -1];
  private tanY = Math.tan((30 * Math.PI) / 360);
  private aspect = 1;
  private shift: [number, number] = [0, 0];
  private copy: [number, number, number, number] = [-1, 0, 0, 0.4];
  private vp = new Float32Array(16);
  private width = 1;
  private height = 1;
  private state: SceneState = {
    burst: 1,
    spread: 0,
    orbit: 0,
    layers: 0,
    gather: 0,
    yaw: 0.62,
    distance: 15.0,
    eyeY: 1.85,
    targetY: 2.4,
  };
  // The flow: a clock that runs while flow is on (not paused, on screen, motion allowed).
  private flowOn = false;
  private flowTime = 0;
  // Life. Scrolling or reaching into the cloud drives it; the drive decays (COAST) and the flock's
  // energy follows it smoothly, swinging the flock round its scroll-keyed shape and back to rest.
  private drive = 0;
  private energy = 0;
  private phase = 0;
  private pointerTarget: Vec3 = [0, 0, 0];
  private pointerAt: Vec3 = [0, 0, 0];
  private pointerOn = false;
  private pointerAmount = 0;

  /** Builds the scene; the shaders compile in the background where the driver allows. */
  static async create(
    canvas: HTMLCanvasElement | OffscreenCanvas,
    reduced: boolean,
  ): Promise<CloudScene> {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false });
    if (!gl) throw new Error('WebGL2 unavailable');
    const progs = [compile(gl, VERT, FRAG), compile(gl, SVERT, SFRAG)];
    // The CPU work overlaps the driver's compile.
    const splats = generateSplats();
    await compiled(gl, progs);
    const [prog, sprog] = progs.map((p) => linked(gl, p)) as [WebGLProgram, WebGLProgram];
    return new CloudScene(gl, canvas, prog, sprog, splats, reduced);
  }

  private constructor(
    gl: WebGL2RenderingContext,
    private canvas: HTMLCanvasElement | OffscreenCanvas,
    prog: WebGLProgram,
    sprog: WebGLProgram,
    data: Float32Array,
    private reduced: boolean,
  ) {
    this.gl = gl;
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
    this.software = /swiftshader|llvmpipe|software|basic render/i.test(renderer);
    this.prog = prog;
    this.sprog = sprog;
    this.u = uniforms(gl, prog);
    this.su = uniforms(gl, sprog);

    // Full-screen triangle.
    this.quad = gl.createVertexArray()!;
    gl.bindVertexArray(this.quad);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); // aPos, at location 0
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    // The points.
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
    gl.bindVertexArray(null);

    // The flow's noise: random values (a fixed seed, so every visit flows alike), tiling, linear.
    const noise = new Uint8Array(FLOW_CELLS ** 3 * 4);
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
    this.updateCamera();
  }

  /** Set the story's state; returns true if it changed (and a frame is needed). */
  setState(next: SceneState): boolean {
    const s = this.state;
    const changed = (Object.keys(next) as (keyof SceneState)[]).some(
      (k) => Math.abs(next[k] - s[k]) > 1e-5,
    );
    if (!changed) return false;
    // Real movement drives the flock; the scroll's last tiny catch-up steps do not.
    const moved =
      Math.abs(next.spread - s.spread) +
      Math.abs(next.orbit - s.orbit) +
      Math.abs(next.layers - s.layers) +
      Math.abs(next.gather - s.gather);
    if (!this.reduced && moved > 1e-3) this.drive = 1;
    this.stateDirty = true;
    this.state = { ...next };
    this.updateCamera();
    return true;
  }

  /**
   * Frame the cloud for the viewport: on wide screens it floats right of centre (copy on the left),
   * on upright screens high in the frame (copy below), with the lens widened to fit.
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
    // Where the copy sits (as landing.css lays it out): below on upright and narrow screens, else
    // on the left.
    this.copy = portrait || cssW <= 760 ? [0, -1, 0.05, 0.3] : [-1, 0, -0.1, 0.25];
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

  /** How much of the cloud is out of its seed (0 – 1). */
  private cloudOut(): number {
    const t = Math.min(1, this.state.burst / 0.6);
    return t * t * (3 - 2 * t);
  }
  /** The flock's live swing round its scroll-keyed shape: 0 at rest. */
  private liveSwing(): number {
    // Squared: the swing fades smoothly to nothing well before the loop stops at REST.
    return this.energy * this.energy * 0.8 * Math.sin(this.phase);
  }

  /** The cloud flows (true) or holds still. Never under reduced motion. */
  setFlow(on: boolean) {
    this.flowOn = on && !this.reduced;
  }
  /** Is the cloud flowing (so frames are needed, at a gentle rate)? */
  get flowing(): boolean {
    return this.flowOn;
  }
  /**
   * Milliseconds between frames while only the flow runs: 30 a second on a GPU; 8 a second where
   * WebGL is emulated on the CPU (SwiftShader, llvmpipe), so the flow does not starve the page.
   */
  get flowInterval(): number {
    return this.software ? 125 : 31;
  }

  /** Reduced motion switched on or off mid-visit: on, everything alive stops at once. */
  setReduced(reduced: boolean) {
    this.reduced = reduced;
    if (!reduced) return;
    this.flowOn = false;
    this.drive = this.energy = this.pointerAmount = 0;
    this.pointerOn = false;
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
    const heart = flockCentre(this.state.orbit, this.liveSwing());
    const t = dot(sub(heart, this.eye), this.fwd) / Math.max(1e-3, dot(rd, this.fwd));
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

  /**
   * Advance the flock and the pointer by `dt` seconds of real time (so everything comes to rest on
   * time however slow the frames); true while anything is still moving (then another frame is
   * needed).
   */
  step(dt: number): boolean {
    if (this.flowOn) this.flowTime += dt;
    if (this.reduced) return false;
    let busy = false;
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
    return busy;
  }

  render() {
    const gl = this.gl;
    const s = this.state;
    gl.viewport(0, 0, this.width, this.height);
    const heart = flockCentre(s.orbit, this.liveSwing());
    const out = this.cloudOut();

    gl.disable(gl.BLEND);
    gl.useProgram(this.prog);
    gl.uniform3fv(this.u.uEye!, this.eye);
    gl.uniform3fv(this.u.uRight!, this.right);
    gl.uniform3fv(this.u.uUp!, this.up);
    gl.uniform3fv(this.u.uFwd!, this.fwd);
    gl.uniform2f(this.u.uTan!, this.tanY * this.aspect, this.tanY);
    gl.uniform2f(this.u.uShift!, this.shift[0], this.shift[1]);
    gl.uniform1f(this.u.uGlow!, this.reduced ? out * 0.6 : out);
    gl.uniform3fv(this.u.uGlowPos!, heart);
    gl.bindVertexArray(this.quad);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // The light: halos first, then the points over them.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.sprog);
    const su = this.su;
    gl.uniformMatrix4fv(su.uViewProj!, false, this.vp);
    gl.uniform3fv(su.uFwd!, this.fwd);
    gl.uniform1f(su.uPixel!, this.height / (2 * this.tanY));
    gl.uniform1f(su.uBurst!, s.burst);
    gl.uniform1f(su.uSpread!, s.spread);
    gl.uniform1f(su.uOrbit!, s.orbit);
    gl.uniform1f(su.uLayers!, s.layers);
    gl.uniform1f(su.uGather!, s.gather);
    gl.uniform1f(su.uLive!, this.liveSwing());
    gl.uniform1f(su.uLife!, this.energy * this.energy);
    gl.uniform1f(su.uPhase!, this.phase);
    gl.uniform3fv(su.uPointer!, this.pointerAt);
    gl.uniform1f(su.uPointerOn!, this.pointerAmount);
    gl.uniform4fv(su.uCopy!, this.copy);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_3D, this.flowTex);
    gl.uniform1i(su.uFlowNoise!, 0);
    // Slow: the warp field drifts about 4 cm a second.
    gl.uniform1f(su.uFlow!, this.flowTime * 0.06);
    gl.bindVertexArray(this.svao);
    gl.uniform1f(su.uHalo!, 1);
    gl.drawArrays(gl.POINTS, 0, this.splats);
    gl.uniform1f(su.uHalo!, 0);
    gl.drawArrays(gl.POINTS, 0, this.splats);
    gl.bindVertexArray(null);
  }

  dispose() {
    const gl = this.gl;
    for (const p of [this.prog, this.sprog]) gl.deleteProgram(p);
    gl.deleteTexture(this.flowTex);
    for (const v of [this.quad, this.svao]) gl.deleteVertexArray(v);
  }
}
