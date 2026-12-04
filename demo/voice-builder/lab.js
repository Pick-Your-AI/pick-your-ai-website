// The lab beside the speedometer: four ways to look closer at the build in view, each from the
// same estimates the gauge shows (capacity.js / estimator.js), nothing invented here.
//  - physics: how the speed is worked out, term by term (bandwidth ÷ bytes read × efficiency, KV
//    read, compute, per-layer costs, links, system RAM, slots), each input with its source, the
//    calibration stratum and the measured run beside it;
//  - what if: sliders over the step's own options (context, users or sessions, version, KV
//    precision, GPUs) and, for several GPUs, the split and the link; they move the gauge and the
//    capacity map without a turn, and "Apply" commits them as one click turn;
//  - run it: launch commands for the build (llama-server, Ollama, vLLM, mlx_lm, LM Studio),
//    generated from its values, marked untested, with the engine docs they come from;
//  - share: a link holding the decided values only (no words said), and the build as JSON.
// Also the peak-load card on the bench (teams and several users): p95 waits and reply times at
// the stated peak and with one node down.
import catalog from './catalog.json' with { type: 'json' };
import { artifactKey } from './capacity.js';
import { hostPath } from './candidate-view.js';
import {
  classCalibrationOf,
  depthRates,
  enginesFor,
  formatOf,
  kvOptionOf,
  machineOf,
  placeArtifact,
} from './estimator.js';
import { BOUND_LABEL, fmtGb, fmtTokens, fmtTps, measuredHtml } from './gauge.js';

/**
 * The decode step's parts for a capacityOf() result, from the estimator's own functions with the
 * same inputs (machineOf, placeArtifact, depthRates: the speed at a conversation's start), plus
 * the calibration's per-layer costs and the GPU path. null when an input is unknown.
 */
function termsOf(r, values) {
  const model = MODELS.get(r.modelId);
  const base = HARDWARE.get(r.hwId);
  const engine = r.engineId ? ENGINES.get(r.engineId) : null;
  const artifact = model?.artifacts.find((a) => artifactKey(model, a) === r.recipe);
  if (!model || !base || !artifact) return null;
  const kv = engine ? kvOptionOf(engine, values.kv ?? null) : null;
  const hw = machineOf(base, { ram: values.ram ?? null, count: Number(values.count ?? 1), engine });
  const sessions = Math.ceil((r.concurrency ?? 1) / (hw.machines ?? 1));
  const p = placeArtifact(model, artifact, hw, {
    reserve: Boolean(values.reserve),
    contextTokens: r.contextTokens,
    sessions,
    kv,
    speed: false,
  });
  const d = depthRates(model, p, hw).short;
  if (!d) return null;
  // Every term (kvFactor, layer costs, the blocks that route) is the estimator's own.
  return { ...d, gpuPath: hw.gpuPath ?? null };
}

const A = catalog.assumptions;
const MODELS = new Map(catalog.models.map((m) => [m.id, m]));
const HARDWARE = new Map(catalog.hardware.map((h) => [h.id, h]));
const ENGINES = new Map((catalog.engines ?? []).map((e) => [e.id, e]));

const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
  );
const has = (x) => typeof x === 'number' && Number.isFinite(x);
const ms = (s) => (has(s) ? (s * 1000 < 10 ? (s * 1000).toFixed(2) : (s * 1000).toFixed(1)) : '?');
const num = (x, d = 0) =>
  has(x) ? x.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: 0 }) : '?';
const pct = (x) => (has(x) ? `${Math.round(x * 100)}%` : '?');
const hostOfUrl = (u) => {
  try {
    return new URL(u).host.replace(/^www\./, '');
  } catch {
    return u;
  }
};
/** A source as a link: the site's name, the date it was checked, opens in a new tab. */
const link = (url, checked = null, label = null) =>
  url
    ? `<a class="lab-src" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label ?? hostOfUrl(url))}<span class="rail-sr"> (opens in a new tab)</span></a>${checked ? ` <span class="lab-when">checked ${esc(checked)}</span>` : ''}`
    : '<span class="lab-when">no source: assumption</span>';
