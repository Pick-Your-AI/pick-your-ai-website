// Placement formula checks (estimator.js decodeRate / prefillSeconds), with host facts from the
// reference builds in catalog.json `hosts` (BUILD_MODEL §8 P0 fixtures). Run:
// node demo/voice-builder/placement.check.mjs
import assert from 'node:assert/strict';
import catalog from './catalog.json' with { type: 'json' };
import { capacityOf } from './capacity.js';
import {
  decodeRate,
  expertBytesOf,
  machineOf,
  pcieGBs,
  placeArtifact,
  prefillSeconds,
  totalMemoryGb,
} from './estimator.js';

const A = catalog.assumptions;
const checks = [];
const check = (name, fn) => checks.push([name, fn]);
const close = (a, b, rel = 1e-9) => Math.abs(a - b) <= rel * Math.max(1, Math.abs(a), Math.abs(b));
const model = (id) => catalog.models.find((m) => m.id === id);
const hardware = (id) => catalog.hardware.find((h) => h.id === id);
const engine = (id) => catalog.engines.find((e) => e.id === id);
const artifact = (m, q) => m.artifacts.find((a) => a.q === q);
/** Llama 3.3 70B with its 16-bit file as a GGUF (llama.cpp does not run safetensors files). */
const llama70Gguf = () => {
  const m = model('llama70');
  return {
    ...m,
    artifacts: m.artifacts.map((a) => (a.q === 'BF16' ? { ...a, format: 'gguf' } : a)),
  };
};

/** Placement and decode rate of one model version on a machine. */
function run(
  m,
  q,
  base,
  {
    ram = null,
    count = 1,
    engineId = null,
    slots = null,
    split = null,
    sessions = 1,
    contextTokens = 4096,
  } = {},
) {
  const hw = machineOf(base, { ram, count, engine: engineId && engine(engineId), slots, split });
  const p = placeArtifact(m, artifact(m, q), hw, { contextTokens, sessions });
  return { hw, p, r: decodeRate(m, p, hw) };
}

check('PCIe one-way rate: lanes × GT/s × 128/130 ÷ 8 (reference-build values)', () => {
  assert.ok(close(pcieGBs(5, 16), 63.015, 1e-4));
  assert.ok(close(pcieGBs(5, 8), 31.508, 1e-4));
  assert.ok(close(pcieGBs(4, 8), 15.754, 1e-4));
  assert.ok(close(pcieGBs(4, 4), 7.877, 1e-4));
  assert.equal(pcieGBs(6, 16), null); // Gen 6 uses FLIT encoding: not this formula
});

check('8 vs 12 channels: host DRAM bandwidth and the RAM stage scale by exactly 2/3', () => {
  // b06 (H14SSL-N, 12 × 64 GB) vs b07 (TURIND8X, 8 × 64 GB), same EPYC 9555, module and MT/s,
  // one RTX PRO 6000 Workstation Edition; Llama 3.3 70B BF16 spills the same bytes in both.
  const m = llama70Gguf();
  const gpu = { ...hardware('pro6000'), host: 'epyc9555-12ch' };
  const twelve = run(m, 'BF16', gpu, { ram: 768, engineId: 'llamacpp' });
  const eight = run(
    m,
    'BF16',
    { ...gpu, host: 'epyc9555-8ch' },
    { ram: 512, engineId: 'llamacpp' },
  );
  assert.equal(twelve.hw.hostMemory.gbs, 614.4);
  assert.equal(eight.hw.hostMemory.gbs, 409.6);
  assert.ok(close(eight.hw.hostMemory.gbs / twelve.hw.hostMemory.gbs, 2 / 3));
  assert.equal(eight.p.ramGb, twelve.p.ramGb);
  assert.equal(twelve.r.placement, 'layers');
  // The DRAM part of the RAM stage: host seconds less the fixed cost per CPU layer.
  const dram = (x) =>
    x.r.hostSeconds - (Math.ceil(x.r.plan.ramShare * m.shape.blocks) * A.hostStageMs) / 1000;
  assert.ok(close(dram(eight) / dram(twelve), 3 / 2, 1e-9));
  assert.ok(eight.r.perStream < twelve.r.perStream);
  assert.equal(twelve.r.bound, 'host');
});

