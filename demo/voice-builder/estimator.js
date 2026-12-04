// Formula estimator ("pyai-formula", confidence: estimated). See DATA_SOURCES.md §5 and
// LOAD_MODEL.md §2 (placement formulas, from BUILD_MODEL.md §3–4 of the hardware research).
// Memory = artifact file size + KV cache + engine overhead. A weights-only size can prove a miss,
// never a fit, so every fit here is an estimate. Speed comes from what each device reads per step
// (GPU memory, system RAM) and what crosses between devices (PCIe, NVLink): an upper bound.
// Parameters come from catalog.json "assumptions"; board, CPU and memory facts from "hosts".
// fit: 'gpu' | 'unified' | 'offload' | 'none' | 'unknown' ('unknown': the model's cache size per
// token is not in the catalog, so only a weights-only miss can be proven, never a fit).
import catalog from './catalog.json' with { type: 'json' };
import { engineRulesPass } from './canonical.js';
import { measuredFor } from './measured.js';

const A = catalog.assumptions;
const HOSTS = new Map((catalog.hosts ?? []).map((h) => [h.id, h]));
const ENGINES = catalog.engines ?? [];
const HARDWARE_BY_ID = new Map(catalog.hardware.map((h) => [h.id, h]));
const SPLIT_LABEL = { tensor: 'Tensor split', layer: 'Layer split', data: 'Copy per GPU' };
const SPLIT_IDS = Object.keys(SPLIT_LABEL);
const RANK = { gpu: 2, unified: 2, offload: 1, unknown: 0.5, none: 0 };
/** Fits the estimator can state (as estimates); 'unknown' and 'none' are not fits. */
export const FITS = new Set(['gpu', 'unified', 'offload']);
export const fitsKnown = (p) => FITS.has(p.fit);

/**
 * Where a placement would live next to `othersGb` that other models on the same machine already
 * hold: placeArtifact's rule with that much less free memory. null without other models.
 */
export function fitNextTo(p, othersGb, hw) {
  if (!(othersGb > 0) || !FITS.has(p.fit) || p.poolGb == null) return null;
  const pool = p.poolGb - othersGb;
  if (p.totalGb <= pool) return hw.memory === 'unified' ? 'unified' : 'gpu';
  if (hw.memory === 'unified') return 'none';
  const ramFree = hw.ramGb ? hw.ramGb - A.osRamGb : 0;
  return p.totalGb - pool <= ramFree ? 'offload' : 'none';
}

export const capacityGb = (hw) => (hw.memory === 'unified' ? hw.unifiedGb : hw.vramGb);
/** A phone or tablet (catalog hardware `class: "phone"`): run by phone apps only. */
export const isPhone = (hw) => hw?.class === 'phone';
/**
 * Context lengths offered on a machine: its own list where the catalog gives one (phones: short
 * conversations, an assumption), else the catalog's. The first is the machine's default.
 */
export const contextsFor = (hw) => hw?.contexts ?? catalog.contexts;
export const defaultContextOf = (hw) => hw?.contexts?.[0]?.tokens ?? A.defaultContextTokens;
// The model an artifact belongs to (an engine may run only the models on its own list).
const MODEL_OF = new Map(catalog.models.flatMap((m) => m.artifacts.map((a) => [a, m.id])));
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
 * only narrows what the contract admits). Given the artifact itself instead of its format, a file
 * whose quantization needs certain backends (catalog artifact `backends`: NVFP4 on CUDA only,
 * `assumptions.artifactBackendsNote`) runs only on a machine with one of them.
 */
export const runs = (e, format, hw) =>
  typeof format === 'object'
    ? (!format.backends || format.backends.some((b) => backendsOf(hw).includes(b))) &&
      runs(e, formatOf(format), hw)
    : engineRulesPass(e, format, hw) &&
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
      runs(e, artifact, hw) &&
      (!e.models?.only || e.models.only.includes(MODEL_OF.get(artifact))) &&
      !(p?.ramGb > 0 && e.offload === false) &&
      (p?.sessions ?? 1) <= sessionLimit(e, format),
  );
}

/**
 * How one engine spreads a model over several GPUs in one machine (catalog `multiGpu.split`):
 * 'tensor' is one copy with every layer split across the GPUs, so each GPU reads its share of the
 * weights but the GPUs exchange partial results twice per layer (decodeRate; llama.cpp's row
 * split, vLLM tensor parallel); 'layer' is one copy with whole layers per GPU, run one GPU after
 * another, so memory adds up but each step still runs at one GPU's speed plus the hand-overs
 * (llama.cpp's layer split, vLLM pipeline parallel); 'data' is a whole copy per GPU, each serving
 * its own sessions (one llama-server per GPU, vLLM data parallel); null means the engine uses one
 * GPU. Without an engine: the best of 'tensor' and 'layer' any engine for this machine's backends
 * offers (the readout is an upper bound until one is chosen).
 */
export function splitOf(base, engine) {
  if (engine) return engine.multiGpu?.split ?? null;
  const splits = enginesForBackends(base).flatMap(splitsOf);
  return splits.includes('tensor') ? 'tensor' : splits.includes('layer') ? 'layer' : null;
}

const enginesForBackends = (base) =>
  ENGINES.filter((e) =>
    runtimesOf(e).some((r) => r.backends.some((b) => backendsOf(base).includes(b))),
  );

/** One split as an engine's docs describe it (catalog `multiGpu.splits`), or null. */
const splitEntryOf = (engine, id) => engine?.multiGpu?.splits?.find((s) => s.id === id) ?? null;

/**
 * Every split an engine's docs offer (catalog `multiGpu.splits`: llama.cpp --split-mode layer or
 * row, vLLM tensor or pipeline parallel), its default first; [] for an engine that uses one GPU.
 */
export const splitsOf = (engine) =>
  engine?.multiGpu?.splits?.map((s) => s.id) ??
  (engine?.multiGpu?.split ? [engine.multiGpu.split] : []);

/**
 * The split one engine runs on a machine: the one chosen for the machine (`hw.splitChosen`,
 * machineOf) where the engine offers it, else the engine's default; without an engine, the
 * machine's. null: this engine cannot split that way, or uses one GPU.
 */
function splitFor(engine, hw) {
  if (!engine) return hw.split;
  if (hw.splitChosen) return splitsOf(engine).includes(hw.splitChosen) ? hw.splitChosen : null;
  return engine.multiGpu?.split ?? null;
}

const GT_PER_LANE = { 3: 8, 4: 16, 5: 32 };
/** One-way PCIe payload rate (GB/s), Gen 3–5: lanes × GT/s × 128/130 ÷ 8 bits. */
export const pcieGBs = (gen, lanes) =>
  GT_PER_LANE[gen] && lanes > 0 ? (lanes * GT_PER_LANE[gen] * 128) / 130 / 8 : null;

/** The host (board, CPU, memory) of a machine: an id in catalog `hosts`, or a host record. */
export const hostOf = (base) =>
  base.host && typeof base.host === 'object' ? base.host : (HOSTS.get(base.host) ?? null);

/**
 * System RAM of a machine with `ramGb` installed: the host's documented population for that size
 * (DIMMs, populated channels, DIMMs per channel, MT/s from the CPU and board tables) and its peak
 * bandwidth, populated channels × MT/s × 8 bytes. More DIMMs per channel lower the MT/s; more
 * DIMMs never add channels. A machine without a host in the catalog gets the generic assumption
 * (`assumed`). `gbs` null: the host is known but this size is not one of its populations.
 */
