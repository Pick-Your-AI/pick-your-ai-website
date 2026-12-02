// Derived context and computed collections for schema.json. This is the only code that knows the
// catalog's shape; it computes numbers (estimates, compatibility) and never produces user-facing text.
import catalog from './catalog.json' with { type: 'json' };
import { artifactKey, maxCountOf, solve } from './capacity.js';
import {
  capacityGb,
  enginesFor,
  formatOf,
  machineOf,
  modelFit,
  placeArtifact,
  placements,
  recipeTags,
  runs,
  runtimesOf,
  backendsOf,
  totalMemoryGb,
  waysOut,
} from './estimator.js';

export { enginesFor };

export const CATALOG = catalog;
const A = catalog.assumptions;
const ENGINES = catalog.engines ?? [];

const usable = (hw) => (p) => !ENGINES.length || enginesFor(hw, p.artifact, p).length > 0;

/** Placement enriched with what the view draws and the slots compare. */
function placed(model, p, hw) {
  const cap = capacityGb(hw);
  const engines = enginesFor(hw, p.artifact, p);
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
    fits: p.fit !== 'none',
    runnable: !ENGINES.length || engines.length > 0,
    engines: engines.map((e) => e.id),
    engineNames: engines.map((e) => e.name),
    usable: p.fit !== 'none' && (!ENGINES.length || engines.length > 0),
    tps: p.tps,
    totalGb: p.totalGb,
    gpuGb: p.gpuGb,
    ramGb: p.ramGb,
    kvGb: p.kvGb,
    poolGb: p.poolGb,
    capacityGb: cap,
    offloaded: p.ramGb > 0,
    memFrac: p.gpuGb / cap,
    poolFrac: p.poolGb / cap,
    ramFrac: hw.ramGb ? p.ramGb / hw.ramGb : 0,
  };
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
    hardwareUsdNote: r.hardwareUsdNote,
    assumptions: r.assumptions,
  };
}

function modelStatus(model, hw, opts) {
  if (!hw) return null;
  const fit = modelFit(model, hw, opts, usable(hw));
  if (fit !== 'none' || !hw.ramConfigurable || hw.ramGb != null) return fit;
  const maxRam = Math.max(...catalog.ram.map((r) => r.gb));
  const big = { ...hw, ramGb: maxRam };
  return modelFit(model, big, opts, usable(big)) !== 'none' ? 'depends_ram' : 'none';
}

const withNames = (m) => ({
  ...m,
  name: `${m.l1} ${m.l2}`,
  short: m.repo.split('/')[1],
  smallestGb: Math.min(...m.artifacts.map((a) => a.gb)),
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
  });
  hw.capacityGb = capacityGb(hw);
  hw.totalGb = totalMemoryGb(hw);
  hw.countUnit = base.scaleOut?.unit ?? 'machine';
  hw.countMax = maxCountOf(base);
  return hw;
}

/** solve() per (model, context, concurrency): slot options are read many times per turn. */
const solved = new Map();
function solutionsFor(modelId, contextTokens, concurrency) {
  const key = `${modelId}|${contextTokens}|${concurrency}`;
  if (!solved.has(key)) {
    if (solved.size > 32) solved.clear();
    solved.set(key, solve({ modelId, contextTokens, concurrency }));
  }
  return solved.get(key);
}

/** Everything templates and conditions can refer to, derived from the decided values. */
export function deriveContext(values, detail = 2) {
  const hw = hardwareFor(values);
  const entry = catalog.models.find((m) => m.id === values.model);
  const model = entry ? withNames(entry) : null;
  const concurrency = values.concurrency != null ? Number(values.concurrency) : null;
  const opts = {
    reserve: Boolean(values.reserve),
    contextTokens: values.ctx != null ? Number(values.ctx) : A.defaultContextTokens,
    // Sessions each machine holds: the stated concurrency spread over identical machines.
    sessions: Math.ceil((concurrency ?? 1) / (hw?.machines ?? 1)),
  };
  const ready = Boolean(model && hw && (!hw.ramConfigurable || hw.ramGb != null));
  const fit = ready ? modelFit(model, hw, opts, usable(hw)) : null;
  const artifact = model?.artifacts.find((a) => artifactKey(model, a) === String(values.recipe));
  const chosen =
    ready && artifact ? placed(model, placeArtifact(model, artifact, hw, opts), hw) : null;
  const solutions =
    model && concurrency != null && !values.hw
      ? solutionsFor(model.id, opts.contextTokens, concurrency)
      : null;
  return {
    values,
    detail,
    hw,
    model,
    family: catalog.families.find((f) => f.id === (values.family ?? entry?.family)) ?? null,
    opts,
    concurrency,
    count: Number(values.count ?? 1),
    ready,
    fit,
    chosen,
    engine: ENGINES.find((e) => e.id === values.engine) ?? null,
    waysOut:
      ready && fit === 'none'
        ? waysOut(model, hw, opts, catalog.models, (m, p) => usable(hw)(p))
        : null,
    contextLabel: catalog.contexts.find((x) => x.tokens === opts.contextTokens)?.label,
    otherHardware: catalog.hardware.filter((h) => h.id !== values.hw),
    hwReady: Boolean(hw && (!hw.ramConfigurable || hw.ramGb != null)),
    solveNone: solutions && !solutions.length ? solutions.reasonCode : null,
    solveClosest: solutions && !solutions.length ? solutions.closest : null,
    assumptions: A,
  };
}

