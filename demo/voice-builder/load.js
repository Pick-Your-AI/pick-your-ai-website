// Multi-model load model: several models served at once from one machine (or N identical
// machines), each with its own users, request sizes and think time. Pure: catalog facts in,
// estimates out. Formulas, sources and calibration: docs/design/voice-builder/LOAD_MODEL.md.
//
// Per served model (deployments of the same model, version and engine share one loaded copy):
// - Users → active streams: a user is busy with probability S ÷ (Z + S) (S service time, Z think
//   time), so streams are binomial. S depends on speed and speed on streams: a fixed point.
// - Decode: models take turns; a round lasts the sum of every active model's step time
//   (estimator.js decodeRate: weights + KV read by placement, links, compute cap), stretched by
//   the share of time spent reading prompts (estimator.js prefillSeconds); every stream the
//   engine serves gains one token per round, and streams beyond its slots wait (a request's time
//   stretches by active ÷ served streams).
// - Memory: weights + overhead + KV as the engine allocates it (slots, reserved pool, dynamic);
//   engines that swap models in on demand unload the ones that do not fit.
import catalog from './catalog.json' with { type: 'json' };
import { artifactKey, maxCountOf, powerOf } from './capacity.js';
import {
  decodeRate,
  defaultArtifact,
  defaultContextOf,
  formatOf,
  gpuShare,
  kvCacheGb,
  kvOptionOf,
  machineOf,
  prefillSeconds,
  runs,
} from './estimator.js';

const A = catalog.assumptions;
const MODELS = new Map(catalog.models.map((m) => [m.id, m]));
const HARDWARE = new Map(catalog.hardware.map((h) => [h.id, h]));
const ENGINE = new Map((catalog.engines ?? []).map((e) => [e.id, e]));
/** Usage profiles (catalog `usageProfiles`): request sizes, think time, prefix-cache share. */
export const PROFILES = new Map((catalog.usageProfiles ?? []).map((p) => [p.id, p]));

// ---------------------------------------------------------------------------------------------
// Distributions. A count distribution is { lo, pmf } with pmf[k] = P(X = lo + k); a value
// distribution is an array of [value, probability] sorted by value.

const LANCZOS = [
  0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6,
  1.5056327351493116e-7,
];
function lgamma(x) {
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lgamma(1 - x);
  const y = x - 1;
  let a = LANCZOS[0];
  for (let i = 1; i < 9; i++) a += LANCZOS[i] / (y + i);
  const t = y + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (y + 0.5) * Math.log(t) - t + Math.log(a);
}

const point = (v) => ({ lo: v, pmf: [1] });

/** Binomial(n, p), truncated 12 standard deviations out (the rest is far below 1e-15). */
export function binomial(n, p) {
  if (n <= 0 || p <= 0) return point(0);
  if (p >= 1) return point(n);
  const sd = Math.sqrt(n * p * (1 - p));
  const lo = Math.max(0, Math.floor(n * p - 12 * sd - 3));
  const hi = Math.min(n, Math.ceil(n * p + 12 * sd + 3));
  const base = lgamma(n + 1);
  const lp = Math.log(p);
  const lq = Math.log1p(-p);
  const pmf = [];
  for (let k = lo; k <= hi; k++)
    pmf.push(Math.exp(base - lgamma(k + 1) - lgamma(n - k + 1) + k * lp + (n - k) * lq));
  const sum = pmf.reduce((s, v) => s + v, 0);
  return { lo, pmf: pmf.map((v) => v / sum) };
}

/** Distribution of the sum of two independent counts. */
export function convolveCounts(a, b) {
  const pmf = new Array(a.pmf.length + b.pmf.length - 1).fill(0);
  for (let i = 0; i < a.pmf.length; i++)
    if (a.pmf[i]) for (let j = 0; j < b.pmf.length; j++) pmf[i + j] += a.pmf[i] * b.pmf[j];
  let first = 0;
  let last = pmf.length - 1;
  while (first < last && pmf[first] < 1e-15) first++;
  while (last > first && pmf[last] < 1e-15) last--;
  const kept = pmf.slice(first, last + 1);
  const sum = kept.reduce((s, v) => s + v, 0);
  return { lo: a.lo + b.lo + first, pmf: kept.map((v) => v / sum) };
}

/** Smallest count whose cumulative probability reaches q. */
export function quantileOf(d, q) {
  let c = 0;
  for (let k = 0; k < d.pmf.length; k++) {
    c += d.pmf[k];
    if (c >= q - 1e-12) return d.lo + k;
  }
  return d.lo + d.pmf.length - 1;
}
const expect = (d, f) => d.pmf.reduce((s, w, k) => s + w * f(d.lo + k), 0);
const pZero = (d) => (d.lo === 0 ? d.pmf[0] : 0);
const pAbove = (d, x) => d.pmf.reduce((s, w, k) => s + (d.lo + k > x ? w : 0), 0);
const valuesOf = (d, f) => d.pmf.map((w, k) => [f(d.lo + k), w]).filter(([, w]) => w > 0);

