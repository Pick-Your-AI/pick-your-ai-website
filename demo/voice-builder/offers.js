// Shopping records for the routes that don't run on the user's own device: assistant app plans,
// closed-model API price sheets, open-model endpoints and GPU rentals; and for teams, regulated
// data, on-prem hardware and facilities: workspace admin facts, compliance evidence, servers,
// electricity and evidence checklists. Pure and synchronous: every function reads the snapshot
// files in offers/ and returns new plain objects. These are demo-only records, not contract
// types. Each visible number carries its source URL, checked date and status ('sourced' |
// 'inferred' | 'unknown' | 'vendor_states'); an unknown is never shown as 0 or free, and a
// monthly cost with unknown parts is a known subtotal plus named unknowns. Evidence is never a
// verdict: outcomes are 'yes' (the vendor states it is offered), 'no' or 'not_confirmed'.
import catalogFile from './catalog.json' with { type: 'json' };
import plansFile from './offers/plans.json' with { type: 'json' };
import apiFile from './offers/api.json' with { type: 'json' };
import endpointsFile from './offers/endpoints.json' with { type: 'json' };
import rentalsFile from './offers/rentals.json' with { type: 'json' };
import teamAdminFile from './offers/team-admin.json' with { type: 'json' };
import complianceFile from './offers/compliance.json' with { type: 'json' };
import onpremFile from './offers/onprem.json' with { type: 'json' };
import facilityFile from './offers/facility.json' with { type: 'json' };
import checklistsFile from './offers/checklists.json' with { type: 'json' };
import coloFile from './offers/colo.json' with { type: 'json' };
import { UC, coloRange, ucExpand } from './offers/sources.js';

export const SNAPSHOT = Object.freeze({
  plans: plansFile.snapshot,
  api: apiFile.snapshot,
  endpoints: endpointsFile.snapshot,
  rentals: rentalsFile.snapshot,
  teamAdmin: teamAdminFile.snapshot,
  compliance: complianceFile.snapshot,
  onprem: onpremFile.snapshot,
  facility: facilityFile.snapshot,
  colo: coloFile.snapshot,
  checklists: checklistsFile.snapshot,
});

const PRICED_MARKET = 'US';
const CURRENCY = 'USD';
const HOURS_PER_MONTH = 730;
const PER_M = 'USD per 1M tokens';

const marketId = (market) =>
  String(
    (market && typeof market === 'object' ? market.id : market) ?? PRICED_MARKET,
  ).toUpperCase();
const finite = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const cents = (v) => (v == null ? null : Math.round(v * 100) / 100);
const usd = (v) => `$${Number.isInteger(v) ? v : v.toFixed(2)}`;
const byCostThenName = (cost, name) => (a, b) => {
  const ca = cost(a);
  const cb = cost(b);
  if (ca !== cb) {
    if (ca == null) return 1;
    if (cb == null) return -1;
    return ca - cb;
  }
  return name(a).localeCompare(name(b));
};

// ---------------------------------------------------------------- assistant app plans
// Which entitlement keys show that a plan covers a catalog need. General chat covers the
// everyday needs only as an inference; files and coding need their own sourced entitlement.
const NEED_KEYS = {
  writing: ['chat'],
  everyday: ['chat'],
  learning: ['chat'],
  private: ['chat'],
  documents: ['file_upload', 'image_understanding'],
  coding: ['agents_coding'],
};
const NEED_LABEL = {
  writing: 'writing',
  everyday: 'everyday questions',
  learning: 'learning help',
  private: 'private notes',
  documents: 'reading your files',
  coding: 'coding help',
};
const NEGATIVE = /^(no\b|none|not published|not available|n\/a)/i;

/** Why a price is missing, in one set of words: "not published" only when the record says so. */
export function priceGapWords(status) {
  return status === 'not_public'
    ? 'price not published'
    : status === 'not_verified'
      ? 'price unknown (not verified)'
      : status === 'not_applicable'
        ? 'not applicable'
        : 'price unknown';
}
const ELIGIBILITY_ORDER = { eligible: 0, not_confirmed: 1, excluded: 2 };

function needCoverage(plan, need) {
  const keys = NEED_KEYS[need];
  const hit = plan.entitlements.find(
    (e) => keys.includes(e.key) && !NEGATIVE.test(String(e.value)),
  );
  if (!hit) {
    return {
      need,
      label: NEED_LABEL[need],
      status: 'unknown',
      value: null,
      source: null,
      checked: null,
    };
  }
  const general = keys[0] === 'chat';
  return {
    need,
    label: NEED_LABEL[need],
    status: general ? 'inferred' : hit.status,
    value: hit.value,
    source: hit.source,
    checked: hit.checked,
    note: general ? 'general chat assistant; fit for this task not evaluated' : hit.note,
  };
}

function planCost(plan, seats, us) {
  const unknowns = [];
  let price = plan.price;
  const freeEverywhere =
    price?.value === 0 && /global|included|where available/i.test(plan.priceRegion);
  if (!us && !freeEverywhere) {
    price = null;
    unknowns.push('price for your market');
  } else if (!price) {
    unknowns.push(plan.salesLed ? 'price on request (contact sales)' : priceGapWords(null));
  }
  unknowns.push(...plan.extraUnknowns);
  if (!price) {
    return {
      price: null,
      monthlyCost: {
        amount: null,
        currency: CURRENCY,
        basis: 'price unknown',
        partial: false,
        unknowns,
      },
    };
  }
  const minSeats = plan.seats?.min ?? 1;
  const perPerson = plan.scope === 'personal' || plan.scope === 'included';
  const count = price.perSeat ? Math.max(seats, minSeats) : perPerson ? seats : 1;
  const unit = price.perSeat ? 'seat' : perPerson ? 'person' : 'subscription';
  const amount = cents(price.value * count);
  const basis = [
    price.value === 0
      ? 'free'
      : `${usd(price.value)}/month × ${count} ${unit}${count === 1 ? '' : 's'}`,
    price.annualOnly ? 'billed annually' : null,
    price.value === 0 ? null : 'before tax',
    price.perSeat && count > seats ? `minimum ${minSeats} seats` : null,
  ]
    .filter(Boolean)
    .join(', ');
  return {
    price,
    units: count,
    monthlyCost: { amount, currency: CURRENCY, basis, partial: unknowns.length > 0, unknowns },
  };
}

function privacyCheck(plan, dataBoundary, hard, soft, notes) {
  const td = plan.privacy.trainingDefault.value;
  const oo = plan.privacy.optOut.value;
  if (dataBoundary === 'device_only') {
    hard.push(
      plan.scope === 'included'
        ? 'server features run on the vendor’s servers, not only on this device'
        : 'runs on the vendor’s servers; your words leave this device',
    );
    return;
  }
  if (td === 'off') {
    notes.push('not used for training by default');
    return;
  }
  if (oo === 'yes') {
    notes.push(
      td === 'on'
        ? 'trains on chats unless you turn it off in settings'
        : td === 'user_choice'
          ? 'training is your choice in settings'
          : 'training default not published; can be turned off in settings',
    );
    return;
  }
  if (dataBoundary !== 'no_training') {
    if (td === 'on') notes.push('trains on chats; opt-out not confirmed');
    return;
  }
  if (td === 'on' && oo === 'no') hard.push('trains on chats and offers no opt-out');
  else soft.push('no-training setting not confirmed on the vendor’s pages');
}

/** Whether a prompt of `inTok` tokens pays a model's long-context rates (one rule for every quote). */
export function isLongContext(lc, inTok) {
  return (
    lc != null &&
    inTok != null &&
    (lc.compare === 'gte' ? inTok >= lc.thresholdInputTokens : inTok > lc.thresholdInputTokens)
  );
}

/**
 * One three-valued assessment of a request against a context limit, shared by API models and
 * hosted endpoints (volume never enters it). `fits`: false when what is already known of the
 * request (input and/or output) exceeds a published limit, true when the whole request is known
 * and within it, null otherwise. `eligibility`: 'excluded' on a known excess; 'not_confirmed'
 * when a request is stated but the limit is not published; 'eligible' otherwise (no request
 * stated is no requirement, not unknown evidence).
 */
export function contextAssessment(contextLimit, inputTokens, outputTokens) {
  const limit = contextLimit?.value;
  const inTok = finite(inputTokens);
  const outTok = finite(outputTokens);
  const stated = inTok != null || outTok != null;
  const whole = inTok != null && outTok != null;
  // A missing component is at least one token, so that is the least the request can total.
  const requested = (inTok ?? 1) + (outTok ?? 1);
  if (typeof limit !== 'number') {
    return { fits: null, eligibility: stated ? 'not_confirmed' : 'eligible', requested, whole };
  }
  if (stated && requested > limit)
    return { fits: false, eligibility: 'excluded', requested, whole };
  // Half a request that is within the limit so far is not a verified fit: it waits for the other size.
  if (stated && !whole)
    return { fits: null, eligibility: 'not_confirmed', requested, whole, incomplete: true };
  return { fits: whole ? true : null, eligibility: 'eligible', requested, whole };
}

/** Whether one request fits a published limit: true or false, or null while unknown. */
export function contextFit(contextLimit, inputTokens, outputTokens) {
  return contextAssessment(contextLimit, inputTokens, outputTokens).fits;
}

const needListOf = (needs) =>
  (Array.isArray(needs) ? needs : needs ? [needs] : []).filter((n) => NEED_KEYS[n]);

// Free-only: a paid plan is excluded, a sales-led one with no published price too. Returns
// whether the preference applied (then the caller adds no price note of its own).
function spendCheck(plan, price, spendPreference, hard, soft) {
  if (spendPreference !== 'free') return false;
  if (price && price.value > 0) hard.push('paid plan');
  else if (!price && plan.salesLed) hard.push('sales-led plan; no free tier published');
  else if (!price) soft.push('price for your market unknown');
  return true;
}

// The stated tasks against the plan's entitlements: coverage rows; an unconfirmed one is soft.
function coverageChecks(plan, needList, soft) {
  const coverage = needList.map((n) => needCoverage(plan, n));
  for (const c of coverage) {
    if (c.status === 'unknown') soft.push(`${c.label} not confirmed on the vendor’s pages`);
  }
  return coverage;
}

/**
 * Every US assistant-app plan with its eligibility for this scenario. Eligible plans first, then
 * 'not_confirmed' (an unknown blocks a hard requirement), then 'excluded'; a plan the user already
 * pays for leads unless excluded. Ties sort by monthly cost, then title (never by brand).
 * `plans` evaluates other records of the same shape (checks use it); default: the snapshot.
 */