check('2 DIMMs per channel lower MT/s and the offload speed; more DIMMs add no channels', () => {
  // b08's MZ33-AR1: 12 × 64 GB at 1DPC runs 5200 MT/s, 24 × 64 GB at 2DPC 4000 MT/s.
  const m = llama70Gguf();
  const gpu = { ...hardware('pro6000'), host: 'epyc9555-mz33' };
  const one = run(m, 'BF16', gpu, { ram: 768, engineId: 'llamacpp' });
  const two = run(m, 'BF16', gpu, { ram: 1536, engineId: 'llamacpp' });
  assert.deepEqual(
    [one.hw.hostMemory.channels, one.hw.hostMemory.dimmsPerChannel, one.hw.hostMemory.mts],
    [12, 1, 5200],
  );
  assert.deepEqual(
    [two.hw.hostMemory.channels, two.hw.hostMemory.dimmsPerChannel, two.hw.hostMemory.mts],
    [12, 2, 4000],
  );
  assert.equal(two.hw.hostMemory.gbs, 384);
  assert.ok(two.r.perStream < one.r.perStream);
  // AM5 desktop (b01 vs b03): two DIMMs at 5600 MT/s, four at 3600 MT/s, still two channels.
  const l70 = model('llama70');
  const d96 = run(l70, 'Q4_K_M', hardware('desktop5090'), { ram: 96, engineId: 'llamacpp' });
  const d192 = run(l70, 'Q4_K_M', hardware('desktop5090'), { ram: 192, engineId: 'llamacpp' });
  assert.equal(d96.hw.hostMemory.gbs, 89.6);
  assert.equal(d192.hw.hostMemory.gbs, 57.6);
  assert.equal(d192.hw.hostMemory.channels, 2);
  assert.equal(d96.p.ramGb, d192.p.ramGb);
  assert.ok(d192.r.perStream < d96.r.perStream);
});

check('a GPU in the chipset x4 slot slows tensor parallel (prompt and batched decode)', () => {
  // ProArt X870E: x8/x8 on the CPU (b02) vs x16 + chipset Gen4 x4 (fixture 2).
  const m = model('q27');
  const opts = { ram: 96, count: 2, engineId: 'vllm' };
  const cpu = run(m, 'FP8', hardware('desktop5090'), { ...opts, slots: 'x8x8' });
  const chip = run(m, 'FP8', hardware('desktop5090'), { ...opts, slots: 'x16-chipset-x4' });
  assert.deepEqual(
    cpu.hw.links.map((l) => [l.gen, l.lanes]),
    [
      [5, 8],
      [5, 8],
    ],
  );
  assert.deepEqual(
    chip.hw.links.map((l) => [l.gen, l.lanes, l.root]),
    [
      [5, 16, 'cpu'],
      [4, 4, 'chipset'],
    ],
  );
  assert.equal(cpu.r.placement, 'tensor');
  assert.ok(chip.r.perStream < cpu.r.perStream);
  const ttft = (x) => prefillSeconds(m, x.p, x.hw, { promptTokens: 8192 }).seconds;
  assert.ok(ttft(chip) > 1.1 * ttft(cpu));
  const busy = (slots) =>
    run(m, 'FP8', hardware('desktop5090'), { ...opts, slots, sessions: 64 }).r.perStream;
  assert.ok(busy('x16-chipset-x4') < 0.97 * busy('x8x8'));
});

check('a layer split does not speed up one stream', () => {
  // llama.cpp's default split: stages run in turn, plus a hand-over between the GPUs.
  const q27 = model('q27');
  const one = run(q27, 'UD-Q4_K_M', hardware('desktop5090'), { ram: 96, engineId: 'llamacpp' });
  const two = run(q27, 'UD-Q4_K_M', hardware('desktop5090'), {
    ram: 96,
    count: 2,
    engineId: 'llamacpp',
  });
  assert.equal(two.r.placement, 'pipeline');
  assert.ok(two.r.perStream < one.r.perStream);
  assert.ok(two.r.linkSeconds > 0);
  // A model that needs both GPUs runs no faster than one GPU reading all of its weights.
  const l70 = model('llama70');
  const split = run(l70, 'Q4_K_M', hardware('desktop5090'), {
    ram: 96,
    count: 2,
    engineId: 'llamacpp',
  });
  const oneGpuSeconds =
    (split.r.weightsReadGb + split.r.kvReadGb) /
    (hardware('desktop5090').gpuBandwidthGBs * engine('llamacpp').decodeEfficiency);
  assert.ok(split.r.perStream <= 1 / oneGpuSeconds);
});

