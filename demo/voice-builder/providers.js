// Derived context and computed collections for schema.json. This is the only code that knows the
// catalog's shape; it computes numbers (estimates, compatibility) and never produces user-facing text.
import catalog from './catalog.json' with { type: 'json' };
import * as OFFERS from './offers.js';
import {
  artifactKey,
  capacityOf,
  maxCountOf,
  peakLoadOf,
  rentalRuns,
  rentalSpeedOf,
  solve,
  suggestedCountOf,
} from './capacity.js';
import { GROUP, MAX_MEMBERS, memberKey, membersOf, project } from './group.js';
import { loadOf } from './load.js';
import { measuredForPlacement } from './measured.js';
import {
  capacityGb,
  contextsFor,
  defaultContextOf,
  enginesFor,
  fitNextTo,
  formatOf,
  isPhone,
  machineOf,
  modelFit,
  FITS,
  fastestPlacement,
  gpuShare,
  prefillSeconds,
  sessionLimit,
  placeArtifact,
  placements,
  recipeTags,
  runs,
  totalMemoryGb,
  kvCacheGb,
  kvIsLowerBound,
  kvOptionOf,
  waysOut,
  multiGpuOptions,
} from './estimator.js';

export { enginesFor };

export const CATALOG = catalog;
const A = catalog.assumptions;
const ENGINES = catalog.engines ?? [];
const PHONES = catalog.hardware.filter(isPhone);

const usable = (hw) => (p) => !ENGINES.length || enginesFor(hw, p.artifact, p).length > 0;

const paceOf = (tps) =>
  tps == null ? 'unknown' : tps >= A.fastTps ? 'fast' : tps >= A.minUsableTps ? 'steady' : 'slow';

/**
 * Placement enriched with what the view draws and the slots compare. `othersGb`: memory other
 * models on the same machine hold; `fitWithOthers` says where it would live next to them.
 */
function placed(model, p, hw, othersGb = 0) {
  const cap = capacityGb(hw);
  const engines = enginesFor(hw, p.artifact, p);
  const offloaded = p.ramGb > 0;
  // Next to other models on the machine: where it would live and what spills to RAM (QA 3, 23).
  const beside = fitNextTo(p, othersGb, hw);
  const besidePool = beside != null ? p.poolGb - othersGb : null;
  return {
    key: artifactKey(model, p.artifact),
    q: p.artifact.q,
    bits: p.artifact.bits,
    gb: p.artifact.gb,
    repo: p.artifact.repo,
    format: formatOf(p.artifact),
    // Named only when another version of this model has the same bits and format.
    variant: model.artifacts.some(
      (a) => a !== p.artifact && a.bits === p.artifact.bits && formatOf(a) === formatOf(p.artifact),
    )
      ? p.artifact.q
      : '',
    full: p.artifact.bits >= A.fullPrecisionBits,
    fit: p.fit,
    fits: FITS.has(p.fit),
    // The cache size is unknown, so whether it fits is unknown (never a fit).
    fitUnknown: p.fit === 'unknown',
    runnable: !ENGINES.length || engines.length > 0,
    engines: engines.map((e) => e.id),
    engineNames: engines.map((e) => e.name),
    usable: FITS.has(p.fit) && (!ENGINES.length || engines.length > 0),
    tps: p.tps,
    // Speed when every conversation fills the context window (the headline is its start).
    tpsFull: p.tpsFull ?? null,
    ctxK: p.contextTokens != null ? Math.round(p.contextTokens / 1024) : null,
    totalGb: p.totalGb,
    gpuGb: p.gpuGb,
    ramGb: p.ramGb,
    kvGb: p.kvGb,
    poolGb: p.poolGb,
    capacityGb: cap,
    offloaded,
    // Unknown where the machine's memory is not published (a phone whose fit a run showed).
    memFrac: cap ? p.gpuGb / cap : null,
    poolFrac: cap ? p.poolGb / cap : null,
    // 'measured': memory not published, but a published run of this file shows it fits.
    fitBasis: p.fitBasis ?? null,
    fitWithOthers: beside,
    othersGb: othersGb > 0 ? othersGb : null,
    // What the version rows show: next to the other models where there are any, else alone.
    shownFit: beside == null ? p.fit : beside === 'none' ? 'beside_none' : beside,
    shownRamGb:
      beside === 'offload'
        ? p.totalGb - besidePool
        : beside === 'gpu' || beside === 'unified'
          ? 0
          : p.ramGb,
    // GPU memory in use with this version, the other models' share included.
    shownGpuGb: beside != null ? Math.min(p.totalGb, besidePool) + othersGb : p.gpuGb,
    ramFrac: hw.ramGb ? p.ramGb / hw.ramGb : 0,
    // How fast it answers, in words a newcomer can use: against the stated speed assumptions.
    // `paceKey` adds the RAM offload, so words about speed agree with "part of it is in RAM".
    pace: paceOf(p.tps),
    paceKey: `${paceOf(p.tps)}${offloaded ? '_offload' : ''}`,
    // A public measurement of this build at a conversation's start (measured.js), if any.
    ...measuredOf(model, p, hw),
  };
}

function measuredOf(model, p, hw) {
  const measured = FITS.has(p.fit)
    ? measuredForPlacement({
        base: hw,
        model,
        artifact: p.artifact,
        // The runtime behind the placement's speed: the chosen engine, else the winning one.
        engineId: hw.engineId ?? p.speedEngineId ?? null,
        kv: p.kv,
        sessions: p.sessions,
        kvTokens: Math.min(A.shortContextTokens, (p.contextTokens ?? Infinity) / 2),
      })
    : null;
  // The card's credit names the source's date only when it gives one (QA 73).
  const measuredCardKey = measured
    ? `${measured.match}${measured.dated ? '' : '_undated'}`
    : 'none';
  return { measured, measuredKey: measured?.match ?? 'none', measuredCardKey };
}

/** One solve() result as a flat option: the build's values plus its capacity numbers. */
function solutionItem(s) {
  const base = catalog.hardware.find((h) => h.id === s.hwId);
  const model = catalog.models.find((m) => m.id === s.result.modelId);
  const artifact = model.artifacts.find((a) => artifactKey(model, a) === s.recipe);
  const engine = ENGINES.find((e) => e.id === s.engineId);
  const r = s.result;
  return {
    id: `${s.hwId}x${s.count}.${s.recipe}.${s.engineId}.${s.ram ?? 0}`,
    hwId: s.hwId,
    hwShort: base.short,
    hwLabel: base.label,
    drawing: base.drawing,
    memory: base.memory,
    countUnit: base.scaleOut?.unit ?? 'machine',
    count: s.count,
    gpus: r.gpus,
    machines: r.machines,
    ram: s.ram,
    recipe: s.recipe,
    q: artifact.q,
    bits: artifact.bits,
    gb: artifact.gb,
    format: formatOf(artifact),
    variant: model.artifacts.some(
      (a) => a !== artifact && a.bits === artifact.bits && formatOf(a) === formatOf(artifact),
    )
      ? artifact.q
      : '',
    engineId: s.engineId,
    engineName: engine.name,
    perStreamTps: r.perStreamTps,
    aggregateTps: r.aggregateTps,
    maxConcurrency: r.maxConcurrency,
    usableConcurrency: r.usableConcurrency,
    limitedBy: r.limitedBy,
    bound: r.bound,
    usedGb: r.memory.usedGb,
    capacityGb: r.memory.capacityGb,
    weightsGb: r.memory.weightsGb,
    kvPerSessionGb: r.memory.kvPerSessionGb,
    offloadedGb: r.memory.offloadedGb,
    powerW: r.powerW,
    electricityUsdPerHour: r.electricityUsdPerHour,
    usdPerMillionTokens: r.usdPerMillionTokens,
    hardwareUsd: r.hardwareUsd,
    hardwareUsdSource: r.hardwareUsdSource,
    hardwareUsdStatus: r.hardwareUsdStatus,
    hardwareUsdNote: r.hardwareUsdNote,
    assumptions: r.assumptions,
  };
}

function modelStatus(model, hw, opts) {
  if (!hw) return null;
  const fit = modelFit(model, hw, opts, usable(hw));
  // Next to the other models on the machine: the best any fitting version manages beside them.
  if (opts.othersGb > 0 && FITS.has(fit)) {
    const beside = placements(model, hw, opts)
      .filter((p) => FITS.has(p.fit) && usable(hw)(p))
      .map((p) => fitNextTo(p, opts.othersGb, hw));
    return (
      beside.find((f) => f === 'gpu' || f === 'unified') ??
      (beside.includes('offload') ? 'offload' : 'beside_none')
    );
  }
  if (fit !== 'none' || !hw.ramConfigurable || hw.ramGb != null) return fit;
  const maxRam = Math.max(...catalog.ram.map((r) => r.gb));
  const big = { ...hw, ramGb: maxRam };
  return modelFit(model, big, opts, usable(big)) !== 'none' ? 'depends_ram' : 'none';
}

/**
 * What the fit reply says (consequence.fit.<key>): where the model fits, next to the other models
 * on the machine when there are any ('beside_…'), and whether the largest version that runs (the
 * best quality) spills into system RAM while a smaller one stays in GPU memory ('…_best_spills',
 * with that version and the GB it puts in RAM). QA 3, 23: "It fits on your GPU" was said for
 * the model alone, while the best version spilled or the other model left too little room.
 */
function fitSaidOf(model, hw, opts, fit) {
  if (!FITS.has(fit)) return { key: fit };
  const others = opts.othersGb > 0 ? opts.othersGb : 0;
  const runs = placements(model, hw, opts)
    .filter((p) => FITS.has(p.fit) && usable(hw)(p))
    .map((p) => {
      const where = others ? fitNextTo(p, others, hw) : p.fit;
      const ramGb = where === 'offload' ? (others ? p.totalGb - (p.poolGb - others) : p.ramGb) : 0;
      return { p, where, ramGb };
    });
  const prefix = others ? 'beside_' : '';
  const inMemory = runs.find((r) => r.where === 'gpu' || r.where === 'unified');
  const top = runs.find((r) => FITS.has(r.where));
  if (!top) return { key: others ? 'beside_none' : 'none' };
  if (inMemory && top.where === 'offload')
    return {
      key: `${prefix}${inMemory.where}_best_spills`,
      q: top.p.artifact.q,
      spillGb: top.ramGb,
    };
  return { key: `${prefix}${inMemory?.where ?? top.where}` };
}

const withNames = (m) => ({
  ...m,
  name: `${m.l1} ${m.l2}`,
  short: m.repo.split('/')[1],
  smallestGb: Math.min(...m.artifacts.map((a) => a.gb)),
  // The model card's own words, without the "From its model card:" lead-in, for a spoken reason.
  card: m.goodForNote?.replace(/^From its model card:\s*/, '') ?? null,
  // Parameters each token uses, where fewer than the total: 'moe' (experts; the decode figure)
  // or 'effective' (a dense model whose total counts lookup-only embeddings, Gemma E2B/E4B).
  activeKind:
    m.activeParamsB != null && m.activeParamsB < m.paramsB
      ? 'experts' in m
        ? 'moe'
        : 'effective'
      : null,
});

/**
 * Several GPUs in one machine: the split and link steps' answers as capacityOf/machineOf take
 * them (null: the engine's default split, the host's first slot layout that seats them all).
 */
export const gpuChoiceOf = (values) => ({
  split: values.split ?? null,
  link: values.link ?? null,
});

/**
 * The machine as decided: RAM size, `count` (GPUs in it, or identical machines, per the catalog's
 * `scaleOut.unit`) and the engine, which sets how several GPUs share the work.
 */
function hardwareFor(values) {
  const base = catalog.hardware.find((h) => h.id === values.hw);
  if (!base) return null;
  const hw = machineOf(base, {
    ram: values.ram,
    count: values.count ?? 1,
    engine: ENGINES.find((e) => e.id === values.engine) ?? null,
    // Several GPUs: how the engine splits the model and the path between them (the split and
    // link steps).
    ...gpuChoiceOf(values),
  });
  hw.capacityGb = capacityGb(hw);
  hw.totalGb = totalMemoryGb(hw);
  hw.countUnit = base.scaleOut?.unit ?? 'machine';
  hw.countMax = maxCountOf(base);
  return hw;
}

/** solve() per (model, context, concurrency): slot options are read many times per turn. */
const solved = new Map();
function solutionsFor(modelId, contextTokens, concurrency, reserve) {
  const key = `${modelId}|${contextTokens}|${concurrency}|${reserve}`;
  if (!solved.has(key)) {
    if (solved.size > 32) solved.clear();
    solved.set(key, solve({ modelId, contextTokens, concurrency, reserve }));
  }
  return solved.get(key);
}

/**
 * The 8-bit KV cache worth suggesting for a chosen build on its engine's default cache
 * (capacity.js kvSuggestion), with the figures its words use; memoised per build input, since the
 * context is derived many times per turn. null when the engine documents no KV-cache options or
 * nothing changes materially.
 */
const tips = new Map();
function kvTipOf(model, values, opts, chosen, engine, concurrency) {
  if (!engine?.kvCache || !chosen) return null;
  const input = {
    modelId: model.id,
    recipe: chosen.key,
    hwId: values.hw,
    ram: values.ram != null ? Number(values.ram) : null,
    count: Number(values.count ?? 1),
    ...gpuChoiceOf(values),
    engineId: engine.id,
    contextTokens: opts.contextTokens,
    concurrency: concurrency ?? 1,
    reserve: opts.reserve,
  };
  const key = JSON.stringify(input);
  if (!tips.has(key)) {
    const s = capacityOf(input).kvSuggestion;
    tips.set(
      key,
      s && {
        ...s,
        engineName: engine.name,
        ctxK: Math.round(opts.contextTokens / 1024),
        was: s.fullTps[0],
        full: s.fullTps[1],
        hasQuality: Boolean(s.quality),
      },
    );
  }
  return tips.get(key);
}

/**
 * Time to first token for one prompt of the stated size on an idle machine: the usage profile's
 * prompt (chat when none is stated), from prefillSeconds (an estimate, null where the vendor
 * states no tensor rate), beside a public measurement of this build where it carries one.
 */
function ttftOf(model, p, hw, values, chosen) {
  const profile = PROFILES.get(values.profile ?? GROUP?.defaults?.profile ?? 'chat') ?? null;
  const promptTokens = profile?.promptTokens ?? 0;
  const est = FITS.has(p.fit) ? prefillSeconds(model, p, hw, { promptTokens }) : null;
  const m = chosen?.measured;
  const measuredSeconds = m?.ttftSeconds ?? null;
  if (est?.seconds == null && measuredSeconds == null) return null;
  // What the reply says (phrasebook ttft.say.*): a measurement where one exists, else the
  // estimate; under a second in milliseconds.
  const measured = measuredSeconds != null && m?.ttftPromptTokens != null;
  const said = measured ? measuredSeconds : est?.seconds;
  if (said == null) return null;
  return {
    seconds: est?.seconds ?? null,
    promptTokens,
    profile: profile?.id ?? null,
    assumptions: est?.assumptions ?? [],
    measuredSeconds,
    measuredPromptTokens: m?.ttftPromptTokens ?? null,
    key: `${measured ? 'measured' : 'est'}_${said < 1 ? 'ms' : 's'}`,
    shown: said < 1 ? Math.round(said * 1000) : Math.round(said * 10) / 10,
  };
}

