// Capacity model: how many sessions a build serves at a context length, how fast each one and all
// together generate, what the hardware draws and costs, and which builds meet a requirement.
// Every number is an estimate from the formulas in estimator.js and facts in catalog.json; each
// result carries `estimate: true` and the catalog.assumptions keys it used. Unknown inputs give
// null, never a guess, and never a fit. See PICKER_ARCHITECTURE.md "Capacity model".
import catalog from './catalog.json' with { type: 'json' };
import {
  bestOf,
  capacityGb,
  decodeRate,
  defaultSlotsOf,
  depthRates,
  formatOf,
  kvCacheGb,
  kvOptionOf,
  kvOptionsOf,
  machineOf,
  placeArtifact,
  prefillSeconds,
  runs,
} from './estimator.js';
import { measuredFor } from './measured.js';

const A = catalog.assumptions;
const MODELS = new Map(catalog.models.map((m) => [m.id, m]));
const HARDWARE = new Map(catalog.hardware.map((h) => [h.id, h]));
const ENGINES = catalog.engines ?? [];
const ENGINE = new Map(ENGINES.map((e) => [e.id, e]));
const RAM_OPTIONS = catalog.ram.map((r) => r.gb).sort((a, b) => a - b);
// Time to first token is reported for one prompt of the chat profile's length (Azure trace mean).
const CHAT_PROMPT_TOKENS = catalog.usageProfiles.find((u) => u.id === 'chat').promptTokens;

/** A stable key per artifact: its quantization name, made unique within the model by format. */
export function artifactKey(model, artifact) {
  const first = model.artifacts.find((a) => a.q === artifact.q);
  return first === artifact ? artifact.q : `${artifact.q} (${formatOf(artifact)})`;
}

/** Most units of `count` one build may have: GPUs per machine, or identical machines. */
export function maxCountOf(hw, maxMachines = 8) {
  return hw.scaleOut?.unit === 'gpu' ? (A[hw.scaleOut.max] ?? 1) : maxMachines;
}

/** Does this engine batch sessions of this file format (serve them together, not in turn)? */
const batches = (engine, format) =>
  !engine ||
  (engine.concurrency?.batching !== false &&
    (!engine.concurrency?.batchingFormats || engine.concurrency.batchingFormats.includes(format)));

/** Rated power of `machines` machines (W), from the catalog's power scope. */
export function powerOf(hw) {
  const p = hw.power;
  if (p?.watts == null) return null;
  const machine =
    p.scope === 'gpu'
      ? p.watts * hw.gpus + (A[p.platform] ?? 0)
      : p.scope === 'chip'
        ? p.watts + (A[p.platform] ?? 0)
        : p.watts;
  return machine * hw.machines;
}

/** List price of the build (USD), from the catalog's price scope; null when not public. */
function priceOf(hw) {
  const p = hw.price;
  if (p?.usd == null) return null;
  return p.usd * (p.scope === 'gpu' ? hw.gpus : 1) * hw.machines;
}

const EMPTY_MEMORY = {
  capacityGb: null,
  poolGb: null,
  weightsGb: null,
  kvPerSessionGb: null,
  kvGb: null,
  overheadGb: null,
  usedGb: null,
  freeGb: null,
  offloadedGb: null,
};

function result(input, fields) {
  return {
    modelId: input.modelId ?? null,
    recipe: input.recipe ?? null,
    hwId: input.hwId ?? null,
    ram: input.ram ?? null,
    count: input.count ?? 1,
    engineId: input.engineId ?? null,
    contextTokens: input.contextTokens,
    concurrency: input.concurrency,
    gpus: null,
    machines: null,
    split: null,
    batching: null,
    fits: false,
    reason: null,
    reasonCode: null,
    memory: { ...EMPTY_MEMORY },
    maxConcurrency: null,
    usableConcurrency: null,
    limitedBy: null,
    perStreamTps: null,
    aggregateTps: null,
    bound: null,
    computeKnown: null,
    placement: null,
    plan: null,
    host: null,
    links: null,
    ttftSeconds: null,
    hostNotes: [],
    powerW: null,
    electricityUsdPerHour: null,
    usdPerMillionTokens: null,
    hardwareUsd: null,
    hardwareUsdSource: null,
    hardwareUsdNote: null,
    engineDefaultParallel: null,
    engineSetting: null,
    kvCache: input.kvCache ?? null,
    kvSetting: null,
    kvSuggestion: null,
    speed: null,
    aggregateTpsFull: null,
    recipeBecause: null,
    speculative: null,
    ...fields,
    estimate: true,
    assumptions: [...new Set(fields.assumptions ?? [])],
  };
}

