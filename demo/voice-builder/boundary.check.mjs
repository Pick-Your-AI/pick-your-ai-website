// Offline checks: the accepted data boundary on every cloud route, context feasibility with and
// without volume, and price wording ("not published" only for status not_public).
// Run: node demo/voice-builder/boundary.check.mjs
import assert from 'node:assert/strict';
import { applyTurn, initialState } from './engine.js';
import { COLLECTIONS, deriveContext } from './providers.js';
import { resolve, makeContext, SLOT } from './domain.js';
import { buildBench, describeScene, sceneOf } from './bench/build.js';
import { priceGapWords } from './offers.js';
import catalog from './catalog.json' with { type: 'json' };
import schema from './schema.json' with { type: 'json' };
import phrasebook from './phrasebook.json' with { type: 'json' };

globalThis.matchMedia ??= () => ({
  matches: true,
  addEventListener() {},
  removeEventListener() {},
});

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n${e.stack}`);
  }
};

// The same path the UI takes: one real turn per answer, in the given order.
const turns = (acts) =>
  deriveContext(
    acts.reduce(
      (state, [slot, value]) => applyTurn(state, [{ type: 'set', slot, value }]).state,
      initialState(),
    ).values,
  );
const ids = (list) => list.map((x) => x.id);

await check('device_only: a held personal plan is not selectable, in either action order', () => {
  const afterBoundary = [
    ['dataBoundary', 'device_only'],
    ['route', 'assistant_app'],
    ['have', 'chatgpt-plus'],
    ['hostedPlan', 'chatgpt-plus'],
  ];
  const boundaryLast = [
    ['route', 'assistant_app'],
    ['have', 'chatgpt-plus'],
    ['hostedPlan', 'chatgpt-plus'],
    ['dataBoundary', 'device_only'],
  ];
  for (const acts of [afterBoundary, boundaryLast]) {
    const c = turns(acts);
    assert.equal(c.shortlist.filter((x) => x.kind === 'plan').length, 0);
    assert.ok(!['plan'].includes(c.candidate?.kind), 'a plan was selected under device_only');
    assert.ok(!ids(COLLECTIONS.plans(c)).includes('chatgpt-plus'));
  }
  const c = turns(afterBoundary);
  assert.ok(
    c.excluded.some((x) => x.key === 'plan:chatgpt-plus' && /leave this device/.test(x.why)),
  );
  // Positive: without the boundary the held plan is the candidate.
  const open = turns([
    ['route', 'assistant_app'],
    ['have', 'chatgpt-plus'],
    ['hostedPlan', 'chatgpt-plus'],
  ]);
  assert.equal(open.candidate?.id, 'chatgpt-plus');
});

await check('device_only: rentals are excluded, in either action order', () => {
  const rent = [
    ['route', 'rented_gpu'],
    ['model', 'gptoss120'],
    ['peakConcurrency', 64],
    ['hoursPerMonth', 100],
  ];
  for (const acts of [
    [['dataBoundary', 'device_only'], ...rent],
    [...rent, ['dataBoundary', 'device_only']],
  ]) {
    const c = turns(acts);
    assert.equal(
      c.values.dataBoundary === 'device_only' ? c.values.route : 'moved',
      c.values.route,
    );
    if (c.values.route === 'rented_gpu') {
      assert.equal(c.shortlist.length, 0);
      assert.ok(c.excluded.length > 0);
      assert.ok(c.excluded.every((x) => /leave this device/.test(x.why)));
      assert.equal(COLLECTIONS.rentals(c).length, 0);
    }
  }
  const open = turns(rent);
  assert.ok(open.shortlist.length > 0, 'rentals exist without the boundary');
  assert.ok(open.shortlist.every((x) => x.eligibility !== 'excluded'));
});

await check(
  'context: a known part of the request over the limit excludes, with or without volume',
  () => {
    const r7b = 'cohere:command-r7b';
    for (const volume of [[], [['requestsPerDay', 100]]]) {
      for (const part of [
        ['inputTokens', 200000],
        ['outputTokens', 150000],
      ]) {
        const c = turns([['route', 'model_api'], ...volume, part, ['apiModel', r7b]]);
        assert.equal(c.candidate, null, `${part[0]} ${volume.length ? 'with' : 'without'} volume`);
        assert.ok(!ids(c.shortlist).includes(r7b));
        assert.ok(!ids(c.notConfirmed).includes(r7b));
        assert.ok(COLLECTIONS.apiModels(c).every((x) => x.id !== r7b));
      }
    }
    // Positive: within the limit, or no request stated, it is eligible and selectable.
    const small = turns([
      ['route', 'model_api'],
      ['inputTokens', 1000],
      ['apiModel', r7b],
    ]);
    assert.equal(small.candidate?.id, r7b);
    const none = turns([
      ['route', 'model_api'],
      ['apiModel', r7b],
    ]);
    assert.equal(none.candidate?.id, r7b);
  },
);

await check(
  'context: exactly the limit on one size excludes; half a request is not a verified fit',
  () => {
    const r7b = 'cohere:command-r7b';
    for (const part of [
      ['inputTokens', 128000],
      ['outputTokens', 128000],
    ]) {
      const c = turns([['route', 'model_api'], part, ['apiModel', r7b]]);
      assert.equal(c.candidate, null, part[0]);
      assert.ok(!ids(c.shortlist).includes(r7b));
    }
    const half = turns([
      ['route', 'model_api'],
      ['inputTokens', 1000],
      ['apiModel', r7b],
    ]);
    assert.ok(!ids(half.shortlist).includes(r7b), 'half a request is not eligible');
    assert.equal(half.candidate?.eligibility, 'not_confirmed');
    assert.match(half.candidate.reasonText, /until you give the other size/);
    const whole = turns([
      ['route', 'model_api'],
      ['inputTokens', 1000],
      ['outputTokens', 500],
      ['apiModel', r7b],
    ]);
    assert.equal(whole.candidate?.id, r7b);
  },
);

await check(
  'context: no verified limit is not confirmed (hosted weights), with or without volume',
  () => {
    for (const volume of [[], [['requestsPerDay', 100]]]) {
      const c = turns([
        ['route', 'hosted_weights'],
        ['model', 'gptoss120'],
        ...volume,
        ['inputTokens', 200000],
        ['outputTokens', 500],
      ]);
      assert.ok(!c.shortlist.some((x) => x.key === 'endpoint:fireworks:gptoss120'));
      const nc = c.notConfirmed.find((x) => x.key === 'endpoint:fireworks:gptoss120');
      assert.ok(nc, 'fireworks is listed as not confirmed');
      assert.match(nc.reasonText, /context limit not confirmed/);
    }
    const none = turns([
      ['route', 'hosted_weights'],
      ['model', 'gptoss120'],
    ]);
    const open = COLLECTIONS.endpoints(none).find((x) => x.key === 'endpoint:fireworks:gptoss120');
    assert.equal(open?.eligibility, 'eligible');
  },
);

await check('price wording: "not published" only for status not_public', () => {
  assert.equal(priceGapWords('not_public'), 'price not published');
  for (const s of [null, undefined, 'unknown', 'not_verified', 'not_applicable'])
    assert.doesNotMatch(priceGapWords(s), /published/);
  assert.equal(phrasebook['sheet.price_unknown'], 'price unknown');
  assert.doesNotMatch(phrasebook['upfront.unknown'], /published/);
  assert.doesNotMatch(phrasebook['solutions.price_unknown'], /published/);
  // The solution item carries the catalog's status, and the schema words follow it.
  const hwFact = [];
  (function walk(n) {
    if (Array.isArray(n)) n.forEach(walk);
    else if (n && typeof n === 'object') {
      if (n.label === 'Hardware' && Array.isArray(n.value)) hwFact.push(n);
      Object.values(n).forEach(walk);
    }
  })(schema);
  assert.ok(hwFact.length > 0);
  const seen = new Set();
  const cases = ['glm53f', 'gptoss120'].flatMap((model) => {
    const c = deriveContext({ model, concurrency: 1, ctx: 32768 });
    return COLLECTIONS.solutions(c)
      .filter((x) => x.hardwareUsd == null)
      .map((item) => ({ c, item }));
  });
  assert.ok(cases.length > 0);
  for (const { c, item } of cases) {
    const status = catalog.hardware.find((h) => h.id === item.hwId).price.status;
    assert.equal(item.hardwareUsdStatus, status, item.hwId);
    seen.add(status);
    const env = { answers: {}, context: c, item };
    for (const f of hwFact) {
      const shown = resolve(f.value, { ...c, item }, env);
      assert.equal(/published/.test(shown), status === 'not_public', `${item.hwId}: ${shown}`);
      const said = resolve(f.spoken, { ...c, item }, env);
      assert.equal(/not published/.test(said), status === 'not_public', `${item.hwId}: ${said}`);
    }
  }
  assert.ok(seen.has('not_public') && seen.size > 1, [...seen].join());
});

await check('price wording: data sheet and comparison say "unknown" without a status', async () => {
  const { sheetData } = await import('./datasheet.js');
  const priceRow = (hw) =>
    sheetData(
      deriveContext({
        model: 'q36',
        hw,
        recipe: '4bit',
        engine: 'mlx',
        ctx: 32768,
        concurrency: 1,
      }),
    ).rows.find((r) => r.key === 'price').value;
  assert.equal(priceRow('studiom5max'), phrasebook['sheet.not_verified']);
  assert.equal(priceRow('studiom5u').includes('list'), true);
  // No result for the pair (nothing in the catalog says the price is unpublished): neutral words.
  assert.equal(priceRow('dgxstation'), phrasebook['sheet.price_unknown']);
  const dgx = sheetData(
    deriveContext({
      model: 'glm53f',
      hw: 'dgxstation',
      recipe: 'Q8_0',
      engine: 'llamacpp',
      ctx: 32768,
      concurrency: 1,
    }),
  );
  assert.equal(dgx.rows.find((r) => r.key === 'price').value, phrasebook['sheet.not_public']);
});

await check('device_only: a hybrid with an off-device leg is never ready, preset or shared', () => {
  const legs = 'own_server.restricted.50+model_api.public.50';
  const c = turns([
    ['org', 'company'],
    ['dataBoundary', 'device_only'],
    ['route', 'hybrid'],
    ['legs', 'own_server.restricted.+model_api.public.'],
    ['legs', legs],
  ]);
  assert.equal(c.legsReady, false);
  assert.equal(c.legsBlocked, true);
  assert.match(c.legsBlockedReason, /stay on your device/);
  assert.equal(c.legs.find((l) => l.route === 'model_api').blocked != null, true);
  assert.equal(c.legs.find((l) => l.route === 'own_server').blocked != null, true);
  // Positive: without the boundary the same split is ready.
  const open = turns([
    ['org', 'company'],
    ['dataBoundary', 'any'],
    ['route', 'hybrid'],
    ['legs', 'own_server.restricted.+model_api.public.'],
    ['legs', legs],
  ]);
  assert.equal(open.legsReady, true);
  assert.equal(open.legsBlocked, false);
});

await check('no_training: a rental with no privacy record is not_confirmed, never eligible', () => {
  const c = turns([
    ['dataBoundary', 'no_training'],
    ['route', 'rented_gpu'],
    ['model', 'gptoss120'],
    ['peakConcurrency', 64],
    ['hoursPerMonth', 100],
  ]);
  const all = [...c.shortlist, ...c.notConfirmed];
  assert.ok(all.length > 0, 'rentals are listed');
  assert.ok(all.every((x) => x.eligibility !== 'eligible'));
  assert.ok(
    all.every((x) => /no record of how this provider handles your data/.test(x.reasonText ?? '')),
  );
});

const stateOf = (acts) =>
  acts.reduce(
    (state, [slot, value]) => applyTurn(state, [{ type: 'set', slot, value }]).state,
    initialState(),
  );
const SERVER_API = 'own_server.restricted.+model_api.public.';

await check('device_only: the blocked hybrid draws no flow and no destination plate', () => {
  const c = makeContext(
    stateOf([
      ['org', 'company'],
      ['dataBoundary', 'device_only'],
      ['route', 'hybrid'],
      ['legs', SERVER_API],
      ['legs', 'own_server.restricted.50+model_api.public.50'],
    ]).values,
  );
  const keys = buildBench(c).parts.map((p) => p.key);
  assert.ok(!keys.some((k) => k.startsWith('hflow:')), keys.join('\n'));
  assert.ok(!keys.some((k) => /\|to /.test(k)), keys.join('\n'));
  assert.ok(sceneOf(c).legs.every((l) => l.blocked));
  assert.match(describeScene(sceneOf(c)), /cannot go to/);
});

await check('device_only: only this device passes; an own server leg is off-device too', () => {
  const c = makeContext(
    stateOf([
      ['org', 'company'],
      ['dataBoundary', 'device_only'],
      ['route', 'hybrid'],
      ['legs', SERVER_API],
      ['legs', 'own_server.restricted.+model_api.public.+own_device.public.'],
      ['legs', 'own_server.restricted.+own_device.public.'],
      ['legs', 'own_server.restricted.50+own_device.public.50'],
    ]).values,
  );
  assert.equal(c.legsBlocked, true);
  assert.equal(c.legsReady, false);
  assert.equal(c.legs.find((l) => l.route === 'own_server').blocked != null, true);
  assert.equal(c.legs.find((l) => l.route === 'own_device').blocked, undefined);
});

await check(
  'no_training: unconfirmed rentals sit apart, the question says why, legs not ready',
  () => {
    const base = [
      ['dataBoundary', 'no_training'],
      ['route', 'rented_gpu'],
      ['model', 'gptoss120'],
      ['peakConcurrency', 64],
      ['hoursPerMonth', 100],
    ];
    const c = makeContext(stateOf(base).values);
    assert.equal(c.shortlist.length, 0);
    assert.ok(c.notConfirmed.length > 0);
    assert.match(SLOT('rental').question(c), /train/);
    const h = makeContext(
      stateOf([
        ['org', 'company'],
        ['dataBoundary', 'no_training'],
        ['route', 'hybrid'],
        ['model', 'gptoss120'],
        ['peakConcurrency', 64],
        ['hoursPerMonth', 100],
        ['legs', SERVER_API],
        ['legs', 'own_server.restricted.+model_api.public.+rented_gpu.public.'],
        ['legs', 'own_server.restricted.+rented_gpu.public.'],
        ['legs', 'own_server.restricted.50+rented_gpu.public.50'],
      ]).values,
    );
    const leg = h.legs.find((l) => l.route === 'rented_gpu');
    assert.equal(leg.candidate, null);
    assert.equal(leg.unconfirmed, true);
    assert.equal(h.legsReady, false);
    assert.ok(sceneOf(h).legs.every((l) => !l.cand));
  },
);

await check(
  'no_training: a finished unconfirmed rental split says why it is not ready, not "not 100%"',
  () => {
    const h = makeContext(
      stateOf([
        ['org', 'company'],
        ['dataBoundary', 'no_training'],
        ['route', 'hybrid'],
        ['model', 'gptoss120'],
        ['peakConcurrency', 64],
        ['hoursPerMonth', 100],
        ['legs', SERVER_API],
        ['legs', 'own_server.restricted.+model_api.public.+rented_gpu.public.'],
        ['legs', 'own_server.restricted.+rented_gpu.public.'],
        ['legs', 'own_server.restricted.50+rented_gpu.public.50'],
      ]).values,
    );
    assert.equal(h.hybridTotal.shareSum, 100);
    const q = SLOT('legs').question(h);
    assert.doesNotMatch(q, /not 100%/);
    assert.match(q, /no record of how this provider handles your data/);
  },
);

await check(
  'a rental-only pool with an unconfirmed size leaves the hybrid not ready, with a reason',
  () => {
    const h = makeContext(
      stateOf([
        ['org', 'company'],
        ['route', 'hybrid'],
        ['model', 'glm53f'],
        ['peakConcurrency', 64],
        ['hoursPerMonth', 100],
        ['legs', SERVER_API],
        ['legs', 'own_server.restricted.+model_api.public.+rented_gpu.public.'],
        ['legs', 'own_server.restricted.+rented_gpu.public.'],
        ['legs', 'own_server.restricted.50+rented_gpu.public.50'],
      ]).values,
    );
    assert.equal(h.legsReady, false);
    assert.equal(h.legs.find((l) => l.route === 'rented_gpu').candidate, null);
    assert.match(SLOT('legs').question(h), /cache size is incomplete/);
  },
);

await check(
  'compare add-list: unconfirmed rentals are offered but never promoted up front',
  async () => {
    const { routeGroups } = await import('./compare.js');
    const c = makeContext(
      stateOf([
        ['dataBoundary', 'no_training'],
        ['route', 'rented_gpu'],
        ['model', 'gptoss120'],
        ['peakConcurrency', 64],
        ['hoursPerMonth', 100],
      ]).values,
    );
    const g = routeGroups(c).find((x) => x.route === 'rented_gpu');
    assert.ok(g.rest.length > 0, 'unconfirmed rentals stay offered for inspection');
    assert.ok(g.up.every((x) => x.eligibility === 'eligible'));
    assert.ok(g.rest.every((x) => x.eligibility === 'not_confirmed'));
  },
);

await check('lower-bound models: the version question says the cache size is incomplete', () => {
  const c = makeContext(
    stateOf([
      ['route', 'own_server'],
      ['model', 'glm53f'],
      ['hw', 'dgxstation'],
      ['engine', 'llamacpp'],
      ['ctx', 32768],
      ['concurrency', 4],
    ]).values,
  );
  assert.match(SLOT('recipe').question(c), /cache size .*can't confirm that any version fits/);
});

if (failed) {
  console.log(`${failed} failed`);
  process.exit(1);
}
console.log('boundary checks passed');