/** ", 130 of them from one source", read from the catalog note when it names one source's share. */
const oneSource = (cal) => {
  const m = /one source has (\d+) of the (\d+) rows/.exec(cal?.note ?? '');
  return m && Number(m[2]) === cal.rows && cal.sources > 1
    ? `, ${m[1]} of them from one source`
    : '';
};
const configUrl = (m) => m?.sources?.find((u) => /config\.json/.test(u)) ?? m?.sources?.[0] ?? null;
/** An assumption key in words ("engineOverheadGb" → "engine overhead (GB)"); units keep their case. */
const UNITS = [
  [/GBs$/, 'GB/s'],
  [/Gb$/, 'GB'],
  [/Us$/, 'µs'],
  [/Ms$/, 'ms'],
  [/Tps$/, 'tok/s'],
];
const keyWords = (k) => {
  const unit = UNITS.find(([re]) => re.test(k));
  const stem = (unit ? k.replace(unit[0], '') : k)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/\b(kv|gpu|cpu|ram|os|pue|ttft)\b/g, (w) => w.toUpperCase());
  return unit ? `${stem} (${unit[1]})` : stem;
};

// ---------- physics ----------

/**
 * The derivation of one capacityOf() result. `r.terms` carries the decode step's parts (seconds
 * per token for GPU memory, compute, system RAM, links and fixed per-layer costs, the bytes read
 * and the calibration); without it only the inputs and the result are shown.
 */
