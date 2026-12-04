// Edge-case checks for capacity.js. Run: node demo/voice-builder/capacity.check.mjs
import assert from 'node:assert/strict';
import { capacityOf, capacityGrid, rentalRuns, rentalSpeedOf, solve } from './capacity.js';
import { COLLECTIONS, deriveContext, rentalPlacement } from './providers.js';
import { sceneOf } from './bench/build.js';
import { applyTurn, initialState } from './engine.js';
import catalog from './catalog.json' with { type: 'json' };
import { decodeRate, machineOf, placeArtifact } from './estimator.js';
import * as est from './estimator.js';

const checks = [];
const check = (name, fn) => checks.push([name, fn]);
const close = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));

check('unknown list price is null, not 0', () => {
  for (const hwId of ['pro6000', 'strixhalo', 'rtxproserver']) {
    const r = capacityOf({ modelId: 'q36', hwId, ram: 64, contextTokens: 32768 });
    assert.equal(r.hardwareUsd, null, hwId);
  }
  const known = capacityOf({
    modelId: 'q36',
    hwId: 'desktop5090',
    ram: 64,
    count: 2,
    engineId: 'vllm',
    recipe: 'FP8',
  });
  assert.equal(known.hardwareUsd, 2 * 1999);
});

check('unknown power gives null electricity, not 0', () => {
  const r = capacityOf({ modelId: 'q36', hwId: 'm5max', recipe: '4bit', engineId: 'mlx' });
  assert.equal(r.powerW, null);
  assert.equal(r.electricityUsdPerHour, null);
  assert.equal(r.usdPerMillionTokens, null);
});

check('model too big: fits false with a reason', () => {
  const r = capacityOf({ modelId: 'q24t', hwId: 'desktop5090', ram: 64, engineId: 'llamacpp' });
  assert.equal(r.fits, false);
  assert.equal(r.reasonCode, 'too_big');
  assert.ok(r.reason);
  assert.equal(r.perStreamTps, null);
});

check('concurrency above maxConcurrency is not feasible', () => {
  const base = {
    modelId: 'q36',
    recipe: 'UD-Q4_K_M',
    hwId: 'desktop5090',
    ram: 64,
    engineId: 'llamacpp',
    contextTokens: 131072,
  };
  const max = capacityOf(base).maxConcurrency;
  assert.ok(max > 1);
  assert.equal(capacityOf({ ...base, concurrency: max }).fits, true);
  const over = capacityOf({ ...base, concurrency: max + 1 });
  assert.equal(over.fits, false);
  assert.equal(over.reasonCode, 'concurrency');
  assert.equal(over.perStreamTps, null);
});

check('engine without batching: aggregate equals per-stream', () => {
  const base = { modelId: 'q36', recipe: '4bit', hwId: 'm5max', engineId: 'lmstudio' };
  const one = capacityOf(base);
  assert.equal(one.batching, false);
  assert.equal(one.fits, true);
  assert.equal(one.aggregateTps, one.perStreamTps);
  assert.equal(one.maxConcurrency, 1);
  const two = capacityOf({ ...base, concurrency: 2 });
  assert.equal(two.fits, false);
  assert.equal(two.reasonCode, 'engine_limit');
  assert.equal(two.aggregateTps, two.perStreamTps);
});

check('replicas scale linearly', () => {
  const base = {
    modelId: 'qflash',
    recipe: '4bit',
    hwId: 'studiom5u',
    engineId: 'mlx',
    contextTokens: 65536,
  };
  const a = capacityOf({ ...base, count: 1, concurrency: 6 });
  const b = capacityOf({ ...base, count: 3, concurrency: 18 });
  assert.ok(a.fits && b.fits);
  assert.ok(close(b.perStreamTps, a.perStreamTps));
  assert.ok(close(b.aggregateTps, 3 * a.aggregateTps));
  assert.equal(b.maxConcurrency, 3 * a.maxConcurrency);
  assert.equal(b.powerW, 3 * a.powerW);
  assert.equal(b.hardwareUsd, 3 * a.hardwareUsd);
});

check('engine that cannot run the version: fits false, no throw', () => {
  const r = capacityOf({
    modelId: 'q36',
    recipe: '4bit',
    hwId: 'desktop5090',
    ram: 64,
    engineId: 'vllm',
  });
  assert.equal(r.fits, false);
  assert.equal(r.reasonCode, 'engine_incompatible');
  assert.equal(capacityOf({ modelId: 'nope', hwId: 'm5max' }).reasonCode, 'unknown_model');
});