export function hostMemoryOf(base, ramGb) {
  if (!(ramGb > 0)) return null;
  // Fixed host memory with its own documented bandwidth (catalog `hostRamGBs`).
  if (base.hostRamGBs)
    return {
      gbs: base.hostRamGBs,
      assumed: false,
      hostId: null,
      label: base.hostRamLabel ?? null,
      note: base.hostRamNote ?? null,
      source: base.gpuBandwidthSource ?? null,
      fixed: true,
    };
  const host = hostOf(base);
  if (!host?.memory)
    return { gbs: A.systemRamBandwidthGBs, assumed: true, hostId: null, note: null };
  const facts = {
    hostId: host.id,
    label: host.label,
    channelsWired: host.memory.channels,
    note: host.memory.note,
    source: host.memory.source,
    assumed: false,
  };
  const row = host.memory.populations.find((r) => ramGb > r.fromGb && ramGb <= r.upToGb);
  if (!row) return { ...facts, gbs: null };
  return {
    ...facts,
    gbs: (row.channels * row.mts * 8) / 1000,
    channels: row.channels,
    dimms: row.dimms,
    dimmsPerChannel: row.dimmsPerChannel,
    mts: row.mts,
  };
}

/**
 * PCIe links of the first `gpus` GPUs: the host's slot configuration (`slots` names one, else the
 * first with enough slots), each link at the lower generation and width of slot and card. Without
 * slot facts every GPU runs at its card's own interface (`assumed`); null when neither is known.
 */
export function gpuLinksOf(base, gpus, slots = null) {
  const card = base.gpuLink ?? null;
  const config = hostOf(base)?.slots?.find((s) =>
    slots ? s.id === slots : s.links.length >= gpus,
  );
  const wired = config && config.links.length >= gpus ? config.links.slice(0, gpus) : null;
  const raw =
    wired ??
    (card ? Array.from({ length: gpus }, () => ({ gen: card.gen, lanes: card.lanes })) : null);
  if (!raw) return null;
  const links = raw.map((l) => {
    const gen = Math.min(l.gen, card?.gen ?? l.gen);
    const lanes = Math.min(l.lanes, card?.lanes ?? l.lanes);
    return { gen, lanes, root: l.root ?? null, gbs: pcieGBs(gen, lanes) };
  });
  return { links, slots: wired ? config.id : null, assumed: !wired };
}

/**
 * The path between GPUs for tensor-parallel exchanges and layer hand-overs: NVLink where the card
 * has it (catalog `nvlink`), else PCIe at the slowest GPU's link. Peer-to-peer over PCIe is
 * assumed where the host does not say (`p2pNote`); a host without it stages each copy through
 * system memory, which crosses PCIe twice (half the rate, twice the fixed cost).
 */
function gpuPathOf(base, gpus, links, link = null) {
  if (link !== 'pcie' && base.nvlink?.oneWayGBs && gpus <= (base.nvlink.maxGpus ?? 2))
    return {
      kind: 'nvlink',
      gbs: base.nvlink.oneWayGBs,
      latencyUs: A.nvlinkLatencyUs,
      p2pKnown: true,
    };
  if (link === 'nvlink') return null;
  if (!links?.length || links.some((l) => !l.gbs)) return null;
  const gbs = Math.min(...links.map((l) => l.gbs));
  const p2p = hostOf(base)?.p2p ?? null;
  return p2p === false
    ? { kind: 'staged', gbs: gbs / 2, latencyUs: 2 * A.pcieLatencyUs, p2pKnown: true }
    : { kind: 'pcie', gbs, latencyUs: A.pcieLatencyUs, p2pKnown: p2p === true };
}

/**
 * One machine as the estimator sees it. `count` is what the catalog's `scaleOut.unit` says:
 * GPUs inside this machine ('gpu': desktops, workstations) or identical machines ('machine':
 * Macs, mini PCs, servers), each holding its own copy of the model. Machines with a fixed GPU
 * count (`gpusPerMachine`, e.g. an 8-GPU server) always have that many. Memory is per machine;
 * bandwidth and compute are per GPU (decodeRate combines them by placement); `machines` says how
 * many copies serve sessions side by side. A dedicated-GPU machine also carries its host: system
 * RAM bandwidth for the RAM size (`hostMemory`), each GPU's PCIe link (`links`; `slots` names one
 * of the host's slot configurations) and the path between GPUs (`gpuPath`). `split` ('tensor' |
 * 'layer' | 'data') chooses how several GPUs share the model where the engine offers it (else its
 * default); 'data' puts a copy on every GPU (`copies`), whose weights and overhead then count once
 * per GPU. `link` chooses the path between them: 'nvlink', 'pcie' (PCIe even where NVLink exists)
 * or the id of one of the host's slot configurations.
 */
export function machineOf(
  base,
  { ram = null, count = 1, engine = null, slots = null, split = null, link = null } = {},
) {
  const unit = base.scaleOut?.unit ?? 'machine';
  const n = Math.max(1, Math.floor(Number(count) || 1));
  const gpus = base.gpusPerMachine ?? (unit === 'gpu' ? n : 1);
  const splitChosen = gpus > 1 && SPLIT_IDS.includes(split) ? split : null;
  const chosenOk = splitChosen && (!engine || splitsOf(engine).includes(splitChosen));
  const splitNow =
    gpus > 1 ? (chosenOk ? splitChosen : splitChosen ? null : splitOf(base, engine)) : null;
  // Memory the machine always has next to its GPU (catalog `hostRamGb`: DGX Station's LPDDR5X)
  // is separate from configurable RAM; a spill may use either.
  const ramGb = base.ramConfigurable && ram != null ? Number(ram) : (base.hostRamGb ?? null);
  const dedicated = base.memory === 'dedicated';
  const slotId = link && link !== 'pcie' && link !== 'nvlink' ? link : slots;
  const wiring = dedicated ? gpuLinksOf(base, gpus, slotId) : null;
  return {
    ...base,
    ramGb,
    gpus,
    split: splitNow,
    // Copies of the model in this machine: one per GPU for a data-parallel split, else one.
    copies: splitNow === 'data' ? gpus : 1,
    splitChosen,
    linkChosen: gpus > 1 ? link : null,
    machines: unit === 'machine' ? n : 1,
    // The engine whose measured decode calibration applies (decodeRate); null = not chosen.
    engineId: engine?.id ?? null,
    vramGb: dedicated ? base.vramGb * (splitNow || gpus === 1 ? gpus : 1) : base.vramGb,
    hostMemory: dedicated ? hostMemoryOf(base, ramGb) : null,
    links: wiring?.links ?? null,
    linksAssumed: wiring?.assumed ?? null,
    slots: wiring?.slots ?? null,
    gpuPath: dedicated && gpus > 1 ? gpuPathOf(base, gpus, wiring?.links, link) : null,
  };
}

/**
 * What a multi-GPU build can choose (QA wow12): the splits the engine's docs offer (each with its
 * setting and source; `supported` false for one the engine lacks) and the paths between the GPUs
 * (NVLink where the card has it; PCIe through each of the host's slot configurations that seats
 * `count` GPUs; `available` false with `why` otherwise). `current` marks what machineOf picks
 * unasked. null for a single GPU or a machine whose GPU count is fixed by the catalog.
 */