export function plansFor({
  market = PRICED_MARKET,
  needs,
  spendPreference = 'any',
  dataBoundary = 'any',
  seats = 1,
  have = [],
  plans = plansFile.plans,
} = {}) {
  const us = marketId(market) === PRICED_MARKET;
  const seatCount = Math.max(1, Math.ceil(finite(seats) ?? 1));
  const needList = needListOf(needs);
  const owned = new Set(have);
  const out = plans.map((plan) => {
    const hard = [];
    const soft = [];
    const notes = [];
    const { price, monthlyCost, units = null } = planCost(plan, seatCount, us);
    privacyCheck(plan, dataBoundary, hard, soft, notes);
    if (plan.seats?.max != null && seatCount > plan.seats.max)
      hard.push(`up to ${plan.seats.max} seats`);
    if (plan.seats?.min != null && seatCount < plan.seats.min)
      hard.push(`needs at least ${plan.seats.min} seats`);
    if (plan.aiSeats && seatCount > plan.aiSeats.max) hard.push(plan.aiSeats.note);
    if (!spendCheck(plan, price, spendPreference, hard, soft) && !price) {
      soft.push(us ? 'price on request from sales' : 'price for your market unknown');
    }
    if (plan.scope === 'education') soft.push('requires an eligible school or university');
    const coverage = coverageChecks(plan, needList, soft);
    const eligibility = hard.length ? 'excluded' : soft.length ? 'not_confirmed' : 'eligible';
    const costWord =
      monthlyCost.amount == null
        ? 'cost unknown'
        : monthlyCost.amount === 0
          ? 'free'
          : `${usd(monthlyCost.amount)}/month`;
    // The privacy notes stay in `reasons`: the card's privacy row already says them.
    const why = hard[0] ?? soft[0] ?? costWord;
    const isHave = owned.has(plan.id);
    return {
      id: plan.id,
      kind: 'plan',
      vendor: plan.vendor,
      product: plan.product,
      plan: plan.plan,
      title: plan.title,
      scope: plan.scope,
      price: price && {
        value: price.value,
        currency: price.currency,
        period: price.period,
        perSeat: price.perSeat,
        annualOnly: price.annualOnly,
        source: price.source,
        checked: price.checked,
        status: price.status,
        note: price.note,
      },
      billing: us ? plan.billing.map((b) => ({ ...b })) : [],
      monthlyCost: isHave
        ? { ...monthlyCost, basis: `you already pay this; ${monthlyCost.basis}`, marginalAmount: 0 }
        : monthlyCost,
      seats: plan.seats && { ...plan.seats },
      // Seats, people or subscriptions billed (the monthly cost's multiplier); null: no price.
      billedUnits: units,
      entitlements: plan.entitlements.map((e) => ({ ...e })),
      needs: coverage,
      privacy: {
        trainingDefault: { ...plan.privacy.trainingDefault },
        optOut: { ...plan.privacy.optOut },
        retention: { ...plan.privacy.retention },
        businessNoTraining: { ...plan.privacy.businessNoTraining },
        source: plan.privacy.source,
        checked: plan.privacy.checked,
      },
      limits: plan.limits.map((l) => ({ ...l })),
      policies: plan.policies.map((p) => ({ ...p })),
      platforms: [...plan.platforms],
      start: { ...plan.start },
      affiliate: null,
      eligible: eligibility === 'eligible',
      eligibility,
      why,
      reasons: [...hard, ...soft, ...notes],
      have: isHave,
    };
  });
  const cost = byCostThenName(
    (p) => p.monthlyCost.amount,
    (p) => p.title,
  );
  // Plans the user already pays for come first unless excluded; then eligible, not confirmed,
  // excluded; ties by monthly cost, then title.
  const rank = (p) =>
    p.eligibility !== 'excluded' && p.have ? -1 : ELIGIBILITY_ORDER[p.eligibility];
  return out.sort((a, b) => rank(a) - rank(b) || cost(a, b));
}

// ---------------------------------------------------------------- model APIs
const CURRENT = new Set(['current', 'preview']);

function findApiModel(modelId) {
  const id = String(modelId ?? '');
  return (
    apiFile.models.find((m) => m.id === id) ?? apiFile.models.find((m) => m.modelId === id) ?? null
  );
}

/** API models for option lists: current and preview models unless `includeOlder`. */
export function apiModels({ market = PRICED_MARKET, tier, includeOlder = false } = {}) {
  const us = marketId(market) === PRICED_MARKET;
  return apiFile.models
    .filter((m) => (includeOlder || CURRENT.has(m.status)) && (!tier || m.tier === tier))
    .map((m) => ({
      id: m.id,
      modelId: m.modelId,
      name: m.name,
      nameSource: { ...m.nameSource },
      vendor: m.vendor,
      tier: m.tier,
      tierNote: m.tierNote,
      status: m.status,
      input: { ...m.rates.input },
      cachedInput: { ...m.rates.cachedInput },
      output: { ...m.rates.output },
      contextLimit: { ...m.contextLimit },
      priceMarket: PRICED_MARKET,
      marketNote: us ? null : 'USD list price; price for your market not checked',
      start: { ...m.start },
      affiliate: null,
    }))
    .sort(
      byCostThenName(
        (m) => m.input.value,
        (m) => m.id,
      ),
    );
}

function line(label, quantity, rate) {
  return {
    label,
    quantity,
    unit: 'tokens',
    rate: rate.value,
    rateUnit: PER_M,
    amount: rate.value == null ? null : cents((quantity / 1e6) * rate.value),
    source: rate.source,
    checked: rate.checked,
    status: rate.value == null ? 'unknown' : rate.status,
    note: rate.note,
  };
}

/**
 * Monthly cost of a steady API workload. Input splits into uncached and cached tokens at their
 * own rates; a prompt above a model's long-context threshold pays the long-context rates for the
 * whole request. Batch, off-peak, priority and regional rates are never assumed.
 */
export function apiQuote({
  modelId,
  requestsPerDay,
  inputTokens,
  outputTokens,
  cachedShare = 0,
  days = 30,
} = {}) {
  const m = findApiModel(modelId);
  if (!m) return null;
  const reqs = finite(requestsPerDay);
  const inTok = finite(inputTokens);
  const outTok = finite(outputTokens);
  const share = Math.min(1, Math.max(0, finite(cachedShare) ?? 0));
  const notes = [];
  const unknowns = [];
  const lc = m.longContext;
  const long = isLongContext(lc, inTok);
  const rates = long ? lc : m.rates;
  const base = {
    modelId: m.id,
    name: m.name,
    vendor: m.vendor,
    contextLimit: { ...m.contextLimit },
    band: long ? 'long_context' : 'standard',
    start: { ...m.start },
    affiliate: null,
  };
  for (const [v, name] of [
    [reqs, 'requests per day'],
    [inTok, 'input tokens per request'],
    [outTok, 'output tokens per request'],
  ]) {
    if (v == null) unknowns.push(name);
  }
  if (unknowns.length) {
    return {
      ...base,
      lines: [],
      monthly: { amount: null, currency: CURRENCY, partial: false, unknowns },
      fits: contextFit(m.contextLimit, inTok, outTok),
      notes,
    };
  }
  const requests = reqs * (finite(days) ?? 30);
  const lines = [
    line(share > 0 ? 'Uncached input' : 'Input', requests * inTok * (1 - share), rates.input),
  ];
  if (share > 0) lines.push(line('Cached input', requests * inTok * share, rates.cachedInput));
  lines.push(line('Output', requests * outTok, rates.output));
  for (const l of lines) if (l.amount == null) unknowns.push(`${l.label.toLowerCase()} rate`);
  if (share > 0) {
    if (m.cacheWrites.length)
      unknowns.push('cache write charges (depend on how often the cache is written)');
    if (m.cacheStorage) unknowns.push('cache storage charges (per token-hour)');
    if (!m.cacheWrites.length && !m.cacheStorage)
      unknowns.push('cache write terms (not published on the price sheet)');
  }
  const known = lines.filter((l) => l.amount != null);
  const amount = known.length ? cents(known.reduce((s, l) => s + l.amount, 0)) : null;
  if (long) {
    notes.push(
      `long-context rates: the prompt is ${lc.compare === 'gte' ? 'at least' : 'over'} ${lc.thresholdInputTokens.toLocaleString('en-US')} tokens, so the whole request pays the higher rates`,
    );
  }
  const limit = m.contextLimit.value;
  const fits = contextFit(m.contextLimit, inTok, outTok);
  if (fits === false)
    notes.push(`a request of ${inTok + outTok} tokens exceeds the ${limit}-token context limit`);
  if (m.priceChange) {
    notes.push(
      `rates change on ${m.priceChange.effective}: input ${m.priceChange.input.value}, output ${m.priceChange.output.value} ${PER_M}`,
    );
  }
  if (m.batch)
    notes.push(
      `Batch API rates not applied (input ${m.batch.input.value}, output ${m.batch.output.value})`,
    );
  if (m.offPeak) notes.push('off-peak discount not applied');
  return {
    ...base,
    lines,
    monthly: {
      amount,
      currency: CURRENCY,
      partial: unknowns.length > 0 && amount != null,
      unknowns,
    },
    fits,
    notes,
  };
}

// ---------------------------------------------------------------- open-model endpoints
const SRC = endpointsFile.sources;
const PROVIDERS = new Map(endpointsFile.providers.map((p) => [p.id, p]));

function sourced(value, key, extra = {}) {
  const s = SRC[key];
  return {
    value: value ?? null,
    ...(extra.unit ? { unit: extra.unit } : {}),
    source: s?.url ?? null,
    checked: s?.checked ?? null,
    status: value == null ? 'unknown' : (extra.status ?? 'sourced'),
    ...(extra.note ? { note: extra.note } : {}),
  };
}

function retentionOf(e) {
  const policy = PROVIDERS.get(e.provider)?.policy;
  if (policy) {
    const s = SRC[policy.src];
    return {
      zeroRetention: policy.zeroRetention,
      noTraining: policy.noTraining,
      noTrainingStatus: policy.noTrainingStatus,
      summary: policy.summary,
      source: s.url,
      checked: s.checked,
      status: 'sourced',
      note: policy.noTrainingNote,
    };
  }
  const viaRouter = e.via.includes('hf-router') && !e.via.includes('direct');
  const s = SRC['hf-security'];
  return {
    zeroRetention: null,
    noTraining: null,
    summary: viaRouter
      ? 'Through the Hugging Face router: HF does not store request or response bodies or train on them; the serving provider’s own policy also applies and was not checked'
      : 'not published on the provider pages that were fetched',
    source: viaRouter ? s.url : null,
    checked: viaRouter ? s.checked : null,
    status: 'unknown',
  };
}

