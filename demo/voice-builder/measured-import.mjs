// Builds measured.json: measured decode speeds that may be shown publicly, matched to catalog ids,
// one best row per combination, each with its source's credit and its own link.
// Run: node demo/voice-builder/measured-import.mjs --from <benchmark store dir> [--ondevice <dir>]
// (--ondevice: the research folder holding the phones' measurements.json; see below).
// The store dir holds data/records.jsonl (normalized records with `public_display`, `licence`,
// `attribution`, catalog ids and per-field provenance; see DATA_SOURCES.md §5b).
//
// Rights (DATA_SOURCES.md §5b): a record is kept when its source licence allows display with
// credit (CC BY 4.0 datasets: llm-speed, Spheron, RigBase, tristanbes/m5-ultra-llm-bench; MIT,
// Apache-2.0 or CC BY repositories), or when it is a number posted on GitHub in ggml-org/llama.cpp
// or ml-explore (shown as a fact with its link). Dropped: LocalScore (terms not confirmed),
// repositories without a licence, llama.cpp thread #23313 (its posts forbid commercial use),
// RigBase rows that only relay a Reddit post, and llm-speed runs published after its CC BY
// dataset release (API terms not confirmed).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import prettier from 'prettier';
import catalog from './catalog.json' with { type: 'json' };
import { BUCKETS, bucketOf, normQuant, publicRecord } from './measured.js';

const here = dirname(fileURLToPath(import.meta.url));
const argFrom = process.argv.indexOf('--from');
if (argFrom < 0 || !process.argv[argFrom + 1]) {
  console.error('usage: node demo/voice-builder/measured-import.mjs --from <benchmark store dir>');
  process.exit(2);
}
const from = process.argv[argFrom + 1];
const records = readFileSync(join(from, 'data', 'records.jsonl'), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l));

/** Sources whose numbers may be shown, with the credit line each row carries. */
const SOURCES = {
  'llm-speed': { name: 'llm-speed', licence: 'CC BY 4.0', home: 'https://llm-speed.com/data' },
  spheron: {
    name: 'Spheron GPU benchmarks',
    licence: 'CC BY 4.0',
    home: 'https://github.com/spheronai/gpu-benchmarks',
  },
  rigbase: { name: 'RigBase', licence: 'CC BY 4.0', home: 'https://getrigbase.com' },
  'hf:tristanbes/m5-ultra-llm-bench': {
    name: 'tristanbes/m5-ultra-llm-bench',
    licence: 'CC BY 4.0',
    home: 'https://huggingface.co/datasets/tristanbes/m5-ultra-llm-bench',
  },
  'llama.cpp-github': {
    name: 'llama.cpp GitHub',
    licence: 'fact with link (GitHub post)',
    home: 'https://github.com/ggml-org/llama.cpp',
  },
  'mlx-github': {
    name: 'MLX GitHub',
    licence: 'fact with link (GitHub post)',
    home: 'https://github.com/ml-explore/mlx-lm',
  },
};
const sourceOf = (r) => {
  if (SOURCES[r.source]) return SOURCES[r.source];
  const repo = r.source.slice(5);
  return { name: repo, licence: r.licence, home: `https://github.com/${repo}` };
};

const ENGINE_OF = [
  [/llamafile/i, null],
  [/ollama/i, 'ollama'],
  [/lm ?studio/i, 'lmstudio'],
  [/llama/i, 'llamacpp'],
  [/mlx/i, 'mlx'],
  [/vllm/i, 'vllm'],
];
const engineIdOf = (label) => ENGINE_OF.find(([rx]) => rx.test(label ?? ''))?.[1] ?? null;
const formatOfRecord = (r, engineId) =>
  engineId === 'mlx' || /bit$/i.test(r.quant ?? '')
    ? 'mlx'
    : engineId === 'vllm' || /sglang/i.test(r.engine ?? '')
      ? 'safetensors'
      : 'gguf';
const HW = new Map(catalog.hardware.map((h) => [h.id, h]));
const MODELS = new Map(catalog.models.map((m) => [m.id, m]));

/** The catalog artifact a record ran: same format and quant name ('exact'), else nearest bits. */
function artifactOf(model, format, quant) {
  const same = model.artifacts.filter((a) => (a.format ?? 'gguf') === format);
  const q = normQuant(quant);
  const exact = same.find((a) => normQuant(a.q) === q);
  if (exact) return { artifact: exact, match: 'exact' };
  const bits = Number(String(q).match(/(\d+)/)?.[1]);
  if (!bits) return null;
  const near = same
    .filter((a) => Math.abs(a.bits - bits) < 1)
    .sort((a, b) => Math.abs(a.bits - bits) - Math.abs(b.bits - bits))[0];
  return near ? { artifact: near, match: 'near' } : null;
}

const RANK = ['controlled_single_owner', 'standardized_tool_crowd', 'self_reported_tool'];
const better = (a, b) =>
  (a.qm === 'exact') - (b.qm === 'exact') ||
  RANK.indexOf(b.method) - RANK.indexOf(a.method) ||
  String(a.d).localeCompare(String(b.d));