export function multiGpuOptions(hwId, count, engineId = null) {
  const base = HARDWARE_BY_ID.get(hwId);
  if (!base) return null;
  const engine = engineId ? (ENGINE_BY_ID.get(engineId) ?? null) : null;
  const hw = machineOf(base, { count, engine });
  if (!(hw.gpus > 1)) return null;
  const offered = engine
    ? (engine.multiGpu?.splits ?? (engine.multiGpu?.split ? [{ id: engine.multiGpu.split }] : []))
    : [];
  const offeredAnywhere = engine ? null : enginesForBackends(base).flatMap(splitsOf);
  const splits = SPLIT_IDS.map((id) => {
    const s = offered.find((x) => x.id === id);
    return {
      id,
      // The engine's own name for it (llama.cpp row split, vLLM pipeline parallel), else the kind.
      label: s?.label ?? SPLIT_LABEL[id],
      kind: SPLIT_LABEL[id],
      note: s?.note ?? null,
      setting: s?.setting ?? null,
      supported: engine ? Boolean(s) : offeredAnywhere.includes(id),
      source: s?.source ?? engine?.multiGpu?.source ?? null,
      current: hw.split === id,
    };
  });
  const nv = base.nvlink?.oneWayGBs ? base.nvlink : null;
  const links = [
    {
      id: 'nvlink',
      label: 'NVLink',
      kind: 'nvlink',
      gbs: nv?.oneWayGBs ?? null,
      available: Boolean(nv && hw.gpus <= (nv.maxGpus ?? 2)),
      why: nv ? (hw.gpus <= (nv.maxGpus ?? 2) ? null : 'too_many_gpus') : 'no_nvlink',
      current: hw.gpuPath?.kind === 'nvlink',
    },
  ];
  const host = hostOf(base);
  const configs = (host?.slots ?? []).filter((s) => s.links.length >= hw.gpus);
  if (configs.length)
    for (const s of configs) {
      const m = machineOf(base, { count, engine, link: s.id });
      links.push({
        id: s.id,
        label: `PCIe ${s.links
          .slice(0, hw.gpus)
          .map((l) => `${l.gen}.0 x${l.lanes}${l.root === 'chipset' ? ' via chipset' : ''}`)
          .join(' + ')}`,
        kind: m.gpuPath?.kind ?? 'pcie',
        gbs: m.gpuPath?.gbs ?? null,
        lanes: m.links?.map((l) => `Gen ${l.gen} x${l.lanes}`) ?? [],
        available: m.gpuPath != null,
        why: m.gpuPath ? null : 'link_unknown',
        current: hw.gpuPath?.kind !== 'nvlink' && hw.slots === s.id,
        source: s.source ?? null,
      });
    }
  else
    links.push({
      id: 'pcie',
      label: 'PCIe',
      kind: 'pcie',
      gbs: machineOf(base, { count, engine, link: 'pcie' }).gpuPath?.gbs ?? null,
      available: base.gpuLink != null,
      why: base.gpuLink ? null : 'link_unknown',
      current: hw.gpuPath?.kind !== 'nvlink',
      assumed: true,
    });
  return { gpus: hw.gpus, splits, links };
}

/**
 * KV-cache options of an engine (catalog `kvCache.options`: llama.cpp -ctk/-ctv, Ollama
 * OLLAMA_KV_CACHE_TYPE, mlx-lm --kv-bits, vLLM --kv-cache-dtype); [] where its docs give none.
 */
export const kvOptionsOf = (engine) => engine?.kvCache?.options ?? [];

/**
 * One KV-cache option of an engine as the formulas use it: its bytes per element and, for a
 * quantized cache, the tokens kept at 16 bits first (`startTokens`, mlx-lm --quantized-kv-start).
 * `id` null: the engine's default. null when the engine does not offer that option.
 */
export function kvOptionOf(engine, id = null) {
  const opts = kvOptionsOf(engine);
  const o = id == null ? opts.find((x) => x.default) : opts.find((x) => x.id === String(id));
  if (!o) return null;
  return { ...o, startTokens: o.bits < 16 ? (engine.kvCache.startTokens ?? 0) : 0 };
}

/**
 * KV cache of one session holding `tokens` (GB); null when the model's cache shape is not in the
 * catalog. Standard attention keeps a key and a value per KV head: 2 × layers × kvHeads × headDim
 * elements per token. Multi-head latent attention (catalog `kv.mla`, from config.json
 * kv_lora_rank and qk_rope_head_dim) keeps one compressed latent plus the decoupled RoPE key
 * instead: (kvLoraRank + ropeHeadDim) × layers elements per token (DeepSeek-V2, arXiv:2405.04434,
 * §2.1 and Table 1). Elements are `kvBytesPerElement` bytes each (16-bit), or the bytes of a
 * quantized option `kv` (kvOptionOf) past its first `startTokens` tokens.
 */
export function kvCacheGb(model, tokens, kv = null) {
  if (!model.kv) return null;
  const { layers, kvHeads, headDim, mla, window } = model.kv;
  const bytes = kv?.bytesPerElement ?? A.kvBytesPerElement;
  // Bytes of `n` cached entries at `perToken` elements each: the first `wide` stay 16-bit.
  // `wide` counts entries; default the first `startTokens` tokens (one entry per token).
  const bytesOf = (perToken, n, wide = Math.min(n, kv?.startTokens ?? 0)) =>
    perToken * (wide * A.kvBytesPerElement + (n - wide) * bytes);
  const perToken = mla
    ? layers * (mla.kvLoraRank + mla.ropeHeadDim)
    : 2 * layers * kvHeads * headDim;
  // Sliding-window layers (catalog `kv.window`, from config.json layer_types / sliding_window)
  // keep only the last `window.tokens` tokens: a second term capped by the window.
  const local = window
    ? bytesOf(2 * window.layers * window.kvHeads * window.headDim, Math.min(tokens, window.tokens))
    : 0;
  // A sparse-attention indexer keeps its own key cache (catalog `kv.indexer`, from config.json
  // index_head_dim / index_kpool): keys only, one per `compression` tokens.
  const ix = model.kv.indexer;
  const indexer = ix
    ? bytesOf(
        ix.layers * (ix.kvHeads ?? 1) * ix.headDim,
        Math.ceil(tokens / (ix.compression ?? 1)),
        // --quantized-kv-start counts original tokens: they stay 16-bit in the compressed index too.
        Math.ceil(Math.min(tokens, kv?.startTokens ?? 0) / (ix.compression ?? 1)),
      )
    : 0;
  // Recurrent (linear-attention) layers keep a fixed state per session, whatever the context
  // (catalog `kv.state`, its own precision: not the cache quantization).
  const state = stateBytesOf(model.kv.state);
  return (bytesOf(perToken, tokens) + local + indexer + state) / 1e9;
}

/** Bytes of the fixed per-session recurrent state the catalog sizes; 0 for the part it does not. */
function stateBytesOf(s) {
  if (!s) return 0;
  if (s.bytesPerLayer != null) return s.layers * s.bytesPerLayer;
  // Elements known, element size sourced (`bytesPerElement`).
  if (s.elementsPerLayer != null && s.bytesPerElement != null)
    return s.layers * s.elementsPerLayer * s.bytesPerElement;
  return 0;
}

/**
 * True when the model keeps a recurrent state per session whose size the catalog cannot give
 * (unsourced dtype, or a config not read): kvCacheGb is then a lower bound, so no placement may
 * be called a fit from it. The state is per session, so more sessions only widen the gap.
 */
export function kvIsLowerBound(model) {
  const s = model.kv?.state;
  return (
    Boolean(s) &&
    s.bytesPerLayer == null &&
    (s.elementsPerLayer == null || s.bytesPerElement == null)
  );
}

/**
 * What kind of model this is for the formulas: 'known' (a mixture of experts with expert counts),
 * 'unknown' (a mixture of experts whose counts are not recorded: `experts: null` with fewer
 * active than total parameters) or 'dense'. A dense model never pays routing costs, whether its
 * record omits `experts` or sets it null.
 */
