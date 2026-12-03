// Formula estimator ("pyai-formula", confidence: estimated). See DATA_SOURCES.md §5.
// Memory = artifact file size + KV cache + engine overhead. A weights-only size can prove a miss,
// never a fit, so every fit here is an estimate. Speed is an upper bound from memory bandwidth.
// Parameters come from catalog.json "assumptions".
// fit: 'gpu' | 'unified' | 'offload' | 'none' | 'unknown' ('unknown': the model's cache size per
// token is not in the catalog, so only a weights-only miss can be proven, never a fit).
import catalog from './catalog.json' with { type: 'json' };
import { engineRulesPass } from './canonical.js';

const A = catalog.assumptions;
const ENGINES = catalog.engines ?? [];
const RANK = { gpu: 2, unified: 2, offload: 1, unknown: 0.5, none: 0 };
/** Fits the estimator can state (as estimates); 'unknown' and 'none' are not fits. */
export const FITS = new Set(['gpu', 'unified', 'offload']);
export const fitsKnown = (p) => FITS.has(p.fit);

export const capacityGb = (hw) => (hw.memory === 'unified' ? hw.unifiedGb : hw.vramGb);
export const totalMemoryGb = (hw) =>
  hw.memory === 'unified' ? hw.unifiedGb : hw.vramGb + (hw.ramGb ?? 0);
/** Share of unified memory the GPU may use: per machine when documented, else the assumption. */
export const gpuShare = (hw) => hw.gpuShare ?? A.unifiedGpuShare;

/**
 * Compatibility is a relation, not a product: an engine lists runtimes, each a set of file
 * formats it runs on a set of backends (LM Studio runs GGUF on CUDA, but MLX only on Metal).
 */
export const backendsOf = (hw) => hw.backends ?? [hw.backend];
export const formatOf = (artifact) => artifact.format ?? 'gguf';
export const runtimesOf = (e) => e.runtimes ?? [{ formats: e.formats, backends: e.backends }];
/**
 * Does this engine run a file of this format on this machine? The contract's engine rules
 * (canonical.js) must pass, and one of the engine's runtimes must take both (the runtime relation
 * only narrows what the contract admits).
 */
export const runs = (e, format, hw) =>
  engineRulesPass(e, format, hw) &&
  runtimesOf(e).some(
    (r) => r.formats.includes(format) && r.backends.some((b) => backendsOf(hw).includes(b)),
  );

/**
 * Sessions one engine serves at once with files of this format on one machine: its stated
 * maximum when it batches them (Infinity when none is stated), else one at a time.
 */
export const sessionLimit = (e, format) =>
  e.concurrency?.batching !== false &&
  (!e.concurrency?.batchingFormats || e.concurrency.batchingFormats.includes(format))
    ? (e.concurrency?.max ?? Infinity)
    : 1;

/**
 * Engines that run this artifact on this machine, can spill to RAM if the placement needs it, and
 * serve the placement's sessions at once.
 */
export function enginesFor(hw, artifact, p) {
  const format = formatOf(artifact);
  return ENGINES.filter(
    (e) =>
      runs(e, format, hw) &&
      !(p?.ramGb > 0 && e.offload === false) &&
      (p?.sessions ?? 1) <= sessionLimit(e, format),
  );
}

/**
 * How one engine spreads a model over several GPUs in one machine (catalog `multiGpu.split`):
 * 'tensor' splits every layer, so bandwidth and compute add up (times `multiGpuScaling`);
 * 'layer' runs the layers one GPU after another, so memory adds up but each step still runs at
 * one GPU's speed; null means the engine uses one GPU. Without an engine: the best split any
 * engine for this machine's backends offers (the readout is an upper bound until one is chosen).
 */
export function splitOf(base, engine) {
  if (engine) return engine.multiGpu?.split ?? null;
  const splits = ENGINES.filter((e) =>
    runtimesOf(e).some((r) => r.backends.some((b) => backendsOf(base).includes(b))),
  ).map((e) => e.multiGpu?.split);
  return splits.includes('tensor') ? 'tensor' : splits.includes('layer') ? 'layer' : null;
}

