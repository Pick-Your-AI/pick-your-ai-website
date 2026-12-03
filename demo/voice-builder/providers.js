// Derived context and computed collections for schema.json. This is the only code that knows the
// catalog's shape; it computes numbers (estimates, compatibility) and never produces user-facing text.
import catalog from './catalog.json' with { type: 'json' };
import * as OFFERS from './offers.js';
import { artifactKey, maxCountOf, solve } from './capacity.js';
import { GROUP, MAX_MEMBERS, memberKey, membersOf, project } from './group.js';
import { loadOf } from './load.js';
import {
  capacityGb,
  enginesFor,
  formatOf,
  machineOf,
  modelFit,
  FITS,
  fastestPlacement,
  sessionLimit,
  placeArtifact,
  placements,
  recipeTags,
  runs,
  runtimesOf,
  totalMemoryGb,
  kvCacheGb,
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
    fits: FITS.has(p.fit),
    // The cache size is unknown, so whether it fits is unknown (never a fit).
    fitUnknown: p.fit === 'unknown',
    runnable: !ENGINES.length || engines.length > 0,
    engines: engines.map((e) => e.id),
    engineNames: engines.map((e) => e.name),
    usable: FITS.has(p.fit) && (!ENGINES.length || engines.length > 0),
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
function solutionsFor(modelId, contextTokens, concurrency, reserve) {
  const key = `${modelId}|${contextTokens}|${concurrency}|${reserve}`;
  if (!solved.has(key)) {
    if (solved.size > 32) solved.clear();
    solved.set(key, solve({ modelId, contextTokens, concurrency, reserve }));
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
      ? solutionsFor(model.id, opts.contextTokens, concurrency, opts.reserve)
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
    contextLabel: contextsOf(model).find((x) => x.tokens === opts.contextTokens)?.label,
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

/**
 * The context lengths offered for a model: the catalog's, and the model's own maximum when it
 * reads less than every one of them (Phi-4: 16K), so the step always has an answer.
 */
function contextsOf(model) {
  const max = model?.contextMax;
  if (!max || catalog.contexts.some((x) => x.tokens <= max)) return catalog.contexts;
  const thousands = Math.round(max / 1024);
  return [{ tokens: max, label: `${thousands}K (max)`, thousands }, ...catalog.contexts];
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
      reserve: Boolean(values.reserve),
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
    ...routeContext,
  };
}

// ---------- routes: ways to get an AI other than the own machine (AUDIENCES.md §2) ----------
// Shopping records come from offers.js (demo-only, dated, sourced per field). Candidates follow the
// shared shape (ROUTES contract): numbers, ids, sources and the words the records carry (a cost
// basis, a policy summary); sentences are added by domain.js from the phrasebook.
export const ROUTES = ['assistant_app', 'model_api', 'hosted_weights', 'rented_gpu', 'own_device'];
export const HOSTED_ROUTES = ROUTES.slice(0, 4);
const SHORTLIST_MAX = 3;

const numberOr = (v, fallback = null) => (v == null || v === '' ? fallback : Number(v));
const listOf = (v) => (v == null || v === '' ? [] : String(v).split(',').filter(Boolean));
/** A record field may be a plain value or a fact object { value, source, checked, status }. */
const factOf = (f) => (f && typeof f === 'object' && 'value' in f ? f : null);
const valueOf = (f) => (factOf(f) ? f.value : (f ?? null));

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
    // The record's own reason ("free; trains on chats unless you turn it off"), else by kind.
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
  let plans = plansOf(values, market);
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

function apiCandidates(values, market) {
  const s = scenarioOf(values);
  const key = `api:${market.id}:${s.requestsPerDay}:${s.inputTokens}:${s.outputTokens}:${s.cachedShare}`;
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
            fact('inputRate', 'input', m.input ?? null, { row: 'capabilities' }),
            fact('outputRate', 'output', m.output ?? null, { row: 'capabilities' }),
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
          eligibility: q.fits === false ? 'not_confirmed' : 'eligible',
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
        const limit = valueOf(e.contextLimit);
        const overLimit =
          typeof limit === 'number' &&
          s.inputTokens != null &&
          s.outputTokens != null &&
          s.inputTokens + s.outputTokens > limit;
        const noTraining = retention?.noTraining ?? null;
        const eligibility =
          overLimit ||
          boundary === 'device_only' ||
          (boundary === 'no_training' && noTraining === false)
            ? 'excluded'
            : boundary === 'no_training' && noTraining !== true
              ? 'not_confirmed'
              : 'eligible';
        return {
          key: `endpoint:${e.endpointId}`,
          route: 'hosted_weights',
          kind: 'endpoint',
          id: e.endpointId,
          title: e.providerName ?? e.provider,
          name: e.name ?? null,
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
          reason: 'usage',
          action: `set:endpoint:${e.endpointId}`,
        };
      })
      .filter((x) => x.eligibility !== 'excluded')
      .sort(byCost),
  );
}