/** One member's context (one model on the machine), from its projected values. */
function deriveOne(values, detail, othersGb = 0) {
  const hw = hardwareFor(values);
  const entry = catalog.models.find((m) => m.id === values.model);
  const model = entry ? withNames(entry) : null;
  const concurrency = values.concurrency != null ? Number(values.concurrency) : null;
  const engine = ENGINES.find((e) => e.id === values.engine) ?? null;
  const opts = {
    reserve: Boolean(values.reserve),
    contextTokens: values.ctx != null ? Number(values.ctx) : defaultContextOf(hw),
    // Memory the other models on this machine hold (their weights, overhead and cache): the
    // pickers of this model see only what is left.
    othersGb,
    // Sessions each machine holds: the stated concurrency spread over identical machines.
    sessions: Math.ceil((concurrency ?? 1) / (hw?.machines ?? 1)),
    // KV-cache precision: the engine's option the speaker chose, else its 16-bit default.
    kv: engine ? kvOptionOf(engine, values.kv ?? null) : null,
  };
  // The count the count step suggests (QA 47): the fewest GPUs or machines serving the stated
  // sessions at a usable speed each (capacity.js suggestedCountOf).
  if (hw && model && hw.countMax > 1)
    hw.suggestedCount = countSuggestionOf({
      modelId: model.id,
      recipe: values.recipe ?? null,
      hwId: hw.id,
      ram: values.ram != null ? Number(values.ram) : null,
      engineId: values.engine ?? null,
      contextTokens: opts.contextTokens,
      concurrency: concurrency ?? 1,
      kvCache: values.kv ?? null,
      ...gpuChoiceOf(values),
    });
  const ready = Boolean(model && hw && (!hw.ramConfigurable || hw.ramGb != null));
  const fit = ready ? modelFit(model, hw, opts, usable(hw)) : null;
  const fitSaid = ready ? fitSaidOf(model, hw, opts, fit) : null;
  const artifact = model?.artifacts.find((a) => artifactKey(model, a) === String(values.recipe));
  const placement = ready && artifact ? placeArtifact(model, artifact, hw, opts) : null;
  const chosen = placement ? placed(model, placement, hw, othersGb) : null;
  // Several GPUs and no engine yet: the speed depends on the engine and its split (vLLM's tensor
  // split, llama.cpp's layer split), so the reply gives the range its engine rows show, not one
  // engine's figure before another is suggested (QA 61).
  const engineSpread =
    chosen && !engine && hw.gpus > 1 ? engineSpreadOf({ values, model, chosen, opts }) : null;
  // System RAM not chosen yet but the version stays in GPU memory: its first-token time does not
  // depend on the RAM (QA 66: the same card gave a figure for one model, unknown for another).
  const gpuOnly = !placement && hw && artifact ? placeArtifact(model, artifact, hw, opts) : null;
  const ttftPlacement =
    placement ??
    (gpuOnly && FITS_IN_MEMORY.has(gpuOnly.fit) && !(gpuOnly.ramGb > 0) ? gpuOnly : null);
  const solutions =
    model && concurrency != null && !values.hw
      ? solutionsFor(model.id, opts.contextTokens, concurrency, opts.reserve)
      : null;
  return {
    values,
    engineSpread,
    detail,
    hw,
    model,
    family: catalog.families.find((f) => f.id === (values.family ?? entry?.family)) ?? null,
    need: catalog.needs?.find((n) => n.id === values.needs) ?? null,
    device: catalog.devices?.find((d) => d.id === values.device) ?? null,
    opts,
    concurrency,
    count: Number(values.count ?? 1),
    ready,
    // The catalog holds only a lower bound of this model's cache: no version's fit is confirmed.
    kvIncomplete: Boolean(model && kvIsLowerBound(model)),
    fit,
    fitSaid,
    chosen,
    engine,
    kvTip: ready && model ? kvTipOf(model, values, opts, chosen, engine, concurrency) : null,
    waysOut:
      ready && fit === 'none'
        ? waysOut(model, hw, opts, catalog.models, (m, p) => usable(hw)(p))
        : null,
    contextLabel: contextsOf(model, hw).find((x) => x.tokens === opts.contextTokens)?.label,
    otherHardware: catalog.hardware.filter((h) => h.id !== values.hw),
    hwReady: Boolean(hw && (!hw.ramConfigurable || hw.ramGb != null)),
    solveNone: solutions && !solutions.length ? solutions.reasonCode : null,
    solveClosest: solutions && !solutions.length ? solutions.closest : null,
    ttft: ttftPlacement ? ttftOf(model, ttftPlacement, hw, values, chosen) : null,
    gpuOptions: gpuOptionsOf(values, hw, model, chosen, engine, opts, concurrency),
    assumptions: A,
  };
}

/**
 * Several GPUs in one machine (QA wow12), for the split and link steps: the splits this engine's
 * docs offer (catalog `multiGpu.splits`) and the paths between the GPUs (NVLink where the card
 * has it, else each of the host's PCIe slot layouts that seats them all; estimator
 * multiGpuOptions), each with this build's speed for one conversation at its start on it (est.,
 * as the gauge). null for one GPU, or before a version and an engine are chosen.
 */
const gpuRuns = new Map();
function gpuOptionsOf(values, hw, model, chosen, engine, opts, concurrency) {
  if (!hw || !(hw.gpus > 1) || !model || !chosen || !engine) return null;
  const count = Number(values.count ?? 1);
  const o = multiGpuOptions(hw.id, count, engine.id);
  if (!o) return null;
  const input = {
    modelId: model.id,
    recipe: chosen.key,
    hwId: hw.id,
    ram: values.ram != null ? Number(values.ram) : null,
    count,
    engineId: engine.id,
    contextTokens: opts.contextTokens,
    concurrency: concurrency ?? 1,
    reserve: opts.reserve,
    kvCache: values.kv ?? null,
    suggest: false,
    ...gpuChoiceOf(values),
  };
  const run = (choice) => {
    const key = JSON.stringify({ ...input, ...choice });
    if (!gpuRuns.has(key)) {
      if (gpuRuns.size > 64) gpuRuns.clear();
      const r = capacityOf({ ...input, ...choice });
      gpuRuns.set(key, {
        tps: r.fits ? r.perStreamTps : null,
        fits: r.fits,
        reason: r.fits ? null : (r.reason ?? null),
        // Why it does not fit, as a code: memory (too big) or unknown (QA 61).
        code: r.fits ? null : (r.reasonCode ?? null),
        confidence: r.fits ? (r.confidence ?? null) : null,
      });
    }
    return gpuRuns.get(key);
  };
  const fastest = (list) => {
    const known = list.map((x) => x.tps).filter((t) => t != null);
    const top = Math.max(...known, -1);
    // A difference under 2 % is noise in an estimate: no option is "fastest" then. Nor is a
    // low-confidence estimate (a placement no measurement backs, QA 61: llama.cpp's row split over
    // PCIe) "fastest" over a better-backed one.
    const backed = list.some((x) => x.tps != null && x.confidence !== 'low');
    const clear = known.length > 1 && top >= Math.min(...known) * 1.02;
    return list.map((x) => ({
      ...x,
      fastest: clear && x.tps === top && !(backed && x.confidence === 'low'),
    }));
  };
  const splits = fastest(
    o.splits
      .filter((s) => s.supported)
      .map((s) => ({
        ...s,
        engineName: engine.name,
        isDefault: s.id === engine.multiGpu?.split,
        ...run({ split: s.id }),
      })),
  );
  const links = fastest(
    o.links.map((l) =>
      l.available
        ? { ...l, ...run({ link: l.id }) }
        : { ...l, tps: null, fits: null, reason: null, code: null, card: hw.short },
    ),
  );
  return { gpus: hw.gpus, splits, links };
}

/** suggestedCountOf per build input, memoised: the context is derived many times per turn. */
const counts = new Map();
function countSuggestionOf(input) {
  const key = JSON.stringify(input);
  if (!counts.has(key)) {
    if (counts.size > 32) counts.clear();
    const s = suggestedCountOf(input);
    counts.set(key, s && { ...s, sessions: input.concurrency });
  }
  return counts.get(key);
}

/** loadOf() per input: the context is derived many times per turn. */
const loads = new Map();
function loadFor(input) {
  const key = JSON.stringify(input);
  if (!loads.has(key)) {
    if (loads.size > 16) loads.clear();
    loads.set(key, loadOf(input));
  }
  return loads.get(key);
}

/**
 * Memory the other models on the machine hold, as the pickers of member `view` see it: each
 * other model with a version, at one session of its context (weights, overhead and cache, est.).
 */
function othersGbOf(values, view) {
  let gb = 0;
  for (const k of membersOf(values)) {
    if (k === view) continue;
    const v = project(values, k);
    const model = catalog.models.find((m) => m.id === v.model);
    const artifact = model?.artifacts.find((a) => artifactKey(model, a) === String(v.recipe));
    const hw = artifact ? hardwareFor(v) : null;
    if (!hw || (hw.ramConfigurable && hw.ramGb == null)) continue;
    const engine = ENGINES.find((e) => e.id === v.engine) ?? null;
    gb += placeArtifact(model, artifact, hw, {
      reserve: false,
      contextTokens: v.ctx != null ? Number(v.ctx) : defaultContextOf(hw),
      kv: engine ? kvOptionOf(engine, v.kv ?? null) : null,
      speed: false,
    }).totalGb;
  }
  return gb;
}

const PROFILES = new Map((catalog.usageProfiles ?? []).map((p) => [p.id, p]));
// Replies at a server's peak are one chat reply long (catalog usage profile "chat").
const CHAT_OUTPUT_TOKENS = PROFILES.get('chat')?.outputTokens ?? null;

/** Why loadOf() refused the mix, for the words: the model, and its context against its profile. */
function mixProblemOf(mix, ready) {
  const p = mix?.problems?.[0];
  if (!p) return null;
  const m = ready[p.index];
  const profile = PROFILES.get(m?.profile?.id);
  return {
    kind: p.code === 'context_too_small' ? 'context' : 'other',
    code: p.code,
    name: m?.name ?? null,
    profile: m?.profile?.label ?? null,
    needTokens: profile ? (profile.promptTokens ?? 0) + profile.outputTokens : null,
    contextTokens: m?.contextTokens ?? null,
  };
}

/**
 * The context lengths offered for a model on a machine: the machine's list (phones: short ones)
 * or the catalog's, and the model's own maximum when it reads less than every one of them
 * (Phi-4: 16K), so the step always has an answer.
 */
function contextsOf(model, hw = null) {
  const list = contextsFor(hw);
  const max = model?.contextMax;
  if (!max || list.some((x) => x.tokens <= max)) return list;
  const thousands = Math.round(max / 1024);
  return [{ tokens: max, label: `${thousands}K (max)`, thousands }, ...list];
}

const FITS_IN_MEMORY = new Set(['gpu', 'unified']);

/**
 * Why the load model cannot estimate a mix ('kv': a model's cache size per session is unknown;
 * 'offload': part of a model would run from system RAM, which the mix model does not cover), and
 * which changes would let it: a shorter context or a smaller version that keeps a model out of
 * system RAM, or one user for a single model (then it is the single-model estimate).
 */
function mixUnknownOf(mix, ready, members, contexts) {
  if (mix?.fit !== 'unknown') return { cause: null, help: [] };
  // An unsized recurrent state is a lower bound on the cache: the same unknown as no cache size.
  if (ready.some((m) => !m.model.kv || kvIsLowerBound(m.model))) return { cause: 'kv', help: [] };
  const help = new Set();
  const shortest = Math.min(...catalog.contexts.map((x) => x.tokens));
  for (const m of ready.filter((x) => x.chosen.offloaded)) {
    const c = contexts.get(m.index);
    const artifact = m.model.artifacts.find((a) => artifactKey(m.model, a) === m.chosen.key);
    if (
      c.opts.contextTokens > shortest &&
      FITS_IN_MEMORY.has(
        placeArtifact(m.model, artifact, c.hw, { ...c.opts, contextTokens: shortest }).fit,
      )
    )
      help.add('shorter');
    const smaller = (opts) =>
      placements(m.model, c.hw, opts).some(
        (p) => p.artifact !== artifact && FITS_IN_MEMORY.has(p.fit) && usable(c.hw)(p),
      );
    if (smaller(c.opts)) help.add('smaller');
    else if (
      !help.has('shorter') &&
      c.opts.contextTokens > shortest &&
      smaller({ ...c.opts, contextTokens: shortest })
    )
      help.add('smaller_shorter');
  }
  if (members.length === 1 && members[0].users > 1) help.add('one_user');
  return { cause: 'offload', help: [...help] };
}

// The limit that matters most when several apply: a model that cannot stay loaded, then memory,
// then the shared bandwidth, then compute.
const BINDING_ORDER = ['swap', 'memory', 'bandwidth', 'compute'];

/**
 * Everything templates and conditions can refer to, derived from the decided values.
 * `focus` is the member (deployment) the conversation is about: its own answers become the plain
 * fields (`model`, `chosen`, `engine`, …), as with a single model. `members` lists every model on
 * the machine; `deployments` and `mix` (the load model, load.js) only exist once a mix does: more
 * than one model, or users stated for one. `talk` is what the engine knows about the conversation
 * (`newcomer`, `stalled`), passed through for conditions.
 */
export function deriveContext(values, detail = 2, focus = 0, view = focus, talk = {}) {
  const own = deriveOne(project(values, view), detail, othersGbOf(values, view));
  // A machine a bare name stood for ("a MacBook") is an example, not something the person stated.
  own.hwAssumed =
    talk.assumed?.hw != null && String(talk.assumed.hw) === String(project(values, view).hw);
  const routeContext = routesOf(values, own);
  const defaults = GROUP?.defaults ?? {};
  const ks = [...new Set([...membersOf(values), focus])].sort((a, b) => a - b);
  const contexts = new Map(); // member index → its own derived context
  const members = ks.map((k) => {
    const v = project(values, k);
    const c = k === view ? own : deriveOne(v, detail);
    contexts.set(k, c);
    const profile = PROFILES.get(v.profile ?? defaults.profile) ?? null;
    return {
      key: memberKey(k),
      index: k,
      ordinal: k + 1,
      focused: k === focus,
      model: c.model,
      name: c.model ? `${c.model.l1} ${c.model.l2}` : null,
      chosen: c.chosen,
      engine: c.engine,
      contextTokens: c.opts.contextTokens,
      kv: v.kv ?? null,
      users: Number(v.users ?? defaults.users ?? 1),
      usersStated: v.users != null,
      profile: profile ? { id: profile.id, label: profile.label } : null,
      profileStated: v.profile != null,
      ready: Boolean(c.chosen && c.engine),
      result: null,
      resident: null,
      // The headline: one conversation at its start (the single-model estimate, as the gauge).
      startTps: c.chosen?.tps ?? null,
      // Per user at busy times (the load model's percentile), once there is a mix.
      tps: null,
      status: c.chosen && c.engine ? 'invalid' : 'pending',
      // What would stop more users first, and at how many (load.js maxUsers), est.
      growthLimit: null,
      maxUsers: null,
    };
  });
  // A mix: several models, or one model for more than one user (one user is the single estimate).
  const active = members.length > 1 || members.some((m) => m.usersStated && m.users > 1);
  const ready = members.filter((m) => m.ready);
  let mix = null;
  if (active && own.hwReady && ready.length) {
    mix = loadFor({
      hwId: values.hw,
      ram: values.ram != null ? Number(values.ram) : null,
      count: Number(values.count ?? 1),
      ...gpuChoiceOf(values),
      reserve: Boolean(values.reserve),
      deployments: ready.map((m) => ({
        modelId: m.model.id,
        recipe: m.chosen.key,
        engineId: m.engine.id,
        contextTokens: m.contextTokens,
        kvCache: m.kv,
        users: m.users,
        profile: m.profile?.id ?? defaults.profile,
      })),
    });
    ready.forEach((m, i) => {
      const r = mix.deployments[i] ?? null;
      m.result = r;
      m.resident = r ? r.loaded : null;
      // No speed for a mix that does not fit or cannot be estimated: it would not run that way.
      const runsAsIs = mix.fit === 'yes' || mix.fit === 'swap';
      m.tps = runsAsIs ? (r?.perStreamTps?.pq ?? null) : null;
      m.status = !r
        ? 'invalid'
        : !r.loaded
          ? 'swapped'
          : mix.fit === 'no'
            ? 'nofit'
            : m.tps == null
              ? 'unknown'
              : 'known';
      m.growthLimit = runsAsIs ? (r?.maxUsersLimitedBy ?? null) : null;
      m.maxUsers = runsAsIs ? (r?.maxUsers ?? null) : null;
    });
  } else if (!active)
    // One model for one user is the single-model estimate: its speed at a conversation's start.
    for (const m of ready) m.status = m.startTps != null ? 'single' : 'unknown';
  const results = ready.map((m) => m.result).filter(Boolean);
  const unknown = mixUnknownOf(mix, ready, members, contexts);
  // Memory of the whole machine, in three parts: weights (with each engine's own overhead), cache
  // reserved up front, and cache that grows with busy sessions (at the percentile). A model that
  // two deployments share is counted once.
  const counted = results.filter((r) => r.loaded && !r.sharesModelWith.some((j) => j < r.index));
  const sum = (f) => counted.reduce((a, r) => a + (f(r) ?? 0), 0);
  const memory = mix?.machine
    ? {
        weightsGb: sum((r) => r.memory.weightsGb),
        overheadGb: sum((r) => r.memory.overheadGb),
        reservedGb: sum((r) => r.memory.kvReservedGb),
        busyGb: Math.max(0, mix.machine.memoryGb.pq - mix.machine.memoryGb.fixed),
        usedGb: mix.machine.memoryGb.pq,
        poolGb: mix.machine.poolGb,
      }
    : null;
  // The limit that binds now: memory when the mix does not fit, else what slows a model's busy
  // streams below the usable speed (load.js `binding`). What would stop more users is separate
  // (each member's `growthLimit`, at `maxUsers`).
  const binding =
    mix?.fit === 'no'
      ? 'memory'
      : (BINDING_ORDER.find((b) => results.some((r) => r.binding === b)) ?? null);
  const focusMember = members.find((m) => m.index === view) ?? null;
  return {
    ...own,
    focus,
    focusDep: memberKey(focus),
    members,
    canAddMember: members.length < MAX_MEMBERS,
    canRemoveMember: members.length > 1,
    deployments: active ? members : null,
    mixActive: active,
    mix,
    // 'invalid': the load model could not take the mix (an engine that cannot run a version, …).
    mixFit: mix ? (mix.machine ? mix.fit : 'invalid') : null,
    // Why the load model could not take the mix: which model, and for a context too short for
    // its usage profile, how much it needs.
    mixProblem: mixProblemOf(mix, ready),
    // Why a mix cannot be estimated, and what would make it estimable (mixUnknownOf).
    mixUnknown: unknown.cause,
    mixHelp: unknown.help,
    // The member in view has its model, version and engine, so the mix says how it does.
    mixReady: Boolean(mix && own.chosen && own.engine),
    mixMemory: memory,
    mixBinding: binding,
    mixGrowth: focusMember?.growthLimit
      ? { limit: focusMember.growthLimit, maxUsers: focusMember.maxUsers }
      : null,
    mixSwapped: members.filter((m) => m.status === 'swapped').map((m) => m.name),
    mixSize: ready.length,
    // Another model on the machine has no model, version or engine yet: the verdict is "so far".
    mixPending: members.length > 1 && ready.length < members.length,
    memberCount: members.length,
    profiles: (catalog.usageProfiles ?? []).map((p) => ({ id: p.id, label: p.label })),
    // About the conversation, not the build (engine.js): a newcomer's wording, turns without progress.
    talk,
    // The one headline speed every surface quotes: one conversation at its start (tok/s per
    // stream, est.), with the other figures labelled beside it: a full window, the per-user
    // speed at busy times when there is a mix, and a public measurement where one matches.
    headline: own.chosen
      ? {
          tps: own.chosen.tps,
          basis: 'start',
          fullTps: own.chosen.tpsFull,
          ctxK: own.chosen.ctxK,
          busyTps: focusMember?.tps ?? null,
          percentile: mix?.percentile ?? null,
          measuredTps: own.chosen.measured?.tps ?? null,
          measured: own.chosen.measured ?? null,
        }
      : null,
    // Phones and tablets, for "Which phone?" (catalog hardware `class: "phone"`).
    phones: PHONES,
    ...routeContext,
  };
}

