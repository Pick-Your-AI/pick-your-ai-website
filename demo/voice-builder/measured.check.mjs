// Measured overlay (measured.js, measured.json) and the per-class decode calibration
// (estimator.js calibrationOf, defaultSlotsOf; catalog engine `calibration.classes`).
// Run: node demo/voice-builder/measured.check.mjs
import { createPhrasebook } from './template.js';
import book from './phrasebook.json' with { type: 'json' };
import assert from 'node:assert/strict';
import catalog from './catalog.json' with { type: 'json' };
import data from './measured.json' with { type: 'json' };
import { MEASURED, measuredFor, publicRecord } from './measured.js';
import {
  classCalibrationOf,
  decodeRate,
  defaultSlotsOf,
  machineOf,
  placeArtifact,
} from './estimator.js';

const checks = [];
const check = (name, fn) => checks.push([name, fn]);
const model = (id) => catalog.models.find((m) => m.id === id);
const hardware = (id) => catalog.hardware.find((h) => h.id === id);
const engine = (id) => catalog.engines.find((e) => e.id === id);
const artifact = (m, q) => m.artifacts.find((a) => a.q === q);
const w20 = (xs) => xs.filter((x) => x >= 0.8 && x <= 1.25).length / xs.length;
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

check(
  'licence filter: only sources that allow display, never LocalScore, #23313 or unlicensed repos',
  () => {
    const base = { source_url: 'https://example.org/x', licence: 'CC BY 4.0' };
    assert.equal(publicRecord({ ...base, source: 'llm-speed', public_display: 'yes' }), true);
    assert.equal(
      publicRecord({
        ...base,
        source: 'llm-speed',
        public_display: 'facts+link (confirm API terms)',
      }),
      false,
    );
    assert.equal(publicRecord({ ...base, source: 'localscore', public_display: 'yes' }), false);
    const gh = { source: 'llama.cpp-github', public_display: 'facts+link' };
    assert.equal(
      publicRecord({ ...gh, source_url: 'https://github.com/ggml-org/llama.cpp/discussions/4167' }),
      true,
    );
    assert.equal(
      publicRecord({
        ...gh,
        source_url: 'https://github.com/ggml-org/llama.cpp/discussions/23313',
      }),
      false,
    );
    const repo = {
      source: 'repo:a/b',
      source_url: 'https://github.com/a/b',
      public_display: 'yes (attribute repo)',
    };
    assert.equal(publicRecord({ ...repo, licence: 'MIT' }), true);
    assert.equal(
      publicRecord({
        ...repo,
        licence: 'NONE',
        public_display: 'no: private calibration only (no licence)',
      }),
      false,
    );
    assert.equal(
      publicRecord({
        ...base,
        source: 'rigbase',
        public_display: 'caution: Reddit-derived; facts+link only',
      }),
      false,
    );
    // The shipped file holds only such rows, each with its link and its source's credit.
    for (const r of data.rows) {
      assert.ok(/^https:\/\//.test(r.u), `${r.src}: link`);
      assert.ok(!/\/23313\b/.test(r.u) && r.src !== 'localscore', r.u);
      const s = data.sources[r.src];
      assert.ok(s?.name && s?.licence && s?.home, `${r.src}: credit`);
      if (r.src.startsWith('repo:')) assert.ok(/MIT|Apache|CC.?BY/.test(s.licence), r.src);
    }
    assert.ok(JSON.stringify(data).length < 300 * 1024, 'measured.json stays under 300 KB');
  },
);

check(
  'overlay picks the right row: exact build, near version or engine, depth bucket, none',
  () => {
    const q27 = model('q27');
    const at = (q, engineId, kvTokens = 1024, extra = {}) =>
      measuredFor({
        hwId: 'studiom5u',
        modelId: 'q27',
        artifact: artifact(q27, q),
        engineId,
        kvTokens,
        ...extra,
      });
    const exact = at('4bit', 'mlx');
    assert.equal(exact.match, 'exact');
    assert.equal(exact.tps, 54.7);
    assert.equal(exact.sourceId, 'hf:tristanbes/m5-ultra-llm-bench');
    assert.match(exact.url, /huggingface\.co\/datasets\/tristanbes/);
    // The deeper bucket picks the deeper run of the same build.
    assert.equal(at('4bit', 'mlx', 4096).tps, 53.6);
    // UD-Q4_K_M was not measured; plain Q4_K_M on llama.cpp was: a near version, said so.
    const near = at('UD-Q4_K_M', 'llamacpp');
    assert.equal(near.match, 'near');
    assert.deepEqual(near.differs, ['version']);
    assert.equal(near.quant, 'Q4_K_M');
    // Other sessions, other machines and quantized caches never stand in for the build.
    assert.equal(at('4bit', 'mlx', 1024, { sessions: 8 }), null);
    assert.equal(at('4bit', 'mlx', 200000), null);
    // A default-cache measurement never corroborates a quantized cache, and the default (f16) still matches.
    assert.equal(at('4bit', 'mlx', 1024, { kvCache: 'kv8' }), null);
    assert.equal(at('4bit', 'mlx', 1024, { kvCache: 'f16' }).tps, 54.7);
    assert.equal(
      measuredFor({ hwId: 'mbair5', modelId: 'q27', artifact: artifact(q27, 'BF16') }),
      null,
    );
    assert.ok(MEASURED.rows.every((r) => r.kv == null || typeof r.kv === 'string'));
  },
);

check('engine default slots from the docs cap the aggregate (llama-server 4, Ollama 1)', () => {
  const m = model('q27');
  const a = artifact(m, 'UD-Q4_K_M');
  const hw = machineOf(hardware('desktop5090'), { ram: 64, engine: engine('llamacpp') });
  assert.equal(defaultSlotsOf(engine('llamacpp'), 'gguf', hw), 4);
  assert.equal(defaultSlotsOf(engine('ollama'), 'gguf', hw), 1);
  assert.equal(defaultSlotsOf(engine('mlx'), 'mlx', hw), 32);
  assert.equal(defaultSlotsOf(engine('lmstudio'), 'mlx', hw), 1);
  assert.equal(defaultSlotsOf(engine('vllm'), 'safetensors', hw), 256);
  const big = machineOf(hardware('pro6000'), { ram: 128, engine: engine('vllm') });
  assert.equal(defaultSlotsOf(engine('vllm'), 'safetensors', big), 1024);
  const p = placeArtifact(m, a, hw, { contextTokens: 8192, sessions: 16, speed: false });
  const open = decodeRate(m, p, hw);
  const capped = decodeRate(m, { ...p, slots: 4 }, hw);
  const four = decodeRate(
    m,
    { ...placeArtifact(m, a, hw, { contextTokens: 8192, sessions: 4, speed: false }) },
    hw,
  );
  assert.equal(capped.served, 4);
  assert.equal(capped.waiting, 12);
  assert.ok(Math.abs(capped.aggregate - four.aggregate) / four.aggregate < 1e-9);
  assert.ok(open.aggregate > capped.aggregate * 2);
});

check(
  'calibration: MoE layers cost time; classes carry held-out evidence that matches their confidence',
  () => {
    const cls = engine('llamacpp').calibration.classes;
    for (const e of catalog.engines) {
      for (const [id, k] of Object.entries(e.calibration?.classes ?? {})) {
        const ho = k.heldOutBySource;
        assert.ok(ho && k.rows > 0 && k.sources > 0 && k.confidence, `${e.id}/${id}`);
        if (k.confidence === 'high')
          assert.ok(
            ho.within20 >= 0.75 && ho.medianRatio >= 0.9 && ho.medianRatio <= 1.1,
            `${e.id}/${id}`,
          );
        if (k.confidence === 'medium') assert.ok(ho.within20 >= 0.5, `${e.id}/${id}`);
      }
    }
    for (const low of ['intel-arc', 'legacy-datacenter', 'igpu', 'nvidia-datacenter'])
      assert.equal(cls[low].confidence, 'low', low);
    // A class an engine has no fit for borrows its nearest measured class, named, at low confidence.
    const near = classCalibrationOf(engine('vllm'), 'amd-instinct');
    assert.equal(near.nearest, 'nvidia-datacenter');
    assert.equal(near.confidence, 'low');
    assert.equal(
      near.decodeEfficiency,
      engine('vllm').calibration.classes['nvidia-datacenter'].decodeEfficiency,
    );
    assert.equal(classCalibrationOf(engine('ollama'), 'amd-instinct').nearest, 'amd-radeon');
    assert.equal(classCalibrationOf(engine('llamacpp'), 'amd-radeon').nearest, undefined);
    for (const h of catalog.hardware) assert.ok(h.speedClass, `${h.id}: speedClass`);
    // A 40-layer MoE model on an RTX 5090 pays 40 × moeLayerUs per token on llama.cpp.
    const m = model('q36');
    const hw = machineOf(hardware('desktop5090'), { ram: 64, engine: engine('llamacpp') });
    const d = decodeRate(
      m,
      placeArtifact(m, artifact(m, 'UD-Q4_K_M'), hw, { contextTokens: 8192, speed: false }),
      hw,
    );
    assert.ok(Math.abs(d.stepSeconds - (40 * cls['nvidia-consumer'].moeLayerUs) / 1e6) < 1e-12);
    assert.equal(d.confidence, cls['nvidia-consumer'].confidence);
  },
);

check('error bounds per stratum on the public measured rows (single stream, default cache)', () => {
  const groups = new Map();
  for (const r of data.rows) {
    if (r.s !== 1 || r.kv || !r.e || r.g !== 1) continue;
    const m = model(r.m);
    const a = m.artifacts.find((x) => x.q === r.q && (x.format ?? 'gguf') === r.f);
    const hw = machineOf(hardware(r.h), { ram: 128, engine: engine(r.e) });
    const p = placeArtifact(m, a, hw, { contextTokens: Math.max(2048, r.t * 2), speed: false });
    if (!['gpu', 'unified'].includes(p.fit)) continue;
    const est = decodeRate(m, p, hw, { kvTokens: r.t })?.perStream;
    if (!est) continue;
    const key = `${hardware(r.h).speedClass} · ${r.e} · ${m.experts ? 'MoE' : 'dense'}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r.tps / est);
  }
  const all = [...groups.values()].flat();
  assert.ok(all.length >= 100, `${all.length} rows`);
  for (const [key, xs] of groups) {
    if (xs.length < 8) continue;
    const med = median(xs);
    // Bounds from the held-out results (LOAD_MODEL.md §7): no stratum drifts past ±40 %.
    assert.ok(med > 0.6 && med < 1.67, `${key}: median ${med.toFixed(2)} (n=${xs.length})`);
  }
  assert.ok(median(all) > 0.85 && median(all) < 1.18, `overall median ${median(all).toFixed(2)}`);
  assert.ok(w20(all) >= 0.5, `overall within ±20 %: ${w20(all).toFixed(2)}`);
});

check(
  'no mislabelled rows: link names the same file, under the bandwidth ceiling, backend named',
  () => {
    // QA: an "…-NVFP4-GGUF" run filed as Q8_0 showed 71.8 tok/s beside a Q8_0 build on an RTX 5090,
    // above what 1,792 GB/s can read from a 29 GB file.
    assert.ok(!data.rows.some((r) => /NVFP4-GGUF/i.test(r.u) && r.rq === 'Q8_0'));
    // QA: a CPU-only llama-bench run (`dev: none`, PR 26678) filed under an RTX PRO 6000.
    assert.ok(!data.rows.some((r) => r.h === 'pro6000' && r.m === 'q36' && r.tps < 30));
    for (const r of data.rows) {
      if (r.s !== 1) continue;
      const m = model(r.m);
      const h = hardware(r.h);
      const a = m.artifacts.find((x) => x.q === r.q && (x.format ?? 'gguf') === r.f);
      const bw = h.gpuBandwidthGBs != null ? h.gpuBandwidthGBs * r.g : null;
      if (!bw || !a) continue;
      const share = m.activeParamsB && m.paramsB ? Math.min(1, m.activeParamsB / m.paramsB) : 1;
      assert.ok(r.tps <= (bw / (a.gb * share)) * 1.25, `${r.h} ${r.m} ${r.q}: ${r.tps} tok/s`);
    }
    // A llama.cpp PR about the Vulkan backend on a CUDA card is never the build's own engine.
    const vk = data.rows.find(
      (r) => r.h === 'desktop5090' && r.m === 'gemmae4' && /Vulkan/.test(r.el ?? ''),
    );
    assert.ok(vk && vk.e == null, 'Vulkan PR run kept with its backend named');
    const r = measuredFor({
      hwId: 'desktop5090',
      modelId: 'gemmae4',
      artifact: artifact(model('gemmae4'), 'Q4_K_M'),
      engineId: 'llamacpp',
    });
    if (r)
      assert.ok(r.match === 'near' || r.engineId === 'llamacpp', 'not shown as the CUDA build');
  },
);

check('phones: LiteRT-LM model-card runs, with time to first token, on the same file only', () => {
  for (const [hwId, modelId, tps, ttft] of [
    ['s26ultra', 'gemmae2', 52.1, 0.3],
    ['iphone17pro', 'gemmae2', 56.5, 0.3],
    ['s26ultra', 'gemmae4', 22.1, 0.8],
    ['iphone17pro', 'gemmae4', 25.1, 0.9],
  ]) {
    const m = model(modelId);
    const r = measuredFor({
      hwId,
      modelId,
      artifact: artifact(m, 'LiteRT'),
      engineId: 'edgegallery',
    });
    assert.equal(r?.match, 'exact', `${hwId} ${modelId}`);
    assert.equal(r.tps, tps);
    assert.equal(r.ttftSeconds, ttft);
    assert.equal(r.ttftPromptTokens, 1024);
    assert.match(r.url, /^https:\/\/huggingface\.co\/litert-community\//);
    assert.equal(r.date, null, 'the model cards give no run date');
    // Another file of the same model on the phone has no measured row (fit stays unconfirmed).
    assert.equal(measuredFor({ hwId, modelId, artifact: artifact(m, 'Q4_K_M') }), null);
  }
  // Rows elsewhere carry no time to first token.
  assert.ok(data.rows.filter((r) => r.tt != null).every((r) => r.src === 'hf:litert-community'));
  assert.equal(data.sources['hf:litert-community'].licence, 'Apache-2.0 (model card repository)');
});

// Browser-free stubs: gauge.js reads matchMedia at load.
globalThis.matchMedia ??= () => ({ matches: true, addEventListener() {}, addListener() {} });
const gauge = await import('./gauge.js');
const { applyTurn, initialState } = await import('./engine.js');
const { deriveContext } = await import('./providers.js');
const { cellOf, measure } = await import('./compare.js');
const built = (acts) =>
  deriveContext(
    acts.reduce(
      (s, [slot, value]) => applyTurn(s, [{ type: 'set', slot, value }]).state,
      initialState(),
    ).values,
  );
const strip = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

check('a near measured row always says what differs, in every formatter (split only)', () => {
  const mz = measuredFor({
    hwId: 'desktop4090',
    gpus: 2,
    modelId: 'gemma26',
    artifact: artifact(model('gemma26'), 'Q8_0'),
    engineId: 'llamacpp',
    split: 'layer',
  });
  assert.equal(mz.match, 'near');
  // The source recorded no split: unrecorded is not "different".
  assert.deepEqual(mz.differs, ['splitUnrecorded']);
  for (const text of [
    gauge.measuredNear(mz),
    gauge.measuredText(mz),
    gauge.measuredWords(mz),
    strip(gauge.measuredHtml(mz)),
  ])
    assert.match(text, /unrecorded GPU split/);
  for (const text of [gauge.measuredNear(mz), gauge.measuredText(mz), gauge.measuredWords(mz)])
    assert.doesNotMatch(text, /different GPU split/);
});

check('the near-measured summary names what is unmatched in words, never a raw code', () => {
  const text = createPhrasebook(book).say('summary.verified_near', {
    chosen: { measured: { differs: ['splitUnrecorded', 'depth'] } },
  });
  assert.doesNotMatch(text, /splitUnrecorded|differs in/);
  assert.match(text, /GPU split.*not record/);
});

check('an idle percentile is shown as idle, never 0.0 tok/s or ∞× slower', () => {
  const idle = measure(
    built([
      ['hw', 'studiom5u'],
      ['count', 2],
      ['model', 'lfm3'],
      ['recipe', '8bit'],
      ['engine', 'mlx'],
      ['users', 2],
      ['profile', 'chat'],
      ['ctx', 32768],
    ]),
  );
  assert.equal(idle.r.aggregateTps, 0);
  assert.equal(idle.r.busyStreams, 0);
  assert.ok(idle.r.aggregateTpsBusy > 0);
  const busy = {
    r: { fits: true, aggregateTps: 454, busyStreams: 4, percentile: 0.95 },
    concurrency: 4,
  };
  const text = strip(cellOf('total', idle, busy, { aggregate: 454 }));
  assert.match(text, /idle at p95/);
  assert.match(text, /while at least one stream is busy/);
  assert.doesNotMatch(text, /0\.0|∞|Infinity|NaN|slower/);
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