/**
 * Memory a rented GPU needs for the model: its 8-bit version (else the closest above it, else the
 * largest below), plus the cache at the default context for the sessions at the busiest moment,
 * plus the engine overhead (catalog assumptions). An estimate, shown as one. Without the model's
 * cache size it is a lower bound (`kvKnown` false): enough memory is then not confirmed.
 */
function rentalNeedGb(model, sessions) {
  const pick =
    [...model.artifacts]
      .filter((a) => a.bits >= 8)
      .sort((a, b) => a.bits - b.bits || a.gb - b.gb)[0] ??
    [...model.artifacts].sort((a, b) => b.bits - a.bits)[0];
  const kv = kvCacheGb(model, A.defaultContextTokens);
  return {
    gb: pick.gb + (kv ?? 0) * sessions + A.engineOverheadGb,
    bits: pick.bits,
    kvKnown: kv != null,
  };
}

function rentalCandidates(values, market) {
  const entry = catalog.models.find((m) => m.id === values.model);
  if (!entry || !OFFERS.rentalGpus) return [];
  const s = scenarioOf(values);
  const sessions = s.peakConcurrency ?? 1;
  const hours = s.hoursPerMonth ?? 730;
  return cached(`rentals:${values.model}:${sessions}:${hours}:${market.id}`, () => {
    const need = rentalNeedGb(entry, sessions);
    const gpus = OFFERS.rentalGpus()
      .filter((g) => g.vramGb > 0)
      .sort((a, b) => a.vramGb - b.vramGb);
    // The three smallest GPUs that hold it alone, else several of the largest one.
    const single = gpus.filter((g) => g.vramGb >= need.gb);
    const largest = gpus.at(-1);
    const sizes = single.length
      ? single.slice(0, 3).map((g) => ({ g, count: 1 }))
      : largest
        ? [{ g: largest, count: Math.ceil(need.gb / largest.vramGb) }]
        : [];
    return sizes
      .filter((x) => x.count <= 8)
      .flatMap(({ g, count }) =>
        OFFERS.rentalsFor({ gpu: g.gpu, count, hoursPerMonth: hours }).map((r) => {
          const n = r.gpus ?? count;
          const perGpu = valueOf(r.perGpuHour);
          const instance = valueOf(r.instanceHour);
          const src = r.source ?? factOf(r.perGpuHour)?.source ?? null;
          const checked = r.checked ?? factOf(r.perGpuHour)?.checked ?? null;
          const at = { source: src, checked };
          const gpuName = r.gpuLabel ?? g.label ?? g.gpu;
          const id = r.id ?? `${r.provider}|${r.sku}`;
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
              fact('vram', 'GPU memory', (r.vramGb ?? g.vramGb) * n, {
                ...at,
                unit: 'GB',
                row: 'limits',
              }),
              fact('need', 'memory needed', Math.round(need.gb * 10) / 10, {
                unit: 'GB',
                status: need.kvKnown ? 'inferred' : 'unknown',
                note: `${need.bits}-bit version, ${sessions} at once${need.kvKnown ? '' : ', at least: cache size unknown'}`,
              }),
              fact('hours', 'hours a month', hours, {
                unit: 'h',
                status: s.hoursPerMonth == null ? 'inferred' : 'user_supplied',
              }),
              fact('perGpuHour', 'per GPU-hour', r.perGpuHour ?? null, { row: 'capabilities' }),
              fact('terms', 'terms', r.terms ?? r.term ?? r.commitment ?? null, {
                ...at,
                row: 'setup',
              }),
            ],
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
        }),
      )
      .sort(byCost);
  });
}

