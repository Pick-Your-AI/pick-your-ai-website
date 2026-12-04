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
    assert.equal(b.streams.perMachine.p95, a.streams.perMachine.p95);
    assert.ok(close(b.perStreamTps.pq, a.perStreamTps.pq));
    // Whole build: the fleet's busy streams at the percentile are fewer than twice one machine's
    // (the machines' peaks rarely coincide), so throughput is between one and two machines.
    assert.ok(b.aggregateTps > a.aggregateTps && b.aggregateTps <= 2 * a.aggregateTps + 1e-9);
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

check('data-parallel copies, KV settings and machine counts are accounted for', () => {
  const dep = { modelId: 'q35b', recipe: 'Q8_0', engineId: 'llamacpp', users: 2 };
  const data = loadOf({
    hwId: 'desktop5090',
    ram: 128,
    count: 2,
    split: 'data',
    findMaxUsers: false,
    deployments: [dep],
  });
  assert.equal(data.fit, 'no');
  assert.equal(data.reasonCode, 'memory');
  // Two deployments with different KV settings are separate serving instances.
  const mk = (a, b) =>
    loadOf({
      hwId: 'm5max',
      findMaxUsers: false,
      deployments: [
        {
          modelId: 'q36',
          recipe: '4bit',
          engineId: 'mlx',
          users: 10,
          profile: 'batch',
          kvCache: a,
        },
        {
          modelId: 'q36',
          recipe: '4bit',
          engineId: 'mlx',
          users: 10,
          profile: 'batch',
          kvCache: b,
        },
      ],
    });
  const [x, y] = [mk('kv4', null), mk(null, 'kv4')];
  assert.equal(x.deployments[0].sharesModelWith.length, 0);
  assert.equal(x.deployments[0].perStreamTps.pq, y.deployments[1].perStreamTps.pq);
  // Two machines: whole-build totals add both machines up.
  const fleet = (count, users) =>
    loadOf({
      hwId: 'm5max',
      count,
      findMaxUsers: false,
      deployments: [{ modelId: 'q36', recipe: '4bit', engineId: 'mlx', users, profile: 'batch' }],
    }).deployments[0];
  const [one, two] = [fleet(1, 10), fleet(2, 20)];
  assert.ok(Math.abs(two.aggregateTps - 2 * one.aggregateTps) < 1e-6);
  assert.equal(two.streams.pq, 2 * one.streams.pq);
});

check('data-parallel: every copy fits its own GPU, and a copy that does not fit is "no"', () => {
  const run = (hwId, ram, contextTokens, modelId, recipe) =>
    loadOf({
      hwId,
      ram,
      count: 2,
      split: 'data',
      findMaxUsers: false,
      deployments: [
        { modelId, recipe, engineId: 'llamacpp', users: 1, profile: 'batch', contextTokens },
      ],
    });
  // 22.13 GB of weights + 1 GB overhead + 1.34 GB cache = 24.47 GB per copy; each GPU has 24 GB
  // (total 47 GB would "fit" if pooled). Same as capacityOf, and system RAM cannot take a spill.
  const tight = run('desktop4090', 128, 65536, 'q36', 'UD-Q4_K_M');
  assert.equal(tight.fit, 'no');
  assert.equal(tight.reasonCode, 'memory');
  const cap = capacityOf({
    modelId: 'q36',
    recipe: 'UD-Q4_K_M',
    hwId: 'desktop4090',
    ram: 128,
    count: 2,
    split: 'data',
    engineId: 'llamacpp',
    contextTokens: 65536,
    concurrency: 1,
  });
  assert.equal(cap.reasonCode, 'too_big');
  // With a short context the copy fits: yes.
  assert.equal(run('desktop4090', 128, 4096, 'q36', 'UD-Q4_K_M').fit, 'yes');
  // A copy bigger than one GPU is "no", never "unknown", even with system RAM.
  const big = run('desktop5090', 128, undefined, 'q35b', 'Q8_0');
  assert.equal(big.fit, 'no');
  assert.equal(big.reasonCode, 'memory');
});

check('a file whose quantization needs other backends is engine_incompatible in loadOf', () => {
  const nv = (hwId) =>
    loadOf({
      hwId,
      ram: 64,
      findMaxUsers: false,
      deployments: [
        { modelId: 'ornith9', recipe: 'NVFP4', engineId: 'vllm', users: 2, contextTokens: 32768 },
      ],
    });
  const amd = nv('r9700');
  assert.equal(amd.fit, 'no');
  assert.equal(amd.reasonCode, 'engine_incompatible');
  assert.equal(nv('desktop5090').fit, 'yes');
});

check('fleet streams are the convolution of the machines, not summed percentiles', () => {
  const r = loadOf({
    hwId: 'm5max',
    count: 4,
    findMaxUsers: false,
    deployments: [
      {
        modelId: 'q36',
        recipe: '4bit',
        engineId: 'mlx',
        users: 4,
        profile: { id: 'chat', thinkSeconds: 100 },
      },
    ],
  });
  const d = r.deployments[0];
  // One user per machine, busy with probability p: each machine's 95th percentile is 0 streams,
  // the fleet's (Binomial(4, p)) is 1. The old sum of machine percentiles said 0 for the fleet.
  assert.ok(d.busyShare > 0.01 && d.busyShare < 0.03);
  assert.equal(d.streams.perMachine.pq, 0);
  assert.equal(d.streams.pq, quantileOf(binomial(4, d.busyShare), r.percentile));
  assert.equal(d.streams.pq, 1);
  assert.equal(d.streams.p99, quantileOf(binomial(4, d.busyShare), 0.99));
  assert.equal(d.streams.machines, 4);
  // Throughput is for that same joint workload: one busy stream across the fleet, not one per machine.
  assert.ok(close(d.aggregateTps, d.streams.pq * d.perStreamTps.pq));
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