/**
 * One machine as the estimator sees it. `count` is what the catalog's `scaleOut.unit` says:
 * GPUs inside this machine ('gpu': desktops, workstations) or identical machines ('machine':
 * Macs, mini PCs, servers), each holding its own copy of the model. Machines with a fixed GPU
 * count (`gpusPerMachine`, e.g. an 8-GPU server) always have that many. Memory, bandwidth and
 * compute here are per machine; `machines` says how many copies serve sessions side by side.
 */
export function machineOf(base, { ram = null, count = 1, engine = null } = {}) {
  const unit = base.scaleOut?.unit ?? 'machine';
  const n = Math.max(1, Math.floor(Number(count) || 1));
  const gpus = base.gpusPerMachine ?? (unit === 'gpu' ? n : 1);
  const split = gpus > 1 ? splitOf(base, engine) : null;
  const speedup = split === 'tensor' ? gpus * A.multiGpuScaling : 1;
  return {
    ...base,
    ramGb: base.ramConfigurable && ram != null ? Number(ram) : null,
    gpus,
    split,
    machines: unit === 'machine' ? n : 1,
    // The engine whose measured decode calibration applies (decodeRate); null = not chosen.
    engineId: engine?.id ?? null,
    vramGb:
      base.memory === 'dedicated' ? base.vramGb * (split || gpus === 1 ? gpus : 1) : base.vramGb,
    gpuBandwidthGBs: base.gpuBandwidthGBs * speedup,
    tflopsFp16: base.tflopsFp16 != null ? base.tflopsFp16 * speedup : null,
  };
}

/**
 * KV cache of one session (GB); null when the model's cache shape is not in the catalog.
 * Standard attention keeps a key and a value per KV head: 2 × layers × kvHeads × headDim elements
 * per token. Multi-head latent attention (catalog `kv.mla`, from config.json kv_lora_rank and
 * qk_rope_head_dim) keeps one compressed latent plus the decoupled RoPE key instead:
 * (kvLoraRank + ropeHeadDim) × layers elements per token (DeepSeek-V2, arXiv:2405.04434, §2.1
 * and Table 1). Elements are `kvBytesPerElement` bytes each.
 */
export function kvCacheGb(model, contextTokens) {
  if (!model.kv) return null;
  const { layers, kvHeads, headDim, mla } = model.kv;
  const perToken = mla
    ? layers * (mla.kvLoraRank + mla.ropeHeadDim)
    : 2 * layers * kvHeads * headDim;
  return (perToken * A.kvBytesPerElement * contextTokens) / 1e9;
}

/**
 * Weights read from memory in one decode step that produces one token for each of `sessions`
 * sessions. Dense weights are read once for the whole batch. A mixture-of-experts model reads its
 * shared part once plus every expert at least one token in the batch was routed to; with tokens
 * routed uniformly and independently (assumption) the expected share of experts touched is
 * 1 − (1 − k/E)^B, which is k/E (the active share) for one session. Sizes scale the artifact file
 * by parameter share, as for one session. null: an MoE model whose expert counts are unknown.
 */
export function weightsReadGb(model, artifact, sessions = 1) {
  const total = model.paramsB;
  const active = model.activeParamsB ?? total;
  if (sessions <= 1 || active >= total || model.experts === undefined)
    return artifact.gb * (active / total);
  if (!model.experts?.total || !model.experts?.active) return null;
  const { total: E, active: k } = model.experts;
  const perExpert = (total - active) / (E - k);
  const shared = active - k * perExpert;
  const touched = E * (1 - (1 - k / E) ** sessions);
  return (artifact.gb * (shared + touched * perExpert)) / total;
}

const ENGINE_BY_ID = new Map(ENGINES.map((e) => [e.id, e]));

/**
 * Decode calibration of one engine: its measured share of peak bandwidth (`decodeEfficiency`,
 * else the generic assumption) and, for mixture-of-experts models (an `experts` record, even
 * with unknown counts), its fixed cost per decode step (`moeStepMs`).
 */
function calibrationOf(engine, model) {
  return {
    engineId: engine?.id ?? null,
    efficiency: engine?.decodeEfficiency ?? A.decodeEfficiency,
    stepSeconds: model.experts !== undefined ? (engine?.moeStepMs ?? 0) / 1000 : 0,
  };
}