/** The own build as a candidate (mixed lists, compare); views measure it from `values`. */
function localCandidate(values, own) {
  if (!own.chosen || !own.hw || !own.model) return null;
  const price = own.hw.price;
  const kept = ['model', 'hw', 'ram', 'count', 'reserve', 'recipe', 'engine', 'ctx', 'concurrency'];
  return {
    key: 'local',
    route: 'own_device',
    kind: 'local',
    id: 'local',
    title: `${own.model.l1} ${own.model.l2}`,
    vendor: null,
    facts: [
      fact('hw', 'machine', own.hw.short ?? own.hw.label, {
        status: 'user_supplied',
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
      sources: [],
    },
    upfront:
      price?.usd != null
        ? {
            amount: price.usd,
            currency: 'USD',
            basis: price.basis ?? null,
            basisCode: 'hardware',
            sources: [
              { label: 'price', url: price.source, checked: price.date, status: 'sourced' },
            ],
          }
        : null,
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

/** Candidates per route for the stated situation (all of them, best first). */
function candidatesFor(route, values, market) {
  if (route === 'assistant_app') return plansOf(values, market);
  if (route === 'model_api') return apiCandidates(values, market);
  if (route === 'hosted_weights') return endpointCandidates(values, market);
  if (route === 'rented_gpu') return rentalCandidates(values, market);
  return [];
}

function shortlistFor(route, values, market) {
  if (route === 'assistant_app') return planShortlist(values, market);
  if (route === 'model_api')
    return onePerVendor(apiCandidates(values, market)).slice(0, SHORTLIST_MAX);
  // One offer per provider, so the shortlist compares providers rather than one provider's SKUs.
  return onePerVendor(candidatesFor(route, values, market)).slice(0, SHORTLIST_MAX);
}

/** The slot that holds the chosen candidate of a route. */
export const CHOSEN_SLOT = {
  assistant_app: 'hostedPlan',
  model_api: 'apiModel',
  hosted_weights: 'endpoint',
  rented_gpu: 'rental',
};

/**
 * What the route views and narration read: the route, market, stated scenario, the shortlist for
 * the active route (for "from my code" without a route yet: the best of each developer route), the
 * chosen candidate, and the best candidate per route (to compare routes).
 */
function routesOf(values, own) {
  const route = ROUTES.includes(values.route) ? values.route : null;
  const market = marketOf(values);
  const tops = {};
  for (const r of HOSTED_ROUTES) tops[r] = shortlistFor(r, values, market)[0] ?? null;
  tops.own_device = localCandidate(values, own);
  let shortlist = [];
  if (route && route !== 'own_device') shortlist = shortlistFor(route, values, market);
  else if (!route && values.fromCode) {
    const api = shortlistFor('model_api', values, market);
    shortlist = [api[0], tops.hosted_weights, tops.rented_gpu, api[1], api[2]]
      .filter(Boolean)
      .slice(0, SHORTLIST_MAX);
  }
  const slot = CHOSEN_SLOT[route] ?? null;
  const chosenId = slot ? values[slot] : null;
  const candidate =
    chosenId != null
      ? (candidatesFor(route, values, market).find((x) => String(x.id) === String(chosenId)) ??
        null)
      : null;
  const have = listOf(values.have);
  return {
    route,
    hostedRoute: Boolean(route && route !== 'own_device'),
    market,
    scenario: scenarioOf(values),
    shortlist,
    candidate,
    chosenSlot: slot,
    routeTops: tops,
    havePlans: have.length
      ? candidatesFor('assistant_app', values, market).filter((p) => have.includes(p.id))
      : [],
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
    const fastest = fastestPlacement(c.model, c.hw, c.opts, usable(c.hw))?.artifact ?? null;
    return placements(c.model, c.hw, c.opts).map((p) => ({
      ...placed(c.model, p, c.hw),
      tag: tags.get(p.artifact) ?? null,
      // What the "fastest" preference picks: the quickest usable version, whatever tag it shows.
      fastest: p.artifact === fastest,
    }));
  },
  contexts: (c) =>
    contextsOf(c.model).map((x) => {
      const tooLong = Boolean(c.model?.contextMax && x.tokens > c.model.contextMax);
      if (!c.chosen) return { ...x, tooLong };
      const artifact = c.model.artifacts.find((a) => artifactKey(c.model, a) === c.chosen.key);
      const p = placeArtifact(c.model, artifact, c.hw, { ...c.opts, contextTokens: x.tokens });
      return { ...placed(c.model, p, c.hw), ...x, tooLong };
    }),
  engines: (c) =>
    ENGINES.map((e) => {
      const format = c.chosen?.format ?? null;
      const limit = format ? sessionLimit(e, format) : null;
      return {
        ...e,
        compatible: c.chosen
          ? c.chosen.engines.includes(e.id)
          : c.hw
            ? runtimesOf(e).some((r) => r.formats.some((f) => runs(e, f, c.hw)))
            : true,
        // It runs this version here, but serves fewer sessions at once than were asked for.
        sessionLimit: Number.isFinite(limit) ? limit : null,
        limited: Boolean(
          c.chosen &&
          runs(e, format, c.hw) &&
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
      .filter((p) => FITS.has(p.fit) && usable(hw)(p))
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
