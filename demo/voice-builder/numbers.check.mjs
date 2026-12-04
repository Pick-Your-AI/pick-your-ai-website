// Checks that one number means one thing across the load model, the capacity gauge, the
// measured badges and the lab. Run: node demo/voice-builder/numbers.check.mjs
import assert from 'node:assert/strict';
import catalog from './catalog.json' with { type: 'json' };
import { capacityOf } from './capacity.js';
import { kvCacheGb } from './estimator.js';
import { loadOf } from './load.js';

// The lab and the bench draw with the browser's media queries at load; give them a stub.
globalThis.matchMedia ??= () => ({ matches: true, addEventListener() {} });
const { deploymentMemory } = await import('./bench/build.js');
const { physicsHtml } = await import('./lab.js');

const checks = [];
const check = (name, fn) => checks.push([name, fn]);
const batch = { id: 'batch', promptTokens: 0, outputTokens: 500, thinkSeconds: 0 };
const MODEL = (id) => catalog.models.find((m) => m.id === id);

check('fixed host memory (DGX Station): the load verdict agrees with capacityOf', () => {
  const one = (modelId, recipe) => ({
    hwId: 'dgxstation',
    findMaxUsers: false,
    deployments: [
      { modelId, recipe, engineId: 'llamacpp', users: 1, profile: batch, contextTokens: 32768 },
    ],
  });
  // 341 GB of weights: 252 GB in GPU memory, 90 GB in the machine's own 496 GB.
  const cap = capacityOf({
    modelId: 'glm53f',
    recipe: 'Q8_0',
    hwId: 'dgxstation',
    engineId: 'llamacpp',
    contextTokens: 32768,
    concurrency: 1,
  });
  assert.ok(cap.memory.offloadedGb > 90 && cap.memory.offloadedGb < 91);
  const r = loadOf(one('glm53f', 'Q8_0'));
  assert.equal(r.fit, 'unknown', r.reason);
  assert.equal(r.reasonCode, 'unknown');
  // Past the GPU memory plus the usable host memory nothing helps (1,115 GB file).
  const big = loadOf(one('mistral1t', 'Q8_0'));
  assert.equal(big.fit, 'no');
  assert.match(big.reason, /740 GB available/);
});

check('data-parallel reason prints one decimal for need and pool', () => {
  const r = loadOf({
    hwId: 'desktop4090',
    ram: 128,
    count: 2,
    split: 'data',
    findMaxUsers: false,
    deployments: [
      {
        modelId: 'q36',
        recipe: 'UD-Q4_K_M',
        engineId: 'llamacpp',
        users: 1,
        profile: batch,
        contextTokens: 65536,
      },
    ],
  });
  assert.equal(r.fit, 'no');
  assert.match(r.reason, /needs about \d+\.\d GB on each GPU; each has \d+\.\d GB/);
});

check('hybrid caches count the indexer and recurrent state: no fit on a lower bound', () => {
  const model = MODEL('q4_35');
  const { layers, kvHeads, headDim } = model.kv;
  const tokens = 131072;
  const plain = (2 * layers * kvHeads * headDim * tokens * A_BYTES()) / 1e9;
  const indexer = (10 * 128 * Math.ceil(tokens / 4) * A_BYTES()) / 1e9;
  const state = (30 * 2146304) / 1e9;
  assert.ok(Math.abs(kvCacheGb(model, tokens) - (plain + indexer + state)) < 1e-9);
  const cap = capacityOf({
    modelId: 'q4_35',
    recipe: 'UD-Q4_K_XL',
    hwId: 'minim5pro',
    engineId: 'llamacpp',
    contextTokens: tokens,
    concurrency: 4,
  });
  // The indexer-less cache left 0.02 GB; the evidenced terms are several times that.
  assert.equal(cap.fits, false);
});

check(
  'fleet and per-machine streams are scoped: memory per machine, throughput on the percentile',
  () => {
    const r = loadOf({
      hwId: 'm5max',
      count: 4,
      findMaxUsers: false,
      deployments: [{ modelId: 'q36', recipe: '4bit', engineId: 'mlx', users: 8, profile: batch }],
    });
    const d = r.deployments[0];
    assert.equal(d.streams.p95, 8);
    assert.equal(d.streams.perMachine.p95, 2);
    const mem = deploymentMemory({ result: d, resident: true, index: d.index });
    // The busy cache of one machine: its 2 streams, not the build's 8.
    assert.ok(Math.abs(mem.busy - 2 * d.memory.kvPerSessionGb) < 1e-12);
    // Idle at the percentile: the fleet generates nothing at it; the busy-conditional rate stays.
    const idle = loadOf({
      hwId: 'm5max',
      count: 4,
      findMaxUsers: false,
      deployments: [
        {
          modelId: 'q36',
          recipe: '4bit',
          engineId: 'mlx',
          users: 4,
          profile: { id: 'chat', thinkSeconds: 1000 },
        },
      ],
    }).deployments[0];
    assert.equal(idle.streams.pq, 0);
    assert.equal(idle.aggregateTps, 0);
    assert.ok(idle.aggregateTpsBusy > 0);
  },
);

check('measured badge: the runtime and the split behind the displayed speed', () => {
  const gauge = (extra) =>
    capacityOf({
      modelId: 'gemma26',
      recipe: 'Q8_0',
      hwId: 'desktop4090',
      count: 2,
      ram: 128,
      contextTokens: 32768,
      concurrency: 1,
      ...extra,
    });
  // No engine chosen: the speed is vLLM's, a llama.cpp row is a different runtime.
  const implicit = gauge({});
  assert.ok(implicit.measured.differs.includes('engine'));
  assert.equal(implicit.measured.match, 'near');
  // Two GPUs whose row does not record how the model was split cannot be exact.
  const chosen = gauge({ engineId: 'llamacpp' });
  assert.equal(chosen.measured.match, 'near');
  assert.deepEqual(chosen.measured.differs, ['splitUnrecorded']);
});

check('lab: the mixed-MoE arithmetic prints the estimator split (88 dispatch, 40 routing)', () => {
  const r = capacityOf({
    modelId: 'nemobolt74',
    recipe: 'Q8_0',
    hwId: 'dgxb200',
    engineId: 'vllm',
    contextTokens: 8192,
    concurrency: 1,
  });
  assert.equal(r.terms.blocks, 88);
  assert.equal(r.terms.moeBlocks, 40);
  const html = physicsHtml({ r, values: {} });
  assert.match(html, /88 layers × [\d.]+ µs kernel dispatch/);
  assert.match(html, /\+ 40 MoE layers × [\d.]+ µs routing/);
  assert.doesNotMatch(html, /88 layers × \([^)]*routing/);
});

check('lab: the radeon fit says its confidence and that one source holds 130 of 145 runs', () => {
  const r = capacityOf({
    modelId: 'gemma26',
    recipe: 'Q8_0',
    hwId: 'rx9070xt',
    engineId: 'llamacpp',
    ram: 64,
    contextTokens: 8192,
    concurrency: 1,
  });
  const html = physicsHtml({ r, values: {} }).replace(/<[^>]+>/g, '');
  assert.match(html, /medium confidence: 145 runs from 2 sources, 130 of them from one source/);
});

function A_BYTES() {
  return catalog.assumptions.kvBytesPerElement;
}

let failed = 0;
for (const [name, fn] of checks) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n${e.stack}`);
  }
}
if (failed) process.exit(1);
console.log('\nall number checks passed');