// ---------- routes: ways to get an AI other than the own machine (AUDIENCES.md §2) ----------
// Shopping records come from offers.js (demo-only, dated, sourced per field). Candidates follow the
// shared shape (ROUTES contract): numbers, ids, sources and the words the records carry (a cost
// basis, a policy summary); sentences are added by domain.js from the phrasebook.
export const ROUTES = [
  'assistant_app',
  'model_api',
  'hosted_weights',
  'rented_gpu',
  'own_device',
  'own_server',
  'buy_or_colo',
  'hybrid',
];
export const HOSTED_ROUTES = ROUTES.slice(0, 4);
// Servers someone operates for others: their own (own_server) or bought for a room or a colocator.
export const SERVER_ROUTES = ['own_server', 'buy_or_colo'];
// What a hybrid leg can be: any single route except another composition or a purchase.
export const LEG_ROUTES = [
  'own_server',
  'own_device',
  'assistant_app',
  'model_api',
  'hosted_weights',
  'rented_gpu',
];
const SHORTLIST_MAX = 3;
// Organisations that buy seats and answer for others' data (not "just me").
const TEAM_ORGS = new Set(['team', 'company', 'public_body', 'school']);
// Requirements that are agreements: a vendor stating one is available is not the buyer having
// signed it (AUDIENCES.md §4: agreement availability vs executed coverage).
const AGREEMENTS = new Set(['baa', 'dpa']);

const numberOr = (v, fallback = null) => (v == null || v === '' ? fallback : Number(v));
const listOf = (v) => (v == null || v === '' ? [] : String(v).split(',').filter(Boolean));
/** A record field may be a plain value or a fact object { value, source, checked, status }. */
const factOf = (f) => (f && typeof f === 'object' && 'value' in f ? f : null);
const valueOf = (f) => (factOf(f) ? f.value : (f ?? null));
// Hard requirements said ("none" settles the step without one), nice-to-haves, the data class.
const requirementsOf = (values) => listOf(values.requirements).filter((r) => r !== 'none');
const niceOf = (values) => listOf(values.niceToHave).filter((r) => r !== 'none');
const dataClassOf = (values) =>
  values.dataClass && values.dataClass !== 'none' ? values.dataClass : null;
// Team plans (workspace admin, seats) instead of personal ones: an organisation, several seats,
// a requirement or a data class said.
const teamMode = (values) =>
  TEAM_ORGS.has(values.org) ||
  numberOr(values.seats, 1) > 1 ||
  requirementsOf(values).length > 0 ||
  dataClassOf(values) != null;

/**
 * Hybrid legs, stored as one value: `route.dataClass.share` per leg, joined by "+" (share empty
 * while not said): "own_server.restricted.70+model_api.public.30".
 */
export function legsOf(v) {
  if (v == null || v === '') return [];
  return String(v)
    .split('+')
    .map((s, i) => {
      const [route, dataClass, share] = s.split('.');
      return {
        key: `leg${i + 1}`,
        index: i,
        route,
        dataClass,
        share: share === '' || share == null ? null : Number(share),
      };
    });
}
export const legsValue = (legs) =>
  legs.map((l) => `${l.route}.${l.dataClass}.${l.share ?? ''}`).join('+');

/** The routes whose steps apply: the route, or for a hybrid the composition and its legs' routes. */
export function activeRoutes(values) {
  const route = values.route;
  if (!route) return [];
  if (route !== 'hybrid') return [route];
  return ['hybrid', ...new Set(legsOf(values.legs).map((l) => l.route))];
}

function marketOf(values) {
  const id = values.market ?? 'US';
  return id === 'US'
    ? { id, currency: 'USD', assumed: values.market == null }
    : { id, currency: null, unknown: true };
}

function scenarioOf(values) {
  return {
    needs: values.needs ?? null,
    seats: numberOr(values.seats),
    messagesPerDay: numberOr(values.messagesPerDay),
    requestsPerDay: numberOr(values.requestsPerDay),
    inputTokens: numberOr(values.inputTokens),
    outputTokens: numberOr(values.outputTokens),
    cachedShare: numberOr(values.cachedShare),
    peakConcurrency: numberOr(values.peakConcurrency),
    hoursPerMonth: numberOr(values.hoursPerMonth),
    // Sessions at once on a server someone runs (own_server, buy_or_colo).
    concurrency: numberOr(values.concurrency),
  };
}

/**
 * A cost as candidates carry it: the record's own words stay in `basis`; `basisCode` says what
 * kind of cost it is (plan, usage, hours, electricity). In a market without prices here the
 * amount is withheld and the market named as unknown.
 */
function priced(cost, market, basisCode) {
  const base = {
    amount: null,
    currency: null,
    basis: null,
    partial: false,
    unknowns: [],
    sources: [],
    ...cost,
    basisCode,
  };
  if (!market.unknown) return base;
  return {
    ...base,
    amount: null,
    currency: null,
    unknowns: [...new Set([...(base.unknowns ?? []), 'market'])],
  };
}

/** Stable, brand-neutral order: already paid for first, then confirmed, known cost, then title. */
const byCost = (a, b) =>
  Number(b.have) - Number(a.have) ||
  Number(a.eligibility === 'not_confirmed') - Number(b.eligibility === 'not_confirmed') ||
  (a.monthlyCost.amount ?? Infinity) - (b.monthlyCost.amount ?? Infinity) ||
  a.title.localeCompare(b.title, 'en');

/** A fact row; `f` may be a record's fact object (its value, unit, source and date are taken). */
const fact = (key, label, f, extra = {}) => {
  const o = factOf(f);
  const value = o ? o.value : (f ?? null);
  return {
    key,
    label,
    value,
    unit: o?.unit ?? null,
    source: o?.source ?? null,
    checked: o?.checked ?? null,
    status: o?.status ?? (value == null ? 'unknown' : 'sourced'),
    ...(o?.note ? { note: o.note } : {}),
    ...extra,
  };
};

// Where an app runs: a web app runs on any device with a browser; otherwise the plan must name
// the device's own platform (Apple Intelligence on a Mac, not on "a phone" of unknown make).
const PLATFORM = { mac: /^(mac|macos)\b/i, windows: /^windows\b/i, gaming: /^windows\b/i };
const runsOn = (p, device) =>
  (p.platforms ?? []).some((x) => /^web\b/i.test(x) || Boolean(PLATFORM[device]?.test(x)));

function planCandidate(p, market) {
  const price = p.price;
  const privacy = p.privacy ?? null;
  const training = factOf(privacy?.trainingDefault);
  return {
    key: `plan:${p.id}`,
    route: 'assistant_app',
    kind: 'plan',
    id: p.id,
    title: p.title,
    vendor: p.vendor,
    product: p.product,
    scope: p.scope ?? null,
    platforms: p.platforms ?? [],
    facts: [
      ...(p.needs ?? []).map((n) =>
        fact(`need_${n.need}`, n.label, n.value ?? null, {
          source: n.source ?? null,
          checked: n.checked ?? null,
          status: n.status ?? 'unknown',
          ...(n.note ? { note: n.note } : {}),
          row: 'capabilities',
        }),
      ),
      ...(p.entitlements ?? []).map((e) => fact(e.key, e.label, e, { row: 'capabilities' })),
      ...(p.limits ?? []).map((l, i) => fact(`limit_${i}`, l.label, l, { row: 'limits' })),
      fact('platforms', 'works on', (p.platforms ?? []).join(', ') || null, {
        source: p.start?.url ?? null,
        row: 'setup',
      }),
    ],
    price: price ?? null,
    perSeat: Boolean(price?.perSeat),
    monthlyCost: priced(
      {
        ...p.monthlyCost,
        sources: price
          ? [{ label: 'price', url: price.source, checked: price.checked, status: price.status }]
          : [],
      },
      market,
      'plan',
    ),
    // An annual-only plan is paid up front: cash due now is the year for every billed seat (the
    // same seats, people or minimum the monthly cost bills), not the monthly equivalent.
    upfront:
      price?.annualOnly && price.value != null && !market.unknown
        ? {
            amount:
              (price.period === 'year' ? price.value : price.value * 12) * (p.billedUnits ?? 1),
            currency: price.currency,
            basis: null,
            basisCode: 'annual',
            sources: [{ label: 'price', url: price.source, checked: price.checked }],
          }
        : null,
    privacy: privacy
      ? {
          trainingDefault: valueOf(privacy.trainingDefault) ?? 'unknown',
          optOut: valueOf(privacy.optOut),
          retention: valueOf(privacy.retention),
          businessNoTraining: valueOf(privacy.businessNoTraining),
          source: training?.source ?? privacy.source ?? null,
          checked: training?.checked ?? privacy.checked ?? null,
        }
      : null,
    start: p.start ?? null,
    affiliate: null,
    have: Boolean(p.have),
    free: p.monthlyCost?.amount === 0,
    eligibility: p.eligibility ?? (p.eligible === false ? 'excluded' : 'eligible'),
    // The record's own reason ("free", "up to 150 seats"), else by kind.
    reasonText: p.why || null,
    reason: p.have ? 'have' : p.monthlyCost?.amount === 0 ? 'free' : 'paid',
    action: `set:hostedPlan:${p.id}`,
  };
}

// Candidate lists per situation: the context is derived many times per turn.
const ROUTE_CACHE = new Map();
const cached = (key, fn) => {
  if (!ROUTE_CACHE.has(key)) {
    if (ROUTE_CACHE.size > 64) ROUTE_CACHE.clear();
    ROUTE_CACHE.set(key, fn());
  }
  return ROUTE_CACHE.get(key);
};

// "Vibe (formerly Le Chat)" and "Vibe" are one product.
const productName = (p) =>
  String(p.product ?? p.vendor)
    .replace(/\s*\(.*?\)\s*/g, ' ')
    .trim();
const productId = (p) =>
  productName(p)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');

/** Every plan for the stated situation that runs on the device (eligible, then not confirmed). */
function plansOf(values, market) {
  const args = {
    market: market.id,
    needs: values.needs ?? undefined,
    spendPreference: values.spendPreference ?? 'any',
    dataBoundary: ['device_only', 'no_training'].includes(values.dataBoundary)
      ? values.dataBoundary
      : 'any',
    seats: numberOr(values.seats, 1),
    have: listOf(values.have),
  };
  const device = values.device ?? null;
  return cached(`plans:${JSON.stringify(args)}:${device}`, () =>
    OFFERS.plansFor(args)
      .filter((p) => p.have || runsOn(p, device))
      .map((p) => planCandidate(p, market))
      .filter((p) => p.eligibility !== 'excluded' || p.have)
      .sort(byCost),
  );
}

/**
 * The app shortlist: plans already paid for, then one plan per product (its cheapest one), cheapest
 * first. Products the speaker named come first, and are the only ones when two or more of them
 * have a plan here. "Free only" keeps free plans (and what is already paid for).
 */
function planShortlist(values, market) {
  let plans = plansOf(values, market).filter((p) => p.eligibility !== 'excluded');
  if (values.spendPreference === 'free') plans = plans.filter((p) => p.free || p.have);
  // Several people: plans with shared billing and seats, not personal logins to share.
  const shared = plans.filter((p) => p.have || (p.perSeat && p.scope !== 'personal'));
  if (numberOr(values.seats, 1) > 1 && shared.length) plans = shared;
  const named = listOf(values.products);
  const mine = plans.filter((p) => named.includes(productId(p)));
  const pool = new Set(mine.map(productId)).size >= 2 ? mine : [...mine, ...plans];
  const out = [];
  const seen = new Set();
  for (const p of pool) {
    if (out.includes(p) || (!p.have && seen.has(productId(p)))) continue;
    seen.add(productId(p));
    out.push(p);
  }
  return out.slice(0, SHORTLIST_MAX).sort(byCost);
}

/** Products with plans here (for "ChatGPT or Claude?"): id and the name as written. */
export function productsOf(market = 'US') {
  return cached(`products:${market}`, () => {
    const seen = new Map();
    for (const p of OFFERS.plansFor({ market })) {
      const id = productId(p);
      if (!seen.has(id)) seen.set(id, { id, label: productName(p), vendor: p.vendor });
    }
    return [...seen.values()];
  });
}

const LEAVES_DEVICE = 'runs on the vendor’s servers; your words leave this device';
const NO_PRIVACY_RECORD =
  'no record of how this provider handles your data (training not confirmed)';
const LEGS_LEAVE_DEVICE =
  'Your words must stay on your device, so no part of the work can run anywhere else, not on an outside service and not on your own servers: the split cannot be used as set';
const LEG_ELSEWHERE = 'runs on another machine, not this device';

/**
 * One verdict for a request's size against a context limit (API models and hosted endpoints,
 * with or without volume): excluded on a known excess, not confirmed when a stated request meets
 * an unconfirmed limit, else eligible. `reason` says why when it is not eligible.
 */
function contextVerdict(contextLimit, s) {
  const a = OFFERS.contextAssessment(contextLimit, s.inputTokens, s.outputTokens);
  const reason =
    a.eligibility === 'excluded'
      ? `a request of ${a.whole ? '' : 'at least '}${a.requested} tokens exceeds the ${contextLimit.value}-token context limit`
      : a.incomplete
        ? 'context fit not checked until you give the other size'
        : a.eligibility === 'not_confirmed'
          ? 'context limit not confirmed'
          : null;
  return { eligibility: a.eligibility, reason };
}