check('each engine decodes at its measured class efficiency; MoE layers add their cost', () => {
  const engine = (id) => catalog.engines.find((e) => e.id === id);
  const model = (id) => catalog.models.find((m) => m.id === id);
  const hw = (id, e) =>
    machineOf(
      catalog.hardware.find((h) => h.id === id),
      { ram: 128, engine: e && engine(e) },
    );
  const rate = (m, q, h, e) => {
    const mm = model(m);
    const a = mm.artifacts.find((x) => x.q === q);
    const w = hw(h, e);
    return decodeRate(mm, placeArtifact(mm, a, w, { contextTokens: 4096 }), w);
  };
  const dense = rate('q27', 'FP8', 'pro6000', 'vllm');
  const cls = engine('vllm').calibration.classes['nvidia-workstation'];
  assert.equal(dense.efficiency, cls.decodeEfficiency);
  assert.equal(dense.speedClass, 'nvidia-workstation');
  assert.equal(dense.stepSeconds, 0);
  assert.ok(
    close(
      1 / dense.perStream,
      Math.max(dense.peakSeconds / cls.decodeEfficiency, dense.computeSeconds),
    ),
  );
  const moe = rate('q36', 'FP8', 'pro6000', 'vllm');
  // Every block of the MoE model pays the class's per-MoE-layer cost.
  assert.ok(close(moe.stepSeconds, (model('q36').shape.blocks * cls.moeLayerUs) / 1e6));
  assert.ok(
    close(
      1 / moe.perStream,
      Math.max(moe.peakSeconds / cls.decodeEfficiency, moe.computeSeconds) + moe.stepSeconds,
    ),
  );
  // No engine chosen yet: the fastest engine that runs the file on that machine.
  const open = rate('q36', 'UD-Q4_K_M', 'desktop5090', null);
  const each = ['llamacpp', 'ollama', 'lmstudio', 'vllm'].map(
    (e) => rate('q36', 'UD-Q4_K_M', 'desktop5090', e).perStream,
  );
  assert.ok(close(open.perStream, Math.max(...each)));
  for (const e of catalog.engines) {
    assert.ok(e.decodeEfficiency > 0 && e.decodeEfficiency <= 1, e.id);
    assert.ok(e.calibration?.source && e.calibration?.note, e.id);
  }
});

check('single stream matches the bench readout', () => {
  const values = {
    model: 'qflash',
    hw: 'studiom5u',
    recipe: 'UD-Q4_K_XL',
    ctx: 262144,
    engine: 'llamacpp',
  };
  const ch = deriveContext(values).chosen;
  const r = capacityOf({
    modelId: 'qflash',
    recipe: 'UD-Q4_K_XL',
    hwId: 'studiom5u',
    engineId: 'llamacpp',
    contextTokens: 262144,
  });
  assert.ok(close(r.memory.usedGb, ch.gpuGb));
  assert.equal(r.memory.capacityGb, ch.capacityGb);
  assert.ok(close(r.perStreamTps, ch.tps));
});

check('measured badge follows the placed KV cache: a default-cache run never backs kv8', () => {
  const base = { model: 'q27', recipe: '4bit', engine: 'mlx', hw: 'studiom5u', ctx: 32768 };
  const plain = deriveContext(base).chosen.measured;
  assert.equal(plain?.match, 'exact');
  assert.equal(plain.tps, 54.7);
  assert.equal(deriveContext({ ...base, kv: 'f16' }).chosen.measured?.tps, 54.7);
  assert.equal(deriveContext({ ...base, kv: 'kv8' }).chosen.measured, null);
  assert.equal(deriveContext({ ...base, kv: 'kv4' }).chosen.measured, null);
  const gauge = (kv) =>
    capacityOf({
      modelId: 'q27',
      recipe: '4bit',
      hwId: 'studiom5u',
      engineId: 'mlx',
      contextTokens: 32768,
      kvCache: kv,
    }).measured;
  assert.equal(gauge(null)?.tps, 54.7);
  assert.equal(gauge('kv8'), null);
});

check('candidates: price scales with machines; server load honors the reserve', () => {
  const two = deriveContext({
    route: 'own_server',
    model: 'q36',
    hw: 'm5max',
    count: 2,
    ram: 128,
    recipe: '4bit',
    engine: 'mlx',
    ctx: 32768,
    concurrency: 1,
    peakConcurrency: 1,
  });
  const rated = capacityOf({
    modelId: 'q36',
    recipe: '4bit',
    hwId: 'm5max',
    ram: 128,
    engineId: 'mlx',
    contextTokens: 32768,
    count: 2,
  });
  assert.equal(two.routeTops.own_device.upfront.amount, rated.hardwareUsd);
  const own = {
    route: 'own_server',
    model: 'q35b',
    hw: 'desktop4090',
    ram: 64,
    recipe: 'Q8_0',
    engine: 'llamacpp',
    concurrency: 1,
    peakConcurrency: 1,
    ctx: 32768,
    count: 1,
    reserve: true,
  };
  const c = deriveContext(own);
  assert.ok(close(c.routeTops.own_server.load.atTarget.tps, c.chosen.tps));
});

