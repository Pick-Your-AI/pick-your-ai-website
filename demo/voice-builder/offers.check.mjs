// Deterministic checks for offers.js and the offer snapshot files.
// Run: node demo/voice-builder/offers.check.mjs
import assert from 'node:assert/strict';
import {
  ECONOMICS_DEFAULTS,
  REQUIREMENTS,
  SNAPSHOT,
  apiModels,
  apiQuote,
  apiRates,
  breakEven,
  checklistFor,
  coloLine,
  complianceFor,
  contextFit,
  costPerMtok,
  economicsFor,
  endpointsFor,
  facilityCost,
  facilityStates,
  impliedRequirements,
  onpremFor,
  openModels,
  outputTokensPerMonth,
  ownershipCost,
  plansFor,
  rentalGpus,
  rentalsFor,
  requestCost,
  teamPlansFor,
} from './offers.js';
import {
  comparablePrice,
  costText,
  evidenceFor,
  factValue,
  hostPath,
  keyFacts,
  labelOf,
  licenseText,
  money,
  perMtokText,
  plainValue,
  privacyLines,
  tcoText,
  tokensText,
  upfrontText,
} from './candidate-view.js';
import plansFile from './offers/plans.json' with { type: 'json' };
import apiFile from './offers/api.json' with { type: 'json' };
import endpointsFile from './offers/endpoints.json' with { type: 'json' };
import rentalsFile from './offers/rentals.json' with { type: 'json' };
import catalogFile from './catalog.json' with { type: 'json' };
import { GPU_CLASSES, labelVramGb } from './offers/sources.js';
import teamAdminFile from './offers/team-admin.json' with { type: 'json' };
import complianceFile from './offers/compliance.json' with { type: 'json' };
import onpremFile from './offers/onprem.json' with { type: 'json' };
import facilityFile from './offers/facility.json' with { type: 'json' };
import checklistsFile from './offers/checklists.json' with { type: 'json' };
import coloFile from './offers/colo.json' with { type: 'json' };
import catalog from './catalog.json' with { type: 'json' };
import {
  UC,
  coloFromSources,
  coloRange,
  freshnessLabel,
  isFractional,
  regionWord,
  rentalFreshness,
  ucRows,
} from './offers/sources.js';

const checks = [];
const check = (name, fn) => checks.push([name, fn]);
const close = (a, b) => Math.abs(a - b) < 0.006;
const byId = (list, id) => list.find((x) => x.id === id);

// A synthetic plan record (same shape as offers/plans.json) for cases the snapshot lacks.
function fixturePlan(id, { trainingDefault, optOut, price = 10 }) {
  const src = 'https://example.invalid/fixture';
  const f = (value) => ({
    value,
    source: src,
    checked: '2026-12-02',
    status: value == null ? 'unknown' : 'sourced',
  });
  return {
    id,
    vendor: 'Fixture',
    product: 'Fixture',
    plan: id,
    title: `Fixture ${id}`,
    scope: 'personal',
    salesLed: false,
    price: { ...f(price), currency: 'USD', period: 'month', perSeat: false, annualOnly: false },
    priceRegion: 'US',
    billing: [],
    seats: null,
    aiSeats: null,
    extraUnknowns: [],
    entitlements: [
      {
        key: 'chat',
        label: 'Chat assistant',
        value: 'yes',
        source: src,
        checked: '2026-12-02',
        status: 'sourced',
      },
    ],
    limits: [],
    privacy: {
      trainingDefault: f(trainingDefault),
      optOut: f(optOut),
      retention: f(null),
      businessNoTraining: f(null),
      source: src,
      checked: '2026-12-02',
    },
    policies: [],
    platforms: [],
    start: { url: src, kind: 'official' },
    affiliate: null,
  };
}