/**
 * Decode speed of a placement serving `p.sessions` sessions together (continuous batching): each
 * step reads the weights (above) plus every session's KV cache at the assumed average fill, from
 * GPU memory or, for the share of the model placed in system RAM, from RAM, at the engine's
 * measured share of peak bandwidth (`decodeEfficiency`). A step is also capped by compute:
 * 2 × active parameters FLOPs per token against the machine's dense FP16/BF16 tensor rate ×
 * `computeUtilisation` (only where the vendor states that rate). Mixture-of-experts models add
 * the engine's fixed cost per step (`moeStepMs`). The engine is the machine's (`hw.engineId`,
 * set by machineOf); without one, the engine that runs this file fastest here (the readout is an
 * upper bound until an engine is chosen). Returns steps per second as per-stream tokens/s,
 * per-stream × sessions as aggregate, which limit applied, the seconds one step takes on memory,
 * on compute and as fixed cost, and the calibration used; null when a needed input is unknown.
 * `kvReadGb` replaces the KV bytes read per step (the load model passes the tokens its sessions
 * actually hold).
 */
export function decodeRate(model, p, hw, { kvReadGb = null } = {}) {
  const total = model.paramsB;
  const bandwidth = hw.gpuBandwidthGBs;
  if (!FITS.has(p.fit) || !total || !bandwidth) return null;
  const sessions = p.sessions ?? 1;
  const weightsGb = weightsReadGb(model, p.artifact, sessions);
  if (weightsGb == null) return null;
  const ramShare = p.ramGb > 0 ? Math.min(1, p.ramGb / p.totalGb) : 0;
  if (ramShare && !A.systemRamBandwidthGBs) return null;
  const kvGb = kvReadGb ?? (p.kvGb != null ? p.kvGb * A.kvAverageFill : null);
  if (kvGb == null) return null;
  const peakSeconds =
    (weightsGb * (1 - ramShare) + kvGb) / bandwidth +
    (ramShare ? (weightsGb * ramShare) / A.systemRamBandwidthGBs : 0);
  const flopsPerStep = 2 * (model.activeParamsB ?? total) * 1e9 * sessions;
  const computeSeconds = hw.tflopsFp16
    ? flopsPerStep / (hw.tflopsFp16 * 1e12 * A.computeUtilisation)
    : null;
  const engine = hw.engineId ? ENGINE_BY_ID.get(hw.engineId) : null;
  const candidates = engine
    ? [engine]
    : p.artifact
      ? enginesFor(hw, p.artifact, p.ramGb > 0 ? p : null)
      : [];
  const options = (candidates.length ? candidates : [null]).map((e) => {
    const c = calibrationOf(e, model);
    const memorySeconds = peakSeconds / c.efficiency;
    const step = Math.max(memorySeconds, computeSeconds ?? 0) + c.stepSeconds;
    return { c, memorySeconds, step };
  });
  const best = options.reduce((a, b) => (b.step < a.step ? b : a));
  const perStream = 1 / best.step;
  return {
    perStream,
    aggregate: perStream * sessions,
    bound: computeSeconds != null && computeSeconds > best.memorySeconds ? 'compute' : 'bandwidth',
    computeKnown: computeSeconds != null,
    memorySeconds: best.memorySeconds,
    computeSeconds,
    stepSeconds: best.c.stepSeconds,
    peakSeconds,
    efficiency: best.c.efficiency,
    calibratedBy: best.c.engineId,
    weightsReadGb: weightsGb,
    kvReadGb: kvGb,
  };
}

/** Per-session generation speed (tokens per second) of a placement; see decodeRate. */
export function decodeTokensPerSecond(model, p, hw) {
  return decodeRate(model, p, hw)?.perStream ?? null;
}

/**
 * Where one artifact would live on a machine, with `sessions` sessions of `contextTokens` each.
 * Without the model's cache size (kvGb null) the weights alone can only prove a miss: such a
 * placement is 'none' when even the weights do not fit, else 'unknown' (never a fit).
 */