const best = new Map();
const dropped = {};
const drop = (why) => (dropped[why] = (dropped[why] ?? 0) + 1);
// Quant names a link may carry ("Qwen3.8-27B-NVFP4-GGUF"), to catch a record filed under another.
const QUANT_TOKEN = /\b(?:NVFP4|MXFP4|FP8|AWQ|GPTQ|EXL2|IQ\d_[A-Z]+|Q\d_K_[SML]|Q\d_\d)\b/gi;
// Source machines filed under a catalog machine they only resemble (same chip, other GPU cores or
// memory): mac-llm-bench names its rig in the result path (QA 60: a 10-core-GPU 32 GB M5 run is
// not the 8-core-GPU 16 GB Air).
const RIGS = { 'm5_10c-10g_32gb': 'M5, 10-core GPU, 32 GB' };
const rigOf = (r) => RIGS[String(r.source_url ?? '').match(/\/raw\/([^/]+)\//)?.[1]] ?? null;
for (const r of records) {
  if (!(r.tg_tps_per_stream > 0)) continue;
  if (!r.catalog_hardware_id || !r.model_id) continue;
  if (!publicRecord(r)) {
    drop('licence');
    continue;
  }
  if (r.duplicate_of) continue;
  if (r.spec_decode && !/^none$/i.test(r.spec_decode)) continue;
  if (r.gpu_layers != null && r.gpu_layers >= 0 && r.gpu_layers < 90 && r.hw_class !== 'apple') {
    drop('partial offload');
    continue;
  }
  // llama-bench with `dev: none` ran on the CPU only (e.g. a CPU threading PR on a GPU machine):
  // not a GPU build's speed (QA: 21.6 tok/s filed under an RTX PRO 6000).
  if (/"dev":\s*"none"/i.test(r.notes ?? '')) {
    drop('CPU only (llama-bench dev none)');
    continue;
  }
  const base = HW.get(r.catalog_hardware_id);
  const model = MODELS.get(r.model_id);
  if (!base || !model) continue;
  const n = Math.max(1, Number(r.accelerator_count) || 1);
  const unit = base.scaleOut?.unit ?? 'machine';
  if (base.gpusPerMachine ? n !== base.gpusPerMachine : unit !== 'gpu' && n > 1) {
    drop('machine count');
    continue;
  }
  const engineId = engineIdOf(r.engine);
  const format = formatOfRecord(r, engineId);
  const art = artifactOf(model, format, r.quant);
  if (!art) {
    drop('quant not in catalog');
    continue;
  }
  // A record whose own link names another file format than its quant label (an "…-NVFP4-GGUF"
  // repository filed as Q8_0) ran a file we cannot identify: dropped, never shown as "exact".
  const linkQuants = (String(r.source_url ?? '').match(QUANT_TOKEN) ?? []).map(normQuant);
  if (linkQuants.length && !linkQuants.includes(normQuant(r.quant))) {
    drop('link names another quant');
    continue;
  }
  // Physics: one stream cannot read the weights much faster than the memory bandwidth allows.
  // The ceiling is bandwidth ÷ the file's active share, +25% for tables a step does not read
  // (embeddings); a row above it measured another file or another machine.
  const bw = (base.gpuBandwidthGBs ?? r.bw_gbs ?? null) * n;
  const activeShare =
    model.activeParamsB && model.paramsB ? Math.min(1, model.activeParamsB / model.paramsB) : 1;
  const ceiling = bw > 0 ? (bw / (art.artifact.gb * activeShare)) * 1.25 : Infinity;
  if ((Number(r.concurrency) || 1) === 1 && r.tg_tps_per_stream > ceiling) {
    drop('above the bandwidth ceiling');
    continue;
  }
  // A llama.cpp PR thread about another backend (e.g. "vulkan: …" on a CUDA card) measured that
  // backend: shown as a near engine with the backend named, never as the build's own engine.
  const prBackend = /issue '(vulkan|sycl|opencl|hip|musa|cann|webgpu|metal|cuda):/i.exec(
    r.notes ?? '',
  )?.[1];
  const otherBackend =
    prBackend && !(base.backends ?? []).some((b) => b.toLowerCase() === prBackend.toLowerCase())
      ? prBackend
      : null;
  const kvTokens = Math.round(
    (r.ctx_depth ?? 0) + (r.prompt_tokens ?? 0) + (r.output_tokens ?? 0) / 2,
  );
  const kv =
    r.kv_cache_dtype && !/^(f16|fp16|bf16|auto)$/i.test(r.kv_cache_dtype)
      ? String(r.kv_cache_dtype)
      : null;
  const sessions = Math.max(1, Number(r.concurrency) || 1);
  const by = String(r.attribution ?? '').match(/post by (@[\w-]+)/)?.[1] ?? null;
  const row = {
    h: base.id,
    g: base.gpusPerMachine ? 1 : n,
    m: model.id,
    q: art.artifact.q,
    f: format,
    qm: art.match,
    rq: r.quant ?? null,
    e: otherBackend ? null : engineId,
    el: otherBackend
      ? `${String(r.engine ?? '').slice(0, 24)}, ${{ vulkan: 'Vulkan', metal: 'Metal', webgpu: 'WebGPU' }[otherBackend.toLowerCase()] ?? otherBackend.toUpperCase()} backend`
      : String(r.engine ?? '').slice(0, 24),
    b: bucketOf(kvTokens),
    t: kvTokens,
    kv,
    s: sessions,
    tps: Math.round(r.tg_tps_per_stream * 10) / 10,
    agg: r.output_tps_aggregate > 0 ? Math.round(r.output_tps_aggregate * 10) / 10 : null,
    d: r.measured_date ?? null,
    src: r.source,
    by,
    u: r.source_url,
    // The source's own machine where it is a sibling of the catalog's (measured.js `rig`).
    rig: rigOf(r) ?? undefined,
    method: r.method,
  };
  const key = [row.h, row.g, row.m, row.q, row.f, row.e, row.b, row.s, row.kv].join('|');
  const had = best.get(key);
  if (!had || better(row, had) > 0) best.set(key, row);
}

// On-device phone runs (--ondevice <research dir>/ondevice): Google's LiteRT-LM model cards on
// Hugging Face (litert-community, Apache-2.0 repos), GPU backend, 1,024-token prompt and 256
// generated tokens at a 2,048-token context, no speculative decoding. Decode tok/s and time to
// first token, as the cards publish them; the cards give no run date, so none is stored.
const ONDEVICE_SOURCE = {
  name: 'Google LiteRT-LM model card',
  licence: 'Apache-2.0 (model card repository)',
  home: 'https://huggingface.co/litert-community',
};
const PHONE_OF = { 'Galaxy S26 Ultra': 's26ultra', 'iPhone 17 Pro': 'iphone17pro' };
const PHONE_MODEL_OF = { 'Gemma 4 E2B-it': 'gemmae2', 'Gemma 4 E4B-it': 'gemmae4' };
const argDevice = process.argv.indexOf('--ondevice');
const ondevice =
  argDevice < 0
    ? []
    : JSON.parse(readFileSync(join(process.argv[argDevice + 1], 'measurements.json'), 'utf8'))
        .measurements;
for (const x of ondevice) {
  const h = PHONE_OF[x.device];
  const m = PHONE_MODEL_OF[x.model];
  if (!h || !m || x.runtime !== 'LiteRT-LM' || x.backend !== 'GPU') continue;
  if (!HW.has(h) || !artifactOf(MODELS.get(m), 'litertlm', 'LiteRT')) {
    drop('ondevice_not_in_catalog');
    continue;
  }
  if (
    x.decode?.status !== 'measured' ||
    !/huggingface\.co\/litert-community\//.test(x.decode.source)
  ) {
    drop('ondevice_not_model_card');
    continue;
  }
  const row = {
    h,
    g: 1,
    m,
    q: 'LiteRT',
    f: 'litertlm',
    qm: 'exact',
    rq: 'LiteRT (mixed 2/4/8-bit)',
    e: 'edgegallery',
    el: 'LiteRT-LM, GPU',
    b: bucketOf(1024),
    t: 1024,
    s: 1,
    tps: x.decode.value,
    ...(x.ttft?.status === 'measured' ? { tt: x.ttft.value, tp: 1024 } : {}),
    src: 'hf:litert-community',
    by: 'Google',
    u: x.decode.source,
  };
  best.set([row.h, row.g, row.m, row.q, row.f, row.e, row.b, row.s].join('|'), row);
}

const rows = [...best.values()]
  // `method` only ranks rows; it is not shipped.
  .map((row) =>
    Object.fromEntries(Object.entries(row).filter(([k, v]) => k !== 'method' && v != null)),
  )
  .sort((a, b) =>
    [a.h, a.m, a.q, a.e ?? '', a.s, a.b]
      .join('|')
      .localeCompare([b.h, b.m, b.q, b.e ?? '', b.s, b.b].join('|')),
  );
const used = new Set(rows.map((r) => r.src));
const out = {
  about:
    'Measured decode speeds (tokens per second per stream) from sources that allow display with credit, matched to catalog hardware, model, version (q, f; qm: exact quant name or nearest bits), engine (e), KV tokens read per step (t, bucket b), and parallel sessions (s). One row per combination. Built by measured-import.mjs; licence rules in DATA_SOURCES.md §5b.',
  // The store's build date, so a re-import of the same store writes the same file.
  store: JSON.parse(readFileSync(join(from, 'data', 'counts.json'), 'utf8')).built_at.slice(0, 10),
  buckets: BUCKETS,
  sources: Object.fromEntries(
    [...used].sort().map((s) => {
      if (s === 'hf:litert-community') return [s, ONDEVICE_SOURCE];
      const r = records.find((x) => x.source === s);
      return [s, sourceOf(r)];
    }),
  ),
  rows,
};
const path = join(here, 'measured.json');
const json = await prettier.format(JSON.stringify(out), {
  ...(await prettier.resolveConfig(path)),
  filepath: path,
});
writeFileSync(path, json);
console.log(
  `measured.json: ${rows.length} rows, ${(json.length / 1024).toFixed(0)} KB; dropped ${JSON.stringify(dropped)}`,
);