const fail = (input, reasonCode, reason, fields = {}) =>
  result(input, { ...fields, fits: false, reasonCode, reason });

const gb = (x) => (x >= 100 ? Math.round(x) : Math.round(x * 10) / 10);

/**
 * Largest number of sessions per machine (1..max) whose per-stream speed stays at or above
 * `minTps`; per-stream speed only falls as sessions are added. 0 when even one is too slow.
 */
function usablePerMachine(model, artifact, hw, opts, max, minTps) {
  // Speed when every session's conversation fills the window: the slowest point of each.
  const speed = (s) =>
    decodeRate(
      model,
      placeArtifact(model, artifact, hw, { ...opts, sessions: s, speed: false }),
      hw,
      { kvTokens: opts.contextTokens },
    )?.perStream ?? 0;
  if (!(max >= 1) || speed(1) < minTps) return 0;
  let lo = 1;
  let hi = max;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (speed(mid) >= minTps) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Capacity of one build. `count`: GPUs in the machine for hardware whose catalog `scaleOut.unit`
 * is 'gpu' (desktops, workstations; the engine splits the model across them), else identical
 * machines, each with its own copy of the model, sessions spread evenly ('machine': Macs, mini
 * PCs, servers). `recipe` null picks the version "best quality" suggests (estimator bestOf; why
 * in `recipeBecause`); `engineId` null gives an engine-agnostic estimate (batching, the best
 * multi-GPU split for the backend). `kvCache`: one of the engine's KV-cache options (catalog
 * `kvCache`), null for its 16-bit default. Speeds: `perStreamTps` at a conversation's start,
 * `speed` at its start, half and full window; usable sessions count the full window.
 * `kvSuggestion`: a quantized cache that changes fit or speed materially (kvSuggestionOf);
 * `suggest: false` skips it.
 */
export function capacityOf(input) {
  const r = capacityCore(input);
  const engine = input.engineId ? ENGINE.get(input.engineId) : null;
  if (input.suggest === false || !engine || !MODELS.get(input.modelId)?.kv) return r;
  if (!r.fits && !['too_big', 'no_offload', 'concurrency'].includes(r.reasonCode)) return r;
  const kvSuggestion = kvSuggestionOf(input, r, engine);
  return kvSuggestion
    ? { ...r, kvSuggestion, assumptions: [...new Set([...r.assumptions, 'kvSuggestGain'])] }
    : r;
}

