/*
 * The cloud's points: Gaussian splats seeded on the shell of a 3 × 4 × 2.6 m box. The shell is not
 * shown; it gives the flock its body (the shader rounds it off) and each point a place to keep its
 * colour band, its wander and its moment to leave the heart on arrival (cloud.ts).
 *
 * Coordinates: metres, y up, the shell's base at y = 0, centred on the y axis.
 */

export const SHELL_HALF = [1.5, 2, 1.3] as const;

/** Floats per splat: seed position xyz, outward normal xyz, seed. */
export const SPLAT_FLOATS = 7;

/** Deterministic PRNG (mulberry32). */
function rng(seed: number) {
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
 * Splats on the shell's four sides and top (jittered grid, `spacing` metres apart). Returns
 * interleaved floats, SPLAT_FLOATS per splat.
 */
export function generateSplats(spacing = 0.024, seed = 7): Float32Array {
  const rand = rng(seed);
  const [hx, hy, hz] = SHELL_HALF;
  const out: number[] = [];

  const face = (
    o: readonly [number, number, number],
    u: readonly [number, number, number],
    v: readonly [number, number, number],
    lu: number,
    lv: number,
    n: readonly [number, number, number],
  ) => {
    const nu = Math.round(lu / spacing);
    const nv = Math.round(lv / spacing);
    for (let i = 0; i < nu; i++)
      for (let j = 0; j < nv; j++) {
        const a = ((i + 0.5 + (rand() - 0.5) * 0.9) / nu) * lu;
        const b = ((j + 0.5 + (rand() - 0.5) * 0.9) / nv) * lv;
        out.push(
          o[0] + u[0] * a + v[0] * b,
          o[1] + u[1] * a + v[1] * b,
          o[2] + u[2] * a + v[2] * b,
          ...n,
          rand(),
        );
      }
  };
  const top = 2 * hy;
  face([-hx, 0, hz], [1, 0, 0], [0, 1, 0], 2 * hx, top, [0, 0, 1]);
  face([hx, 0, -hz], [-1, 0, 0], [0, 1, 0], 2 * hx, top, [0, 0, -1]);
  face([hx, 0, hz], [0, 0, -1], [0, 1, 0], 2 * hz, top, [1, 0, 0]);
  face([-hx, 0, -hz], [0, 0, 1], [0, 1, 0], 2 * hz, top, [-1, 0, 0]);
  face([-hx, top, hz], [1, 0, 0], [0, 0, -1], 2 * hx, 2 * hz, [0, 1, 0]);
  return new Float32Array(out);
}