/** Distribution of a sum of independent values: exact up to 20,000 combinations, else a grid. */
function sumOf(parts, bins = 1024) {
  const live = parts.filter((p) => p.length);
  if (!live.length) return [[0, 1]];
  if (live.reduce((n, p) => n * p.length, 1) <= 20000) {
    let acc = [[0, 1]];
    for (const p of live) {
      const next = [];
      for (const [x, w] of acc) for (const [y, v] of p) next.push([x + y, w * v]);
      acc = next;
    }
    return acc.sort((a, b) => a[0] - b[0]);
  }
  const max = live.reduce((s, p) => s + Math.max(...p.map(([v]) => v)), 0) || 1;
  const h = max / (bins - 1);
  let acc = new Float64Array(bins);
  acc[0] = 1;
  for (const p of live) {
    const pb = new Float64Array(bins);
    for (const [y, v] of p) pb[Math.min(bins - 1, Math.round(y / h))] += v;
    const next = new Float64Array(bins);
    for (let i = 0; i < bins; i++)
      if (acc[i]) for (let j = 0; i + j < bins; j++) if (pb[j]) next[i + j] += acc[i] * pb[j];
    acc = next;
  }
  return Array.from(acc, (w, i) => [i * h, w]).filter(([, w]) => w > 0);
}
function valueQuantile(dist, q) {
  let c = 0;
  for (const [x, w] of dist) {
    c += w;
    if (c >= q - 1e-12) return x;
  }
  return dist.at(-1)[0];
}
const tailAbove = (dist, x) =>
  dist.reduce((s, [v, w]) => s + (v > x * (1 + 1e-9) + 1e-12 ? w : 0), 0);

// ---------------------------------------------------------------------------------------------
// Inputs

/** A usage profile by id, or an object merged over the profile its `id` names (default chat). */
export function profileOf(spec) {
  if (typeof spec === 'string') return PROFILES.has(spec) ? { ...PROFILES.get(spec) } : null;
  return { ...(PROFILES.get(spec?.id ?? 'chat') ?? {}), ...(spec ?? {}) };
}

const batches = (engine, format) =>
  engine.concurrency?.batching !== false &&
  (!engine.concurrency?.batchingFormats || engine.concurrency.batchingFormats.includes(format));

const noteOf = (k) =>
  k.endsWith('Note') ? A[k] : (A[`${k}Note`] ?? `[assumption] ${k} = ${JSON.stringify(A[k])}`);