function apiCandidates(values, market) {
  const s = scenarioOf(values);
  const boundary = values.dataBoundary ?? 'any';
  const key = `api:${market.id}:${boundary}:${s.requestsPerDay}:${s.inputTokens}:${s.outputTokens}:${s.cachedShare}`;
  return cached(key, () =>
    OFFERS.apiModels({ market: market.id })
      .map((m) => {
        const q = OFFERS.apiQuote({
          modelId: m.id,
          requestsPerDay: s.requestsPerDay ?? undefined,
          inputTokens: s.inputTokens ?? undefined,
          outputTokens: s.outputTokens ?? undefined,
          cachedShare: s.cachedShare ?? 0,
        });
        const lines = q.lines ?? [];
        // Excluded: over the published context limit, or device-only (any API sends the words to
        // the vendor). A stated request against a limit that is not confirmed is not confirmed.
        // The vendors' no-training outcome is applied by withMeets (compliance.json).
        const ctx = contextVerdict(q.contextLimit, s);
        const reasons = [];
        if (boundary === 'device_only') reasons.push(LEAVES_DEVICE);
        if (ctx.reason) reasons.push(ctx.reason);
        const eligibility = boundary === 'device_only' ? 'excluded' : ctx.eligibility;
        return {
          key: `api:${m.id}`,
          route: 'model_api',
          kind: 'api',
          id: m.id,
          title: m.name ?? m.title ?? `${m.vendor} ${m.modelId ?? m.id}`,
          name: m.name ?? null,
          vendor: m.vendor ?? q.vendor,
          tier: m.tier ?? null,
          facts: [
            ...lines.map((l, i) =>
              fact(`line_${i}`, l.label, l.amount, {
                unit: q.monthly?.currency ?? 'USD',
                rate: l.rate,
                rateUnit: l.rateUnit,
                quantity: l.quantity,
                quantityUnit: l.unit,
                source: l.source,
                checked: l.checked,
                status: l.status ?? 'sourced',
              }),
            ),
            // Prices sit in the kind's own section (no shared row): never under capabilities.
            fact('inputRate', 'input', m.input ?? null),
            fact('outputRate', 'output', m.output ?? null),
            fact('context', 'context', q.contextLimit ?? m.contextLimit ?? null, {
              row: 'limits',
            }),
          ],
          lines,
          band: q.band ?? null,
          fits: q.fits ?? null,
          monthlyCost: priced(
            {
              ...q.monthly,
              sources: lines.map((l) => ({
                label: l.label,
                url: l.source,
                checked: l.checked,
                status: l.status ?? 'sourced',
              })),
            },
            market,
            'usage',
          ),
          upfront: null,
          privacy: m.privacy ?? null,
          start: q.start ?? m.start ?? null,
          affiliate: null,
          have: false,
          eligibility,
          reasonText: reasons.join('; ') || null,
          reason: 'usage',
          notes: q.notes ?? [],
          action: `set:apiModel:${m.id}`,
        };
      })
      .sort(byCost),
  );
}

/** One model per vendor (its cheapest at this use), cheapest first. */
function onePerVendor(list) {
  const seen = new Set();
  return list.filter((x) => !seen.has(x.vendor) && seen.add(x.vendor));
}

/**
 * Serverless endpoints for the chosen open model. The monthly quote splits input into uncached and
 * cached tokens at the stated cached share (the endpoint's own cached-input rate; cache charges
 * the records do not cover are named as unknowns). An endpoint whose published context limit is
 * below one request, or whose provider trains on requests when the speaker ruled that out, is not
 * offered; one whose no-training policy is not confirmed is 'not_confirmed'.
 */
function endpointCandidates(values, market) {
  if (!values.model) return [];
  const s = scenarioOf(values);
  const boundary = values.dataBoundary ?? 'any';
  const key = `endpoints:${values.model}:${market.id}:${boundary}:${JSON.stringify(s)}`;
  return cached(key, () =>
    OFFERS.endpointsFor({ openModelId: values.model })
      .map((e) => {
        const inRate = valueOf(e.priceFacts?.in) ?? e.price?.in ?? null;
        const outRate = valueOf(e.priceFacts?.out) ?? e.price?.out ?? null;
        const cachedRate = valueOf(e.priceFacts?.cachedIn) ?? e.price?.cachedIn ?? null;
        const share = Math.min(1, Math.max(0, s.cachedShare ?? 0));
        const unknowns = [
          s.requestsPerDay == null && 'requestsPerDay',
          s.inputTokens == null && 'inputTokens',
          s.outputTokens == null && 'outputTokens',
          inRate == null && 'inputRate',
          outRate == null && 'outputRate',
        ].filter(Boolean);
        // Cached input: its own rate when published; write or storage charges are not recorded.
        const cacheUnknowns =
          share > 0
            ? [cachedRate == null && 'cachedInputRate', 'cacheCharges'].filter(Boolean)
            : [];
        const n = (s.requestsPerDay ?? 0) * 30;
        const inputTokens = n * (s.inputTokens ?? 0);
        const amount = unknowns.length
          ? null
          : Math.round(
              ((inputTokens * (1 - share) * inRate +
                (cachedRate != null ? inputTokens * share * cachedRate : 0) +
                n * s.outputTokens * outRate) /
                1e6) *
                100,
            ) / 100;
        const src = e.price?.source ?? null;
        const checked = e.price?.checked ?? null;
        const at = { source: src, checked };
        const retention = e.retention ?? null;
        const ctx = contextVerdict(e.contextLimit, s);
        const noTraining = retention?.noTraining ?? null;
        const eligibility =
          ctx.eligibility === 'excluded' ||
          boundary === 'device_only' ||
          (boundary === 'no_training' && noTraining === false)
            ? 'excluded'
            : ctx.eligibility === 'not_confirmed' ||
                (boundary === 'no_training' && noTraining !== true)
              ? 'not_confirmed'
              : 'eligible';
        return {
          key: `endpoint:${e.endpointId}`,
          route: 'hosted_weights',
          kind: 'endpoint',
          id: e.endpointId,
          title: e.providerName ?? e.provider,
          name: e.name ?? null,
          // The serving provider's id: its own terms and evidence (complianceFor), not the publisher's.
          providerId: e.provider,
          vendor: e.providerName ?? e.provider,
          facts: [
            fact('inputRate', 'input', e.priceFacts?.in ?? inRate, {
              unit: e.price?.unit ?? null,
              ...(e.priceFacts?.in ? {} : at),
            }),
            fact('outputRate', 'output', e.priceFacts?.out ?? outRate, {
              unit: e.price?.unit ?? null,
              ...(e.priceFacts?.out ? {} : at),
            }),
            ...(share > 0
              ? [
                  fact('cachedInputRate', 'cached input', e.priceFacts?.cachedIn ?? cachedRate, {
                    unit: e.price?.unit ?? null,
                    ...(e.priceFacts?.cachedIn ? {} : at),
                  }),
                ]
              : []),
            fact('quantization', 'quantization', e.quantization ?? null, { row: 'capabilities' }),
            fact('context', 'context', e.contextLimit ?? null, { row: 'limits' }),
            ...(e.measured?.tps != null
              ? [
                  fact('tps', 'speed', e.measured.tps, {
                    unit: 'tokens/s',
                    source: e.measured.source ?? null,
                    checked: e.measured.checked ?? null,
                    note: e.measured.label ?? null,
                    row: 'speed',
                  }),
                ]
              : []),
          ],
          monthlyCost: priced(
            {
              amount,
              currency: amount == null ? null : 'USD',
              basis: null,
              partial: amount != null && cacheUnknowns.length > 0,
              unknowns: amount == null ? unknowns : cacheUnknowns,
              sources: src ? [{ label: 'rates', url: src, checked, status: 'sourced' }] : [],
            },
            market,
            'usage',
          ),
          upfront: null,
          // The serving provider's own terms, never the model publisher's.
          privacy: retention
            ? {
                trainingDefault:
                  retention.noTraining === true
                    ? 'off'
                    : retention.noTraining === false
                      ? 'on'
                      : 'unknown',
                retention:
                  retention.zeroRetention === true
                    ? 'none'
                    : retention.zeroRetention === false
                      ? 'kept'
                      : null,
                ...(retention.summary ? { summary: retention.summary } : {}),
                source: retention.source ?? null,
                checked: retention.checked ?? checked,
              }
            : null,
          start: e.start ?? (src ? { url: src, kind: 'official' } : null),
          affiliate: null,
          have: false,
          eligibility,
          reasonText: ctx.reason,
          reason: 'usage',
          action: `set:endpoint:${e.endpointId}`,
        };
      })
      .filter((x) => x.eligibility !== 'excluded')
      .sort(byCost),
  );
}

/**
 * Files of a model in the order a rental prefers them: the 8-bit version first (else the closest
 * above it), then the larger of the lower-bit ones. The first one an engine runs on the rented
 * card is the one sized (rentalCandidates).
 */
function rentalArtifactOrder(model) {
  const up = model.artifacts
    .filter((a) => a.bits >= 8)
    .sort((a, b) => a.bits - b.bits || a.gb - b.gb);
  const down = model.artifacts
    .filter((a) => a.bits < 8)
    .sort((a, b) => b.bits - a.bits || a.gb - b.gb);
  return [...up, ...down];
}

/**
 * Memory one copy of the model needs for `sessions` at once: the file (`artifact`, else the first
 * in rentalArtifactOrder), plus the cache at the context (default: the catalog's) for the sessions
 * at the busiest moment, plus the engine overhead (catalog assumptions). An estimate, shown as
 * one. Without the model's cache size it is a lower bound (`kvKnown` false): enough memory is
 * then not confirmed.
 */
function rentalNeedGb(model, sessions, contextTokens = A.defaultContextTokens, artifact = null) {
  const pick = artifact ?? rentalArtifactOrder(model)[0];
  const kv = kvCacheGb(model, contextTokens);
  return {
    gb: pick.gb + (kv ?? 0) * sessions + A.engineOverheadGb,
    bits: pick.bits,
    artifact: pick,
    kvKnown: kv != null && !kvIsLowerBound(model),
  };
}

/**
 * What one rental offer gives for `sessions`: each billed instance (`units`) is its own machine
 * (`gpusPerUnit` GPUs, `vramGb` each); separate instances are never one pool. Every instance
 * holds a complete copy of the model and serves its share of the sessions (independent
 * replicas). null when a copy with its share of the sessions does not fit in one instance.
 */
export function rentalPlacement(entry, artifact, r, gpuVramGb, sessions) {
  const perGpu = r.vramGb ?? gpuVramGb;
  const gpusPerUnit = valueOf(r.gpusPerUnit) ?? 1;
  const units = r.units ?? 1;
  const unitVramGb = perGpu * gpusPerUnit;
  const perReplica = Math.ceil(sessions / units);
  const need = rentalNeedGb(entry, perReplica, A.defaultContextTokens, artifact);
  if (need.gb > unitVramGb) return null;
  return {
    need,
    perGpu,
    gpusPerUnit,
    units,
    unitVramGb,
    perReplica,
    usedGpus: Math.max(1, Math.ceil(need.gb / perGpu)),
  };
}

function rentalCandidates(values, market) {
  const entry = catalog.models.find((m) => m.id === values.model);
  if (!entry || !OFFERS.rentalGpus) return [];
  const s = scenarioOf(values);
  const sessions = s.peakConcurrency ?? 1;
  const hours = s.hoursPerMonth ?? 730;
  return cached(`rentals:${values.model}:${sessions}:${hours}:${market.id}`, () => {
    const order = rentalArtifactOrder(entry);
    const gpus = OFFERS.rentalGpus()
      .filter((g) => g.vramGb > 0)
      .sort((a, b) => a.vramGb - b.vramGb);
    // Artifact, engine and card are chosen together: the file is the first in preference order
    // that some engine runs on this card. A card nothing runs on is left out, so no fit, speed or
    // price per token is quoted for it.
    const sizedCards = gpus.flatMap((g) => {
      const hwId = g.catalogHardware[0] ?? null;
      const artifact = order.find((a) =>
        rentalRuns({ gpu: g.gpu, hwId, vramGb: g.vramGb, artifact: a }),
      );
      return artifact
        ? [
            {
              g,
              hwId,
              artifact,
              need: rentalNeedGb(entry, sessions, undefined, artifact),
            },
          ]
        : [];
    });
    // Offers of `count` GPUs whose every instance holds a full copy (rentalPlacement).
    // Every billed unit count that works is tried, from `count` GPUs up: more units mean more
    // replicas, each serving fewer sessions. An offer is kept at the smallest billing that places.
    const MAX_RENTAL_GPUS = 64;
    const offersOf = ({ g, artifact }, count) => {
      const found = new Map();
      for (let k = count; k <= MAX_RENTAL_GPUS; k++) {
        const rows = OFFERS.rentalsFor({ gpu: g.gpu, count: k, hoursPerMonth: hours });
        for (const r of rows) {
          const id = r.id ?? `${r.provider}|${r.sku}`;
          if (found.has(id)) continue;
          const place = rentalPlacement(entry, artifact, r, g.vramGb, sessions);
          if (place) found.set(id, { r, place });
        }
        if (found.size >= rows.length) break;
      }
      return [...found.values()];
    };
    const withOffers = (list) =>
      list.filter((x) => x.count <= 8 && offersOf(x, x.count).length > 0);
    // The three smallest GPUs that hold it alone with the headroom a suggestion keeps (else the
    // smallest ones that hold it at all); failing that, the smallest count of the largest GPUs
    // that has offers. A size with no offer whose instances hold a full copy is skipped for the
    // next suitable one.
    const holds = sizedCards.filter((c) => c.g.vramGb >= c.need.gb);
    const roomy = holds.filter((c) => c.need.gb <= c.g.vramGb * (1 - A.pickHeadroom));
    const single = withOffers((roomy.length ? roomy : holds).map((c) => ({ ...c, count: 1 })));
    const sizes = single.length
      ? single.slice(0, 3)
      : withOffers(
          sizedCards
            .map((c) => ({ ...c, count: Math.ceil(c.need.gb / c.g.vramGb) }))
            .sort((a, b) => a.count - b.count || b.g.vramGb - a.g.vramGb),
        ).slice(0, 1);
    return sizes
      .filter((x) => x.count <= 8)
      .flatMap((size) => {
        const { g, hwId, artifact } = size;
        return offersOf(size, size.count).map(({ r, place }) => {
          const { need, gpusPerUnit, units, unitVramGb, perReplica, usedGpus } = place;
          const n = r.gpus ?? size.count;
          // Estimated speed of one instance from the GPU's published memory bandwidth (QA
          // wow10): per session at a conversation's start; the instances' sessions add up.
          const one = rentalSpeedOf({
            modelId: entry.id,
            artifact,
            gpu: g.gpu,
            hwId,
            vramGb: place.perGpu,
            count: usedGpus,
            sessions: perReplica,
          });
          const speed = one && { ...one, streams: Math.min(sessions, one.streams * units) };
          const perGpu = valueOf(r.perGpuHour);
          const instance = valueOf(r.instanceHour);
          const src = r.source ?? factOf(r.perGpuHour)?.source ?? null;
          const checked = r.checked ?? factOf(r.perGpuHour)?.checked ?? null;
          const at = { source: src, checked };
          const gpuName = r.gpuLabel ?? g.label ?? g.gpu;
          const id = r.id ?? `${r.provider}|${r.sku}`;
          const free = Math.round((unitVramGb - need.gb) * 10) / 10;
          return {
            key: `rental:${id}`,
            route: 'rented_gpu',
            kind: 'rental',
            id,
            title: `${r.providerName ?? r.provider} · ${n} × ${gpuName}`,
            spokenTitle: `${r.providerName ?? r.provider}, ${n} × ${gpuName}`,
            vendor: r.providerName ?? r.provider,
            facts: [
              fact('provider', 'provider', r.providerName ?? r.provider, at),
              fact('region', 'region', r.region ?? null, factOf(r.region) ? {} : at),
              fact('gpu', 'GPU', g.gpu, { ...at, display: gpuName, row: 'capabilities' }),
              fact('gpus', 'GPUs', n, at),
              fact('gpuVram', 'memory of each GPU', place.perGpu, { ...at, unit: 'GB' }),
              fact('vram', 'GPU memory in one instance', unitVramGb, {
                ...at,
                unit: 'GB',
                row: 'limits',
              }),
              fact('replicas', 'copies of the model', units, {
                status: 'inferred',
                note:
                  units > 1
                    ? `${units} separate instances of ${gpusPerUnit} GPU${gpusPerUnit === 1 ? '' : 's'}, each holding the whole model and serving ${perReplica} session${perReplica === 1 ? '' : 's'}`
                    : `one instance of ${gpusPerUnit} GPU${gpusPerUnit === 1 ? '' : 's'}`,
              }),
              fact('need', 'memory needed in each instance', Math.round(need.gb * 10) / 10, {
                unit: 'GB',
                status: need.kvKnown ? 'inferred' : 'unknown',
                note: need.kvKnown
                  ? `${need.bits}-bit version, ${perReplica} at once, ${free} GB left free`
                  : `${need.bits}-bit version, ${perReplica} at once, at most ${free} GB left free: cache or state size not confirmed`,
                bits: need.bits,
                format: formatOf(artifact),
                // GPU memory left in one instance once the model and its cache are in (estimate).
                freeGb: need.kvKnown ? free : null,
              }),
              fact('hours', 'hours a month', hours, {
                unit: 'h',
                status: s.hoursPerMonth == null ? 'inferred' : 'user_supplied',
              }),
              fact('perGpuHour', 'per GPU-hour', r.perGpuHour ?? null),
              fact('terms', 'terms', r.terms ?? r.term ?? r.commitment ?? null, {
                ...at,
                row: 'setup',
              }),
              ...(speed
                ? [
                    fact('tps', 'speed', Math.round(speed.perStreamTps), {
                      unit: 'tokens/s',
                      status: 'estimated',
                      confidence: speed.confidence,
                      source: speed.source,
                      checked: speed.checked,
                      note: `est. from ${speed.bandwidthGBs.toLocaleString('en-US')} GB/s memory bandwidth${speed.gpus > 1 ? ` × ${speed.gpus} GPUs, links not counted` : ''}${speed.note ? `; ${speed.note}` : ''}`,
                      row: 'speed',
                    }),
                  ]
                : []),
            ],
            throughput: speed
              ? {
                  tokensPerSecond:
                    speed.perStreamTps *
                    Math.min(sessions, units * Math.min(perReplica, one.streams)),
                  streams: speed.streams,
                  perStreamTps: speed.perStreamTps,
                  status: 'estimated',
                  confidence: speed.confidence,
                  note: 'est. from GPU memory bandwidth',
                  assumptions: speed.assumptions,
                }
              : null,
            hourly: {
              amount:
                instance != null ? instance * (r.units ?? 1) : perGpu != null ? perGpu * n : null,
              currency: 'USD',
              source: src,
              checked,
            },
            monthlyCost: priced(
              {
                ...r.monthly,
                currency: r.monthly?.currency ?? 'USD',
                partial: Boolean(r.monthly?.partial),
                unknowns: r.monthly?.unknowns ?? [],
                sources: src ? [{ label: 'rate', url: src, checked, status: 'sourced' }] : [],
              },
              market,
              'hours',
            ),
            upfront: null,
            privacy: null,
            start: r.start ?? (src ? { url: src, kind: 'official' } : null),
            affiliate: null,
            have: false,
            // Without the model's cache size, enough GPU memory is not confirmed.
            eligibility: need.kvKnown ? 'eligible' : 'not_confirmed',
            reason: 'hours',
            action: `set:rental:${id}`,
          };
        });
      })
      .sort(byCost);
  });
}