export function moeKindOf(model) {
  if (model.experts?.total && model.experts?.active) return 'known';
  const active = model.activeParamsB ?? model.paramsB;
  return model.experts !== undefined && active < model.paramsB ? 'unknown' : 'dense';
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
  if (sessions <= 1 || active >= total || moeKindOf(model) === 'dense')
    return artifact.gb * (active / total);
  if (!model.experts?.total || !model.experts?.active) return null;
  const { total: E, active: k } = model.experts;
  const perExpert = (total - active) / (E - k);
  const shared = active - k * perExpert;
  const touched = E * (1 - (1 - k / E) ** sessions);
  return (artifact.gb * (shared + touched * perExpert)) / total;
}

/**
 * Bytes of an MoE artifact in shared weights (attention, embeddings, router, shared experts) and
 * in routed experts, scaled from parameter counts: per expert (total − active) ÷ (E − k), shared =
 * active − k × per expert. null when the expert counts are unknown.
 */
export function expertBytesOf(model, artifact) {
  if (!model.experts?.total || !model.experts?.active || !model.activeParamsB) return null;
  const { total: E, active: k } = model.experts;
  const perExpert = (model.paramsB - model.activeParamsB) / (E - k);
  const scale = artifact.gb / model.paramsB;
  return {
    sharedGb: (model.activeParamsB - k * perExpert) * scale,
    expertGb: E * perExpert * scale,
  };
}

const ENGINE_BY_ID = new Map(ENGINES.map((e) => [e.id, e]));

/**
 * Weights one GPU holds with a copy per GPU (`hw.copies`, data parallel): the whole file, except
 * where the engine shards a mixture-of-experts model's expert layers over all ranks (catalog
 * split `moeExperts: "tensor"`; vLLM: "expert layers form a tensor parallel group of size DP ×
 * TP"): then the shared weights plus 1/copies of the experts.
 */
export function copyWeightsGb(model, artifact, hw) {
  const copies = hw.copies ?? 1;
  const engine = hw.engineId ? ENGINE_BY_ID.get(hw.engineId) : null;
  const ex =
    copies > 1 && splitEntryOf(engine, 'data')?.moeExperts === 'tensor'
      ? expertBytesOf(model, artifact)
      : null;
  return ex ? ex.sharedGb + ex.expertGb / copies : artifact.gb;
}

/**
 * Measured calibration of one engine on one class of machine (catalog hardware `speedClass`):
 * the engine's own `calibration.classes` entry, else that of the engine whose kernels it runs
 * (`calibration.classesFrom`: Ollama and LM Studio run llama.cpp's GGML kernels), else the
 * nearest measured class the engine has (`assumptions.nearestSpeedClass`, in order), whose values
 * are then used at low confidence and named (`nearest`), else null.
 */
export function classCalibrationOf(engine, speedClass) {
  if (!engine || !speedClass) return null;
  const of = (cls) =>
    engine.calibration?.classes?.[cls] ??
    ENGINE_BY_ID.get(engine.calibration?.classesFrom)?.calibration?.classes?.[cls] ??
    null;
  const own = of(speedClass);
  if (own) return own;
  for (const cls of A.nearestSpeedClass?.[speedClass] ?? []) {
    const k = of(cls);
    // A class entry without fitted values (vLLM on DGX Spark) has nothing to lend.
    if (k?.decodeEfficiency == null) continue;
    // Only the fitted values travel; the row counts and held-out errors are the other class's.
    const lent = Object.fromEntries(
      [
        'decodeEfficiency',
        'layerUs',
        'moeLayerUs',
        'kvReadFactor',
        'prefillUtilisation',
        'prefillMoeUtilisation',
      ]
        .filter((key) => k[key] != null)
        .map((key) => [key, k[key]]),
    );
    return { ...lent, confidence: 'low', prefillConfidence: 'low', nearest: cls };
  }
  return null;
}

/**
 * Decode calibration of one engine on one machine (LOAD_MODEL.md §7): its measured share of peak
 * bandwidth (`decodeEfficiency`), a fixed cost per layer and decode step (`layerUs`: kernel
 * dispatch and the small per-layer kernels a byte count does not see) and, for mixture-of-experts
 * models (an `experts` record), a further cost per MoE layer (`moeLayerUs`: routing, top-k and the
 * gathered expert kernels), each fitted per class of machine (classCalibrationOf), else the
 * engine's all-class fit, else the generic assumption. KV-cache bytes are read `kvReadFactor`
 * times slower than weights where measured. Layer costs need the model's block count (`shape`);
 * without it they are left out and the speed is an upper bound (`layerCostNote`). `confidence`
 * is the class entry's (from its held-out error), 'low' without one.
 */
function calibrationOf(engine, model, hw) {
  const k = classCalibrationOf(engine, hw?.speedClass);
  const moe = moeKindOf(model) !== 'dense';
  const layerUs = k?.layerUs ?? engine?.layerUs ?? 0;
  const moeLayerUs = moe ? (k?.moeLayerUs ?? engine?.moeLayerUs ?? 0) : 0;
  const blocks = model.shape?.blocks ?? null;
  return {
    engineId: engine?.id ?? null,
    speedClass: k ? hw.speedClass : null,
    // The measured class whose values stand in (assumptions.nearestSpeedClass), else null.
    nearest: k?.nearest ?? null,
    // Where the efficiency comes from: this class of machine, the engine's all-class fit, or the
    // generic assumption (the derivation panel names it with the confidence).
    stratum:
      k?.decodeEfficiency != null
        ? 'class'
        : engine?.decodeEfficiency != null
          ? 'engine'
          : 'assumption',
    efficiency: k?.decodeEfficiency ?? engine?.decodeEfficiency ?? A.decodeEfficiency,
    kvFactor: k?.kvReadFactor ?? 1,
    layerUs,
    moeLayerUs,
    blocks,
    // Blocks that pay `moeLayerUs` (routing): every block dispatches, only these route.
    moeBlocks: moe ? (model.shape?.moeBlocks ?? blocks) : 0,
    stepSeconds:
      blocks == null
        ? 0
        : (blocks * layerUs + (moe ? (model.shape?.moeBlocks ?? blocks) : 0) * moeLayerUs) / 1e6,
    stepKnown: blocks != null || layerUs + moeLayerUs === 0,
    confidence: k?.confidence ?? 'low',
  };
}

/**
 * Sessions an engine serves at once out of the box (catalog `concurrency.default`: llama-server
 * `--parallel`, `OLLAMA_NUM_PARALLEL`, LM Studio's Max Concurrent Predictions, mlx_lm
 * `--decode-concurrency`, vLLM `--max-num-seqs`, which is larger on GPUs of 70 GiB or more); 1
 * for a format it does not batch; null when its docs give no fixed default.
 */
export function defaultSlotsOf(engine, format, hw = null) {
  if (!engine) return null;
  if (sessionLimit(engine, format) === 1) return 1;
  const c = engine.concurrency ?? {};
  const perGpuGb = hw
    ? hw.memory === 'unified'
      ? hw.unifiedGb
      : hw.vramGb / (hw.split ? (hw.gpus ?? 1) : 1)
    : 0;
  if (c.defaultLargeGpu && perGpuGb >= 70 * 1.073741824) return c.defaultLargeGpu;
  // A default the docs tie to the free memory of a backend (Ollama's MLX runner on Metal).
  if (c.defaultVaries?.some((v) => v.format === format && backendsOf(hw ?? {}).includes(v.backend)))
    return null;
  return c.default ?? null;
}

/** One copy of `bytes` over a link: its latency floor plus bytes at its one-way rate. */
const transfer = (bytes, gbs, latencyUs) => latencyUs * 1e-6 + bytes / (gbs * 1e9);

