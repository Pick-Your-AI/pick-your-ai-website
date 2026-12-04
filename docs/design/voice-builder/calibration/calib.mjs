// Estimator vs measured: runs the demo's own estimator (imported read-only from
// demo/voice-builder) over every store record it can express, and writes
// data/calibration.csv + CALIBRATION.md.
//
//   BENCHMARKS_DIR=<research benchmark store> node calib.mjs [--estimator <demo/voice-builder>] [--out CALIBRATION.md]
//
// Decode: decodeRate(model, placement, machineOf(hw, {engine, count}), {kvReadGb}) with the KV the
// measured request actually held: (pre-filled depth + prompt + half the output) tokens per
// session, in the row's KV type where the estimator offers it (kvOptionOf), else 16-bit.
// Prefill: prefillSeconds(...) where the catalog states a tensor rate (NVIDIA cards only).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

if (!process.env.BENCHMARKS_DIR)
  throw new Error('Set BENCHMARKS_DIR to the research benchmark store');
const HERE = process.env.BENCHMARKS_DIR;
const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : d);
const EST_DIR = arg(
  '--estimator',
  fileURLToPath(new URL('../../../../demo/voice-builder/', import.meta.url)),
);
const OUT = arg('--out', join(HERE, 'CALIBRATION.md'));
const CSV_OUT = arg('--csv', join(HERE, 'data', 'calibration.csv'));

const E = await import(pathToFileURL(join(EST_DIR, 'estimator.js')).href);
const catalog = JSON.parse(readFileSync(join(EST_DIR, 'catalog.json'), 'utf8'));
const estHash = createHash('sha1')
  .update(`blob ${readFileSync(join(EST_DIR, 'estimator.js')).length}\0`)
  .update(readFileSync(join(EST_DIR, 'estimator.js')))
  .digest('hex');
const A = catalog.assumptions;
const HW = new Map(catalog.hardware.map((h) => [h.id, h]));
const MODELS = new Map(catalog.models.map((m) => [m.id, m]));
const ENGINES = new Map(catalog.engines.map((e) => [e.id, e]));
const SHAPES = JSON.parse(readFileSync(join(HERE, 'data', 'shapes.json'), 'utf8'));
const records = readFileSync(join(HERE, 'data', 'records.jsonl'), 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l));
const counts0 = 0;
const counts = JSON.parse(readFileSync(join(HERE, 'data', 'counts.json'), 'utf8'));

// ---------- mapping helpers ----------
const ENGINE_MAP = {
  'llama.cpp': 'llamacpp',
  llamafile: 'llamacpp',
  'ik_llama.cpp': 'llamacpp',
  ollama: 'ollama',
  mlx: 'mlx',
  'mlx-lm': 'mlx',
  omlx: 'mlx',
  lmstudio: 'lmstudio',
  vLLM: 'vllm',
  vllm: 'vllm',
  SGLang: 'vllm',
  Ollama: 'ollama',
  MLX: 'mlx',
  oMLX: 'mlx',
  'LM Studio': 'lmstudio',
};
const engineLabel = (e) => {
  const s = String(e ?? '');
  if (/llamafile/i.test(s)) return 'llamafile (legacy)';
  if (/ik_llama/i.test(s)) return 'ik_llama.cpp';
  if (/ollama/i.test(s)) return 'Ollama';
  if (/llama/i.test(s)) return 'llama.cpp';
  if (/omlx/i.test(s)) return 'oMLX';
  if (/mlx/i.test(s)) return 'MLX';
  if (/lmstudio|lm studio/i.test(s)) return 'LM Studio';
  if (/sglang/i.test(s)) return 'SGLang';
  if (/vllm/i.test(s)) return 'vLLM';
  return s || 'unknown';
};
const classLabel = (r) => {
  const c = r.hw_class;
  const id = r.hardware_id ?? '';
  if (c === 'apple') return 'Apple';
  if (c === 'strix_halo') return 'Strix Halo';
  if (c === 'dgx_spark') return 'DGX Spark';
  if (c === 'workstation') return 'Workstation';
  if (c === 'datacenter') return 'Datacenter';
  if (c === 'consumer_gpu')
    return /^rx-|radeon/.test(id)
      ? 'AMD consumer'
      : /^arc-/.test(id)
        ? 'Intel consumer'
        : 'NVIDIA consumer';
  return 'Other';
};
const BITS = [
  [/^IQ1/, 1.8],
  [/^IQ2/, 2.4],
  [/^IQ3/, 3.3],
  [/^IQ4/, 4.3],
  [/^Q2/, 2.6],
  [/^Q3/, 3.5],
  [/^Q4_0/, 4.5],
  [/^Q4_1/, 5.0],
  [/^Q4/, 4.8],
  [/^Q5/, 5.5],
  [/^Q6/, 6.56],
  [/^Q8/, 8.5],
  [/^MXFP4/, 4.25],
  [/^NVFP4/, 4.5],
  [/^FP8/, 8],
  [/^(BF16|F16|FP16)/, 16],
  [/^F32/, 32],
  [/^(\d)bit/, null],
];
/** The row's backend runs on its hardware's GPU (not a CPU run, not a misattributed table). */
function backendOk(r) {
  const b = String(r.backend ?? '');
  if (!b) return true;
  const id = r.hardware_id ?? '';
  const ok =
    r.hw_class === 'apple'
      ? /metal|mtl|mlx/i
      : /^rx-|^radeon|^mi\d|strix/.test(id) || r.hw_class === 'strix_halo'
        ? /rocm|hip|vulkan/i
        : /^arc-/.test(id)
          ? /sycl|vulkan|openvino/i
          : r.hw_class === 'igpu' || r.hw_class === 'edge'
            ? /./
            : /cuda|vulkan/i;
  return ok.test(b);
}