export function physicsHtml(v) {
  const { r, values } = v;
  if (!r) return `<p class="lab-note">Choose a model and a machine first.</p>`;
  const model = MODELS.get(r.modelId);
  const base = HARDWARE.get(r.hwId);
  const engine = r.engineId ? ENGINES.get(r.engineId) : null;
  const t = r.terms ?? termsOf(r, values);
  const gpus = r.gpus ?? 1;
  const served = t?.served ?? r.concurrency ?? 1;
  const active = model?.activeParamsB ?? model?.paramsB;
  const artifact = model?.artifacts.find((a) => artifactKey(model, a) === r.recipe) ?? null;
  const kv = engine ? kvOptionOf(engine, values.kv ?? null) : null;
  const cal = engine ? classCalibrationOf(engine, base?.speedClass) : null;
  const rows = [];
  const row = (label, value, how, src = '') =>
    rows.push(
      `<tr><th scope="row">${esc(label)}</th><td class="lab-v">${value}</td><td>${how}${src ? `<span class="lab-s">${src}</span>` : ''}</td></tr>`,
    );

  if (!r.fits || r.perStreamTps == null)
    return (
      `<p class="lab-note is-warn">No speed to explain: ${esc(r.reason ?? 'speed unknown for this build')}.</p>` +
      inputsHtml(r, model, base, engine)
    );

  const B = base?.gpuBandwidthGBs;
  row(
    'Memory bandwidth',
    `${num(B)} GB/s`,
    `Peak of ${esc(base?.short ?? 'the machine')}${gpus > 1 ? `, per GPU (${gpus} GPUs)` : ''}; decode reads the weights and the KV cache once per token.`,
    link(base?.sources?.[0], base?.checked),
  );
  const W = t?.weightsReadGb;
  row(
    'Weights read per token',
    `${fmtGb(W)} GB`,
    model?.experts !== undefined && active && model?.paramsB
      ? `Mixture of experts: the ${fmtGb(artifact?.gb)} GB file × ${num(active, 1)} of ${num(model.paramsB, 1)} B parameters active${served > 1 ? `, more experts touched by ${served} streams together` : ''}.`
      : `The whole ${fmtGb(artifact?.gb)} GB file (${esc(r.recipe ?? '')}), once per step for all streams.`,
    link(configUrl(model), null, 'model config'),
  );
  row(
    'KV cache read per token',
    has(t?.kvReadGb) && t.kvReadGb < 0.1
      ? `${(t.kvReadGb * 1000).toFixed(1)} MB`
      : `${fmtGb(t?.kvReadGb)} GB`,
    `${has(t?.kvTokens) ? `${fmtTokens(t.kvTokens)} tokens already in each conversation` : 'the cache each stream holds'} × ${served} stream${served === 1 ? '' : 's'}, ${kv ? `${kv.bits}-bit cache` : '16-bit cache'}${has(t?.kvFactor) && t.kvFactor !== 1 ? `, read ${t.kvFactor}× slower than weights (measured)` : ''}.`,
    link(configUrl(model), null, 'layers, KV heads, head size'),
  );
  if (has(t?.peakSeconds))
    row(
      'Ideal time per token',
      `${ms(t.peakSeconds)} ms`,
      `(weights + KV) ÷ bandwidth${t.plan?.tensorParallel > 1 ? ` ÷ ${t.plan.tensorParallel} GPUs (tensor split)` : ''}: a ceiling of ${fmtTps(1 / t.peakSeconds)} tok/s per stream.`,
    );
  if (has(t?.efficiency))
    row(
      'Engine efficiency',
      `× 1 ÷ ${t.efficiency.toFixed(2)}`,
      `Share of peak bandwidth ${esc(engine?.name ?? 'the engine')} reaches${cal?.nearest ? `: values of the nearest measured class (${esc(cal.nearest)} machines); no ${esc(base.speedClass)} machine was measured on this engine (low confidence)` : cal ? ` on ${esc(base.speedClass)} machines, fitted to ${num(cal.rows)} measured runs from ${num(cal.sources)} sources (held out: median ratio ${cal.heldOutBySource?.medianRatio ?? '?'}, ${pct(cal.heldOutBySource?.within20)} within ±20%; ${esc(cal.confidence ?? 'low')} confidence: ${num(cal.rows)} runs from ${num(cal.sources)} source${cal.sources === 1 ? '' : 's'}${oneSource(cal)})` : ': the generic assumption, no fit for this class of machine (low confidence)'}.`,
      link(engine?.calibration?.source, engine?.calibration?.checked, 'calibration'),
    );
  if (has(t?.memorySeconds))
    row('GPU memory time', `${ms(t.memorySeconds)} ms`, 'Ideal time ÷ efficiency.');
  if (has(t?.computeSeconds))
    row(
      'Compute time',
      `${ms(t.computeSeconds)} ms`,
      `2 × ${num(active, 1)} B active parameters × ${served} stream${served === 1 ? '' : 's'} ÷ (${num(base?.tflopsFp16, 1)} TFLOPS FP16${t.plan?.tensorParallel > 1 ? ` × ${t.plan.tensorParallel}` : ''} × ${A.computeUtilisation} utilisation). Runs alongside the memory reads: the larger counts.`,
      link(base?.tflopsFp16Source, base?.checked),
    );
  if (t && (t.layerUs || t.moeLayerUs || t.stepSeconds))
    row(
      'Per-layer fixed cost',
      `${ms(t.stepSeconds)} ms`,
      `${num(t.blocks ?? model?.shape?.blocks)} layers × ${num(t.layerUs ?? 0)} µs kernel dispatch${t.moeLayerUs && t.moeBlocks ? ` + ${num(t.moeBlocks)} MoE layers × ${num(t.moeLayerUs)} µs routing and expert gather` : ''}, measured per class of machine.`,
      link(engine?.calibration?.source, engine?.calibration?.checked, 'calibration'),
    );
  if (has(t?.linkSeconds) && t.linkSeconds > 0) {
    const p = t.gpuPath ?? null;
    const how =
      r.placement === 'tensor'
        ? `Tensor split: 2 all-reduces per layer × ${num(t.blocks ?? model?.shape?.blocks)} layers over ${esc(p?.kind === 'nvlink' ? 'NVLink' : 'PCIe')}${has(p?.gbs) ? ` at ${num(p.gbs, 1)} GB/s` : ''}${has(p?.latencyUs) ? ` (${num(p.latencyUs, 1)} µs floor each)` : ''}.`
        : r.placement === 'pipeline'
          ? `Layer split: the hidden state handed from GPU to GPU (${gpus - 1} hand-over${gpus > 2 ? 's' : ''}) per token${has(p?.gbs) ? ` at ${num(p.gbs, 1)} GB/s` : ''}.`
          : `Hidden states cross PCIe to and from the CPU part${has(t.linkGBs) ? ` at ${num(t.linkGBs, 1)} GB/s` : ''}.`;
    row('Links between chips', `${ms(t.linkSeconds)} ms`, how);
  }
  if (has(t?.hostSeconds) && t.hostSeconds > 0)
    row(
      'System RAM part',
      `${ms(t.hostSeconds)} ms`,
      `${r.placement === 'experts' ? 'The experts of the first layers' : 'Whole layers'} read by the CPU from system RAM${has(t.hostBandwidthGBs) ? ` at ${num(t.hostBandwidthGBs, 1)} GB/s peak` : ''}, plus a fixed cost per CPU layer.`,
    );
  const step = has(t?.memorySeconds)
    ? Math.max(t.memorySeconds, t.computeSeconds ?? 0) +
      (t.hostSeconds ?? 0) +
      (t.linkSeconds ?? 0) +
      (t.stepSeconds ?? 0)
    : 1 / r.perStreamTps;
  row(
    'One token per stream',
    `<b>${ms(step)} ms → ${fmtTps(1 / step)} tok/s</b>`,
    `max(memory, compute) + system RAM + links + per-layer costs. Limited by ${esc(BOUND_LABEL[r.bound] ?? r.bound ?? '?')}.`,
  );
  const slots = r.defaultSlots;
  row(
    'Streams served at once',
    `${served}${r.concurrency > served ? ` of ${r.concurrency}` : ''}`,
    `${slots != null ? `${esc(engine?.name ?? 'The engine')} serves ${slots} at once out of the box${r.slotsSetting ? ` (${esc(r.slotsSetting)})` : ''}; the estimate assumes it is set for every session you asked for.` : 'Every session you asked for is served together (continuous batching).'} All together: ${fmtTps(r.aggregateTps)} tok/s.`,
    link(engine?.concurrency?.source, engine?.concurrency?.checked),
  );

  // The step's time as a bar: what a token waits on.
  const parts = t
    ? [
        ['mem', 'GPU memory', Math.max(t.memorySeconds ?? 0, t.computeSeconds ?? 0)],
        ['host', 'system RAM', t.hostSeconds ?? 0],
        ['link', 'links', t.linkSeconds ?? 0],
        ['layer', 'per-layer', t.stepSeconds ?? 0],
      ].filter(([, , s]) => s > 0)
    : [];
  const total = parts.reduce((a, [, , s]) => a + s, 0) || 1;
  const bar = parts.length
    ? `<div class="lab-bar" role="img" aria-label="${esc(`Time per token: ${parts.map(([, l, s]) => `${l} ${ms(s)} ms`).join(', ')}`)}">${parts.map(([k, , s]) => `<span class="lab-seg is-${k}" style="flex:${(s / total).toFixed(4)}"></span>`).join('')}</div>` +
      `<ul class="lab-legend" aria-hidden="true">${parts.map(([k, l, s]) => `<li><i class="lab-sw is-${k}"></i>${esc(l)} ${ms(s)} ms</li>`).join('')}</ul>`
    : '';

  const mz = r.measured;
  const meas = mz
    ? `<p class="lab-meas">${measuredHtml(mz)} · estimate ${fmtTps(r.perStreamTps)} tok/s (${(r.perStreamTps / mz.tps).toFixed(2)}× the measurement)</p>`
    : `<p class="lab-note">No public measurement of this exact build yet: the estimate stands alone.</p>`;
  const depth =
    r.speed?.full != null && r.speed.full < r.perStreamTps * 0.99
      ? `<p class="lab-note">The same sum with a full ${fmtTokens(r.speed.fullTokens)} conversation in the cache: ${fmtTps(r.speed.full)} tok/s per stream.</p>`
      : '';
  return (
    `<p class="lab-lead">${fmtTps(r.perStreamTps)} tok/s per stream at the start of a conversation, worked out step by step. Every number is an estimate (est.) unless marked measured.</p>` +
    bar +
    `<table class="lab-t"><caption class="rail-sr">How the speed is worked out</caption><tbody>${rows.join('')}</tbody></table>` +
    (t
      ? ''
      : `<p class="lab-note">The term-by-term split is not available for this build yet.</p>`) +
    depth +
    meas +
    assumptionsHtml(r)
  );
}