/**
 * All-reduce of `bytes` across `k` GPUs on `path`: a latency floor per collective plus the ring's
 * 2(k − 1)/k × bytes at the path's one-way rate (BUILD_MODEL §3; NCCL's bus-bandwidth factor).
 * Small decode messages pay mostly the floor; prompt-sized messages pay mostly the link rate.
 */
export function allReduceSeconds(path, k, bytes) {
  if (k <= 1) return 0;
  return path.latencyUs * 1e-6 + ((2 * (k - 1)) / k) * (bytes / (path.gbs * 1e9));
}

/**
 * The ways an engine can keep the system-RAM part of an offloaded placement (catalog
 * `offloadModes`), the one keeping the least on the CPU first. 'experts' (llama.cpp --n-cpu-moe,
 * LM Studio's all-experts switch): attention, shared weights, KV and overhead stay on the GPU and
 * the routed experts of the first layers sit in RAM; possible when the GPU holds everything else.
 * 'layers' (-ngl, every engine that offloads): whole layers, weights and their KV, in RAM.
 * `share`: share of the expert bytes, or of the layer bytes, kept in system RAM.
 */
function offloadPlansOf(model, p, hw, engine) {
  const plans = [];
  const how = engine?.offloadModes?.experts ?? null;
  const ex = how ? expertBytesOf(model, p.artifact) : null;
  if (ex) {
    const share = how === 'all' ? 1 : Math.min(1, p.ramGb / ex.expertGb);
    const ramFree = (hw.ramGb ?? 0) - A.osRamGb;
    if (p.totalGb - share * ex.expertGb <= p.poolGb + 1e-9 && share * ex.expertGb <= ramFree)
      plans.push({ mode: 'experts', share, ex });
  }
  plans.push({ mode: 'layers', share: Math.min(1, p.ramGb / (p.totalGb - A.engineOverheadGb)) });
  return plans;
}

/**
 * One decode step of `sessions` streams with one engine, by placement (BUILD_MODEL §3). Each
 * option gives seconds on GPU memory (bytes ÷ per-GPU bandwidth × the engine's efficiency), GPU
 * compute, system RAM and links; the step is max(GPU memory, compute) + RAM + links + the
 * engine's fixed per-layer costs (calibrationOf), because these stages run one after another for
 * one token. `kvBytes` is the KV cache read per step; its time counts the class's KV-read factor.
 */
function rateFor(model, p, hw, engine, sessions, kvBytes) {
  const c = calibrationOf(engine, model, hw);
  const kvGb = kvBytes * c.kvFactor;
  const N = hw.gpus ?? 1;
  const split = N > 1 ? splitFor(engine, hw) : null;
  if (N > 1 && !split) return null;
  // An engine that cannot keep part of a model in system RAM cannot run an offloaded placement.
  if (p.ramGb > 0 && engine?.offload === false) return null;
  const bw = hw.gpuBandwidthGBs;
  const H = model.shape?.hidden ?? null;
  const path = hw.gpuPath;
  const keys = [];
  const notes = [];
  if (!c.stepKnown) keys.push('layerCostNote');
  const computeOf = (b, ranks = 1) =>
    hw.tflopsFp16
      ? (2 * (model.activeParamsB ?? model.paramsB) * 1e9 * b) /
        (ranks * hw.tflopsFp16 * 1e12 * A.computeUtilisation)
      : null;
  const option = (o) => ({
    c,
    ...o,
    keys,
    notes,
    step:
      Math.max(o.gpuSeconds, o.computeSeconds ?? 0) +
      (o.hostSeconds ?? 0) +
      (o.linkSeconds ?? 0) +
      c.stepSeconds,
  });
  const pathKeys = () => {
    keys.push(path.kind === 'nvlink' ? 'nvlinkLatencyUs' : 'pcieLatencyUs');
    if (!path.p2pKnown) keys.push('p2pNote');
    if (hw.linksAssumed) keys.push('gpuLinkNote');
  };
  // A layer split hands one hidden state per stream of the batch from each GPU to the next.
  const handOver = (b = sessions) =>
    N > 1 ? (N - 1) * transfer(b * H * A.activationBytes, path.gbs, path.latencyUs) : 0;

  // A whole copy on every GPU (one llama-server per GPU, vLLM data parallel): each copy serves
  // its share of the sessions at one GPU's speed and nothing crosses between GPUs. Each copy must
  // fit its GPU (placeArtifact), so none spills to system RAM. Where the engine shards a
  // mixture-of-experts model's expert layers over all ranks (catalog split `moeExperts`), each
  // GPU reads its copy's shared weights plus 1/N of the experts every rank's tokens touch, and
  // every block ends in two all-reduces of all ranks' hidden states (low confidence).
  if (split === 'data') {
    if (p.ramGb > 0) return null;
    const b = Math.ceil(sessions / N);
    const kv = kvGb * (b / sessions);
    keys.push('replicasNote');
    const ex =
      splitEntryOf(engine, 'data')?.moeExperts === 'tensor'
        ? expertBytesOf(model, p.artifact)
        : null;
    if (ex) {
      if (!path || H == null) return null;
      const all = weightsReadGb(model, p.artifact, sessions);
      if (all == null) return null;
      const W = ex.sharedGb + Math.max(0, all - ex.sharedGb) / N;
      keys.push('tpActivationBytes');
      pathKeys();
      const peak = (W + kv) / bw;
      return option({
        placement: 'gpu',
        plan: { tensorParallel: 1, replicas: N, pipeline: 1 },
        peakSeconds: peak,
        gpuSeconds: peak / c.efficiency,
        computeSeconds: computeOf(b),
        linkSeconds:
          2 * model.shape.blocks * allReduceSeconds(path, N, sessions * H * A.tpActivationBytes),
        weightsGb: W,
        kvGb: kv,
        linkGBs: path.gbs,
        confidence: 'low',
      });
    }
    const W = weightsReadGb(model, p.artifact, b);
    if (W == null) return null;
    const peak = (W + kv) / bw;
    return option({
      placement: 'gpu',
      plan: { tensorParallel: 1, replicas: N, pipeline: 1 },
      peakSeconds: peak,
      gpuSeconds: peak / c.efficiency,
      computeSeconds: computeOf(b),
      weightsGb: W,
      kvGb: kv,
    });
  }

  // Part of the model in system RAM: the CPU reads it from host DRAM, each layer the CPU runs
  // costs a measured fixed time (`hostStageMs`: thread hand-over and synchronisation), and the
  // hidden states cross PCIe at every GPU↔CPU boundary: twice per offloaded block of layers, or
  // twice per layer whose MoE experts are offloaded. The engine uses whichever of its offload
  // modes is faster. CPU compute is not sourced, so the RAM part is a bound.
  if (p.ramGb > 0) {
    const host = hw.hostMemory;
    const link = hw.links?.[0];
    if (!host?.gbs || !link?.gbs || H == null || (N > 1 && !path)) return null;
    const W = weightsReadGb(model, p.artifact, sessions);
    if (W == null) return null;
    keys.push('hostDecodeEfficiency', 'hostStageMs', 'hostComputeNote', 'activationBytes');
    keys.push('pcieLatencyUs');
    if (host.assumed) keys.push('systemRamBandwidthGBs');
    else if (host.note) notes.push(host.note);
    if (hw.linksAssumed) keys.push('gpuLinkNote');
    if (N > 1) {
      keys.push('layerSplitNote');
      pathKeys();
    }
    const compute = computeOf(sessions);
    const hop = transfer(sessions * H * A.activationBytes, link.gbs, A.pcieLatencyUs);
    return offloadPlansOf(model, p, hw, engine)
      .map((off) => {
        const experts = off.mode === 'experts';
        const touched = experts ? Math.max(0, W - off.ex.sharedGb) : 0;
        const gpuGb = experts
          ? off.ex.sharedGb + kvGb + (1 - off.share) * touched
          : (1 - off.share) * (W + kvGb);
        const hostGb = experts ? off.share * touched : off.share * (W + kvGb);
        const cpuLayers = Math.ceil(off.share * model.shape.blocks);
        return option({
          placement: off.mode,
          plan: { tensorParallel: 1, replicas: 1, pipeline: N, ramShare: off.share },
          peakSeconds: gpuGb / bw,
          gpuSeconds: gpuGb / bw / c.efficiency,
          computeSeconds: compute == null ? null : (compute * gpuGb) / (gpuGb + hostGb),
          hostSeconds:
            hostGb / (host.gbs * A.hostDecodeEfficiency) + (cpuLayers * A.hostStageMs) / 1000,
          linkSeconds: 2 * (experts ? cpuLayers : 1) * hop + handOver(),
          weightsGb: W,
          kvGb,
          hostGBs: host.gbs,
          linkGBs: link.gbs,
        });
      })
      .reduce((a, b) => (b.step < a.step ? b : a));
  }

  // All in GPU memory: one GPU, one unified pool, or a layer split (stages run in turn). An
  // engine that keeps several batches in flight across the stages (catalog split `microBatches`:
  // vLLM pipeline parallel) runs up to one batch per GPU at once: each stream's step still passes
  // every stage, but over a batch of ⌈n ÷ batches⌉ streams; llama.cpp's layer split runs all its
  // sessions as one batch. Without a measurement the micro-batched case is low confidence.
  if (N === 1 || split === 'layer') {
    if (N > 1 && (!path || H == null)) return null;
    const batches =
      N > 1 && splitEntryOf(engine, 'layer')?.microBatches ? Math.min(N, sessions) : 1;
    const b = Math.ceil(sessions / batches);
    const W = weightsReadGb(model, p.artifact, b);
    if (W == null) return null;
    if (N > 1) {
      keys.push(batches > 1 ? 'pipelineBatchesNote' : 'layerSplitNote', 'activationBytes');
      pathKeys();
    }
    const kv = kvGb * (b / sessions);
    const peak = (W + kv) / bw;
    return option({
      placement: N > 1 ? 'pipeline' : p.fit === 'unified' ? 'unified' : 'gpu',
      plan: { tensorParallel: 1, replicas: 1, pipeline: N, ...(batches > 1 ? { batches } : {}) },
      peakSeconds: peak,
      gpuSeconds: peak / c.efficiency,
      computeSeconds: computeOf(b),
      linkSeconds: handOver(b),
      weightsGb: W,
      kvGb: kv,
      linkGBs: N > 1 ? path.gbs : null,
      ...(N > 1 && splitEntryOf(engine, 'layer')?.microBatches ? { confidence: 'low' } : {}),
    });
  }

  // Tensor parallel: one copy over all N GPUs. Each GPU reads 1/N of the weights and every block
  // ends in two all-reduces of one hidden state per stream (vLLM: the KV heads are split too).
  // llama.cpp's row split (catalog split `kvOn: "main"`) keeps the KV cache on the main GPU, which
  // reads all of it besides its rows; its exchanges are charged as the all-reduces. No measurement
  // on the catalog's GPUs backs either over PCIe: low confidence.
  if (!path || H == null) return null;
  const W = weightsReadGb(model, p.artifact, sessions);
  if (W == null) return null;
  const kvMain = splitEntryOf(engine, 'tensor')?.kvOn === 'main';
  const peak = (W / N + (kvMain ? kvGb : kvGb / N)) / bw;
  keys.push('tpActivationBytes');
  if (kvMain) keys.push('rowSplitNote');
  pathKeys();
  return option({
    placement: 'tensor',
    plan: { tensorParallel: N, replicas: 1, pipeline: 1 },
    peakSeconds: peak,
    gpuSeconds: peak / c.efficiency,
    computeSeconds: computeOf(sessions, N),
    linkSeconds:
      2 * model.shape.blocks * allReduceSeconds(path, N, sessions * H * A.tpActivationBytes),
    weightsGb: W,
    kvGb,
    linkGBs: path.gbs,
    confidence: 'low',
  });
}