function bitsOf(q, raw = '') {
  if (/qat/i.test(raw) && /^(F16|FP16|BF16)$/i.test(String(q ?? ''))) return null; // QAT checkpoints: bits not in the name
  const s = String(q ?? '').toUpperCase();
  for (const [rx, b] of BITS) {
    const m = s.match(rx);
    if (m) return b ?? Number(m[1]) + 0.5;
  }
  return null;
}
const formatOf = (r) =>
  /mlx/i.test(r.engine ?? '') || /bit$/i.test(r.quant ?? '')
    ? 'mlx'
    : /vllm|sglang/i.test(r.engine ?? '')
      ? 'safetensors'
      : 'gguf';
const KV_ID = (dtype, engineId) => {
  const s = String(dtype ?? '').toLowerCase();
  if (!s || s === 'auto') return null;
  if (/f16|bf16/.test(s) && !/q/.test(s))
    return engineId === 'vllm' ? 'auto' : engineId === 'mlx' ? 'f16' : 'f16';
  if (/q8/.test(s)) return engineId === 'mlx' ? 'kv8' : 'q8_0';
  if (/q4/.test(s)) return engineId === 'mlx' ? 'kv4' : 'q4_0';
  if (/fp8/.test(s)) return 'fp8';
  return undefined; // a type the estimator does not know
};
const bucket = (t) =>
  t <= 2048
    ? '0–2K'
    : t <= 8192
      ? '2–8K'
      : t <= 32768
        ? '8–32K'
        : t <= 131072
          ? '32–128K'
          : '>128K';

function hardwareOf(r, engine) {
  const n = Math.max(1, Number(r.accelerator_count) || 1);
  const NEW_IDS = {
    'rx-9070-xt': 'rx9070xt',
    'rx-9060-xt': 'rx9060xt',
    'radeon-ai-pro-r9700': 'r9700',
    'arc-b580': 'arcb580',
    'arc-pro-b60': 'arcprob60',
    'rtx-5070-ti': 'desktop5070ti',
    'rtx-5070': 'desktop5070',
  };
  const cid = r.catalog_hardware_id ?? NEW_IDS[r.hardware_id];
  if (cid && HW.has(cid)) {
    const base = HW.get(cid);
    if (n > 1 && base.scaleOut?.unit !== 'gpu' && !base.gpusPerMachine)
      return { skip: 'multi-machine' };
    if (base.gpusPerMachine && n !== base.gpusPerMachine)
      return { skip: 'server gpu count differs' };
    return { hw: E.machineOf(base, { engine, count: base.gpusPerMachine ? 1 : n }), catalog: true };
  }
  if (!(r.bw_gbs > 0)) return { skip: 'bandwidth unknown' };
  if (n > 1) return { skip: 'multi-GPU off-catalog' };
  const unified = ['apple', 'strix_halo', 'dgx_spark', 'igpu', 'edge'].includes(r.hw_class);
  const base = {
    id: r.hardware_id,
    memory: unified ? 'unified' : 'dedicated',
    vramGb: unified ? null : (r.memory_gb ?? 1024),
    unifiedGb: unified ? (r.memory_gb ?? r.system_ram_gb ?? 1024) : null,
    gpuShare: 1,
    gpuBandwidthGBs: r.bw_gbs,
    tflopsFp16: null,
    // The estimator's calibration class (catalog hardware `speedClass`) for off-catalog GPUs.
    speedClass: speedClassOf(r),
    backends: ['CUDA', 'Metal', 'Vulkan', 'ROCm', 'CPU'],
    backend: 'CUDA',
    scaleOut: { unit: 'gpu' },
  };
  return { hw: E.machineOf(base, { engine, count: 1 }), catalog: false };
}

// The estimator's speed class of a record (catalog `speedClass`; engine `calibration.classes`).
function speedClassOf(r) {
  const id = r.hardware_id ?? '';
  const c = r.hw_class;
  if (c === 'apple') return /^apple-m[3-9]/.test(id) ? 'apple' : 'apple-m1m2';
  if (c === 'strix_halo') return 'strix-halo';
  if (c === 'dgx_spark') return 'dgx-spark';
  if (/^arc/.test(id)) return c === 'igpu' ? 'igpu' : 'intel-arc';
  if (c === 'igpu' || c === 'edge') return 'igpu';
  if (/^(p40|p100|v100|t4|mi50|mi60|mi100|mi210|k80|m40|quadro-rtx|radeon-pro-vii)/.test(id))
    return 'legacy-datacenter';
  if (/^mi\d/.test(id)) return 'amd-instinct';
  if (/^rx-|radeon|^w\d/.test(id)) return 'amd-radeon';
  if (c === 'datacenter') return 'nvidia-datacenter';
  if (c === 'workstation') return 'nvidia-workstation';
  if (c === 'consumer_gpu') return 'nvidia-consumer';
  return 'other';
}
// Blocks (layers) of a shape: the catalog's for catalog-mapped shapes; a full-attention shape's
// KV layers are all its blocks; off-catalog dense models without a config: 32 × (P/7)^0.4
// (Llama-family depths). The estimator itself never guesses; this is the harness's mapping.
function blocksOf(key, s, total, active) {
  if (String(s?.src ?? '').startsWith('catalog:'))
    return MODELS.get(s.src.slice(8))?.shape?.blocks ?? null;
  if (key === 'qwen3-30b-a3b') return 48;
  if (key === 'glm45-air') return 46;
  return s?.kv?.layers ?? (active >= total ? Math.round(32 * (total / 7) ** 0.4) : null);
}
/** Slots the run had: a declared --parallel / -np / OLLAMA_NUM_PARALLEL, else the engine default. */
const declaredSlots = (r) => {
  const m = String(r.notes ?? '').match(/(?:--parallel|-np|OLLAMA_NUM_PARALLEL=?)\s*(\d+)/);
  return m ? Number(m[1]) : null;
};