/** The own build as a candidate (mixed lists, compare); views measure it from `values`. */
function localCandidate(values, own) {
  if (!own.chosen || !own.hw || !own.model) return null;
  const price = own.hw.price;
  const kept = ['model', 'hw', 'ram', 'count', 'reserve', 'recipe', 'engine', 'ctx', 'concurrency'];
  // All sessions together and the power draw at the stated sessions (capacity.js estimates),
  // for the unit economics (offers.js economicsFor).
  const sessions = numberOr(values.concurrency, 1);
  const rated = capacityOf({
    modelId: own.model.id,
    recipe: own.chosen.key,
    hwId: values.hw,
    ram: values.ram != null ? Number(values.ram) : null,
    engineId: values.engine ?? null,
    contextTokens: own.opts.contextTokens,
    kvCache: values.kv ?? null,
    reserve: Boolean(values.reserve),
    ...gpuChoiceOf(values),
    count: own.hw.countUnit === 'gpu' ? own.hw.gpus : Number(values.count ?? 1),
    concurrency: sessions,
  });
  return {
    key: 'local',
    route: 'own_device',
    kind: 'local',
    id: 'local',
    title: `${own.model.l1} ${own.model.l2}`,
    vendor: null,
    facts: [
      fact('hw', 'machine', own.hw.short ?? own.hw.label, {
        status: own.hwAssumed ? 'assumed' : 'user_supplied',
        row: 'setup',
      }),
      ...(own.chosen.tps != null
        ? [
            fact('tps', 'speed', Math.round(own.chosen.tps), {
              unit: 'tokens/s',
              status: 'inferred',
              row: 'speed',
            }),
          ]
        : []),
    ],
    monthlyCost: {
      amount: null,
      currency: 'USD',
      basis: null,
      basisCode: 'electricity',
      partial: true,
      unknowns: ['electricity'],
      // The purchase is paid once, never in the month: named as left out (candidate-view.js).
      excludes:
        rated.hardwareUsd != null
          ? [
              {
                key: 'hardware',
                label: 'hardware purchase',
                amount: rated.hardwareUsd,
                currency: 'USD',
              },
            ]
          : [],
      sources: [],
    },
    upfront:
      rated.hardwareUsd != null
        ? {
            amount: rated.hardwareUsd,
            currency: 'USD',
            basis: price.basis ?? null,
            basisCode: 'hardware',
            scope: price.scope ?? null,
            sources: [
              { label: 'price', url: price.source, checked: price.date, status: 'sourced' },
            ],
          }
        : null,
    // Output tokens a second for all sessions at once and the power draw (capacity.js
    // estimates), read by the unit economics (offers.js economicsFor).
    throughput:
      rated.aggregateTps != null
        ? {
            tokensPerSecond: rated.aggregateTps,
            streams: sessions,
            status: 'estimated',
            note: `${sessions} at once, all sessions together (estimate)`,
          }
        : null,
    powerKw:
      rated.powerW != null ? { value: rated.powerW / 1000, unit: 'kW', status: 'estimated' } : null,
    privacy: { trainingDefault: 'off', retention: 'local', source: null, checked: null },
    start: null,
    affiliate: null,
    have: false,
    eligibility: 'eligible',
    reason: 'local',
    values: Object.fromEntries(kept.filter((k) => values[k] != null).map((k) => [k, values[k]])),
    action: 'set:route:own_device',
  };
}

/** Every candidate of a route, those a hard requirement or the request rules out included. */
function allCandidates(route, values, market) {
  if (route === 'assistant_app')
    return teamMode(values) ? teamCandidates(values, market) : plansOf(values, market);
  if (route === 'model_api') return apiCandidates(values, market);
  if (route === 'hosted_weights') return endpointCandidates(values, market);
  if (route === 'rented_gpu') return rentalCandidates(values, market);
  if (route === 'buy_or_colo') return systemGroups(values, market).all;
  return [];
}

/**
 * The accepted data boundary on a route that runs on someone else's machine: "device only"
 * excludes the candidate whatever else is true of it (a plan already held, a cheap offer). The
 * one place a rental, which has no vendor statement of its own, meets the boundary.
 */
function withBoundary(x, values) {
  if (values.dataBoundary === 'no_training' && x.privacy == null && x.eligibility !== 'excluded') {
    // A rental states nothing about the provider's handling of data: not confirmed, never eligible.
    return {
      ...x,
      eligibility: 'not_confirmed',
      reasonText: x.reasonText ? `${x.reasonText}; ${NO_PRIVACY_RECORD}` : NO_PRIVACY_RECORD,
    };
  }
  if (values.dataBoundary !== 'device_only' || x.eligibility === 'excluded') return x;
  return { ...x, eligibility: 'excluded', reasonText: LEAVES_DEVICE };
}

/**
 * Every candidate of a route as the request and the vendors' statements resolve it: for APIs and
 * providers the one object that options, shortlist and selection all read.
 */
function resolvedCandidates(route, values, market) {
  const all = allCandidates(route, values, market);
  if (route === 'rented_gpu') return all.map((x) => withBoundary(x, values));
  if (route !== 'model_api' && route !== 'hosted_weights') return all;
  return all.map((x) => withMeets(x, values));
}

/**
 * Candidates per route for the stated situation (all that can be chosen, best first). A
 * candidate a hard requirement, the boundary or the request rules out is not selectable on any
 * route that runs elsewhere (a plan already held included).
 */
function candidatesFor(route, values, market) {
  const all = resolvedCandidates(route, values, market);
  if (route === 'buy_or_colo') return all;
  return all.filter((x) => x.eligibility !== 'excluded');
}

function plainShortlist(route, values, market) {
  if (route === 'assistant_app') return planShortlist(values, market);
  // One offer per provider, so the shortlist compares providers rather than one provider's SKUs.
  return onePerVendor(candidatesFor(route, values, market)).slice(0, SHORTLIST_MAX);
}

/**
 * The shortlist of a route (2–3, confirmed), the candidates listed apart because a hard
 * requirement is not confirmed, and those left out with their reason. Team plans, APIs and
 * providers are partitioned by the vendors' own statements (offers.js) and the request; servers
 * to buy by whether their sizing is estimated.
 */
function groupsFor(route, values, market) {
  if (route === 'assistant_app' && teamMode(values)) return teamGroups(values, market);
  if (route === 'buy_or_colo') return systemGroups(values, market);
  // A rental with an unconfirmed handling of the data or sizing is listed apart, never first.
  if (route === 'model_api' || route === 'hosted_weights' || route === 'rented_gpu')
    return partitioned(resolvedCandidates(route, values, market), onePerVendor);
  const everyone =
    route === 'assistant_app' ? plansOf(values, market) : resolvedCandidates(route, values, market);
  return {
    shortlist: plainShortlist(route, values, market),
    notConfirmed: [],
    excluded: partitioned(everyone, onePerVendor).excluded,
  };
}

const shortlistFor = (route, values, market) => groupsFor(route, values, market).shortlist;

function partitioned(all, one) {
  return {
    shortlist: one(all.filter((x) => x.eligibility === 'eligible')).slice(0, SHORTLIST_MAX),
    notConfirmed: one(all.filter((x) => x.eligibility === 'not_confirmed'))
      .slice(0, SHORTLIST_MAX)
      .map((x) => ({ ...x, notConfirmed: true })),
    excluded: one(all.filter((x) => x.eligibility === 'excluded')).map((x) => ({
      key: x.key,
      title: x.title,
      why: x.reasonText ?? null,
      // Why, as a phrase key for domain.js when the record has no words of its own.
      whyCode: x.reasonCode ?? null,
      req: x.excludedBy ?? null,
    })),
  };
}

// ---------- teams and regulated data (AUDIENCES.md §1 small office, regulated) ----------

/** Requirements that exclude: the ones said, and those the data class implies (offers.js). */
const hardOf = (values) => [
  ...new Set([
    ...requirementsOf(values),
    ...OFFERS.impliedRequirements(dataClassOf(values) ?? 'none'),
  ]),
];

/** Team plans (workspace admin records) for the stated seats, requirements and data class. */
function teamAll(values, market) {
  const args = {
    market: market.id,
    seats: numberOr(values.seats, 1),
    peak: numberOr(values.peakConcurrency) ?? undefined,
    requirements: requirementsOf(values),
    dataClass: dataClassOf(values) ?? undefined,
    needs: values.needs ?? undefined,
    spendPreference: values.spendPreference ?? 'any',
    dataBoundary: ['device_only', 'no_training'].includes(values.dataBoundary)
      ? values.dataBoundary
      : 'any',
  };
  const have = listOf(values.have);
  const device = values.device ?? null;
  return cached(`team:${JSON.stringify(args)}:${device}:${have}`, () => {
    // The request's own checks (privacy boundary, free-only, the task's coverage) and the seat,
    // requirement and data-class checks are each evaluated in offers.js; a plan already held is
    // no exception to any of them.
    return OFFERS.teamPlansFor(args)
      .filter((p) => have.includes(p.id) || runsOn(p, device))
      .map((p) => {
        const x = planCandidate({ ...p, have: have.includes(p.id) }, market);
        const rows = p.requirements ?? [];
        const wanted = new Set([
          ...args.requirements,
          ...rows.filter((r) => r.implied).map((r) => r.key),
        ]);
        return {
          ...x,
          team: true,
          // The record's reason only when it is not a plain fit ("BAA: not offered").
          reasonText: p.eligibility === 'eligible' ? null : p.why,
          reason: x.have ? 'have' : 'team',
          admin: p.admin,
          meets: p.meets,
          seatRules: p.seatRules,
          requirementRows: rows,
          reasons: p.reasons,
          unresolved: rows
            .filter((r) => wanted.has(r.key) && r.outcome !== 'yes')
            .map((r) => r.key),
          excludedBy: rows.find((r) => wanted.has(r.key) && r.outcome === 'no')?.key ?? null,
          teamLicense: market.unknown
            ? {
                ...p.license,
                monthly: null,
                partial: true,
                unknowns: [...p.license.unknowns, 'market'],
              }
            : p.license,
          // How much of the data class's evidence the vendor states (EU personal data: EU
          // residency, a DPA): plans stating more lead, never leaving one out (QA 35).
          classEvidenceMet: p.evidence?.met.length ?? 0,
        };
      })
      .sort(
        (a, b) =>
          Number(b.have) - Number(a.have) ||
          Number(a.eligibility === 'not_confirmed') - Number(b.eligibility === 'not_confirmed') ||
          (a.eligibility === 'eligible' && b.eligibility === 'eligible'
            ? b.classEvidenceMet - a.classEvidenceMet
            : 0) ||
          byCost(a, b),
      );
  });
}

const teamCandidates = (values, market) =>
  teamAll(values, market).filter((x) => x.eligibility !== 'excluded');

const onePerProduct = (list) => {
  const seen = new Set();
  return list.filter((p) => p.have || (!seen.has(productId(p)) && seen.add(productId(p))));
};

function teamGroups(values, market) {
  const all = teamAll(values, market);
  // Products the speaker named come first, as on the personal shortlist.
  const named = listOf(values.products);
  const mine = all.filter((p) => named.includes(productId(p)));
  return partitioned([...mine, ...all.filter((p) => !mine.includes(p))], onePerProduct);
}

/** The subject whose evidence applies: the plan, the API vendor, the serving provider; else none. */
function subjectOf(x) {
  if (!x) return null;
  if (x.kind === 'plan') return { subjectId: x.id, kind: 'plan' };
  if (x.kind === 'api') return { subjectId: String(x.id).split(':')[0], kind: 'api' };
  if (x.kind === 'endpoint') return { subjectId: x.providerId, kind: 'endpoint' };
  return null;
}

/** What the vendor states per requirement for this candidate and data class (offers.js). */
function complianceOf(x, values) {
  const s = subjectOf(x) ?? { subjectId: '', kind: 'rental' };
  const dataClass = dataClassOf(values) ?? 'none';
  const requirements = [...new Set([...hardOf(values), ...niceOf(values)])];
  return cached(`comp:${s.kind}:${s.subjectId}:${dataClass}:${requirements}`, () =>
    OFFERS.complianceFor({ ...s, dataClass, requirements }),
  );
}

/**
 * An API or provider partitioned by the hard requirements: 'no' excludes, unclear lists apart. It
 * only ever tightens: excluded > not_confirmed > eligible, whatever the candidate already was
 * (over the context limit, device-only), and every exclusion reason is kept. On an API the
 * no-training boundary is the vendor's own no_training outcome (compliance.json).
 */
const ELIGIBILITY_RANK = { eligible: 0, not_confirmed: 1, excluded: 2 };
function withMeets(x, values) {
  const hard = hardOf(values);
  if (x.kind === 'api' && values.dataBoundary === 'no_training' && !hard.includes('no_training'))
    hard.push('no_training');
  if (!hard.length) return x;
  const { meets } = complianceOf(x, values);
  const outcome = (k) => meets[k] ?? 'not_confirmed';
  const excludedAll = hard.filter((k) => outcome(k) === 'no');
  const unresolved = hard.filter((k) => outcome(k) !== 'yes');
  const found = excludedAll.length ? 'excluded' : unresolved.length ? 'not_confirmed' : 'eligible';
  return {
    ...x,
    meets,
    unresolved,
    excludedBy: excludedAll[0] ?? x.excludedBy ?? null,
    excludedAll,
    eligibility: ELIGIBILITY_RANK[found] > ELIGIBILITY_RANK[x.eligibility] ? found : x.eligibility,
  };
}