function capacityCore(input) {
  const {
    modelId,
    recipe = null,
    hwId,
    ram = null,
    count = 1,
    engineId = null,
    contextTokens = A.defaultContextTokens,
    promptTokens = CHAT_PROMPT_TOKENS,
    concurrency = 1,
    reserve = false,
    minPerStreamTps = A.minUsableTps,
    kvCache = null,
  } = input;
  const inp = { ...input, contextTokens, concurrency, count };
  const used = [
    'engineOverheadGb',
    'kvBytesPerElement',
    'shortContextTokens',
    'decodeEfficiency',
    'computeUtilisation',
    'minUsableTps',
  ];
  const model = MODELS.get(modelId);
  if (!model) return fail(inp, 'unknown_model', `No model "${modelId}" in the catalog`);
  const base = HARDWARE.get(hwId);
  if (!base) return fail(inp, 'unknown_hardware', `No machine "${hwId}" in the catalog`);
  const engine = engineId ? ENGINE.get(engineId) : null;
  if (engineId && !engine) return fail(inp, 'unknown_engine', `No engine "${engineId}"`);
  // KV-cache precision: one of the engine's documented options; unanswered = its 16-bit default.
  const kv = engine ? kvOptionOf(engine, kvCache) : null;
  if (kvCache != null && !kv)
    return fail(
      inp,
      'kv_unsupported',
      engine
        ? `${engine.name} has no "${kvCache}" KV-cache setting in its docs`
        : 'A KV-cache setting needs an engine',
    );
  if (base.ramConfigurable && ram == null)
    return fail(inp, 'ram_unknown', 'System RAM not stated; needed for this machine');
  const n = Math.floor(Number(count) || 0);
  if (n < 1) return fail(inp, 'bad_count', 'Count must be at least 1');
  if (base.scaleOut?.unit === 'gpu') {
    const max = maxCountOf(base);
    used.push(base.scaleOut.max);
    if (n > max)
      return fail(inp, 'too_many_gpus', `One ${base.word} takes at most ${max} GPUs (assumption)`, {
        assumptions: used,
      });
  }
  if (!(contextTokens > 0)) return fail(inp, 'bad_context', 'Context length must be positive');
  if (model.contextMax && contextTokens > model.contextMax)
    return fail(
      inp,
      'context_too_long',
      `${model.l1} ${model.l2} reads at most ${model.contextMax.toLocaleString('en-US')} tokens`,
    );
  if (!(concurrency >= 1)) return fail(inp, 'bad_concurrency', 'Concurrency must be at least 1');

  const hw = machineOf(base, { ram, count: n, engine });
  if (hw.gpus > 1 && !hw.split)
    return fail(inp, 'multi_gpu_unsupported', `${engine.name} uses one GPU per machine`);
  if (hw.memory === 'unified') used.push('unifiedGpuShare');
  if (reserve) used.push('reserveGb');
  const opts = { reserve, contextTokens, kv };
  // Host facts the placement formulas use (system RAM bandwidth for this RAM size, GPU links).
  const hostFacts = {
    host: hw.hostMemory
      ? {
          bandwidthGBs: hw.hostMemory.gbs,
          channels: hw.hostMemory.channels ?? null,
          channelsWired: hw.hostMemory.channelsWired ?? null,
          dimmsPerChannel: hw.hostMemory.dimmsPerChannel ?? null,
          mts: hw.hostMemory.mts ?? null,
          label: hw.hostMemory.label ?? null,
          assumed: hw.hostMemory.assumed,
        }
      : null,
    links: hw.links,
  };

  // Version: the one asked for, else the one "best quality" suggests among those that hold one
  // session on this engine (estimator bestOf: at most `defaultMaxBits`, kept out of system RAM
  // when one can be; an engine that cannot spill to system RAM only takes versions that stay in
  // GPU memory).
  const offloadAllowed = hw.memory === 'dedicated' && engine?.offload !== false;
  let artifact =
    recipe != null ? model.artifacts.find((a) => artifactKey(model, a) === String(recipe)) : null;
  if (recipe != null && !artifact)
    return fail(inp, 'unknown_recipe', `${model.l1} ${model.l2} has no version "${recipe}"`);
  let recipeBecause = null;
  if (!artifact) {
    const fitting = [...model.artifacts]
      .sort((a, b) => b.gb - a.gb)
      .filter((a) => !engine || runs(engine, formatOf(a), hw))
      .map((a) => placeArtifact(model, a, hw, { ...opts, sessions: 1, speed: false }))
      .filter((p) => p.fit !== 'none' && !(p.ramGb > 0 && !offloadAllowed));
    const best = bestOf(fitting);
    artifact = best?.placement.artifact ?? [...model.artifacts].sort((a, b) => a.gb - b.gb)[0];
    recipeBecause = best?.because ?? null;
    if (best) used.push('defaultMaxBits');
  }
  const format = formatOf(artifact);
  const shared = {
    recipe: artifactKey(model, artifact),
    recipeBecause,
    gpus: hw.gpus,
    machines: hw.machines,
    split: hw.split,
    // mlx-lm serves one request at a time with a quantized KV cache.
    batching: batches(engine, format) && kv?.batching !== false,
    engineDefaultParallel: engine?.concurrency?.default ?? null,
    engineSetting: engine?.concurrency?.setting ?? null,
    kvSetting: kv?.setting ?? null,
    speculative: speculativeOf(model, engine),
  };
  if (engine && !runs(engine, format, hw))
    return fail(
      inp,
      'engine_incompatible',
      `${engine.name} does not run ${format.toUpperCase()} files on ${hw.backend}`,
      { ...shared, assumptions: used },
    );

  // Price and power belong to the build whether or not the model fits.
  const powerW = powerOf(hw);
  if (powerW != null) used.push('powerNote', 'electricityUsdPerKwh');
  if (hw.power?.platform) used.push(hw.power.platform);
  const money = {
    powerW,
    electricityUsdPerHour: powerW != null ? (powerW / 1000) * A.electricityUsdPerKwh : null,
    hardwareUsd: priceOf(hw),
    hardwareUsdSource: hw.price?.source ?? null,
    hardwareUsdNote: hw.price
      ? `${hw.price.basis}${hw.price.scope === 'gpu' && !/graphics card/.test(hw.price.basis) ? ' (graphics cards only)' : ''}, ${hw.price.date}`
      : null,
  };

  // Memory: one machine holds the weights, overhead and the cache of its share of the sessions.
  const kvKnown = Boolean(model.kv);
  const kvPer = kvCacheGb(model, contextTokens, kv);
  const one = placeArtifact(model, artifact, hw, { ...opts, sessions: 1, speed: false });
  if (one.ramGb > 0) used.push('osRamGb');
  const memoryOf = (p) => ({
    capacityGb: capacityGb(hw),
    poolGb: p.poolGb,
    weightsGb: artifact.gb,
    kvPerSessionGb: kvPer,
    kvGb: kvKnown ? p.kvGb : null,
    overheadGb: A.engineOverheadGb,
    usedGb: p.gpuGb,
    freeGb: Math.max(0, p.poolGb - p.gpuGb),
    offloadedGb: p.ramGb,
  });
  if (one.fit === 'none' || (one.ramGb > 0 && !offloadAllowed))
    return fail(
      inp,
      one.fit === 'none' ? 'too_big' : 'no_offload',
      one.fit === 'none'
        ? `Needs about ${gb(one.totalGb)} GB; ${gb(one.poolGb + (offloadAllowed && hw.ramGb ? hw.ramGb - A.osRamGb : 0))} GB available`
        : `Needs about ${gb(one.totalGb)} GB, more than the ${gb(one.poolGb)} GB of GPU memory, and ${engine.name} does not spill to system RAM`,
      { ...shared, ...money, memory: memoryOf(one), maxConcurrency: 0, assumptions: used },
    );
  // Without the cache size the weights alone cannot show a fit: unknown, for one session too.
  if (!kvKnown)
    return fail(inp, 'kv_unknown', 'Cache size per session unknown for this model', {
      ...shared,
      ...money,
      memory: memoryOf(one),
      assumptions: used,
    });

  // Sessions one machine holds: free memory over one session's cache, then the engine's limit.
  const ramFree = offloadAllowed && hw.ramGb ? hw.ramGb - A.osRamGb : 0;
  const freeGb = one.poolGb + ramFree - artifact.gb - A.engineOverheadGb;
  const memMax = Math.floor(freeGb / kvPer + 1e-9);
  const engineMax = shared.batching ? (engine?.concurrency?.max ?? Infinity) : 1;
  const perMachine = Math.min(memMax, engineMax);
  const limitedBy = engineMax < memMax ? 'engine' : 'memory';
  const maxConcurrency = perMachine * hw.machines;
  const usable =
    usablePerMachine(model, artifact, hw, opts, perMachine, minPerStreamTps) * hw.machines;

  // Speed at the requested load: sessions spread evenly over the machines. An engine that does
  // not batch serves one session at a time, so all sessions together get one session's speed.
  // The headline is the speed at a conversation's start; `speed` adds half and full windows.
  const sessions = Math.ceil(concurrency / hw.machines);
  const p = placeArtifact(model, artifact, hw, { ...opts, sessions, speed: false });
  const depth = depthRates(model, shared.batching ? p : one, hw);
  const rate = depth.short;
  const prefill = prefillSeconds(model, one, hw, { promptTokens });
  const perStreamTps = rate?.perStream ?? null;
  const streams = shared.batching ? concurrency : Math.min(concurrency, hw.machines);
  const aggregateTps = perStreamTps == null ? null : perStreamTps * streams;
  const speed =
    rate == null
      ? null
      : {
          shortTokens: depth.shortTokens,
          halfTokens: depth.halfTokens,
          fullTokens: depth.fullTokens,
          short: perStreamTps,
          half: depth.half?.perStream ?? null,
          full: depth.full?.perStream ?? null,
          boundFull: depth.full?.bound ?? null,
        };
  const fields = {
    ...shared,
    ...money,
    memory: memoryOf(p),
    maxConcurrency,
    usableConcurrency: usable,
    ...hostFacts,
    placement: rate?.placement ?? null,
    plan: rate?.plan ?? null,
    ttftSeconds: prefill?.seconds ?? null,
    promptTokens,
    hostNotes: rate?.notes ?? [],
    limitedBy,
    perStreamTps,
    aggregateTps,
    bound: rate?.bound ?? null,
    speed,
    aggregateTpsFull: speed?.full != null ? speed.full * streams : null,
    // Calibration behind the speed: class of machine and its held-out confidence (estimator.js).
    speedClass: rate?.speedClass ?? null,
    confidence: rate?.confidence ?? null,
    // Sessions the engine serves at once out of the box, and the setting that raises it; the
    // speeds above assume it is set to serve every asked session.
    defaultSlots: engine ? defaultSlotsOf(engine, format, hw) : null,
    slotsSetting: engine?.concurrency?.setting ?? null,
    // A public measurement of this build (same sessions, cache depth at the start), if any.
    measured:
      rate == null
        ? null
        : measuredFor({
            hwId: base.id,
            gpus: base.gpusPerMachine ? 1 : (hw.gpus ?? 1),
            modelId: model.id,
            artifact,
            engineId: engine?.id ?? null,
            kvTokens: depth.shortTokens,
            sessions,
          }),
    computeKnown: rate?.computeKnown ?? null,
    usdPerMillionTokens:
      money.electricityUsdPerHour != null && aggregateTps
        ? money.electricityUsdPerHour / ((aggregateTps * 3600) / 1e6)
        : null,
    assumptions: [
      ...used,
      ...(rate?.assumptions ?? []),
      ...(prefill?.assumptions ?? []),
      ...(p.ramGb > 0 ? ['osRamGb'] : []),
    ],
  };
  if (sessions > engineMax)
    return fail(
      inp,
      'engine_limit',
      shared.batching
        ? `${engine.name} serves at most ${engineMax} sessions per machine`
        : `${engine.name} serves ${format.toUpperCase()} models one session at a time`,
      { ...fields, limitedBy: 'engine', aggregateTps: shared.batching ? null : aggregateTps },
    );
  if (sessions > memMax || p.fit === 'none')
    return fail(
      inp,
      'concurrency',
      `${concurrency} sessions need ${gb(kvPer * concurrency)} GB of cache; ${maxConcurrency} fit`,
      {
        ...fields,
        limitedBy: 'memory',
        perStreamTps: null,
        aggregateTps: null,
        bound: null,
        usdPerMillionTokens: null,
      },
    );
  if (rate == null) return fail(inp, 'speed_unknown', 'Speed unknown for this build', fields);
  return result(inp, { ...fields, fits: true });
}