function modelOf(r) {
  if (r.model_id && MODELS.has(r.model_id))
    return { model: MODELS.get(r.model_id), how: 'catalog' };
  const s = r.model_shape && SHAPES[r.model_shape];
  const total = s?.paramsB ?? r.params_total_b;
  if (!total) return { skip: 'params unknown' };
  let active = s ? (s.activeParamsB ?? total) : r.params_active_b;
  const moeHint = /\bA\d+(\.\d+)?B\b|moe|\d+x\d+B/i.test(`${r.model_raw ?? ''}`);
  let how = s ? 'shape' : 'params';
  if (active == null) {
    if (moeHint) return { skip: 'MoE active params unknown' };
    active = total;
    how += '+dense-assumed';
  }
  const model = {
    id: r.model_shape ?? r.model_raw,
    paramsB: total,
    activeParamsB: active < total ? active : undefined,
    experts: active < total ? (s?.experts ?? {}) : undefined,
    kv: s?.kv ?? undefined,
    shape: (() => {
      const blocks = blocksOf(r.model_shape, s, total, active);
      return blocks ? { blocks } : undefined;
    })(),
  };
  return { model, how };
}

function artifactOf(r, model) {
  const fmt = formatOf(r);
  if (r.weights_gb > 0)
    return { artifact: { gb: r.weights_gb, format: fmt, bits: bitsOf(r.quant) }, how: 'measured' };
  const b = bitsOf(r.quant, r.model_raw);
  if (r.model_id && MODELS.has(r.model_id) && b) {
    const arts = MODELS.get(r.model_id).artifacts.filter(
      (a) => a.format === fmt || (fmt === 'safetensors' && a.format !== 'mlx'),
    );
    const best = arts.sort((x, y) => Math.abs(x.bits - b) - Math.abs(y.bits - b))[0];
    if (best && Math.abs(best.bits - Math.round(b)) <= 1)
      return { artifact: best, how: 'catalog-artifact' };
  }
  const total = model.paramsB;
  if (b && total)
    return { artifact: { gb: (total * b) / 8, format: fmt, bits: b }, how: 'bits-estimate' };
  return { skip: 'weights unknown' };
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length
    ? s.length % 2
      ? s[(s.length - 1) / 2]
      : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
    : null;
};
const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length
    ? s[Math.min(s.length - 1, Math.max(0, Math.round((p / 100) * (s.length - 1))))]
    : null;
};