/**
 * Evidence for a candidate and the data class: requirements the vendor states it meets (with the
 * fact, its source and date), those missing and why ('not_offered', 'not_confirmed', 'no_record'
 * for a rented machine, 'own_controls' for servers the buyer runs, 'signature' for an agreement
 * that is available but not signed), and the buyer's checklist questions. Never a verdict.
 */
function evidenceOf(x, values) {
  const dataClass = dataClassOf(values);
  if (!dataClass && !hardOf(values).length && !niceOf(values).length) return null;
  const ev = complianceOf(x, values);
  const vendor = Boolean(x && subjectOf(x));
  const rows = new Map(ev.requirements.map((r) => [r.key, r]));
  const fields = (k) => {
    const r = rows.get(k);
    return {
      value: r?.value ?? null,
      source: r?.source ?? null,
      checked: r?.checked ?? null,
      status: r?.status ?? 'unknown',
      ...(r?.note ? { note: r.note } : {}),
    };
  };
  const ownWhy = !x ? 'no_candidate' : x.kind === 'rental' ? 'no_record' : 'own_controls';
  const met = vendor
    ? ev.met.map((k) => ({ req: k, ...fields(k), agreement: AGREEMENTS.has(k) }))
    : [];
  const missing = [
    ...(vendor ? ev.missing : [...new Set([...ev.met, ...ev.missing])]).map((k) => ({
      req: k,
      why: !vendor ? ownWhy : ev.meets[k] === 'no' ? 'not_offered' : 'not_confirmed',
      ...fields(k),
    })),
    ...met.filter((m) => m.agreement).map((m) => ({ ...m, why: 'signature' })),
  ];
  return {
    dataClass,
    met,
    missing,
    nice: niceOf(values),
    checklist: dataClass ? OFFERS.checklistFor(dataClass) : [],
    subject: ev.subject,
  };
}

/** Seats billed for a plan, kept apart from how many use it at once (never multiplied by it). */
function licenseOf(x, values, market) {
  if (x.kind !== 'plan') return null;
  if (x.teamLicense) return x.teamLicense;
  const amount = market.unknown ? null : x.monthlyCost.amount;
  return {
    seats: numberOr(values.seats, 1),
    perSeat: x.perSeat ? (x.price?.value ?? null) : null,
    monthly: amount,
    currency: x.monthlyCost.currency,
    source: x.price?.source ?? null,
    checked: x.price?.checked ?? null,
    partial: amount == null || Boolean(x.monthlyCost.partial),
    unknowns: x.monthlyCost.unknowns,
    peak: numberOr(values.peakConcurrency),
  };
}

/** A service someone else runs: the peak is a load row of its own; its capacity is the vendor's. */
function vendorLoad(values) {
  const peak = numberOr(values.peakConcurrency);
  if (peak == null) return null;
  return {
    peakStreams: peak,
    vendorRun: true,
    basis: 'vendor',
    nodes: null,
    spare: null,
    atTarget: null,
    withNodeDown: null,
    unknowns: ['vendor_capacity'],
  };
}

// ---------- own servers, servers to buy, facility (AUDIENCES.md §1 on-prem, datacenter) ----------
const MIN_TPS = A.minUsableTps;
const MAX_NODES = 64;

/**
 * Load at `nodes` identical replicas of a build, from capacity.js (the model solve() uses):
 * sessions served at a usable speed, speed per session at the peak, and whether the peak fits.
 * A machine-scaled build (servers, Macs) spreads sessions over its machines; a GPU-scaled one
 * (a workstation with several GPUs) is one replica per machine. No node serves nothing.
 */
function replicaLoad(build, nodes, peak) {
  if (nodes < 1)
    return {
      nodes: 0,
      capacityStreams: 0,
      peakStreams: peak,
      tps: null,
      ttftSeconds: null,
      fits: false,
      pQueued: 1,
    };
  const machines = build.unit !== 'gpu';
  const r = capacityOf({
    ...build.input,
    count: machines ? nodes : build.gpus,
    concurrency: machines ? peak : Math.ceil(peak / nodes),
  });
  const unknown = r.reasonCode === 'kv_unknown' || r.reasonCode === 'speed_unknown';
  const capacityStreams =
    r.usableConcurrency == null ? null : r.usableConcurrency * (machines ? 1 : nodes);
  // Queueing and the 95th-percentile reply at the peak (QA wow13): capacity.js peakLoadOf.
  const queue = peakLoadOf({
    tps: r.perStreamTps,
    capacityStreams,
    peakStreams: peak,
    ttftSeconds: r.ttftSeconds,
    outputTokens: CHAT_OUTPUT_TOKENS,
  });
  return {
    nodes,
    capacityStreams,
    peakStreams: peak,
    tps: r.perStreamTps,
    ttftSeconds: r.ttftSeconds,
    pQueued: queue?.pQueued ?? null,
    replySeconds: queue?.replySeconds ?? null,
    p95ReplySeconds: queue?.p95ReplySeconds ?? null,
    ttftKnown: queue?.ttftKnown ?? null,
    fits: unknown ? null : Boolean(r.fits && r.perStreamTps >= MIN_TPS),
    limit: r.fits ? (r.perStreamTps >= MIN_TPS ? null : 'too_slow') : r.reasonCode,
  };
}

/** At target (every node up) and with one node down, for `nodes` nodes of a build. */
const loadAt = (build, nodes, spare, peak) => ({
  peakStreams: peak,
  basis: 'capacity',
  nodes,
  spare,
  atTarget: replicaLoad(build, nodes, peak),
  withNodeDown: replicaLoad(build, nodes - 1, peak),
  unknowns: [],
});

/**
 * Facility energy for `itKw` of IT load (offers.js facilityCost): the stated state and tariff, a
 * home's residential tariff only for "just me", else commercial; PUE stated or the industry
 * average. Labelled with where each input came from; colocation shown as a market reference.
 */
function facilityFor(values, itKw, itKwStatus, colo) {
  const tariff = values.tariff ?? (values.org === 'me' ? 'residential' : undefined);
  const pue = numberOr(values.pue) ?? undefined;
  const state = values.state ?? 'US';
  const kw = itKw == null ? undefined : Math.round(itKw * 1000) / 1000;
  const f = cached(`facility:${state}:${tariff}:${kw}:${pue}:${colo}`, () =>
    OFFERS.facilityCost({ state, tariff, itKw: kw, pue, colo }),
  );
  const ref = f.lines.find((l) => l.key === 'colo');
  return {
    ...f,
    tariffBasis: values.tariff ? 'stated' : values.org === 'me' ? 'home' : 'company',
    pue: f.assumptions.find((a) => a.key === 'pue')?.value ?? null,
    pueAssumed: values.pue == null,
    stateAssumed: values.state == null,
    itKw: kw ?? null,
    itKwStatus: kw == null ? 'unknown' : itKwStatus,
    colo,
    coloReference: ref
      ? { value: ref.rate, unit: ref.rateUnit, source: ref.source, checked: ref.checked }
      : null,
  };
}

/** A facility bill as a candidate cost: energy at the stated tariff, the rest named as unknown. */
const facilityCostOf = (facility, market) =>
  priced(
    {
      amount: facility.monthly.amount,
      currency: facility.monthly.amount == null ? null : 'USD',
      basis: null,
      partial: facility.monthly.amount != null,
      unknowns: facility.monthly.unknowns,
      sources: facility.lines
        .filter((l) => l.amount != null)
        .map((l) => ({ label: l.label, url: l.source, checked: l.checked, status: l.status })),
    },
    market,
    'facility',
  );

/**
 * The speaker's own server as a candidate: the local build (machine, model, version) serving the
 * stated peak, at target and with one machine down, and its electricity at the facility tariff.
 * Owned already: no upfront payment.
 */
function serverCandidate(values, own, market) {
  const base = localCandidate(values, own);
  if (!base) return null;
  const peak = numberOr(values.concurrency);
  const hw = own.hw;
  const build = {
    unit: hw.countUnit,
    gpus: hw.gpus,
    input: {
      modelId: own.model.id,
      recipe: own.chosen.key,
      hwId: values.hw,
      ram: values.ram != null ? Number(values.ram) : null,
      engineId: values.engine ?? null,
      contextTokens: own.opts.contextTokens,
      kvCache: values.kv ?? null,
      reserve: Boolean(values.reserve),
      ...gpuChoiceOf(values),
    },
  };
  const nodes = hw.countUnit === 'gpu' ? 1 : Number(values.count ?? 1);
  const rated = capacityOf({ ...build.input, count: hw.countUnit === 'gpu' ? hw.gpus : nodes });
  const facility = facilityFor(
    values,
    rated.powerW != null ? rated.powerW / 1000 : null,
    'inferred',
    false,
  );
  return {
    ...base,
    key: 'own_server',
    route: 'own_server',
    nodes,
    load: peak == null ? null : loadAt(build, nodes, 0, peak),
    facility,
    monthlyCost: facilityCostOf(facility, market),
    upfront: null,
    reason: 'own_server',
    action: 'set:route:own_server',
  };
}

/**
 * Memory a system's GPU may use (QA 37): all of a dedicated GPU's, else the GPU's share of
 * unified memory (its catalog twin's documented share, else `unifiedGpuShare`), as everywhere
 * else in the estimator. null when the memory is not published.
 */
function systemGpuGb(s) {
  if (s.memoryGb == null) return null;
  if (s.memoryKind !== 'unified') return s.memoryGb;
  const twin = s.catalogHw ? catalog.hardware.find((h) => h.id === s.catalogHw) : null;
  return s.memoryGb * (twin ? gpuShare(twin) : A.unifiedGpuShare);
}

/** A unified-memory system offers.js let through whose GPU share is below `needGb`: excluded. */
function unifiedShort(s, needGb) {
  const usable = systemGpuGb(s);
  if (s.fit === 'excluded' || s.memoryKind !== 'unified' || usable == null || usable >= needGb)
    return s;
  return {
    ...s,
    fit: 'excluded',
    reasons: [
      `about ${Math.round(usable)} of its ${s.memoryGb} GB unified memory usable by the GPU (assumption); ${needGb} GB needed`,
      ...(s.reasons ?? []),
    ],
  };
}

/**
 * A system to buy, sized for the peak: with a catalog twin (catalogHw), nodes and speed come from
 * capacity.js; without one, from memory alone (sessions that fit), its speed not estimated, so
 * not confirmed. A spare node is added on request; price × nodes up front (quote: unknown).
 */
function systemCandidate(s, model, ctx, peak, spare, values, market) {
  const hw = s.catalogHw ? catalog.hardware.find((h) => h.id === s.catalogHw) : null;
  let load = null;
  let perNode = null;
  // Why a node that holds the model still serves no session: its estimated speed for one session.
  let slowText = null;
  let kwPerNode = s.powerKw?.max ?? null;
  let kwStatus = kwPerNode == null ? 'unknown' : (s.powerKw.status ?? 'sourced');
  if (hw) {
    const probe = capacityOf({
      modelId: model.id,
      hwId: hw.id,
      count: 1,
      concurrency: 1,
      contextTokens: ctx,
    });
    perNode = probe.usableConcurrency;
    if (probe.fits && perNode === 0 && probe.perStreamTps != null)
      slowText = `about ${Math.round(probe.perStreamTps * 10) / 10} tokens a second for one session with the ${probe.recipe} version (estimate), under the ${A.minUsableTps} a second counted as usable`;
    if (kwPerNode == null && probe.powerW != null) {
      kwPerNode = probe.powerW / 1000;
      kwStatus = 'inferred';
    }
    if (perNode > 0) {
      const build = {
        unit: hw.scaleOut?.unit ?? 'machine',
        gpus: probe.gpus,
        input: { modelId: model.id, recipe: probe.recipe, hwId: hw.id, contextTokens: ctx },
      };
      load = loadAt(build, Math.ceil(peak / perNode) + spare, spare, peak);
    }
  } else if (s.memoryGb != null) {
    const need = rentalNeedGb(model, 1, ctx);
    const kv = kvCacheGb(model, ctx);
    perNode = kv ? Math.floor((systemGpuGb(s) - (need.gb - kv) + 1e-9) / kv) : null;
    // A lower-bound cache proves a miss (0 sessions), never how many sessions fit.
    if (perNode > 0 && kvIsLowerBound(model)) perNode = null;
    if (perNode > 0) {
      const nodes = Math.ceil(peak / perNode) + spare;
      const at = (n) => ({
        nodes: n,
        capacityStreams: perNode * n,
        peakStreams: peak,
        tps: null,
        ttftMs: null,
        // Memory alone: too few sessions is a no; enough is unknown until speed is estimated.
        fits: perNode * n < peak ? false : null,
      });
      load = {
        peakStreams: peak,
        basis: 'memory',
        nodes,
        spare,
        atTarget: at(nodes),
        withNodeDown: at(nodes - 1),
        unknowns: ['speed'],
      };
    }
  }
  const nodes = load?.nodes ?? null;
  const tooMany = nodes != null && nodes > MAX_NODES;
  const price = s.price?.value ?? null;
  // Price × nodes, cent-rounded; null for a quote, an unknown node count or another market.
  const upfrontAmount =
    price != null && nodes != null && !market.unknown
      ? Math.round(price * nodes * 100) / 100
      : null;
  const facility = facilityFor(
    values,
    nodes != null && kwPerNode != null ? nodes * kwPerNode : null,
    kwStatus,
    true,
  );
  const eligibility =
    perNode != null && perNode < 1
      ? 'excluded'
      : tooMany
        ? 'excluded'
        : load?.basis === 'capacity' && load.atTarget.fits === true
          ? 'eligible'
          : 'not_confirmed';
  return {
    key: `system:${s.id}`,
    route: 'buy_or_colo',
    kind: 'system',
    id: s.id,
    title: s.title,
    vendor: s.vendor,
    nodes,
    perNode:
      perNode == null
        ? null
        : { sessions: perNode, basis: load?.basis ?? (hw ? 'capacity' : 'memory') },
    catalogHw: s.catalogHw ?? null,
    facts: [
      fact('nodes', 'nodes', nodes, {
        status: nodes == null ? 'unknown' : 'inferred',
        row: 'setup',
      }),
      // Speed per session at the peak, as the load rows give it (QA 64: one figure, not "not
      // stated" beside "~60 tok/s each").
      ...(load?.atTarget?.tps != null
        ? [
            fact('tps', 'speed', Math.round(load.atTarget.tps * 10) / 10, {
              unit: 'tokens/s',
              status: 'estimated',
              note: `est. for each session at the peak of ${load.peakStreams} at once`,
              row: 'speed',
            }),
          ]
        : []),
      fact('gpus', 'GPUs per node', s.gpusFact ?? s.gpus, { row: 'capabilities' }),
      fact('memory', 'accelerator memory per node', s.memoryGbFact ?? s.memoryGb, {
        unit: 'GB',
        row: 'limits',
      }),
      fact('powerKw', 'power per node (max)', kwPerNode, {
        unit: 'kW',
        status: kwStatus,
        source: kwStatus === 'inferred' ? null : (s.powerKw?.source ?? null),
        checked: kwStatus === 'inferred' ? null : (s.powerKw?.checked ?? null),
        row: 'setup',
      }),
      fact('rackUnits', 'rack units per node', s.facts?.rackUnits ?? s.rackUnits, { row: 'setup' }),
      fact('price', 'price per node', price, {
        unit: 'USD',
        source: s.price?.source ?? null,
        checked: s.price?.checked ?? null,
        status: price == null ? 'unknown' : (s.price.status ?? 'sourced'),
        ...(s.price?.quote ? { note: 'quote required' } : {}),
      }),
    ],
    load,
    facility,
    // The purchase is paid once: named in the month's "not included" with its amount (or quote).
    monthlyCost: {
      ...facilityCostOf(facility, market),
      excludes: [
        {
          key: 'hardware',
          label: 'hardware purchase',
          amount: upfrontAmount,
          currency: 'USD',
          quote: Boolean(s.price?.quote),
        },
      ],
    },
    upfront: {
      amount: upfrontAmount,
      currency: price != null && !market.unknown ? 'USD' : null,
      basis: null,
      basisCode: 'hardware',
      scope: 'nodes',
      nodes,
      quote: Boolean(s.price?.quote),
      unknowns: [
        ...(s.price?.quote ? ['quote'] : price == null ? ['price'] : []),
        ...(nodes == null ? ['nodes'] : []),
      ],
      sources: s.price?.source
        ? [{ label: 'price', url: s.price.source, checked: s.price.checked }]
        : [],
    },
    privacy: null,
    start: s.start ?? null,
    affiliate: null,
    have: false,
    eligibility,
    reasonText: tooMany
      ? `would need more than ${MAX_NODES} nodes`
      : perNode != null && perNode < 1
        ? slowText
        : null,
    reasonCode: tooMany ? 'too_many_nodes' : perNode != null && perNode < 1 ? 'too_slow' : null,
    reason: 'system',
    action: `set:system:${s.id}`,
  };
}