check('tensor parallel: PCIe Gen4 x8 < Gen4 x16 < NVLink', () => {
  // Two Gen4 cards (RTX 4090) on the ProArt's x8/x8 (b02 wiring) and on the TRX50's x16 slots
  // (b04 wiring); a fixture adds GA102's NVLink (56.25 GB/s each way, NVIDIA GA102 whitepaper p.8)
  // to test the formula: a 4090 itself has no NVLink.
  const m = model('q27');
  const card = hardware('desktop4090');
  const x8 = { ...card, host: 'am5-9950x' };
  const x16 = { ...card, host: 'trx50-9970x' };
  const nvlink = { ...card, nvlink: { oneWayGBs: 56.25, maxGpus: 2 } };
  const opts = { ram: 128, count: 2, engineId: 'vllm', contextTokens: 1024 };
  const at = (base, extra = {}) => run(m, 'FP8', base, { ...opts, ...extra });
  assert.ok(close(at(x8).hw.gpuPath.gbs, pcieGBs(4, 8)));
  assert.ok(close(at(x16).hw.gpuPath.gbs, pcieGBs(4, 16)));
  assert.equal(at(nvlink).hw.gpuPath.kind, 'nvlink');
  for (const sessions of [1, 64]) {
    const [a, b, c] = [x8, x16, nvlink].map((h) => at(h, { sessions }).r.perStream);
    assert.ok(a < b && b < c, `decode at ${sessions} sessions: ${a} < ${b} < ${c}`);
  }
  const ttft = (base) => {
    const x = at(base);
    return prefillSeconds(m, x.p, x.hw, { promptTokens: 8192 }).seconds;
  };
  assert.ok(ttft(x8) > ttft(x16) && ttft(x16) > ttft(nvlink));
  // Staging through system memory (no peer-to-peer) halves the rate and doubles the floor.
  const staged = { ...card, host: { id: 'staged', slots: [], p2p: false } };
  assert.equal(at(staged).hw.gpuPath.kind, 'staged');
  assert.ok(at(staged).r.perStream < at(card).r.perStream);
  assert.ok(at(card).r.assumptions.includes('p2pNote'));
  assert.ok(!at(nvlink).r.assumptions.includes('p2pNote'));
});

check('tensor parallel adds up bandwidth less the all-reduces; it is one copy at any load', () => {
  const m = model('q27');
  const one = run(m, 'FP8', hardware('pro6000'), { ram: 128, engineId: 'vllm' });
  const two = run(m, 'FP8', hardware('pro6000'), { ram: 128, count: 2, engineId: 'vllm' });
  const ideal = 2 * one.r.perStream;
  assert.equal(two.r.plan.tensorParallel, 2);
  assert.ok(two.r.perStream > one.r.perStream && two.r.perStream < ideal);
  assert.ok(
    close(
      two.r.linkSeconds,
      2 * m.shape.blocks * (A.pcieLatencyUs * 1e-6 + (5120 * 2) / (pcieGBs(5, 16) * 1e9)),
      1e-6,
    ),
  );
  // --tensor-parallel-size 8 runs one 8-way copy however many sessions there are; copies side
  // by side are the data-parallel split, chosen on its own.
  const busy = (split) =>
    run(model('gptoss120'), 'MXFP4', hardware('rtxproserver'), {
      engineId: 'vllm',
      sessions: 8,
      split,
    }).r;
  assert.deepEqual(busy(null).plan, { tensorParallel: 8, replicas: 1, pipeline: 1 });
  assert.deepEqual(busy('data').plan, { tensorParallel: 1, replicas: 8, pipeline: 1 });
  assert.ok(busy('data').assumptions.includes('replicasNote'));
  assert.ok(!busy(null).assumptions.includes('replicasNote'));
});

check(
  '2 × RTX 5090, a 35B MoE that fits one GPU: layer, row and a copy per GPU (llama.cpp)',
  () => {
    const m = model('q36');
    const base = hardware('desktop5090');
    const opts = { ram: 96, engineId: 'llamacpp', contextTokens: 8192 };
    const at = (count, split, sessions = 1) =>
      run(m, 'UD-Q4_K_M', base, { ...opts, count, split, sessions }).r;
    const oneGpu = at(1, null);
    // --split-mode layer: one copy, the GPUs take turns; one stream gets one GPU's speed (or a
    // hair less for the hand-over), never more.
    const layer = at(2, 'layer');
    assert.equal(layer.placement, 'pipeline');
    assert.ok(layer.perStream <= oneGpu.perStream && layer.perStream > 0.97 * oneGpu.perStream);
    // --split-mode row: one copy (not one per GPU), each GPU reads half the weights, the main GPU
    // reads the whole cache; unmeasured on these GPUs, so low confidence.
    const row = at(2, 'tensor');
    assert.deepEqual(row.plan, { tensorParallel: 2, replicas: 1, pipeline: 1 });
    assert.ok(
      close(
        row.peakSeconds,
        (row.weightsReadGb / 2 + row.kvReadGb * row.kvFactor) / base.gpuBandwidthGBs,
      ),
    );
    assert.equal(row.confidence, 'low');
    assert.ok(row.assumptions.includes('rowSplitNote'));
    // One llama-server per GPU: each stream runs at exactly one GPU's speed, and sessions scale:
    // 8 sessions as 4 per GPU beat 8 in one layer-split batch.
    const data = at(2, 'data');
    assert.ok(close(data.perStream, oneGpu.perStream));
    assert.ok(at(2, 'data', 8).aggregate > 1.2 * at(2, 'layer', 8).aggregate);
    assert.ok(close(at(2, 'data', 8).perStream, at(1, null, 4).perStream));
    // Two copies hold two sets of weights, so fewer sessions fit than in one layer-split copy.
    const cap = (split) =>
      capacityOf({ modelId: 'q36', recipe: 'UD-Q4_K_M', hwId: base.id, count: 2, split, ...opts });
    assert.equal(cap('data').copies, 2);
    assert.ok(cap('data').maxConcurrency < cap('layer').maxConcurrency);
    assert.ok(close(cap('data').memory.weightsGb, 2 * artifact(m, 'UD-Q4_K_M').gb));
  },
);