// ---------- run ----------
const rows = [];
const skips = {};
const skip = (why) => (skips[why] = (skips[why] ?? 0) + 1);
for (const r of records) {
  const tgMeasured = r.tg_tps_per_stream > 0 ? r.tg_tps_per_stream : null;
  const ppMeasured = r.pp_tps > 0 && r.prompt_tokens > 0 ? r.pp_tps : null;
  if (!tgMeasured && !ppMeasured) continue;
  if (r.duplicate_of) {
    skip('duplicate');
    continue;
  }
  if (r.spec_decode && !/^none$/i.test(r.spec_decode)) {
    skip('speculative decoding');
    continue;
  }
  if (!r.hardware_id || r.hw_class === 'cpu') {
    skip('hardware unresolved / CPU');
    continue;
  }
  if (
    r.gpu_layers === 0 ||
    (r.hw_class !== 'apple' && r.gpu_layers != null && r.gpu_layers < 90 && r.gpu_layers !== -1)
  ) {
    skip('partial GPU offload (ngl < 90)');
    continue;
  }
  if (!backendOk(r)) {
    skip('backend inconsistent with hardware (CPU run or misattributed)');
    continue;
  }
  const engineId = ENGINE_MAP[r.engine] ?? ENGINE_MAP[engineLabel(r.engine)] ?? null;
  const engine = engineId ? ENGINES.get(engineId) : null;
  const H = hardwareOf(r, engine);
  if (H.skip) {
    skip(H.skip);
    continue;
  }
  const M = modelOf(r);
  if (M.skip) {
    skip(M.skip);
    continue;
  }
  const Aa = artifactOf(r, M.model);
  if (Aa.skip) {
    skip(Aa.skip);
    continue;
  }
  const sessions = Math.max(1, Number(r.concurrency) || 1);
  const tokens = (r.ctx_depth ?? 0) + (r.prompt_tokens ?? 0) + (r.output_tokens ?? 0) / 2;
  const kvId = engine ? KV_ID(r.kv_cache_dtype, engineId) : null;
  if (kvId === undefined) {
    skip('KV type not in estimator');
    continue;
  }
  const kvOpt = kvId && E.kvOptionOf ? E.kvOptionOf(engine, kvId) : null;
  let kvPer = M.model.kv ? E.kvCacheGb(M.model, tokens, kvOpt) : null;
  let kvNote = kvOpt ? kvId : 'f16';
  if (kvPer == null) {
    if (tokens > 4096) {
      skip('KV shape unknown at depth > 4K');
      continue;
    }
    kvPer = 0;
    kvNote = 'ignored (shape unknown, ≤4K tokens)';
  }
  const unified = H.hw.memory === 'unified';
  const p = {
    fit: unified ? 'unified' : 'gpu',
    sessions,
    artifact: Aa.artifact,
    ramGb: 0,
    kvGb: kvPer * sessions,
    contextTokens: Math.max(1, Math.ceil(tokens)),
    kv: kvOpt,
    slots: declaredSlots(r) ?? E.defaultSlotsOf(engine, Aa.artifact.format, H.hw),
  };
  const fit = E.placeArtifact(M.model, Aa.artifact, H.hw, {
    reserve: false,
    contextTokens: Math.max(1, Math.ceil(tokens)),
    sessions,
    kv: kvOpt,
    speed: false,
  })?.fit;
  const physicalGb = unified ? H.hw.unifiedGb : H.hw.vramGb;
  if (physicalGb && Aa.artifact.gb + kvPer * sessions + A.engineOverheadGb > physicalGb) {
    skip('larger than physical memory (offload / SSD streaming)');
    continue;
  }
  let tgEst = null;
  let aggEst = null;
  let effImplied = null;
  if (tgMeasured) {
    const d = E.decodeRate(M.model, p, H.hw, { kvReadGb: kvPer * sessions });
    if (d) {
      tgEst = d.perStream;
      aggEst = d.aggregate;
      // share of peak bandwidth the measured speed implies (bytes per step × steps/s ÷ peak)
      if (sessions === 1 && d.bound === 'bandwidth')
        effImplied =
          ((d.weightsReadGb + d.kvReadGb) * tgMeasured) /
          (H.hw.gpuBandwidthGBs * (H.hw.split === 'tensor' ? H.hw.gpus : 1));
    } else skip('estimator returned null (decode)');
  }
  let ppEst = null;
  if (ppMeasured && H.hw.tflopsFp16) {
    const s = E.prefillSeconds(M.model, p, H.hw, {
      promptTokens: r.prompt_tokens,
      cachedTokens: r.ctx_depth ?? 0,
    });
    if (s?.seconds > 0) ppEst = r.prompt_tokens / s.seconds;
  }
  if (tgEst == null && ppEst == null) continue;
  rows.push({
    record_id: r.record_id,
    source: r.source,
    url: r.source_url,
    public: r.public_display,
    date: r.measured_date,
    cls: classLabel(r),
    hardware_id: r.hardware_id,
    catalog_hw: r.catalog_hardware_id,
    hw_catalog_used: H.catalog,
    bw: H.hw.gpuBandwidthGBs,
    n: r.accelerator_count ?? 1,
    engine: engineLabel(r.engine),
    engine_version: r.engine_version,
    est_engine: engineId ?? 'generic',
    model: r.model_shape ?? r.model_raw,
    model_raw: r.model_raw,
    model_id: r.model_id,
    model_how: M.how,
    quant: r.quant,
    weights_gb: Aa.artifact.gb,
    weights_how: Aa.how,
    kv: kvNote,
    kv_dtype: r.kv_cache_dtype,
    depth: r.ctx_depth ?? 0,
    prompt: r.prompt_tokens ?? 0,
    tokens,
    bucket: bucket(tokens),
    sessions,
    tg: tgMeasured,
    tg_est: tgEst,
    tg_ratio: tgMeasured && tgEst ? tgMeasured / tgEst : null,
    agg: r.output_tps_aggregate,
    agg_est: sessions > 1 ? aggEst : null,
    agg_ratio:
      sessions > 1 && r.output_tps_aggregate && aggEst ? r.output_tps_aggregate / aggEst : null,
    eff_implied: effImplied,
    pp: ppMeasured,
    pp_est: ppEst,
    pp_ratio: ppMeasured && ppEst ? ppMeasured / ppEst : null,
    est_fit: fit,
    legacy: r.source === 'localscore',
    arch: M.model.experts !== undefined ? 'MoE' : 'dense',
    tier:
      (Aa.how === 'bits-estimate' ? 1 : 0) + (/dense-assumed/.test(M.how) ? 1 : 0) === 0
        ? 'A'
        : (Aa.how === 'bits-estimate' ? 1 : 0) + (/dense-assumed/.test(M.how) ? 1 : 0) === 1
          ? 'B'
          : 'C',
    method: r.method,
    extraction: r.extraction,
    fitTerms:
      tgMeasured && sessions === 1
        ? (() => {
            const d = E.decodeRate(M.model, p, H.hw, { kvReadGb: kvPer * sessions });
            return d
              ? {
                  W: d.weightsReadGb,
                  KV: d.kvReadGb,
                  B: H.hw.gpuBandwidthGBs,
                  split: H.hw.split ?? null,
                  gpus: H.hw.gpus ?? 1,
                  blocks: M.model.shape?.blocks ?? null,
                  moe: M.model.experts !== undefined,
                  bound: d.bound,
                  place: d.placement ?? null,
                  speedClass: H.hw.speedClass,
                  hwRaw: r.hardware_id,
                  engineId,
                  sources: r.source,
                }
              : null;
          })()
        : null,
  });
}

// ---------- CSV ----------
const cols = Object.keys(rows[0] ?? {});
const esc = (v) =>
  v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
writeFileSync(join(HERE, 'data', 'rows.json'), JSON.stringify(rows.filter((r) => r.fitTerms)));
writeFileSync(
  CSV_OUT,
  [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n'),
);

// ---------- report helpers ----------
const f1 = (x) =>
  x == null ? '–' : x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2);