/** Deployments → served models (one per model × version × engine) with their user groups. */
function resolve(base, ram, count, deployments, gpu = {}) {
  const served = new Map();
  const problems = [];
  deployments.forEach((d, index) => {
    const bad = (code, reason) => problems.push({ index, code, reason });
    const model = MODELS.get(d.modelId);
    if (!model) return bad('unknown_model', `No model "${d.modelId}" in the catalog`);
    const engine = ENGINE.get(d.engineId);
    if (!engine) return bad('unknown_engine', `No engine "${d.engineId}"`);
    const hw = machineOf(base, { ram, count, engine, ...gpu });
    // No version chosen: the largest of `defaultMaxBits` or fewer this engine runs (capacityOf's
    // rule without the fit, which the mix decides).
    const artifact =
      d.recipe != null
        ? model.artifacts.find((a) => artifactKey(model, a) === String(d.recipe))
        : defaultArtifact(model, (a) => runs(engine, formatOf(a), hw));
    if (!artifact)
      return bad('unknown_recipe', `${model.l1} ${model.l2} has no version "${d.recipe}"`);
    if (!runs(engine, formatOf(artifact), hw))
      return bad(
        'engine_incompatible',
        `${engine.name} does not run ${formatOf(artifact).toUpperCase()} files on ${hw.backend}`,
      );
    if (hw.gpus > 1 && !hw.split)
      return bad('multi_gpu_unsupported', `${engine.name} uses one GPU`);
    const profile = profileOf(d.profile ?? 'chat');
    if (!profile || !(profile.outputTokens > 0) || !(profile.thinkSeconds >= 0))
      return bad('unknown_profile', `No usable usage profile "${d.profile?.id ?? d.profile}"`);
    const contextTokens = Number(d.contextTokens ?? defaultContextOf(base));
    const need = (profile.promptTokens ?? 0) + profile.outputTokens;
    if (model.contextMax && contextTokens > model.contextMax)
      return bad(
        'context_too_long',
        `${model.l1} ${model.l2} reads at most ${model.contextMax.toLocaleString('en-US')} tokens`,
      );
    if (need > contextTokens)
      return bad(
        'context_too_small',
        `${profile.label ?? profile.id} requests hold about ${need} tokens, more than the ${contextTokens}-token context`,
      );
    // KV-cache precision: one of the engine's options (catalog `kvCache`), else its default.
    const kv = kvOptionOf(engine, d.kvCache ?? null);
    if (d.kvCache != null && !kv)
      return bad('kv_unsupported', `${engine.name} has no "${d.kvCache}" KV-cache setting`);
    const key = `${model.id}|${artifactKey(model, artifact)}|${engine.id}`;
    if (!served.has(key)) {
      // KV cache (GB) of one session holding `t` tokens; null when the model's shape is unknown.
      const kvOf = model.kv ? (t) => kvCacheGb(model, t, kv) : null;
      served.set(key, {
        model,
        artifact,
        engine,
        hw,
        recipe: artifactKey(model, artifact),
        kind: engine.memory?.kv ?? 'slots',
        batching: batches(engine, formatOf(artifact)) && kv?.batching !== false,
        kvOf,
        rateKeys: new Set(),
        weightsGb: artifact.gb + A.engineOverheadGb,
        groups: [],
      });
    }
    const flops =
      2 *
      (model.activeParamsB ?? model.paramsB) *
      1e9 *
      (profile.promptTokens ?? 0) *
      (1 - (profile.cachedShare ?? 0));
    const promptTokens = profile.promptTokens ?? 0;
    const prefill = prefillSeconds(model, { artifact, fit: 'gpu', ramGb: 0, sessions: 1 }, hw, {
      promptTokens,
      cachedTokens: promptTokens * (profile.cachedShare ?? 0),
    });
    served.get(key).groups.push({
      index,
      deployment: d,
      profile,
      contextTokens,
      Z: profile.thinkSeconds,
      O: profile.outputTokens,
      prefillFlops: flops,
      prefillSeconds: prefill?.seconds ?? null,
      prefillKeys: prefill?.assumptions ?? [],
      held: (profile.promptTokens ?? 0) + profile.outputTokens / 2,
      full: (profile.promptTokens ?? 0) + profile.outputTokens,
    });
  });
  const list = [...served.values()];
  // One decode step for n streams (memoised): the estimator's formula with the KV tokens a
  // stream holds on average (prompt + half the reply), weighted by how much each group decodes.
  for (const s of list) {
    s.slotTokens = Math.max(...s.groups.map((g) => g.contextTokens));
    const memo = new Map();
    s.stepFor = (held) => (n) => {
      if (n <= 0) return { t: 0, mem: 0, comp: 0, peak: 0 };
      const key = `${n}|${held}`;
      if (memo.has(key)) return memo.get(key);
      const p = { artifact: s.artifact, sessions: n, kvGb: 0, totalGb: 1, ramGb: 0, fit: 'gpu' };
      const kvReadGb = s.kvOf ? n * s.kvOf(held) : null;
      const r = kvReadGb == null ? null : decodeRate(s.model, p, s.hw, { kvReadGb });
      for (const k of r?.assumptions ?? []) s.rateKeys.add(k);
      const v = r
        ? {
            t: 1 / r.perStream,
            mem: r.memorySeconds,
            comp: r.computeSeconds ?? 0,
            peak: r.peakSeconds,
          }
        : { t: null, mem: null, comp: null, peak: null };
      memo.set(key, v);
      return v;
    };
  }
  return { served: list, problems };
}

// ---------------------------------------------------------------------------------------------
// One evaluation at given users per deployment index (per machine). Returns a fresh state.