check('candidates: API fit, boundary, compliance and team plans follow the request', () => {
  const ids = (c) => c.shortlist.map((x) => x.id);
  // Where an API landed: selectable, listed as not confirmed, left out (with its reason), or absent.
  const bucket = (c, id) =>
    c.shortlist.some((x) => x.id === id)
      ? 'eligible'
      : c.notConfirmed.some((x) => x.id === id)
        ? 'not_confirmed'
        : c.excluded.some((x) => x.key === `api:${id}`)
          ? 'excluded'
          : 'absent';
  const why = (c, id) => c.excluded.find((x) => x.key === `api:${id}`)?.why;
  // Choosing a model the way the app does: a turn sets the slot, the context reads the values.
  const pick = (values, id) =>
    deriveContext(
      applyTurn(
        initialState(),
        Object.entries({ ...values, apiModel: id }).map(([slot, value]) => ({
          type: 'set',
          slot,
          value,
        })),
      ).state.values,
    );
  const api = { route: 'model_api', requestsPerDay: 100, inputTokens: 200000, outputTokens: 500 };
  const cohere = 'cohere:command-r7b';
  // Over the published 128K limit: excluded with its reason, never selectable; an unrelated
  // unresolved requirement (BAA) or a missing volume does not undo that.
  const over = deriveContext(api);
  assert.equal(bucket(over, cohere), 'excluded');
  assert.match(why(over, cohere), /exceeds the 128000-token context limit/);
  assert.equal(pick(api, cohere).candidate, null);
  assert.equal(pick({ ...api, requirements: 'baa' }, cohere).candidate, null);
  assert.equal(bucket(deriveContext({ ...api, requirements: 'baa' }), cohere), 'excluded');
  const noVolume = { route: 'model_api', inputTokens: 200000, outputTokens: 500 };
  const plus = 'cohere:command-a-plus';
  assert.equal(bucket(deriveContext(noVolume), plus), 'excluded');
  assert.equal(pick(noVolume, plus).candidate, null);
  // A request of known size against a context limit that is not published: not confirmed.
  const nova = 'amazon-nova:amazon.nova-2-lite';
  assert.equal(bucket(over, nova), 'not_confirmed');
  assert.equal(pick(api, nova).candidate.eligibility, 'not_confirmed');
  assert.equal(pick(api, nova).candidate.fits, null);
  const small = { ...api, inputTokens: 2000 };
  // Device-only: every API is out, each with a visible reason, and none is selectable.
  const device = deriveContext({ ...small, dataBoundary: 'device_only' });
  assert.equal(device.shortlist.length, 0);
  assert.equal(device.notConfirmed.length, 0);
  assert.ok(device.excluded.length > 0);
  assert.match(why(device, cohere), /leave this device/);
  assert.match(why(device, 'anthropic:claude-haiku-5-5'), /leave this device/);
  assert.equal(pick({ ...small, dataBoundary: 'device_only' }, cohere).candidate, null);
  // No training: each vendor's sourced no_training outcome (compliance.json) decides.
  const nt = { ...small, dataBoundary: 'no_training' };
  const ntc = deriveContext(nt);
  assert.equal(bucket(ntc, 'anthropic:claude-haiku-5-5'), 'eligible');
  assert.equal(bucket(ntc, 'openai:gpt-6-luna'), 'eligible');
  assert.equal(bucket(ntc, cohere), 'not_confirmed');
  assert.equal(bucket(ntc, 'deepseek:deepseek-flash'), 'excluded');
  assert.equal(pick(nt, 'deepseek:deepseek-flash').candidate, null);
  assert.equal(pick(nt, cohere).candidate.eligibility, 'not_confirmed');
  assert.equal(pick(nt, 'anthropic:claude-haiku-5-5').candidate.eligibility, 'eligible');
  // A hard requirement: Command R7B has no FedRAMP statement and is not selectable as eligible.
  const fed = pick({ ...small, requirements: 'fedramp_moderate' }, cohere);
  assert.notEqual(fed.candidate?.eligibility, 'eligible');
  assert.ok(!ids(fed).includes(cohere));
  // Team plans: each part of the request is evaluated on its own, held plans included.
  const team = { route: 'assistant_app', org: 'team', seats: 5 };
  const teamBucket = (c, id) =>
    c.shortlist.some((x) => x.id === id)
      ? 'eligible'
      : c.notConfirmed.some((x) => x.id === id)
        ? 'not_confirmed'
        : c.excluded.some((x) => x.key === `plan:${id}`)
          ? 'excluded'
          : 'absent';
  const ws = 'workspace-business-starter';
  const dev = deriveContext({ ...team, dataBoundary: 'device_only', have: ws });
  assert.equal(dev.shortlist.length, 0);
  assert.equal(teamBucket(dev, ws), 'excluded');
  assert.match(dev.excluded.find((x) => x.key === `plan:${ws}`).why, /leave this device/);
  const free = deriveContext({ ...team, spendPreference: 'free' });
  assert.equal(free.shortlist.length, 0);
  assert.equal(teamBucket(free, ws), 'excluded');
  assert.equal(free.excluded.find((x) => x.key === `plan:${ws}`).why, 'paid plan');
  assert.match(free.excluded.find((x) => x.key === 'plan:grok-business').why, /sales-led/);
  const docs = deriveContext({ ...team, needs: 'documents' });
  assert.equal(teamBucket(docs, ws), 'not_confirmed');
  assert.equal(teamBucket(docs, 'mistral-team'), 'eligible');
  assert.match(docs.notConfirmed.find((x) => x.id === ws).reasonText, /reading your files/);
  const bounded = deriveContext({ ...team, dataBoundary: 'no_training' });
  assert.equal(teamBucket(bounded, 'grok-business'), 'not_confirmed');
  const rent = deriveContext({
    route: 'rented_gpu',
    model: 'llama70',
    peakConcurrency: 32,
    hoursPerMonth: 100,
  });
  assert.ok(rent.shortlist.length > 0);
});

check('rentalPlacement: the offer’s recorded GPU memory counts, not its card class', () => {
  // SYNTHETIC offers (not from the snapshot): the card class is a 288 GB B300, the recorded
  // per-GPU memory is smaller. Ignoring r.vramGb would make every one of them fit.
  const entry = catalog.models.find((m) => m.id === 'gptoss120');
  const artifact = entry.artifacts.find((a) => a.gb > 200 && a.gb < 288);
  assert.ok(artifact, 'fixture needs a 200-288 GB file');
  const offer = (vramGb, per, units = 1) => ({
    vramGb,
    gpusPerUnit: { value: per },
    units,
  });
  assert.equal(rentalPlacement(entry, artifact, offer(24, 1), 288, 1), null);
  assert.equal(rentalPlacement(entry, artifact, offer(96, 2), 288, 1), null);
  const ok = rentalPlacement(entry, artifact, offer(144, 2), 288, 1);
  assert.ok(ok);
  assert.equal(ok.unitVramGb, 288);
  assert.equal(ok.perGpu, 144);
  // No recorded value: the card class is the fallback.
  assert.ok(rentalPlacement(entry, artifact, { gpusPerUnit: { value: 1 } }, 288, 1));
});