/**
 * A quantized KV cache worth suggesting for a build on its engine's default cache: the engine's
 * 8-bit option when it lets the build fit (in memory at all, without system RAM, or with the
 * asked sessions) or makes the full-window speed at least `kvSuggestGain` faster. Carries what
 * changes and the engine docs' quality words; null when nothing changes materially.
 */
function kvSuggestionOf(input, r, engine) {
  const eight = kvOptionsOf(engine).find((o) => o.bits === 8);
  if (!eight || (r.kvCache != null && !kvOptionOf(engine, r.kvCache)?.default)) return null;
  // The same version with the 8-bit cache: the suggestion changes the cache, nothing else.
  const alt = capacityOf({ ...input, recipe: r.recipe, kvCache: eight.id, suggest: false });
  const memoryMiss = new Set(['too_big', 'no_offload', 'concurrency']);
  const because =
    !r.fits && memoryMiss.has(r.reasonCode) && alt.fits
      ? 'fit'
      : r.fits && alt.fits && r.memory.offloadedGb > 0 && !(alt.memory.offloadedGb > 0)
        ? 'memory'
        : r.fits &&
            alt.fits &&
            r.speed?.full &&
            alt.speed?.full >= r.speed.full * (1 + A.kvSuggestGain)
          ? 'speed'
          : null;
  if (!because) return null;
  return {
    id: eight.id,
    bits: eight.bits,
    setting: eight.setting,
    because,
    kvPerSessionGb: [r.memory.kvPerSessionGb, alt.memory.kvPerSessionGb],
    fullTps: [r.speed?.full ?? null, alt.speed?.full ?? null],
    perStreamTps: [r.perStreamTps, alt.perStreamTps],
    quality: eight.quality ?? null,
    note: engine.kvCache.note ?? engine.kvCache.qualityNote ?? null,
    source: engine.kvCache.qualitySource ?? engine.kvCache.source,
    batching: eight.batching !== false,
  };
}