function inputsHtml(r, model, base, engine) {
  return (
    `<ul class="lab-list">` +
    (base
      ? `<li>${esc(base.short)}: ${num(base.gpuBandwidthGBs)} GB/s · ${link(base.sources?.[0], base.checked)}</li>`
      : '') +
    (model
      ? `<li>${esc(model.l1)} ${esc(model.l2)} · ${link(configUrl(model), null, 'model config')}</li>`
      : '') +
    (engine ? `<li>${esc(engine.name)} · ${link(engine.sources?.[0])}</li>` : '') +
    `</ul>` +
    assumptionsHtml(r)
  );
}

function assumptionsHtml(r) {
  const keys = (r.assumptions ?? []).filter((k) => A[k] != null);
  if (!keys.length) return '';
  const items = keys
    .map((k) => {
      const v = A[k];
      // Each in full: a cut note reads as a claim that stops mid-sentence (QA 59).
      const text =
        v && typeof v === 'object'
          ? Object.entries(v)
              .map(([a, b]) => `${keyWords(a)} ${b}`)
              .join(' · ')
          : String(v);
      return `<li><span class="lab-k">${esc(keyWords(k))}</span> ${esc(text)}</li>`;
    })
    .join('');
  return `<details class="lab-more"><summary>Assumptions used (${keys.length})</summary><ul class="lab-list">${items}</ul></details>`;
}

