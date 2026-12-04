// Edge-case checks for load.js. Run: node demo/voice-builder/load.check.mjs
import assert from 'node:assert/strict';
import { capacityOf } from './capacity.js';
import { binomial, loadOf, quantileOf } from './load.js';

const checks = [];
const check = (name, fn) => checks.push([name, fn]);
const close = (a, b, rel = 1e-9) => Math.abs(a - b) <= rel * Math.max(1, Math.abs(a), Math.abs(b));
// Always-busy users with no prompt and a context of 2 × (prompt + reply / 2): the load model's
// round is then exactly the estimator's decode step at that many sessions, each holding half
// the context (capacityOf's `speed.half`).
const batch = { id: 'batch', promptTokens: 0, outputTokens: 500, thinkSeconds: 0 };

check('binomial: mean, spread and quantiles', () => {
  const d = binomial(1000, 0.1);
  const mean = d.pmf.reduce((s, w, k) => s + w * (d.lo + k), 0);
  assert.ok(close(mean, 100, 1e-6));
  assert.ok(Math.abs(quantileOf(d, 0.5) - 100) <= 1);
  // Normal approximation: p95 ≈ 100 + 1.645 × √90 ≈ 115.6
  assert.ok(Math.abs(quantileOf(d, 0.95) - 116) <= 1);
  assert.deepEqual(binomial(0, 0.5), { lo: 0, pmf: [1] });
  assert.deepEqual(binomial(7, 1), { lo: 7, pmf: [1] });
});

check('one model equals the single-model estimate (dense and MoE)', () => {
  for (const [modelId, recipe, hwId, ram, engineId] of [
    ['q27', 'UD-Q4_K_M', 'desktop5090', 64, 'llamacpp'],
    ['q36', 'UD-Q4_K_M', 'desktop5090', 64, 'llamacpp'],
    ['qflash', '4bit', 'studiom5u', null, 'mlx'],
  ])
    for (const users of [1, 4, 12]) {
      const cap = capacityOf({
        modelId,
        recipe,
        hwId,
        ram,
        engineId,
        contextTokens: 500,
        concurrency: users,
      });
      const load = loadOf({
        hwId,
        ram,
        findMaxUsers: false,
        deployments: [{ modelId, recipe, engineId, contextTokens: 500, users, profile: batch }],
      });
      const d = load.deployments[0];
      assert.equal(d.streams.p50, users);
      assert.ok(close(d.perStreamTps.p50, cap.speed.half), `${modelId} × ${users}`);
      assert.ok(
        close(d.aggregateTps, cap.speed.half * users, 1e-6),
        `${modelId} × ${users} aggregate`,
      );
    }
});

check('two half-load deployments of one model ≈ one deployment at full load', () => {
  const dep = {
    modelId: 'q36',
    recipe: 'UD-Q4_K_M',
    engineId: 'llamacpp',
    contextTokens: 32768,
    profile: 'chat',
  };
  const one = loadOf({ hwId: 'desktop5090', ram: 64, deployments: [{ ...dep, users: 400 }] });
  const two = loadOf({
    hwId: 'desktop5090',
    ram: 64,
    deployments: [
      { ...dep, users: 200 },
      { ...dep, users: 200 },
    ],
  });
  const [a, b] = two.deployments;
  const full = one.deployments[0];
  assert.deepEqual(a.sharesModelWith, [1]);
  assert.equal(a.streams.p95, full.streams.p95);
  assert.ok(close(a.streams.mean, full.streams.mean, 1e-9));
  assert.ok(close(a.perStreamTps.pq, full.perStreamTps.pq, 1e-9));
  assert.ok(close(a.meanTps + b.meanTps, full.meanTps, 1e-9));
  assert.ok(close(a.aggregateTps, full.aggregateTps, 1e-9));
  assert.ok(close(two.machine.memoryGb.pq, one.machine.memoryGb.pq, 1e-9));
});

check('no system RAM stated: estimates while the mix stays in GPU memory', () => {
  const dep = { modelId: 'q36', recipe: 'UD-Q4_K_M', engineId: 'llamacpp', profile: 'chat' };
  const fits = { ...dep, contextTokens: 32768, users: 4 };
  const withRam = loadOf({ hwId: 'desktop5090', ram: 64, deployments: [fits] });
  const noRam = loadOf({ hwId: 'desktop5090', deployments: [fits] });
  assert.equal(noRam.fit, 'yes');
  assert.equal(noRam.ramUnknown, true);
  assert.ok(close(noRam.deployments[0].perStreamTps.pq, withRam.deployments[0].perStreamTps.pq));
  // Two copies at a long context spill past 32 GB: whether RAM holds the spill is unknown.
  const spill = loadOf({
    hwId: 'desktop5090',
    deployments: [
      { ...dep, contextTokens: 262144, users: 4 },
      { ...dep, recipe: 'Q8_0', contextTokens: 262144, users: 4 },
    ],
  });
  assert.equal(spill.fit, 'unknown');
  assert.equal(spill.reasonCode, 'ram_unknown');
});