// Upstream repo identity: the Hugging Face id, trimmed and lower-cased. An endpoint belongs to a
// catalog model when its upstream repo is the model's repo, whatever catalog id the snapshot
// recorded (a model added to the catalog later still finds its endpoints).
const repoKey = (id) => (id == null ? null : String(id).trim().toLowerCase());
const CATALOG_BY_REPO = new Map(catalogFile.models.map((m) => [repoKey(m.repo), m.id]));
const catalogIdOf = (model) => model.catalogId ?? CATALOG_BY_REPO.get(repoKey(model.hfId)) ?? null;

function matchesModel(e, id) {
  const q = repoKey(id);
  const cat = catalogIdOf(e.model);
  return (
    e.model.openModelId === id ||
    (cat != null && cat === id) ||
    repoKey(e.model.hfId) === q ||
    e.model.openModelId.toLowerCase() === q
  );
}

/** Serverless endpoints serving one open model, cheapest output price first. */
export function endpointsFor({ openModelId, quantization } = {}) {
  const quant = quantization ? String(quantization).toLowerCase() : null;
  return endpointsFile.endpoints
    .filter((e) => matchesModel(e, openModelId))
    .filter((e) => !quant || (e.quantization ?? '').toLowerCase() === quant)
    .map((e) => {
      const p = PROVIDERS.get(e.provider);
      const priceExtra = { unit: PER_M, status: e.priceStatus, note: e.priceNote };
      const price = SRC[e.src.price];
      return {
        endpointId: e.id,
        provider: e.provider,
        providerName: p?.name ?? e.provider,
        model: { ...e.model, catalogId: catalogIdOf(e.model) },
        variant: e.variant,
        flags: [...e.flags],
        via: [...e.via],
        price: {
          in: e.in,
          out: e.out,
          cachedIn: e.cachedIn,
          unit: PER_M,
          source: price.url,
          checked: price.checked,
          status: e.in == null || e.out == null ? 'unknown' : e.priceStatus,
          note: e.priceNote,
        },
        priceFacts: {
          in: sourced(e.in, e.src.price, priceExtra),
          cachedIn: sourced(e.cachedIn, e.src.price, priceExtra),
          out: sourced(e.out, e.src.price, priceExtra),
        },
        variants: e.variants.map((v) => ({
          ...v,
          unit: PER_M,
          source: price.url,
          checked: price.checked,
          status: 'sourced',
        })),
        // Number formats are written in capitals (FP4, BF16, MXFP4), as their specs write them.
        quantization: sourced(e.quantization?.toUpperCase() ?? null, e.src.quantization, {
          note: e.quantization ? 'as reported by the Hugging Face router' : undefined,
        }),
        contextLimit: sourced(e.contextLimit, e.src.context, {
          unit: 'tokens',
          note: e.contextNote,
        }),
        retention: retentionOf(e),
        measured: e.measured && {
          ttftMs: e.measured.ttftMs,
          tps: e.measured.tps,
          source: SRC.hf.url,
          checked: SRC.hf.checked,
          label: 'measured by the Hugging Face router',
        },
        claimed:
          e.claimedTps == null
            ? null
            : {
                tps: e.claimedTps,
                source: SRC[e.src.claimed].url,
                checked: SRC[e.src.claimed].checked,
                label: 'claimed by the provider',
              },
        hfRouterPrice: e.hfRouterPrice && {
          ...e.hfRouterPrice,
          source: SRC.hf.url,
          checked: SRC.hf.checked,
        },
        start: { url: SRC[e.src.start].url, kind: 'official' },
        affiliate: null,
      };
    })
    .sort(
      (a, b) =>
        byCostThenName(
          (x) => x.price.out,
          (x) => x.providerName,
        )(a, b) ||
        (a.price.in ?? Infinity) - (b.price.in ?? Infinity) ||
        a.endpointId.localeCompare(b.endpointId),
    );
}

/** Open models that have at least one endpoint, with their catalog id when the catalog has them. */
export function openModels() {
  return endpointsFile.models.map((m) => ({ ...m, catalogId: catalogIdOf(m) }));
}

// ---------------------------------------------------------------- GPU rentals
// rentals.json holds hand-checked rows and compact United Compute rows (`via: 'unitedcompute'`,
// CC BY 4.0), expanded here to one shape.
const RENTAL_ROWS = rentalsFile.rentals.map((r) => (r.via === 'unitedcompute' ? ucExpand(r) : r));
const GPU_TABLE = rentalsFile.gpus.map((g) => ({ ...g, re: new RegExp(g.pattern) }));
const RENTAL_PROVIDERS = new Map(rentalsFile.providers.map((p) => [p.id, p]));

function gpuKey(gpu) {
  const q = String(gpu ?? '').trim();
  const exact = GPU_TABLE.find((g) => g.gpu === q || g.catalogHardware.includes(q));
  if (exact) return exact.gpu;
  const lower = q.toLowerCase();
  return GPU_TABLE.find((g) => g.re.test(lower))?.gpu ?? null;
}

/** Distinct rented GPUs with offers, for sizing a rental to a model's memory. */
export function rentalGpus() {
  return GPU_TABLE.map(({ gpu, label, vramGb, catalogHardware }) => ({
    gpu,
    label,
    vramGb,
    catalogHardware: [...catalogHardware],
  }));
}

/**
 * Rental offers for `count` GPUs of one kind. Billing follows the provider's unit: a per-instance
 * price (or a per-GPU price sold only in multi-GPU instances) bills whole instances, so idle GPUs
 * are paid for. Reserved capacity bills every hour of the month. Storage and data transfer are
 * never included, so every total is partial with those named. Rows read through United Compute
 * carry `via: 'unitedcompute'`, its `credit`, `checkedAt` (its check time), `cloudType` and `stock`.
 * commitment: 'on_demand' | 'spot' | 'reserved' | 'flex' | 'serverless' | 'any'.
 */
export function rentalsFor({
  gpu,
  count = 1,
  hoursPerMonth = HOURS_PER_MONTH,
  commitment = 'on_demand',
} = {}) {
  const key = gpuKey(gpu);
  if (!key) return [];
  const want = Math.max(1, Math.ceil(finite(count) ?? 1));
  const hours = Math.max(0, finite(hoursPerMonth) ?? HOURS_PER_MONTH);
  return RENTAL_ROWS.filter(
    (r) => r.gpu === key && (commitment === 'any' || r.commitment === commitment),
  )
    .map((r) => {
      const p = RENTAL_PROVIDERS.get(r.provider);
      const needed = Math.max(want, r.minGpus);
      const units = Math.ceil(needed / r.gpusPerUnit);
      const billedGpus = units * r.gpusPerUnit;
      const continuous = r.commitment === 'reserved';
      const billedHours = continuous ? HOURS_PER_MONTH : hours;
      const unknowns = ['storage', 'data transfer (egress)', ...(r.unknowns ?? [])];
      const amount = r.instanceHour == null ? null : cents(units * r.instanceHour * billedHours);
      const basis = [
        `${units} × ${r.gpusPerUnit === 1 ? 'GPU' : `${r.gpusPerUnit}-GPU instance`} × ${usd(r.instanceHour ?? 0)}/h × ${billedHours} h`,
        continuous ? 'reserved capacity bills every hour' : null,
        billedGpus > want
          ? `${billedGpus - want} GPU${billedGpus - want === 1 ? '' : 's'} idle but billed`
          : null,
        'before tax',
      ]
        .filter(Boolean)
        .join(', ');
      const viaUc = r.via === 'unitedcompute';
      const fact = (value, unit, derived) => ({
        value,
        ...(unit ? { unit } : {}),
        source: r.source,
        checked: r.checked,
        status: value == null ? 'unknown' : 'sourced',
        ...(derived || viaUc
          ? { note: [derived, viaUc ? UC.credit : null].filter(Boolean).join('; ') }
          : {}),
      });
      return {
        id: r.id,
        provider: r.provider,
        providerName: p?.name ?? r.provider,
        sku: r.sku,
        gpu: r.gpu,
        gpuLabel: r.gpuLabel,
        vramGb: r.vramGb,
        gpus: billedGpus,
        units,
        gpusPerUnit: fact(
          r.gpusPerUnit,
          'GPUs',
          r.status?.gpusPerUnit === 'inferred' ? 'GPU count inferred' : null,
        ),
        billing: r.billing,
        commitment: r.commitment,
        term: r.term,
        perGpuHour: fact(
          r.perGpuHour,
          'USD per GPU-hour',
          r.derived === 'perGpuHour' ? 'instance price / GPUs per instance' : null,
        ),
        instanceHour: fact(
          r.instanceHour,
          'USD per instance-hour',
          r.derived === 'instanceHour' ? `${r.gpusPerUnit} × per-GPU price` : null,
        ),
        monthly: { amount, currency: CURRENCY, basis, partial: amount != null, unknowns },
        region: fact(r.region, null, null),
        terms: [p?.billing, ...(r.notes ?? [])].filter(Boolean).join('; '),
        source: r.source,
        checked: r.checked,
        checkedAt: r.checkedAt ?? null,
        via: r.via ?? null,
        credit: viaUc ? UC.credit : null,
        cloudType: r.cloudType ?? null,
        stock: r.stock ?? null,
        start: { url: p?.pricingUrl ?? r.source, kind: 'official' },
        affiliate: null,
      };
    })
    .sort(
      byCostThenName(
        (r) => r.monthly.amount,
        (r) => `${r.providerName} ${r.id}`,
      ),
    );
}