function evaluate(ctx, users, { bins = 1024 } = {}) {
  const { served, pool, q, floor, base, ram, ramUnknown } = ctx;
  const prefillKnown = served.every((s) => s.groups.every((g) => g.prefillSeconds != null));
  const st = served.map((s) => {
    const groups = s.groups.map((g) => ({ g, N: users[g.index] }));
    const w = groups.map((x) => x.N * x.g.O);
    const wSum = w.reduce((a, b) => a + b, 0);
    const avg = (f) =>
      wSum ? groups.reduce((a, x, k) => a + (w[k] / wSum) * f(x.g), 0) : f(groups[0].g);
    const held = avg((g) => g.held);
    const step = s.stepFor(held);
    for (const x of groups) x.prefill = prefillKnown ? x.g.prefillSeconds : 0;
    return { s, groups, step, full: avg((g) => g.full) };
  });
  const t1 = (m) => m.step(1).t ?? 1;
  for (const m of st) for (const x of m.groups) x.S = x.prefill + x.g.O * t1(m);

  // Fixed point on service times (damped; the loop is self-correcting: slower → fewer requests).
  let rho = 0;
  for (let iter = 0; iter < 400; iter++) {
    for (const m of st) {
      for (const x of m.groups) {
        x.p = x.g.Z > 0 ? x.S / (x.g.Z + x.S) : 1;
        x.rate = x.N / (x.g.Z + x.S);
      }
      m.dist = m.groups.map((x) => binomial(x.N, x.p)).reduce(convolveCounts);
      m.cap = !m.s.batching
        ? 1
        : m.s.kind === 'dynamic'
          ? Infinity
          : Math.max(1, quantileOf(m.dist, q));
      m.tAt = (n) => m.step(Math.min(n, m.cap)).t ?? 0;
      m.Et = expect(m.dist, m.tAt);
      const busy = 1 - pZero(m.dist);
      m.EtActive = busy > 1e-12 ? m.Et / busy : m.tAt(1);
      // Streams beyond the engine's slots (one, for an engine that does not batch) wait for one:
      // a stream advances only in rounds it is served, so a request's time stretches by the
      // active streams over the streams served at once (1 when every active stream is served).
      const served = expect(m.dist, (n) => Math.min(n, m.cap));
      m.stretch = served > 1e-12 ? expect(m.dist, (n) => n) / served : 1;
    }
    rho = prefillKnown
      ? Math.min(
          0.98,
          st.reduce((a, m) => a + m.groups.reduce((b, x) => b + x.rate * x.prefill, 0), 0),
        )
      : 0;
    const EtAll = st.reduce((a, m) => a + m.Et, 0);
    let change = 0;
    for (const m of st) {
      m.round = (m.EtActive + EtAll - m.Et) / (1 - rho);
      for (const x of m.groups) {
        // The first token comes out of the round that finishes reading the prompt; the other
        // O − 1 tokens take one round each.
        x.ttft = x.prefill / (1 - rho) + m.round * m.stretch;
        const next = x.ttft + (x.g.O - 1) * m.round * m.stretch;
        change = Math.max(change, Math.abs(next - x.S) / Math.max(next, 1e-9));
        x.S = 0.5 * x.S + 0.5 * next;
      }
    }
    if (change < 1e-9) break;
  }
  const speedKnown = st.every(
    (m) => m.step(1).t != null && (quantileOf(m.dist, 0.9999) <= 1 || m.step(2).t != null),
  );

  // Memory: weights + overhead + KV as the engine allocates it.
  for (const m of st) {
    const kv = m.s.kvOf;
    m.kvReservedGb =
      kv == null
        ? null
        : m.s.kind === 'slots'
          ? m.cap * kv(m.s.slotTokens)
          : m.s.kind === 'reserved'
            ? m.cap * kv(m.full)
            : 0;
    m.fixedGb = m.s.weightsGb + (m.kvReservedGb ?? 0);
  }
  const kvUnknown = st.some((m) => m.s.kvOf == null && quantileOf(m.dist, 0.9999) > 0);
  const dynamicPart = (set) =>
    sumOf(
      set
        .filter((m) => m.s.kind === 'dynamic' && m.s.kvOf != null)
        .map((m) => valuesOf(m.dist, (n) => n * m.s.kvOf(m.full))),
      bins,
    );
  const needGb = (set) =>
    set.reduce((a, m) => a + m.fixedGb, 0) + valueQuantile(dynamicPart(set), q);
  // Which models stay loaded. Swapping engines unload idle models to make room (Ollama, the
  // llama.cpp router, LM Studio's Auto-Evict), so the models most often idle are swapped out
  // first: first to stay within each engine's limit on loaded models, then until the rest fits.
  const idleFirst = (a, b) => pZero(b.dist) - pZero(a.dist) || b.fixedGb - a.fixedGb;
  let resident = [...st];
  const swapped = [];
  for (const e of new Set(st.map((m) => m.s.engine))) {
    const max = e.loading?.maxLoadedPerGpu
      ? e.loading.maxLoadedPerGpu * Math.max(1, st[0].s.hw.gpus)
      : e.loading?.maxLoaded;
    const mine = resident.filter((m) => m.s.engine === e);
    if (e.loading?.swap && max != null && mine.length > max)
      for (const m of mine.sort(idleFirst).slice(0, mine.length - max)) {
        resident = resident.filter((r) => r !== m);
        swapped.push(m);
      }
  }
  while (needGb(resident) > pool && resident.length > 1) {
    const out = resident.filter((m) => m.s.engine.loading?.swap).sort(idleFirst)[0];
    if (!out) break;
    resident = resident.filter((m) => m !== out);
    swapped.push(out);
  }
  // A model swapped in on demand still has to fit on its own; evicting others cannot make room
  // for one that is bigger than the whole pool.
  const tooBig = swapped.filter((m) => needGb([m]) > pool);
  const tooBigGb = tooBig.length ? Math.max(...tooBig.map((m) => needGb([m]))) : null;
  const fixedGb = resident.reduce((a, m) => a + m.fixedGb, 0);
  const dyn = dynamicPart(resident);
  const memoryQ = fixedGb + valueQuantile(dyn, q);
  const overflow = memoryQ > pool || tooBig.length > 0;
  // Spilling into system RAM: possible where the machine has separate RAM and an engine offloads;
  // with the RAM size not stated, whether it holds the spill is unknown (`ramUnknown`).
  const offloadable =
    overflow &&
    base.memory === 'dedicated' &&
    (ram > 0 || ramUnknown) &&
    st.some((m) => m.s.engine.offload !== false);
  const fit = kvUnknown
    ? 'unknown'
    : overflow
      ? offloadable
        ? 'unknown'
        : 'no'
      : swapped.length
        ? 'swap'
        : 'yes';

  // Round-time distribution for each model, given it has an active stream.
  for (const m of st) {
    const busy = 1 - pZero(m.dist);
    const parts = st.map((o) => {
      if (o !== m) return valuesOf(o.dist, o.tAt);
      if (busy < 1e-12) return [[m.tAt(1), 1]];
      return valuesOf(m.dist, m.tAt)
        .filter((_, k) => m.dist.lo + k > 0)
        .map(([v, w]) => [v, w / busy]);
    });
    // A waiting stream gets no tokens, so its speed is the round time stretched by the queue.
    const R = sumOf(parts, bins).map(([v, w]) => [(v * m.stretch) / (1 - rho), w]);
    m.r50 = valueQuantile(R, 0.5);
    m.rQ = valueQuantile(R, q);
    m.pBelowFloor = floor > 0 ? tailAbove(R, 1 / floor) : 0;
  }
  // What dominates a round: compute (prompt reading, compute-bound steps) or memory bandwidth.
  const decodeT = st.reduce((a, m) => a + m.Et, 0);
  const computeT = st.reduce(
    (a, m) =>
      a +
      expect(m.dist, (n) => {
        const v = m.step(Math.min(n, m.cap));
        return v.comp > v.mem ? (v.t ?? 0) : 0;
      }),
    0,
  );
  const computeShare = rho + (1 - rho) * (decodeT > 0 ? computeT / decodeT : 0);
  return {
    st,
    rho,
    prefillKnown,
    speedKnown,
    resident,
    swapped,
    fit,
    offloadNeeded: !kvUnknown && overflow && offloadable,
    tooBig,
    tooBigGb,
    fixedGb,
    memoryQ,
    memory50: fixedGb + valueQuantile(dyn, 0.5),
    pMemoryExceeded: tailAbove(dyn, pool - fixedGb),
    dominant: computeShare > 0.5 ? 'compute' : 'bandwidth',
  };
}