check('memory overflow: swap (Ollama), no (vLLM), unknown (RAM offload)', () => {
  const pair = (engineId, recipes) =>
    loadOf({
      hwId: 'desktop5090',
      ram: 64,
      findMaxUsers: false,
      deployments: [
        { modelId: 'q36', recipe: recipes[0], engineId, users: 5, profile: 'chat' },
        { modelId: 'q27', recipe: recipes[1], engineId, users: 5, profile: 'chat' },
      ],
    });
  const ollama = pair('ollama', ['UD-Q4_K_M', 'UD-Q4_K_M']);
  assert.equal(ollama.fit, 'swap');
  const out = ollama.deployments.find((d) => !d.loaded);
  assert.equal(out.binding, 'swap');
  assert.ok(out.swap.reloadSeconds > 0);
  const vllm = loadOf({
    hwId: 'pro6000',
    ram: 128,
    findMaxUsers: false,
    deployments: [
      { modelId: 'q27', recipe: 'FP8', engineId: 'vllm', users: 20, profile: 'chat' },
      { modelId: 'gptoss120', recipe: 'MXFP4', engineId: 'vllm', users: 20, profile: 'chat' },
    ],
  });
  assert.equal(vllm.fit, 'no');
  assert.ok(vllm.reason);
  assert.equal(pair('llamacpp', ['UD-Q4_K_M', 'UD-Q4_K_M']).fit, 'unknown');
  // LM Studio's default JIT Auto-Evict keeps one API-loaded model at a time.
  const lms = loadOf({
    hwId: 'studiom5u',
    findMaxUsers: false,
    deployments: [
      { modelId: 'q9', recipe: 'Q4_K_M', engineId: 'lmstudio', users: 2, profile: 'chat' },
      { modelId: 'q27', recipe: 'UD-Q4_K_M', engineId: 'lmstudio', users: 2, profile: 'chat' },
    ],
  });
  assert.equal(lms.fit, 'swap');
});

check('zero users: weights stay loaded, nothing generated', () => {
  const r = loadOf({
    hwId: 'desktop5090',
    ram: 64,
    deployments: [
      { modelId: 'q36', recipe: 'UD-Q4_K_M', engineId: 'llamacpp', users: 0, profile: 'chat' },
    ],
  });
  const d = r.deployments[0];
  assert.equal(r.fit, 'yes');
  assert.equal(d.streams.p99, 0);
  assert.equal(d.aggregateTps, 0);
  assert.equal(d.meanTps, 0);
  assert.equal(r.machine.busyShare, 0);
  assert.ok(d.perStreamTps.p50 > 0); // what a first user would get
  assert.ok(r.machine.memoryGb.pq >= d.memory.weightsGb);
  assert.ok(d.maxUsers > 0);
});

check(
  'a MoE and a dense model share the machine: both slow down, MoE reads a union of experts',
  () => {
    const moe = {
      modelId: 'q36',
      recipe: 'UD-Q4_K_M',
      engineId: 'llamacpp',
      users: 6,
      profile: batch,
      contextTokens: 500,
    };
    const dense = {
      modelId: 'q27',
      recipe: 'UD-Q4_K_M',
      engineId: 'llamacpp',
      users: 6,
      profile: batch,
      contextTokens: 500,
    };
    const at = (deployments) =>
      loadOf({ hwId: 'pro6000', ram: 128, findMaxUsers: false, deployments });
    const alone = [at([moe]).deployments[0], at([dense]).deployments[0]];
    const mix = at([moe, dense]);
    assert.equal(mix.fit, 'yes');
    const [m, d] = mix.deployments;
    // Round-robin: one round = MoE step + dense step, so per-stream speeds combine harmonically.
    const round = 1 / alone[0].perStreamTps.p50 + 1 / alone[1].perStreamTps.p50;
    assert.ok(close(1 / m.perStreamTps.p50, round, 1e-9));
    assert.ok(close(m.perStreamTps.p50, d.perStreamTps.p50, 1e-12));
    assert.ok(
      m.perStreamTps.p50 < alone[0].perStreamTps.p50 &&
        d.perStreamTps.p50 < alone[1].perStreamTps.p50,
    );
    // Six MoE sessions read more than one session's experts but far less than six times as much.
    const one = capacityOf({
      modelId: 'q36',
      recipe: 'UD-Q4_K_M',
      hwId: 'pro6000',
      ram: 128,
      engineId: 'llamacpp',
      contextTokens: 500,
    });
    const six = capacityOf({
      modelId: 'q36',
      recipe: 'UD-Q4_K_M',
      hwId: 'pro6000',
      ram: 128,
      engineId: 'llamacpp',
      contextTokens: 500,
      concurrency: 6,
    });
    assert.ok(six.aggregateTps > one.aggregateTps * 1.5 && six.aggregateTps < one.aggregateTps * 6);
  },
);