// ---------------------------------------------------------------- teams and evidence
/** Requirement keys accepted by teamPlansFor / complianceFor, in display order. */
export const REQUIREMENTS = Object.freeze([...teamAdminFile.requirements]);
const REQUIREMENT_LABEL = {
  sso: 'single sign-on',
  scim: 'automatic user provisioning (SCIM)',
  audit_logs: 'audit logs',
  retention_controls: 'retention controls',
  residency_us: 'data kept in the US',
  residency_eu: 'data kept in the EU',
  baa: 'a signed health-data agreement (BAA)',
  no_training: 'no training on your data by default',
  dpa: 'a data processing agreement',
  fedramp_moderate: 'FedRAMP Moderate or higher',
};
const ADMIN_LABEL = {
  sso: 'Single sign-on',
  scim: 'User provisioning (SCIM)',
  admin_console: 'Admin console',
  audit_logs: 'Audit logs',
  retention_controls: 'Retention controls',
  residency: 'Data residency',
  // The fact's value says yes or no to this label ("yes — no training on business data"), so
  // the label is the protection itself: "Training on your data: Yes" read as the opposite.
  no_training: 'Not used to train models',
  dpa: 'Data processing agreement',
  baa: 'Business associate agreement (HIPAA)',
  fedramp: 'FedRAMP',
  certifications: 'Certifications',
};
// The evidence each data class asks for; CLASS_HARD are the ones that exclude a team plan even
// when the user did not name them (HHS: a service that receives PHI needs a BAA).
const CLASS_REQUIREMENTS = {
  health: ['baa', 'audit_logs', 'retention_controls', 'no_training'],
  legal: ['no_training', 'retention_controls'],
  public_sector: ['fedramp_moderate', 'residency_us'],
  eu_personal: ['dpa', 'residency_eu'],
  student: ['no_training', 'retention_controls'],
  none: [],
};
const CLASS_HARD = { health: ['baa'] };

/** Requirements a data class makes hard even when the user did not name them (health: BAA). */
export const impliedRequirements = (dataClass) => [...(CLASS_HARD[dataClass] ?? [])];
const CHECKLIST_BY_CLASS = new Map(checklistsFile.domains.map((d) => [d.dataClass, d]));
const TEAM_BY_PLAN = new Map(teamAdminFile.plans.flatMap((t) => t.planIds.map((id) => [id, t])));
const COMPLIANCE_BY_SUBJECT = new Map(
  complianceFile.providers.flatMap((c) => [c.id, ...c.subjects].map((id) => [id, c])),
);
const OUTCOME_WORD = { no: 'not offered', not_confirmed: 'not confirmed' };

const listOf = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const knownRequirements = (v) => [...new Set(listOf(v))].filter((r) => REQUIREMENT_LABEL[r]);
const factRow = (key, label, f) => ({
  key,
  label,
  value: f.value,
  source: f.source,
  checked: f.checked,
  status: f.status,
  ...(f.note ? { note: f.note } : {}),
});

const UNPUBLISHED = { value: null, source: null, checked: null, status: 'unknown' };

// One row per requirement for a fact set and its outcomes (plan-level overrides win). A
// requirement with no fact in the set (e.g. SSO for an API) is an unknown, never a 'no'.
function requirementRows(facts, meets, override = {}) {
  return REQUIREMENTS.map((key) => {
    const m = override[key] ?? meets[key];
    const f = facts[m.fact] ?? UNPUBLISHED;
    return {
      ...factRow(key, REQUIREMENT_LABEL[key], f),
      outcome: m.outcome,
      ...(m.note ? { note: m.note } : f.note ? { note: f.note } : {}),
    };
  });
}

function evidenceFor(rows, dataClass, extra = []) {
  const keys = [...new Set([...(CLASS_REQUIREMENTS[dataClass] ?? []), ...extra])];
  const outcome = new Map(rows.map((r) => [r.key, r.outcome]));
  return {
    met: keys.filter((k) => outcome.get(k) === 'yes'),
    missing: keys.filter((k) => outcome.get(k) !== 'yes'),
    checklistIds: (CHECKLIST_BY_CLASS.get(dataClass)?.questions ?? []).map((q) => q.id),
  };
}

function seatRulesFor(plan, team) {
  if (plan.seats) {
    const { min, max, source, checked, status, note } = plan.seats;
    return { min, max, source, checked, status, ...(note ? { note } : {}) };
  }
  const n = (f) => (typeof f.value === 'number' ? f.value : null);
  const { min, max } = team.seats;
  return {
    min: n(min),
    max: n(max),
    source: min.source,
    checked: min.checked,
    status: n(min) == null && n(max) == null ? 'unknown' : min.status,
    note: [typeof min.value === 'string' ? min.value : null, min.note].filter(Boolean).join('; '),
  };
}

/**
 * Team and enterprise assistant plans (those with workspace admin records) for `seats` people,
 * with admin facts, requirement outcomes and seat rules. A requirement the vendor states is not
 * offered ('no') or a seat rule the team breaks excludes the plan with its reason; an unclear one
 * ('not_confirmed') lists it apart. `dataClass` adds its evidence list and, for health data, the
 * BAA as a requirement. Seats are licences; `peak` (people at the same moment) never changes the
 * licence cost and is only echoed for the separate load row. Ordered like plansFor, except that
 * within an eligibility the plans stating more of the data class's evidence come first.
 */
export function teamPlansFor({
  market = PRICED_MARKET,
  seats = 1,
  peak,
  requirements,
  dataClass,
  needs,
  spendPreference = 'any',
  dataBoundary = 'any',
  plans = plansFile.plans,
} = {}) {
  const seatCount = Math.max(1, Math.ceil(finite(seats) ?? 1));
  const peakCount = finite(peak) == null ? null : Math.max(0, Math.ceil(peak));
  const asked = knownRequirements(requirements);
  const implied = (CLASS_HARD[dataClass] ?? []).filter((r) => !asked.includes(r));
  const wanted = [...asked, ...implied];
  const needList = needListOf(needs);
  const team = plans.filter((p) => TEAM_BY_PLAN.has(p.id));
  const priced = new Map(plansFor({ market, seats: seatCount, plans: team }).map((p) => [p.id, p]));
  const out = team.map((plan) => {
    const t = TEAM_BY_PLAN.get(plan.id);
    const p = priced.get(plan.id);
    const rows = requirementRows(t.admin, t.meets, t.byPlan?.[plan.id]);
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const seatRules = seatRulesFor(plan, t);
    const hard = [];
    const soft = [];
    const notes = [];
    if (seatRules.max != null && seatCount > seatRules.max)
      hard.push(`up to ${seatRules.max} seats`);
    if (seatRules.min != null && seatCount < seatRules.min)
      hard.push(`needs at least ${seatRules.min} seats`);
    for (const key of wanted) {
      const r = byKey.get(key);
      if (r.outcome === 'yes') continue;
      const reason = `${REQUIREMENT_LABEL[key]}: ${OUTCOME_WORD[r.outcome]}`;
      (r.outcome === 'no' ? hard : soft).push(reason);
    }
    if (plan.scope === 'education') soft.push('requires an eligible school or university');
    // The request's own checks, as for a personal plan: privacy boundary, free-only, the task.
    privacyCheck(plan, dataBoundary, hard, soft, notes);
    const free = spendCheck(plan, p.price, spendPreference, hard, soft);
    const coverage = coverageChecks(plan, needList, soft);
    if (!free && !p.price)
      notes.push(
        p.monthlyCost.unknowns?.includes('price for your market')
          ? 'price for your market not checked'
          : plan.salesLed
            ? 'price on request from sales'
            : priceGapWords(plan.price?.status),
      );
    const eligibility = hard.length ? 'excluded' : soft.length ? 'not_confirmed' : 'eligible';
    const amount = p.monthlyCost.amount;
    const costWord = amount == null ? 'cost unknown' : `${usd(amount)}/month`;
    const perSeat = p.price?.perSeat ? p.price.value : null;
    return {
      ...p,
      needs: coverage,
      eligible: eligibility === 'eligible',
      eligibility,
      why: hard[0] ?? soft[0] ?? costWord,
      reasons: [...hard, ...soft, ...notes],
      teamAdminId: t.id,
      seatRules,
      license: {
        seats: seatCount,
        billedSeats: p.billedUnits,
        perSeat,
        monthly: amount,
        currency: CURRENCY,
        source: p.price?.source ?? null,
        checked: p.price?.checked ?? null,
        partial: amount == null || p.monthlyCost.partial,
        unknowns: [...p.monthlyCost.unknowns],
        peak: peakCount,
        note:
          peakCount != null && peakCount > seatCount
            ? 'more people at once than seats: everyone who uses it needs a seat'
            : 'billed per seat; how many people use it at the same moment does not change it',
      },
      admin: Object.entries(t.admin).map(([key, f]) => factRow(key, ADMIN_LABEL[key], f)),
      meets: Object.fromEntries(rows.map((r) => [r.key, r.outcome])),
      requirements: (wanted.length ? wanted : REQUIREMENTS).map((key) => ({
        ...byKey.get(key),
        implied: implied.includes(key),
      })),
      evidence: evidenceFor(rows, dataClass, wanted),
    };
  });
  const cost = byCostThenName(
    (p) => p.monthlyCost.amount,
    (p) => p.title,
  );
  // Within an eligibility, plans that state more of the data class's evidence come first (EU
  // personal data: those with EU residency and a DPA), then by cost; it never excludes a plan.
  return out.sort(
    (a, b) =>
      ELIGIBILITY_ORDER[a.eligibility] - ELIGIBILITY_ORDER[b.eligibility] ||
      (a.eligibility === 'eligible' && b.eligibility === 'eligible'
        ? b.evidence.met.length - a.evidence.met.length
        : 0) ||
      cost(a, b),
  );
}

/**
 * Evidence for one subject: a plan id (plans.json), an API vendor id (api.json), an open-model
 * provider id (endpoints.json) or a compliance record id. `kind` ('plan' | 'api' | 'endpoint' |
 * 'rental') disambiguates ids shared with GPU rental clouds; rental clouds have no records, so
 * every requirement stays missing. `missing` lists the data class's requirements (plus any
 * `requirements`) whose outcome is not 'yes'; `checklistIds` are the buyer questions to ask.
 */
export function complianceFor({ subjectId, dataClass, requirements, kind } = {}) {
  const id = String(subjectId ?? '');
  const extra = knownRequirements(requirements);
  const team = kind == null || kind === 'plan' ? TEAM_BY_PLAN.get(id) : null;
  const record =
    !team && kind !== 'plan' && kind !== 'rental' ? COMPLIANCE_BY_SUBJECT.get(id) : null;
  let subject = null;
  let facts = [];
  let rows = REQUIREMENTS.map((key) => ({ key, outcome: 'not_confirmed' }));
  if (team) {
    const plan = plansFile.plans.find((p) => p.id === id);
    subject = { id, kind: 'plan', title: plan?.title ?? team.title, record: team.id };
    facts = Object.entries(team.admin).map(([key, f]) => factRow(key, ADMIN_LABEL[key], f));
    rows = requirementRows(team.admin, team.meets, team.byPlan?.[id]);
  } else if (record) {
    subject = {
      id,
      kind: record.id === id ? 'service' : (kind ?? 'service'),
      title: `${record.provider} — ${record.service}`,
      record: record.id,
    };
    facts = Object.entries(record.facts).map(([key, f]) => factRow(key, ADMIN_LABEL[key], f));
    rows = requirementRows(record.facts, record.meets);
  }
  const { met, missing, checklistIds } = evidenceFor(rows, dataClass, extra);
  return {
    subject,
    facts,
    meets: Object.fromEntries(rows.map((r) => [r.key, r.outcome])),
    requirements: subject ? rows.map((r) => ({ ...r })) : [],
    met,
    missing,
    checklistIds,
    trustCenter: (team ?? record)?.trustCenter ? { ...(team ?? record).trustCenter } : null,
  };
}