// ---------------------------------------------------------------- snapshot files
check('every file has a snapshot header and rights note', () => {
  for (const file of [
    plansFile,
    apiFile,
    endpointsFile,
    rentalsFile,
    teamAdminFile,
    complianceFile,
    onpremFile,
    facilityFile,
    checklistsFile,
    coloFile,
  ]) {
    assert.match(file.snapshot, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(file.market, 'US');
    assert.ok(file.rights.length > 20);
  }
  assert.deepEqual(Object.keys(SNAPSHOT).sort(), [
    'api',
    'checklists',
    'colo',
    'compliance',
    'endpoints',
    'facility',
    'onprem',
    'plans',
    'rentals',
    'teamAdmin',
  ]);
});

check('rights: Vast.ai only through United Compute, no OpenRouter-derived sources', () => {
  for (const r of rentalsFile.rentals) {
    assert.ok(r.provider !== 'vast' || r.via === 'unitedcompute', r.id);
    assert.doesNotMatch(String(r.source ?? ''), /vast\.ai/, r.id);
  }
  assert.ok(rentalsFile.providers.every((p) => p.id !== 'vast' || p.via === 'unitedcompute'));
  assert.match(rentalsFile.rights, /United Compute’s CC BY 4\.0 licence/);
  const endpointText = JSON.stringify({
    sources: endpointsFile.sources,
    providers: endpointsFile.providers,
    endpoints: endpointsFile.endpoints,
  });
  assert.doesNotMatch(endpointText, /openrouter/i);
  assert.ok(endpointsFile.excluded.some((x) => /OpenRouter/.test(x.name)));
  assert.ok(rentalsFile.excluded.some((x) => /Vast\.ai/.test(x.name)));
});

check('every stored endpoint field resolves to a source with a checked date', () => {
  for (const e of endpointsFile.endpoints) {
    for (const key of Object.values(e.src)) {
      const s = endpointsFile.sources[key];
      assert.ok(s?.url && /^\d{4}-\d{2}-\d{2}$/.test(s.checked), `${e.id} → ${key}`);
    }
  }
  for (const r of rentalsFile.rentals)
    assert.ok(
      r.via === 'unitedcompute'
        ? r.ucGpu && r.provider && /^\d{4}-\d{2}-\d{2}T/.test(r.checkedAt)
        : r.source && r.checked,
      r.id,
    );
});

check('every plan record source has url and checked', () => {
  for (const p of plansFile.plans) {
    for (const s of p.sources) assert.ok(s.url && s.checked, p.id);
  }
});

// ---------------------------------------------------------------- visible fields carry source + date
function walkFacts(obj, path, visit) {
  if (Array.isArray(obj)) return obj.forEach((x, i) => walkFacts(x, `${path}[${i}]`, visit));
  if (!obj || typeof obj !== 'object') return;
  if ('value' in obj && 'status' in obj) visit(obj, path);
  for (const [k, v] of Object.entries(obj)) walkFacts(v, `${path}.${k}`, visit);
}
function assertFact(f, path) {
  assert.ok(['sourced', 'inferred', 'unknown'].includes(f.status), `${path} status ${f.status}`);
  if (f.status === 'unknown') {
    assert.equal(f.value, null, `${path}: unknown must not carry a value`);
  } else {
    assert.notEqual(f.value, null, `${path}: ${f.status} value is null`);
    assert.ok(typeof f.source === 'string' && f.source.startsWith('http'), `${path}: no source`);
    assert.match(String(f.checked), /^\d{4}-\d{2}-\d{2}$/, `${path}: no checked date`);
  }
}

check('plansFor: every visible fact has source and checked', () => {
  const all = plansFor({ needs: ['writing', 'documents', 'coding'], seats: 3 });
  assert.equal(all.length, plansFile.plans.length);
  for (const p of all) {
    walkFacts(p, p.id, assertFact);
    if (p.price) assert.ok(p.price.source && p.price.checked, `${p.id} price`);
    for (const l of p.limits) assert.ok(l.source && l.checked, `${p.id} limit`);
    for (const n of p.needs) if (n.status !== 'unknown') assert.ok(n.source && n.checked);
    assert.ok(p.start.url.startsWith('https://') && p.start.kind === 'official');
    assert.equal(p.affiliate, null);
  }
});

check('apiModels / apiQuote: every visible fact and line has source and checked', () => {
  for (const m of apiModels({ includeOlder: true })) {
    walkFacts(m, m.id, assertFact);
    const q = apiQuote({
      modelId: m.id,
      requestsPerDay: 10,
      inputTokens: 1000,
      outputTokens: 100,
      cachedShare: 0.2,
    });
    for (const l of q.lines) {
      assert.ok(l.source && l.checked, `${m.id} ${l.label}`);
      if (l.amount == null) assert.equal(l.status, 'unknown');
    }
  }
});

check(
  'endpointsFor: every endpoint shows price/quantization/context with source and checked',
  () => {
    let n = 0;
    for (const m of openModels()) {
      for (const e of endpointsFor({ openModelId: m.openModelId })) {
        n += 1;
        walkFacts(e, e.endpointId, assertFact);
        assert.ok(e.price.source && e.price.checked, e.endpointId);
        if (e.measured) assert.ok(e.measured.source && e.measured.checked);
        if (e.claimed) assert.ok(e.claimed.source && e.claimed.checked);
        if (e.retention.status !== 'unknown') assert.ok(e.retention.source && e.retention.checked);
        assert.equal(e.affiliate, null);
      }
    }
    assert.equal(n, endpointsFile.endpoints.length);
  },
);

check('rentalsFor: every rental fact has source and checked', () => {
  let n = 0;
  for (const g of rentalGpus()) {
    for (const r of rentalsFor({ gpu: g.gpu, commitment: 'any' })) {
      n += 1;
      walkFacts(r, r.id, assertFact);
      assert.ok(r.source && r.checked);
    }
  }
  assert.equal(n, rentalsFile.rentals.length);
});

// ---------------------------------------------------------------- plan eligibility
check('free only: every eligible plan is free; paid plans excluded', () => {
  const list = plansFor({ needs: ['writing'], spendPreference: 'free' });
  const eligible = list.filter((p) => p.eligible);
  assert.ok(eligible.length >= 3, 'a shortlist needs at least 3 free plans');
  for (const p of eligible) assert.equal(p.monthlyCost.amount, 0, p.id);
  const plus = byId(list, 'chatgpt-plus');
  assert.equal(plus.eligibility, 'excluded');
  assert.match(plus.why, /paid/);
  assert.equal(byId(list, 'chatgpt-enterprise').eligibility, 'excluded');
});

check('device_only excludes every hosted plan', () => {
  const list = plansFor({ dataBoundary: 'device_only' });
  assert.ok(list.every((p) => p.eligibility === 'excluded'));
  assert.match(byId(list, 'apple-intelligence').why, /servers/);
});

check('seats: minimum, maximum, owner-only AI and per-seat cost', () => {
  const one = plansFor({ seats: 1 });
  assert.equal(byId(one, 'claude-team-standard').eligibility, 'excluded');
  assert.match(byId(one, 'claude-team-standard').why, /at least 2 seats/);
  const five = plansFor({ seats: 5 });
  const biz = byId(five, 'chatgpt-business-standard');
  assert.equal(biz.monthlyCost.amount, 5 * biz.price.value);
  assert.equal(byId(five, 'm365-family').eligibility, 'excluded');
  assert.match(byId(five, 'claude-enterprise').why, /at least 20 seats/);
  assert.equal(
    byId(five, 'chatgpt-plus').monthlyCost.amount,
    5 * 20,
    'one personal subscription each',
  );
  const many = plansFor({ seats: 151 });
  assert.match(byId(many, 'claude-team-standard').why, /up to 150 seats/);
});

check('other markets: price unknown, not the US price; global free plans stay free', () => {
  const list = plansFor({ market: { id: 'DE', currency: null, unknown: true } });
  const plus = byId(list, 'chatgpt-plus');
  assert.equal(plus.price, null);
  assert.equal(plus.monthlyCost.amount, null);
  assert.ok(plus.monthlyCost.unknowns.includes('price for your market'));
  assert.notEqual(plus.eligibility, 'eligible');
  assert.equal(byId(list, 'chatgpt-free').monthlyCost.amount, 0);
});

check('have: the plan already paid leads and is marked', () => {
  const list = plansFor({ needs: ['writing'], have: ['claude-pro'] });
  assert.equal(list[0].id, 'claude-pro');
  assert.equal(list[0].have, true);
  assert.equal(list[0].monthlyCost.marginalAmount, 0);
  assert.equal(list.filter((p) => p.have).length, 1);
});

check('needs: unknown entitlement is not confirmed, never a pass', () => {
  const list = plansFor({ needs: ['documents'] });
  const claudeFree = byId(list, 'claude-free');
  assert.equal(claudeFree.eligibility, 'not_confirmed');
  assert.equal(claudeFree.needs[0].status, 'unknown');
  const chatgptFree = byId(list, 'chatgpt-free');
  assert.equal(chatgptFree.eligibility, 'eligible');
  assert.equal(chatgptFree.needs[0].status, 'sourced');
  assert.equal(byId(plansFor({ needs: ['writing'] }), 'chatgpt-free').needs[0].status, 'inferred');
});

check('tie order: equal cost sorts by title, not brand', () => {
  const free = plansFor({ spendPreference: 'free' }).filter((p) => p.eligible);
  const titles = free.map((p) => p.title);
  assert.deepEqual(
    titles,
    [...titles].sort((a, b) => a.localeCompare(b)),
  );
});

// ---------------------------------------------------------------- no-training filter
check(
  'no_training: off by default or opt-out → eligible; unknown → not confirmed; on without opt-out → excluded',
  () => {
    const list = plansFor({ dataBoundary: 'no_training' });
    const biz = byId(list, 'chatgpt-business-standard');
    assert.equal(biz.eligibility, 'eligible');
    assert.ok(biz.reasons.some((r) => /not used for training/.test(r)));
    const plus = byId(list, 'chatgpt-plus');
    assert.equal(plus.eligibility, 'eligible');
    assert.ok(plus.reasons.some((r) => /turn it off/.test(r)));
    assert.equal(byId(list, 'meta-ai-free').eligibility, 'not_confirmed');
    assert.equal(byId(list, 'apple-intelligence').eligibility, 'not_confirmed');
    assert.equal(byId(list, 'grok-business').eligibility, 'not_confirmed');
    const fixtures = [
      fixturePlan('locked', { trainingDefault: 'on', optOut: 'no' }),
      fixturePlan('unclear', { trainingDefault: null, optOut: null }),
      fixturePlan('off', { trainingDefault: 'off', optOut: 'not_applicable' }),
    ];
    const fx = plansFor({ dataBoundary: 'no_training', plans: fixtures });
    assert.deepEqual(
      fx.map((p) => [p.id, p.eligibility]),
      [
        ['off', 'eligible'],
        ['unclear', 'not_confirmed'],
        ['locked', 'excluded'],
      ],
    );
    // Without the boundary the same records stay eligible.
    assert.ok(plansFor({ plans: fixtures }).every((p) => p.eligible));
  },
);

// ---------------------------------------------------------------- unknown propagation (plans)
check('sales-led and usage-billed plans: null or partial cost with named unknowns, never 0', () => {
  const list = plansFor({ seats: 25 });
  const ent = byId(list, 'chatgpt-enterprise');
  assert.equal(ent.monthlyCost.amount, null);
  assert.ok(ent.monthlyCost.unknowns.some((u) => /contact sales/.test(u)));
  const claudeEnt = byId(list, 'claude-enterprise');
  assert.equal(claudeEnt.monthlyCost.amount, 25 * claudeEnt.price.value);
  assert.equal(claudeEnt.monthlyCost.partial, true);
  assert.ok(claudeEnt.monthlyCost.unknowns.some((u) => /API rates/.test(u)));
  const copilot = byId(list, 'm365-copilot-business');
  assert.equal(copilot.monthlyCost.partial, true);
  assert.ok(copilot.monthlyCost.unknowns.some((u) => /licence/.test(u)));
  for (const p of list) {
    if (p.price == null) assert.equal(p.monthlyCost.amount, null, p.id);
  }
});

// ---------------------------------------------------------------- API cost math
const rate = (id, key) => apiFile.models.find((m) => m.id === id).rates[key].value;

check('API: uncached/cached/output split at their own rates; batch never assumed', () => {
  const id = 'openai:gpt-6.2-sol';
  const q = apiQuote({
    modelId: id,
    requestsPerDay: 1000,
    inputTokens: 3000,
    outputTokens: 500,
    cachedShare: 0.5,
  });
  const n = 1000 * 30;
  const [unc, cac, out] = q.lines;
  assert.equal(unc.quantity, n * 1500);
  assert.equal(cac.quantity, n * 1500);
  assert.equal(out.quantity, n * 500);
  assert.ok(close(unc.amount, (n * 1500 * rate(id, 'input')) / 1e6));
  assert.ok(close(cac.amount, (n * 1500 * rate(id, 'cachedInput')) / 1e6));
  assert.ok(close(out.amount, (n * 500 * rate(id, 'output')) / 1e6));
  assert.ok(close(q.monthly.amount, unc.amount + cac.amount + out.amount));
  assert.equal(unc.rate, rate(id, 'input'), 'standard, not batch');
  assert.ok(q.notes.some((t) => /Batch API rates not applied/.test(t)));
  // Cache writes are billed separately and not modelled: the total is a known subtotal.
  assert.equal(q.monthly.partial, true);
  assert.ok(q.monthly.unknowns.some((u) => /cache write/.test(u)));
  const plain = apiQuote({
    modelId: id,
    requestsPerDay: 1000,
    inputTokens: 3000,
    outputTokens: 500,
  });
  assert.equal(plain.lines.length, 2);
  assert.equal(plain.monthly.partial, false);
  assert.deepEqual(plain.monthly.unknowns, []);
});

check('API: long-context band applies to the whole request above the threshold', () => {
  const haiku = 'anthropic:claude-haiku-5-5';
  const lc = apiFile.models.find((m) => m.id === haiku).longContext;
  const at = apiQuote({
    modelId: haiku,
    requestsPerDay: 1,
    inputTokens: lc.thresholdInputTokens,
    outputTokens: 10,
  });
  assert.equal(at.band, 'standard', '100K is not over 100K');
  const over = apiQuote({
    modelId: haiku,
    requestsPerDay: 1,
    inputTokens: lc.thresholdInputTokens + 1,
    outputTokens: 10,
  });
  assert.equal(over.band, 'long_context');
  assert.equal(over.lines[0].rate, lc.input.value);
  assert.equal(over.lines[1].rate, lc.output.value);
  const grok = apiFile.models.find((m) => m.id === 'xai:grok-4.7').longContext;
  const atGrok = apiQuote({
    modelId: 'xai:grok-4.7',
    requestsPerDay: 1,
    inputTokens: grok.thresholdInputTokens,
    outputTokens: 10,
  });
  assert.equal(atGrok.band, 'long_context', 'xAI: prompts of 200K or more');
  const big = apiQuote({
    modelId: 'xai:grok-4.7',
    requestsPerDay: 1,
    inputTokens: 600000,
    outputTokens: 10,
  });
  assert.equal(big.fits, false);
});

check('API: economics use the long-context rates for a prompt above the threshold', () => {
  const haiku = 'anthropic:claude-haiku-5-5';
  const lc = apiFile.models.find((m) => m.id === haiku).longContext;
  const above = lc.compare === 'gte' ? lc.thresholdInputTokens : lc.thresholdInputTokens + 1;
  const below = above - 1;
  const outputTokens = 500;
  const requestsPerDay = 100;
  const outputMtok = (requestsPerDay * 30 * outputTokens) / 1e6;
  const scenarioAt = (inputTokens) => ({ requestsPerDay, inputTokens, outputTokens });
  const cand = { kind: 'api', id: haiku };
  // The unit cost is the quote's monthly total over the output volume, on each side of the line.
  for (const [inputTokens, band] of [
    [above, 'long_context'],
    [below, 'standard'],
  ]) {
    const q = apiQuote({ modelId: haiku, requestsPerDay, inputTokens, outputTokens });
    assert.equal(q.band, band);
    const e = economicsFor(cand, { scenario: scenarioAt(inputTokens), reference: cand });
    assert.ok(Math.abs(e.perMtok.amount - q.monthly.amount / outputMtok) < 0.01, band);
    assert.ok(Math.abs(e.reference.perMtok.amount - q.monthly.amount / outputMtok) < 0.01, band);
  }
  const perMtokAt = (n) => economicsFor(cand, { scenario: scenarioAt(n) }).perMtok.amount;
  assert.ok(perMtokAt(above) > perMtokAt(below));
  assert.equal(apiRates(haiku, above).output.value, lc.output.value);
  assert.notEqual(apiRates(haiku, below).output.value, lc.output.value);
});

check('API: unknown rates propagate as a partial subtotal, never 0', () => {
  const small = 'mistral:mistral-small-4-0';
  assert.equal(rate(small, 'cachedInput'), null);
  const q = apiQuote({
    modelId: small,
    requestsPerDay: 100,
    inputTokens: 2000,
    outputTokens: 200,
    cachedShare: 0.3,
  });
  const cached = q.lines.find((l) => l.label === 'Cached input');
  assert.equal(cached.amount, null);
  assert.equal(cached.status, 'unknown');
  assert.ok(q.monthly.unknowns.includes('cached input rate'));
  assert.equal(q.monthly.partial, true);
  assert.ok(q.monthly.amount > 0);
  const conflict = apiQuote({
    modelId: 'cohere:command-a-plus',
    requestsPerDay: 10,
    inputTokens: 100,
    outputTokens: 10,
  });
  assert.equal(conflict.monthly.amount, null);
  assert.ok(conflict.monthly.unknowns.includes('input rate'));
  const missing = apiQuote({ modelId: 'openai:gpt-6-luna', inputTokens: 100, outputTokens: 10 });
  assert.equal(missing.monthly.amount, null);
  assert.deepEqual(missing.monthly.unknowns, ['requests per day']);
  assert.equal(apiQuote({ modelId: 'no-such-model' }), null);
});

check('API: every model has a vendor display name with its source', () => {
  for (const m of apiModels({ includeOlder: true })) {
    assert.ok(m.name && m.name !== m.modelId, `${m.id} has no display name`);
    assert.ok(m.nameSource.url.startsWith('https://') && m.nameSource.checked, m.id);
  }
  assert.equal(apiQuote({ modelId: 'amazon-nova:amazon.nova-2-lite' }).name, 'Amazon Nova 2 Lite');
  assert.equal(apiModels({}).find((m) => m.modelId === 'command-r7b').name, 'Command R7B');
});

check('API: derived Nova cache rate is shown as inferred', () => {
  const nova = apiModels({}).find((m) => m.id === 'amazon-nova:amazon.nova-2-lite');
  assert.equal(nova.cachedInput.status, 'inferred');
  assert.ok(close(nova.cachedInput.value, nova.input.value * 0.25));
});

check('apiModels: tier filter, older models hidden by default, cost-then-id order', () => {
  const flagship = apiModels({ tier: 'flagship' });
  assert.ok(flagship.length >= 6 && flagship.every((m) => m.tier === 'flagship'));
  assert.ok(apiModels({}).every((m) => m.status === 'current' || m.status === 'preview'));
  assert.ok(apiModels({ includeOlder: true }).length > apiModels({}).length);
  assert.ok(apiModels({ market: 'DE' })[0].marketNote);
});

// ---------------------------------------------------------------- endpoints
check('endpointsFor: catalog id, HF id and quantization filter', () => {
  const byCatalog = endpointsFor({ openModelId: 'gptoss120' });
  const byHf = endpointsFor({ openModelId: 'openai/gpt-oss-120b' });
  assert.ok(byCatalog.length >= 5);
  assert.deepEqual(byCatalog, byHf);
  const fp4 = endpointsFor({ openModelId: 'gptoss120', quantization: 'FP4' });
  // Number formats read in capitals (QA 46: "Fp4" → "FP4"); the filter still takes any case.
  assert.ok(fp4.length > 0 && fp4.every((e) => e.quantization.value === 'FP4'));
  const groq = byCatalog.find((e) => e.provider === 'groq');
  assert.equal(groq.claimed.label, 'claimed by the provider');
  assert.equal(groq.retention.zeroRetention, true);
  const outs = byCatalog.map((e) => e.price.out ?? Infinity);
  assert.deepEqual(
    outs,
    [...outs].sort((a, b) => a - b),
  );
  // Not-in-catalog models resolve by slug and keep their name.
  assert.ok(endpointsFor({ openModelId: 'glm-5.3' }).length > 0);
  // Provider-page policy unknown stays unknown (no OpenRouter ZDR substitute).
  const together = endpointsFor({ openModelId: 'glm-5.3' }).find(
    (e) => e.provider === 'together' && e.via.includes('direct'),
  );
  assert.equal(together.retention.status, 'unknown');
  assert.equal(together.retention.zeroRetention, null);
});

// ---------------------------------------------------------------- rentals
const rentalMath = (r) => {
  assert.equal(r.units, Math.ceil(r.gpus / r.gpusPerUnit.value));
  if (r.monthly.amount != null) {
    const hours = r.commitment === 'reserved' ? 730 : null;
    if (hours) assert.ok(close(r.monthly.amount, r.units * r.instanceHour.value * hours), r.id);
  }
};

check('rentals: per-instance billing pays for whole instances', () => {
  const list = rentalsFor({ gpu: 'H100', count: 1, hoursPerMonth: 100 });
  const eight = list.find((r) => r.billing === 'per_instance' && r.gpusPerUnit.value === 8);
  assert.equal(eight.gpus, 8);
  assert.equal(eight.units, 1);
  assert.ok(close(eight.monthly.amount, eight.instanceHour.value * 100));
  assert.match(eight.monthly.basis, /7 GPUs idle but billed/);
  const one = list.find((r) => r.gpusPerUnit.value === 1);
  assert.equal(one.gpus, 1);
  assert.ok(close(one.monthly.amount, one.instanceHour.value * 100));
  for (const r of list) rentalMath(r);
});

check('rentals: per-GPU billing scales with count; multi-GPU-only SKUs round up', () => {
  const list = rentalsFor({ gpu: 'H100 80GB', count: 3, hoursPerMonth: 100 });
  const single = list.find((r) => r.billing === 'per_gpu' && r.gpusPerUnit.value === 1);
  assert.equal(single.gpus, 3);
  assert.ok(close(single.monthly.amount, 3 * single.perGpuHour.value * 100));
  const eight = list.find((r) => r.via === 'unitedcompute' && r.gpusPerUnit.value === 8);
  assert.equal(eight.gpus, 8);
  assert.ok(close(eight.instanceHour.value, 8 * eight.perGpuHour.value));
  assert.ok(close(eight.monthly.amount, eight.instanceHour.value * 100));
  const cluster = rentalsFor({ gpu: 'H100', count: 4, commitment: 'reserved' }).find((r) =>
    /1-click/.test(r.id),
  );
  assert.ok(cluster.gpus >= 16, 'cluster minimum applies');
});

// ---------------------------------------------------------------- United Compute rows
// A United Compute offer as /api/v1/offers returns it, for fixtures.
const UPDATED = '2026-12-03T12:00:00.000Z';
const ucOffer = (over = {}) => ({
  offer_id: 'cloud|h100-sxm-80gb|default|on_demand',
  gpu_id: 'h100-sxm-80gb',
  gpu_name: 'H100 SXM',
  vendor: 'NVIDIA',
  vram_gb: 80,
  provider_id: 'cloud',
  provider_name: 'Cloud',
  provider_url: 'https://example.invalid/cloud',
  reseller: false,
  via: null,
  cloud_type: 'datacenter',
  pricing: 'on_demand',
  currency: 'USD',
  gpu_count: 1,
  price_per_hour: 2.5,
  list_price_per_hour: 2.5,
  in_stock: true,
  stock_level: 'high',
  regions: [{ id: 'US', location: 'United States', stock: 'high' }],
  checked_at: '2026-12-03T11:50:00.000Z',
  fresh: true,
  ...over,
});

check('United Compute: MIG slices and fractional GPUs never become rental rows', () => {
  const mig = ucOffer({
    offer_id: 'q|rtx-pro-6000-mig-1g-24gb|default|on_demand',
    gpu_id: 'rtx-pro-6000-mig-1g-24gb',
    gpu_name: 'RTX PRO 6000 MIG slice 24GB',
    vram_gb: 24,
  });
  // A slice listed under the whole card's id still says so in its name.
  const named = ucOffer({
    offer_id: 'q|b300-sxm-288gb|mig|on_demand',
    gpu_id: 'b300-sxm-288gb',
    gpu_name: 'B300 MIG 1g.34gb',
  });
  const half = ucOffer({ offer_id: 'q|h100-sxm-80gb|half|on_demand', gpu_count: 0.5 });
  const whole = ucOffer();
  assert.deepEqual([mig, named, half, whole].map(isFractional), [true, true, true, false]);
  const { rows, dropped } = ucRows([mig, named, half, whole], { now: UPDATED });
  assert.equal(dropped.fractional, 3);
  assert.deepEqual(
    rows.map((r) => r.id),
    ['uc:h100-80gb|cloud|datacenter|on_demand|1'],
  );
});

check('United Compute: stale, sold-out, unmapped and 16-GPU offers are excluded', () => {
  const offers = [
    ucOffer({ offer_id: 'a|h100-sxm-80gb|x|on_demand', provider_id: 'a', fresh: false }),
    // fresh by its flag, but checked more than 2 hours before the response
    ucOffer({
      offer_id: 'b|h100-sxm-80gb|x|on_demand',
      provider_id: 'b',
      checked_at: '2026-12-03T09:30:00.000Z',
    }),
    ucOffer({
      offer_id: 'c|h100-sxm-80gb|x|on_demand',
      provider_id: 'c',
      in_stock: false,
      price_per_hour: null,
    }),
    ucOffer({ offer_id: 'd|t4-16gb|x|on_demand', provider_id: 'd', gpu_id: 't4-16gb' }),
    ucOffer({ offer_id: 'e|h100-sxm-80gb|x|on_demand|16x', provider_id: 'e', gpu_count: 16 }),
    // availability not published: kept at its list price, labelled
    ucOffer({
      offer_id: 'f|a3-highgpu-1g@us-east4|x|spot',
      provider_id: 'f',
      pricing: 'spot',
      in_stock: null,
      price_per_hour: null,
      list_price_per_hour: 3.1,
    }),
    ucOffer({ offer_id: 'g|h100-sxm-80gb|x|on_demand', provider_id: 'g' }),
  ];
  const { rows, dropped } = ucRows(offers, { now: UPDATED });
  assert.deepEqual([dropped.stale, dropped.unpriced, dropped.unmapped, dropped.size], [2, 1, 1, 1]);
  assert.deepEqual(
    rows.map((r) => [r.provider, r.priceKind, r.stock, r.sku]),
    [
      ['f', 'list', 'not published', 'a3-highgpu-1g'],
      ['g', 'rentable', 'high', 'H100 SXM'],
    ],
  );
  // The snapshot holds only fresh offers: every row checked within 2 hours of United Compute's update.
  const at = Date.parse(rentalsFile.sources.unitedcompute.updatedAt);
  for (const r of rentalsFile.rentals.filter((x) => x.via === 'unitedcompute'))
    assert.ok(at - Date.parse(r.checkedAt) <= 2 * 3600e3, r.id);
});

check('United Compute: credit on the file, every row and every rental it prices', () => {
  assert.equal(UC.credit, 'Data: United Compute (unitedcompute.ai), CC BY 4.0');
  assert.equal(rentalsFile.credit, UC.credit);
  assert.equal(rentalsFile.sources.unitedcompute.licence, 'CC BY 4.0');
  let n = 0;
  for (const g of rentalGpus())
    for (const r of rentalsFor({ gpu: g.gpu, commitment: 'any' })) {
      if (r.via !== 'unitedcompute') {
        assert.equal(r.credit, null, r.id);
        continue;
      }
      n += 1;
      assert.equal(r.credit, UC.credit, r.id);
      assert.ok(r.terms.includes(UC.credit), r.id);
      assert.ok(r.perGpuHour.note.includes(UC.credit), r.id);
      assert.match(r.source, /^https:\/\/unitedcompute\.ai\/api\/v1\/offers\?/, r.id);
      assert.ok(['on_demand', 'spot'].includes(r.commitment), r.id);
      assert.ok([1, 2, 4, 8].includes(r.gpusPerUnit.value), r.id);
    }
  assert.equal(n, rentalsFile.rentals.filter((r) => r.via === 'unitedcompute').length);
});

check('freshness labels: live with the source’s time, else the snapshot date', () => {
  const tz = { timeZone: 'UTC' };
  assert.equal(
    freshnessLabel({ live: true, checkedAt: '2026-12-03T14:05:59Z', ...tz }),
    'live · checked 3 Dec 2026, 14:05 UTC',
  );
  assert.equal(
    freshnessLabel({ live: true, checkedAt: '2026-10-29' }),
    'live · source dated 29 Oct 2026',
  );
  assert.equal(freshnessLabel({ checkedAt: '2026-12-03' }), 'snapshot · 3 Dec 2026');
  assert.equal(freshnessLabel({ checkedAt: null }), 'snapshot · date unknown');
  assert.equal(freshnessLabel({ live: true, checkedAt: 'soon' }), 'live · check time unknown');
  const snap = { perGpuHour: 2.49, checked: '2026-12-03' };
  assert.deepEqual(rentalFreshness(snap, null), { live: false, text: 'snapshot · 3 Dec 2026' });
  const row = (p) => ({ perGpuHour: p, checkedAt: '2026-12-03T14:05:00Z' });
  assert.equal(
    rentalFreshness(snap, { updatedAt: '2026-12-03T14:06:00Z', row: row(2.49) }, tz).text,
    'live · checked 3 Dec 2026, 14:05 UTC',
  );
  assert.equal(
    rentalFreshness(snap, { updatedAt: '2026-12-03T14:06:00Z', row: row(2.1) }, tz).text,
    'live · checked 3 Dec 2026, 14:05 UTC: now $2.10/GPU-h (snapshot $2.49/GPU-h)',
  );
  assert.equal(
    rentalFreshness(snap, { updatedAt: '2026-12-03T14:06:00Z', row: null }, tz).text,
    'live · checked 3 Dec 2026, 14:06 UTC: not offered now',
  );
});

// ---------------------------------------------------------------- colocation ranges
// Watt & Rack and Coloprice as their JSON files return them, reduced to the fields read.
const wrFixture = {
  updated: '2026-10-29',
  rows: [
    {
      operator: 'A',
      country: 'usa',
      markets: ['Ashburn'],
      product: 'Full',
      price: 900,
      currency: 'USD',
      unit: 'per month',
      kwStated: 2,
      pricePerKw: 450,
      checkedAt: '2026-09-26',
      source: { url: 'https://example.invalid/a' },
    },
    {
      operator: 'B',
      country: 'usa',
      markets: ['Ashburn', 'Dallas'],
      product: 'Full',
      price: 1500,
      currency: 'USD',
      unit: 'per month',
      kwStated: 5,
      pricePerKw: 300,
      checkedAt: '2026-09-26',
      source: { url: 'https://example.invalid/b' },
    },
    {
      operator: 'C',
      country: 'usa',
      markets: ['Atlanta'],
      product: '1U',
      price: 99,
      currency: 'USD',
      unit: 'per month',
      kwStated: null,
      pricePerKw: null,
      checkedAt: '2026-09-26',
      source: { url: 'https://example.invalid/c' },
    },
    {
      operator: 'D',
      country: 'germany',
      markets: ['Frankfurt'],
      product: 'Per kW',
      price: 380,
      currency: 'EUR',
      unit: 'per kW per month',
      kwStated: null,
      pricePerKw: 380,
      checkedAt: '2026-09-26',
      source: { url: 'https://example.invalid/d' },
    },
    {
      operator: 'E',
      country: 'usa',
      markets: ['Toronto'],
      product: 'Full',
      price: 1000,
      currency: 'USD',
      unit: 'per month',
      kwStated: 4,
      pricePerKw: 250,
      checkedAt: '2026-09-26',
      source: { url: 'https://example.invalid/e' },
    },
  ],
};
const cpFixture = {
  updated: '2026-10-01',
  markets: [
    {
      slug: 'north-america',
      name: { en: 'North America (avg)' },
      wholesaleUsdKwMo: 196,
      source: { url: 'https://example.invalid/cbre' },
    },
    {
      slug: 'northern-virginia',
      name: { en: 'Northern Virginia' },
      wholesaleUsdKwMo: 173,
      wholesaleRange: [160, 185],
      source: { url: 'https://example.invalid/cbre' },
    },
    {
      slug: 'frankfurt',
      name: { en: 'Frankfurt' },
      wholesaleUsdKwMo: 250,
      wholesaleRange: [235, 265],
      source: { url: 'https://example.invalid/cbre' },
    },
  ],
};

check('colocation: per-kW ranges by state and load; unknown regions stay unknown', () => {
  const colo = coloFromSources(wrFixture, cpFixture);
  assert.deepEqual(
    colo.retail.map((r) => [r.operator, r.perKw, r.states]),
    [
      ['E', 250, []],
      ['B', 300, ['TX', 'VA']],
      ['A', 450, ['VA']],
    ],
  );
  assert.equal(colo.excluded.usCardsWithoutKw, 1);
  assert.deepEqual(colo.excluded.unmappedUsMarkets, ['Toronto']);
  assert.deepEqual(
    colo.wholesale.map((w) => w.market),
    ['north-america', 'northern-virginia'],
  );
  const va = coloRange(colo, { state: 'va', itKw: 10 });
  assert.deepEqual(
    [va.tier, va.retail.low, va.retail.high, va.amountRange],
    ['retail', 300, 450, { low: 3000, high: 4500 }],
  );
  assert.deepEqual([va.wholesale.low, va.wholesale.high], [160, 185]);
  const big = coloRange(colo, { state: 'VA', itKw: 300 });
  assert.deepEqual([big.tier, big.amountRange], ['wholesale', { low: 48000, high: 55500 }]);
  // TX has a retail card but no wholesale benchmark: at 300 kW the fitting range is unknown.
  const tx = coloRange(colo, { state: 'TX', itKw: 300 });
  assert.deepEqual(
    [tx.known, tx.tier, tx.wholesale, tx.amountRange],
    [true, 'wholesale', null, null],
  );
  // The national range takes every US card (also markets without a state) and the NA benchmark.
  const us = coloRange(colo, { itKw: 1 });
  assert.deepEqual([us.retail.low, us.retail.high, us.wholesale.low], [250, 450, 196]);
  for (const state of ['MT', 'ZZ', 'GA']) {
    const r = coloRange(colo, { state, itKw: 20 });
    assert.deepEqual(
      [r.known, r.retail, r.wholesale, r.amountRange],
      [false, null, null, null],
      state,
    );
    const line = coloLine({ state, itKw: 20 }, colo);
    assert.deepEqual(
      [line.status, line.amount, line.amountRange],
      ['reference', null, null],
      state,
    );
    assert.match(line.label, /no published rate/);
    assert.equal(line.rate, 196.25, 'the CBRE reference stays cited');
  }
  const unknownLoad = coloRange(colo, { state: 'VA' });
  assert.deepEqual([unknownLoad.tier, unknownLoad.amountRange], [null, null]);
});

check('colocation snapshot: sourced, credited, US-only USD per-kW cards', () => {
  assert.match(coloFile.snapshot, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(coloFile.credit, [
    'Watt & Rack (wattandrack.com), CC BY 4.0',
    'Source: Coloprice — https://coloprice.com, CC BY 4.0',
  ]);
  for (const r of coloFile.retail) {
    assert.ok(r.perKw > 0 && (r.kw > 0 || r.unit === 'per kW per month'), r.product);
    assert.match(r.source, /^https:\/\//, r.product);
    assert.match(r.checked, /^\d{4}-\d{2}-\d{2}$/, r.product);
  }
  for (const w of coloFile.wholesale) assert.match(w.source, /^https:\/\//, w.market);
  const line = coloLine({ state: 'VA', itKw: 20 });
  assert.deepEqual(line.credit, coloFile.credit);
  assert.ok(line.sources.every((s) => s.url && s.checked && s.note));
});

check('rentals: commitment variants and reserved billing every hour', () => {
  const reserved = rentalsFor({ gpu: 'H100', count: 8, hoursPerMonth: 50, commitment: 'reserved' });
  assert.ok(reserved.length > 0 && reserved.every((r) => r.commitment === 'reserved'));
  const azure1y = reserved.find(
    (r) => r.sku === 'Standard_ND96isr_H100_v5' && /1-year/.test(r.term),
  );
  assert.ok(close(azure1y.monthly.amount, azure1y.instanceHour.value * 730));
  const spot = rentalsFor({ gpu: 'H100', commitment: 'spot' });
  assert.ok(spot.length > 0 && spot.every((r) => r.commitment === 'spot'));
  const any = rentalsFor({ gpu: 'H100', commitment: 'any' });
  assert.ok(any.length > reserved.length + spot.length);
  for (const r of any) rentalMath(r);
});

check(
  'rentals: storage/egress always named; extra unknowns propagate; inferred counts marked',
  () => {
    for (const r of rentalsFor({ gpu: 'H200', commitment: 'any' })) {
      assert.equal(r.monthly.partial, true);
      assert.ok(
        r.monthly.unknowns.includes('storage') &&
          r.monthly.unknowns.includes('data transfer (egress)'),
      );
    }
    const together = rentalsFor({ gpu: 'H100' }).find(
      (r) => r.provider === 'together-gpu-clusters',
    );
    assert.ok(together.monthly.unknowns.includes('minimum cluster size'));
    const nc = rentalsFor({ gpu: 'H100 NVL' }).find((r) => r.sku === 'Standard_NC40ads_H100_v5');
    assert.match(nc.gpusPerUnit.note, /inferred/);
  },
);

check('rentals: catalog hardware ids, unknown GPUs, rentalGpus sizes', () => {
  const byCatalog = rentalsFor({ gpu: 'desktop5090', count: 2 });
  assert.ok(byCatalog.length > 0 && byCatalog.every((r) => r.gpu === 'rtx-5090-32gb'));
  assert.deepEqual(byCatalog, rentalsFor({ gpu: 'RTX 5090', count: 2 }));
  assert.deepEqual(rentalsFor({ gpu: 'TPU v9' }), []);
  const gpus = rentalGpus();
  assert.ok(gpus.find((g) => g.gpu === 'h100-80gb').vramGb === 80);
  assert.ok(gpus.find((g) => g.gpu === 'rtx-pro-6000-96gb').catalogHardware.includes('pro6000'));
  const amounts = byCatalog.map((r) => r.monthly.amount ?? Infinity);
  assert.deepEqual(
    amounts,
    [...amounts].sort((a, b) => a - b),
  );
});

// ---------------------------------------------------------------- phase 3
const FACT_STATUS = new Set(['sourced', 'inferred', 'unknown', 'vendor_states']);
function assertP3Fact(f, where) {
  assert.ok(f && 'value' in f && 'source' in f && 'checked' in f, `${where}: fact shape`);
  assert.ok(FACT_STATUS.has(f.status), `${where}: status ${f.status}`);
  if (f.value == null) assert.equal(f.status, 'unknown', `${where}: null must be unknown`);
  else assert.match(String(f.source), /^https:\/\//, `${where}: source`);
}
const teamIds = (opts) => new Map(teamPlansFor(opts).map((p) => [p.id, p]));

check('phase 3 files: counts, joins and the {value, source, checked, status} fact shape', () => {
  assert.equal(teamAdminFile.plans.length, 13);
  assert.equal(complianceFile.providers.length, 21);
  assert.equal(onpremFile.systems.length, 13);
  assert.equal(facilityFile.electricity.rows.length, 52);
  assert.equal(checklistsFile.domains.length, 5);
  assert.equal(
    checklistsFile.domains.reduce((n, d) => n + d.questions.length, 0),
    37,
  );
  const planIds = new Set(plansFile.plans.map((p) => p.id));
  const joined = teamAdminFile.plans.flatMap((t) => t.planIds);
  assert.equal(joined.length, 18);
  assert.equal(new Set(joined).size, joined.length, 'a plan joins one admin record');
  for (const id of joined) assert.ok(planIds.has(id), id);
  for (const t of teamAdminFile.plans) {
    for (const [k, f] of Object.entries(t.admin)) assertP3Fact(f, `${t.id}.${k}`);
    assert.deepEqual(Object.keys(t.meets), [...REQUIREMENTS]);
  }
  for (const c of complianceFile.providers) {
    for (const [k, f] of Object.entries(c.facts)) assertP3Fact(f, `${c.id}.${k}`);
  }
  for (const s of onpremFile.systems) {
    for (const k of ['gpus', 'memoryGb', 'memory', 'price', 'power', 'rackUnits', 'cooling'])
      assertP3Fact(s[k], `${s.id}.${k}`);
  }
  for (const r of facilityFile.electricity.rows) {
    for (const k of ['residential', 'commercial', 'industrial']) assert.ok(r[k] > 0, r.code);
  }
});

check(
  'rights: vendor_states wording, no verdicts, single Uptime/CBRE figures, ABA official link',
  () => {
    for (const rec of [
      ...teamAdminFile.plans.map((t) => t.admin),
      ...complianceFile.providers.map((c) => c.facts),
    ]) {
      if (rec.baa.value != null) assert.equal(rec.baa.status, 'vendor_states');
      if (rec.certifications.value != null) {
        assert.equal(rec.certifications.status, 'vendor_states');
        assert.match(rec.certifications.value, /^vendor states/);
      }
    }
    for (const file of [teamAdminFile, complianceFile, checklistsFile]) {
      assert.doesNotMatch(JSON.stringify(file), /\b(compliant|approved)\b/i);
    }
    const facilityText = JSON.stringify(facilityFile);
    assert.equal(facilityFile.pue.value, 1.52);
    assert.equal(facilityFile.colocation.marketReference.value, 196.25);
    assert.doesNotMatch(facilityText, /195\.94|"trend"|"related"/);
    assert.doesNotMatch(JSON.stringify(facilityFile.pue), /1\.36|1\.45/);
    for (const q of checklistsFile.domains.flatMap((d) => d.questions)) {
      assert.doesNotMatch(q.source, /web\.archive\.org/);
    }
  },
);

check('teamPlansFor: a BAA requirement excludes the Business and Team tiers', () => {
  const byId = teamIds({ seats: 12, requirements: ['baa'] });
  for (const id of [
    'chatgpt-business-standard',
    'chatgpt-business-premium',
    'claude-team-standard',
    'claude-team-premium',
  ]) {
    const p = byId.get(id);
    assert.equal(p.eligibility, 'excluded', id);
    assert.equal(p.meets.baa, 'no');
    assert.ok(p.reasons.includes('a signed health-data agreement (BAA): not offered'), id);
  }
  assert.equal(byId.get('m365-copilot-business').eligibility, 'eligible');
  assert.equal(byId.get('workspace-business-standard').eligibility, 'eligible');
  const baaRow = byId.get('chatgpt-enterprise').requirements.find((r) => r.key === 'baa');
  assert.equal(baaRow.outcome, 'yes');
  assert.equal(baaRow.status, 'vendor_states');
  assert.match(baaRow.note, /signed agreement/);
  // Health data implies the BAA even when the user did not name it.
  const health = teamIds({ seats: 12, dataClass: 'health' });
  assert.equal(health.get('claude-team-standard').eligibility, 'excluded');
  const implied = health.get('m365-copilot-business').requirements;
  assert.deepEqual(
    implied.map((r) => [r.key, r.implied]),
    [['baa', true]],
  );
  assert.deepEqual(health.get('m365-copilot-business').evidence.checklistIds.length, 9);
  // Only plans with admin records, and only team-type scopes.
  assert.equal(health.size, 18);
  assert.deepEqual(impliedRequirements('health'), ['baa']);
  assert.deepEqual(impliedRequirements('legal'), []);
  assert.deepEqual(impliedRequirements(undefined), []);
  assert.ok([...health.values()].every((p) => p.scope !== 'personal'));
});

check('teamPlansFor: unclear answers are listed apart as not_confirmed, in order', () => {
  const list = teamPlansFor({ seats: 5, requirements: ['audit_logs'] });
  const edu = list.find((p) => p.id === 'chatgpt-edu');
  assert.equal(edu.eligibility, 'not_confirmed');
  assert.equal(edu.meets.audit_logs, 'not_confirmed');
  assert.ok(edu.reasons.includes('audit logs: not confirmed'));
  const rank = { eligible: 0, not_confirmed: 1, excluded: 2 };
  const ranks = list.map((p) => rank[p.eligibility]);
  assert.deepEqual(
    ranks,
    [...ranks].sort((a, b) => a - b),
  );
  // A plan-level override: Business Starter is not a data-region edition.
  const eu = teamIds({ seats: 5, requirements: ['residency_eu'] });
  assert.equal(eu.get('workspace-business-starter').meets.residency_eu, 'no');
  assert.equal(eu.get('workspace-business-standard').meets.residency_eu, 'not_confirmed');
  // Missing facts are unknown, never 'no'.
  assert.equal(eu.get('claude-team-standard').meets.residency_eu, 'not_confirmed');
});

check('teamPlansFor: boundary, free-only and task coverage are evaluated per plan', () => {
  const by = (args) => new Map(teamPlansFor({ seats: 25, ...args }).map((p) => [p.id, p]));
  const docs = by({ needs: 'documents' });
  // Sales-led plans no longer hide an unconfirmed task: Workspace Enterprise is not eligible.
  assert.equal(docs.get('workspace-enterprise').eligibility, 'not_confirmed');
  assert.equal(docs.get('workspace-enterprise').needs[0].status, 'unknown');
  assert.match(docs.get('workspace-enterprise').why, /reading your files/);
  assert.equal(docs.get('mistral-team').eligibility, 'eligible');
  assert.equal(docs.get('mistral-team').needs[0].status, 'sourced');
  const nt = by({ dataBoundary: 'no_training' });
  assert.equal(nt.get('grok-business').eligibility, 'not_confirmed');
  assert.equal(nt.get('mistral-team').eligibility, 'eligible');
  const dev = by({ dataBoundary: 'device_only' });
  assert.equal(dev.get('mistral-team').eligibility, 'excluded');
  assert.match(dev.get('mistral-team').why, /leave this device/);
  const free = by({ spendPreference: 'free' });
  assert.equal(free.get('mistral-team').eligibility, 'excluded');
  assert.equal(free.get('mistral-team').why, 'paid plan');
  assert.match(free.get('grok-business').why, /sales-led/);
});

check('contextFit: unknown limit or request size is null, never a pass', () => {
  assert.equal(contextFit({ value: 10 }, 5, 5), true);
  assert.equal(contextFit({ value: 10 }, 5, 6), false);
  assert.equal(contextFit({ value: null }, 5, 5), null);
  assert.equal(contextFit({ value: 10 }, undefined, 5), null);
  assert.equal(
    apiQuote({ modelId: 'cohere:command-r7b', inputTokens: 200000, outputTokens: 500 }).fits,
    false,
  );
});

check('teamPlansFor: seat min/max are enforced; seats and peak stay separate', () => {
  const over = teamIds({ seats: 201 });
  assert.equal(over.get('chatgpt-business-standard').eligibility, 'excluded');
  assert.ok(over.get('chatgpt-business-standard').reasons.includes('up to 200 seats'));
  assert.equal(teamIds({ seats: 151 }).get('claude-team-standard').why, 'up to 150 seats');
  assert.equal(teamIds({ seats: 301 }).get('workspace-business-plus').eligibility, 'excluded');
  assert.notEqual(teamIds({ seats: 301 }).get('workspace-enterprise').eligibility, 'excluded');
  const one = teamIds({ seats: 1 }).get('claude-team-standard');
  assert.equal(one.why, 'needs at least 2 seats');
  assert.deepEqual([one.seatRules.min, one.seatRules.max], [2, 150]);
  assert.match(one.seatRules.source, /^https:/);
  // Enterprise minimums are mostly unpublished: null, not 0.
  const ent = teamIds({ seats: 30 }).get('chatgpt-enterprise');
  assert.deepEqual([ent.seatRules.min, ent.seatRules.max], [null, null]);
  assert.equal(ent.license.monthly, null);
  assert.ok(ent.license.partial);
  const a = teamIds({ seats: 12, peak: 3 }).get('chatgpt-business-standard');
  const b = teamIds({ seats: 12, peak: 12 }).get('chatgpt-business-standard');
  assert.equal(a.license.seats, 12);
  assert.equal(a.license.peak, 3);
  assert.ok(close(a.license.monthly, 12 * a.price.value));
  assert.equal(a.license.monthly, b.license.monthly);
  assert.match(
    teamIds({ seats: 2, peak: 5 }).get('chatgpt-business-standard').license.note,
    /needs a seat/,
  );
});

check('complianceFor: plan, API, provider, unknown and rental subjects', () => {
  const team = complianceFor({ subjectId: 'claude-team-standard', dataClass: 'health' });
  assert.equal(team.subject.kind, 'plan');
  assert.ok(team.missing.includes('baa'));
  assert.deepEqual(
    team.checklistIds,
    checklistFor('health').map((q) => q.id),
  );
  const api = complianceFor({ subjectId: 'anthropic', dataClass: 'legal' });
  assert.equal(api.subject.record, 'anthropic-api');
  assert.deepEqual(api.met, ['no_training', 'retention_controls']);
  assert.deepEqual(api.missing, []);
  // An API record has no SSO fact: unknown, not 'no'.
  assert.equal(api.meets.sso, 'not_confirmed');
  const gov = complianceFor({ subjectId: 'anthropic', dataClass: 'public_sector' });
  assert.ok(gov.missing.includes('fedramp_moderate'));
  assert.equal(complianceFor({ subjectId: 'groq', dataClass: 'health' }).meets.baa, 'yes');
  assert.equal(complianceFor({ subjectId: 'azure' }).subject.record, 'azure-openai-foundry');
  const rental = complianceFor({ subjectId: 'azure', kind: 'rental', dataClass: 'health' });
  assert.equal(rental.subject, null);
  assert.deepEqual(rental.missing, ['baa', 'audit_logs', 'retention_controls', 'no_training']);
  const unknown = complianceFor({ subjectId: 'nope', dataClass: 'eu_personal' });
  assert.deepEqual(
    [unknown.subject, unknown.facts, unknown.missing],
    [null, [], ['dpa', 'residency_eu']],
  );
  const none = complianceFor({ subjectId: 'openai', dataClass: 'none' });
  assert.deepEqual([none.missing, none.checklistIds], [[], []]);
  assert.ok(
    complianceFor({ subjectId: 'openai', requirements: ['scim'] }).missing.includes('scim'),
  );
});

check('onpremFor: quote-required cost stays unknown; limits exclude, unknowns do not', () => {
  const all = onpremFor();
  assert.equal(all.length, 13);
  for (const s of all.filter((x) => x.price.quote)) {
    assert.equal(s.price.value, null, s.id);
    assert.equal(s.price.status, 'unknown');
  }
  assert.ok(all.every((s) => s.price.value !== 0));
  const lenovo = all.find((s) => s.id === 'lenovo-sr675-v3-ai-express');
  assert.equal(lenovo.price.value, null);
  assert.match(lenovo.price.note, /starting-at/);
  const hw = new Set(catalog.hardware.map((h) => h.id));
  assert.deepEqual(
    all
      .filter((s) => s.catalogHw)
      .map((s) => [s.id, s.catalogHw])
      .sort(),
    [
      ['nvidia-dgx-spark', 'dgxspark'],
      ['supermicro-sys-422ga-nrt-02-g2', 'rtxproserver'],
    ],
  );
  assert.ok(all.every((s) => s.catalogHw == null || hw.has(s.catalogHw)));
  const big = onpremFor({ gpusNeeded: 8, memoryGb: 700, budget: 250000 });
  const byId = new Map(big.map((s) => [s.id, s]));
  assert.equal(byId.get('supermicro-sys-422ga-nrt-02-g2').fit, 'fits');
  assert.equal(byId.get('nvidia-dgx-b300').fit, 'not_confirmed');
  assert.ok(byId.get('nvidia-dgx-b300').reasons.includes('quote required'));
  assert.equal(byId.get('nvidia-dgx-spark').fit, 'excluded');
  assert.equal(byId.get('nvidia-dgx-spark').reasons[0], '1 GPU; 8 needed');
  assert.equal(big[0].id, 'supermicro-sys-422ga-nrt-02-g2');
  const cheap = new Map(onpremFor({ budget: 100000 }).map((s) => [s.id, s]));
  assert.equal(cheap.get('dell-pro-max-gb300').fit, 'excluded');
  assert.equal(cheap.get('nvidia-dgx-spark').fit, 'fits');
  const power = new Map(onpremFor({ powerKwMax: 5 }).map((s) => [s.id, s]));
  assert.equal(power.get('nvidia-dgx-b300').fit, 'excluded');
  assert.equal(power.get('supermicro-sys-212gb-fnr-01-g2').fit, 'not_confirmed');
  const rack = new Map(onpremFor({ rackUnitsMax: 4 }).map((s) => [s.id, s]));
  assert.equal(rack.get('supermicro-as-5126gs-tnrt-01-g2').fit, 'excluded');
  assert.equal(rack.get('nvidia-dgx-spark').fit, 'not_confirmed');
});

check(
  'facilityCost: itKw × PUE × hours × tariff, editable PUE, tariff switch, colo reference',
  () => {
    const tx = facilityCost({ state: 'TX', itKw: 10 });
    const txRow = facilityFile.electricity.rows.find((r) => r.code === 'TX');
    assert.ok(Math.abs(tx.monthly.amount - (10 * 1.52 * 730 * txRow.commercial) / 100) < 0.02);
    assert.equal(tx.tariff, 'commercial');
    assert.ok(tx.monthly.partial);
    assert.ok(tx.monthly.unknowns.includes('demand charges and time-of-use rates'));
    assert.deepEqual(
      tx.lines.map((l) => l.key),
      ['it', 'overhead'],
    );
    const pue = tx.assumptions.find((a) => a.key === 'pue');
    assert.deepEqual([pue.value, pue.status, pue.editable], [1.52, 'sourced', true]);
    const own = facilityCost({ state: 'TX', itKw: 10, pue: 1.2 });
    assert.ok(Math.abs(own.monthly.amount - (10 * 1.2 * 730 * txRow.commercial) / 100) < 0.02);
    assert.equal(own.assumptions.find((a) => a.key === 'pue').status, 'user');
    assert.equal(facilityCost({ state: 'TX', itKw: 10, pue: 0.9 }).monthly.amount, null);
    const ind = facilityCost({ state: 'TX', itKw: 10, tariff: 'industrial' });
    assert.ok(ind.monthly.amount < tx.monthly.amount);
    assert.equal(ind.assumptions.find((a) => a.key === 'tariff').status, 'user');
    const home = facilityCost({ state: 'TX', itKw: 0.4, tariff: 'residential' });
    assert.match(home.assumptions.find((a) => a.key === 'tariff').label, /home/);
    assert.equal(facilityCost({ itKw: 10 }).state, 'US');
    const zz = facilityCost({ state: 'ZZ', itKw: 10 });
    assert.equal(zz.monthly.amount, null);
    assert.equal(zz.monthly.partial, false);
    assert.ok(zz.monthly.unknowns.includes('electricity price for ZZ'));
    assert.ok(zz.lines.every((l) => l.amount === null));
    assert.equal(facilityCost({ state: 'TX' }).monthly.amount, null);
    assert.equal(facilityCost({ state: 'TX', itKw: 10, tariff: 'cheap' }).monthly.amount, null);
    const colo = facilityCost({ state: 'VA', itKw: 20, colo: true });
    const ref = colo.lines.find((l) => l.key === 'colo');
    assert.deepEqual([ref.amount, ref.rate, ref.status], [null, 196.25, 'range']);
    assert.match(ref.label, /not a quote/);
    assert.deepEqual(ref.amountRange, coloRange(coloFile, { state: 'VA', itKw: 20 }).amountRange);
    assert.equal(ref.reference.citation, 'CBRE, North America Data Center Trends H2 2025');
    const r = ref.amountRange;
    assert.ok(
      colo.monthly.unknowns.includes(
        `colocation space and power fee (published rates $${Math.round(r.low).toLocaleString('en-US')}–$${Math.round(r.high).toLocaleString('en-US')} a month; quote required)`,
      ),
    );
    const states = facilityStates();
    assert.deepEqual(states[0], { code: 'US', area: 'US average' });
    assert.equal(states.length, 52);
  },
);

check('checklistFor: per data class, sourced, none and unknown give []', () => {
  const counts = Object.fromEntries(
    ['health', 'legal', 'public_sector', 'eu_personal', 'student'].map((c) => [
      c,
      checklistFor(c).length,
    ]),
  );
  assert.deepEqual(counts, { health: 9, legal: 5, public_sector: 5, eu_personal: 9, student: 9 });
  const q = checklistFor('health')[0];
  assert.equal(q.id, 'hipaa-01');
  assert.match(q.question, /executed/);
  assert.match(q.source, /^https:\/\/www\.hhs\.gov/);
  assert.ok(q.why.length > 10);
  assert.deepEqual(checklistFor('none'), []);
  assert.deepEqual(checklistFor('astrology'), []);
});

check('pure: repeated calls return equal, independent results', () => {
  const a = plansFor({ needs: ['writing'] });
  a[0].monthlyCost.unknowns.push('mutated');
  a[0].entitlements[0].value = 'mutated';
  assert.deepEqual(plansFor({ needs: ['writing'] }), plansFor({ needs: ['writing'] }));
  assert.notEqual(plansFor({ needs: ['writing'] })[0].entitlements[0].value, 'mutated');
  assert.deepEqual(rentalsFor({ gpu: 'L40S' }), rentalsFor({ gpu: 'L40S' }));
  const t = teamPlansFor({ seats: 12, requirements: ['baa'] });
  t[0].admin[0].value = 'mutated';
  t[0].reasons.push('mutated');
  assert.deepEqual(
    teamPlansFor({ seats: 12, requirements: ['baa'] }),
    teamPlansFor({ seats: 12, requirements: ['baa'] }),
  );
  assert.notEqual(teamPlansFor({ seats: 12, requirements: ['baa'] })[0].admin[0].value, 'mutated');
  const o = onpremFor();
  o[0].powerKw.max = -1;
  assert.notEqual(onpremFor()[0].powerKw.max, -1);
  const f = facilityCost({ state: 'TX', itKw: 1 });
  f.monthly.unknowns.length = 0;
  assert.ok(facilityCost({ state: 'TX', itKw: 1 }).monthly.unknowns.length > 0);
  const c = checklistFor('health');
  c[0].question = 'mutated';
  assert.notEqual(checklistFor('health')[0].question, 'mutated');
  const e = complianceFor({ subjectId: 'openai', dataClass: 'health' });
  e.facts[0].value = 'mutated';
  assert.notEqual(complianceFor({ subjectId: 'openai' }).facts[0].value, 'mutated');
});

// ---------------------------------------------------------------- QA sweep 2026-12-03 (FixData)
const SRC_X = 'https://example.invalid/source';

check(
  'QA 1: the no-training fact is labelled as the protection, so "Yes" means not trained on',
  () => {
    for (const p of teamPlansFor({ seats: 12 })) {
      const row = p.admin.find((f) => f.key === 'no_training');
      if (!row) continue;
      assert.equal(row.label, 'Not used to train models', p.id);
      // Every stated value leads with yes or no, so "Not used to train models: Yes" is the claim.
      if (row.value != null) assert.match(String(row.value), /^(yes|no)\b/i, p.id);
    }
    assert.ok(!JSON.stringify(teamPlansFor({ seats: 12 })).includes('Training on your data'));
  },
);

check(
  'QA 5: a server to buy shows its purchase price first and names it as not in the month',
  () => {
    const cand = {
      kind: 'system',
      nodes: 2,
      facts: [
        { key: 'nodes', label: 'nodes', value: 2 },
        { key: 'gpus', label: 'GPUs per node', value: 8 },
        { key: 'memory', label: 'accelerator memory per node', value: 768, unit: 'GB' },
        { key: 'price', label: 'price per node', value: 219119.85, unit: 'USD' },
      ],
      upfront: {
        amount: 438239.7,
        currency: 'USD',
        basisCode: 'hardware',
        sources: [{ url: SRC_X, checked: '2026-12-02' }],
      },
    };
    const [first] = keyFacts(cand, 3);
    assert.equal(first.key, 'upfront');
    assert.equal(factValue(first), '$438,239.70');
    assert.equal(first.source, SRC_X);
    // A quote-required system: unknown, never $0.
    const quote = keyFacts({ ...cand, upfront: { amount: null, quote: true, sources: [] } }, 1)[0];
    assert.equal(factValue(quote), null);
    assert.equal(quote.status, 'unknown');
    const t = costText({
      amount: 997.54,
      currency: 'USD',
      partial: true,
      unknowns: ['network and bandwidth'],
      excludes: [{ label: 'hardware purchase', amount: 438239.7, currency: 'USD' }],
    });
    assert.match(t.sub, /not included: hardware purchase \(\$438,239\.70 up front\), network/);
    const complete = costText({ amount: 30, currency: 'USD', excludes: [{ amount: 1999 }] });
    assert.match(complete.sub, /^Not included: hardware purchase \(\$1,999 up front\)/);
    const unknown = costText({ amount: null, excludes: [{ amount: null, quote: true }] });
    assert.match(unknown.sub, /quote required/);
  },
);

check('QA 7: an unknown seat price never reads as $0; a free plan reads $0 as its price', () => {
  const unknownPrice = licenseText({ seats: 3, perSeat: null, monthly: null, partial: true });
  assert.equal(unknownPrice.main, 'unknown');
  assert.ok(!/\$0/.test(`${unknownPrice.formula} ${unknownPrice.main}`));
  assert.match(unknownPrice.formula, /price per seat unknown/);
  const free = licenseText({ seats: 1, perSeat: null, monthly: 0, partial: false });
  assert.equal(free.formula, '1 seat × $0 (free plan)');
  assert.equal(free.main, '$0');
  const flat = licenseText({ seats: 1, billedSeats: 1, perSeat: null, monthly: 20 });
  assert.equal(flat.formula, '1 seat × $20 a subscription');
  // Every app plan in the snapshot: "price per seat unknown" only beside an unknown total.
  for (const p of plansFor({})) {
    const t = licenseText({
      seats: 1,
      billedSeats: p.billedUnits,
      perSeat: p.price?.perSeat ? p.price.value : null,
      monthly: p.monthlyCost.amount,
      partial: p.monthlyCost.amount == null || p.monthlyCost.partial,
      unknowns: p.monthlyCost.unknowns,
    });
    if (/unknown/.test(t.formula)) assert.equal(t.main, 'unknown', p.id);
  }
});

check(
  'QA 13: an agreement to sign is stated and to sign, never also missing; no file names or odd vendor names',
  () => {
    const dpa = {
      req: 'dpa',
      value: 'yes — DPA with SCCs',
      source: SRC_X,
      checked: '2026-12-02',
      status: 'sourced',
      agreement: true,
    };
    const cand = {
      key: 'plan:x',
      evidence: {
        met: [dpa],
        missing: [
          { ...dpa, why: 'signature' },
          { req: 'residency_eu', why: 'not_confirmed', source: null },
        ],
        checklist: [],
      },
    };
    const ev = evidenceFor(cand, {});
    assert.deepEqual(
      ev.missing.map((x) => x.req),
      ['residency_eu'],
    );
    assert.deepEqual(
      ev.toSign.map((x) => x.req),
      ['dpa'],
    );
    assert.equal(ev.toSign[0].outcome, 'to_sign');
    assert.ok(ev.met.find((x) => x.req === 'dpa').toSign);
    const text = JSON.stringify([checklistsFile, teamAdminFile, complianceFile]);
    for (const d of checklistsFile.domains)
      for (const q of d.questions)
        assert.ok(!/\.json\b/.test(`${q.question} ${q.why ?? ''}`), `file name in ${q.id}`);
    // The DPA page (spacexsi.com, checked 2026-12-03) names the company "SpaceX Super Intelligence".
    assert.ok(!/"SpaceXSI \(formerly xAI\)"/.test(text));
    assert.ok(text.includes('SpaceX Super Intelligence (SpaceXSI, formerly xAI)'));
  },
);

check('QA 25: unknowns, privacy enums and context read in words', () => {
  const t = costText({ amount: null, unknowns: ['requestsPerDay', 'inputTokens', 'outputTokens'] });
  assert.equal(
    t.sub,
    'Unknown: requests per day, input tokens per request, output tokens per request',
  );
  assert.deepEqual(privacyLines({ trainingDefault: 'user_choice', retention: '30 days' }), [
    'Training: your choice in settings',
    'Kept: 30 days',
  ]);
  assert.deepEqual(privacyLines({ trainingDefault: 'on' }), ['Training: on by default']);
  assert.equal(tokensText(262144), '256K tokens');
  assert.equal(tokensText(128000), '128K tokens');
  assert.equal(tokensText(131072), '128K tokens');
  assert.equal(factValue({ value: 262144, unit: 'tokens' }), '256K tokens');
});

check('QA 26: prices are compared only when they buy the same thing', () => {
  const card = { amount: 1999, currency: 'USD', basis: 'NVIDIA launch price, graphics card only' };
  const mac = { amount: 1299, currency: 'USD', basis: 'Apple online store, 13-inch, M5, 16 GB' };
  assert.equal(upfrontText(card).scope, 'gpu');
  assert.match(upfrontText(card).covers, /graphics card only/);
  assert.equal(upfrontText(mac).scope, 'system');
  assert.equal(comparablePrice(card, mac), false);
  assert.equal(comparablePrice(mac, { ...mac, amount: 2000 }), true);
  assert.equal(
    comparablePrice({ amount: 5 }, { amount: 6 }),
    false,
    'unstated scope: no difference',
  );
  // Every catalog price states what it covers.
  for (const h of catalog.hardware)
    if (h.price?.usd != null)
      assert.ok(upfrontText({ amount: h.price.usd, scope: h.price.scope }).covers, h.id);
});

check(
  'QA 29: a rate and the month at that rate never share a label; rates keep their precision',
  () => {
    const line = {
      key: 'line_0',
      label: 'Input',
      value: 2.25,
      unit: 'USD',
      quantity: 60e6,
      quantityUnit: 'tokens',
      rate: 0.0375,
      rateUnit: 'USD per 1M tokens',
    };
    const rate = { key: 'inputRate', label: 'input', value: 0.0375, unit: 'USD per 1M tokens' };
    assert.notEqual(labelOf(line), labelOf(rate));
    assert.equal(labelOf(line), 'Input this month');
    assert.equal(labelOf(rate), 'Input price');
    assert.equal(factValue(rate), '$0.0375 per 1M tokens');
    // The total reproduces from what is shown: 60M × $0.0375 = $2.25.
    assert.equal(factValue(line), '$2.25 (60M tokens × $0.0375 per 1M tokens)');
    for (const m of apiModels())
      for (const r of [m.input, m.output])
        if (r.value != null && r.value < 1 && r.value > 0)
          assert.ok(
            factValue({ value: r.value, unit: 'USD per 1M tokens' }).includes(
              String(Number(r.value.toFixed(4))),
            ),
            m.id,
          );
  },
);

check('QA 31: cloud regions read in English ("16区" → "zone 16")', () => {
  assert.equal(regionWord('16区'), 'zone 16');
  assert.equal(regionWord('Ashburn, VA'), 'Ashburn, VA');
  assert.equal(regionWord(null), null);
  for (const g of rentalGpus())
    for (const r of rentalsFor({ gpu: g.gpu, commitment: 'any' }))
      assert.ok(
        !/[\u3400-\u9fff]/.test(String(r.region.value ?? '')),
        `${r.id}: ${r.region.value}`,
      );
});

check(
  'QA 35: no doubled product words, cents kept at any size, audit-log text as a sentence',
  () => {
    for (const p of plansFile.plans) assert.ok(!/\b(\w+) \1\b/i.test(p.title), p.title);
    for (const e of plansFile.excluded ?? []) assert.ok(!/\b(\w+) \1\b/i.test(e.name), e.name);
    assert.ok(
      plansFile.plans.some((p) => p.title === 'Microsoft 365 Copilot Business (SMB add-on)'),
    );
    assert.equal(money(1249.5, 'USD'), '$1,249.50');
    assert.equal(money(1250, 'USD'), '$1,250');
    assert.equal(money(438239.7, 'USD'), '$438,239.70');
    assert.ok(
      !JSON.stringify(teamAdminFile).includes('no Compliance API Logs Platform on Business'),
    );
  },
);

check('QA 46: number formats in capitals, sources by name, live times with date and zone', () => {
  assert.equal(plainValue('fp4'), 'FP4');
  assert.equal(plainValue('bf16 weights'), 'BF16 weights');
  assert.equal(plainValue('mxfp4'), 'MXFP4');
  for (const e of endpointsFor({ openModelId: 'gptoss120' }))
    if (e.quantization.value)
      assert.equal(e.quantization.value, e.quantization.value.toUpperCase());
  assert.equal(hostPath(`${UC.api}?gpu=a100`), 'United Compute GPU price data (API)');
  assert.equal(hostPath('https://www.example.com/pricing'), 'example.com/pricing');
  assert.match(
    freshnessLabel({ live: true, checkedAt: '2026-12-03T17:47:00Z', timeZone: 'Europe/Berlin' }),
    /^live · checked 3 Dec 2026, 18:47 (CET|GMT\+1)$/,
  );
});

// ---------------------------------------------------------------- unit economics
check('economics: request cost and output tokens a month, unknowns named, never 0', () => {
  assert.equal(outputTokensPerMonth({ requestsPerDay: 100, outputTokens: 500 }), 1.5e6);
  assert.equal(outputTokensPerMonth({ requestsPerDay: null, outputTokens: 500 }), null);
  const r = requestCost({ inputRate: 0.1, outputRate: 0.5, inputTokens: 2000, outputTokens: 500 });
  assert.ok(close(r.amount * 1e6, 450));
  const cached = requestCost({
    inputRate: 1,
    outputRate: 2,
    cachedInputRate: 0.1,
    cachedShare: 0.5,
    inputTokens: 1000,
    outputTokens: 100,
  });
  assert.ok(close(cached.amount * 1e6, 500 + 50 + 200));
  const u = requestCost({
    inputRate: 0.1,
    outputRate: null,
    inputTokens: 2000,
    outputTokens: null,
  });
  assert.equal(u.amount, null);
  assert.deepEqual(u.unknowns, ['output tokens per request', 'output rate']);
  assert.equal(apiRates('no-such-model'), null);
  const m = apiModels()[0];
  assert.equal(apiRates(m.id).output.value, m.output.value);
});

check('economics: cost per million output tokens per route', () => {
  // API: output rate + input per output token: 0.5 + (2000/500) × 0.1 = 0.9.
  const api = costPerMtok({
    kind: 'usage',
    inputRate: 0.1,
    outputRate: 0.5,
    inputTokens: 2000,
    outputTokens: 500,
  });
  assert.ok(close(api.amount, 0.9));
  assert.equal(api.listOutput, 0.5);
  const apiUnknown = costPerMtok({ kind: 'usage', inputRate: 0.1, outputRate: 0.5 });
  assert.equal(apiUnknown.amount, null, 'request size unknown: not worked out');
  assert.equal(apiUnknown.listOutput, 0.5, 'the list rate still shows');
  assert.equal(perMtokText(apiUnknown).main, '$0.50 list');
  // Rental: $2/h × 730 h ÷ min(demand, capacity). Demand 1000 × 500 × 30 = 15M tokens.
  const rent = costPerMtok({
    kind: 'rental',
    hourly: 2,
    tokensPerSecond: 1000,
    hoursPerMonth: 730,
    requestsPerDay: 1000,
    outputTokens: 500,
  });
  assert.ok(close(rent.amount, (2 * 730) / 15));
  assert.ok(close(rent.atFullUse, (2 / 3.6e6) * 1e6), 'full use: $/h ÷ tokens an hour');
  assert.ok(close(rent.utilisation, 15e6 / (1000 * 3600 * 730)));
  // Owned: $36,000 over 3 years + $500 electricity, at full use of 730 h × 2000 tok/s.
  const own = costPerMtok({
    kind: 'owned',
    capex: 36000,
    energyMonthly: 500,
    tokensPerSecond: 2000,
    hoursPerMonth: 730,
  });
  assert.ok(close(own.amount, (1000 + 500) / ((2000 * 3600 * 730) / 1e6)));
  assert.equal(own.partial, false);
  assert.equal(own.inputs.find((i) => i.key === 'lifeYears').status, 'assumed');
  assert.equal(ECONOMICS_DEFAULTS.lifeYears, 3);
  // Unknown hardware price: a known subtotal (electricity) with the price named, never as $0.
  const noPrice = costPerMtok({
    kind: 'owned',
    capex: null,
    energyMonthly: 500,
    tokensPerSecond: 2000,
    hoursPerMonth: 730,
  });
  assert.equal(noPrice.partial, true);
  assert.deepEqual(noPrice.unknowns, ['hardware price']);
  assert.match(perMtokText(noPrice).main, /\+$/);
  // Unknown throughput: no figure at all.
  const noSpeed = costPerMtok({
    kind: 'owned',
    capex: 36000,
    energyMonthly: 500,
    hoursPerMonth: 730,
  });
  assert.equal(noSpeed.amount, null);
  assert.ok(noSpeed.unknowns.includes('throughput (output tokens per second)'));
  assert.equal(perMtokText(noSpeed).main, 'unknown');
  // Colocation range: low and high ends; the figure is the low end.
  const colo = costPerMtok({
    kind: 'owned',
    capex: 36000,
    energyMonthly: 500,
    colo: true,
    coloMonthly: { low: 300, high: 600 },
    tokensPerSecond: 2000,
    hoursPerMonth: 730,
  });
  assert.ok(colo.low < colo.high && colo.amount === colo.low);
  assert.ok(perMtokText(colo).main.includes('–'));
  const coloUnknown = costPerMtok({
    kind: 'owned',
    capex: 36000,
    energyMonthly: 500,
    colo: true,
    tokensPerSecond: 2000,
    hoursPerMonth: 730,
  });
  assert.ok(coloUnknown.unknowns.includes('colocation fee') && coloUnknown.partial);
  // App plans: n/a with the reason.
  const plan = costPerMtok({ kind: 'plan' });
  assert.equal(plan.applies, false);
  assert.equal(perMtokText(plan).main, 'n/a');
  assert.match(plan.reason, /per seat/);
});

check('economics: break-even requests a day, capacity and chart series', () => {
  const b = breakEven({
    fixedMonthly: 1500,
    apiPerRequest: 0.001,
    capacityRequestsPerDay: 100000,
    requestsPerDay: 60000,
  });
  assert.equal(b.requestsPerDay, 50000);
  assert.equal(b.within, true);
  assert.equal(b.statedBeats, true);
  assert.ok(b.series.length > 2 && b.series[0].requestsPerDay === 0);
  for (const p of b.series) assert.ok(close(p.api, p.requestsPerDay * 30 * 0.001));
  const tooSmall = breakEven({
    fixedMonthly: 1500,
    apiPerRequest: 0.001,
    capacityRequestsPerDay: 10000,
  });
  assert.equal(tooSmall.within, false, 'the API stays cheaper up to what the machine can serve');
  assert.ok(
    tooSmall.series.some((p) => p.fixed === null),
    'the fixed line ends at capacity',
  );
  const unknown = breakEven({ fixedMonthly: null, apiPerRequest: 0.001 });
  assert.equal(unknown.requestsPerDay, null);
  assert.ok(unknown.unknowns.includes('fixed monthly cost'));
  assert.deepEqual(unknown.series, []);
  const band = breakEven({
    fixedMonthly: 1500,
    fixedLow: 1500,
    fixedHigh: 1800,
    apiPerRequest: 0.001,
  });
  assert.equal(band.low, 50000);
  assert.equal(band.high, 60000);
});

check('economics: cash over 1/3/5 years, with ranges and named unknowns', () => {
  const [y1, y3] = ownershipCost({
    capex: 36000,
    energyMonthly: 500,
    colo: true,
    coloMonthly: { low: 300, high: 600 },
    rentMonthly: 1460,
    apiMonthly: null,
    apiUnknowns: ['requests per day'],
  });
  assert.equal(y1.years, 1);
  assert.equal(y3.own.low, 36000 + 36 * 800);
  assert.equal(y3.own.high, 36000 + 36 * 1100);
  assert.ok(y3.own.unknowns.includes('resale value'));
  assert.equal(y3.rent.amount, 1460 * 36);
  assert.equal(y3.api.amount, null);
  assert.deepEqual(y3.api.unknowns, ['requests per day']);
  assert.equal(tcoText(y3).api.main, 'unknown');
  assert.match(tcoText(y3).own.main, /^\$64,800–\$75,600\+$/);
  const noPrice = ownershipCost({ capex: null, energyMonthly: 500, years: [3] })[0];
  assert.ok(noPrice.own.unknowns.includes('hardware price'));
  assert.equal(noPrice.own.amount, 18000, 'electricity alone, marked partial');
  assert.equal(noPrice.own.partial, true);
  const owned = ownershipCost({ owned: true, energyMonthly: 100, years: [1] })[0];
  assert.equal(owned.own.amount, 1200, 'already owned: no purchase counted');
});

check('economicsFor: candidates of every route, against a reference API', () => {
  const api = apiModels().find((m) => m.input.value != null && m.output.value != null);
  const reference = { kind: 'api', id: api.id, key: `api:${api.id}`, title: api.name };
  const scenario = { requestsPerDay: 1000, inputTokens: 2000, outputTokens: 500 };
  const perReq = (2000 * api.input.value + 500 * api.output.value) / 1e6;
  // API candidate: its own list rates.
  const a = economicsFor(reference, { scenario, reference });
  assert.ok(close(a.perMtok.amount, (perReq / 500) * 1e6));
  assert.equal(a.breakEven, null);
  // App plan: n/a.
  assert.equal(economicsFor({ kind: 'plan' }, { scenario, reference }).perMtok.applies, false);
  // Server to buy, sized for 64 at the peak by load.js; colocation range from facility lines.
  const sys = {
    kind: 'system',
    route: 'buy_or_colo',
    upfront: {
      amount: 41700,
      currency: 'USD',
      sources: [{ url: SRC_X, checked: '2026-12-02', status: 'sourced' }],
    },
    load: { peakStreams: 64, atTarget: { tps: 20, peakStreams: 64, capacityStreams: 72 } },
    facility: {
      itKw: 1.2,
      pue: 1.5,
      lines: [
        { key: 'it', rate: 0.13 },
        { key: 'colo', amountRange: { low: 200, high: 400 } },
      ],
      monthly: {
        unknowns: [
          'demand charges and time-of-use rates',
          'colocation space and power fee (quote required)',
        ],
      },
    },
    monthlyCost: { unknowns: [] },
  };
  const e = economicsFor(sys, { scenario, reference });
  assert.equal(e.perMtok.inputs.find((i) => i.key === 'tokensPerSecond').value, 1280);
  const energy = 1.2 * 1.5 * 730 * 0.13;
  assert.ok(close(e.perMtok.monthly, 41700 / 36 + energy + 200));
  assert.ok(e.perMtok.unknowns.includes('demand charges and time-of-use rates'));
  assert.ok(
    !e.perMtok.unknowns.some((u) => /colocation/.test(u)),
    'the range stands in for the fee',
  );
  assert.ok(close(e.breakEven.requestsPerDay, (41700 / 36 + energy + 200) / (30 * perReq)));
  assert.equal(e.reference.id, api.id);
  assert.equal(e.tco.years.length, 3);
  assert.ok(close(e.tco.years[0].api.amount, perReq * 1000 * 30 * 12));
  assert.ok(e.tco.years[0].rent.unknowns[0].includes('64 sessions'), 'no rental of another size');
  const sized = economicsFor(sys, {
    scenario,
    reference,
    rental: { monthlyCost: { amount: 900, unknowns: ['storage'] } },
    rentalSessions: 64,
  });
  assert.equal(sized.tco.years[0].rent.amount, 10800);
  // Quote-required price: the purchase is named, the rest still counted.
  const quote = economicsFor(
    { ...sys, upfront: { amount: null, quote: true, sources: [] } },
    { scenario, reference },
  );
  assert.ok(quote.perMtok.unknowns.includes('hardware price (quote required)'));
  assert.equal(quote.breakEven.requestsPerDay, null);
  assert.ok(quote.tco.years[0].own.unknowns.includes('hardware price'));
  // Rental: hourly × hours ÷ tokens; storage and egress stay named.
  const r = economicsFor(
    {
      kind: 'rental',
      hourly: { amount: 2, source: SRC_X },
      throughput: { tokensPerSecond: 500, streams: 4 },
      monthlyCost: { unknowns: ['storage'] },
    },
    { scenario, reference },
  );
  assert.ok(close(r.perMtok.monthly, 2 * 730));
  assert.ok(r.perMtok.unknowns.includes('storage'));
  assert.ok(r.tco.years.every((y) => y.own === null));
  // A home machine: hours unknown → unknown, not zero.
  const local = economicsFor(
    {
      kind: 'local',
      route: 'own_device',
      upfront: { amount: 1999, sources: [] },
      powerKw: { value: 0.6 },
      facts: [{ key: 'tps', value: 100 }],
    },
    { scenario: { requestsPerDay: 50, inputTokens: 2000, outputTokens: 500 }, reference },
  );
  assert.equal(local.perMtok.amount, null);
  assert.ok(local.perMtok.unknowns.includes('hours a month'));
  const localHours = economicsFor(
    {
      kind: 'local',
      route: 'own_device',
      upfront: { amount: 1999, sources: [] },
      powerKw: { value: 0.6 },
      facts: [{ key: 'tps', value: 100 }],
    },
    {
      scenario: { requestsPerDay: 50, inputTokens: 2000, outputTokens: 500, hoursPerMonth: 240 },
      reference,
      state: 'US',
      tariff: 'residential',
    },
  );
  assert.ok(localHours.perMtok.amount > 0);
  assert.match(
    localHours.perMtok.inputs.find((i) => i.key === 'tokensPerSecond').note,
    /one stream/,
  );
});

check('QA 13/32: evidence request and data sheet words (datasheet.js)', async () => {
  globalThis.matchMedia ??= () => ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  });
  const D = await import('./datasheet.js');
  const dpa = {
    req: 'dpa',
    label: 'Data processing agreement (DPA)',
    value: 'yes',
    source: SRC_X,
    checked: '2026-12-02',
    toSign: true,
  };
  const html = D.evidenceRequestHtml(
    {
      candidate: { title: 'Team plan', kind: 'plan' },
      evidence: {
        met: [dpa],
        missing: [
          {
            req: 'dpa',
            outcome: 'not_confirmed',
            why: 'Offered, but only with an agreement your organisation signs.',
          },
          { req: 'residency_eu', label: 'Data stored in the EU', outcome: 'not_confirmed' },
        ],
        checklist: [],
      },
      routes: {
        dataClass: 'eu_personal',
        load: { peakStreams: 10, vendorRun: true, atTarget: null, withNodeDown: null },
      },
    },
    { date: '2026-12-03' },
  );
  assert.ok(
    !html.includes('With one node down') && !html.includes('At target'),
    'no node rows for an app',
  );
  assert.ok(html.includes('Missing evidence (1)'), 'the DPA is not missing');
  assert.ok(html.includes('Agreements to sign (1)'));
  const { makeContext } = await import('./domain.js');
  const c = makeContext({ model: 'q36', hw: 'desktop5090', ram: 64, engine: 'llamacpp' });
  const d = D.sheetData(c);
  for (const a of d.assumptions) assert.ok(!/\b[a-z]+[A-Z]\w* = /.test(a), `raw key: ${a}`);
  const svg = D.datasheetSvg(c, { size: 'a4' });
  // Every text that starts left stays inside the 1000-unit sheet at mono glyph widths.
  for (const m of svg.matchAll(
    /<text x="([\d.]+)"[^>]*font-size="([\d.]+)"(?![^>]*text-anchor)[^>]*>([^<]*)<\/text>/g,
  )) {
    const width = m[3].replace(/&[a-z]+;|&#\d+;/g, 'x').length * Number(m[2]) * 0.6;
    assert.ok(Number(m[1]) + width <= 1000 + 1, `overflows: ${m[3].slice(0, 60)}`);
  }
});

check(
  'wiring (providers.js): economics, purchase left out of the month, prices off Capabilities',
  async () => {
    const { makeContext } = await import('./domain.js');
    const buy = makeContext({
      route: 'buy_or_colo',
      org: 'company',
      model: 'q35b',
      concurrency: 64,
    });
    const sys = buy.shortlist[0];
    assert.equal(sys.monthlyCost.excludes[0].key, 'hardware');
    assert.equal(sys.monthlyCost.excludes[0].amount, sys.upfront.amount);
    assert.match(costText(sys.monthlyCost).sub, /hardware purchase \(\$[\d,.]+ up front\)/);
    assert.equal(upfrontText(sys.upfront).scope, 'nodes');
    assert.ok(sys.economics.perMtok.applies);
    assert.equal(sys.economics.reference.key, buy.routeTops.model_api.key);
    assert.equal(sys.economics.tco.years.length, 3);
    const api = makeContext({
      route: 'model_api',
      requestsPerDay: 1000,
      inputTokens: 2000,
      outputTokens: 400,
    });
    for (const x of api.shortlist) {
      assert.ok(x.economics.perMtok.amount > 0, x.title);
      for (const f of x.facts)
        if (/Rate$/.test(f.key)) assert.notEqual(f.row, 'capabilities', `${x.title} ${f.key}`);
    }
    const apps = makeContext({ route: 'assistant_app' });
    assert.equal(apps.shortlist[0].economics.perMtok.applies, false);
    const local = makeContext({
      model: 'q36',
      hw: 'desktop5090',
      ram: 64,
      engine: 'llamacpp',
      recipe: 'UD-Q4_K_M',
      concurrency: 1,
    });
    const own = local.routeTops.own_device;
    assert.ok(own.throughput.tokensPerSecond > 0 && own.powerKw.value > 0);
    assert.ok(own.economics.perMtok.unknowns.includes('hours a month'), 'no hours: unknown, not 0');
  },
);

check('endpoints join the catalog by upstream repo: new models show their existing rows', () => {
  const expected = {
    glm53f: 25,
    ink2mini: 3,
    nemolight: 5,
    mmflash: 10,
    kimi31: 21,
    dspro: 10,
    mistral1t: 1,
    lfm3: 1,
  };
  for (const [id, n] of Object.entries(expected)) {
    const repo = catalogFile.models.find((m) => m.id === id).repo;
    const byCatalog = endpointsFor({ openModelId: id });
    assert.equal(byCatalog.length, n, id);
    assert.deepEqual(
      byCatalog.map((e) => e.endpointId),
      endpointsFor({ openModelId: repo.toUpperCase() }).map((e) => e.endpointId),
      id,
    );
    for (const e of byCatalog) assert.equal(e.model.catalogId, id);
  }
  const hosted = endpointsFor({ openModelId: 'glm53f' })[0];
  assert.equal(hosted.model.hfId, 'zai-org/GLM-5.3-Flash');
  assert.ok(hosted.price.out > 0);
  // A sibling repo is not joined: GLM-5.3 (not Flash) keeps its own rows.
  assert.equal(
    endpointsFor({ openModelId: 'glm-5.3' }).some((e) => e.model.catalogId === 'glm53f'),
    false,
  );
  assert.equal(openModels().find((m) => m.hfId === 'zai-org/GLM-5.3-Flash').catalogId, 'glm53f');
});

check('rental GPU classifiers reach every catalog rental GPU; binary units convert', () => {
  const classOf = (t) => GPU_CLASSES.find(([re]) => re.test(t.toLowerCase()))?.[1];
  assert.equal(classOf('AMD Instinct MI355X'), 'mi355x-288gb');
  assert.equal(classOf('NVIDIA Rubin'), 'rubin-288gb');
  assert.equal(classOf('MI350X'), 'mi350x-288gb');
  assert.equal(classOf('MI300X'), 'mi300x-192gb');
  assert.equal(labelVramGb('H100 80 GiB'), 85.9);
  assert.equal(labelVramGb('H100 80 GB'), 80);
  assert.equal(labelVramGb('H100'), null);
});

let failed = 0;
for (const [name, fn] of checks) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name}\n     ${err.message}`);
  }
}
console.log(`${checks.length - failed}/${checks.length} checks passed`);
if (failed) process.exitCode = 1;