// ---------------------------------------------------------------------------------------------

/**
 * Load of a mix of deployments on one machine kind.
 *
 * @param {object} input
 * @param {string} input.hwId catalog hardware id
 * @param {number} [input.ram] system RAM in GB (machines with separate RAM)
 * @param {number} [input.count=1] GPUs in the machine (catalog scaleOut 'gpu') or identical
 *   machines ('machine'); every deployment's users are spread over the machines as whole users
 * @param {boolean} [input.reserve=false] hold back catalog `reserveGb` for other applications
 * @param {string} [input.split] several GPUs: 'tensor' or 'layer' (else each engine's default)
 * @param {string} [input.link] several GPUs: 'nvlink', 'pcie' or a host slot layout id
 * @param {Array<{modelId: string, recipe?: string, engineId: string, contextTokens?: number,
 *   users: number, profile?: string|object}>} input.deployments `profile` is a usage profile id
 *   (chat, completion, agent, rag, batch) or an object overriding promptTokens, cachedShare,
 *   outputTokens, thinkSeconds. Deployments of the same model, version and engine share one
 *   loaded copy.
 * @param {number} [input.percentile=0.95] percentile for sizing slots and memory and for the
 *   `pq` figures
 * @param {number} [input.minPerStreamTps] tokens/s floor for max users (default minUsableTps)
 * @param {boolean} [input.findMaxUsers=true] search the most users each deployment can have
 * @returns {{fit: 'yes'|'swap'|'no'|'unknown', reasonCode: string|null, reason: string|null,
 *   machine: object|null, deployments: object[], percentile: number, minPerStreamTps: number,
 *   estimate: true, assumptions: string[], assumptionNotes: string[]}}
 *   Per deployment: streams {mean, p50, p95, p99, pq} (per machine), busyShare,
 *   requestsPerUserHour, slots, pQueued, perStreamTps {p50, pq}, pBelowFloor, aggregateTps (all
 *   its streams together on one machine at busy times: the streams at the percentile, up to the
 *   slots, each at the percentile speed), meanTps (output tokens per second averaged over time,
 *   every machine, idle spells included), ttftSeconds, loaded, swap {reloadSeconds, pOthersIdle},
 *   memory, maxUsers, binding
 *   ('memory'|'bandwidth'|'compute'|'swap'|null). Machine: memoryGb {p50, pq, fixed},
 *   pMemoryExceeded, prefillShare, bandwidthShare {p50, pq}, busyShare, powerW, powerBasis,
 *   electricityUsdPerHour. Unknown inputs give null.
 */