export function placeArtifact(model, artifact, hw, { reserve, contextTokens, sessions = 1 }) {
  const reserveGb = reserve ? A.reserveGb : 0;
  const kvPer = kvCacheGb(model, contextTokens);
  const kvGb = kvPer == null ? null : kvPer * sessions;
  const totalGb = artifact.gb + (kvGb ?? 0) + A.engineOverheadGb;
  const fitOr = (fit) => (fit === 'none' || kvGb != null ? fit : 'unknown');
  let p;
  if (hw.memory === 'unified') {
    const poolGb = hw.unifiedGb * gpuShare(hw) - reserveGb;
    p = {
      artifact,
      sessions,
      kvGb,
      totalGb,
      poolGb,
      gpuGb: Math.min(totalGb, poolGb),
      ramGb: 0,
      fit: fitOr(totalGb <= poolGb ? 'unified' : 'none'),
    };
  } else {
    const poolGb = hw.vramGb - reserveGb;
    if (totalGb <= poolGb)
      p = {
        artifact,
        sessions,
        kvGb,
        totalGb,
        poolGb,
        gpuGb: totalGb,
        ramGb: 0,
        fit: fitOr('gpu'),
      };
    else {
      const spillGb = totalGb - poolGb;
      const ramFreeGb = hw.ramGb ? hw.ramGb - A.osRamGb : 0;
      p = {
        artifact,
        sessions,
        kvGb,
        totalGb,
        poolGb,
        gpuGb: poolGb,
        ramGb: spillGb,
        fit: fitOr(spillGb <= ramFreeGb ? 'offload' : 'none'),
      };
    }
  }
  return { ...p, tps: decodeTokensPerSecond(model, p, hw) };
}

/** Placements of every artifact, largest file first. */
export function placements(model, hw, opts) {
  return [...model.artifacts]
    .sort((a, b) => b.gb - a.gb)
    .map((artifact) => placeArtifact(model, artifact, hw, opts));
}

/** Best placement any usable artifact of the model achieves. */
export function modelFit(model, hw, opts, usable = () => true) {
  const ps = placements(model, hw, opts).filter(usable);
  if (!ps.length) return 'none';
  return ps.reduce((a, b) => (RANK[b.fit] > RANK[a.fit] ? b : a)).fit;
}

/**
 * The placement the "fastest" preference means: the highest estimated speed among every usable
 * placement that fits, else (no speed known) the smallest one without RAM offload.
 */
export function fastestPlacement(model, hw, opts, usable = () => true) {
  const fits = placements(model, hw, opts).filter((p) => fitsKnown(p) && usable(p));
  return fits.some((p) => p.tps)
    ? fits.reduce((a, b) => ((b.tps ?? 0) > (a.tps ?? 0) ? b : a))
    : (fits.filter((p) => p.fit !== 'offload').at(-1) ?? null);
}

/**
 * Tags for up to three distinct recommendations among usable placements (largest first).
 * best: largest that fits. headroom: smallest that fits. fastest: fastestPlacement() when it is
 * neither of those (a placement shows one tag; the preference itself reads fastestPlacement).
 */
export function recipeTags(model, hw, opts, usable = () => true) {
  const fits = placements(model, hw, opts).filter((p) => fitsKnown(p) && usable(p));
  const tags = new Map();
  if (!fits.length) return tags;
  const best = fits[0];
  const headroom = fits[fits.length - 1];
  const fastest = fastestPlacement(model, hw, opts, usable)?.artifact;
  tags.set(best.artifact, 'best');
  if (fastest && fastest !== best.artifact && fastest !== headroom.artifact)
    tags.set(fastest, 'fastest');
  if (headroom !== best) tags.set(headroom.artifact, 'headroom');
  return tags;
}

/** Lower bounds for running a model that does not fit (weights only). */
export function waysOut(model, hw, opts, models, usable = () => true) {
  const smallestGb = Math.min(...model.artifacts.map((a) => a.gb));
  const fourBit = model.artifacts.filter((a) => a.bits === 4).sort((a, b) => b.gb - a.gb)[0];
  // Suggest the newest model that fits, preferring the same family.
  const alternatives = models
    .filter((m) => m !== model)
    .sort(
      (a, b) =>
        Number(b.family === model.family) - Number(a.family === model.family) ||
        String(b.created).localeCompare(String(a.created)),
    );
  return {
    smallestGb,
    capacityGb: totalMemoryGb(hw),
    alternative:
      alternatives.find((m) => FITS.has(modelFit(m, hw, opts, (p) => usable(m, p)))) ?? null,
    scaleOutGpus: Math.ceil(smallestGb / A.scaleOutGpu.gb),
    scaleOutGpuName: A.scaleOutGpu.name,
    ramServerGb: 2 ** Math.ceil(Math.log2(smallestGb)),
    rackGpus: fourBit ? Math.ceil(fourBit.gb / A.rackGpu.gb) : null,
    rackGpuName: A.rackGpu.name,
  };
}