check('rentals: the scene draws every billed GPU at its real memory', () => {
  const c = deriveContext({
    model: 'gptoss120',
    route: 'rented_gpu',
    peakConcurrency: 64,
    hoursPerMonth: 100,
  });
  const cand = COLLECTIONS.rentals(c).find(
    (x) => x.id === 'uc:b300|everxcloud|datacenter|on_demand|1',
  );
  assert.ok(cand);
  const scene = sceneOf({ route: 'rented_gpu', shortlist: [cand], candidate: cand, values: {} });
  assert.equal(scene.rental.gpus, 2);
  assert.equal(scene.rental.vram, 288);
});

check('rentals: replica counts beyond the first guess are enumerated', () => {
  // 87 sessions: one copy is 234.66 GB + 1.2127 GB per session, so a 288 GB card holds
  // 43 sessions; three 1-GPU units (29 each) work, two (44 each) do not.
  const list = rentalsOf('gptoss120', 87);
  const three = list.find((x) => x.id === 'uc:b300|everxcloud|datacenter|on_demand|1');
  assert.ok(three, 'EverxCloud B300 must not be dropped');
  assert.equal(factOf(three, 'replicas').value, 3);
  assert.equal(factOf(three, 'gpus').value, 3);
  assert.ok(factOf(three, 'need').freeGb >= 0);
});

check(
  'more sessions: per-stream falls; aggregate rises while the cache stays in GPU memory',
  () => {
    const grid = capacityGrid(
      { modelId: 'q36', recipe: 'UD-Q4_K_M', hwId: 'desktop5090', ram: 64, engineId: 'llamacpp' },
      { contexts: [32768], concurrencies: [1, 4, 8, 16, 32] },
    );
    for (let i = 1; i < grid.length; i++) {
      assert.ok(grid[i].perStreamTps < grid[i - 1].perStreamTps);
      if (grid[i].memory.offloadedGb === 0)
        assert.ok(grid[i].aggregateTps > grid[i - 1].aggregateTps);
    }
    // Spilling the cache to system RAM (llama.cpp offload) costs more than batching gains.
    assert.ok(grid.at(-1).memory.offloadedGb > 0);
    assert.ok(grid.at(-1).aggregateTps < grid[2].aggregateTps);
  },
);

check('solve: every result meets the requirement, cheapest known price first', () => {
  const need = { modelId: 'qflash', concurrency: 512, contextTokens: 262144 };
  const out = solve(need);
  assert.ok(out.length > 0 || out.reasonCode);
  for (const s of out) {
    assert.equal(s.result.fits, true);
    assert.ok(s.result.perStreamTps >= 10);
    assert.ok(s.result.maxConcurrency >= need.concurrency);
  }
  const small = solve({ modelId: 'q36', concurrency: 8, contextTokens: 32768 });
  const prices = small.map((s) => s.result.hardwareUsd);
  const firstNull = prices.indexOf(null);
  const known = firstNull < 0 ? prices : prices.slice(0, firstNull);
  assert.deepEqual(
    known,
    [...known].sort((a, b) => a - b),
  );
  if (firstNull >= 0) assert.ok(prices.slice(firstNull).every((p) => p === null));
  const none = solve({ modelId: 'qflash', concurrency: 100000, contextTokens: 262144 });
  assert.equal(none.length, 0);
  assert.ok(none.reasonCode && none.reason);
});

check('solve only offers builds that serve every session at full context', () => {
  const concurrency = 8;
  const out = solve({ modelId: 'q36', contextTokens: 131072, concurrency });
  assert.ok(out.length > 0);
  for (const o of out) assert.ok(o.result.usableConcurrency >= concurrency);
});

const rentalsOf = (model, peakConcurrency = 1) =>
  COLLECTIONS.rentals(
    deriveContext({ model, route: 'rented_gpu', peakConcurrency, hoursPerMonth: 100 }),
  );
const factOf = (x, key) => x.facts.find((f) => f.key === key);

check('rentals: a billed unit holds the whole model; separate units are never one machine', () => {
  const list = rentalsOf('glm53f');
  const ids = list.map((x) => x.id);
  // Two 1-GPU 288 GB units cannot hold the 328 GB file; one 2-GPU instance can.
  assert.ok(!ids.includes('uc:b300|everxcloud|datacenter|on_demand|1'));
  const two = list.find((x) => x.id === 'uc:b300|lium|community|on_demand|2');
  assert.ok(two);
  assert.equal(factOf(two, 'gpus').value, 2);
  assert.equal(factOf(two, 'vram').value, 576);
  assert.equal(factOf(two, 'replicas').value, 1);
  assert.ok(factOf(two, 'need').value <= factOf(two, 'vram').value);
  assert.ok(list.length > 0);
  for (const x of list) assert.ok(factOf(x, 'need').freeGb >= 0, x.id);
});