/**
 * Decode speed of a placement serving `p.sessions` sessions together (continuous batching), by
 * where its bytes live (rateFor): all in one GPU or one unified pool (weights + KV at the
 * engine's measured share of peak bandwidth, `decodeEfficiency`); part in system RAM (layers or
 * MoE experts read by the CPU from host DRAM, populated channels × MT/s × 8 bytes, plus PCIe
 * hand-overs); a layer split over GPUs (stages in turn, no speed-up for one stream; vLLM's
 * pipeline keeps one batch per GPU in flight); tensor parallel, one copy over all GPUs (bandwidth
 * and compute divide by the GPUs, plus two all-reduces per block over PCIe or NVLink; llama.cpp's
 * row split reads the KV cache on its main GPU); or a copy per GPU, each serving its share of the
 * sessions at one GPU's speed. A step is also capped by compute: 2 × active
 * parameters FLOPs per token against the dense FP16/BF16 tensor rate × `computeUtilisation`
 * (only where the vendor states that rate). Each step also pays the engine's fixed per-layer
 * costs, measured per class of machine (calibrationOf: `layerUs`, and `moeLayerUs` for
 * mixture-of-experts models). The engine is the machine's (`hw.engineId`, set by machineOf);
 * without one, the engine that runs this file fastest here (an upper bound until one is chosen).
 * Each step reads the KV cache every served session holds: `kvTokens` per session (default: a
 * conversation's start, `shortContextTokens`, at most half the placement's context), at the
 * placement's KV precision (`p.kv`). `p.slots` caps the sessions served at once (an engine at its
 * default settings, defaultSlotsOf); the rest wait their turn, so the aggregate stops growing at
 * the slots. Unset: every session is served (the engine is set for them). Returns per-stream
 * tokens/s while served (steps per second), aggregate (× served sessions), `served` and
 * `waiting`, the binding limit (`bound`: bandwidth, compute, host, link), the seconds per part,
 * the placement and plan, the calibration used (`speedClass`, `confidence`), and the assumption
 * keys and host notes; null when a needed input is unknown. `kvReadGb` replaces the KV bytes
 * read per step for all `p.sessions` (the load model passes the tokens its sessions hold).
 */