const fr = (x) => (x == null ? '–' : x.toFixed(2));
const stat = (rs, key) => {
  const v = rs.map((r) => r[key]).filter((x) => x > 0 && Number.isFinite(x));
  if (!v.length) return null;
  const mape = median(v.map((x) => Math.abs(1 / x - 1)));
  return {
    n: v.length,
    med: median(v),
    p10: pct(v, 10),
    p90: pct(v, 90),
    within20: v.filter((x) => x >= 0.8 && x <= 1.25).length / v.length,
    mape,
  };
};
const group = (rs, keyFn) => {
  const m = new Map();
  for (const r of rs) {
    const k = keyFn(r);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return m;
};
const table = (head, body) =>
  [
    `| ${head.join(' | ')} |`,
    `| ${head.map((h, i) => (i ? '---:' : '---')).join(' | ')} |`,
    ...body.map((b) => `| ${b.join(' | ')} |`),
  ].join('\n');

// Main tables: current runtimes (not LocalScore), at most one estimated input (tier A/B), and
// physically possible as attributed (implied bandwidth ≤ peak).
const impossible = rows.filter(
  (r) => !r.legacy && r.tg_ratio && r.tier !== 'C' && r.eff_implied > 1,
);
const main = rows.filter((r) => !r.legacy && r.tg_ratio && r.tier !== 'C' && !(r.eff_implied > 1));
const legacy = rows.filter((r) => r.legacy && r.tg_ratio);
const single = main.filter((r) => r.sessions === 1);
const CLASS_ORDER = [
  'Apple',
  'NVIDIA consumer',
  'Workstation',
  'Strix Halo',
  'DGX Spark',
  'AMD consumer',
  'Intel consumer',
  'Datacenter',
  'Other',
];
const BUCKETS = ['0–2K', '2–8K', '8–32K', '32–128K', '>128K'];

const L = [];
L.push('# Calibration: demo estimator vs measured local-inference benchmarks');
L.push('');
L.push(
  `Built ${new Date().toISOString().slice(0, 10)} from \`data/records.jsonl\` (${records.length} records, store built ${counts.built_at}).`,
);
L.push(
  `Estimator: \`${EST_DIR}/estimator.js\` imported read-only, git blob ${estHash.slice(0, 12)} (the working tree, which may hold uncommitted edits), catalog \`assumptions.decodeEfficiency\` = ${A.decodeEfficiency}, engines: ${[...ENGINES.values()].map((e) => `${e.id} ${e.decodeEfficiency}`).join(', ')}.`,
);
L.push('');
L.push(
  "**Ratio = measured ÷ estimated** (1.00 = exact; < 1: the estimator is optimistic; > 1: pessimistic). For decode the estimator is given the KV cache the measured request really held (pre-filled depth + prompt + half the output, per session, in the row's KV type where the estimator offers it), the measured weight file size where the source states it, and the row's engine calibration. All estimates are the formula's numbers (est.); every measured number links to its source in `data/calibration.csv`.",
);
L.push('');
L.push('## 1. Store contents');
L.push('');
const per = counts.per_source;
const srcInfo = (s) => records.find((r) => r.source === s);
const pubCount = (s) => {
  const m = {};
  for (const r of records) if (r.source === s) m[r.public_display] = (m[r.public_display] ?? 0) + 1;
  return Object.entries(m)
    .map(([k, v]) => `${v} ${k}`)
    .join('; ');
};
const extCount = (s) => {
  const m = {};
  for (const r of records) if (r.source === s) m[r.extraction] = (m[r.extraction] ?? 0) + 1;
  return Object.entries(m)
    .map(([k, v]) => `${k} ${v}`)
    .join(', ');
};
L.push(
  table(
    [
      'source',
      'records',
      'duplicates',
      'licence',
      'public display',
      'extraction',
      'calibration rows',
    ],
    Object.keys(per)
      .sort((a, b) => per[b] - per[a])
      .map((s) => [
        s,
        per[s],
        counts.duplicates[s] ?? 0,
        (srcInfo(s)?.licence ?? '').slice(0, 90),
        pubCount(s).slice(0, 120),
        extCount(s),
        rows.filter((r) => r.source === s && (r.tg_ratio || r.pp_ratio)).length,
      ]),
  ),
);
L.push('');
L.push(
  `GitHub tables: ${JSON.stringify(counts.adapter_counts.github_tables)}. Not calibrated: ${Object.entries(
    skips,
  )
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k} ${v}`)
    .join(
      '; ',
    )}. Estimated but left out of the tables below: ${impossible.length} physically impossible as attributed (implied bandwidth > peak), ${rows.filter((r) => !r.legacy && r.tg_ratio && r.tier === 'C').length} with both weights and dense/MoE estimated (tier C).`,
);
L.push('');

L.push('## 2. Decode error by hardware class × engine × depth (single stream)');
L.push('');
L.push(
  'Tokens = KV tokens the measured step read (depth + prompt + output/2). LocalScore (legacy llamafile runtime) excluded here; see §7.',
);
L.push('');
const byCE = group(single, (r) => `${r.cls}|${r.engine}`);
const ceKeys = [...byCE.keys()].sort(
  (a, b) =>
    CLASS_ORDER.indexOf(a.split('|')[0]) - CLASS_ORDER.indexOf(b.split('|')[0]) ||
    byCE.get(b).length - byCE.get(a).length,
);
const ceRows = [];
for (const k of ceKeys) {
  const rs = byCE.get(k);
  if (rs.length < 3) continue;
  const [cls, eng] = k.split('|');
  const cells = BUCKETS.map((b) => {
    const s = stat(
      rs.filter((r) => r.bucket === b),
      'tg_ratio',
    );
    return s ? `${fr(s.med)} (n=${s.n})` : '–';
  });
  const all = stat(rs, 'tg_ratio');
  const eff = median(rs.map((r) => r.eff_implied).filter((x) => x > 0));
  const over = impossible.filter((r) => r.sessions === 1 && `${r.cls}|${r.engine}` === k).length;
  ceRows.push([
    cls,
    eng,
    all.n,
    fr(all.med),
    `${fr(all.p10)}–${fr(all.p90)}`,
    `${Math.round(all.within20 * 100)}%`,
    eff ? fr(eff) : '–',
    over,
    ...cells,
  ]);
}
L.push(
  table(
    [
      'class',
      'engine',
      'n',
      'median ratio',
      'p10–p90',
      'within ±20%',
      'implied BW share',
      '> peak BW',
      ...BUCKETS,
    ],
    ceRows,
  ),
);
L.push('');
L.push(
  'Implied BW share = measured tok/s × bytes read per token (weights + KV, as the estimator counts them) ÷ peak bandwidth; compare with the engine\'s `decodeEfficiency`. "> peak BW" counts rows whose measured speed would need more than the peak bandwidth: a wrong hardware attribution, a smaller file than recorded, or an MoE/sparse model the row does not flag. Treat them as data errors.',
);
L.push('');

L.push('### Dense vs mixture-of-experts (single stream)');
L.push('');
L.push(
  `Each decode step adds the engine's per-layer costs for the machine's class (engine \`calibration.classes\`: layerUs per layer, moeLayerUs per MoE layer; all-class values ${[...ENGINES.values()].map((e) => `${e.id} ${e.layerUs}/${e.moeLayerUs} µs`).join(', ')}).`,
);
L.push('');
const byArch = group(single, (r) => `${r.cls}|${r.engine}|${r.arch}`);
L.push(
  table(
    ['class', 'engine', 'arch', 'n', 'median ratio', 'p10–p90', 'within ±20%'],
    [...byArch.entries()]
      .filter(([, rs]) => rs.length >= 3)
      .sort(
        (a, b) =>
          CLASS_ORDER.indexOf(a[0].split('|')[0]) - CLASS_ORDER.indexOf(b[0].split('|')[0]) ||
          a[0].localeCompare(b[0]),
      )
      .map(([k, rs]) => {
        const s = stat(rs, 'tg_ratio');
        return [
          ...k.split('|'),
          s.n,
          fr(s.med),
          `${fr(s.p10)}–${fr(s.p90)}`,
          `${Math.round(s.within20 * 100)}%`,
        ];
      }),
  ),
);
L.push('');