// ---------- launch commands ----------

const q = (s) =>
  /^[\w./:@=+-]+$/.test(String(s)) ? String(s) : `'${String(s).replace(/'/g, "'\\''")}'`;

/**
 * Commands that start the build on each engine that runs its version on this machine, from the
 * decided values and the capacity result (context, sessions, KV precision, offload, GPU split).
 * Untested: the flags are the engines' documented ones, the values come from the estimate.
 */
export function launchCommands(r, values) {
  const model = MODELS.get(r?.modelId);
  const base = HARDWARE.get(r?.hwId);
  if (!model || !base || !r.recipe) return [];
  const artifact = model.artifacts.find((a) => artifactKey(model, a) === r.recipe);
  if (!artifact) return [];
  const format = formatOf(artifact);
  const hw = machineOf(base, { ram: values.ram ?? null, count: Number(values.count ?? 1) });
  const ctx = Number(values.ctx ?? r.contextTokens ?? A.defaultContextTokens);
  const n = Math.max(1, Number(values.concurrency ?? r.concurrency ?? 1));
  const blocks = model.shape?.blocks ?? null;
  const ramLayers = blocks && r.plan?.ramShare ? Math.ceil(r.plan.ramShare * blocks) : 0;
  const chosen = r.engineId;
  const engines = enginesFor(hw, artifact, null);
  const ordered = [
    ...engines.filter((e) => e.id === chosen),
    ...engines.filter((e) => e.id !== chosen),
  ];
  const repo = artifact.repo ?? model.repo;
  const docs = (e) =>
    [
      ...(e.sources ?? []),
      e.concurrency?.source,
      e.kvCache?.source,
      e.multiGpu?.source,
      e.offloadModes?.source,
    ]
      .filter(Boolean)
      .filter((u, i, all) => all.indexOf(u) === i)
      .slice(0, 4);
  const kvOf = (e) => (values.kv ? kvOptionOf(e, values.kv) : null);
  return ordered
    .map((e) => {
      const kv = kvOf(e);
      const quantKv = kv && kv.bits < 16;
      const notes = [];
      let code = '';
      if (e.id === 'llamacpp') {
        // A copy per GPU: one llama-server per GPU, each serving its share of the sessions.
        const perGpu = values.split === 'data' && (r.gpus ?? 1) > 1;
        const copies = perGpu ? r.gpus : 1;
        const each = Math.ceil(n / copies);
        const lines = [
          `llama-server -hf ${q(`${repo}:${artifact.q}`)}`,
          `-c ${ctx * each}`,
          `--parallel ${each}`,
          r.placement === 'experts' && ramLayers
            ? `-ngl 99 --n-cpu-moe ${ramLayers}`
            : r.placement === 'layers' && blocks
              ? `-ngl ${Math.max(0, blocks - ramLayers)}`
              : '-ngl 99',
          perGpu
            ? '--split-mode none'
            : (r.gpus ?? 1) > 1
              ? (e.multiGpu?.splits?.find((s) => s.id === (values.split ?? e.multiGpu.split))
                  ?.setting ?? '--split-mode layer')
              : '',
          quantKv ? `-ctk ${kv.id} -ctv ${kv.id} -fa on` : '',
          perGpu ? '--host 127.0.0.1 --port $((8080 + i)) &' : '--host 127.0.0.1 --port 8080',
        ].filter(Boolean);
        code = perGpu
          ? `for i in ${Array.from({ length: copies }, (_, i) => i).join(' ')}; do\n  CUDA_VISIBLE_DEVICES=$i ${lines.join(' \\\n    ')}\ndone`
          : lines.join(' \\\n  ');
        notes.push(
          `-c is the total context: ${fmtTokens(ctx)} per session × ${each} session${each === 1 ? '' : 's'} (--parallel)${perGpu ? ' for each copy' : ''}.`,
        );
        if (perGpu)
          notes.push(
            `${copies} copies on ports 8080–${8080 + copies - 1}; put a load balancer in front to spread the sessions.`,
          );
        if (r.placement === 'experts')
          notes.push(
            `--n-cpu-moe keeps the experts of the first ${ramLayers} layers in system RAM.`,
          );
        if (quantKv) notes.push('A quantized V cache needs flash attention (-fa).');
      } else if (e.id === 'ollama') {
        const tag = format === 'gguf' ? `hf.co/${repo}:${artifact.q}` : repo;
        code =
          `# Modelfile\nFROM ${tag}\nPARAMETER num_ctx ${ctx}\n\n` +
          [
            `OLLAMA_NUM_PARALLEL=${n}`,
            `OLLAMA_CONTEXT_LENGTH=${ctx}`,
            quantKv ? `OLLAMA_KV_CACHE_TYPE=${kv.id} OLLAMA_FLASH_ATTENTION=1` : '',
            'ollama serve &',
          ]
            .filter(Boolean)
            .join(' ') +
          `\nollama create my-build -f Modelfile\nollama run my-build`;
        notes.push('Memory grows with OLLAMA_NUM_PARALLEL × the context length.');
      } else if (e.id === 'vllm') {
        const plan = r.plan ?? {};
        // A GGUF file is served from a local path with the original model's tokenizer.
        const gguf = format === 'gguf';
        if (gguf)
          notes.push(
            `vLLM reads one local .gguf file: download the ${artifact.q} file from ${repo} first. Its GGUF support is marked experimental.`,
          );
        const dataParallel = values.split === 'data' && (r.gpus ?? 1) > 1;
        code = [
          gguf
            ? `vllm serve ./${artifact.q}.gguf --tokenizer ${q(model.repo ?? repo)}`
            : `vllm serve ${q(repo)}`,
          `--max-model-len ${ctx}`,
          `--max-num-seqs ${n}`,
          dataParallel ? `--data-parallel-size ${r.gpus}` : '',
          !dataParallel && (plan.tensorParallel ?? 1) > 1
            ? `--tensor-parallel-size ${plan.tensorParallel}`
            : '',
          !dataParallel && (plan.pipeline ?? 1) > 1
            ? `--pipeline-parallel-size ${plan.pipeline}`
            : '',
          quantKv ? `--kv-cache-dtype ${kv.id}` : '',
        ]
          .filter(Boolean)
          .join(' \\\n  ');
        if (!dataParallel && (plan.replicas ?? 1) > 1)
          notes.push(
            `The estimate runs ${plan.replicas} copies side by side: start one per GPU group (CUDA_VISIBLE_DEVICES) behind a load balancer.`,
          );
      } else if (e.id === 'mlx') {
        code = [
          `mlx_lm.server --model ${q(repo)}`,
          quantKv ? `--kv-bits ${kv.bits}` : '',
          !quantKv && n > 1 ? `--decode-concurrency ${n}` : '',
          '--port 8080',
        ]
          .filter(Boolean)
          .join(' \\\n  ');
        if (quantKv)
          notes.push('A quantized KV cache turns mlx_lm batching off: one session at a time.');
      } else if (e.id === 'lmstudio') {
        code =
          `lms get ${q(repo)}\n` +
          `lms load ${q(repo)} --context-length ${ctx} --gpu max\n` +
          `lms server start`;
        notes.push(
          `Pick ${artifact.q} when lms get asks which file; set Max Concurrent Predictions to ${n} in the model's load settings.`,
        );
      } else return null;
      return {
        id: e.id,
        title: e.name,
        chosen: e.id === chosen,
        code,
        notes,
        docs: docs(e),
      };
    })
    .filter(Boolean);
}