check('2 × RTX 5090, Llama 3.3 70B 4-bit needs both GPUs: no copy per GPU', () => {
  const m = model('llama70');
  const opts = { ram: 96, count: 2, engineId: 'llamacpp' };
  const at = (split) => run(m, 'Q4_K_M', hardware('desktop5090'), { ...opts, split });
  assert.equal(at('layer').p.fit, 'gpu');
  assert.equal(at('data').p.fit, 'none');
  assert.equal(at('data').r, null);
  const c = capacityOf({
    modelId: 'llama70',
    recipe: 'Q4_K_M',
    hwId: 'desktop5090',
    ...opts,
    split: 'data',
  });
  assert.equal(c.fits, false);
  assert.equal(c.reasonCode, 'too_big');
  // Row split reads half the weights per GPU; the layer split reads them all in turn.
  assert.ok(at('tensor').r.perStream > at('layer').r.perStream);
  assert.equal(at('tensor').r.confidence, 'low');
  assert.notEqual(at('layer').r.confidence, 'low');
});

check('8 × RTX PRO 6000, vLLM: tensor parallel 8 vs pipeline parallel 8', () => {
  const m = model('llama70');
  const at = (split, sessions) =>
    run(m, 'BF16', hardware('rtxproserver'), { engineId: 'vllm', split, sessions }).r;
  const tp1 = at('tensor', 1);
  const pp1 = at('layer', 1);
  assert.deepEqual(tp1.plan, { tensorParallel: 8, replicas: 1, pipeline: 1 });
  assert.deepEqual(pp1.plan, { tensorParallel: 1, replicas: 1, pipeline: 8 });
  // One stream: pipeline stages run in turn (one GPU's speed for all the weights); tensor
  // parallel reads an eighth per GPU, less the all-reduces.
  assert.ok(tp1.perStream > 4 * pp1.perStream);
  // vLLM keeps one batch per stage in flight: 8 sessions run as 8 batches of one, so each
  // stream keeps its single-stream speed and the aggregate grows 8-fold.
  const pp8 = at('layer', 8);
  assert.equal(pp8.plan.batches, 8);
  assert.ok(close(pp8.perStream, pp1.perStream, 1e-3));
  assert.ok(pp8.assumptions.includes('pipelineBatchesNote'));
  // Neither is measured on these GPUs.
  for (const r of [tp1, pp1, pp8]) assert.equal(r.confidence, 'low');
  // llama.cpp's layer split runs all its sessions as one batch: no such gain.
  const l = (sessions) =>
    run(model('q27'), 'Q8_0', hardware('desktop5090'), {
      ram: 96,
      count: 2,
      engineId: 'llamacpp',
      sessions,
    }).r;
  assert.equal(l(8).plan.batches, undefined);
  assert.ok(l(8).perStream < l(1).perStream);
});

