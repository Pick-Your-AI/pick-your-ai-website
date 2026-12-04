// Speed by context depth, KV-cache precision and version defaults (estimator.js depthRates,
// kvCacheGb; capacity.js speed, kvSuggestion). Run: node demo/voice-builder/depth.check.mjs
import assert from 'node:assert/strict';
import catalog from './catalog.json' with { type: 'json' };
import { capacityOf } from './capacity.js';
import {
  decodeRate,
  depthRates,
  kvCacheGb,
  kvOptionOf,
  machineOf,
  placeArtifact,
} from './estimator.js';

const A = catalog.assumptions;
const checks = [];
const check = (name, fn) => checks.push([name, fn]);
const model = (id) => catalog.models.find((m) => m.id === id);
const hardware = (id) => catalog.hardware.find((h) => h.id === id);
const engine = (id) => catalog.engines.find((e) => e.id === id);
const artifact = (m, q) => m.artifacts.find((a) => a.q === q);

check('depth curve: speed only falls as conversations fill the window', () => {
  for (const [hwId, q, engineId, ram] of [
    ['m5max', '4bit', 'mlx', null],
    ['studiom5u', 'Q8_0', 'llamacpp', null],
    ['desktop5090', 'UD-Q4_K_M', 'llamacpp', 96],
  ]) {
    const m = model('q27');
    const hw = machineOf(hardware(hwId), { ram, engine: engine(engineId) });
    let last = Infinity;
    for (const t of [1024, 8192, 32768, 131072, 262144]) {
      const p = placeArtifact(m, artifact(m, q), hw, { contextTokens: 262144, speed: false });
      const tps = decodeRate(m, p, hw, { kvTokens: t })?.perStream;
      assert.ok(tps <= last, `${hwId} ${q}: ${tps} at ${t} tokens after ${last}`);
      last = tps;
    }
    const p = placeArtifact(m, artifact(m, q), hw, { contextTokens: 262144, speed: false });
    const d = depthRates(m, p, hw);
    assert.ok(d.short.perStream >= d.half.perStream && d.half.perStream >= d.full.perStream);
  }
});

check('an 8-bit KV cache about halves the cache bytes (block scales add 1/16)', () => {
  const m = model('q27');
  // The recurrent state is fixed and keeps its own precision: only the rest scales with the option.
  const state = (m.kv.state.layers * m.kv.state.bytesPerLayer) / 1e9;
  const f16 = kvCacheGb(m, 262144) - state;
  for (const [e, id, ratio] of [
    ['llamacpp', 'q8_0', 34 / 64],
    ['ollama', 'q8_0', 34 / 64],
    ['vllm', 'fp8', 0.5],
  ]) {
    const kv = kvOptionOf(engine(e), id);
    assert.ok(Math.abs((kvCacheGb(m, 262144, kv) - state) / f16 - ratio) < 1e-9, `${e} ${id}`);
  }
  // mlx-lm keeps the first 5,000 tokens at 16 bits (--quantized-kv-start).
  const mlx = kvOptionOf(engine('mlx'), 'kv8');
  assert.equal(kvCacheGb(m, 4000, mlx), kvCacheGb(m, 4000));
  assert.ok((kvCacheGb(m, 262144, mlx) - state) / f16 < 0.55);
});

check(
  'full 256K window on an M5 Max (Qwen3.8-27B 4-bit MLX) stays under the bandwidth bound',
  () => {
    const r = capacityOf({
      modelId: 'q27',
      recipe: '4bit',
      hwId: 'm5max',
      engineId: 'mlx',
      contextTokens: 262144,
    });
    const m = model('q27');
    const bytes = artifact(m, '4bit').gb + kvCacheGb(m, 262144);
    const bound = hardware('m5max').gpuBandwidthGBs / bytes;
    assert.ok(r.fits);
    assert.ok(r.speed.full < bound, `${r.speed.full} vs bound ${bound}`);
    assert.ok(r.speed.full > 0.5 * bound);
    assert.ok(r.perStreamTps > 1.8 * r.speed.full, 'a full 256K cache more than halves the speed');
  },
);