L.push('### By source (single stream, all classes)');
L.push('');
const bySrc = group(single, (r) => `${r.source}|${r.cls}`);
L.push(
  table(
    ['source', 'class', 'n', 'median ratio', 'p10–p90', 'within ±20%'],
    [...bySrc.entries()]
      .filter(([, rs]) => rs.length >= 5)
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 40)
      .map(([k, rs]) => {
        const s = stat(rs, 'tg_ratio');
        const [src, cls] = k.split('|');
        return [
          src,
          cls,
          s.n,
          fr(s.med),
          `${fr(s.p10)}–${fr(s.p90)}`,
          `${Math.round(s.within20 * 100)}%`,
        ];
      }),
  ),
);
L.push('');

L.push('### Catalog-matched rows (catalog hardware id and catalog model id both set)');
L.push('');
const cat = single.filter((r) => r.catalog_hw && r.model_id);
const byCat = group(cat, (r) => `${r.catalog_hw}|${r.model_id}|${r.engine}|${r.quant}|${r.bucket}`);
L.push(
  table(
    [
      'hardware',
      'model',
      'engine',
      'quant',
      'tokens',
      'n',
      'measured tg (median)',
      'est.',
      'ratio',
    ],
    [...byCat.entries()].sort().map(([k, rs]) => {
      const [h, m, e, q, b] = k.split('|');
      return [
        h,
        m,
        e,
        q,
        b,
        rs.length,
        f1(median(rs.map((r) => r.tg))),
        f1(median(rs.map((r) => r.tg_est))),
        fr(median(rs.map((r) => r.tg_ratio))),
      ];
    }),
  ),
);
L.push('');

L.push('## 3. Apple M-series × Qwen-family 27–35B dense');
L.push('');
const qwenDense = (r) =>
  r.cls === 'Apple' &&
  /qwen/i.test(`${r.model} ${r.model_raw}`) &&
  (['qwen35-27b', 'qwen3-32b', 'qwen2.5-32b'].includes(r.model) ||
    /2[6-9](\.\d)?b|3[0-5](\.\d)?b/i.test(r.model_raw ?? '')) &&
  !/a3b|moe|a\d+(\.\d)?b/i.test(`${r.model} ${r.model_raw}`);