// ---------------------------------------------------------------- on-prem hardware
const FIT_ORDER = { fits: 0, not_confirmed: 1, excluded: 2 };

/**
 * Every on-prem system with its fit for one node: at least `gpusNeeded` accelerators and
 * `memoryGb` accelerator memory, within `budget` (USD), `rackUnitsMax` and `powerKwMax`.
 * A published value that breaks a limit excludes the system; an unpublished one (quote-required
 * price, unknown power or rack units) leaves it 'not_confirmed'. Price is null for quotes, never 0.
 */
export function onpremFor({ gpusNeeded, memoryGb, budget, rackUnitsMax, powerKwMax } = {}) {
  const need = {
    gpus: finite(gpusNeeded),
    memory: finite(memoryGb),
    budget: finite(budget),
    rack: finite(rackUnitsMax),
    power: finite(powerKwMax),
  };
  return onpremFile.systems
    .map((s) => {
      const hard = [];
      const soft = [];
      const check = (limit, value, over, unknown, breaks) => {
        if (limit == null) return;
        if (value == null) soft.push(unknown);
        else if (over(value, limit)) hard.push(breaks(value, limit));
      };
      const gpus = s.gpus.value;
      const memory = s.memoryGb.value;
      const price = s.price.value;
      const rack = s.rackUnits.value;
      const kw = s.powerKw.max;
      const lt = (v, l) => v < l;
      const gt = (v, l) => v > l;
      check(
        need.gpus,
        gpus,
        lt,
        'GPU count not published',
        (v, l) => `${v} GPU${v === 1 ? '' : 's'}; ${l} needed`,
      );
      check(
        need.memory,
        memory,
        lt,
        'accelerator memory not published',
        (v, l) => `${v} GB memory; ${l} GB needed`,
      );
      check(
        need.budget,
        price,
        gt,
        s.price.quote ? 'quote required' : priceGapWords(s.price?.status),
        (v, l) => `${usd(v)}, over the ${usd(l)} budget`,
      );
      check(
        need.rack,
        rack,
        gt,
        'rack units not published or not rack-mounted',
        (v, l) => `${v}U; ${l}U available`,
      );
      check(
        need.power,
        kw,
        gt,
        'power draw not published',
        (v, l) => `up to ${v} kW; ${l} kW available`,
      );
      const fit = hard.length ? 'excluded' : soft.length ? 'not_confirmed' : 'fits';
      return {
        id: s.id,
        title: s.title,
        vendor: s.vendor,
        product: s.product,
        class: s.class,
        catalogHw: s.catalogHw,
        gpus,
        memoryGb: memory,
        memoryKind: s.memoryKind,
        gpusFact: { ...s.gpus },
        memoryGbFact: { ...s.memoryGb },
        price: {
          value: price,
          currency: s.price.currency,
          quote: s.price.quote,
          from: s.price.from,
          asOf: s.price.asOf,
          source: s.price.source,
          checked: s.price.checked,
          status: s.price.status,
          ...(s.price.note ? { note: s.price.note } : {}),
        },
        powerKw: { ...s.powerKw },
        rackUnits: rack,
        formFactor: s.formFactor.value,
        cooling: s.cooling.value,
        facts: {
          memory: { ...s.memory },
          power: { ...s.power },
          rackUnits: { ...s.rackUnits },
          formFactor: { ...s.formFactor },
          cooling: { ...s.cooling },
        },
        source: s.price.source,
        start: { url: s.start, kind: 'official' },
        affiliate: null,
        fit,
        reasons: [...hard, ...soft],
      };
    })
    .sort(
      (a, b) =>
        FIT_ORDER[a.fit] - FIT_ORDER[b.fit] ||
        byCostThenName(
          (s) => s.price.value,
          (s) => s.title,
        )(a, b),
    );
}

// ---------------------------------------------------------------- facility power
const ELECTRICITY = facilityFile.electricity;
const STATE_ROWS = new Map(ELECTRICITY.rows.map((r) => [r.code, r]));
const TARIFFS = ['residential', 'commercial', 'industrial'];
const DEFAULT_PUE = facilityFile.pue.value;
const COLO_REF = facilityFile.colocation.marketReference;
const COLO_DATASETS = [
  {
    label: `${coloFile.sources.wattandrack.name}: published colocation retail prices (${coloFile.sources.wattandrack.licence})`,
    url: coloFile.sources.wattandrack.url,
    checked: coloFile.sources.wattandrack.updated,
    status: 'sourced',
    note: coloFile.sources.wattandrack.credit,
  },
  {
    label: `${coloFile.sources.coloprice.name}: colocation price index, ${coloFile.sources.coloprice.period} (${coloFile.sources.coloprice.licence})`,
    url: coloFile.sources.coloprice.url,
    checked: coloFile.sources.coloprice.updated,
    status: 'sourced',
    note: coloFile.sources.coloprice.credit,
  },
];

/**
 * The colocation line for `code` and `kw` from colocation data shaped like offers/colo.json (the
 * snapshot, or the same shape fetched live): the published per-kW ranges (retail operator rate
 * cards; the wholesale benchmark), the fitting range × kW as `amountRange`, and the CBRE market
 * reference kept as `rate`. Amount stays null: a range is not a quote. A state with no published
 * rate keeps only the reference, with status 'reference'.
 */
export function coloLine({ state, itKw } = {}, colo = coloFile) {
  const r = coloRange(colo, { state, itKw });
  const code = r.state;
  const kw = finite(itKw) != null && itKw >= 0 ? itKw : null;
  const area = code === 'US' ? 'the US' : (STATE_ROWS.get(code)?.area ?? code);
  const fit = r.tier === 'wholesale' ? r.wholesale : r.tier === 'retail' ? r.retail : null;
  const notes = [
    r.retail
      ? `retail: ${r.retail.cards} operator rate card${r.retail.cards === 1 ? '' : 's'} (${r.retail.operators.join(', ')})${r.retail.kwMax != null ? ` for racks of ${r.retail.kwMin}–${r.retail.kwMax} kW` : ''}; list prices, power included unless metered`
      : `retail: no published rate card with a stated kW for ${area}`,
    r.wholesale
      ? `wholesale: ${r.wholesale.markets.join(', ')}, a broker benchmark for 250–500 kW (via Coloprice, from CBRE), not an offer`
      : `wholesale: no published benchmark for ${area}`,
    r.tier && !fit
      ? `no published ${r.tier} rate for ${area} at ${kw} kW: the fee stays unknown`
      : null,
    r.tier === 'retail' && fit?.kwMax != null && kw > fit.kwMax
      ? `${kw} kW is above the largest published rack (${fit.kwMax} kW): expect a quote`
      : null,
  ].filter(Boolean);
  return {
    key: 'colo',
    label: r.known
      ? `Colocation: published rates for ${area}, a range, not a quote`
      : `Colocation: no published rate for ${area}; market reference, not a price (${COLO_REF.citation})`,
    quantity: kw,
    unit: 'kW',
    rate: COLO_REF.value,
    rateUnit: COLO_REF.unit,
    amount: null,
    amountRange: r.amountRange,
    tier: r.tier,
    retail: r.retail,
    wholesale: r.wholesale,
    reference: { ...COLO_REF },
    source: COLO_REF.source,
    checked: COLO_REF.checked,
    status: r.known ? 'range' : 'reference',
    note: notes.join('; '),
    snapshot: colo.snapshot ?? null,
    credit: [...(colo.credit ?? [])],
    sources: r.known ? COLO_DATASETS.map((s) => ({ ...s })) : [],
  };
}

/**
 * Monthly facility energy for `itKw` of IT load: itKw × PUE × hours × the EIA average price for
 * `state` (a state code or 'US') and `tariff`. Lines split IT energy and the PUE overhead; with
 * `colo`, a colocation line is added (coloLine: published per-kW ranges for the state and the CBRE
 * reference; amount null, a range is not a quote) and the colocation fee is a named unknown.
 * Demand charges, network and the room's equipment are always unknowns, so a known amount is a
 * partial subtotal. Unknown state, tariff, load or PUE: amount null.
 */