function launchHtml(v) {
  const cmds = v.r ? launchCommands(v.r, v.values) : [];
  if (!cmds.length)
    return `<p class="lab-note">Commands need a model, a machine and a version that runs on it.</p>`;
  return (
    `<p class="lab-lead">Start this build yourself. <span class="lab-flag">Untested command</span> Generated from your choices and each engine's documented flags; check them against the docs before you rely on them.</p>` +
    cmds
      .map(
        (c, i) =>
          `<section class="lab-cmd" aria-labelledby="lab-cmd-${i}"><h3 id="lab-cmd-${i}">${esc(c.title)}${c.chosen ? ' <span class="lab-chosen">your engine</span>' : ''}</h3>` +
          `<div class="lab-code"><pre><code>${esc(c.code)}</code></pre><button type="button" class="lab-btn" data-copy="${i}">Copy<span class="rail-sr"> the ${esc(c.title)} command</span></button></div>` +
          (c.notes.length
            ? `<ul class="lab-list">${c.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`
            : '') +
          `<p class="lab-docs">Docs: ${c.docs.map((u) => link(u, null, hostPath(u))).join(' · ')}</p></section>`,
      )
      .join('')
  );
}

// ---------- what if ----------

/**
 * Sliders over the options the conversation itself offers (so every stop is a valid answer):
 * `v.whatif.controls` [{ key, label, slot, stops: [{ value, label, action }], at }]. Moving one
 * previews; Apply commits the moved ones as one click turn.
 */