const aq = main.filter(qwenDense);
const aqBad = impossible.filter(qwenDense);
L.push(
  `${aq.length} rows. Every row: measured decode vs est. at the KV the row held. ${aqBad.length} more rows are excluded as physically impossible on the attributed hardware (implied bandwidth > peak): ${aqBad.map((r) => `[${r.hardware_id} ${f1(r.tg)} tok/s](${r.url})`).join(', ') || 'none'}.`,
);
L.push('');
L.push(
  table(
    [
      'hardware',
      'BW GB/s',
      'engine',
      'model (raw)',
      'quant',
      'weights GB',
      'KV tokens',
      'KV',
      'measured tg',
      'est.',
      'ratio',
      'source',
    ],
    aq
      .sort((a, b) => a.hardware_id.localeCompare(b.hardware_id) || a.tokens - b.tokens)
      .map((r) => [
        r.hardware_id,
        r.bw,
        r.engine,
        String(r.model_raw).slice(0, 40),
        r.quant,
        f1(r.weights_gb),
        Math.round(r.tokens),
        r.kv,
        f1(r.tg),
        f1(r.tg_est),
        fr(r.tg_ratio),
        `[${r.source}](${r.url})`,
      ]),
  ),
);
L.push('');
const aqs = stat(aq, 'tg_ratio');
if (aqs) L.push(`Median ratio ${fr(aqs.med)} (p10–p90 ${fr(aqs.p10)}–${fr(aqs.p90)}, n=${aqs.n}).`);
L.push('');

// M5 Max + Qwen3.8-27B: the owner's question, est. by the demo's estimator at the catalog artifacts
L.push(
  '### M5 Max (catalog `m5max`, 614 GB/s) × Qwen3.8-27B: estimator readout by depth, and the measured correction',
);
L.push('');
const m5 = HW.get('m5max');
const q27 = MODELS.get('q27');
if (m5 && q27) {
  const appleRatio = (eng) =>
    median(single.filter((r) => r.cls === 'Apple' && r.engine === eng).map((r) => r.tg_ratio));
  const out = [];
  for (const art of q27.artifacts.filter((a) => a.format !== 'safetensors' || a.bits === 16)) {
    const engId = art.format === 'mlx' ? 'mlx' : art.format === 'gguf' ? 'llamacpp' : 'llamacpp';
    const eng = ENGINES.get(engId);
    const hw = E.machineOf(m5, { engine: eng });
    for (const kvId of [null, engId === 'mlx' ? 'kv8' : 'q8_0']) {
      const kvOpt = kvId && E.kvOptionOf ? E.kvOptionOf(eng, kvId) : null;
      if (kvId && !kvOpt) continue;
      const cells = [];
      for (const t of [1024, 32768, 131072, 262144]) {
        const kvGb = E.kvCacheGb(q27, t, kvOpt);
        const p = {
          fit: 'unified',
          sessions: 1,
          artifact: art,
          ramGb: 0,
          kvGb,
          contextTokens: t,
          kv: kvOpt,
        };
        const d = E.decodeRate(q27, p, hw, { kvReadGb: kvGb });
        cells.push(d ? f1(d.perStream) : '–');
      }
      const corr = appleRatio(engId === 'mlx' ? 'MLX' : 'llama.cpp');
      out.push([
        `${art.q} (${art.format}, ${art.gb} GB)`,
        engId,
        kvId ?? 'f16',
        ...cells,
        corr ? fr(corr) : '–',
      ]);
    }
  }
  L.push(
    table(
      [
        'artifact',
        'engine',
        'KV',
        'est. @1K',
        'est. @32K',
        'est. @128K',
        'est. @256K',
        'Apple median ratio for engine',
      ],
      out,
    ),
  );
  L.push('');
  L.push(
    'Multiply an est. by the Apple median ratio of its engine (from §2) for a measurement-corrected expectation. Measured M5 Max rows in the store are listed in the table above when they are Qwen 27–35B dense; other M5 Max rows are in `data/calibration.csv`.',
  );
}
L.push('');

L.push('## 4. Context-depth curves (same setup, ≥3 depths)');
L.push('');
const curves = group(
  main.filter((r) => r.sessions === 1),
  (r) =>
    `${r.source}|${r.hardware_id}|${r.engine}|${r.engine_version ?? ''}|${r.model_raw}|${r.quant}|${r.kv_dtype ?? ''}`,
);
const curveList = [...curves.entries()]
  .map(([k, rs]) => [
    k,
    [...group(rs, (r) => Math.round(r.tokens / 256) * 256).entries()].sort((a, b) => a[0] - b[0]),
  ])
  .filter(([, pts]) => pts.length >= 3 && pts.at(-1)[0] >= 8192)
  .sort((a, b) => {
    const pri = (k) => (/apple/.test(k) ? 0 : 1) + (/qwen/i.test(k) ? 0 : 0.5);
    return pri(a[0]) - pri(b[0]) || b[1].length - a[1].length;
  });
L.push(
  `${curveList.length} curves reach ≥ 8K tokens. Shown: up to 30, Apple and Qwen first. Ratio drift with depth shows whether the KV term is right.`,
);
L.push('');
for (const [k, pts] of curveList.slice(0, 30)) {
  const [src, hw, eng, ver, model, q, kvd] = k.split('|');
  const r0 = pts[0][1][0];
  L.push(
    `**${hw}** · ${eng} ${ver ? `(${String(ver).slice(0, 30)})` : ''} · ${String(model).slice(0, 50)} ${q ?? ''} ${kvd ? `KV ${kvd}` : ''} · [${src}](${r0.url}) · weights ${f1(r0.weights_gb)} GB (${r0.weights_how}), KV ${r0.kv}`,
  );
  L.push('');
  L.push(
    table(
      ['KV tokens', ...pts.map(([t]) => (t >= 1024 ? `${Math.round(t / 1024)}K` : String(t)))],
      [
        ['measured tg', ...pts.map(([, rs]) => f1(median(rs.map((r) => r.tg))))],
        ['est.', ...pts.map(([, rs]) => f1(median(rs.map((r) => r.tg_est))))],
        ['ratio', ...pts.map(([, rs]) => fr(median(rs.map((r) => r.tg_ratio))))],
      ],
    ),
  );
  L.push('');
}
const drift = curveList.map(([k, pts]) => {
  const a = median(pts[0][1].map((r) => r.tg_ratio));
  const b = median(pts.at(-1)[1].map((r) => r.tg_ratio));
  return { k, cls: pts[0][1][0].cls, from: pts[0][0], to: pts.at(-1)[0], drift: b / a };
});
const dByCls = group(drift, (d) => d.cls);
L.push(
  'Ratio at the deepest point ÷ ratio at the shallowest, per class (median over curves): ' +
    [...dByCls.entries()]
      .map(([c, ds]) => `${c} ${fr(median(ds.map((d) => d.drift)))} (n=${ds.length})`)
      .join('; ') +
    '. Below 1: speed falls faster with depth than the KV term predicts (attention compute, or KV read inefficiency); above 1: slower.',
);
L.push('');

