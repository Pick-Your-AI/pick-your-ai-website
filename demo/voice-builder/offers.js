// Shopping records for the routes that don't run on the user's own device: assistant app plans,
// closed-model API price sheets, open-model endpoints and GPU rentals. Pure and synchronous:
// every function reads the snapshot files in offers/ and returns new plain objects. These are
// demo-only records, not contract types. Each visible number carries its source URL, checked
// date and status ('sourced' | 'inferred' | 'unknown'); an unknown is never shown as 0 or free,
// and a monthly cost with unknown parts is a known subtotal plus named unknowns.
import plansFile from './offers/plans.json' with { type: 'json' };
import apiFile from './offers/api.json' with { type: 'json' };
import endpointsFile from './offers/endpoints.json' with { type: 'json' };
import rentalsFile from './offers/rentals.json' with { type: 'json' };

export const SNAPSHOT = Object.freeze({
  plans: plansFile.snapshot,
  api: apiFile.snapshot,
  endpoints: endpointsFile.snapshot,
  rentals: rentalsFile.snapshot,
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
    unknowns.push(plan.salesLed ? 'price not published (contact sales)' : 'price not published');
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
  const needList = (Array.isArray(needs) ? needs : needs ? [needs] : []).filter(
    (n) => NEED_KEYS[n],
  );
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
    if (spendPreference === 'free') {
      if (price && price.value > 0) hard.push('paid plan');
      else if (!price && plan.salesLed) hard.push('sales-led plan; no free tier published');
      else if (!price) soft.push('price for your market unknown');
    } else if (!price) {
      soft.push(us ? 'price on request from sales' : 'price for your market unknown');
    }
    if (plan.scope === 'education') soft.push('requires an eligible school or university');
    const coverage = needList.map((n) => needCoverage(plan, n));
    for (const c of coverage) {
      if (c.status === 'unknown') soft.push(`${c.label} not confirmed on the vendor’s pages`);
    }
    const eligibility = hard.length ? 'excluded' : soft.length ? 'not_confirmed' : 'eligible';
    const costWord =
      monthlyCost.amount == null
        ? 'cost unknown'
        : monthlyCost.amount === 0
          ? 'free'
          : `${usd(monthlyCost.amount)}/month`;
    const why = [hard[0] ?? soft[0] ?? costWord, eligibility === 'eligible' ? notes[0] : null]
      .filter(Boolean)
      .join('; ');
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
  const long =
    lc != null &&
    inTok != null &&
    (lc.compare === 'gte' ? inTok >= lc.thresholdInputTokens : inTok > lc.thresholdInputTokens);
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
      fits: null,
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
  const fits = typeof limit === 'number' ? inTok + outTok <= limit : null;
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

function matchesModel(e, id) {
  const q = String(id ?? '').toLowerCase();
  return (
    e.model.openModelId === id ||
    e.model.catalogId === id ||
    (e.model.hfId != null && e.model.hfId.toLowerCase() === q) ||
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
        model: { ...e.model },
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
        quantization: sourced(e.quantization, e.src.quantization, {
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
  return endpointsFile.models.map((m) => ({ ...m }));
}

// ---------------------------------------------------------------- GPU rentals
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
 * never included, so every total is partial with those named.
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
  return rentalsFile.rentals
    .filter((r) => r.gpu === key && (commitment === 'any' || r.commitment === commitment))
    .map((r) => {
      const p = RENTAL_PROVIDERS.get(r.provider);
      const needed = Math.max(want, r.minGpus);
      const units = Math.ceil(needed / r.gpusPerUnit);
      const billedGpus = units * r.gpusPerUnit;
      const continuous = r.commitment === 'reserved';
      const billedHours = continuous ? HOURS_PER_MONTH : hours;
      const unknowns = ['storage', 'data transfer (egress)', ...r.unknowns];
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
      const fact = (value, unit, derived) => ({
        value,
        ...(unit ? { unit } : {}),
        source: r.source,
        checked: r.checked,
        status: value == null ? 'unknown' : 'sourced',
        ...(derived ? { note: derived } : {}),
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
          r.status.gpusPerUnit === 'inferred' ? 'GPU count inferred' : null,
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
        terms: [p?.billing, ...r.notes].filter(Boolean).join('; '),
        source: r.source,
        checked: r.checked,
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