check('two machines as replicas: twice the users at the same speed', () => {
  const dep = (users) => [
    {
      modelId: 'qflash',
      recipe: '4bit',
      engineId: 'mlx',
      contextTokens: 131072,
      users,
      profile: 'agent',
    },
    { modelId: 'q27', recipe: '4bit', engineId: 'mlx', users: users * 2, profile: 'chat' },
  ];
  const one = loadOf({ hwId: 'studiom5u', count: 1, deployments: dep(6) });
  const two = loadOf({ hwId: 'studiom5u', count: 2, deployments: dep(12) });
  for (let k = 0; k < 2; k++) {
    const a = one.deployments[k];
    const b = two.deployments[k];
    assert.equal(b.streams.p95, a.streams.p95); // per machine
    assert.ok(close(b.perStreamTps.pq, a.perStreamTps.pq));
    assert.ok(close(b.aggregateTps, a.aggregateTps)); // per machine
    assert.ok(close(b.meanTps, 2 * a.meanTps));
    assert.equal(b.maxUsers, 2 * a.maxUsers);
  }
  assert.ok(close(two.machine.powerW, 2 * one.machine.powerW));
});

check('all streams together at busy times are never below one stream (QA 55)', () => {
  for (const [hwId, count, modelId, recipe, ram] of [
    ['rtxproserver', 1, 'q122', 'Q8_0', null],
    ['desktop5090', 1, 'q36', 'UD-Q4_K_M', 64],
  ]) {
    const r = loadOf({
      hwId,
      count,
      ram,
      deployments: [{ modelId, recipe, engineId: 'llamacpp', users: 10, profile: 'chat' }],
    });
    const d = r.deployments[0];
    if (d.aggregateTps == null) continue;
    assert.ok(d.aggregateTps >= d.perStreamTps.pq - 1e-9, `${hwId} ${modelId}`);
    assert.ok(
      close(
        d.aggregateTps,
        Math.max(1, Math.min(d.streams.pq, d.slots ?? Infinity)) * d.perStreamTps.pq,
        1e-9,
      ),
    );
  }
});

check('unknowns stay unknown', () => {
  // DeepSeek V4.1 Flash has no KV-cache shape in the catalog.
  const ds = loadOf({
    hwId: 'rtxproserver',
    deployments: [
      { modelId: 'dsflash', recipe: 'UD-Q2_K_XL', engineId: 'vllm', users: 10, profile: 'chat' },
    ],
  });
  assert.equal(ds.fit, 'unknown');
  // Apple publishes no compute rate: prompt reading and time to first token are not estimated.
  const mac = loadOf({
    hwId: 'studiom5u',
    findMaxUsers: false,
    deployments: [{ modelId: 'q27', recipe: '4bit', engineId: 'mlx', users: 10, profile: 'chat' }],
  });
  assert.equal(mac.machine.prefillIncluded, false);
  assert.equal(mac.deployments[0].ttftSeconds, null);
  assert.equal(mac.machine.powerBasis, 'busy-share');
  // A model the engine cannot run is a clear no, not a throw.
  const bad = loadOf({
    hwId: 'desktop5090',
    ram: 64,
    deployments: [{ modelId: 'q27', recipe: '4bit', engineId: 'vllm', users: 1 }],
  });
  assert.equal(bad.reasonCode, 'engine_incompatible');
  assert.ok(
    bad.assumptionNotes.every((n) => n.startsWith('[assumption]') || /\[assumption\]/.test(n)),
  );
});

check('more users: more streams, slower streams, sized slots and memory grow', () => {
  const at = (users) =>
    loadOf({
      hwId: 'pro6000',
      ram: 128,
      findMaxUsers: false,
      deployments: [{ modelId: 'q27', recipe: 'FP8', engineId: 'vllm', users, profile: 'chat' }],
    }).deployments[0];
  const [a, b] = [at(50), at(400)];
  assert.ok(b.streams.p95 > a.streams.p95);
  assert.ok(b.perStreamTps.pq < a.perStreamTps.pq);
  assert.ok(b.memory.kvReservedGb > a.memory.kvReservedGb);
  assert.ok(b.pQueued <= 0.05 + 1e-9);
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
process.exit(failed ? 1 : 0);
