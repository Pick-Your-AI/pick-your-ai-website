/*
 * The block as a point cloud: Gaussian splats sampled on its faces and through its volume. They are
 * the stone the scroll story dissolves and re-forms, and the shader works out each one's colour (from
 * the marble textures) and its moment to break away (from the same field that erodes the solid), so
 * the points and the stone always agree.
 *
 * Coordinates: metres, y up, the floor at y = 0. The block is 3 × 4 × 2.6 m, centred on the y axis.
 */

export const BLOCK_HALF = [1.5, 2, 1.3] as const;

/** Floats per splat: rest position xyz, outward normal xyz (zero inside the stone), seed. */
export const SPLAT_FLOATS = 7;

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Splats on the five visible faces (jittered grid, `surface` metres apart) and, if `volume` > 0,
 * inside the stone (`volume` metres apart). Returns interleaved floats, SPLAT_FLOATS per splat.
 */
export function generateSplats(surface = 0.024, volume = 0, seed = 7): Float32Array {
  const rand = rng(seed);
  const [hx, hy, hz] = BLOCK_HALF;
  const out: number[] = [];
  const push = (x: number, y: number, z: number, nx: number, ny: number, nz: number) =>
    out.push(x, y, z, nx, ny, nz, rand());

  const face = (
    o: readonly [number, number, number],
    u: readonly [number, number, number],
    v: readonly [number, number, number],
    lu: number,
    lv: number,
    n: readonly [number, number, number],
  ) => {
    const nu = Math.round(lu / surface);
    const nv = Math.round(lv / surface);
    for (let i = 0; i < nu; i++)
      for (let j = 0; j < nv; j++) {
        const a = ((i + 0.5 + (rand() - 0.5) * 0.9) / nu) * lu;
        const b = ((j + 0.5 + (rand() - 0.5) * 0.9) / nv) * lv;
        push(
          o[0] + u[0] * a + v[0] * b,
          o[1] + u[1] * a + v[1] * b,
          o[2] + u[2] * a + v[2] * b,
          ...n,
        );
      }
  };
  const top = 2 * hy;
  face([-hx, 0, hz], [1, 0, 0], [0, 1, 0], 2 * hx, top, [0, 0, 1]);
  face([hx, 0, -hz], [-1, 0, 0], [0, 1, 0], 2 * hx, top, [0, 0, -1]);
  face([hx, 0, hz], [0, 0, -1], [0, 1, 0], 2 * hz, top, [1, 0, 0]);
  face([-hx, 0, -hz], [0, 0, 1], [0, 1, 0], 2 * hz, top, [-1, 0, 0]);
  face([-hx, top, hz], [1, 0, 0], [0, 0, -1], 2 * hx, 2 * hz, [0, 1, 0]);

  if (volume <= 0) return new Float32Array(out);
  const nx = Math.round((2 * hx) / volume);
  const ny = Math.round(top / volume);
  const nz = Math.round((2 * hz) / volume);
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++)
      for (let k = 0; k < nz; k++)
        push(
          ((i + rand()) / nx) * 2 * hx - hx,
          ((j + rand()) / ny) * top,
          ((k + rand()) / nz) * 2 * hz - hz,
          0,
          0,
          0,
        );
  return new Float32Array(out);
}

// -- the erosion fields (baked for the shaders by bakeErosion) -------------------------------------
// Value noise on an integer lattice: a 256-entry permutation and 256 random values, hashed per
// corner. Fast enough to bake the whole block at start-up in a few tens of milliseconds.
const PERM = new Uint8Array(512);
const VALUES = new Float32Array(256);
{
  const r = rng(1234);
  const p = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const k = Math.floor(r() * (i + 1));
    [p[i], p[k]] = [p[k]!, p[i]!];
  }
  for (let i = 0; i < 512; i++) PERM[i] = p[i & 255]!;
  for (let i = 0; i < 256; i++) VALUES[i] = r();
}
const lattice = (x: number, y: number, z: number) =>
  VALUES[PERM[PERM[PERM[x & 255]! + (y & 255)]! + (z & 255)]!]!;