function whatifHtml(v) {
  const w = v.whatif;
  if (!w?.controls?.length)
    return `<p class="lab-note">Choose a model and a machine first: then context, users, version and cache precision can be tried here.</p>`;
  const controls = w.controls
    .map((ctl) => {
      const at = ctl.at < 0 ? 0 : ctl.at;
      const stop = ctl.stops[at];
      const id = `lab-w-${ctl.key}`;
      return (
        `<div class="lab-w${ctl.moved ? ' is-moved' : ''}"><label for="${id}"><span>${esc(ctl.label)}</span><output for="${id}">${esc(stop?.label ?? '?')}</output></label>` +
        (ctl.stops.length > 1
          ? `<input id="${id}" type="range" min="0" max="${ctl.stops.length - 1}" step="1" value="${at}" data-w="${esc(ctl.key)}" aria-valuetext="${esc(stop?.label ?? '')}">` +
            `<span class="lab-ends" aria-hidden="true"><span>${esc(ctl.stops[0].label)}</span><span>${esc(ctl.stops.at(-1).label)}</span></span>`
          : `<p class="lab-note">Only ${esc(stop?.label ?? 'one option')} here.</p>`) +
        `</div>`
      );
    })
    .join('');
  const effect = w.effect
    ? `<p class="lab-eff" role="status">${esc(w.effect)}</p>`
    : `<p class="lab-eff" role="status">Move a slider: the speedometer and the capacity map follow; nothing is decided until you apply.</p>`;
  const multi = w.multi
    ? `<fieldset class="lab-multi"><legend>${esc(w.multi.title)}</legend>` +
      `<table class="lab-t"><thead><tr><th scope="col">Setup</th><th scope="col">Per stream</th><th scope="col">Why</th></tr></thead><tbody>` +
      w.multi.rows
        .map(
          (m) =>
            `<tr${m.current ? ' class="is-cur"' : ''}><th scope="row">${esc(m.label)}${m.current ? ' <span class="lab-chosen">now</span>' : ''}</th><td class="lab-v">${m.tps != null ? `${fmtTps(m.tps)} tok/s` : '—'}</td><td>${esc(m.why ?? '')}${m.source ? ` <span class="lab-s">${link(m.source)}</span>` : ''}</td></tr>`,
        )
        .join('') +
      `</tbody></table>${w.multi.note ? `<p class="lab-note">${esc(w.multi.note)}</p>` : ''}</fieldset>`
    : '';
  return (
    controls +
    effect +
    `<div class="lab-acts"><button type="button" class="lab-btn is-solid" data-wapply${w.moved ? '' : ' disabled'}>Apply</button><button type="button" class="lab-btn" data-wreset${w.moved ? '' : ' disabled'}>Back to my build</button></div>` +
    multi
  );
}

// ---------- share ----------

function shareHtml(v) {
  const s = v.share;
  if (!s) return `<p class="lab-note">Nothing decided yet, so there is nothing to share.</p>`;
  return (
    `<p class="lab-lead">A link to this build: it holds only the answers you chose (${s.count} step${s.count === 1 ? '' : 's'}), never what you said or typed.</p>` +
    `<div class="lab-code"><input class="lab-url" type="text" readonly value="${esc(s.url)}" aria-label="Link to this build"><button type="button" class="lab-btn" data-copyurl>Copy link</button></div>` +
    `<p class="lab-lead">The build as JSON (decided values, the estimate and its labels), for a ticket or a slide.</p>` +
    `<div class="lab-acts"><button type="button" class="lab-btn" data-json="download">Download JSON</button><button type="button" class="lab-btn" data-json="copy">Copy JSON</button></div>` +
    `<details class="lab-more"><summary>Preview</summary><pre class="lab-pre"><code>${esc(s.json)}</code></pre></details>`
  );
}

// ---------- panel ----------

const TITLES = {
  physics: 'How is this calculated?',
  whatif: 'What if…',
  launch: 'Run it yourself',
  share: 'Share this build',
};

/**
 * Mount the lab in `host` (a section beside the speedometer). `onPreview(key, index)` moves a
 * slider, `onApply()` and `onReset()` end a what-if, `onClose()` after it closes; `onJson(how)`.
 */