/**
 * Speculative decoding for a model on an engine: the model's own MTP layers or published draft
 * models (catalog models[].speculative, from config.json and the vendors' model cards), whether
 * the engine documents a matching method, and a measured speed-up only where a permitted source
 * measured this model on this engine (else null: mentioned without a number).
 */
export function speculativeOf(model, engine) {
  const s = model.speculative;
  if (!s) return null;
  const methods = engine?.speculative?.methods ?? [];
  const drafts = s.drafts ?? [];
  const usable = engine
    ? (s.mtpLayers > 0 && methods.includes('mtp')) ||
      drafts.some((d) => methods.includes(d.method) || methods.includes('draft'))
    : null;
  const m = (s.measured ?? []).find((x) => engine && x.engine === engine.id) ?? null;
  return {
    mtpLayers: s.mtpLayers ?? 0,
    drafts: drafts.map((d) => d.repo),
    source: s.source,
    engineSupports: usable,
    engineSetting: usable ? (engine.speculative.setting ?? null) : null,
    engineSource: usable ? (engine.speculative.source ?? null) : null,
    measured: m
      ? {
          speedup: m.speedup,
          hardware: m.hardware,
          quant: m.quant,
          date: m.date,
          runs: m.runs,
          credit: m.credit,
          detail: m.detail,
        }
      : null,
  };
}