export function loadOf(input) {
  const {
    hwId,
    ram = null,
    count = 1,
    deployments = [],
    percentile = 0.95,
    minPerStreamTps = A.minUsableTps,
    findMaxUsers = true,
    reserve = false,
    split = null,
    link = null,
  } = input;
  const keys = new Set([
    'decodeEfficiency',
    'computeUtilisation',
    'kvBytesPerElement',
    'engineOverheadGb',
    'loadUsersNote',
    'loadSharingNote',
    'loadSlotsNote',
    'loadPowerNote',
  ]);
  const fail = (reasonCode, reason, extra = {}) => ({
    fit: 'no',
    reasonCode,
    reason,
    machine: null,
    deployments: [],
    ...extra,
    percentile,
    minPerStreamTps,
    estimate: true,
    assumptions: [...keys],
    assumptionNotes: [...keys].map(noteOf),
  });
  const base = HARDWARE.get(hwId);
  if (!base) return fail('unknown_hardware', `No machine "${hwId}" in the catalog`);
  // System RAM matters only when the mix would spill out of GPU memory (offload): without it the
  // estimate stands as long as everything stays in GPU memory (`ramUnknown`, as capacity.js).
  const ramUnknown = Boolean(base.ramConfigurable && ram == null);
  const n = Math.max(1, Math.floor(Number(count) || 1));
  if (base.scaleOut?.unit === 'gpu' && n > maxCountOf(base))
    return fail(
      'too_many_gpus',
      `One ${base.word} takes at most ${maxCountOf(base)} GPUs (assumption)`,
    );
  if (!(percentile > 0 && percentile < 1))
    return fail('bad_percentile', 'Percentile must be between 0 and 1');
  if (!deployments.length) return fail('no_deployments', 'No deployments given');
  if (base.memory === 'unified' && base.unifiedGb == null)
    return fail('memory_unknown', `${base.short} memory is not published`, { fit: 'unknown' });
  const { served, problems } = resolve(base, ram, n, deployments, { split, link });
  if (problems.length) return fail(problems[0].code, problems[0].reason, { problems });

  const view = machineOf(base, { ram, count: n, split, link });
  const machines = view.machines;
  const pool =
    (base.memory === 'unified' ? base.unifiedGb * gpuShare(base) : view.vramGb) -
    (reserve ? A.reserveGb : 0);
  if (base.memory === 'unified') keys.add('unifiedGpuShare');
  if (reserve) keys.add('reserveGb');
  const ctx = { served, pool, q: percentile, floor: minPerStreamTps, base, ram, ramUnknown };
  // Users are whole people spread over identical machines: some hold one more than others (8 on
  // 3 machines: 3, 3, 2). The first machine holds every deployment's larger share; it sets fit,
  // memory and speed. Throughput and active streams add up what each machine actually serves.
  const usersOf = (d) => Math.max(0, Math.floor(Number(d.users) || 0));
  const loads = Array.from({ length: machines }, (_, k) =>
    deployments.map((d) => Math.floor(usersOf(d) / machines) + (k < usersOf(d) % machines ? 1 : 0)),
  );
  const perMachine = loads[0];

  // Most users of one deployment, the others fixed: its model stays loaded, memory fits and its
  // per-stream speed at the percentile stays at or above the floor.
  const judge = (res, s) => {
    const m = res.st.find((x) => x.s === s);
    if (!res.resident.includes(m)) return { ok: false, why: 'swap' };
    // Needing RAM offload counts as the memory limit: past it the GPU no longer holds the mix.
    if (res.fit === 'no' || res.offloadNeeded) return { ok: false, why: 'memory' };
    if (res.fit === 'unknown' || !res.speedKnown) return { ok: false, why: null, unknown: true };
    if (1 / m.rQ >= minPerStreamTps) return { ok: true };
    return { ok: false, why: res.dominant };
  };
  const maxUsersOf = (s, g) => {
    if (!findMaxUsers) return null;
    const probe = (u) => {
      const users = [...perMachine];
      users[g.index] = u;
      return judge(evaluate(ctx, users, { bins: 512 }), s);
    };
    const first = probe(1);
    if (first.unknown) return null;
    if (!first.ok) return { users: 0, limitedBy: first.why };
    let lo = 1;
    let hi = Math.max(2, perMachine[g.index] * 2);
    let last = probe(hi);
    while (last.ok && hi < 1e6) {
      lo = hi;
      hi *= 2;
      last = probe(hi);
    }
    if (last.ok) return { users: lo * machines, limitedBy: null };
    if (last.unknown) return null;
    let why = last.why;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      const t = probe(mid);
      if (t.ok) lo = mid;
      else {
        hi = mid;
        if (t.why) why = t.why;
      }
    }
    return { users: lo * machines, limitedBy: why };
  };
  const maxUsers = new Map(served.flatMap((s) => s.groups.map((g) => [g, maxUsersOf(s, g)])));

  const r = evaluate(ctx, perMachine);
  // Every distinct machine load, evaluated once, with how many machines carry it.
  const fleet = new Map();
  for (const users of loads) {
    const key = users.join(',');
    if (!fleet.has(key))
      fleet.set(key, { n: 0, r: key === perMachine.join(',') ? r : evaluate(ctx, users) });
    fleet.get(key).n += 1;
  }
  const overFleet = (f) => [...fleet.values()].reduce((a, { n, r: res }) => a + n * f(res), 0);
  const modelIn = (res, m) => res.st.find((o) => o.s === m.s);
  for (const s of served) for (const k of s.rateKeys) keys.add(k);
  if (r.prefillKnown) {
    keys.add('loadPrefillNote');
    for (const s of served) for (const g of s.groups) for (const k of g.prefillKeys) keys.add(k);
  }
  if (r.swapped.length) keys.add('modelLoadGBs');
  if (r.fit === 'unknown' && !served.some((s) => s.kvOf == null)) keys.add('loadOffloadNote');

  // Power: rated maximum while any stream is active, stated idle power otherwise.
  const ratedW = powerOf(view);
  const busy = overFleet((res) => 1 - res.st.reduce((a, m) => a * pZero(m.dist), 1)) / machines;
  const idle = base.power?.scope === 'system' ? (base.power.idleWatts ?? null) : null;
  if (ratedW != null) keys.add('powerNote').add('electricityUsdPerKwh');
  if (base.power?.platform) keys.add(base.power.platform);
  const powerW =
    ratedW == null
      ? null
      : idle != null
        ? (idle + (ratedW / machines - idle) * busy) * machines
        : ratedW;

  // Share of peak memory bandwidth in use with every model at its median (p50) or percentile
  // (pq) number of streams at once.
  const bandwidthAt = (qq) => {
    const ns = r.st.map((m) => Math.min(quantileOf(m.dist, qq), m.cap));
    const peak = r.st.reduce((a, m, k) => a + (m.step(ns[k]).peak ?? 0), 0);
    const round = r.st.reduce((a, m, k) => a + (m.step(ns[k]).t ?? 0), 0) / (1 - r.rho);
    return round > 0 ? Math.min(1, peak / round) : 0;
  };

  const out = r.st.flatMap((m) =>
    m.groups.map((x) => {
      const loaded = r.resident.includes(m);
      const max = maxUsers.get(x.g);
      const binding = !loaded
        ? 'swap'
        : r.fit === 'no'
          ? 'memory'
          : m.pBelowFloor > 1 - percentile
            ? r.dominant
            : null;
      return {
        index: x.g.index,
        modelId: m.s.model.id,
        recipe: m.s.recipe,
        engineId: m.s.engine.id,
        profile: x.g.profile.id ?? null,
        contextTokens: x.g.contextTokens,
        users: Math.max(0, Math.floor(Number(x.g.deployment.users) || 0)),
        loaded,
        sharesModelWith: m.groups.filter((o) => o !== x).map((o) => o.g.index),
        busyShare: x.p,
        requestsPerUserHour: 3600 / (x.g.Z + x.S),
        streams: {
          mean: overFleet((res) => expect(modelIn(res, m).dist, (v) => v)),
          p50: quantileOf(m.dist, 0.5),
          p95: quantileOf(m.dist, 0.95),
          p99: quantileOf(m.dist, 0.99),
          pq: quantileOf(m.dist, percentile),
          perMachine: machines > 1,
        },
        slots: Number.isFinite(m.cap) ? m.cap : null,
        pQueued: Number.isFinite(m.cap) ? pAbove(m.dist, m.cap) : 0,
        perStreamTps: r.speedKnown ? { p50: 1 / m.r50, pq: 1 / m.rQ } : null,
        pBelowFloor: r.speedKnown ? m.pBelowFloor : null,
        // Nobody on the model: nothing generated; else at least one stream (compare and gauge
        // count one busy at once).
        aggregateTps: !r.speedKnown
          ? null
          : m.groups.some((o) => Number(o.g.deployment.users) > 0)
            ? Math.max(1, Math.min(quantileOf(m.dist, percentile), m.cap)) / m.rQ
            : 0,
        meanTps: r.speedKnown
          ? overFleet((res) => {
              const y = modelIn(res, m).groups.find((g) => g.g === x.g);
              return y.rate * y.g.O;
            })
          : null,
        ttftSeconds: r.speedKnown && (r.prefillKnown || !(x.g.prefillFlops > 0)) ? x.ttft : null,
        swap: loaded
          ? null
          : {
              reloadSeconds: m.s.artifact.gb / A.modelLoadGBs,
              pOthersIdle: r.resident
                .filter((o) => o.s.engine.loading?.swap)
                .reduce((a, o) => a * pZero(o.dist), 1),
            },
        // Engine settings that match the sizing (numbers only; the engine's catalog record names
        // the setting): parallel sessions, vLLM's memory share, llama.cpp's total context.
        suggested: {
          parallel: Number.isFinite(m.cap) ? m.cap : quantileOf(m.dist, percentile),
          gpuMemoryShare: m.s.kind === 'reserved' ? m.fixedGb / pool : null,
          ctxSizeTokens: m.s.kind === 'slots' ? m.cap * m.s.slotTokens : null,
        },
        memory: {
          allocation: m.s.kind,
          // The file alone, and the engine's own overhead (both in `weightsGb` of the served model).
          weightsGb: m.s.artifact.gb,
          overheadGb: m.s.weightsGb - m.s.artifact.gb,
          kvReservedGb: m.kvReservedGb,
          kvPerSessionGb: m.s.kvOf ? m.s.kvOf(m.full) : null,
        },
        maxUsers: max?.users ?? null,
        maxUsersLimitedBy: max?.limitedBy ?? null,
        binding,
      };
    }),
  );
  const swappedNames = r.swapped.map((m) => `${m.s.model.l1} ${m.s.model.l2}`).join(', ');
  const kvMissing = served.some((s) => s.kvOf == null);
  // GPU memory overflows and the RAM size that could hold the spill is not stated.
  const needsRam = r.fit === 'unknown' && !kvMissing && ramUnknown;
  const reason =
    r.fit === 'no'
      ? r.tooBig.length
        ? `${r.tooBig.map((m) => `${m.s.model.l1} ${m.s.model.l2}`).join(', ')} needs about ${Math.round(r.tooBigGb)} GB on its own; ${Math.round(pool)} GB available`
        : `Needs about ${Math.round(r.memoryQ)} GB at the ${Math.round(percentile * 100)}th percentile of streams; ${Math.round(pool)} GB available`
      : r.fit === 'swap'
        ? `${swappedNames} cannot stay loaded next to the others and is swapped in on demand`
        : r.fit === 'unknown'
          ? kvMissing
            ? served.length > 1
              ? 'Cache size per session unknown for a model in the mix'
              : 'Cache size per session unknown for this model'
            : needsRam
              ? `Needs about ${Math.round(r.memoryQ)} GB, more than the ${Math.round(pool)} GB of GPU memory; system RAM not stated`
              : served.length > 1
                ? 'Part would run from system RAM; speed for several models together is then not estimated'
                : 'Part would run from system RAM; speed for several users at once is then not estimated'
          : null;
  const notes = [...keys];
  return {
    fit: r.fit,
    reasonCode: needsRam
      ? 'ram_unknown'
      : { yes: null, swap: 'swap', no: 'memory', unknown: 'unknown' }[r.fit],
    reason,
    ramUnknown,
    machine: {
      hwId,
      count: n,
      machines,
      gpus: view.gpus,
      poolGb: pool,
      memoryGb: { p50: r.memory50, pq: r.memoryQ, fixed: r.fixedGb },
      pMemoryExceeded: r.pMemoryExceeded,
      prefillIncluded: r.prefillKnown,
      prefillShare: r.prefillKnown ? r.rho : null,
      bandwidthShare: r.speedKnown ? { p50: bandwidthAt(0.5), pq: bandwidthAt(percentile) } : null,
      busyShare: busy,
      powerW,
      powerBasis: powerW == null ? null : idle != null ? 'busy-share' : 'rated',
      electricityUsdPerHour: powerW != null ? (powerW / 1000) * A.electricityUsdPerKwh : null,
    },
    deployments: out.sort((a, b) => a.index - b.index),
    percentile,
    minPerStreamTps,
    estimate: true,
    assumptions: notes,
    assumptionNotes: [
      ...notes.map(noteOf),
      ...new Set(
        served
          .flatMap((s) => [s.engine.calibration?.note, ...s.groups.map((g) => g.profile.note)])
          .filter(Boolean),
      ),
    ],
  };
}