L.push('## 5. Concurrency (aggregate output tok/s)');
L.push('');
const conc = main.filter((r) => r.sessions > 1 && r.agg_ratio);
const byConc = group(
  conc,
  (r) =>
    `${r.cls}|${r.engine}|${r.sessions <= 4 ? '2–4' : r.sessions <= 16 ? '5–16' : r.sessions <= 64 ? '17–64' : '>64'}`,
);
L.push(
  table(
    [
      'class',
      'engine',
      'sessions',
      'n',
      'median ratio (aggregate)',
      'p10–p90',
      'median ratio (per stream)',
    ],
    [...byConc.entries()].sort().map(([k, rs]) => {
      const [c, e, s] = k.split('|');
      const st = stat(rs, 'agg_ratio');
      return [
        c,
        e,
        s,
        st.n,
        fr(st.med),
        `${fr(st.p10)}–${fr(st.p90)}`,
        fr(median(rs.map((r) => r.tg_ratio).filter(Boolean))),
      ];
    }),
  ),
);
L.push('');

L.push('## 6. Prefill (NVIDIA cards with a catalog tensor rate)');
L.push('');
L.push(
  'Prompts of ≥ 256 tokens only. "llama-bench" = a pp test (pure prompt processing); "request" = prompt ÷ time to first token of a served request, which adds scheduling and sampling latency.',
);
L.push('');
const pp = rows.filter((r) => !r.legacy && r.pp_ratio && r.tier !== 'C' && r.prompt >= 256);
const byPP = group(
  pp,
  (r) =>
    `${r.catalog_hw}|${r.engine}|${r.tg == null ? 'llama-bench' : 'request'}|${r.prompt <= 1024 ? '256–1K' : r.prompt <= 8192 ? '1–8K' : '>8K'}`,
);
L.push(
  table(
    ['hardware', 'engine', 'kind', 'prompt', 'n', 'median ratio', 'p10–p90'],
    [...byPP.entries()].sort().map(([k, rs]) => {
      const [h, e, kind, b] = k.split('|');
      const s = stat(rs, 'pp_ratio');
      return [h, e, kind, b, s.n, fr(s.med), `${fr(s.p10)}–${fr(s.p90)}`];
    }),
  ),
);
L.push('');

L.push('## 7. LocalScore (legacy llamafile 0.9.x runtime, ~March 2025 llama.cpp)');
L.push('');
const byLeg = group(legacy, (r) => r.cls);
L.push(
  table(
    ['class', 'n', 'median ratio', 'p10–p90'],
    [...byLeg.entries()].map(([c, rs]) => {
      const s = stat(rs, 'tg_ratio');
      return [c, s.n, fr(s.med), `${fr(s.p10)}–${fr(s.p90)}`];
    }),
  ),
);
L.push('');

// Gaps
L.push('## 8. Calibration gaps');
L.push('');
const covered = new Set(main.map((r) => r.catalog_hw).filter(Boolean));
const coveredM = new Set(main.map((r) => r.model_id).filter(Boolean));
L.push(
  `- Catalog hardware with no calibrated row: ${
    catalog.hardware
      .filter((h) => !covered.has(h.id))
      .map((h) => h.id)
      .join(', ') || 'none'
  }.`,
);
L.push(
  `- Catalog models with no calibrated row: ${
    catalog.models
      .filter((m) => !coveredM.has(m.id))
      .map((m) => m.id)
      .join(', ') || 'none'
  }.`,
);
const fitMiss = main.filter((r) => r.est_fit === 'none');
L.push(
  `- Fit verdict: ${fitMiss.length} measured runs that fit physical memory are 'none' for placeArtifact (GPU share ${A.unifiedGpuShare} of unified memory, reserve off): ${[...group(fitMiss, (r) => r.cls).entries()].map(([c, rs]) => `${c} ${rs.length}`).join(', ') || '–'}.`,
);
for (const cls of CLASS_ORDER.slice(0, 5)) {
  const rs = single.filter((r) => r.cls === cls);
  const deep = rs.filter((r) => r.tokens > 32768).length;
  const engs = [...new Set(rs.map((r) => r.engine))];
  L.push(
    `- ${cls}: ${rs.length} single-stream rows, ${deep} beyond 32K tokens, engines ${engs.join(', ') || '–'}; concurrency rows ${conc.filter((r) => r.cls === cls).length}.`,
  );
}
writeFileSync(OUT, L.join('\n') + '\n');
console.log(
  `calibration rows ${rows.length} (decode ${rows.filter((r) => r.tg_ratio).length}, prefill ${rows.filter((r) => r.pp_ratio).length}); skips ${JSON.stringify(skips)}`,
);