check('rentals: independent replicas each hold a full model and share the sessions', () => {
  const list = rentalsOf('gptoss120', 64);
  const two = list.find((x) => x.id === 'uc:b300|everxcloud|datacenter|on_demand|1');
  assert.ok(two);
  assert.equal(factOf(two, 'gpus').value, 2);
  assert.equal(factOf(two, 'replicas').value, 2);
  assert.equal(factOf(two, 'vram').value, 288);
  assert.match(factOf(two, 'replicas').note, /serving 32 sessions/);
  assert.ok(factOf(two, 'need').freeGb >= 0);
});

check('rentals: the file is one an engine runs on the card, never MLX on NVIDIA', () => {
  for (const model of ['ornith35', 'qcoder']) {
    const list = rentalsOf(model);
    assert.ok(list.length > 0, model);
    for (const x of list) {
      const format = factOf(x, 'need').format;
      assert.ok(['safetensors', 'gguf'].includes(format), `${model} ${x.id} ${format}`);
    }
  }
  const mlx = catalog.models
    .find((m) => m.id === 'ornith9')
    .artifacts.find((a) => a.format === 'mlx');
  assert.equal(rentalRuns({ gpu: 'l40s-48gb', vramGb: 48, artifact: mlx }), false);
  assert.equal(
    rentalSpeedOf({ modelId: 'ornith9', artifact: mlx, gpu: 'l40s-48gb', vramGb: 48 }),
    null,
  );
});

check('rentalSpeedOf: confidence is the weakest input, including the rate', () => {
  const q4 = catalog.models.find((m) => m.id === 'ornith9').artifacts.find((a) => a.q === 'Q4_K_M');
  const r = rentalSpeedOf({ modelId: 'ornith9', artifact: q4, gpu: 'l40s-48gb', vramGb: 48 });
  assert.equal(r.terms.confidence, 'low');
  assert.equal(r.confidence, 'low');
});

// ---- model data: dense / MoE kinds, window-limited KV, NVFP4, fixed host memory, price/power ----
const MODEL = (id) => catalog.models.find((m) => m.id === id);
const HW = (id) => catalog.hardware.find((h) => h.id === id);
const ENG = (id) => catalog.engines.find((e) => e.id === id);
const rateOn = (model, hwId, engineId, recipe) => {
  const hw = machineOf(HW(hwId), { ram: 64, engine: ENG(engineId) });
  const artifact = model.artifacts.find((a) => a.q === recipe);
  const p = placeArtifact(model, artifact, hw, { contextTokens: 8192, sessions: 1 });
  return { p, rate: decodeRate(model, p, hw) };
};

check(
  'dense models with experts:null pay no MoE routing cost; unknown MoE keeps its semantics',
  () => {
    for (const id of ['gemma12', 'ornith9', 'granite30', 'lfm3'])
      assert.equal(est.moeKindOf(MODEL(id)), 'dense', id);
    // Even a dense record that sets experts:null (not omits it) is dense.
    const nulled = { ...MODEL('gemma12'), experts: null };
    assert.equal(est.moeKindOf(nulled), 'dense');
    const a = rateOn(nulled, 'rx9070xt', 'llamacpp', 'Q4_K_M').rate;
    const b = rateOn(MODEL('gemma12'), 'rx9070xt', 'llamacpp', 'Q4_K_M').rate;
    assert.equal(a.moeLayerUs, 0);
    assert.equal(a.perStream, b.perStream);
    // Unknown MoE (counts not recorded) and known MoE are not dense.
    assert.equal(est.moeKindOf(MODEL('q24t')), 'unknown');
    assert.equal(est.moeKindOf(MODEL('nemobolt74')), 'unknown');
    assert.equal(est.moeKindOf(MODEL('q36')), 'known');
    assert.equal(est.weightsReadGb(MODEL('q24t'), MODEL('q24t').artifacts[0], 2), null);
    // The UI-facing speed: the 9070 XT run of Gemma 12B is the dense one, 65 tok/s not 46.
    const r = capacityOf({
      modelId: 'gemma12',
      hwId: 'rx9070xt',
      ram: 64,
      recipe: 'Q4_K_M',
      engineId: 'llamacpp',
    });
    assert.ok(r.perStreamTps > 60, String(r.perStreamTps));
  },
);

check('a mixed stack pays the MoE step only for its MoE layers (Bolt: 40 of 88 blocks)', () => {
  const bolt = MODEL('nemobolt74');
  assert.equal(bolt.shape.moeBlocks, 40);
  assert.equal(MODEL('nemolight').shape.moeBlocks, 23);
  const { rate } = rateOn(bolt, 'pro6000', 'llamacpp', 'Q8_0');
  assert.ok(rate.moeLayerUs > 0);
  assert.ok(close(rate.stepSeconds, (88 * rate.layerUs + 40 * rate.moeLayerUs) / 1e6));
});