/** Brand-neutral order for purchases: confirmed first, then known total up front, then title. */
const byUpfront = (a, b) =>
  Number(a.eligibility !== 'eligible') - Number(b.eligibility !== 'eligible') ||
  (a.upfront.amount ?? Infinity) - (b.upfront.amount ?? Infinity) ||
  a.title.localeCompare(b.title, 'en');

function systemGroups(values, market) {
  const model = catalog.models.find((m) => m.id === values.model);
  const peak = numberOr(values.concurrency);
  if (!model || peak == null) return { shortlist: [], notConfirmed: [], excluded: [], all: [] };
  const ctx = numberOr(values.ctx) ?? A.defaultContextTokens;
  const spare = numberOr(values.nodesSpare, 0);
  const key = [
    model.id,
    peak,
    ctx,
    spare,
    market.id,
    values.state,
    values.tariff,
    values.pue,
    values.org,
  ];
  return cached(`systems:${key.join(':')}`, () => {
    // A node must hold the model with one session; offers.js leaves out systems that cannot.
    const need = Math.ceil(rentalNeedGb(model, 1, ctx).gb);
    const systems = OFFERS.onpremFor({ gpusNeeded: 1, memoryGb: need }).map((s) =>
      unifiedShort(s, need),
    );
    const sized = systems
      .filter((s) => s.fit !== 'excluded')
      .map((s) => systemCandidate(s, model, ctx, peak, spare, values, market))
      .sort(byUpfront);
    const groups = partitioned(sized, (list) => list);
    return {
      ...groups,
      excluded: [
        ...groups.excluded,
        ...systems
          .filter((s) => s.fit === 'excluded')
          .map((s) => ({
            key: `system:${s.id}`,
            title: s.title,
            why: s.reasons[0] ?? null,
            req: null,
          })),
      ],
      all: sized.filter((x) => x.eligibility !== 'excluded'),
    };
  });
}

// ---------- hybrid: legs with their own data class and traffic share (AUDIENCES.md §2) ----------

/** The decided values as one leg sees them: its route, and the traffic scaled to its share. */
function legValues(values, leg) {
  const f = leg.share / 100;
  const scale = (v) => (v == null || v === '' ? v : Math.max(1, Math.round(Number(v) * f)));
  return {
    ...values,
    route: leg.route,
    requestsPerDay: scale(values.requestsPerDay),
    concurrency: scale(values.concurrency),
    peakConcurrency: scale(values.peakConcurrency),
  };
}

/**
 * Each leg with its candidate from the leg route's own logic (the chosen build for a server or
 * computer; else the first of that route's shortlist, marked as an example), its cost at its
 * share, and no fallback: a leg that is down sends nothing to another leg. The total is the sum
 * of known leg costs; a leg without a cost leaves it partial, named.
 */
function hybridOf(values, own, market, enrich) {
  const legs = legsOf(values.legs).map((leg) => {
    let candidate = null;
    if (leg.share > 0) {
      const v = legValues(values, leg);
      candidate =
        leg.route === 'own_server'
          ? serverCandidate(v, own, market)
          : leg.route === 'own_device'
            ? localCandidate(v, own)
            : (shortlistFor(leg.route, v, market)[0] ?? null);
    }
    const example = Boolean(candidate && HOSTED_ROUTES.includes(leg.route));
    return {
      ...leg,
      candidate: candidate ? enrich(candidate) : null,
      example,
      monthlyCost: candidate?.monthlyCost ?? {
        amount: null,
        currency: null,
        partial: false,
        unknowns: [leg.share == null ? 'share' : 'leg'],
      },
      fallback: false,
    };
  });
  if (!legs.length)
    return {
      legs: [],
      hybridTotal: null,
      legsReady: false,
      legsBlocked: false,
      legsBlockedReason: null,
      legsUnconfirmed: false,
      legsUnconfirmedReason: null,
    };
  // "Device only" is decided at the routing decision: any leg that runs on someone else's machine
  // contradicts it, whatever the preset or a shared link says about readiness.
  // Only this device satisfies it: a leg on your own server is off-device too.
  const deviceOnly = values.dataBoundary === 'device_only';
  for (const l of legs)
    if (deviceOnly && l.route !== 'own_device')
      l.blocked = HOSTED_ROUTES.includes(l.route) ? LEAVES_DEVICE : LEG_ELSEWHERE;
  const legsBlocked = legs.some((l) => l.blocked);
  // A hosted leg whose options are all unconfirmed (its data handling under no-training, or its
  // size) has no declared destination: never ready, and it says why.
  for (const l of legs)
    if (
      (values.dataBoundary === 'no_training' || l.route === 'rented_gpu') &&
      !l.blocked &&
      l.share > 0 &&
      !l.candidate &&
      HOSTED_ROUTES.includes(l.route)
    ) {
      const g = groupsFor(l.route, legValues(values, l), market);
      if (!g.shortlist.length && g.notConfirmed.length) {
        l.unconfirmed = true;
        l.unconfirmedReason =
          g.notConfirmed[0].reasonText ??
          (values.dataBoundary === 'no_training'
            ? NO_PRIVACY_RECORD
            : 'its memory need is not confirmed (the cache size is incomplete)');
      }
    }
  const unconfirmedLeg = legs.find((l) => l.unconfirmed);
  const legsUnconfirmed = Boolean(unconfirmedLeg);
  const known = legs.filter((l) => l.monthlyCost.amount != null);
  const sharesSet = legs.every((l) => l.share != null);
  const shareSum = legs.reduce((s, l) => s + (l.share ?? 0), 0);
  return {
    legs,
    hybridTotal: {
      amount: known.length
        ? Math.round(known.reduce((s, l) => s + l.monthlyCost.amount, 0) * 100) / 100
        : null,
      currency: known.length ? 'USD' : null,
      partial: legs.some((l) => l.monthlyCost.amount == null || l.monthlyCost.partial),
      unknowns: legs.filter((l) => l.monthlyCost.amount == null).map((l) => l.key),
      shareSum,
      sharesSet,
    },
    legsBlocked,
    legsBlockedReason: legsBlocked ? LEGS_LEAVE_DEVICE : null,
    legsUnconfirmed,
    legsUnconfirmedReason: unconfirmedLeg?.unconfirmedReason ?? null,
    legsReady:
      !legsBlocked && !legsUnconfirmed && legs.length >= 2 && sharesSet && shareSum === 100,
  };
}

/** Hybrid edits offered as options: shares that add up to 100, add, remove, a leg's data class. */
const SHARE_SPLITS = {
  1: [[100]],
  2: [90, 80, 70, 60, 50, 40, 30, 20, 10].map((a) => [a, 100 - a]),
  3: [
    [34, 33, 33],
    [50, 25, 25],
    [25, 50, 25],
    [25, 25, 50],
    [60, 20, 20],
    [80, 10, 10],
  ],
};
export const LEG_CLASSES = ['restricted', 'internal', 'public'];

function legEdits(values) {
  const legs = legsOf(values.legs);
  if (!legs.length) return [];
  const unshared = legs.map((l) => ({ ...l, share: null }));
  const out = [];
  const add = (kind, list, extra = {}) =>
    out.push({ id: legsValue(list), kind, legs: list, ...extra });
  for (const split of SHARE_SPLITS[legs.length] ?? [])
    add(
      'share',
      legs.map((l, i) => ({ ...l, share: split[i] })),
    );
  if (legs.length < 3)
    for (const route of LEG_ROUTES.filter((r) => !legs.some((l) => l.route === r)))
      add('add', [...unshared, { route, dataClass: 'public', share: null }], { route });
  if (legs.length > 2)
    legs.forEach((leg, i) =>
      add(
        'remove',
        unshared.filter((_, j) => j !== i),
        { leg },
      ),
    );
  legs.forEach((leg, i) => {
    const next = LEG_CLASSES[(LEG_CLASSES.indexOf(leg.dataClass) + 1) % LEG_CLASSES.length];
    add(
      'class',
      legs.map((l, j) => (j === i ? { ...l, dataClass: next } : l)),
      { leg, next },
    );
  });
  // The current value stays a valid answer (it may not be one of the edits).
  if (!out.some((o) => o.id === values.legs)) add('current', legs);
  const seen = new Set();
  return out.filter((o) => !seen.has(o.id) && seen.add(o.id));
}

/** Chips that toggle one requirement in a step holding several ("sso,baa"); "none" stands alone. */
function toggles(slotId, current, keys) {
  const on = listOf(current);
  return keys.map((key) => {
    const isOn = on.includes(key);
    const next =
      key === 'none'
        ? isOn
          ? []
          : ['none']
        : isOn
          ? on.filter((k) => k !== key)
          : [...on.filter((k) => k !== 'none'), key];
    return {
      key,
      on: isOn,
      action: next.length ? `set:${slotId}:${next.join(',')}` : `clear:${slotId}`,
    };
  });
}

/** The slot that holds the chosen candidate of a route. */
export const CHOSEN_SLOT = {
  assistant_app: 'hostedPlan',
  model_api: 'apiModel',
  hosted_weights: 'endpoint',
  rented_gpu: 'rental',
  buy_or_colo: 'system',
};

/**
 * What the route views and narration read: the route (and for a hybrid its legs' routes), market,
 * stated scenario, the shortlist for the active route (for "from my code" without a route yet: the
 * best of each developer route) with those listed apart or left out, the chosen candidate, the
 * best candidate per route (to compare routes), and for the chosen candidate (else the first on
 * the shortlist) its licence, load, facility and evidence rows.
 */
function routesOf(values, own) {
  const route = ROUTES.includes(values.route) ? values.route : null;
  const market = marketOf(values);
  const hostedLoad = vendorLoad(values);
  // In place: the step's options (the same cached candidates) then carry the same rows and words.
  const enrich = (x) =>
    x &&
    Object.assign(x, {
      license: licenseOf(x, values, market),
      load:
        x.kind === 'system' || x.route === 'own_server'
          ? x.load
          : HOSTED_ROUTES.includes(x.route)
            ? hostedLoad
            : null,
      facility: x.facility ?? null,
      evidence: evidenceOf(x, values),
    });
  const tops = {};
  for (const r of HOSTED_ROUTES) tops[r] = enrich(shortlistFor(r, values, market)[0] ?? null);
  tops.own_device = localCandidate(values, own);
  tops.own_server = enrich(serverCandidate(values, own, market));
  tops.buy_or_colo = enrich(shortlistFor('buy_or_colo', values, market)[0] ?? null);
  // Unit economics (offers.js economicsFor): cost per million output tokens, the break-even
  // against the cheapest API at this use, and cash over 1/3/5 years beside a rental of the same
  // size. Numbers only; the views word them (candidate-view.js perMtokText, tcoText).
  // A rental sized for the sessions the own build serves (its `concurrency`), so the cash over
  // time compares like with like; hosted routes are sized for their peak.
  const ownSessions = numberOr(values.concurrency);
  const peakSessions = numberOr(values.peakConcurrency, 1);
  const econCtx = {
    scenario: scenarioOf(values),
    reference: tops.model_api,
    rental:
      ownSessions != null && ownSessions !== peakSessions
        ? (shortlistFor('rented_gpu', { ...values, peakConcurrency: ownSessions }, market)[0] ??
          null)
        : tops.rented_gpu,
    rentalSessions: ownSessions ?? peakSessions,
    state: values.state ?? 'US',
    tariff: values.tariff ?? (values.org && values.org !== 'me' ? 'commercial' : 'residential'),
  };
  const econ = (x) => x && Object.assign(x, { economics: OFFERS.economicsFor(x, econCtx) });
  for (const r of Object.keys(tops)) econ(tops[r]);
  const full = (x) => econ(enrich(x));
  let groups = { shortlist: [], notConfirmed: [], excluded: [] };
  if (route && (HOSTED_ROUTES.includes(route) || route === 'buy_or_colo'))
    groups = groupsFor(route, values, market);
  else if (!route && values.fromCode) {
    const api = shortlistFor('model_api', values, market);
    groups.shortlist = [api[0], tops.hosted_weights, tops.rented_gpu, api[1], api[2]]
      .filter(Boolean)
      .slice(0, SHORTLIST_MAX);
  }
  const shortlist = groups.shortlist.map(full);
  const slot = CHOSEN_SLOT[route] ?? null;
  const chosenId = slot ? values[slot] : null;
  const candidate =
    chosenId != null
      ? full(
          candidatesFor(route, values, market).find((x) => String(x.id) === String(chosenId)) ??
            null,
        )
      : null;
  const focus = candidate ?? (route === 'own_server' ? tops.own_server : shortlist[0]) ?? null;
  const have = listOf(values.have);
  const hybrid =
    route === 'hybrid'
      ? hybridOf(values, own, market, enrich)
      : {
          legs: [],
          hybridTotal: null,
          legsReady: false,
          legsBlocked: false,
          legsBlockedReason: null,
          legsUnconfirmed: false,
          legsUnconfirmedReason: null,
        };
  const requirementKeys = OFFERS.REQUIREMENTS;
  return {
    route,
    routes: activeRoutes(values),
    hostedRoute: HOSTED_ROUTES.includes(route),
    serverRoute: SERVER_ROUTES.includes(route),
    market,
    scenario: scenarioOf(values),
    shortlist,
    notConfirmed: groups.notConfirmed.map(full),
    excluded: groups.excluded,
    candidate,
    chosenSlot: slot,
    routeTops: tops,
    havePlans: have.length ? plansOf(values, market).filter((p) => have.includes(p.id)) : [],
    org: values.org ?? null,
    teamOrg: TEAM_ORGS.has(values.org),
    requirements: requirementsOf(values),
    niceToHave: niceOf(values),
    hardRequirements: hardOf(values),
    dataClass: values.dataClass ?? null,
    license: focus?.license ?? null,
    load: focus?.load ?? (HOSTED_ROUTES.includes(route) ? hostedLoad : null),
    facility: focus?.facility ?? null,
    evidence: focus ? focus.evidence : evidenceOf(null, values),
    ...hybrid,
    requirementChips: toggles('requirements', values.requirements, [...requirementKeys, 'none']),
    niceChips: toggles(
      'niceToHave',
      values.niceToHave,
      requirementKeys.filter((k) => !requirementsOf(values).includes(k)),
    ),
  };
}

/** Each model family with what the catalog holds for it, for its details: how many models, their
 * names, the smallest and largest by parameters, the newest and their licences. */
const FAMILIES = catalog.families.map((f) => {
  const ms = catalog.models.filter((m) => m.family === f.id);
  if (!ms.length) return f;
  const bySize = [...ms].sort((a, b) => a.paramsB - b.paramsB);
  const newest = ms.reduce((a, b) => (String(b.created) > String(a.created) ? b : a));
  return {
    ...f,
    modelCount: ms.length,
    modelNames: ms.map((m) => `${m.l1} ${m.l2}`).join(', '),
    smallest: bySize[0].params,
    largest: bySize.at(-1).params,
    newestName: `${newest.l1} ${newest.l2}`,
    newestCreated: newest.created ?? null,
    licences: [...new Set(ms.map((m) => m.licence).filter(Boolean))].join(', ') || null,
  };
});

