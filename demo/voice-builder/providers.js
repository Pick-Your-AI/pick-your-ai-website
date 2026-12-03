// Derived context and computed collections for schema.json. This is the only code that knows the
// catalog's shape; it computes numbers (estimates, compatibility) and never produces user-facing text.
import catalog from './catalog.json' with { type: 'json' };
import { artifactKey, maxCountOf, solve } from './capacity.js';
import { GROUP, MAX_MEMBERS, memberKey, membersOf, project } from './group.js';
import { loadOf } from './load.js';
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

const paceOf = (tps) =>
  tps == null ? 'unknown' : tps >= A.fastTps ? 'fast' : tps >= A.minUsableTps ? 'steady' : 'slow';

/** Placement enriched with what the view draws and the slots compare. */
function placed(model, p, hw) {
  const cap = capacityGb(hw);
  const engines = enginesFor(hw, p.artifact, p);
  const offloaded = p.ramGb > 0;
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
    offloaded,
    memFrac: p.gpuGb / cap,
    poolFrac: p.poolGb / cap,
    ramFrac: hw.ramGb ? p.ramGb / hw.ramGb : 0,
    // How fast it answers, in words a newcomer can use: against the stated speed assumptions.
    // `paceKey` adds the RAM offload, so words about speed agree with "part of it is in RAM".
    pace: paceOf(p.tps),
    paceKey: `${paceOf(p.tps)}${offloaded ? '_offload' : ''}`,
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
  // The model card's own words, without the "Card:" lead-in, for a spoken reason.
  card: m.goodForNote?.replace(/^Card:\s*/, '') ?? null,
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

/** One member's context (one model on the machine), from its projected values. */
function deriveOne(values, detail) {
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
    need: catalog.needs?.find((n) => n.id === values.needs) ?? null,
    device: catalog.devices?.find((d) => d.id === values.device) ?? null,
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

const PROFILES = new Map((catalog.usageProfiles ?? []).map((p) => [p.id, p]));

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

const FITS_IN_MEMORY = new Set(['gpu', 'unified']);

/**
 * Why the load model cannot estimate a mix ('kv': a model's cache size per session is unknown;
 * 'offload': part of a model would run from system RAM, which the mix model does not cover), and
 * which changes would let it: a shorter context or a smaller version that keeps a model out of
 * system RAM, or one user for a single model (then it is the single-model estimate).
 */
function mixUnknownOf(mix, ready, members, contexts) {
  if (mix?.fit !== 'unknown') return { cause: null, help: [] };
  if (ready.some((m) => !m.model.kv)) return { cause: 'kv', help: [] };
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
  const own = deriveOne(project(values, view), detail);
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
      users: Number(v.users ?? defaults.users ?? 1),
      usersStated: v.users != null,
      profile: profile ? { id: profile.id, label: profile.label } : null,
      profileStated: v.profile != null,
      ready: Boolean(c.chosen && c.engine),
      result: null,
      resident: null,
      tps: null,
      status: 'pending',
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
      deployments: ready.map((m) => ({
        modelId: m.model.id,
        recipe: m.chosen.key,
        engineId: m.engine.id,
        contextTokens: m.contextTokens,
        users: m.users,
        profile: m.profile?.id ?? defaults.profile,
      })),
    });
    ready.forEach((m, i) => {
      const r = mix.deployments[i] ?? null;
      m.result = r;
      m.resident = r ? r.loaded : null;
      m.tps = r?.perStreamTps?.pq ?? null;
      m.status = !r ? 'pending' : !r.loaded ? 'swapped' : m.tps == null ? 'unknown' : 'known';
    });
  }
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
        reservedGb: sum((r) => r.memory.kvReservedGb),
        busyGb: Math.max(0, mix.machine.memoryGb.pq - mix.machine.memoryGb.fixed),
        usedGb: mix.machine.memoryGb.pq,
        poolGb: mix.machine.poolGb,
      }
    : null;
  const binding =
    mix?.fit === 'no'
      ? 'memory'
      : (BINDING_ORDER.find((b) => results.some((r) => r.binding === b)) ?? null);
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
    mixSwapped: members.filter((m) => m.status === 'swapped').map((m) => m.name),
    mixSize: ready.length,
    // Another model on the machine has no model, version or engine yet: the verdict is "so far".
    mixPending: members.length > 1 && ready.length < members.length,
    memberCount: members.length,
    profiles: (catalog.usageProfiles ?? []).map((p) => ({ id: p.id, label: p.label })),
    // About the conversation, not the build (engine.js): a newcomer's wording, turns without progress.
    talk,
  };
}

/** Named collections that slot options are built from ("options": { "from": … }). */
export const COLLECTIONS = {
  families: () => catalog.families,
  needs: () => catalog.needs ?? [],
  devices: () => catalog.devices ?? [],
  models: (c) =>
    catalog.models.map((m) => ({ ...withNames(m), fit: modelStatus(m, c.hw, c.opts) })),
  hardware: (c) => hardwareForModel(c),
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
 * already said: model family and context, then purpose and everyday need (models whose card names
 * them), each only when some model that runs here has it. Each objective takes a different model
 * when possible, so the three differ.
 */
function bundles(c) {
  if (!c.hw || (c.hw.ramConfigurable && c.hw.ramGb == null)) return [];
  const models = catalog.models.filter((m) => !c.values.family || m.family === c.values.family);
  let builds = models.flatMap((m) => {
    if (m.contextMax && c.opts.contextTokens > m.contextMax) return [];
    return placements(m, c.hw, c.opts)
      .filter((p) => p.fit !== 'none' && usable(c.hw)(p))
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
      // The need's card tags this model has, as phrase keys (`<need>.<tag>`: "writing.multilingual").
      traits: c.need
        ? c.need.tags.filter((t) => pick.model.goodFor?.includes(t)).map((t) => `${c.need.id}.${t}`)
        : [],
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