export function decodeRate(model, p, hw, { kvReadGb = null, kvTokens = null } = {}) {
  // A file the chosen engine cannot run on this machine (an NVFP4 file off CUDA, MLX off Metal)
  // has no speed, whichever way the engine was selected.
  if (p.artifact && hw.engineId && !runs(ENGINE_BY_ID.get(hw.engineId), p.artifact, hw))
    return null;
  if (!FITS.has(p.fit) || !model.paramsB || !hw.gpuBandwidthGBs) return null;
  const sessions = p.sessions ?? 1;
  // Slots are per server: a copy per GPU (data parallel) has the engine's slots on each.
  const slots = p.slots > 0 ? p.slots * (hw.copies ?? 1) : 0;
  const served = slots > 0 ? Math.min(sessions, slots) : sessions;
  const ctx = p.contextTokens ?? Infinity;
  const held = Math.min(kvTokens ?? Math.min(A.shortContextTokens, ctx / 2), ctx);
  const kvAll = kvReadGb ?? (model.kv ? kvCacheGb(model, held, p.kv) * sessions : null);
  if (kvAll == null) return null;
  const kvGb = (kvAll * served) / sessions;
  const engine = hw.engineId ? ENGINE_BY_ID.get(hw.engineId) : null;
  const candidates = engine
    ? [engine]
    : p.artifact
      ? enginesFor(hw, p.artifact, p.ramGb > 0 ? p : null)
      : [];
  const options = (candidates.length ? candidates : [null])
    .map((e) => rateFor(model, p, hw, e, served, kvGb))
    .filter(Boolean);
  if (!options.length) return null;
  const best = options.reduce((a, b) => (b.step < a.step ? b : a));
  const perStream = 1 / best.step;
  const parts = {
    bandwidth: best.gpuSeconds,
    compute: best.computeSeconds ?? 0,
    host: best.hostSeconds ?? 0,
    link: best.linkSeconds ?? 0,
  };
  const offloaded = best.placement === 'layers' || best.placement === 'experts';
  return {
    perStream,
    aggregate: perStream * served,
    served,
    waiting: sessions - served,
    bound: Object.entries(parts).reduce((a, b) => (b[1] > a[1] ? b : a))[0],
    computeKnown: best.computeSeconds != null,
    hostComputeKnown: offloaded ? false : null,
    memorySeconds: best.gpuSeconds,
    computeSeconds: best.computeSeconds,
    hostSeconds: best.hostSeconds ?? 0,
    linkSeconds: best.linkSeconds ?? 0,
    stepSeconds: best.c.stepSeconds,
    peakSeconds: best.peakSeconds,
    efficiency: best.c.efficiency,
    calibratedBy: best.c.engineId,
    stratum: best.c.stratum,
    kvFactor: best.c.kvFactor,
    layerUs: best.c.layerUs,
    moeLayerUs: best.c.moeLayerUs,
    blocks: best.c.blocks,
    moeBlocks: best.c.moeBlocks,
    gpuPath: hw.gpuPath
      ? { kind: hw.gpuPath.kind, gbs: hw.gpuPath.gbs, latencyUs: hw.gpuPath.latencyUs }
      : null,
    bandwidthGBs: hw.gpuBandwidthGBs,
    speedClass: best.c.speedClass,
    nearestClass: best.c.nearest,
    // A placement no measurement backs (row split, tensor or micro-batched pipeline parallel) is
    // low confidence whatever the single-GPU calibration says.
    confidence: best.confidence ?? best.c.confidence,
    // Measured for this class of machine (not the nearest class's, the engine's all-class or the
    // generic values) and not capped to low by the placement: a speed to rank as calibrated.
    calibrated:
      best.c.stratum === 'class' &&
      !best.c.nearest &&
      (best.confidence ?? best.c.confidence) !== 'low',
    placement: best.placement,
    plan: best.plan,
    hostBandwidthGBs: best.hostGBs ?? null,
    linkGBs: best.linkGBs ?? null,
    weightsReadGb: best.weightsGb,
    kvReadGb: best.kvGb / best.c.kvFactor,
    kvTokens: kvReadGb == null ? held : null,
    assumptions: [...new Set(best.keys)],
    notes: [...new Set(best.notes)],
  };
}

/**
 * Decode speed by how full the conversations are: at their start (`shortContextTokens` of
 * cache), at half and at all of the placement's context window. Per-stream speed only falls as
 * the cache grows; the full window is the slowest point of a conversation that fills it.
 */
export function depthRates(model, p, hw) {
  const fullTokens = p.contextTokens;
  const at = (t) => decodeRate(model, p, hw, { kvTokens: t });
  // A window shorter than twice the start's cache starts at half of it.
  const halfTokens = fullTokens / 2;
  const shortTokens = Math.min(A.shortContextTokens, halfTokens);
  return {
    shortTokens,
    halfTokens,
    fullTokens,
    short: at(shortTokens),
    half: at(halfTokens),
    full: at(fullTokens),
  };
}

/**
 * Where one artifact would live on a machine, with `sessions` sessions of `contextTokens` each,
 * the KV cache at precision `kv` (kvOptionOf; null: 16-bit). Without the model's cache size
 * (kvGb null) the weights alone can only prove a miss: such a placement is 'none' when even the
 * weights do not fit, else 'unknown' (never a fit). `tps` is the speed at a conversation's start
 * and `tpsFull` when every conversation fills the window (decodeRate); `speed: false` skips them.
 * A copy per GPU (`hw.copies` > 1, data parallel) counts weights and overhead once per copy, and
 * fits only when the fullest copy (⌈sessions ÷ copies⌉ caches) fits its own GPU; it never spills.
 */
export function placeArtifact(
  model,
  artifact,
  hw,
  { reserve, contextTokens, sessions = 1, kv = null, speed = true },
) {
  const reserveGb = reserve ? A.reserveGb : 0;
  const kvPer = kvCacheGb(model, contextTokens, kv);
  const kvGb = kvPer == null ? null : kvPer * sessions;
  const copies = hw.copies ?? 1;
  const copyWeights = copyWeightsGb(model, artifact, hw);
  const totalGb = copies * (copyWeights + A.engineOverheadGb) + (kvGb ?? 0);
  // `kvLowerBound`: the recurrent state is not sized, so a fit is not confirmed (capacity.js, load.js).
  const kvLowerBound = kvIsLowerBound(model);
  // A lower bound on the cache can prove a miss, never a fit: the unsized state may not fit.
  const fitOr = (fit) => (fit === 'none' || (kvGb != null && !kvLowerBound) ? fit : 'unknown');
  const common = { artifact, sessions, kvGb, kvLowerBound, totalGb, contextTokens, kv };
  let p;
  if (hw.memory === 'unified' && hw.unifiedGb == null) {
    // Memory not published (iPhones): only a published run of this very file on this machine,
    // at a context within one depth bucket of the one asked, shows that it fits; else unknown.
    const ran = measuredFor({
      hwId: hw.id,
      modelId: MODEL_OF.get(artifact),
      artifact,
      kvTokens: contextTokens,
      sessions,
    });
    const proven = Boolean(ran && !ran.differs.includes('version'));
    p = {
      ...common,
      poolGb: null,
      gpuGb: totalGb,
      ramGb: 0,
      fit: proven ? 'unified' : 'unknown',
      fitBasis: proven ? 'measured' : 'memory_unpublished',
    };
  } else if (hw.memory === 'unified') {
    // One physical pool shared by CPU and GPU: the GPU's share of it, never pool + RAM.
    const poolGb = hw.unifiedGb * gpuShare(hw) - reserveGb;
    p = {
      ...common,
      poolGb,
      gpuGb: Math.min(totalGb, poolGb),
      ramGb: 0,
      fit: fitOr(totalGb <= poolGb ? 'unified' : 'none'),
    };
  } else {
    const poolGb = hw.vramGb - reserveGb;
    if (copies > 1) {
      const copyGb = copyWeights + A.engineOverheadGb + (kvPer ?? 0) * Math.ceil(sessions / copies);
      const copyPoolGb = poolGb / copies;
      p = {
        ...common,
        copies,
        copyGb,
        copyPoolGb,
        poolGb,
        gpuGb: Math.min(totalGb, poolGb),
        ramGb: 0,
        fit: fitOr(copyGb <= copyPoolGb ? 'gpu' : 'none'),
      };
    } else if (totalGb <= poolGb)
      p = { ...common, poolGb, gpuGb: totalGb, ramGb: 0, fit: fitOr('gpu') };
    else {
      const spillGb = totalGb - poolGb;
      const ramFreeGb = hw.ramGb ? hw.ramGb - A.osRamGb : 0;
      p = {
        ...common,
        poolGb,
        gpuGb: poolGb,
        ramGb: spillGb,
        fit: fitOr(spillGb <= ramFreeGb ? 'offload' : 'none'),
      };
    }
  }
  if (!speed) return p;
  const short = decodeRate(model, p, hw, {
    kvTokens: Math.min(A.shortContextTokens, contextTokens / 2),
  });
  return {
    ...p,
    tps: short?.perStream ?? null,
    tpsFull: decodeRate(model, p, hw, { kvTokens: contextTokens })?.perStream ?? null,
    // The winning placement's own confidence and engine: what its speed rests on (null: no speed).
    speedConfidence: short?.confidence ?? null,
    speedCalibrated: short?.calibrated ?? false,
    speedEngineId: short?.calibratedBy ?? null,
  };
}