/** capacityOf over a context × concurrency grid, row by row. */
export function capacityGrid(base, { contexts, concurrencies }) {
  return contexts.flatMap((contextTokens) =>
    concurrencies.map((concurrency) => ({
      contextTokens,
      concurrency,
      ...capacityOf({ ...base, contextTokens, concurrency }),
    })),
  );
}

const byCost = (a, b) =>
  (a.result.hardwareUsd ?? Infinity) - (b.result.hardwareUsd ?? Infinity) ||
  (a.result.electricityUsdPerHour ?? Infinity) - (b.result.electricityUsdPerHour ?? Infinity) ||
  (b.result.aggregateTps ?? 0) - (a.result.aggregateTps ?? 0);

/**
 * Every build in the catalog that serves `concurrency` sessions of `contextTokens` each at
 * `minPerStreamTps` or faster: machine × count × version × engine × RAM size. For each machine,
 * version and engine only the smallest count (then the smallest RAM) that meets the requirement
 * is listed. Sorted by known list price, then electricity; unknown prices last; at most `limit`.
 * When nothing meets it, the empty array carries `reasonCode`, `reason` and `closest` (the build
 * serving the most sessions at that speed).
 */
export function solve({
  modelId,
  concurrency,
  contextTokens,
  minPerStreamTps = A.minUsableTps,
  maxCount = 8,
  // Memory held back for other applications (catalog `reserveGb`), as in capacityOf.
  reserve = false,
  limit = 50,
}) {
  const none = (reasonCode, reason, closest = null) =>
    Object.assign([], { reasonCode, reason, closest });
  const model = MODELS.get(modelId);
  if (!model) return none('unknown_model', `No model "${modelId}" in the catalog`);
  if (model.contextMax && contextTokens > model.contextMax)
    return none(
      'context_too_long',
      `${model.l1} ${model.l2} reads at most ${model.contextMax.toLocaleString('en-US')} tokens`,
    );
  if (!model.kv) return none('kv_unknown', 'Cache size per session unknown for this model');
  const out = [];
  let anyEngine = false;
  let anyFits = false;
  let closest = null;
  // Diagnostics for an empty answer: any engine at all, any build holding one session, and the
  // build serving the most sessions at the required speed (`copies` identical machines).
  const note = (r, hwId, ram, copies = 1) => {
    if (r.reasonCode === 'engine_incompatible') return;
    anyEngine = true;
    if (r.maxConcurrency > 0) anyFits = true;
    const sessions = (r.usableConcurrency ?? 0) * copies;
    if (sessions > (closest?.sessions ?? 0))
      closest = {
        hwId,
        count: r.count * copies,
        recipe: r.recipe,
        engineId: r.engineId,
        ram,
        sessions,
      };
  };
  const consider = (r, hwId, ram) => {
    note(r, hwId, ram);
    if (!r.fits || !(r.perStreamTps >= minPerStreamTps)) return false;
    out.push({ hwId, count: r.count, recipe: r.recipe, engineId: r.engineId, ram, result: r });
    return true;
  };
  for (const base of catalog.hardware) {
    const rams = base.ramConfigurable ? RAM_OPTIONS : [null];
    for (const artifact of model.artifacts) {
      const recipe = artifactKey(model, artifact);
      for (const engine of ENGINES) {
        if (!runs(engine, formatOf(artifact), machineOf(base))) continue;
        const common = {
          modelId,
          recipe,
          hwId: base.id,
          engineId: engine.id,
          contextTokens,
          minPerStreamTps,
          reserve,
          suggest: false,
        };
        if (base.scaleOut?.unit === 'gpu') {
          const top = Math.min(maxCount, maxCountOf(base));
          search: for (let g = 1; g <= top; g++)
            for (const ram of rams)
              if (consider(capacityOf({ ...common, ram, count: g, concurrency }), base.id, ram))
                break search;
        } else {
          for (const ram of rams) {
            // Copies needed: sessions one machine serves at the required speed.
            const probe = capacityOf({ ...common, ram, count: 1, concurrency: 1 });
            note(probe, base.id, ram, maxCount);
            if (!(probe.usableConcurrency > 0)) continue;
            const copies = Math.ceil(concurrency / probe.usableConcurrency);
            if (copies > maxCount) continue;
            if (consider(capacityOf({ ...common, ram, count: copies, concurrency }), base.id, ram))
              break;
          }
        }
      }
    }
  }
  if (out.length) return out.sort(byCost).slice(0, limit);
  if (!anyEngine)
    return none('no_engine', 'No engine in the catalog runs this model on these machines');
  if (!anyFits)
    return none(
      'too_big',
      `No machine in the catalog holds ${model.l1} ${model.l2} with one ${Math.round(contextTokens / 1024)}K session`,
    );
  const best = closest
    ? `; the most any build here serves at ${minPerStreamTps} tokens/s each is ${closest.sessions} (${closest.count} × ${HARDWARE.get(closest.hwId).short}, ${closest.recipe}, ${ENGINE.get(closest.engineId)?.name})`
    : '';
  return none(
    closest ? 'too_many' : 'too_slow',
    `No build of up to ${maxCount} machines or the GPUs one machine takes serves ${concurrency} sessions of ${Math.round(contextTokens / 1024)}K at ${minPerStreamTps} tokens/s each${best}`,
    closest,
  );
}
