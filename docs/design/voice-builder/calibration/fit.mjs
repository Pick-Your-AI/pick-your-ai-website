// Per-class decode fit, as LOAD_MODEL.md §7: step = (W + KV) / (B × eff) + blocks × (layerUs + moe × moeLayerUs),
// one random effect per source (log scale, ridge), held out by source and by hardware.
import { readFileSync } from 'node:fs';

if (!process.env.BENCHMARKS_DIR)
  throw new Error('Set BENCHMARKS_DIR to the research benchmark store');
const rows = JSON.parse(readFileSync(`${process.env.BENCHMARKS_DIR}/data/rows.json`, 'utf8'));
const argv = process.argv.slice(2);
const want = argv.length
  ? argv
  : [
      'amd-radeon|llamacpp',
      'amd-instinct|llamacpp',
      'intel-arc|llamacpp',
      'nvidia-datacenter|llamacpp',
      'nvidia-datacenter|vllm',
      'amd-radeon|vllm',
      'strix-halo|llamacpp',
    ];
const LAMBDA = Number(process.env.LAMBDA ?? 4);
const ENG = {
  llamacpp: { eff: 0.77, L: 66, M: 88 },
  vllm: { eff: 0.78, L: 0, M: 74 },
  ollama: { eff: 0.77, L: 66, M: 88 },
};
let PRIOR = null;
const PRIOR_SD = {
  a: Number(process.env.SDA ?? 0.15),
  L: Number(process.env.SDL ?? 60),
  M: Number(process.env.SDM ?? 60),
};

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length
    ? s.length % 2
      ? s[(s.length - 1) / 2]
      : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
    : null;
};

function prep(r) {
  const f = r.fitTerms;
  if (!f || f.blocks == null || !(r.tg > 0) || r.legacy) return null;
  if (f.place !== 'gpu' && f.place !== 'unified') return null;
  const Bgbs = f.B * (f.split === 'tensor' ? f.gpus : 1);
  return {
    y: Math.log(1 / r.tg),
    bytes: f.W + f.KV,
    B: Bgbs,
    blocks: f.blocks,
    moe: f.moe ? 1 : 0,
    src: r.source,
    hw: f.hwRaw ?? r.hardware_id,
    tg: r.tg,
  };
}
const pred = (x, th) => (x.bytes / x.B) * th.a + (x.blocks * (th.L + x.moe * th.M)) / 1e6;