export function facilityCost({ state, tariff, itKw, hoursPerMonth, pue, colo = false } = {}) {
  const code = String(state ?? 'US')
    .trim()
    .toUpperCase();
  const row = STATE_ROWS.get(code) ?? null;
  const tariffKey = tariff == null ? 'commercial' : TARIFFS.includes(tariff) ? tariff : null;
  const centsPerKwh = row && tariffKey ? row[tariffKey] : null;
  const rate = centsPerKwh == null ? null : Math.round(centsPerKwh * 1e4) / 1e6;
  const kw = finite(itKw) != null && itKw >= 0 ? itKw : null;
  const p = pue == null ? DEFAULT_PUE : finite(pue) != null && pue >= 1 ? pue : null;
  const hours =
    hoursPerMonth == null
      ? HOURS_PER_MONTH
      : finite(hoursPerMonth) != null && hoursPerMonth >= 0
        ? hoursPerMonth
        : null;
  const unknowns = [];
  if (!row) unknowns.push(`electricity price for ${code || 'your state'}`);
  if (!tariffKey) unknowns.push('tariff (residential, commercial or industrial)');
  if (kw == null) unknowns.push('IT power draw (kW)');
  if (p == null) unknowns.push('PUE (1.0 or more)');
  if (hours == null) unknowns.push('hours per month');
  const energyLine = (key, label, kwh) => ({
    key,
    label,
    quantity: kwh == null ? null : Math.round(kwh * 10) / 10,
    unit: 'kWh',
    rate,
    rateUnit: 'USD per kWh',
    amount: kwh == null || rate == null ? null : cents(kwh * rate),
    source: ELECTRICITY.source,
    checked: ELECTRICITY.checked,
    status: kwh == null || rate == null ? 'unknown' : 'sourced',
  });
  const known = kw != null && hours != null;
  const lines = [
    energyLine('it', 'IT equipment energy', known ? kw * hours : null),
    energyLine(
      'overhead',
      'Cooling and power losses (PUE overhead)',
      known && p != null ? kw * (p - 1) * hours : null,
    ),
  ];
  const coloRef = colo ? coloLine({ state: code, itKw: kw ?? undefined }) : null;
  if (coloRef) lines.push(coloRef);
  const [it, overhead] = lines;
  const amount =
    it.amount == null || overhead.amount == null ? null : cents(it.amount + overhead.amount);
  // The colocation fee stays out of the sum (a range is not a quote); its published range is
  // named where it is left out, so cash over years that adds the range is not a surprise (QA 64).
  const range = coloRef?.amountRange;
  const rangeWords = range
    ? `published rates $${Math.round(range.low).toLocaleString('en-US')}–$${Math.round(range.high).toLocaleString('en-US')} a month; `
    : '';
  unknowns.push(
    'demand charges and time-of-use rates',
    'network and bandwidth',
    colo
      ? `colocation space and power fee (${rangeWords}quote required)`
      : 'room power and cooling equipment',
  );
  const tariffLabel = tariffKey ?? String(tariff);
  const assumptions = [
    {
      key: 'pue',
      label:
        pue == null
          ? `PUE ${DEFAULT_PUE}: industry average (${facilityFile.pue.citation})`
          : `PUE ${pue}: your value`,
      value: p,
      source: pue == null ? facilityFile.pue.source : null,
      checked: pue == null ? facilityFile.pue.checked : null,
      status: p == null ? 'unknown' : pue == null ? 'sourced' : 'user',
      editable: true,
      note: facilityFile.pue.note,
    },
    {
      key: 'tariff',
      label:
        tariffKey === 'residential'
          ? 'residential average price: for a home, never a business facility'
          : `${tariffLabel} average price, not your tariff`,
      value: tariffKey,
      source: null,
      checked: null,
      status: tariffKey == null ? 'unknown' : tariff == null ? 'assumed' : 'user',
      editable: true,
    },
    {
      key: 'price',
      label: `${row?.area ?? code} ${tariffLabel} average, ${ELECTRICITY.month} (${ELECTRICITY.citation})`,
      value: centsPerKwh,
      unit: ELECTRICITY.unit,
      source: ELECTRICITY.source,
      checked: ELECTRICITY.checked,
      status: centsPerKwh == null ? 'unknown' : 'sourced',
      editable: false,
      note: [
        ...ELECTRICITY.caveats,
        colo
          ? 'assumes the colocation contract meters power at this average price; many bundle power into a per-kW fee instead'
          : null,
      ]
        .filter(Boolean)
        .join('; '),
    },
    {
      key: 'hours',
      label: `${hours ?? '?'} hours per month`,
      value: hours,
      unit: 'hours per month',
      source: null,
      checked: null,
      status: hours == null ? 'unknown' : hoursPerMonth == null ? 'assumed' : 'user',
      editable: true,
    },
  ];
  return {
    state: code,
    tariff: tariffKey,
    monthly: { amount, currency: CURRENCY, partial: amount != null, unknowns },
    lines,
    assumptions,
  };
}

/** Electricity areas for a state picker: the US average first, then states and DC by name. */
export function facilityStates() {
  return [
    { code: 'US', area: 'US average' },
    ...ELECTRICITY.rows
      .filter((r) => r.code !== 'US')
      .map((r) => ({ code: r.code, area: r.area }))
      .sort((a, b) => a.area.localeCompare(b.area)),
  ];
}

// ---------------------------------------------------------------- unit economics
// Cost per million output tokens on every route at the stated use, the requests per day where
// owning or renting beats a reference API, and cash over 1/3/5 years. Every input is a fact row
// (value, unit, source, checked, status, editable); an unknown input leaves the result unknown,
// or a known subtotal with the unknown named, never 0.
const PER_M_OUT = 'USD per 1M output tokens';
const DAYS = 30;

/**
 * Defaults the economics assume when the speaker said nothing: the hardware written off evenly
 * over `lifeYears` with no resale value (an assumption, editable), periods for cash over time.
 */
export const ECONOMICS_DEFAULTS = Object.freeze({
  lifeYears: 3,
  lifeNote:
    'assumed: straight-line write-off with no resale value; change it to your own depreciation period',
  years: Object.freeze([1, 3, 5]),
  days: DAYS,
});

const input = (key, label, value, extra = {}) => ({
  key,
  label,
  value: value ?? null,
  unit: extra.unit ?? null,
  source: extra.source ?? null,
  checked: extra.checked ?? null,
  status: value == null ? 'unknown' : (extra.status ?? 'sourced'),
  editable: Boolean(extra.editable),
  ...(extra.note ? { note: extra.note } : {}),
});
const mul = (...xs) => (xs.some((x) => x == null) ? null : xs.reduce((a, b) => a * b, 1));

/** Output tokens a month at the stated requests per day and output tokens per request. */
export function outputTokensPerMonth({ requestsPerDay, outputTokens, days = DAYS } = {}) {
  return mul(finite(requestsPerDay), finite(outputTokens), finite(days));
}

/**
 * Cost of one request at list rates: input (uncached and cached at their rates) plus output,
 * unrounded (a cent-rounded line would hide sub-cent requests). null when a rate or the request
 * shape is unknown; `unknowns` names which.
 */
export function requestCost({
  inputRate,
  outputRate,
  cachedInputRate,
  cachedShare = 0,
  inputTokens,
  outputTokens,
} = {}) {
  const share = Math.min(1, Math.max(0, finite(cachedShare) ?? 0));
  const inTok = finite(inputTokens);
  const outTok = finite(outputTokens);
  const inR = finite(inputRate);
  const outR = finite(outputRate);
  const cR = share > 0 ? finite(cachedInputRate) : 0;
  const unknowns = [
    inTok == null && 'input tokens per request',
    outTok == null && 'output tokens per request',
    inR == null && 'input rate',
    outR == null && 'output rate',
    cR == null && 'cached input rate',
  ].filter(Boolean);
  if (unknowns.length) return { amount: null, currency: CURRENCY, unknowns };
  return {
    amount: (inTok * (1 - share) * inR + inTok * share * cR + outTok * outR) / 1e6,
    currency: CURRENCY,
    unknowns: [],
  };
}

/**
 * List rates of an API model (api.json) as rate facts, or null for an unknown id. With the
 * request's `inputTokens`, a prompt past the model's long-context threshold gets the long-context
 * rates, as apiQuote does.
 */
export function apiRates(modelId, inputTokens = null) {
  const m = findApiModel(modelId);
  if (!m) return null;
  const lc = m.longContext;
  const inTok = finite(inputTokens);
  const long = isLongContext(lc, inTok);
  const rates = long ? lc : m.rates;
  return {
    id: m.id,
    name: m.name,
    input: { ...rates.input, unit: PER_M },
    output: { ...rates.output, unit: PER_M },
    cachedInput: { ...rates.cachedInput, unit: PER_M },
  };
}

/**
 * Cost per million output tokens. `kind`:
 * - 'usage' (a model API or provider endpoint): the list output rate, and per million output
 *   tokens with the input each request sends (needs the request shape);
 * - 'rental': the hours billed × the hourly rate ÷ the tokens served in them;
 * - 'owned': the hardware written off over `lifeYears` + electricity (+ colocation, a range) a
 *   month ÷ the tokens served that month;
 * - 'plan': n/a, a flat price per seat with usage limits, not a price per token.
 * Tokens served: the stated demand (output tokens a month) when known, at most what the machine
 * produces in the billed or powered hours (`tokensPerSecond` × hours); else that full capacity,
 * said so. `atFullUse` is the cost at full use of those hours.
 */
