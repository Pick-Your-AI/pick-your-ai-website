// Deterministic checks for offers.js and the offer snapshot files.
// Run: node demo/voice-builder/offers.check.mjs
import assert from 'node:assert/strict';
import {
  REQUIREMENTS,
  SNAPSHOT,
  apiModels,
  apiQuote,
  checklistFor,
  complianceFor,
  endpointsFor,
  facilityCost,
  facilityStates,
  impliedRequirements,
  onpremFor,
  openModels,
  plansFor,
  rentalGpus,
  rentalsFor,
  teamPlansFor,
} from './offers.js';
import plansFile from './offers/plans.json' with { type: 'json' };
import apiFile from './offers/api.json' with { type: 'json' };
import endpointsFile from './offers/endpoints.json' with { type: 'json' };
import rentalsFile from './offers/rentals.json' with { type: 'json' };
import teamAdminFile from './offers/team-admin.json' with { type: 'json' };
import complianceFile from './offers/compliance.json' with { type: 'json' };
import onpremFile from './offers/onprem.json' with { type: 'json' };
import facilityFile from './offers/facility.json' with { type: 'json' };
import checklistsFile from './offers/checklists.json' with { type: 'json' };
import catalog from './catalog.json' with { type: 'json' };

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
  ]) {
    assert.match(file.snapshot, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(file.market, 'US');
    assert.ok(file.rights.length > 20);
  }
  assert.deepEqual(Object.keys(SNAPSHOT).sort(), [
    'api',
    'checklists',
    'compliance',
    'endpoints',
    'facility',
    'onprem',
    'plans',
    'rentals',
    'teamAdmin',
  ]);
});

check('rights: no Vast.ai rows, no OpenRouter-derived sources', () => {
  assert.ok(rentalsFile.rentals.every((r) => r.provider !== 'vast' && !/vast\.ai/.test(r.source)));
  assert.ok(rentalsFile.providers.every((p) => p.id !== 'vast'));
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
  for (const r of rentalsFile.rentals) assert.ok(r.source && r.checked, r.id);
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
    assert.match(biz.why, /not used for training/);
    const plus = byId(list, 'chatgpt-plus');
    assert.equal(plus.eligibility, 'eligible');
    assert.match(plus.why, /turn it off/);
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
  assert.ok(fp4.length > 0 && fp4.every((e) => e.quantization.value === 'fp4'));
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
  const p5 = list.find((r) => r.sku === 'p5.48xlarge');
  assert.equal(p5.billing, 'per_instance');
  assert.equal(p5.gpus, 8);
  assert.equal(p5.units, 1);
  assert.ok(close(p5.monthly.amount, p5.instanceHour.value * 100));
  assert.match(p5.monthly.basis, /7 GPUs idle but billed/);
  const p5small = list.find((r) => r.sku === 'p5.4xlarge');
  assert.equal(p5small.gpus, 1);
  assert.ok(close(p5small.monthly.amount, p5small.instanceHour.value * 100));
  for (const r of list) rentalMath(r);
});

check('rentals: per-GPU billing scales with count; multi-GPU-only SKUs round up', () => {
  const list = rentalsFor({ gpu: 'H100 80GB', count: 3, hoursPerMonth: 100 });
  const runpod = list.find(
    (r) => r.provider === 'runpod' && r.billing === 'per_gpu' && r.gpusPerUnit.value === 1,
  );
  assert.equal(runpod.gpus, 3);
  assert.ok(close(runpod.monthly.amount, 3 * runpod.perGpuHour.value * 100));
  const lambda8 = list.find((r) => r.provider === 'lambda' && r.gpusPerUnit.value === 8);
  assert.equal(lambda8.gpus, 8);
  assert.ok(close(lambda8.instanceHour.value, 8 * lambda8.perGpuHour.value));
  assert.ok(close(lambda8.monthly.amount, lambda8.instanceHour.value * 100));
  const cluster = rentalsFor({ gpu: 'H100', count: 4, commitment: 'reserved' }).find((r) =>
    /1-click/.test(r.id),
  );
  assert.ok(cluster.gpus >= 16, 'cluster minimum applies');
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
    assert.deepEqual([ref.amount, ref.rate, ref.status], [null, 196.25, 'reference']);
    assert.match(ref.label, /not a price/);
    assert.ok(colo.monthly.unknowns.includes('colocation space and power fee (quote required)'));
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

let failed = 0;
for (const [name, fn] of checks) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`FAIL ${name}\n     ${err.message}`);
  }
}
console.log(`${checks.length - failed}/${checks.length} checks passed`);
if (failed) process.exitCode = 1;