/** Named collections that slot options are built from ("options": { "from": … }). */
export const COLLECTIONS = {
  families: () => catalog.families,
  models: (c) =>
    catalog.models.map((m) => ({ ...withNames(m), fit: modelStatus(m, c.hw, c.opts) })),
  hardware: (c) => hardwareForModel(c),
  ram: () => catalog.ram,
  bitWidths: () =>
    [...new Set(catalog.models.flatMap((m) => m.artifacts.map((a) => a.bits)))]
      .filter((bits) => bits < A.fullPrecisionBits)
      .sort((a, b) => b - a)
      .map((bits) => ({ bits })),
  placements: (c) => {
    if (!c.model || !c.hw) return [];
    const tags = recipeTags(c.model, c.hw, c.opts, usable(c.hw));
    return placements(c.model, c.hw, c.opts).map((p) => ({
      ...placed(c.model, p, c.hw),
      tag: tags.get(p.artifact) ?? null,
    }));
  },
  contexts: (c) =>
    catalog.contexts.map((x) => {
      const tooLong = Boolean(c.model?.contextMax && x.tokens > c.model.contextMax);
      if (!c.chosen) return { ...x, tooLong };
      const artifact = c.model.artifacts.find((a) => artifactKey(c.model, a) === c.chosen.key);
      const p = placeArtifact(c.model, artifact, c.hw, { ...c.opts, contextTokens: x.tokens });
      return { ...placed(c.model, p, c.hw), ...x, tooLong };
    }),
  engines: (c) =>
    ENGINES.map((e) => ({
      ...e,
      compatible: c.chosen
        ? c.chosen.engines.includes(e.id)
        : c.hw
          ? runtimesOf(e).some((r) => r.backends.some((b) => backendsOf(c.hw).includes(b)))
          : true,
    })),
  bundles: (c) => bundles(c),
  solutions: (c) => {
    if (!c.model || c.concurrency == null || c.values.hw) return [];
    return solutionsFor(c.model.id, c.opts.contextTokens, c.concurrency).map(solutionItem);
  },
};

/**
 * Three complete builds for the situation the speaker described, one per objective:
 * quality (largest model at the highest precision that runs at a usable speed), speed (highest
 * estimated tokens per second) and headroom (least memory used). Candidates respect what is
 * already said: model family, purpose (models whose card names it, when any do) and context.
 * Each objective takes a different model when possible, so the three differ.
 */
function bundles(c) {
  if (!c.hw || (c.hw.ramConfigurable && c.hw.ramGb == null)) return [];
  let models = catalog.models.filter((m) => !c.values.family || m.family === c.values.family);
  const purpose = c.values.purpose;
  if (purpose && models.some((m) => m.goodFor?.includes(purpose)))
    models = models.filter((m) => m.goodFor?.includes(purpose));
  const builds = models.flatMap((m) => {
    if (m.contextMax && c.opts.contextTokens > m.contextMax) return [];
    return placements(m, c.hw, c.opts)
      .filter((p) => p.fit !== 'none' && usable(c.hw)(p))
      .map((p) => ({ model: m, p: placed(m, p, c.hw) }));
  });
  const usableSpeed = (b) => (b.p.tps ?? 0) >= (A.minUsableTps ?? 0);
  const objectives = [
    {
      id: 'quality',
      pool: builds.filter(usableSpeed),
      score: (b) => b.model.paramsB * Math.min(b.p.bits, 16),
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
      model: pick.model.id,
      modelSpoken: pick.model.spoken,
      recipe: pick.p.key,
    });
  }
  return out;
}

/**
 * The machines, and once a model is chosen how fast each could run it (best usable version,
 * estimate). Machines with separate RAM are judged with the RAM the speaker named, else with the
 * largest RAM option (`modelRamGb`), as the speaker may not own the machine yet.
 * `fastestForModel` marks the quickest machine; ties keep catalog order.
 */
function hardwareForModel(c) {
  // Rows show memory per machine (an 8-GPU server: 8 × 96 GB), as the bench does.
  const row = (base, hw = machineOf(base)) => ({
    ...base,
    vramGb: hw.vramGb,
    vramPerGpuGb: base.vramGb,
    gpus: hw.gpus,
  });
  if (!c.model) return catalog.hardware.map((base) => row(base));
  const maxRam = Math.max(...catalog.ram.map((r) => r.gb));
  const rated = catalog.hardware.map((base) => {
    const ram = base.id === c.values.hw && c.values.ram != null ? Number(c.values.ram) : maxRam;
    const mine = base.id === c.values.hw;
    const hw = hardwareFor({
      hw: base.id,
      ram,
      count: mine ? c.values.count : 1,
      engine: c.values.engine,
    });
    const opts = { ...c.opts, sessions: Math.ceil((c.concurrency ?? 1) / hw.machines) };
    const best = placements(c.model, hw, opts)
      .filter((p) => p.fit !== 'none' && usable(hw)(p))
      .reduce((a, p) => ((p.tps ?? 0) > (a?.tps ?? -1) ? p : a), null);
    return {
      ...row(base, hw),
      modelFits: Boolean(best),
      modelTps: best?.tps ?? null,
      modelRamGb: base.ramConfigurable ? ram : null,
    };
  });
  const fastest = rated
    .filter((h) => h.modelFits)
    .reduce((a, h) => ((h.modelTps ?? 0) > (a?.modelTps ?? -1) ? h : a), null);
  return rated.map((h) => ({ ...h, fastestForModel: h === fastest }));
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
            const all = ENGINES.length
              ? ENGINES.filter((e) => runs(e, formatOf(artifact), hw)).length
              : 1;
            builds += all;
            if (p.fit !== 'none') {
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
