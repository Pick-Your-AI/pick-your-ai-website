// Deterministic checks for offers.js and the offer snapshot files.
// Run: node demo/voice-builder/offers.check.mjs
import assert from 'node:assert/strict';
import {
  SNAPSHOT,
  apiModels,
  apiQuote,
  endpointsFor,
  openModels,
  plansFor,
  rentalGpus,
  rentalsFor,
} from './offers.js';
import plansFile from './offers/plans.json' with { type: 'json' };
import apiFile from './offers/api.json' with { type: 'json' };
import endpointsFile from './offers/endpoints.json' with { type: 'json' };
import rentalsFile from './offers/rentals.json' with { type: 'json' };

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
  for (const file of [plansFile, apiFile, endpointsFile, rentalsFile]) {
    assert.match(file.snapshot, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(file.market, 'US');
    assert.ok(file.rights.length > 20);
  }
  assert.deepEqual(Object.keys(SNAPSHOT).sort(), ['api', 'endpoints', 'plans', 'rentals']);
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

check('pure: repeated calls return equal, independent results', () => {
  const a = plansFor({ needs: ['writing'] });
  a[0].monthlyCost.unknowns.push('mutated');
  a[0].entitlements[0].value = 'mutated';
  assert.deepEqual(plansFor({ needs: ['writing'] }), plansFor({ needs: ['writing'] }));
  assert.notEqual(plansFor({ needs: ['writing'] })[0].entitlements[0].value, 'mutated');
  assert.deepEqual(rentalsFor({ gpu: 'L40S' }), rentalsFor({ gpu: 'L40S' }));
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