check(
  'sliding-window KV is a second term capped at the window (Gemma 12B, LFM3, Ergo, Inkling)',
  () => {
    const g = MODEL('gemma12');
    const globalAt = (t) => (2 * 8 * 1 * 512 * t * 2) / 1e9;
    const localAt = (t) => (2 * 40 * 8 * 256 * Math.min(t, 1024) * 2) / 1e9;
    assert.ok(close(est.kvCacheGb(g, 4096), globalAt(4096) + localAt(4096)));
    // Past the window only the global layers grow.
    assert.ok(
      close(est.kvCacheGb(g, 262144) - est.kvCacheGb(g, 4096), globalAt(262144) - globalAt(4096)),
    );
    for (const id of ['lfm3', 'ergo', 'ink2mini']) {
      const w = MODEL(id).kv.window;
      assert.ok(w.layers > 0 && w.tokens > 0, id);
      const small = est.kvCacheGb(MODEL(id), w.tokens);
      const nowin = est.kvCacheGb({ kv: { ...MODEL(id).kv, window: undefined } }, w.tokens);
      assert.ok(small > nowin, id);
    }
    // Capacity on 16 GB, Q8_0, 4,096 tokens: one session sits in VRAM; 16 sessions' caches (6.44 GB,
    // not 1.07 GB) no longer fit with the weights, so part spills.
    const at = (concurrency) =>
      capacityOf({
        modelId: 'gemma12',
        hwId: 'desktop5060ti',
        ram: 32,
        recipe: 'Q8_0',
        engineId: 'llamacpp',
        contextTokens: 4096,
        concurrency,
      });
    const one = at(1);
    const many = at(16);
    assert.ok(close(many.memory.kvPerSessionGb, localAt(4096) + globalAt(4096)));
    assert.ok(!(one.memory.offloadedGb > 0));
    assert.ok(many.memory.offloadedGb > 4);
  },
);

check('an NVFP4 file is refused where its backend is absent, in the rate too', () => {
  const o9 = MODEL('ornith9');
  const nv = o9.artifacts.find((a) => a.q === 'NVFP4');
  const amd = machineOf(HW('r9700'), { ram: 64, engine: ENG('vllm') });
  const nvidia = machineOf(HW('desktop5090'), { ram: 64, engine: ENG('vllm') });
  assert.equal(est.runs(ENG('vllm'), nv, amd), false);
  assert.equal(est.enginesFor(amd, nv, null).length, 0);
  assert.equal(est.runs(ENG('vllm'), nv, nvidia), true);
  assert.equal(
    capacityOf({
      modelId: 'ornith9',
      hwId: 'r9700',
      ram: 64,
      recipe: 'NVFP4',
      engineId: 'vllm',
      contextTokens: 32768,
      concurrency: 2,
    }).reasonCode,
    'engine_incompatible',
  );
  // The explicitly chosen engine does not bypass it in the rate calculation.
  const p = placeArtifact(o9, nv, amd, { contextTokens: 32768, sessions: 2, speed: false });
  assert.equal(decodeRate(o9, p, amd), null);
  assert.ok(
    decodeRate(
      o9,
      placeArtifact(o9, nv, nvidia, { contextTokens: 32768, sessions: 2, speed: false }),
      nvidia,
    ) != null,
  );
});

check('DGX Station: fixed 496 GB host memory takes a spill, its speed stays unknown', () => {
  const base = HW('dgxstation');
  assert.equal(base.ramConfigurable, false);
  assert.equal(base.hostRamGb, 496);
  const hw = machineOf(base, { engine: ENG('llamacpp') });
  assert.equal(hw.ramGb, 496);
  assert.equal(hw.hostMemory.gbs, 396);
  assert.equal(hw.hostMemory.assumed, false);
  // 342 GB needed, 252 GB of HBM: a spill, not an impossibility.
  const r = capacityOf({
    modelId: 'glm53f',
    hwId: 'dgxstation',
    recipe: 'Q8_0',
    engineId: 'llamacpp',
    contextTokens: 32768,
  });
  assert.notEqual(r.reasonCode, 'too_big');
  assert.ok(r.memory.offloadedGb > 80, String(r.memory.offloadedGb));
  assert.equal(r.perStreamTps, null);
  // Beyond 252 + 496 GB it is still too big.
  const big = capacityOf({
    modelId: 'kimi31',
    hwId: 'dgxstation',
    recipe: MODEL('kimi31').artifacts.at(-1).q,
    engineId: 'llamacpp',
  });
  assert.equal(big.fits, false);
  // The vendor FP16 rate is recorded, as an assumption about its sparsity convention.
  assert.equal(base.tflopsFp16, 2500);
  assert.match(base.tflopsFp16Note, /^\[assumption\]/);
});

check(
  'Mac Studio M5 Max power is unknown, not another SKU\'s; unverified prices are not "not public"',
  () => {
    const s = capacityOf({ modelId: 'q36', hwId: 'studiom5max', recipe: '4bit', engineId: 'mlx' });
    assert.equal(s.powerW, null);
    assert.equal(s.electricityUsdPerHour, null);
    assert.equal(s.hardwareUsdStatus, 'not_verified');
    assert.equal(HW('studiom5max').power.proxy.assumption, true);
    // Positive: the SKU Apple did measure keeps its power and price.
    const u = capacityOf({ modelId: 'q36', hwId: 'studiom5u', recipe: '4bit', engineId: 'mlx' });
    assert.equal(u.powerW, 385);
    assert.equal(u.hardwareUsdStatus, null);
    assert.equal(
      capacityOf({ modelId: 'q36', hwId: 'dgxstation', recipe: 'Q8_0', engineId: 'llamacpp' })
        .hardwareUsdStatus,
      'not_public',
    );
    for (const id of ['studiom5max', 'mbpm5pro', 'minim6', 'hpz2g1a'])
      assert.equal(HW(id).price.status, 'not_verified', id);
    for (const h of catalog.hardware) {
      if (h.price?.usd != null) continue;
      assert.ok(['not_public', 'not_verified', 'not_applicable'].includes(h.price?.status), h.id);
      if (/not read|not checked|refused/.test(h.price.basis))
        assert.equal(h.price.status, 'not_verified', h.id);
    }
  },
);