export function costPerMtok(x = {}) {
  const kind = x.kind;
  const base = {
    kind,
    applies: kind !== 'plan',
    reason: null,
    amount: null,
    low: null,
    high: null,
    currency: CURRENCY,
    unit: PER_M_OUT,
    partial: false,
    unknowns: [],
    basis: null,
    listOutput: null,
    atFullUse: null,
    utilisation: null,
    overCapacity: false,
    tokensPerMonth: null,
    capacityTokensPerMonth: null,
    inputs: [],
  };
  if (kind === 'plan')
    return {
      ...base,
      reason: 'a flat price per seat; the plan sets usage limits, not a price per token',
    };
  if (kind === 'usage') {
    const rate = (f) => (f && typeof f === 'object' ? finite(f.value) : finite(f));
    const out = rate(x.outputRate);
    const req = requestCost({
      inputRate: rate(x.inputRate),
      outputRate: out,
      cachedInputRate: rate(x.cachedInputRate),
      cachedShare: x.cachedShare,
      inputTokens: x.inputTokens,
      outputTokens: x.outputTokens,
    });
    const outTok = finite(x.outputTokens);
    const src = (f) => (f && typeof f === 'object' ? f : {});
    return {
      ...base,
      listOutput: out,
      amount: req.amount == null || !outTok ? null : (req.amount / outTok) * 1e6,
      unknowns: req.unknowns,
      basis:
        req.amount == null
          ? 'list output rate; the input each request sends is not counted until the request size is known'
          : 'list rates: output, plus the input each request sends, per million output tokens',
      inputs: [
        input('inputRate', 'input rate', rate(x.inputRate), { ...src(x.inputRate), unit: PER_M }),
        input('outputRate', 'output rate', out, { ...src(x.outputRate), unit: PER_M }),
        input('inputTokens', 'input tokens per request', finite(x.inputTokens), {
          status: 'user',
          editable: true,
        }),
        input('outputTokens', 'output tokens per request', outTok, {
          status: 'user',
          editable: true,
        }),
      ],
    };
  }
  const tps = finite(x.tokensPerSecond);
  const hours = finite(x.hoursPerMonth);
  const demand = outputTokensPerMonth(x);
  const capacity = mul(tps, 3600, hours);
  const served =
    demand != null && capacity != null ? Math.min(demand, capacity) : (capacity ?? null);
  const unknowns = [
    tps == null && 'throughput (output tokens per second)',
    hours == null && 'hours a month',
  ].filter(Boolean);
  const tokenInputs = [
    input('tokensPerSecond', 'output tokens per second, all sessions', tps, {
      unit: 'tokens/s',
      status: x.tokensPerSecondStatus ?? 'estimated',
      ...(x.tokensPerSecondNote ? { note: x.tokensPerSecondNote } : {}),
    }),
    input('hoursPerMonth', 'hours a month', hours, {
      unit: 'h',
      status: x.hoursStatus ?? 'user',
      editable: true,
      ...(x.hoursNote ? { note: x.hoursNote } : {}),
    }),
  ];
  let monthly = null;
  let low = null;
  let high = null;
  let inputs = tokenInputs;
  let basis;
  if (kind === 'rental') {
    const rate = finite(x.hourly);
    if (rate == null) unknowns.push('hourly rate');
    monthly = mul(rate, hours);
    unknowns.push(...(x.unknowns ?? []));
    inputs = [
      input('hourly', 'rental per hour, the whole machine', rate, {
        unit: 'USD per hour',
        source: x.hourlySource,
        checked: x.hourlyChecked,
      }),
      ...tokenInputs,
    ];
    basis = 'hourly rate × hours billed ÷ tokens served';
  } else {
    const capex = finite(x.capex);
    const life = finite(x.lifeYears) ?? ECONOMICS_DEFAULTS.lifeYears;
    const energy = finite(x.energyMonthly);
    const colo = x.coloMonthly ?? null;
    if (capex == null && !x.owned) unknowns.push(x.capexUnknown ?? 'hardware price');
    // Unknown hours already name themselves; electricity is unknown only for another reason
    // (QA 65: the price and the draw are shown).
    if (energy == null && hours != null) unknowns.push('electricity');
    unknowns.push(...(x.unknowns ?? []));
    const writeOff = x.owned ? 0 : capex == null ? null : capex / (life * 12);
    const known = [writeOff, energy].filter((v) => v != null);
    monthly = known.length ? known.reduce((a, b) => a + b, 0) : null;
    // A published colocation range: the figure is its low end, `low`–`high` the band.
    if (monthly != null && colo && finite(colo.low) != null && finite(colo.high) != null) {
      low = monthly + colo.low;
      high = monthly + colo.high;
      monthly = low;
    } else if (x.colo && monthly != null) unknowns.push('colocation fee');
    inputs = [
      input(
        'capex',
        x.owned ? 'hardware (already owned, not counted)' : 'hardware price',
        x.owned ? 0 : capex,
        {
          unit: 'USD',
          source: x.capexSource,
          checked: x.capexChecked,
          status: x.owned ? 'user' : x.capexStatus,
          editable: true,
        },
      ),
      input('lifeYears', 'written off over', life, {
        unit: 'years',
        status: x.lifeYears == null ? 'assumed' : 'user',
        editable: true,
        note: ECONOMICS_DEFAULTS.lifeNote,
      }),
      input('energyMonthly', 'electricity a month', energy, {
        unit: 'USD',
        status: energy == null ? 'unknown' : 'derived',
        ...(x.energyNote ? { note: x.energyNote } : {}),
      }),
      ...(x.colo
        ? [
            input('coloMonthly', 'colocation a month (published range)', colo && finite(colo.low), {
              unit: 'USD',
              status: colo ? 'range' : 'unknown',
              editable: true,
              note: colo ? `${usd(colo.low)}–${usd(colo.high)} a month, not a quote` : undefined,
            }),
          ]
        : []),
      ...tokenInputs,
    ];
    basis = x.owned
      ? 'electricity ÷ tokens served (the hardware is already owned)'
      : `hardware over ${life} years + electricity${x.colo ? ' + colocation' : ''} ÷ tokens served`;
  }
  const perM = (v) => (v == null || !served ? null : (v / served) * 1e6);
  const partial = unknowns.length > 0;
  return {
    ...base,
    amount: perM(monthly),
    low: perM(low),
    high: perM(high),
    partial: partial && monthly != null && served != null,
    unknowns,
    basis:
      demand == null
        ? `${basis}, at full use of the hours (requests per day not stated)`
        : `${basis}, at your requests`,
    atFullUse: capacity ? (monthly == null ? null : (monthly / capacity) * 1e6) : null,
    utilisation: demand != null && capacity ? Math.min(1, demand / capacity) : null,
    overCapacity: demand != null && capacity != null && demand > capacity,
    monthly,
    tokensPerMonth: served,
    capacityTokensPerMonth: capacity,
    inputs,
  };
}

/**
 * Requests a day where a fixed monthly cost (owning or renting for the stated hours) beats paying
 * an API per request: fixed ÷ (days × API cost per request). Above `capacityRequestsPerDay` the
 * machine cannot keep up (more machines would change the fixed cost), so `within` says whether the
 * break-even is reachable. `series` is the chart: monthly cost of each at `points` request rates
 * from 0 to a ceiling past the break-even and the stated use; the fixed line ends at capacity.
 * `fixedLow`/`fixedHigh` give a band when the fixed cost is a range (colocation).
 */
export function breakEven({
  fixedMonthly,
  fixedLow = null,
  fixedHigh = null,
  apiPerRequest,
  capacityRequestsPerDay = null,
  requestsPerDay = null,
  days = DAYS,
  points = 24,
  unknowns = [],
} = {}) {
  const fixed = finite(fixedMonthly);
  const per = finite(apiPerRequest);
  const cap = finite(capacityRequestsPerDay);
  const missing = [
    ...unknowns,
    fixed == null && 'fixed monthly cost',
    per == null && 'API cost per request',
  ].filter(Boolean);
  const at = (f) => (f == null || per == null || per <= 0 ? null : f / (days * per));
  const r = at(fixed);
  const out = {
    requestsPerDay: r,
    low: at(finite(fixedLow)),
    high: at(finite(fixedHigh)),
    capacityRequestsPerDay: cap,
    within: r == null || cap == null ? null : r <= cap,
    stated: finite(requestsPerDay),
    statedBeats:
      r == null || finite(requestsPerDay) == null
        ? null
        : finite(requestsPerDay) >= r && (cap == null || finite(requestsPerDay) <= cap),
    partial: missing.length > 0 && r != null,
    unknowns: missing,
    series: [],
  };
  if (r == null) return out;
  const top = Math.max(r * 2, finite(requestsPerDay) ?? 0, Math.min(cap ?? 0, r * 4)) || 1;
  for (let i = 0; i <= points; i += 1) {
    const q = (top * i) / points;
    out.series.push({
      requestsPerDay: q,
      api: q * days * per,
      fixed: cap != null && q > cap ? null : fixed,
      ...(finite(fixedLow) != null ? { fixedLow, fixedHigh } : {}),
    });
  }
  return out;
}

/**
 * Cash over each period in `years`: owning = hardware up front + (electricity + colocation) each
 * month; renting and the API = their monthly cost × months. A part that is unknown is named and
 * the rest is a known subtotal; a range (colocation) gives low and high. Never discounted.
 */
