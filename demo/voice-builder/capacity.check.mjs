// Edge-case checks for capacity.js. Run: node demo/voice-builder/capacity.check.mjs
import assert from 'node:assert/strict';
import { capacityOf, capacityGrid, solve } from './capacity.js';
import { deriveContext } from './providers.js';
import catalog from './catalog.json' with { type: 'json' };
import { decodeRate, machineOf, placeArtifact } from './estimator.js';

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
    `  ${s.count} × ${s.hwId} · ${s.recipe} · ${s.engineId} · ${s.result.perStreamTps.toFixed(1)} tok/s each, ${Math.round(s.result.aggregateTps)} total · ${s.result.powerW} W · $${s.result.electricityUsdPerHour.toFixed(2)}/h · price ${s.result.hardwareUsd ?? 'not public'}`,
  );
process.exit(failed ? 1 : 0);