export function createLab(host, { onPreview, onApply, onReset, onClose, onJson }) {
  host.classList.add('lab');
  host.setAttribute('aria-labelledby', 'lab-title');
  let mode = null;
  let view = null;
  let commands = [];
  function render() {
    if (!mode || !view) return;
    commands = mode === 'launch' && view.r ? launchCommands(view.r, view.values) : [];
    const focused = document.activeElement;
    const keep = host.contains(focused) ? focused.dataset.w : null;
    const body =
      mode === 'physics'
        ? physicsHtml(view)
        : mode === 'launch'
          ? launchHtml(view)
          : mode === 'whatif'
            ? whatifHtml(view)
            : shareHtml(view);
    host.innerHTML =
      `<div class="lab-head"><h2 id="lab-title">${esc(TITLES[mode])}</h2>` +
      `<span class="lab-label">${esc(view.label ?? '')}</span>` +
      `<button type="button" class="lab-x" data-close aria-label="Close: ${esc(TITLES[mode])}">×</button></div>` +
      `<div class="lab-body">${body}</div>`;
    if (keep) host.querySelector(`[data-w="${CSS.escape(keep)}"]`)?.focus();
  }
  async function copy(text, button) {
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Copied';
    } catch {
      button.textContent = 'Select and copy';
    }
    setTimeout(() => {
      if (button.isConnected)
        button.textContent = button.dataset.copyurl != null ? 'Copy link' : 'Copy';
    }, 1600);
  }
  host.addEventListener('input', (e) => {
    const el = e.target.closest('[data-w]');
    if (el) onPreview(el.dataset.w, Number(el.value));
  });
  host.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.hasAttribute('data-close')) return close();
    if (b.hasAttribute('data-wapply')) return onApply();
    if (b.hasAttribute('data-wreset')) return onReset();
    if (b.dataset.copy != null) return copy(commands[Number(b.dataset.copy)]?.code ?? '', b);
    if (b.hasAttribute('data-copyurl')) return copy(view.share?.url ?? '', b);
    if (b.dataset.json) {
      if (b.dataset.json === 'copy') return copy(view.share?.json ?? '', b);
      return onJson('download');
    }
  });
  host.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  });
  function open(next, v) {
    const from = document.activeElement;
    mode = next;
    view = v;
    host.hidden = false;
    host.dataset.mode = next;
    render();
    host.returnFocus = from;
    host.querySelector('.lab-x')?.focus({ preventScroll: true });
  }
  function close() {
    if (!mode) return;
    const was = mode;
    mode = null;
    host.hidden = true;
    host.replaceChildren();
    host.returnFocus?.focus?.({ preventScroll: true });
    onClose(was);
  }
  return {
    open,
    close,
    update(v) {
      view = v;
      render();
    },
    get mode() {
      return mode;
    },
  };
}

// ---------- peak load on the bench ----------

/**
 * The stated peak as a queue (load.js): per model, streams at the 95th percentile against the
 * engine's slots, the chance a request waits, per-user speed at busy moments, time to first
 * token and a typical reply's time; the same with one node down. For bought or colocated servers
 * the route's own at-target and one-node-down rows (providers.js). Estimates, labelled.
 */
export function peakHtml(p) {
  if (!p) return '';
  const reply = (tps, ttft, out) =>
    has(tps) && tps > 0 && has(out) ? (has(ttft) ? ttft : 0) + out / tps : null;
  const col = (x) => {
    if (!x) return '<td>—</td><td>—</td><td>—</td>';
    const r = reply(x.tps, x.ttft, x.outputTokens);
    return (
      `<td>${has(x.tps) ? `${fmtTps(x.tps)} tok/s` : '?'}</td>` +
      `<td>${x.fits === false ? '<b>does not fit</b>' : has(x.pWait) ? pct(x.pWait) : '?'}</td>` +
      `<td>${has(r) ? `${r.toFixed(1)} s` : '?'}</td>`
    );
  };
  return (
    `<p class="pk-h">Peak load <span class="pk-est">est.</span></p>` +
    `<p class="pk-sub">${esc(p.title)}</p>` +
    `<table class="pk-t"><thead><tr><th scope="col"></th><th scope="col">Per user</th><th scope="col">Waits</th><th scope="col">Reply</th></tr></thead><tbody>` +
    `<tr><th scope="row">At peak</th>${col(p.peak)}</tr>` +
    (p.down !== undefined ? `<tr><th scope="row">One node down</th>${col(p.down)}</tr>` : '') +
    `</tbody></table>` +
    `<p class="pk-note">${esc(p.note)}</p>`
  );
}