function fit(data, { freeL = true, freeM = true } = {}) {
  let th = { ...PRIOR, L: freeL ? PRIOR.L : 0 };
  const u = new Map();
  for (let it = 0; it < 200; it++) {
    // Gauss-Newton on (a, L, M) in log space with source offsets fixed
    const P = ['a', ...(freeL ? ['L'] : []), ...(freeM ? ['M'] : [])];
    const n = P.length;
    const JTJ = Array.from({ length: n }, () => Array(n).fill(0));
    const JTr = Array(n).fill(0);
    for (const x of data) {
      const p = pred(x, th);
      const r = x.y - (u.get(x.src) ?? 0) - Math.log(p);
      const g = { a: x.bytes / x.B / p, L: x.blocks / 1e6 / p, M: (x.blocks * x.moe) / 1e6 / p };
      for (let i = 0; i < n; i++) {
        JTr[i] += g[P[i]] * r;
        for (let j = 0; j < n; j++) JTJ[i][j] += g[P[i]] * g[P[j]];
      }
    }
    // Gaussian prior toward the engine's all-class values (resolves bytes-vs-layers collinearity).
    for (let i = 0; i < n; i++) {
      const w = 1 / PRIOR_SD[P[i]] ** 2;
      JTJ[i][i] += w + 1e-9;
      JTr[i] += w * (PRIOR[P[i]] - th[P[i]]);
    }
    const d = solve(JTJ, JTr);
    for (let i = 0; i < n; i++) th[P[i]] = Math.max(P[i] === 'a' ? 1 : 0, th[P[i]] + 0.7 * d[i]);
    // source offsets
    const sums = new Map();
    for (const x of data) {
      const r = x.y - Math.log(pred(x, th));
      const s = sums.get(x.src) ?? [0, 0];
      s[0] += r;
      s[1] += 1;
      sums.set(x.src, s);
    }
    for (const [k, [s, c]] of sums) u.set(k, s / (c + LAMBDA));
    // Offsets average zero over sources: every source counts once for the class level.
    const mu = [...u.values()].reduce((a, b) => a + b, 0) / u.size;
    for (const k of u.keys()) u.set(k, u.get(k) - mu);
  }
  return { eff: 1 / th.a, layerUs: th.L, moeLayerUs: th.M, u };
}
function solve(A, b) {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(M[k][i]) > Math.abs(M[p][i])) p = k;
    [M[i], M[p]] = [M[p], M[i]];
    for (let k = i + 1; k < n; k++) {
      const f = M[k][i] / M[i][i];
      for (let j = i; j <= n; j++) M[k][j] -= f * M[i][j];
    }
  }
  const x = Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i][n];
    for (let j = i + 1; j < n; j++) s -= M[i][j] * x[j];
    x[i] = s / M[i][i];
  }
  return x;
}
function heldOut(data, key, opts) {
  const groups = [...new Set(data.map((x) => x[key]))];
  if (groups.length < 2) return null;
  const ratios = [];
  for (const g of groups) {
    const train = data.filter((x) => x[key] !== g);
    const th = fit(train, opts);
    const t = { a: 1 / th.eff, L: th.layerUs, M: th.moeLayerUs };
    // measured / estimated tokens per second = predicted time / measured time
    for (const x of data.filter((x) => x[key] === g)) ratios.push(pred(x, t) / Math.exp(x.y));
  }
  return {
    medianRatio: +median(ratios).toFixed(2),
    within20: +(ratios.filter((r) => r >= 0.8 && r <= 1.25).length / ratios.length).toFixed(2),
    n: ratios.length,
  };
}
for (const w of want) {
  const [cls, eng] = w.split('|');
  const e = ENG[eng];
  PRIOR = { a: 1 / e.eff, L: e.L, M: e.M };
  // Radeon is fitted on RDNA4 cards only (older generations run differently; LOAD_MODEL.md §7):
  // the class gets that filter unless HW names another.
  const RDNA4_HW = '^(rx-9\\d{3}|radeon-ai-pro-r9700)';
  const HWRE = process.env.HW
    ? new RegExp(process.env.HW)
    : cls === 'amd-radeon'
      ? new RegExp(RDNA4_HW)
      : null;
  const data = rows
    .filter(
      (r) =>
        r.fitTerms.speedClass === cls &&
        r.est_engine === eng &&
        (!HWRE || HWRE.test(r.fitTerms.hwRaw ?? '')),
    )
    .map(prep)
    .filter(Boolean);
  const srcs = [...new Set(data.map((x) => x.src))];
  const hws = [...new Set(data.map((x) => x.hw))];
  console.log(
    `\n== ${w}: ${data.length} rows, ${srcs.length} sources (${srcs.map((s) => `${s}:${data.filter((x) => x.src === s).length}`).join(', ')}), ${hws.length} hardware (${hws.join(', ')}), moe rows ${data.filter((x) => x.moe).length}`,
  );
  if (!data.length) continue;
  for (const opts of [{ freeL: true }, { freeL: false }]) {
    const th = fit(data, opts);
    const hs = heldOut(data, 'src', opts);
    const hh = heldOut(data, 'hw', opts);
    const inS = data.map(
      (x) => pred(x, { a: 1 / th.eff, L: th.layerUs, M: th.moeLayerUs }) / Math.exp(x.y),
    );
    console.log(
      `  ${opts.freeL ? 'layerUs free' : 'layerUs 0  '}: eff ${th.eff.toFixed(3)} layerUs ${th.layerUs.toFixed(0)} moeLayerUs ${th.moeLayerUs.toFixed(0)} | in-sample median ${median(inS).toFixed(2)} | heldOutBySource ${JSON.stringify(hs)} | heldOutByHardware ${JSON.stringify(hh)} | u ${[...th.u].map(([k, v]) => `${k}:${v.toFixed(2)}`).join(' ')}`,
    );
  }
}
