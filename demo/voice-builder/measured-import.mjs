// Builds measured.json: measured decode speeds that may be shown publicly, matched to catalog ids,
// one best row per combination, each with its source's credit and its own link.
// Run: node demo/voice-builder/measured-import.mjs --from <benchmark store dir>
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
    e: engineId,
    el: String(r.engine ?? '').slice(0, 24),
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
    method: r.method,
  };
  const key = [row.h, row.g, row.m, row.q, row.f, row.e, row.b, row.s, row.kv].join('|');
  const had = best.get(key);
  if (!had || better(row, had) > 0) best.set(key, row);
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