/**
 * Seconds to read a prompt of `promptTokens`, `cachedTokens` of them already in the prefix cache
 * (BUILD_MODEL §4). Compute: 2 × active parameters per new token plus causal attention, 4 × query
 * heads × head size × (cached × new + new(new + 1)/2) on the full-attention layers, against the
 * dense FP16/BF16 tensor rate × the engine's measured prompt utilisation on that class of machine
 * (engine `calibration.classes`: `prefillUtilisation`, and `prefillMoeUtilisation` for the linear
 * work of mixture-of-experts models, whose grouped expert kernels reach less), else
 * `prefillUtilisation`. By placement: tensor parallel divides the
 * compute by the GPUs and adds two all-reduces of the prompt's hidden states per block; a layer
 * split adds one hand-over of them per GPU boundary; weights kept in system RAM cross PCIe once
 * per micro-batch (`prefillChunkTokens`) to be multiplied on the GPU. null where the vendor states
 * no tensor rate (Apple, Intel Arc, DGX Spark, DGX Station) or a link is unknown.
 */
export function prefillSeconds(model, p, hw, { promptTokens, cachedTokens = 0 }) {
  if (!FITS.has(p.fit) || !hw.tflopsFp16) return null;
  const U = Math.max(0, promptTokens - cachedTokens);
  const engine = hw.engineId ? ENGINE_BY_ID.get(hw.engineId) : null;
  const k = classCalibrationOf(engine, hw.speedClass);
  const keys = k?.prefillUtilisation ? [] : ['prefillUtilisation'];
  const uDense = k?.prefillUtilisation ?? A.prefillUtilisation;
  const uLinear = moeKindOf(model) !== 'dense' ? (k?.prefillMoeUtilisation ?? uDense) : uDense;
  const linear = 2 * (model.activeParamsB ?? model.paramsB) * 1e9 * U;
  const s = model.shape;
  const attention =
    s?.qHeads && s?.headDim && model.kv
      ? 4 * s.qHeads * s.headDim * (U * cachedTokens + (U * (U + 1)) / 2) * model.kv.layers
      : 0;
  if (attention) keys.push('attentionFlopsNote');
  const N = hw.gpus ?? 1;
  const split = N > 1 ? splitFor(engine, hw) : null;
  const rate = hw.tflopsFp16 * 1e12;
  let computeSeconds = linear / (rate * uLinear) + attention / (rate * uDense);
  let linkSeconds = 0;
  const H = s?.hidden ?? null;
  if (U > 0 && p.ramGb > 0) {
    const gbs = hw.links?.[0]?.gbs;
    if (!gbs) return null;
    const off = offloadPlansOf(model, p, hw, engine)[0];
    const ramWeightsGb =
      off.mode === 'experts'
        ? off.share * off.ex.expertGb
        : off.share * (p.totalGb - A.engineOverheadGb - (p.kvGb ?? 0));
    linkSeconds =
      Math.ceil(U / A.prefillChunkTokens) * transfer(ramWeightsGb * 1e9, gbs, A.pcieLatencyUs);
    keys.push('prefillOffloadNote', 'prefillChunkTokens');
  } else if (U > 0 && N > 1 && split === 'tensor') {
    if (!hw.gpuPath || H == null) return null;
    computeSeconds /= N;
    linkSeconds = 2 * s.blocks * allReduceSeconds(hw.gpuPath, N, U * H * A.tpActivationBytes);
    keys.push('tpActivationBytes');
  } else if (U > 0 && N > 1 && split === 'layer') {
    if (!hw.gpuPath || H == null) return null;
    linkSeconds =
      (N - 1) * transfer(U * H * A.activationBytes, hw.gpuPath.gbs, hw.gpuPath.latencyUs);
    keys.push('layerSplitNote', 'activationBytes');
  }
  return { seconds: computeSeconds + linkSeconds, computeSeconds, linkSeconds, assumptions: keys };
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
 * The version "best quality" suggests among placements that fit (largest first), and why: the
 * largest of `defaultMaxBits` or fewer that stays in GPU or unified memory; when every one of
 * those keeps part of the model in system RAM, the smallest of them (the least in slow RAM);
 * without such versions, the same rule over all. `because`: 'top' (it is the largest that fits),
 * 'full' (a 16-bit version fits too, but reads twice the bytes per token for little quality),
 * 'offload' (a larger version would keep more of the model in slower system RAM).
 */
export function bestOf(fits) {
  if (!fits.length) return null;
  const capped = fits.filter((p) => p.artifact.bits <= A.defaultMaxBits);
  const pool = capped.length ? capped : fits;
  const pick = pool.find((p) => p.fit !== 'offload') ?? pool.at(-1);
  const skipped = fits.slice(0, fits.indexOf(pick));
  const because = !skipped.length
    ? 'top'
    : skipped.every((p) => p.artifact.bits > A.defaultMaxBits) &&
        skipped.some((p) => p.fit !== 'offload')
      ? 'full'
      : 'offload';
  return { placement: pick, because };
}

/**
 * The version a build gets when none is chosen, among those `ok` accepts: the largest of
 * `defaultMaxBits` or fewer, else the largest.
 */
export function defaultArtifact(model, ok = () => true) {
  const sorted = [...model.artifacts].sort((a, b) => b.gb - a.gb).filter(ok);
  return sorted.find((a) => a.bits <= A.defaultMaxBits) ?? sorted[0] ?? null;
}

/**
 * Tags for up to four distinct recommendations among usable placements (largest first).
 * best: the largest that fits (the highest quality). suggested: bestOf() when it is not that one
 * (at most `defaultMaxBits`, out of system RAM; why in `because`). headroom: smallest that fits.
 * fastest: fastestPlacement() when it is none of those (a placement shows one tag; the preference
 * itself reads fastestPlacement). Returns the tags by artifact, the suggested artifact (`pick`:
 * the best one when bestOf picks it) and its reason.
 */
export function recipeTags(model, hw, opts, usable = () => true) {
  const fits = placements(model, hw, opts).filter((p) => fitsKnown(p) && usable(p));
  const tags = new Map();
  if (!fits.length) return Object.assign(tags, { pick: null, because: null });
  const top = fits[0];
  const { placement: pick, because } = bestOf(fits);
  const headroom = fits[fits.length - 1];
  const fastest = fastestPlacement(model, hw, opts, usable)?.artifact;
  const taken = new Set([top.artifact, pick.artifact]);
  tags.set(top.artifact, 'best');
  if (pick !== top) tags.set(pick.artifact, 'suggested');
  if (fastest && !taken.has(fastest) && fastest !== headroom.artifact) tags.set(fastest, 'fastest');
  if (!taken.has(headroom.artifact)) tags.set(headroom.artifact, 'headroom');
  return Object.assign(tags, { pick: pick.artifact, because });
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