/** Named collections that slot options are built from ("options": { "from": … }). */
export const COLLECTIONS = {
  families: () => FAMILIES,
  needs: () => catalog.needs ?? [],
  devices: () => catalog.devices ?? [],
  models: (c) =>
    catalog.models.map((m) => ({ ...withNames(m), fit: modelStatus(m, c.hw, c.opts) })),
  hardware: (c) => hardwareForModel(c),
  // Phones and tablets (catalog `class: "phone"`), for "Which phone?" on the device step.
  phones: () => catalog.hardware.filter(isPhone),
  ram: () => catalog.ram,
  usageProfiles: () => catalog.usageProfiles ?? [],
  bitWidths: () =>
    [...new Set(catalog.models.flatMap((m) => m.artifacts.map((a) => a.bits)))]
      .filter((bits) => bits < A.fullPrecisionBits)
      .sort((a, b) => b - a)
      .map((bits) => ({ bits })),
  placements: (c) => {
    if (!c.model || !c.hw) return [];
    const tags = recipeTags(c.model, c.hw, c.opts, usable(c.hw));
    const fastest = fastestPlacement(c.model, c.hw, c.opts, usable(c.hw))?.artifact ?? null;
    const all = placements(c.model, c.hw, c.opts);
    // The explicit preferences: "best quality" is the largest version that fits (16-bit too, as
    // asked) and that the chosen engine runs, "most headroom" the smallest; the unasked
    // suggestion is bestOf (tag `suggested`, or `best` when it is the largest).
    const fits = all.filter(
      (p) =>
        FITS.has(p.fit) &&
        usable(c.hw)(p) &&
        (!c.engine || enginesFor(c.hw, p.artifact, p).some((e) => e.id === c.engine.id)),
    );
    return all.map((p) => ({
      ...placed(c.model, p, c.hw, c.opts.othersGb),
      tag: tags.get(p.artifact) ?? null,
      // Why the suggested version (estimator bestOf) is the pick: what it trades.
      bestWhy: p.artifact === tags.pick ? tags.because : null,
      top: p === fits[0],
      smallest: p === fits.at(-1),
      // What the "fastest" preference picks: the quickest usable version, whatever tag it shows.
      fastest: p.artifact === fastest,
    }));
  },
  contexts: (c) =>
    contextsOf(c.model, c.hw).map((x) => {
      const tooLong = Boolean(c.model?.contextMax && x.tokens > c.model.contextMax);
      if (!c.chosen) return { ...x, tooLong };
      const artifact = c.model.artifacts.find((a) => artifactKey(c.model, a) === c.chosen.key);
      const p = placeArtifact(c.model, artifact, c.hw, { ...c.opts, contextTokens: x.tokens });
      return { ...placed(c.model, p, c.hw, c.opts.othersGb), ...x, tooLong };
    }),
  // KV-cache precisions the chosen engine documents (catalog `kvCache`), the 8-bit one marked
  // when it changes fit or speed materially for this build.
  kvCaches: (c) =>
    (c.engine?.kvCache?.options ?? []).map((o) => ({
      ...o,
      engineName: c.engine.name,
      suggested: c.kvTip?.id === o.id,
    })),
  // Several GPUs: the splits the chosen engine offers and the paths between the GPUs, each with
  // this build's speed on it (gpuOptionsOf).
  gpuSplits: (c) => c.gpuOptions?.splits ?? [],
  gpuLinks: (c) => c.gpuOptions?.links ?? [],
  // Engines for this kind of machine (phone apps on phones, computer engines elsewhere), each with
  // the chosen version's speed on it at a conversation's start (`engineTps`, est.; a public
  // measurement where one matches, `engineMeasured`).
  engines: (c) =>
    ENGINES.filter((e) => (e.class === 'phone') === isPhone(c.hw)).map((e) => {
      const format = c.chosen?.format ?? null;
      const artifact = c.chosen
        ? c.model.artifacts.find((a) => artifactKey(c.model, a) === c.chosen.key)
        : null;
      const limit = format ? sessionLimit(e, format) : null;
      const compatible = c.chosen
        ? c.chosen.engines.includes(e.id)
        : c.hw
          ? (c.model?.artifacts ?? []).some((a) => runs(e, a, c.hw))
          : true;
      const on = c.chosen && compatible ? engineSpeedOf(c, e) : null;
      return {
        ...e,
        compatible,
        engineTps: on?.tps ?? null,
        engineTpsFull: on?.tpsFull ?? null,
        engineMeasured: on?.measured ?? null,
        // It runs this version here, but serves fewer sessions at once than were asked for.
        sessionLimit: Number.isFinite(limit) ? limit : null,
        limited: Boolean(
          c.chosen &&
          runs(e, artifact, c.hw) &&
          !(c.chosen.offloaded && e.offload === false) &&
          c.opts.sessions > limit,
        ),
      };
    }),
  bundles: (c) => bundles(c),
  solutions: (c) => {
    if (!c.model || c.concurrency == null || c.values.hw) return [];
    return solutionsFor(c.model.id, c.opts.contextTokens, c.concurrency, c.opts.reserve).map(
      solutionItem,
    );
  },
  // Routes: each with its best candidate for the stated situation (to compare routes).
  routes: (c) => ROUTES.map((id) => ({ id, top: c.routeTops?.[id] ?? null })),
  plans: (c) => candidatesFor('assistant_app', c.values, c.market),
  // Plans someone may already pay for: every paid or unpublished-price plan in the market.
  paidPlans: (c) =>
    cached(`paid:${c.market.id}`, () =>
      OFFERS.plansFor({ market: c.market.id })
        .filter((p) => p.monthlyCost?.amount !== 0)
        .map((p) => ({ id: p.id, title: p.title, vendor: p.vendor, product: p.product })),
    ),
  products: (c) => productsOf(c.market.id),
  apiModels: (c) => candidatesFor('model_api', c.values, c.market),
  endpoints: (c) => candidatesFor('hosted_weights', c.values, c.market),
  rentals: (c) => candidatesFor('rented_gpu', c.values, c.market),
  systems: (c) => candidatesFor('buy_or_colo', c.values, c.market),
  requirementKeys: () => OFFERS.REQUIREMENTS.map((id) => ({ id })),
  states: () => OFFERS.facilityStates(),
  legEdits: (c) => legEdits(c.values),
};

/** Parameters that stand for a model's size in quality: the effective ones where its total counts
 * lookup-only embeddings (Gemma E2B/E4B), else the total (a mixture of experts keeps them all). */
const qualityParamsOf = (m) =>
  !('experts' in m) && m.activeParamsB != null ? m.activeParamsB : m.paramsB;

/**
 * Three complete builds for the situation the speaker described, one per objective:
 * quality (largest model at the highest precision that runs at a usable speed), speed (highest
 * estimated tokens per second) and headroom (least memory used). Candidates respect what is
 * already said: model family and context, then purpose and everyday need (models whose card names
 * them), each only when some model that runs here has it. Each objective takes a different model
 * when possible, so the three differ.
 */
function bundles(c) {
  if (!c.hw || (c.hw.ramConfigurable && c.hw.ramGb == null)) return [];
  const models = catalog.models.filter((m) => !c.values.family || m.family === c.values.family);
  // A suggested build leaves some memory free (assumption `pickHeadroom`): a pick at 97% of the
  // usable memory has no room for a longer conversation or the other apps.
  const roomy = (b) => b.p.poolGb == null || b.p.totalGb <= b.p.poolGb * (1 - A.pickHeadroom);
  let builds = models.flatMap((m) => {
    if (m.contextMax && c.opts.contextTokens > m.contextMax) return [];
    return placements(m, c.hw, c.opts)
      .filter((p) => FITS.has(p.fit) && usable(c.hw)(p))
      .map((p) => ({ model: m, p: placed(m, p, c.hw) }));
  });
  const purpose = c.values.purpose;
  const tags = c.need?.tags ?? [];
  for (const prefers of [
    (m) => Boolean(purpose) && Boolean(m.goodFor?.includes(purpose)),
    (m) => tags.some((t) => m.goodFor?.includes(t)),
  ]) {
    const kept = builds.filter((b) => prefers(b.model));
    if (kept.length) builds = kept;
  }
  const usableSpeed = (b) => (b.p.tps ?? 0) >= (A.minUsableTps ?? 0);
  const objectives = [
    {
      id: 'quality',
      pool: (builds.some((b) => usableSpeed(b) && roomy(b)) ? builds.filter(roomy) : builds).filter(
        usableSpeed,
      ),
      // Size as quality: total parameters, but the effective ones for a dense model whose total
      // counts lookup-only embeddings (Gemma E2B/E4B); bits above `defaultMaxBits` add memory,
      // not quality, so the smaller of two such versions wins.
      score: (b) =>
        qualityParamsOf(b.model) * Math.min(b.p.bits, A.defaultMaxBits) - b.p.totalGb / 1e3,
    },
    { id: 'speed', pool: builds, score: (b) => b.p.tps ?? 0 },
    { id: 'headroom', pool: builds.filter(usableSpeed), score: (b) => -b.p.totalGb },
  ];
  const used = new Set();
  const out = [];
  for (const o of objectives) {
    const ranked = [...o.pool].sort((a, b) => o.score(b) - o.score(a));
    const pick = ranked.find((b) => !used.has(b.model.id)) ?? ranked[0];
    if (!pick) continue;
    used.add(pick.model.id);
    out.push({
      ...withNames(pick.model),
      ...pick.p,
      id: o.id,
      // Its tag: the objective's own when this is the top build for it, else "next" (QA 70: the
      // top light build is already shown under another tag, so this one is not the lightest).
      tagKey: o.score(pick) >= o.score(ranked[0]) ? o.id : `${o.id}_next`,
      model: pick.model.id,
      modelSpoken: pick.model.spoken,
      recipe: pick.p.key,
      // The need's card tags this model has, as phrase keys (`<need>.<tag>`: "writing.multilingual").
      traits: c.need
        ? c.need.tags.filter((t) => pick.model.goodFor?.includes(t)).map((t) => `${c.need.id}.${t}`)
        : [],
    });
  }
  return out;
}

/** The chosen version on another engine on this machine (its default KV cache), as placed. */
function engineSpeedOf(c, engine) {
  const hw = hardwareFor({ ...c.values, engine: engine.id });
  const artifact = c.model.artifacts.find((a) => artifactKey(c.model, a) === c.chosen.key);
  const p = placeArtifact(c.model, artifact, hw, { ...c.opts, kv: kvOptionOf(engine, null) });
  return placed(c.model, p, hw);
}

/** The chosen version's speed range over the engines that run it here ({ min, max }), else null. */
function engineSpreadOf(c) {
  const tps = ENGINES.filter((e) => c.chosen.engines.includes(e.id))
    .map((e) => engineSpeedOf(c, e).tps)
    .filter((t) => t != null);
  if (tps.length < 2) return null;
  const min = Math.min(...tps);
  const max = Math.max(...tps);
  return max >= min * 1.02 ? { min, max } : null;
}

/**
 * The machines, and once a model is chosen how fast each could run it (best usable version,
 * estimate). Machines with separate RAM are judged with the RAM the speaker named, else with the
 * largest RAM option (`modelRamGb`), as the speaker may not own the machine yet.
 * `fastestForModel` marks the quickest machine; ties keep catalog order. With a model, the rows
 * are ordered for it (usable first, by value), so a short list shows the relevant machines.
 */
function hardwareForModel(c) {
  // Rows show memory per machine (an 8-GPU server: 8 × 96 GB), as the bench does.
  const row = (base, hw = machineOf(base)) => ({
    ...base,
    vramGb: hw.vramGb,
    vramPerGpuGb: base.vramGb,
    gpus: hw.gpus,
  });
  // Phones are offered for a phone (said as the device, or chosen), computers otherwise.
  const phone = isPhone(c.hw) || c.values.device === 'phone';
  const kinds = catalog.hardware.filter((h) => isPhone(h) === phone);
  if (!c.model) return kinds.map((base) => row(base));
  const maxRam = Math.max(...catalog.ram.map((r) => r.gb));
  const rated = kinds.map((base) => {
    const ram = base.id === c.values.hw && c.values.ram != null ? Number(c.values.ram) : maxRam;
    const mine = base.id === c.values.hw;
    const hw = hardwareFor({
      hw: base.id,
      ram,
      count: mine ? c.values.count : 1,
      engine: c.values.engine,
      // The machine in hand is rated on the split and link already chosen for it.
      ...(mine ? gpuChoiceOf(c.values) : {}),
    });
    const opts = { ...c.opts, sessions: Math.ceil((c.concurrency ?? 1) / hw.machines) };
    const best = placements(c.model, hw, opts)
      .filter((p) => FITS.has(p.fit) && usable(hw)(p))
      .reduce((a, p) => ((p.tps ?? 0) > (a?.tps ?? -1) ? p : a), null);
    return {
      ...row(base, hw),
      modelFits: Boolean(best),
      modelTps: best?.tps ?? null,
      modelTpsFull: best?.tpsFull ?? null,
      // The winning placement's own speed confidence (not any engine's class calibration).
      modelCalibrated: best ? best.speedCalibrated : false,
      // How the best version fits here (the badge), else why none does: unknown or too big.
      modelFit:
        best?.fit ??
        (placements(c.model, hw, opts).some((p) => p.fit === 'unknown') ? 'unknown' : 'none'),
      modelMeasured: best ? (placed(c.model, best, hw).measured ?? null) : null,
      modelRamGb: base.ramConfigurable ? ram : null,
      price: base.price ?? null,
    };
  });
  const fastest = rated
    .filter((h) => h.modelFits)
    .reduce((a, h) => ((h.modelTps ?? 0) > (a?.modelTps ?? -1) ? h : a), null);
  // Lowest known list price first (unknown prices last), then the faster.
  const byValue = (a, b) =>
    (a.price?.usd ?? Infinity) - (b.price?.usd ?? Infinity) ||
    (b.modelTps ?? 0) - (a.modelTps ?? 0);
  const runsWell = (h) => h.modelFits && (h.modelTps ?? 0) >= A.minUsableTps;
  // The suggestion: of the machines that run it at a usable speed, the lowest known list price,
  // preferring a speed backed by measurements of that class of machine over a low-confidence one;
  // not simply the fastest machine in the catalog.
  const good = rated.filter(runsWell).sort(byValue);
  const value = good.find((h) => h.modelCalibrated) ?? good[0];
  // With many machines the list is ordered for the model: those that run it at a usable speed
  // (by value, as the suggestion), then those that run it slowly, then unknown, then too big;
  // within each, data-centre systems (several GPUs per machine, data-centre GPUs) come after the
  // machines on a desk, so a short list is not filled with unpriced servers.
  const tier = (h) => (runsWell(h) ? 0 : h.modelFits ? 1 : h.modelFit === 'unknown' ? 2 : 3);
  const rack = (h) =>
    (h.gpusPerMachine ?? 1) > 1 || ['nvidia-datacenter', 'amd-instinct'].includes(h.speedClass)
      ? 1
      : 0;
  return rated
    .map((h) => ({
      ...h,
      fastestForModel: h === fastest,
      suggestedForModel: h === (value ?? fastest),
    }))
    .sort((a, b) => tier(a) - tier(b) || rack(a) - rack(b) || (tier(a) < 2 ? byValue(a, b) : 0));
}

/**
 * How many complete builds the catalog describes, and how many of them fit (estimates):
 * model × version × machine × RAM size (machines with separate RAM) × context × engine.
 */
export function coverage() {
  let builds = 0;
  let fitting = 0;
  const fitsByHardware = {};
  for (const m of catalog.models) {
    for (const base of catalog.hardware) {
      for (const ram of base.ramConfigurable ? catalog.ram : [null]) {
        const hw = machineOf(base, { ram: ram?.gb ?? null });
        for (const ctx of catalog.contexts) {
          if (m.contextMax && ctx.tokens > m.contextMax) continue;
          for (const artifact of m.artifacts) {
            const p = placeArtifact(m, artifact, hw, { reserve: false, contextTokens: ctx.tokens });
            const engines = ENGINES.length ? enginesFor(hw, artifact, p).length : 1;
            const all = ENGINES.length ? ENGINES.filter((e) => runs(e, artifact, hw)).length : 1;
            builds += all;
            if (FITS.has(p.fit)) {
              fitting += engines;
              fitsByHardware[base.id] = (fitsByHardware[base.id] ?? 0) + engines;
            }
          }
        }
      }
    }
  }
  return {
    families: catalog.families.length,
    models: catalog.models.length,
    artifacts: catalog.models.reduce((n, m) => n + m.artifacts.length, 0),
    hardware: catalog.hardware.length,
    engines: ENGINES.length,
    builds,
    fitting,
    fitsByHardware,
  };
}