check('a placement carries its own speed confidence; unknown speed is never calibrated', () => {
  const row = COLLECTIONS.hardware(
    deriveContext({ model: 'q36', hw: 'dgxb200', engine: 'vllm', ctx: 32768 }),
  ).find((h) => h.id === 'dgxb200');
  assert.equal(row.modelFits, true);
  assert.equal(row.modelCalibrated, false);
  const q36 = MODEL('q36');
  const tp = rateOn(q36, 'dgxb200', 'vllm', 'FP8');
  assert.equal(tp.p.speedConfidence, 'low');
  assert.equal(tp.p.speedCalibrated, false);
  assert.equal(tp.rate.calibrated, false);
  const one = rateOn(q36, 'desktop5090', 'llamacpp', 'UD-Q4_K_M');
  assert.equal(one.p.speedCalibrated, true);
  assert.equal(one.p.speedEngineId, 'llamacpp');
  const none = placeArtifact(
    MODEL('glm53f'),
    MODEL('glm53f').artifacts.find((a) => a.q === 'Q8_0'),
    machineOf(HW('dgxstation'), { engine: ENG('llamacpp') }),
    { contextTokens: 32768, sessions: 1 },
  );
  assert.equal(none.tps, null);
  assert.equal(none.speedCalibrated, false);
  assert.equal(none.speedConfidence, null);
});

check(
  'recurrent state: sized from the config where its dtype is sourced, a lower bound where not',
  () => {
    // Qwen3.6: 30 linear layers, 32 value heads x 128 x 128 float32 plus the convolution state.
    const q36 = MODEL('q36');
    assert.ok(est.kvCacheGb(q36, 1) > (30 * 2146304) / 1e9);
    assert.equal(est.kvIsLowerBound(q36), false);
    // GLM-5.3-Flash and Kimi: element counts known, state dtype not sourced.
    const glm = MODEL('glm53f');
    assert.equal(glm.kv.state.layers * glm.kv.state.elementsPerLayer, 34 * 64 * 128 * 128);
    assert.equal(est.kvIsLowerBound(glm), true);
    assert.equal(est.kvIsLowerBound(MODEL('kimi31')), true);
    const local = capacityOf({
      modelId: 'glm53f',
      recipe: 'UD-Q4_K_XL',
      hwId: 'dgxstation',
      engineId: 'llamacpp',
      contextTokens: 32768,
      concurrency: 128,
    });
    assert.notEqual(local.fits, true);
    assert.equal(local.reasonCode, 'kv_unknown');
    // Rented: no instance is confirmed on a lower-bound memory budget.
    const rented = rentalsOf('glm53f', 628);
    assert.ok(rented.length > 0);
    for (const r of rented) assert.notEqual(r.eligibility, 'eligible', r.id);
  },
);

check(
  'quantized-cache prefix: mlx-lm keeps the first 5,000 original tokens wide, in the index too',
  () => {
    const m = MODEL('q4_35');
    const kv4 = est.kvOptionOf(
      catalog.engines.find((e) => e.id === 'mlx'),
      'kv4',
    );
    const bare = { ...m, kv: { ...m.kv, indexer: undefined } };
    const indexBytes = (est.kvCacheGb(m, 8192, kv4) - est.kvCacheGb(bare, 8192, kv4)) * 1e9;
    const per = 10 * 128;
    // 5,000 tokens / 4 = 1,250 entries at 16 bits, the other 798 of 2,048 at the option's bytes.
    assert.ok(close(indexBytes, per * (1250 * 2 + 798 * kv4.bytesPerElement)));
  },
);

globalThis.matchMedia ??= () => ({ matches: true, addEventListener() {}, addListener() {} });
const { mixGauge } = await import('./gauge.js');
const { sheetData } = await import('./datasheet.js');
const { makeContext, SLOT } = await import('./domain.js');
const { loadOf } = await import('./load.js');