check('shared-memory SoC: one pool, counted once, never offloaded', () => {
  for (const [id, gb] of [
    ['strixhalo', 128],
    ['dgxspark', 128],
    ['studiom5u', 512],
  ]) {
    const base = hardware(id);
    const hw = machineOf(base);
    assert.equal(totalMemoryGb(hw), gb);
    assert.equal(hw.hostMemory, null);
    const big = model('qflash');
    const p = placeArtifact(big, artifact(big, 'BF16'), hw, { contextTokens: 4096 });
    assert.equal(p.ramGb, 0);
    assert.ok(['unified', 'none'].includes(p.fit));
  }
  // Strix Halo: the GPU may use 96 of the 128 GB; the cap lies inside the pool, not added to it.
  const strix = machineOf(hardware('strixhalo'));
  const g = model('gptoss120');
  const p = placeArtifact(g, artifact(g, 'MXFP4'), strix, { contextTokens: 4096 });
  assert.equal(p.poolGb, 96);
  const r = decodeRate(g, p, strix);
  assert.equal(r.placement, 'unified');
  assert.equal(r.hostSeconds, 0);
  assert.equal(r.linkSeconds, 0);
  assert.equal(r.bound, 'bandwidth');
});

check('MoE expert offload beats dense offload of the same size', () => {
  // Same file size and shape: the MoE keeps attention and shared weights on the GPU and reads
  // only the routed experts it uses from system RAM; the dense model reads its whole RAM share.
  const moe = model('q122');
  const art = artifact(moe, 'Q4_K_M');
  const dense = {
    ...moe,
    id: 'dense-twin',
    activeParamsB: moe.paramsB,
    experts: undefined,
  };
  const hw = machineOf(hardware('desktop5090'), { ram: 192, engine: engine('llamacpp') });
  const pm = placeArtifact(moe, art, hw, { contextTokens: 4096 });
  const pd = placeArtifact(dense, art, hw, { contextTokens: 4096 });
  assert.equal(pm.ramGb, pd.ramGb);
  const rm = decodeRate(moe, pm, hw);
  const rd = decodeRate(dense, pd, hw);
  assert.equal(rm.placement, 'experts');
  assert.equal(rd.placement, 'layers');
  assert.ok(rm.perStream > 2 * rd.perStream);
  // The same MoE on an engine that only offloads whole layers (Ollama) is slower.
  const ollama = machineOf(hardware('desktop5090'), { ram: 192, engine: engine('ollama') });
  const ro = decodeRate(moe, placeArtifact(moe, art, ollama, { contextTokens: 4096 }), ollama);
  assert.equal(ro.placement, 'layers');
  assert.ok(rm.perStream > ro.perStream);
  // Expert bytes add up to the file: shared + experts = artifact size.
  const ex = expertBytesOf(moe, art);
  assert.ok(close(ex.sharedGb + ex.expertGb, art.gb, 1e-9));
});

check('unknown stays unknown: no host row, no shape, no tensor rate', () => {
  // A known host without a documented population for this RAM size: speed unknown, not 0.
  const m = model('llama70');
  const gpu = { ...hardware('pro6000'), host: 'epyc9555-12ch' };
  const x = run(m, 'BF16', gpu, { ram: 192, engineId: 'llamacpp' });
  assert.equal(x.p.fit, 'offload');
  assert.equal(x.hw.hostMemory.gbs, null);
  assert.equal(x.r, null);
  // A machine with system RAM but no host in the catalog: the generic default, labelled.
  const bare = { ...hardware('desktop5090'), host: undefined };
  const y = run(model('llama70'), 'Q4_K_M', bare, { ram: 96, engineId: 'llamacpp' });
  assert.equal(y.hw.hostMemory.assumed, true);
  assert.ok(y.r.assumptions.includes('systemRamBandwidthGBs'));
  // No hidden size: the hand-over between GPUs cannot be costed, so a split is unknown.
  const shapeless = { ...model('q27'), shape: undefined };
  assert.equal(
    run(shapeless, 'UD-Q4_K_M', hardware('desktop5090'), {
      ram: 96,
      count: 2,
      engineId: 'llamacpp',
    }).r,
    null,
  );
  // No vendor tensor rate (Apple): no time to first token.
  const mac = machineOf(hardware('studiom5u'));
  const q = model('q27');
  const p = placeArtifact(q, artifact(q, '4bit'), mac, { contextTokens: 4096 });
  assert.equal(prefillSeconds(q, p, mac, { promptTokens: 1000 }), null);
});

check('offloaded prompts copy the RAM-resident weights to the GPU once per micro-batch', () => {
  const m = model('llama70');
  const x = run(m, 'Q4_K_M', hardware('desktop5090'), { ram: 96, engineId: 'llamacpp' });
  const short = prefillSeconds(m, x.p, x.hw, { promptTokens: A.prefillChunkTokens });
  const long = prefillSeconds(m, x.p, x.hw, { promptTokens: 4 * A.prefillChunkTokens });
  assert.ok(short.linkSeconds > 0);
  assert.ok(close(long.linkSeconds, 4 * short.linkSeconds, 1e-9));
  assert.ok(short.assumptions.includes('prefillOffloadNote'));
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