check(
  'M3 Ultra + Qwen3-32B MLX 4-bit at short context within 20% of llm-speed (34.4 tok/s)',
  () => {
    // Measured: llm-speed run r_anmmc80-aoq (2026-04-28, mlx 0.31.3, chat-short, batch 1): 34.41
    // tok/s. Data from llm-speed (https://llm-speed.com/data), CC BY 4.0. Fixture shapes: Qwen3-32B
    // config.json (64 layers, 8 KV heads, head size 128, hidden 5120); mlx-community/Qwen3-32B-4bit
    // weights 18.43 GB (HF API, 2026-12-03); M3 Ultra 819 GB/s (Apple).
    const qwen32 = {
      id: 'qwen3-32b',
      paramsB: 32.8,
      kv: { layers: 64, kvHeads: 8, headDim: 128 },
      shape: { blocks: 64, hidden: 5120, qHeads: 64, headDim: 128 },
      artifacts: [{ q: '4bit', bits: 4, gb: 18.43, format: 'mlx' }],
    };
    const m3u = { ...hardware('studiom5u'), id: 'm3ultra', unifiedGb: 96, gpuBandwidthGBs: 819 };
    const hw = machineOf(m3u, { engine: engine('mlx') });
    const p = placeArtifact(qwen32, qwen32.artifacts[0], hw, { contextTokens: 32768 });
    const measured = 34.41;
    assert.ok(Math.abs(p.tps / measured - 1) <= 0.2, `estimate ${p.tps} vs measured ${measured}`);
  },
);

check('RTX 4090 depth: 32K/short ratio within 5% of llm-speed long-context-decay', () => {
  // Measured (llm-speed, CC BY 4.0, llama.cpp build 11803 / 12017, Qwen3.8-27B Q4_K_M):
  // 43.11 tok/s at the start (r_do9h933nvme), 39.00 with 33,133 tokens filled (r_x0ugw32ix4y).
  const m = model('q27');
  const hw = machineOf(hardware('desktop4090'), { ram: 64, engine: engine('llamacpp') });
  const p = placeArtifact(m, artifact(m, 'UD-Q4_K_M'), hw, { contextTokens: 65536, speed: false });
  const at = (t) => decodeRate(m, p, hw, { kvTokens: t }).perStream;
  const ratio = at(33133) / at(A.shortContextTokens);
  assert.ok(Math.abs(ratio / (39.0 / 43.11) - 1) <= 0.05, `ratio ${ratio}`);
});

check('8-bit KV suggested at 256K, not at 32K; MLX loses batching with it', () => {
  const base = { modelId: 'q27', recipe: '4bit', hwId: 'm5max', engineId: 'mlx' };
  const long = capacityOf({ ...base, contextTokens: 262144 });
  assert.equal(long.kvSuggestion?.id, 'kv8');
  assert.equal(long.kvSuggestion.batching, false);
  assert.ok(long.kvSuggestion.fullTps[1] > long.kvSuggestion.fullTps[0]);
  assert.equal(capacityOf({ ...base, contextTokens: 32768 }).kvSuggestion, null);
  const chosen = capacityOf({ ...base, contextTokens: 262144, kvCache: 'kv8' });
  assert.equal(chosen.batching, false);
  assert.ok(chosen.memory.kvPerSessionGb < long.memory.kvPerSessionGb);
  assert.equal(capacityOf({ ...base, kvCache: 'q8_0' }).reasonCode, 'kv_unsupported');
});

check('no version chosen: at most 8 bits, out of system RAM when one can be', () => {
  const mac = capacityOf({ modelId: 'q27', hwId: 'm5max', engineId: 'ollama' });
  assert.ok(
    catalog.models.find((m) => m.id === 'q27').artifacts.find((a) => a.q === mac.recipe).bits <= 8,
  );
  assert.equal(mac.recipeBecause, 'full');
  const pc = capacityOf({ modelId: 'q27', hwId: 'desktop5090', ram: 96, engineId: 'llamacpp' });
  assert.equal(pc.recipe, 'UD-Q4_K_M');
  assert.equal(pc.recipeBecause, 'offload');
  assert.equal(pc.memory.offloadedGb, 0);
});

check('speculative decoding: a measured range only where a permitted source measured it', () => {
  const on = capacityOf({
    modelId: 'q27',
    recipe: 'UD-Q4_K_M',
    hwId: 'desktop5090',
    ram: 96,
    engineId: 'llamacpp',
  });
  assert.deepEqual(on.speculative.measured.speedup, [1.58, 2.33]);
  const mlx = capacityOf({ modelId: 'q27', recipe: '4bit', hwId: 'm5max', engineId: 'mlx' });
  assert.equal(mlx.speculative.measured, null);
  assert.equal(capacityOf({ modelId: 'phi4', hwId: 'm5max', engineId: 'mlx' }).speculative, null);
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