export function ownershipCost({
  years = ECONOMICS_DEFAULTS.years,
  capex,
  owned = false,
  energyMonthly,
  coloMonthly = null,
  colo = false,
  ownUnknowns = [],
  // What makes electricity unknown, in words ('hours a month' when only the hours are missing).
  energyUnknown = 'electricity',
  rentMonthly,
  rentUnknowns = [],
  apiMonthly,
  apiUnknowns = [],
} = {}) {
  const cx = owned ? 0 : finite(capex);
  const energy = finite(energyMonthly);
  const lo = coloMonthly ? finite(coloMonthly.low) : null;
  const hi = coloMonthly ? finite(coloMonthly.high) : null;
  const ownMissing = [
    cx == null && 'hardware price',
    energy == null && energyUnknown,
    colo && lo == null && 'colocation fee',
    ...ownUnknowns,
    'resale value',
    'support contracts and spare parts',
    'staff time',
  ].filter(Boolean);
  const total = (monthly, unknowns, n, upfront = 0) => {
    const m = finite(monthly);
    return {
      amount: m == null && !upfront ? null : cents((upfront ?? 0) + (m ?? 0) * n),
      partial: unknowns.length > 0 && (m != null || Boolean(upfront)),
      unknowns: m == null && !unknowns.length ? ['monthly cost'] : [...unknowns],
    };
  };
  const dollars = (v) =>
    `$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return years.map((y) => {
    const n = y * 12;
    const known = cx != null || energy != null;
    const base = (cx ?? 0) + (energy ?? 0) * n;
    return {
      years: y,
      own: {
        amount: known ? cents(base + (lo != null ? lo * n : 0)) : null,
        low: known && lo != null ? cents(base + lo * n) : null,
        high: known && hi != null ? cents(base + hi * n) : null,
        partial: known,
        unknowns: ownMissing,
        // What the sum holds beyond hardware and electricity, said where it is shown (QA 64).
        note:
          lo != null
            ? `includes colocation at published rates, ${dollars(lo)}${hi != null && hi !== lo ? `–${dollars(hi)}` : ''} a month (a range, not a quote)`
            : null,
      },
      rent: total(rentMonthly, rentUnknowns, n),
      api: total(apiMonthly, apiUnknowns, n),
    };
  });
}

/**
 * The economics of one candidate (the routes contract's shortlist items) at the stated use:
 * { perMtok, breakEven, tco, reference }. `ctx`: { scenario (requestsPerDay, inputTokens,
 * outputTokens, cachedShare, hoursPerMonth), reference (an API candidate: its id and rates, the
 * break-even and TCO's API column), rental and rentalSessions (a rental candidate and the
 * sessions it is sized for: the TCO's rent column, used only at the candidate's own size),
 * state, tariff, lifeYears, years }. Throughput: `cand.throughput.tokensPerSecond` (all
 * sessions), else a sized server's load at the peak, else the speed fact (one stream, said so).
 * Pure; unknowns stay named.
 */
export function economicsFor(cand, ctx = {}) {
  if (!cand) return null;
  const s = ctx.scenario ?? {};
  const shape = {
    requestsPerDay: s.requestsPerDay,
    inputTokens: s.inputTokens,
    outputTokens: s.outputTokens,
    cachedShare: s.cachedShare ?? 0,
  };
  const factOf = (c, key) => (c?.facts ?? []).find((f) => f.key === key) ?? null;
  const ratesOf = (c) => {
    if (!c) return null;
    if (c.kind === 'api') {
      const r = apiRates(c.id, s.inputTokens);
      return r && { input: r.input, output: r.output, cachedInput: r.cachedInput };
    }
    if (c.kind === 'endpoint')
      return {
        input: factOf(c, 'inputRate'),
        output: factOf(c, 'outputRate'),
        cachedInput: factOf(c, 'cachedInputRate'),
      };
    return null;
  };
  const ref = ctx.reference ?? null;
  const refRates = ratesOf(ref);
  const refReq = refRates
    ? requestCost({
        inputRate: refRates.input?.value,
        outputRate: refRates.output?.value,
        cachedInputRate: refRates.cachedInput?.value,
        ...shape,
      })
    : { amount: null, unknowns: ['reference API'] };
  const reference = ref
    ? {
        key: ref.key ?? null,
        id: ref.id ?? null,
        title: ref.title ?? null,
        perRequest: refReq.amount,
        perMtok: costPerMtok({
          kind: 'usage',
          inputRate: refRates?.input,
          outputRate: refRates?.output,
          cachedInputRate: refRates?.cachedInput,
          ...shape,
        }),
      }
    : null;
  const apiMonthly =
    refReq.amount != null && finite(s.requestsPerDay) != null
      ? refReq.amount * s.requestsPerDay * DAYS
      : null;
  const apiUnknowns = [
    ...refReq.unknowns,
    finite(s.requestsPerDay) == null && 'requests per day',
  ].filter(Boolean);

  const kind = cand.kind;
  if (kind === 'plan')
    return { perMtok: costPerMtok({ kind: 'plan' }), breakEven: null, tco: null, reference };
  if (kind === 'api' || kind === 'endpoint') {
    const r = ratesOf(cand);
    return {
      perMtok: costPerMtok({
        kind: 'usage',
        inputRate: r?.input,
        outputRate: r?.output,
        cachedInputRate: r?.cachedInput,
        ...shape,
      }),
      breakEven: null,
      tco: null,
      reference,
    };
  }

  // Throughput: all sessions together when the route gives it; for a sized server, the speed per
  // session at the peak × the sessions served; else one stream (said so).
  const tpsFact = factOf(cand, 'tps');
  const at = cand.load?.atTarget ?? null;
  const servedStreams =
    at && finite(at.tps) != null && finite(at.peakStreams) != null
      ? Math.min(at.peakStreams, finite(at.capacityStreams) ?? at.peakStreams)
      : null;
  const tp =
    cand.throughput ??
    (servedStreams
      ? {
          tokensPerSecond: at.tps * servedStreams,
          streams: servedStreams,
          status: 'estimated',
          note: `${servedStreams} sessions at once × ~${Math.round(at.tps * 10) / 10} tok/s each at the peak`,
        }
      : null);
  const tokensPerSecond = finite(tp?.tokensPerSecond) ?? finite(tpsFact?.value);
  const tpsNote = tp
    ? (tp.note ?? (tp.streams != null ? `${tp.streams} sessions at once` : null))
    : tpsFact
      ? 'one stream at a time; serving several at once yields more tokens per hour'
      : null;
  const tpsStatus = tp?.status ?? tpsFact?.status ?? 'estimated';
  // Sessions this option is sized for: a rental counts for cash over time only at the same size.
  const sessions = finite(tp?.streams) ?? finite(cand.load?.peakStreams) ?? 1;
  const rentalLike = kind === 'rental';
  const facility = cand.facility ?? null;
  const owned = cand.route === 'own_server';
  const statedHours = finite(s.hoursPerMonth);
  // Servers run around the clock unless told otherwise; a machine at home runs the stated hours.
  const hours =
    statedHours ??
    (kind === 'system' || owned || rentalLike ? HOURS_PER_MONTH : finite(ctx.hoursPerMonth));
  const hoursStatus = statedHours != null ? 'user' : hours != null ? 'assumed' : 'unknown';
  const hoursNote = statedHours == null && hours != null ? 'assumed on all month (730 h)' : null;
  const common = {
    ...shape,
    tokensPerSecond,
    tokensPerSecondStatus: tpsStatus,
    tokensPerSecondNote: tpsNote,
    hoursPerMonth: hours,
    hoursStatus,
    hoursNote,
  };
  const capacityRequestsPerDay =
    tokensPerSecond != null && hours != null && finite(s.outputTokens)
      ? (tokensPerSecond * 3600 * hours) / DAYS / s.outputTokens
      : null;
  const years = ctx.years ?? ECONOMICS_DEFAULTS.years;

  if (rentalLike) {
    const hourly = finite(cand.hourly?.amount);
    const perMtok = costPerMtok({
      kind: 'rental',
      hourly,
      hourlySource: cand.hourly?.source,
      hourlyChecked: cand.hourly?.checked,
      unknowns: cand.monthlyCost?.unknowns ?? [],
      ...common,
    });
    return {
      perMtok,
      breakEven: breakEven({
        fixedMonthly: perMtok.monthly,
        apiPerRequest: refReq.amount,
        capacityRequestsPerDay,
        requestsPerDay: s.requestsPerDay,
        unknowns: refReq.amount == null ? refReq.unknowns : [],
      }),
      tco: {
        years: ownershipCost({
          years,
          capex: null,
          rentMonthly: perMtok.monthly,
          rentUnknowns: cand.monthlyCost?.unknowns ?? [],
          apiMonthly,
          apiUnknowns,
        }).map(({ years: y, rent, api }) => ({ years: y, own: null, rent, api })),
        inputs: perMtok.inputs,
      },
      reference,
    };
  }

  // Owned or bought: hardware, electricity at the facility's tariff (else the local power draw
  // at the stated tariff), colocation for servers to buy.
  const up = cand.upfront ?? null;
  const capex = owned ? 0 : finite(up?.amount);
  const itKw = finite(facility?.itKw) ?? finite(cand.powerKw?.value ?? cand.powerKw);
  let energy = null;
  let energyNote = null;
  let price = null;
  if (facility?.lines) {
    const it = facility.lines.find((l) => l.key === 'it');
    const rate = it?.rate ?? null;
    const pue = facility.pue ?? facility.assumptions?.find((a) => a.key === 'pue')?.value ?? null;
    energy = mul(itKw, pue, hours, rate);
    price = rate;
    energyNote = `${itKw ?? '?'} kW × PUE ${pue ?? '?'} × $${rate ?? '?'}/kWh × ${hours ?? '?'} h`;
  } else if (itKw != null) {
    const f = facilityCost({
      state: ctx.state ?? 'US',
      tariff: ctx.tariff ?? 'residential',
      itKw,
      hoursPerMonth: hours ?? undefined,
      pue: 1,
    });
    price = f.lines[0].rate;
    energy = hours == null ? null : f.monthly.amount;
    energyNote = `${itKw} kW × $${price ?? '?'}/kWh (${f.state} ${f.tariff} average) × ${hours ?? '?'} h; no data-centre overhead at home`;
  }
  const colo = kind === 'system';
  const coloLineOf = facility?.lines?.find((l) => l.key === 'colo') ?? null;
  const coloMonthly = coloLineOf?.amountRange
    ? { low: coloLineOf.amountRange.low, high: coloLineOf.amountRange.high }
    : null;
  const capexUnknown = up?.quote ? 'hardware price (quote required)' : 'hardware price';
  // The facility's own unknowns (demand charges, network…); a colocation fee the published range
  // stands in for is not also unknown.
  const facilityUnknowns = (facility?.monthly?.unknowns ?? []).filter(
    (u) => !(coloMonthly && /colocation/i.test(u)),
  );
  const perMtok = costPerMtok({
    kind: 'owned',
    owned,
    capex,
    capexUnknown,
    capexSource: up?.sources?.[0]?.url ?? null,
    capexChecked: up?.sources?.[0]?.checked ?? null,
    capexStatus: up?.sources?.[0]?.status ?? 'sourced',
    lifeYears: ctx.lifeYears,
    energyMonthly: energy,
    energyNote,
    colo,
    coloMonthly,
    ...common,
    unknowns: facilityUnknowns,
  });
  const life = finite(ctx.lifeYears) ?? ECONOMICS_DEFAULTS.lifeYears;
  const writeOff = owned ? 0 : capex == null ? null : capex / (life * 12);
  // Fixed a month: write-off + electricity, + colocation at the low end of its range (the high
  // end as the band's top).
  const base = writeOff == null || energy == null ? null : writeOff + energy;
  const fixed = base == null ? null : base + (coloMonthly ? coloMonthly.low : 0);
  // A rental counts only when it is sized for the same sessions (ctx.rentalSessions), at its
  // hourly rate × hours as in its own column (not its cent-rounded monthly line, QA 63).
  const rent = ctx.rental && finite(ctx.rentalSessions) === sessions ? ctx.rental : null;
  // A rental billed by the month (no hourly rate) counts at its monthly amount.
  const rentMonthly = rent
    ? (mul(finite(rent.hourly?.amount), statedHours ?? HOURS_PER_MONTH) ??
      finite(rent.monthlyCost?.amount))
    : null;
  // The price and the draw known, only the hours missing: name the hours (QA 65).
  const energyUnknown =
    hours == null && itKw != null && price != null ? 'hours a month' : 'electricity';
  return {
    perMtok,
    breakEven: breakEven({
      fixedMonthly: fixed,
      fixedLow: base != null && coloMonthly ? base + coloMonthly.low : null,
      fixedHigh: base != null && coloMonthly ? base + coloMonthly.high : null,
      apiPerRequest: refReq.amount,
      capacityRequestsPerDay,
      requestsPerDay: s.requestsPerDay,
      unknowns: [
        writeOff == null && capexUnknown,
        energy == null && energyUnknown,
        colo && !coloMonthly && 'colocation fee',
        ...facilityUnknowns,
        ...(refReq.amount == null ? refReq.unknowns : []),
      ].filter(Boolean),
    }),
    tco: {
      years: ownershipCost({
        years,
        capex,
        owned,
        energyMonthly: energy,
        energyUnknown,
        coloMonthly,
        colo,
        rentMonthly,
        rentUnknowns: rent
          ? (rent.monthlyCost?.unknowns ?? [])
          : [`a rental sized for ${sessions} ${sessions === 1 ? 'session' : 'sessions'} at once`],
        apiMonthly,
        ownUnknowns: facilityUnknowns,
        apiUnknowns,
      }),
      inputs: perMtok.inputs,
      rental: rent ? { key: rent.key ?? null, title: rent.title ?? null } : null,
      price,
    },
    reference,
  };
}

// ---------------------------------------------------------------- regulated checklists
/** Buyer evidence questions for a data class ('health' | 'legal' | 'public_sector' | 'eu_personal' | 'student'); [] for 'none'. */
export function checklistFor(dataClass) {
  const d = CHECKLIST_BY_CLASS.get(dataClass);
  if (!d) return [];
  return d.questions.map((q) => ({
    id: q.id,
    question: q.question,
    why: q.why,
    source: q.source,
    checked: q.checked,
    status: q.status,
    domain: d.id,
    domainTitle: d.title,
    ...(q.readVia ? { readVia: q.readVia } : {}),
  }));
}