check(
  'a lower-bound cache proves a miss, never a fit, headroom, a session count or a throughput',
  () => {
    const builds = [
      { model: 'glm53f', hw: 'dgxstation', recipe: 'UD-Q4_K_XL', engine: 'llamacpp' },
      { model: 'kimi31', hw: 'hgxrubin', recipe: 'MXFP4 (QAT)', engine: 'vllm' },
    ];
    for (const b of builds) {
      const alone = deriveContext({ ...b, ctx: 32768 });
      assert.equal(alone.chosen.fit, 'unknown', b.model);
      assert.equal(alone.chosen.shownFit, 'unknown', b.model);
      assert.equal(alone.chosen.usable, false, b.model);
      assert.equal(alone.chosen.fits, false, b.model);
      const many = deriveContext({
        ...b,
        ctx: 32768,
        concurrency: 128,
        users: 128,
        profile: 'batch',
      });
      assert.notEqual(many.mixFit, 'yes');
      assert.equal(many.mix.fit, 'unknown');
      const g = mixGauge(many).result;
      assert.equal(g.fits, false);
      assert.equal(g.aggregateTps, null);
      assert.equal(g.perStreamTps, null);
      assert.equal(g.reasonCode, 'kv_unknown');
      const sheet = sheetData(many);
      const row = (key) => sheet.rows.find((r) => r.key === key)?.value ?? '';
      assert.ok(!/fit: up to/.test(row('concurrency')), row('concurrency'));
      assert.ok(!/tok\/s/.test(row('aggregate')), row('aggregate'));
      assert.match(row('memory_use'), /^at least /);
      const cap = capacityOf({
        modelId: b.model,
        recipe: b.recipe,
        hwId: b.hw,
        engineId: b.engine,
        contextTokens: 32768,
        concurrency: 1,
      });
      assert.equal(cap.memory.lowerBound, true);
      assert.equal(cap.memory.freeGb, null);
    }
    // A lower bound over the memory is still a miss: 128 sessions on one small card.
    const miss = loadOf({
      hwId: 'desktop4090',
      deployments: [
        {
          modelId: 'glm53f',
          recipe: 'UD-Q2_K_XL',
          engineId: 'llamacpp',
          contextTokens: 32768,
          users: 8,
        },
      ],
    });
    assert.notEqual(miss.fit, 'yes');
    // Rented: not confirmed, no speed, no free-memory figure that reads as headroom.
    const rented = rentalsOf('glm53f', 628);
    for (const r of rented) {
      assert.equal(r.throughput, null, r.id);
      assert.ok(!r.facts.some((f) => f.key === 'tps'), r.id);
      assert.equal(factOf(r, 'need').freeGb, null, r.id);
      assert.match(factOf(r, 'need').note, /at most [\d.]+ GB left free/, r.id);
    }
    const q = SLOT('rental').question(
      makeContext({
        model: 'glm53f',
        route: 'rented_gpu',
        peakConcurrency: 628,
        hoursPerMonth: 100,
      }),
    );
    assert.ok(!/leaving at least/.test(q), q);
  },
);

check(
  'a lower-bound cache: no session count, node count or sized bill when buying; no positive max',
  () => {
    const run = (acts) =>
      acts.reduce(
        (state, [slot, value]) => applyTurn(state, [{ type: 'set', slot, value }]).state,
        initialState(),
      ).values;
    // Buying: the 4-GPU server without a catalog twin is sized from the lower-bound cache.
    const buy = makeContext(
      run([
        ['route', 'buy_or_colo'],
        ['model', 'glm53f'],
        ['concurrency', 128],
        ['system', 'supermicro-sys-422ga-nrt-01-g2'],
      ]),
    );
    const x = buy.candidate ?? buy.chosen;
    assert.ok(x, 'the server is chosen');
    assert.equal(x.perNode, null);
    assert.equal(x.nodes, null);
    assert.equal(x.facts.find((f) => f.key === 'nodes').status, 'unknown');
    assert.ok(!/holds \d+ in memory/.test(x.loadText ?? ''), x.loadText);
    assert.equal(x.upfront.amount, null);
    assert.match(x.upfrontText, /size not confirmed/);
    // Over capacity: the requested load is ruled out, the smaller load is not promised.
    const big = run([
      ['route', 'own_server'],
      ['model', 'kimi31'],
      ['hw', 'hgxrubin'],
      ['engine', 'vllm'],
      ['ctx', 32768],
      ['concurrency', 1024],
    ]);
    const row = sheetData(deriveContext(big)).rows.find((r) => r.key === 'concurrency').value;
    assert.ok(!/fit: up to/.test(row), row);
    const cap = capacityOf({
      modelId: 'kimi31',
      hwId: 'hgxrubin',
      engineId: 'vllm',
      contextTokens: 32768,
      concurrency: 1024,
    });
    assert.equal(cap.fits, false);
    assert.equal(cap.maxConcurrency, null);
    assert.equal(cap.usableConcurrency, null);
    assert.ok(!/\d+ fit$/.test(cap.reason ?? ''), cap.reason);
    // Hardware finder: neither a miss nor a "fits, but too slow" verdict from the incomplete cache.
    for (const concurrency of [1, 128]) {
      const c = makeContext(
        run([
          ['route', 'own_server'],
          ['model', 'glm53f'],
          ['concurrency', concurrency],
        ]),
      );
      assert.equal(c.solveNone, 'size_unconfirmed', String(concurrency));
      const q = SLOT('solutions').question(c);
      assert.ok(!/holds the weights|but no build reaches|Nothing in this catalog/.test(q), q);
      assert.match(q, /can't confirm a machine/);
    }
    // A fully sized model keeps its solver answers.
    assert.ok(solve({ modelId: 'q36', concurrency: 1, contextTokens: 32768 }).length > 0);
  },
);

let failed = 0;
for (const [name, fn] of checks) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL ${name}\n     ${error.message}`);
  }
}
const out = solve({ modelId: 'qflash', concurrency: 512, contextTokens: 262144 });
console.log(
  `\nsolve(Qwen3.8 Flash-Next, 512 × 256K): ${out.length} builds${out.length ? '' : ` (${out.reasonCode}: ${out.reason})`}`,
);
for (const s of out)
  console.log(
    `  ${s.count} × ${s.hwId} · ${s.recipe} · ${s.engineId} · ${s.result.perStreamTps.toFixed(1)} tok/s each, ${Math.round(s.result.aggregateTps)} total · ${s.result.powerW == null ? 'power unknown' : `${s.result.powerW} W`} · ${s.result.electricityUsdPerHour == null ? 'electricity unknown' : `$${s.result.electricityUsdPerHour.toFixed(2)}/h`} · price ${s.result.hardwareUsd ?? 'not public'}`,
  );
process.exit(failed ? 1 : 0);