function noise(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  let fx = x - ix;
  let fy = y - iy;
  let fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  fz = fz * fz * (3 - 2 * fz);
  const a = lattice(ix, iy, iz) + (lattice(ix + 1, iy, iz) - lattice(ix, iy, iz)) * fx;
  const b = lattice(ix, iy + 1, iz) + (lattice(ix + 1, iy + 1, iz) - lattice(ix, iy + 1, iz)) * fx;
  const c = lattice(ix, iy, iz + 1) + (lattice(ix + 1, iy, iz + 1) - lattice(ix, iy, iz + 1)) * fx;
  const d =
    lattice(ix, iy + 1, iz + 1) +
    (lattice(ix + 1, iy + 1, iz + 1) - lattice(ix, iy + 1, iz + 1)) * fx;
  const e = a + (b - a) * fy;
  const f = c + (d - c) * fy;
  return e + (f - e) * fz;
}
export function fbm(x: number, y: number, z: number): number {
  let a = 0.5;
  let s = 0;
  for (let i = 0; i < 4; i++) {
    s += a * noise(x, y, z);
    x = x * 2.03 + 3.1;
    y = y * 2.03 + 3.1;
    z = z * 2.03 + 3.1;
    a *= 0.5;
  }
  return s;
}

/**
 * When the point breaks away as the block dissolves (0 first, 1 last): top first, the front made
 * ragged by FBM. And when it returns as the block re-forms: bottom first, nearly level, so the
 * block rises out of the floor with a clean top while its points land.
 */
export function breakTime(x: number, y: number, z: number): number {
  const n = Math.min(1, Math.max(0, (fbm(x * 0.7, y * 0.7, z * 0.7) - 0.3) / 0.4));
  return Math.min(1, 0.55 * n + 0.45 * (1 - y / 4));
}
export function returnTime(x: number, y: number, z: number): number {
  const n = Math.min(1, Math.max(0, (fbm(x * 0.9 + 11, y * 0.9 + 5, z * 0.9 + 2) - 0.3) / 0.4));
  return Math.min(1, 0.04 * n + 0.96 * (y / 4));
}

/**
 * breakTime and returnTime over the block, baked into an RG8 grid (one voxel every `cell` metres,
 * sampled at voxel centres, x fastest) for the shaders to look up.
 */
/**
 * bakeErosion in slices, yielding between them (about every `budgetMs`), so a worker that is also
 * drawing (the opening cloud) keeps its frames while the stone is prepared.
 */
export async function bakeErosionSliced(
  cell = 0.04,
  budgetMs = 6,
): Promise<{ size: [number, number, number]; data: Float32Array }> {
  const [hx, hy, hz] = BLOCK_HALF;
  const size: [number, number, number] = [
    Math.round((2 * hx) / cell),
    Math.round((2 * hy) / cell),
    Math.round((2 * hz) / cell),
  ];
  const data = new Float32Array(size[0] * size[1] * size[2] * 2);
  let o = 0;
  let t0 = performance.now();
  for (let k = 0; k < size[2]; k++) {
    for (let j = 0; j < size[1]; j++)
      for (let i = 0; i < size[0]; i++) {
        const x = ((i + 0.5) / size[0]) * 2 * hx - hx;
        const y = ((j + 0.5) / size[1]) * 2 * hy;
        const z = ((k + 0.5) / size[2]) * 2 * hz - hz;
        data[o++] = breakTime(x, y, z);
        data[o++] = returnTime(x, y, z);
      }
    if (performance.now() - t0 > budgetMs) {
      await new Promise((r) => setTimeout(r, 0));
      t0 = performance.now();
    }
  }
  return { size, data };
}

export function bakeErosion(cell = 0.04): { size: [number, number, number]; data: Float32Array } {
  const [hx, hy, hz] = BLOCK_HALF;
  const size: [number, number, number] = [
    Math.round((2 * hx) / cell),
    Math.round((2 * hy) / cell),
    Math.round((2 * hz) / cell),
  ];
  // Floats (stored as half floats on the GPU): 8-bit times put 1-2 px steps in the moving edge.
  const data = new Float32Array(size[0] * size[1] * size[2] * 2);
  let o = 0;
  for (let k = 0; k < size[2]; k++)
    for (let j = 0; j < size[1]; j++)
      for (let i = 0; i < size[0]; i++) {
        const x = ((i + 0.5) / size[0]) * 2 * hx - hx;
        const y = ((j + 0.5) / size[1]) * 2 * hy;
        const z = ((k + 0.5) / size[2]) * 2 * hz - hz;
        data[o++] = breakTime(x, y, z);
        data[o++] = returnTime(x, y, z);
      }
  return { size, data };
}
