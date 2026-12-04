// Technical data sheet for one build, in the spirit of a vendor blueprint sheet: title block,
// views of the build, a specifications table with icons, a block diagram, key features and a
// sources + assumptions footer. Light theme for print. Everything is drawn from our own data:
// catalog facts (with sources), capacity.js estimates (labelled "est.") and phrasebook wording.
// Client-side only: SVG download through a Blob URL, print (→ PDF) through a new window.
//
//   datasheetSvg(context, { size })          → the sheet as one SVG string (pure, no DOM)
//   exportDatasheet(context, { format })     → 'svg' downloads it, 'print' opens the print window
//   exportBuild(values, options)             → the same from decided values (rail tiles)
//   exportEvidence({ candidate, evidence, routes }) → the printable decision and evidence request
import { capacityOf } from './capacity.js';
import { makeContext, phrases } from './domain.js';
import { CATALOG, gpuChoiceOf } from './providers.js';
import { staticSvg, HEIGHT as BENCH_H, WIDTH as BENCH_W } from './bench/build.js';
import { measuredText } from './gauge.js';
import {
  KIND_WORD,
  ROUTE_WORD,
  allSources,
  costSources,
  costText,
  dataClassWord,
  evidenceSources,
  facilityText,
  factSources,
  factValue,
  licenseText,
  loadCaseText,
  privacySources,
  privacyLines,
  labelOf,
  perMtokText,
  privacyText,
  reqWord,
  shareText,
  subtitleOf,
  statusWord,
  upfrontText,
  wantedRequirements,
} from './candidate-view.js';

/** Sheet sizes in sheet units (the width is always 1000). */
export const SIZES = {
  a4: { w: 1000, h: 1414, width: '210mm', height: '297mm', page: 'A4 portrait' },
  letter: { w: 1000, h: 1294, width: '8.5in', height: '11in', page: 'letter portrait' },
  square: { w: 1000, h: 1000, width: '1200', height: '1200', page: null },
};

const INK = '#14202e';
const MUTED = '#4a5868'; // 7.4:1 on white
const RULE = '#9aa5b1';
const FAINT = '#dfe4ea';
const ACCENT = '#b4410f'; // 5.9:1 on white
const SANS = "Inter, 'Segoe UI', 'Helvetica Neue', Arial, sans-serif";
const MONO = "'JetBrains Mono', Consolas, 'SFMono-Regular', Menlo, monospace";

const say = (key, scope = {}) => phrases.say(`sheet.${key}`, scope);
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
  );
const num = (n) =>
  n == null || !Number.isFinite(Number(n))
    ? null
    : Number(n) >= 100
      ? Math.round(n).toLocaleString('en')
      : (Math.round(Number(n) * 10) / 10).toString();
const usd = (v) =>
  v == null ? null : `$${v < 10 ? v.toFixed(2) : Math.round(v).toLocaleString('en')}`;
const clean = (note) => String(note).replace(/^\[assumption\]\s*/, '');
const hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return String(url);
  }
};

// Words for a catalog assumption key, generic over the keys: camelCase split into words, common
// acronyms in capitals, a unit suffix read as its unit ("engineOverheadGb" = 1 → "Engine overhead:
// 1 GB", "unifiedGpuShare" = 0.75 → "Unified GPU share: 75%").
const UNIT_SUFFIX = [
  [/GBs$/, ' GB/s'],
  [/Gb$/, ' GB'],
  [/Ms$/, ' ms'],
  [/Tokens$/, ' tokens'],
  [/Bits$/, ' bits'],
  [/Kw$/, ' kW'],
  [/Tps$/, ' tok/s'],
];
const ACRONYM = /\b(kv|os|ram|gpu|gpus|cpu|moe|pue|ttft|mtp|vram|tp|pp)\b/g;
function assumptionText(key, value) {
  let base = String(key);
  let unit = '';
  for (const [re, u] of UNIT_SUFFIX)
    if (re.test(base)) {
      base = base.replace(re, '');
      unit = u;
      break;
    }
  const words = base
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(ACRONYM, (w) => w.toUpperCase())
    .replace(/^./, (c) => c.toUpperCase());
  if (value == null) return words;
  const shown =
    /share$/i.test(base) && typeof value === 'number' && value > 0 && value <= 1
      ? `${Math.round(value * 100)}%`
      : `${typeof value === 'number' ? value.toLocaleString('en') : value}${unit}`;
  return `${words}: ${shown}`;
}

// ---------- data: one flat description of the build ----------

/** Everything the sheet shows, from the context (deriveContext) and capacity.js. */
export function sheetData(c) {
  const v = c.values;
  const hw = c.hw;
  const model = c.model;
  const engine = c.engine;
  const ch = c.chosen;
  const count = Number(v.count ?? 1);
  const concurrency = Number(v.concurrency ?? 1);
  const contextTokens = c.opts.contextTokens;
  const cap =
    model && hw
      ? capacityOf({
          modelId: model.id,
          recipe: v.recipe,
          hwId: hw.id,
          ram: hw.ramGb ?? undefined,
          count,
          engineId: engine?.id,
          contextTokens,
          concurrency,
          reserve: Boolean(v.reserve),
          kvCache: v.kv ?? null,
          ...gpuChoiceOf(v),
        })
      : null;
  const memWord = hw?.memory === 'unified' ? say('unified') : say('vram');
  // Per-unit facts come from the catalog row; the derived hw is already scaled by the count.
  const base = hw ? CATALOG.hardware.find((h) => h.id === hw.id) : null;
  // A unit is a GPU, or a whole machine (with all its GPUs) when the count is in machines.
  const gpusPerUnit = hw?.countUnit === 'machine' ? (hw.gpusPerMachine ?? 1) : 1;
  const perUnitGb = base
    ? base.memory === 'unified'
      ? base.unifiedGb
      : base.vramGb != null
        ? base.vramGb * gpusPerUnit
        : null
    : null;
  const machines = cap?.machines ?? 1;
  const perMachine = machines > 1 ? ` ${say('per_machine')}` : '';
  const sessionsPerMachine = Math.ceil(concurrency / machines);
  const version = ch
    ? `${ch.q} · ${ch.bits}-bit ${phrases.say(`format.short.${ch.format}`)}`
    : String(v.recipe ?? '');
  const rows = [];
  // A missing fact (null, or false from `a && b`) reads "not in catalog" and carries no mark.
  const row = (icon, key, value, mark = 'est') =>
    rows.push({
      icon,
      key,
      label: say(`row.${key}`),
      value: value || say('unknown'),
      mark: value ? mark : '',
    });
  const m = cap?.memory;
  row('gpu', 'machine', hw && (count > 1 ? `${count} × ${hw.label}` : hw.label), 'src');
  row(
    'ram',
    'memory',
    perUnitGb != null &&
      `${count > 1 ? `${count} × ${perUnitGb} = ${num(count * perUnitGb)}` : perUnitGb} GB ${memWord}${hw.ramGb != null ? ` · ${hw.ramGb} GB RAM` : ''}`,
    'src',
  );
  row(
    'ram',
    'memory_use',
    m?.usedGb != null &&
      `${m.lowerBound ? `${say('at_least')} ` : ''}${num(m.usedGb)} of ${num(m.capacityGb)} GB${perMachine}`,
  );
  row(
    'bandwidth',
    'bandwidth',
    hw?.bandwidth &&
      `${hw.bandwidth}${count > 1 && !/\bper\b/.test(hw.bandwidth) ? ` ${say('per_unit')}` : ''}`,
    'src',
  );
  // Host facts the placement formulas use: system RAM bandwidth for this RAM size, GPU links.
  const hm = cap?.host;
  if (hm && (m?.offloadedGb ?? 0) > 0)
    row(
      'ram',
      'host_ram',
      hm.bandwidthGBs != null &&
        [
          `${num(hm.bandwidthGBs)} GB/s`,
          hm.assumed
            ? say('host_assumed')
            : say('host_channels', { channels: hm.channels, wired: hm.channelsWired, mts: hm.mts }),
          hm.dimmsPerChannel > 1 ? say('host_dpc', { dpc: hm.dimmsPerChannel }) : null,
        ]
          .filter(Boolean)
          .join(' · '),
      hm.assumed ? 'est' : 'src',
    );
  if ((cap?.links?.length ?? 0) > 1)
    row(
      'gpu',
      'links',
      [
        cap.links.map((l) => `PCIe ${l.gen}.0 x${l.lanes}`).join(' + '),
        hw?.linksAssumed ? say('links_assumed') : null,
      ]
        .filter(Boolean)
        .join(' · '),
      hw?.linksAssumed ? 'est' : 'src',
    );
  const tflops = base?.tflopsFp16 ?? null;
  row(
    'cpu',
    'compute',
    tflops != null &&
      `${num(tflops)} TFLOPS FP16 ${base.memory === 'unified' ? (count > 1 ? say('per_machine') : '') : say('per_gpu')}`.trim(),
    /^\[assumption\]/.test(base?.tflopsFp16Note ?? '') ? 'est' : 'src',
  );
  row(
    'model',
    'model',
    model &&
      `${model.name} · ${model.paramsB} B${model.activeParamsB ? ` (${model.activeParamsB} B active)` : ''}`,
    'src',
  );
  row('model', 'version', ch ? `${version} · ${num(ch.gb)} GB file` : version || null, 'src');
  row('engine', 'engine', engine && `${engine.name}${hw ? ` · ${hw.backend}` : ''}`, 'src');
  row('ctx', 'context', `${num(contextTokens / 1024)}K ${say('tokens_per_session')}`, '');
  row(
    'chat',
    'concurrency',
    `${concurrency.toLocaleString('en')} ${say('requested')}${cap?.maxConcurrency != null ? ` · ${say('fit_up_to')} ${cap.maxConcurrency.toLocaleString('en')}` : ''}`,
    cap?.maxConcurrency != null ? 'est' : '',
  );
  const full = cap?.speed?.full;
  // A public measurement of the same build (measured.js) follows the estimate, with its source.
  const measured = cap?.measured ? ` · ${measuredText(cap.measured)}` : '';
  const low = cap?.confidence === 'low' ? ' · low-confidence estimate' : '';
  row(
    'gauge',
    'per_stream',
    cap?.perStreamTps != null &&
      `${
        full != null && full < cap.perStreamTps * 0.99
          ? say('per_stream_value', {
              start: num(cap.perStreamTps),
              full: num(full),
              ctx: `${num(contextTokens / 1024)}K`,
            })
          : `~${num(cap.perStreamTps)} tok/s`
      }${low}${measured}`,
  );
  row('gauge', 'aggregate', cap?.aggregateTps != null && `~${num(cap.aggregateTps)} tok/s`);
  if (engine) row('engine', 'kv_cache', cap?.kvSetting ?? say('kv_default'), 'src');
  const kvTip = cap?.kvSuggestion;
  if (kvTip)
    row(
      'engine',
      'kv_suggest',
      say(`kv_suggest.${kvTip.because}`, {
        setting: kvTip.setting,
        full: num(kvTip.fullTps[1]),
        was: num(kvTip.fullTps[0]),
        quality: kvTip.quality ? say('kv_quality', { q: kvTip.quality }) : '',
      }),
    );
  const spec = cap?.speculative;
  if (spec) {
    const what = spec.mtpLayers
      ? say('spec.mtp')
      : say('spec.draft', { repo: spec.drafts.join(', ') });
    const m = spec.measured;
    row(
      'gauge',
      'speculative',
      m
        ? say('spec.measured', {
            what,
            setting: spec.engineSetting,
            lo: m.speedup[0].toFixed(1),
            hi: m.speedup[1].toFixed(1),
            engine: engine.name,
            hw: m.hardware,
            date: m.date,
            credit: m.credit,
          })
        : spec.engineSupports
          ? say('spec.supported', { what, setting: spec.engineSetting })
          : engine
            ? say('spec.unsupported', { what, engine: engine.name })
            : what,
      m ? 'src' : '',
    );
  }
  row(
    'gauge',
    'ttft',
    cap?.ttftSeconds != null &&
      say('ttft_value', { ms: num(cap.ttftSeconds * 1000), tokens: num(cap.promptTokens) }),
  );
  row('bolt', 'power', cap?.powerW != null && `~${num(cap.powerW)} W`);
  row(
    'coin',
    'electricity',
    cap?.electricityUsdPerHour != null &&
      `${usd(cap.electricityUsdPerHour)}/h${cap.usdPerMillionTokens != null ? ` · ${usd(cap.usdPerMillionTokens)} ${say('per_m_tokens')}` : ''}`,
  );
  rows.push({
    icon: 'tag',
    key: 'price',
    label: say('row.price'),
    value:
      cap?.hardwareUsd != null
        ? `${usd(cap.hardwareUsd)} ${say('list')}${cap.hardwareUsdSource ? ` · ${hostOf(cap.hardwareUsdSource)}` : ''}`
        : say(
            ['not_public', 'not_verified', 'not_applicable'].includes(cap?.hardwareUsdStatus)
              ? cap.hardwareUsdStatus
              : 'price_unknown',
          ),
    mark: cap?.hardwareUsd != null ? 'src' : '',
  });

  const features = [];
  const feature = (tag, scope = {}) => {
    const key = `feature.${tag}`;
    if (phrases.has(`sheet.${key}`) && !features.some((f) => f.tag === tag))
      features.push({ tag, text: say(key, scope) });
  };
  if (count > 1) feature('scale_out', { count, hw });
  if ((cap?.gpus ?? 1) > 1 && cap?.split)
    feature('split', { n: cap.gpus, split: cap.split, word: hw.word });
  if (concurrency > 1 && cap?.batching) feature('batching');
  // An engine's strengths only count where they apply: Apple-silicon support on a Metal machine,
  // RAM offload where the machine has system RAM besides the GPU's memory.
  const applies = {
    apple_silicon: (hw?.backends ?? []).includes('Metal'),
    ram_offload: hw?.memory !== 'unified',
  };
  for (const t of engine?.bestFor ?? []) if (applies[t] ?? true) feature(t);
  if (ch?.format === 'mlx') feature('mlx');
  if ((m?.offloadedGb ?? ch?.ramGb ?? 0) > 0) feature('offloading');
  for (const t of model?.goodFor ?? []) feature(`good_${t}`);

  const sources = [
    ...(hw?.sources ?? []),
    base?.tflopsFp16Source,
    base?.power?.source,
    cap?.hardwareUsdSource,
    ...(model?.sources ?? []).slice(0, 2),
    ...(engine?.sources ?? []).slice(0, 2),
    engine?.concurrency?.source,
    engine?.multiGpu?.source,
    cap?.kvSetting || cap?.kvSuggestion ? engine?.kvCache?.source : null,
    cap?.kvSuggestion?.source,
    cap?.speculative?.measured?.runs?.[0],
    cap?.speculative?.measured ? 'https://llm-speed.com/data' : null,
    cap?.measured?.url,
    engine?.calibration?.source,
  ].filter((s, i, all) => s && all.indexOf(s) === i);
  const A = CATALOG.assumptions;
  const assumptions = [
    ...new Set(['engineOverheadGb', 'kvBytesPerElement', ...(cap?.assumptions ?? [])]),
  ]
    .map((k) => {
      const value = A[k];
      // "…Note" keys are notes themselves; other keys show their value and note, in words.
      if (k.endsWith('Note')) return typeof value === 'string' ? clean(value) : null;
      const note = A[`${k}Note`];
      if (value == null || (typeof value === 'object' && !note)) return null;
      const v = assumptionText(k, typeof value === 'object' ? null : value);
      return note ? `${v}: ${clean(note)}` : v;
    })
    .filter(Boolean);
  if (cap?.hardwareUsd == null && cap?.hardwareUsdNote)
    assumptions.unshift(`${say('row.price')}: ${cap.hardwareUsdNote}`);
  if (/^\[assumption\]/.test(base?.tflopsFp16Note ?? ''))
    assumptions.push(`${say('row.compute')}: ${clean(base.tflopsFp16Note)}`);
  // Host population notes behind a RAM-offload speed (which DIMMs, channels and MT/s are assumed).
  for (const note of cap?.hostNotes ?? [])
    assumptions.push(`${say('row.host_ram')}: ${clean(note)}`);
  const checked = /checked (\d{4}-\d{2}-\d{2})/.exec(CATALOG.about ?? '')?.[1] ?? null;
  return {
    name: model
      ? `${model.name}${hw ? ` · ${count > 1 ? `${count}× ` : ''}${hw.short}` : ''}`
      : say('untitled'),
    model,
    hw,
    engine,
    count,
    concurrency,
    contextTokens,
    version,
    memWord,
    perUnitGb,
    machines,
    sessionsPerMachine,
    cap,
    chosen: ch,
    rows,
    features: features.slice(0, 6),
    sources,
    assumptions,
    checked,
  };
}

// ---------- drawing helpers ----------

const ICON = {
  gpu: '<rect x="1.5" y="6" width="21" height="11" rx="2.5"/><circle cx="8" cy="11.5" r="3"/><circle cx="16" cy="11.5" r="3"/><path d="M4 17v3M20 17v3"/>',
  ram: '<rect x="2" y="7" width="20" height="9" rx="1.5"/><path d="M5 10h3v3H5zM10.5 10h3v3h-3zM16 10h3v3h-3zM5 16v2M9 16v2M15 16v2M19 16v2"/>',
  bandwidth: '<path d="M3 8h15l-4-4M21 16H6l4 4"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  model: '<rect x="5" y="2" width="14" height="20" rx="3"/><path d="M8 7h8M8 11h8M8 15h5"/>',
  engine:
    '<rect x="2" y="8" width="20" height="12" rx="4"/><rect x="8" y="4" width="8" height="4" rx="1"/><circle cx="7" cy="14" r="1.5"/>',
  ctx: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 7h8M8 11h8M8 15h5"/>',
  chat: '<path d="M4 4h16v12H9l-5 4z"/>',
  gauge:
    '<path d="M3.5 17a9 9 0 1 1 17 0"/><path d="M12 14l5-6"/><circle cx="12" cy="14" r="1.4"/>',
  bolt: '<path d="M13 2L5 13h6l-1 9 8-11h-6z"/>',
  coin: '<circle cx="12" cy="12" r="9"/><path d="M15 9.2c-.6-1-1.7-1.5-3-1.5-1.8 0-3 .9-3 2.2 0 3 6 1.5 6 4.4 0 1.3-1.3 2.2-3 2.2-1.4 0-2.6-.6-3.2-1.6M12 6v1.7M12 16.5v1.7"/>',
  tag: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8" r="1.5"/>',
  server:
    '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M9 7h6M9 11h6"/><circle cx="10" cy="17" r="1"/>',
  code: '<path d="M8 7l-5 5l5 5M16 7l5 5l-5 5M14 4l-4 16"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
};
const FEATURE_ICON = {
  scale_out: 'gpu',
  chat_app: 'chat',
  api: 'code',
  ram_offload: 'ram',
  offloading: 'ram',
  apple_silicon: 'cpu',
  gguf: 'model',
  mlx: 'cpu',
  easy_setup: 'check',
  many_users: 'chat',
  original_weights: 'model',
};
const icon = (id, x, y, s, stroke = INK) =>
  ICON[id]
    ? `<svg x="${x}" y="${y}" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[id]}</svg>`
    : '';

const text = (
  x,
  y,
  s,
  {
    size = 12,
    weight = 400,
    fill = INK,
    anchor = 'start',
    font = SANS,
    spacing = 0,
    cls = '',
  } = {},
) =>
  `<text x="${x}" y="${y}" font-family="${esc(font)}" font-size="${size}" font-weight="${weight}" fill="${fill}"${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''}${spacing ? ` letter-spacing="${spacing}"` : ''}${cls ? ` class="${cls}"` : ''}>${esc(s)}</text>`;

/** Greedy word wrap by an average glyph width (0.55 em sans, 0.6 em mono). */
function wrap(s, width, size, mono = false) {
  const per = Math.max(8, Math.floor(width / (size * (mono ? 0.6 : 0.53))));
  const out = [];
  let line = '';
  for (const word of String(s).split(/\s+/)) {
    if (line && (line + ' ' + word).length > per) {
      out.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
    while (line.length > per) {
      out.push(line.slice(0, per));
      line = line.slice(per);
    }
  }
  if (line) out.push(line);
  return out;
}

const label = (x, y, s, size = 9.5) =>
  text(x, y, String(s).toUpperCase(), { size, weight: 700, fill: MUTED, spacing: 1.2 });

function panel(x, y, w, h, title) {
  return (
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${RULE}" stroke-width="0.8"/>` +
    `<rect x="${x}" y="${y}" width="${w}" height="18" fill="${FAINT}"/>` +
    label(x + 8, y + 12.5, title, 8.5)
  );
}

/** The bench's dark palette swapped for print: white paper, dark ink, one warm accent. */
const BENCH_LIGHT = `.iso{--anatomy-page:#fff;--anatomy-card:#fff;--anatomy-text:${INK};--anatomy-strong:${INK};--anatomy-muted:${MUTED};--anatomy-paper:#fff;--anatomy-face:#f1f3f6;--anatomy-top:#f7f8fa;--anatomy-shade-0:#e4e8ed;--anatomy-shade-1:#eaedf1;--anatomy-shade-2:#dde2e8;--anatomy-shade-3:#d2d8e0;--anatomy-lit-top:#fbe3d6;--anatomy-lit-shade:#f3cdb8;--anatomy-hi:${INK};--anatomy-mid:#526070;--anatomy-lo:#7d8895;--anatomy-faint:#bcc4cd;--anatomy-lit:${ACCENT};--anatomy-halo:#fff;--anatomy-halo-opacity:0;--anatomy-dot:${INK};--anatomy-weight:1.1px;color-scheme:light}.iso .iso-halo{display:none}.iso .iso-svg path,.iso .iso-svg circle,.iso .iso-svg rect{vector-effect:none}.iso .bench-part{transition:none}`;

/** The bench figure (one unit), scaled into a box, with the bench's own styles. */
function isoView(c, d, x, y, w, h) {
  const scale = Math.min(w / BENCH_W, h / BENCH_H);
  const bw = BENCH_W * scale;
  const bh = BENCH_H * scale;
  const svg = staticSvg(c, { label: say('iso_alt', { name: d.name }) }).replace(
    '<svg class="iso-svg bench-svg"',
    `<svg x="${(x + (w - bw) / 2).toFixed(1)}" y="${(y + (h - bh) / 2).toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" class="iso-svg bench-svg"`,
  );
  return `<g class="iso">${svg}</g>`;
}

/** Memory legend with the bench's own cell patterns. */
function legend(x, y) {
  const items = [
    ['w', say('block.weights')],
    ['kv', say('block.kv')],
    ['oh', say('block.overhead')],
  ];
  return (
    `<g class="iso">` +
    items
      .map(([k, s], i) => {
        const lx = x + i * 150;
        const fill = k === 'w' ? `fill="${INK}" fill-opacity="0.82"` : `fill="url(#bench-${k})"`;
        return `<rect x="${lx}" y="${y - 9}" width="16" height="10" ${fill} stroke="${RULE}" stroke-width="0.5"/>${text(lx + 22, y, s, { size: 9, fill: MUTED })}`;
      })
      .join('') +
    `</g>`
  );
}

/** Plan view: every unit as a plate with its share of memory in use (estimate). */
function planView(d, x, y, w, h) {
  const n = Math.max(1, d.count);
  const cols = n <= 2 ? n : n <= 4 ? 2 : n <= 6 ? 3 : 4;
  const rows = Math.ceil(n / cols);
  const gap = 10;
  const uw = (w - gap * (cols - 1)) / cols;
  const uh = Math.min(70, (h - 22 - gap * (rows - 1)) / rows);
  const used = d.cap?.memory?.usedGb;
  const capGb = d.cap?.memory?.capacityGb;
  const frac = used != null && capGb ? Math.min(1, used / capGb) : null;
  let s = '';
  for (let i = 0; i < n; i++) {
    const ux = x + (i % cols) * (uw + gap);
    const uy = y + Math.floor(i / cols) * (uh + gap);
    s +=
      `<rect x="${ux}" y="${uy}" width="${uw}" height="${uh}" rx="4" fill="#fff" stroke="${INK}" stroke-width="0.9"/>` +
      icon(d.hw?.memory === 'unified' ? 'server' : 'gpu', ux + 6, uy + 6, 16, MUTED) +
      text(
        ux + 26,
        uy + 18,
        `#${i + 1}${uw > 30 + ((d.hw?.short ?? '').length + 3) * 5.4 ? ` ${d.hw.short}` : ''}`,
        { size: 9.5, weight: 600 },
      );
    // A machine with several GPUs shows them as cells (its count unit is the machine).
    const gpus = d.hw?.countUnit === 'machine' ? (d.hw.gpusPerMachine ?? 1) : 1;
    if (gpus > 1 && uh >= 52) {
      const cw = Math.min(14, (uw - 16 - (gpus - 1) * 3) / gpus);
      for (let g = 0; g < gpus; g++)
        s += `<rect x="${(ux + 8 + g * (cw + 3)).toFixed(1)}" y="${uy + 24}" width="${cw.toFixed(1)}" height="8" rx="1" fill="#fff" stroke="${MUTED}" stroke-width="0.7"/>`;
    }
    const bx = ux + 8;
    const by = uy + uh - 20;
    const bwid = uw - 16;
    s += `<rect x="${bx}" y="${by}" width="${bwid}" height="8" fill="${FAINT}" stroke="${RULE}" stroke-width="0.5"/>`;
    if (frac != null)
      s += `<rect x="${bx}" y="${by}" width="${(bwid * frac).toFixed(1)}" height="8" fill="${INK}" fill-opacity="0.82"/>`;
    if (d.perUnitGb != null)
      s += text(bx, by - 4, `${d.perUnitGb} GB ${d.memWord}`, { size: 8, fill: MUTED, font: MONO });
  }
  const note =
    frac != null
      ? say(n > 1 ? 'plan_note' : 'plan_note_one', { pct: Math.round(frac * 100), count: n })
      : say('plan_note_unknown');
  let ly = y + rows * (uh + gap) + 8;
  for (const part of wrap(note, w, 8.5)) {
    s += text(x, ly, part, { size: 8.5, fill: MUTED });
    ly += 12;
  }
  // What one unit is, from the catalog (sourced), while there is room.
  const facts = [
    d.hw?.label,
    d.perUnitGb != null &&
      `${d.perUnitGb} GB ${d.memWord}${d.hw?.bandwidth ? ` · ${d.hw.bandwidth}` : ''}`,
    d.hw?.cpu,
    d.hw?.ramGb != null && `${d.hw.ramGb} GB RAM`,
    d.hw && (d.hw.backends ?? [d.hw.backend]).join(', '),
  ].filter(Boolean);
  ly += 8;
  if (ly + 14 < y + h) s += label(x, ly, say('per_unit_facts'), 7.5);
  ly += 16;
  for (const f of facts)
    for (const part of wrap(f, w, 9, true)) {
      if (ly > y + h) return s;
      s += text(x, ly, part, { size: 9, font: MONO });
      ly += 13;
    }
  return s;
}

/**
 * A value fitted to `width`: one line from `max` down to `min` size, else wrapped onto `lines`
 * lines at `min`; else its first clause (up to the first "; ") with an ellipsis, `cut` true so
 * the caller can print the whole value in the notes. Never wider than `width`.
 */
function fitValue(v, width, max, min, lines) {
  const one = width / (v.length * 0.6);
  if (one >= min) return { size: Math.min(max, one), lines: [v], cut: false };
  const all = wrap(v, width, min, true);
  if (all.length <= lines) return { size: min, lines: all, cut: false };
  const head = wrap(`${v.split('; ')[0]} …`, width, min, true);
  if (head.length <= lines) return { size: min, lines: head, cut: true };
  const per = Math.max(4, Math.floor(width / (min * 0.6)));
  const kept = all.slice(0, lines);
  kept[lines - 1] = `${kept[lines - 1].slice(0, per - 2)} …`;
  return { size: min, lines: kept, cut: true };
}

// A value cut to fit is printed whole at the top of the notes ("Speculative decoding: …").
const noteCut = (d, r) => d.assumptions?.unshift(`${r.label}: ${r.value}`);

function specTable(d, x, y, w, rowsPerCol, cols, rowH = 34, compact = false) {
  let s = '';
  const colW = (w - 20 * (cols - 1)) / cols;
  d.rows.slice(0, rowsPerCol * cols).forEach((r, i) => {
    const cx = x + Math.floor(i / rowsPerCol) * (colW + 20);
    const cy = y + (i % rowsPerCol) * rowH;
    s += `<line x1="${cx}" x2="${cx + colW}" y1="${cy + rowH - 2}" y2="${cy + rowH - 2}" stroke="${FAINT}" stroke-width="0.8"/>`;
    if (compact) {
      // one line: icon, label, value; the estimate mark as a trailing "est."
      s += icon(r.icon, cx, cy + (rowH - 18) / 2 - 1, 16);
      s += text(cx + 24, cy + rowH / 2 + 2, r.label.toUpperCase(), {
        size: 7,
        weight: 700,
        fill: MUTED,
        spacing: 0.6,
      });
      const v = `${r.value}${r.mark === 'est' ? ` ${say('est').toLowerCase()}` : ''}`;
      const valueW = colW - 140;
      const fit = fitValue(v, valueW, 10.5, 7.5, 1);
      if (fit.cut) noteCut(d, r);
      s += text(cx + colW, cy + rowH / 2 + 2.5, fit.lines[0], {
        size: fit.size.toFixed(1),
        font: MONO,
        anchor: 'end',
      });
      return;
    }
    s += icon(r.icon, cx, cy + (rowH - 20) / 2 - 2, 20);
    s += text(cx + 30, cy + rowH / 2 - 6, r.label.toUpperCase(), {
      size: 7.5,
      weight: 700,
      fill: MUTED,
      spacing: 0.9,
    });
    const valueW = colW - 30 - (r.mark ? 40 : 0);
    const fit = fitValue(r.value, valueW, 11.5, 8.5, 2);
    if (fit.cut) noteCut(d, r);
    if (fit.lines.length === 1)
      s += text(cx + 30, cy + rowH / 2 + 9, fit.lines[0], {
        size: fit.size.toFixed(1),
        font: MONO,
      });
    else
      fit.lines.forEach((part, k) => {
        s += text(cx + 30, cy + rowH / 2 + 4 + k * 9.5, part, {
          size: fit.size.toFixed(1),
          font: MONO,
        });
      });
    if (r.mark) {
      const est = r.mark === 'est';
      s +=
        `<rect x="${cx + colW - 34}" y="${cy + rowH / 2 - 2}" width="34" height="13" rx="2" fill="${est ? '#fff' : FAINT}" stroke="${est ? ACCENT : RULE}" stroke-width="0.8"/>` +
        text(cx + colW - 17, cy + rowH / 2 + 7.5, say(r.mark), {
          size: 7,
          weight: 700,
          fill: est ? ACCENT : MUTED,
          anchor: 'middle',
          spacing: 0.6,
        });
    }
  });
  return s;
}

/** Memory pool (to scale) → engine → API / chat → clients. */
function blockDiagram(d, x, y, w, h) {
  const m = d.cap?.memory;
  const poolW = w * 0.46;
  let s = '';
  // memory pool frame
  s += `<rect x="${x}" y="${y}" width="${poolW}" height="${h}" rx="6" fill="#fff" stroke="${INK}" stroke-width="1"/>`;
  s += text(
    x + 10,
    y + 16,
    say(d.machines > 1 ? 'block.pool_each' : 'block.pool', {
      count: d.count,
      prefix: d.count > 1 ? `${d.count}× ` : '',
      short: d.hw?.short ?? '',
      gb: num(m?.capacityGb) ?? '?',
      mem: d.memWord,
    }),
    { size: 9.5, weight: 700 },
  );
  const bx = x + 10;
  const by = y + 30;
  const bw = poolW - 20;
  const bh = 26;
  if (m?.capacityGb) {
    // capacity.js reports one machine's pool; sessions spread evenly over the machines.
    const kvTotal =
      m.kvGb ?? (m.kvPerSessionGb != null ? m.kvPerSessionGb * d.sessionsPerMachine : null);
    const parts = [
      ['w', m.weightsGb, say('block.weights')],
      ['kv', kvTotal, say('block.kv')],
      ['oh', m.overheadGb, say('block.overhead')],
      ['free', m.freeGb, say('block.free')],
      // memory outside the usable pool (unified-memory GPU share, OS headroom)
      ['os', m.poolGb != null ? m.capacityGb - m.poolGb : null, say('block.reserved')],
    ].filter(([, gb]) => gb != null && gb > 0);
    let px = bx;
    const levelEnd = []; // right edge of the last label on each level
    s += `<g class="iso">`;
    parts.forEach(([k, gb, name]) => {
      const pw = Math.max(2, (bw * Math.min(gb, m.capacityGb)) / m.capacityGb);
      const fill =
        k === 'w'
          ? `fill="${INK}" fill-opacity="0.82"`
          : k === 'free'
            ? `fill="#fff"`
            : `fill="url(#bench-${k})"`;
      s += `<rect x="${px.toFixed(1)}" y="${by}" width="${Math.min(pw, bx + bw - px).toFixed(1)}" height="${bh}" ${fill} stroke="${RULE}" stroke-width="0.5"/>`;
      // labels below: the first level where it does not touch the previous label, inside the pool
      const tag = `${name} ${num(gb)} GB`;
      const tw = tag.length * 8.5 * 0.6;
      const lx = Math.max(bx, Math.min(px + 2, bx + bw - tw));
      let level = levelEnd.findIndex((end) => end + 6 <= lx);
      if (level < 0) level = levelEnd.length;
      levelEnd[level] = lx + tw;
      const ly = by + bh + 14 + level * 16;
      s += `<line x1="${(px + 2).toFixed(1)}" x2="${(px + 2).toFixed(1)}" y1="${by + bh}" y2="${ly - 9}" stroke="${RULE}" stroke-width="0.6"/>`;
      s += text(lx, ly, tag, { size: 8.5, fill: MUTED, font: MONO });
      px += pw;
    });
    s += `</g>`;
    if (m.kvPerSessionGb != null)
      s += text(
        bx,
        y + h - 12,
        say('block.kv_note', {
          n: d.sessionsPerMachine.toLocaleString('en'),
          s: d.sessionsPerMachine === 1 ? '' : 's',
          gb: num(m.kvPerSessionGb),
          where: d.machines > 1 ? say('block.on_each') : '',
        }),
        { size: 8.5, fill: MUTED },
      );
    if (m.offloadedGb > 0)
      s += text(bx, y + h - 26, say('block.offload', { gb: num(m.offloadedGb) }), {
        size: 8.5,
        fill: ACCENT,
      });
  } else s += text(bx, by + 18, say('unknown'), { size: 10, fill: MUTED });

  const boxes = [
    {
      title: say('block.engine'),
      lines: [d.engine?.name ?? say('unknown'), d.engine?.server ?? '', d.hw?.backend ?? ''],
    },
    {
      title: say('block.serve'),
      lines: [
        d.engine?.api ? say('block.api') : null,
        d.engine?.chatUi ? say('block.chat') : null,
      ].filter(Boolean),
    },
    {
      title: say('block.clients'),
      lines: [
        say('block.sessions', {
          n: d.concurrency.toLocaleString('en'),
          s: d.concurrency === 1 ? '' : 's',
        }),
        `${num(d.contextTokens / 1024)}K ${say('block.each')}`,
      ],
    },
  ];
  const gap = 26;
  const rest = w - poolW - gap;
  const boxW = (rest - gap * (boxes.length - 1)) / boxes.length;
  let ax = x + poolW;
  boxes.forEach((b, i) => {
    const bx2 = x + poolW + gap + i * (boxW + gap);
    const midY = y + h / 2;
    s += `<line x1="${ax + 2}" x2="${bx2 - 4}" y1="${midY}" y2="${midY}" stroke="${INK}" stroke-width="1"/><path d="M${bx2 - 4} ${midY - 4}L${bx2} ${midY}L${bx2 - 4} ${midY + 4}z" fill="${INK}"/>`;
    s += `<rect x="${bx2}" y="${y + 10}" width="${boxW}" height="${h - 20}" rx="6" fill="#fff" stroke="${INK}" stroke-width="1"/>`;
    s += text(bx2 + 8, y + 28, b.title.toUpperCase(), {
      size: 7.5,
      weight: 700,
      fill: MUTED,
      spacing: 0.8,
    });
    let ly = y + 46;
    for (const line of b.lines.filter(Boolean)) {
      for (const part of wrap(line, boxW - 16, 9.5).slice(0, 2)) {
        s += text(bx2 + 8, ly, part, { size: 9.5, font: MONO });
        ly += 13;
      }
    }
    ax = bx2 + boxW;
  });
  return s;
}

function featureRow(d, x, y, w, h) {
  const n = Math.max(1, d.features.length);
  const gap = 10;
  const fw = (w - gap * (n - 1)) / n;
  return d.features
    .map((f, i) => {
      const fx = x + i * (fw + gap);
      const lines = wrap(f.text, fw - 40, 9.5).slice(0, 2);
      return (
        `<rect x="${fx}" y="${y}" width="${fw}" height="${h}" rx="6" fill="#fff" stroke="${RULE}" stroke-width="0.8"/>` +
        `<circle cx="${fx + 18}" cy="${y + h / 2}" r="12" fill="${FAINT}"/>` +
        icon(FEATURE_ICON[f.tag] ?? 'check', fx + 10, y + h / 2 - 8, 16) +
        lines
          .map((l, j) =>
            text(fx + 36, y + h / 2 + 3.5 + (j - (lines.length - 1) / 2) * 12, l, {
              size: 9.5,
              weight: 600,
            }),
          )
          .join('')
      );
    })
    .join('');
}

function stamp(x, y, main = say('stamp'), sub = say('stamp_sub')) {
  return (
    `<g transform="rotate(-4 ${x + 90} ${y + 30})">` +
    `<rect x="${x}" y="${y}" width="180" height="58" rx="4" fill="none" stroke="${ACCENT}" stroke-width="2.2"/>` +
    `<rect x="${x + 4}" y="${y + 4}" width="172" height="50" rx="2" fill="none" stroke="${ACCENT}" stroke-width="0.7"/>` +
    text(x + 90, y + 31, main, {
      size: 22,
      weight: 800,
      fill: ACCENT,
      anchor: 'middle',
      spacing: 3,
    }) +
    text(x + 90, y + 46, sub, {
      size: 7.5,
      fill: ACCENT,
      anchor: 'middle',
      spacing: 0.5,
    }) +
    `</g>`
  );
}

function titleBlock(d, x, y, w, h, date) {
  const cells = [
    [say('tb.build'), d.name],
    [say('tb.version'), d.version],
    [say('tb.engine'), d.engine?.name ?? say('unknown')],
    [say('tb.date'), date],
    [say('tb.checked'), d.checked ?? say('unknown')],
    [say('tb.status'), say('tb.status_value')],
  ];
  const rh = h / cells.length;
  let s = `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="${INK}" stroke-width="1.2"/>`;
  cells.forEach(([k, v], i) => {
    const cy = y + i * rh;
    if (i)
      s += `<line x1="${x}" x2="${x + w}" y1="${cy}" y2="${cy}" stroke="${RULE}" stroke-width="0.7"/>`;
    s += text(x + 8, cy + rh / 2 + 3, k.toUpperCase(), {
      size: 7,
      weight: 700,
      fill: MUTED,
      spacing: 0.8,
    });
    const vw = w - 112;
    const size = String(v).length * 5.6 > vw ? Math.max(7, vw / (String(v).length * 0.56)) : 10;
    s += text(x + 104, cy + rh / 2 + 3.5, v, {
      size: size.toFixed(1),
      weight: i === 0 ? 700 : 400,
      fill: i === 5 ? ACCENT : INK,
      font: i === 0 ? SANS : MONO,
    });
  });
  s += `<line x1="${x + 98}" x2="${x + 98}" y1="${y}" y2="${y + h}" stroke="${RULE}" stroke-width="0.7"/>`;
  return s;
}

function footerLists(d, x, y, w, h, size) {
  let s = label(x, y + 9, say('sources'), 8);
  let ly = y + 22;
  const line = size + 3;
  const half = y + h * 0.58;
  for (const [i, src] of d.sources.entries()) {
    if (ly > half) {
      s += text(x, ly, say('more_sources', { n: d.sources.length - i }), { size, fill: MUTED });
      ly += line;
      break;
    }
    for (const part of wrap(`[${i + 1}] ${src}`, w, size, true)) {
      s += text(x, ly, part, { size, fill: MUTED, font: MONO });
      ly += line;
    }
  }
  ly += 6;
  s += label(x, ly + 9, say('assumptions'), 8);
  ly += 22;
  // Every assumption in full (QA 59): in more columns, then smaller type, until all fit.
  const room = y + h - ly + 1;
  const gap = 12;
  let best = null;
  for (let fs = size; fs >= 5.5 && !best; fs -= 0.5)
    for (let cols = 1; cols <= 3 && !best; cols++) {
      const cw = (w - gap * (cols - 1)) / cols;
      const parts = d.assumptions.flatMap((a) => wrap(`• ${a}`, cw, fs));
      const perCol = Math.ceil(parts.length / cols);
      if (perCol * (fs + 3) <= room || (fs <= 5.5 && cols === 3))
        best = { fs, cols, cw, parts, perCol };
    }
  best.parts.forEach((part, i) => {
    const col = Math.floor(i / best.perCol);
    const row = i % best.perCol;
    s += text(x + col * (best.cw + gap), ly + row * (best.fs + 3), part, {
      size: best.fs,
      fill: MUTED,
    });
  });
  return s;
}

/** White paper with a double rule and blueprint ticks along the top and bottom edges. */
function frame(W, H) {
  let s = `<rect width="${W}" height="${H}" fill="#fff"/>`;
  s += `<rect x="22" y="22" width="${W - 44}" height="${H - 44}" fill="none" stroke="${INK}" stroke-width="1.6"/>`;
  s += `<rect x="28" y="28" width="${W - 56}" height="${H - 56}" fill="none" stroke="${INK}" stroke-width="0.5"/>`;
  for (let i = 1; i < 8; i++) {
    const tx = 28 + ((W - 56) * i) / 8;
    s += `<line x1="${tx}" x2="${tx}" y1="22" y2="28" stroke="${INK}" stroke-width="0.6"/><line x1="${tx}" x2="${tx}" y1="${H - 28}" y2="${H - 22}" stroke="${INK}" stroke-width="0.6"/>`;
  }
  return s;
}

// ---------- the sheet ----------

/** One printable page as an SVG string. `benchCss` is bench/bench.css (exportDatasheet loads it). */
export function datasheetSvg(
  c,
  { size = 'a4', benchCss = '', date = new Date().toISOString().slice(0, 10) } = {},
) {
  const S = SIZES[size] ?? SIZES.a4;
  const d = sheetData(c);
  const W = S.w;
  const H = S.h;
  const M = 40;
  const inner = W - 2 * M;
  const square = size === 'square';
  let s = '';
  s += frame(W, H);

  // header
  s += label(M, 58, say('brand'), 9);
  s += text(M, square ? 92 : 98, d.name, { size: square ? 26 : 30, weight: 800 });
  s += text(
    M,
    square ? 114 : 124,
    `${d.version} · ${d.engine?.name ?? say('unknown')} · ${say('block.sessions', { n: d.concurrency.toLocaleString('en'), s: d.concurrency === 1 ? '' : 's' })} × ${num(d.contextTokens / 1024)}K`,
    { size: 12.5, fill: MUTED, font: MONO },
  );
  // The stamp's line follows the measurement beside the estimate (QA 60: not "Not measured").
  const stampSub = say(d.cap?.measured ? `stamp_sub_${d.cap.measured.match}` : 'stamp_sub');
  s += stamp(W - M - 190, 44, say('stamp'), stampSub);
  let y = square ? 128 : 142;
  s += `<line x1="${M}" x2="${W - M}" y1="${y}" y2="${y}" stroke="${INK}" stroke-width="1.2"/>`;
  y += 14;

  if (!square) {
    // views
    // Letter is the tightest page; A4's extra height goes to the views, rows and diagram.
    const extra = Math.max(0, H - SIZES.letter.h);
    const viewsH = Math.round(272 + extra * 0.3);
    const rowH = 34 + extra * 0.03;
    const blockH = Math.round(150 + extra * 0.15);
    const featH = Math.round(44 + extra * 0.05);
    const isoW = inner * 0.62;
    const shown = d.count > 1 ? say('one_of', { count: d.count }) : '';
    s += panel(M, y, isoW, viewsH, `${say('view_iso')}${shown ? ` · ${shown}` : ''}`);
    s += isoView(c, d, M + 8, y + 24, isoW - 16, viewsH - 52);
    s += legend(M + 12, y + viewsH - 10);
    if (d.count > 1)
      s += text(M + isoW - 12, y + 44, `× ${d.count}`, {
        size: 30,
        weight: 800,
        anchor: 'end',
        fill: ACCENT,
      });
    const px = M + isoW + 16;
    const pw = inner - isoW - 16;
    s += panel(
      px,
      y,
      pw,
      viewsH,
      say(d.count > 1 ? 'view_plan' : 'view_plan_one', { count: d.count }),
    );
    s += planView(d, px + 10, y + 30, pw - 20, viewsH - 44);
    y += viewsH + 18;
    // specifications
    s += label(M, y + 8, say('specs'));
    s += specTable(d, M, y + 16, inner, 8, 2, rowH);
    y += 16 + 8 * rowH + 18;
    // block diagram
    s += label(M, y + 8, say('blocks'));
    s += blockDiagram(d, M, y + 18, inner, blockH);
    y += 18 + blockH + 18;
    // features
    s += label(M, y + 8, say('features'));
    s += featureRow(d, M, y + 16, inner, featH);
    y += 16 + featH + 18;
    // footer: sources + assumptions, title block
    s += `<line x1="${M}" x2="${W - M}" y1="${y}" y2="${y}" stroke="${INK}" stroke-width="0.8"/>`;
    const tbW = 330;
    s += footerLists(d, M, y + 8, inner - tbW - 20, H - 40 - y - 8, 8);
    s += titleBlock(d, W - M - tbW, y + 10, tbW, Math.min(150, H - 46 - y - 10), date);
  } else {
    // square: iso view and specifications side by side, then block diagram, features, footer
    const isoW = 420;
    const top = y;
    s += panel(
      M,
      y,
      isoW,
      318,
      `${say('view_iso')}${d.count > 1 ? ` · ${say('one_of', { count: d.count })}` : ''}`,
    );
    s += isoView(c, d, M + 6, y + 24, isoW - 12, 262);
    s += legend(M + 10, y + 310);
    if (d.count > 1)
      s += text(M + isoW - 10, y + 44, `× ${d.count}`, {
        size: 26,
        weight: 800,
        anchor: 'end',
        fill: ACCENT,
      });
    s += label(M + isoW + 20, top + 8, say('specs'));
    const keep = new Set([
      'machine',
      'memory',
      'memory_use',
      'bandwidth',
      'engine',
      'concurrency',
      'per_stream',
      'aggregate',
      'power',
      'electricity',
      'price',
    ]);
    const keyed = d.rows.filter((r) => keep.has(r.key));
    s += specTable(
      { ...d, rows: keyed },
      M + isoW + 20,
      top + 16,
      inner - isoW - 20,
      11,
      1,
      27.5,
      true,
    );
    y += 318 + 14;
    s += label(M, y + 8, say('blocks'));
    s += blockDiagram(d, M, y + 16, inner, 150);
    y += 16 + 150 + 16;
    s += label(M, y + 8, say('features'));
    s += featureRow(d, M, y + 16, inner, 44);
    y += 16 + 44 + 16;
    s += `<line x1="${M}" x2="${W - M}" y1="${y}" y2="${y}" stroke="${INK}" stroke-width="0.8"/>`;
    const tbW = 300;
    s += footerLists(d, M, y + 6, inner - tbW - 20, H - 36 - y - 6, 7.5);
    s += titleBlock(d, W - M - tbW, y + 8, tbW, Math.min(130, H - 40 - y - 8), date);
  }

  const title = say('title', { name: d.name });
  const desc = [
    `${d.name}. ${d.version}.`,
    ...d.rows.map((r) => `${r.label}: ${r.value}${r.mark === 'est' ? ' (est.)' : ''}.`),
    d.features.length ? `${say('features')}: ${d.features.map((f) => f.text).join(', ')}.` : '',
    stampSub,
  ]
    .filter(Boolean)
    .join(' ');
  const dims = square
    ? `width="${S.width}" height="${S.height}"`
    : `width="${S.width}" height="${S.height}"`;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" ${dims} role="img" aria-labelledby="ds-title ds-desc" font-family="${esc(SANS)}">` +
    `<title id="ds-title">${esc(title)}</title><desc id="ds-desc">${esc(desc)}</desc>` +
    `<style>${benchCss}${BENCH_LIGHT}</style>` +
    s +
    `</svg>`
  );
}

// ---------- export ----------

let cssCache = null;
/** bench/bench.css, so the figure keeps its own drawing rules (palette swapped for print). */
async function benchCss() {
  cssCache ??= fetch(new URL('./bench/bench.css', import.meta.url))
    .then((r) => (r.ok ? r.text() : ''))
    .then((t) => t.replace(/<\/?style/gi, ''))
    .catch(() => '');
  return cssCache;
}

const slug = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
const fileName = (name, size) => `pickyour-ai-${slug(name)}-${size}.svg`;

function download(svg, name, doc = document) {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  const a = Object.assign(doc.createElement('a'), { href: url, download: name });
  doc.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The print window: `meta` { title, name } heads it and names the downloads. */
function printPage(win, meta, make) {
  const d = { name: meta.name };
  const doc = win.document;
  const ui = (k) => esc(say(`ui.${k}`));
  doc.open();
  doc.write(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
      `<title>${esc(meta.title)}</title><style id="page-size">@page { size: A4 portrait; margin: 0 }</style><style>` +
      `html,body{margin:0;background:#e9ecef;color:${INK};font:14px/1.4 ${SANS}}` +
      `.bar{position:sticky;top:0;z-index:1;display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:10px 14px;background:#fff;border-bottom:1px solid ${RULE}}` +
      `.bar button{font:inherit;padding:8px 14px;border-radius:8px;border:1px solid ${INK};background:#fff;color:${INK};cursor:pointer}` +
      `.bar button.primary{background:${INK};color:#fff}.bar button[aria-pressed="true"]{background:${FAINT};font-weight:700}` +
      `.bar button:focus-visible{outline:3px solid ${ACCENT};outline-offset:2px}.bar .sep{flex:1}.bar .hint{color:${MUTED};font-size:12px}` +
      `.page{box-sizing:border-box;width:min(210mm,100vw - 24px);margin:16px auto;background:#fff;box-shadow:0 4px 24px rgba(0,0,0,.18)}.page svg{display:block;width:100%;height:auto}` +
      `@media print{.bar{display:none}html,body{background:#fff}.page{width:auto;margin:0;box-shadow:none}.page svg{width:100%;height:100vh}}` +
      `</style></head><body><div class="bar" role="toolbar" aria-label="${ui('toolbar')}">` +
      `<button type="button" class="primary" data-do="print">${ui('print')}</button>` +
      `<span role="group" aria-label="${ui('paper')}"><button type="button" data-size="a4" aria-pressed="true">${ui('a4')}</button> <button type="button" data-size="letter" aria-pressed="false">${ui('letter')}</button></span>` +
      `<button type="button" data-do="svg">${ui('svg')}</button><button type="button" data-do="square">${ui('square')}</button>` +
      `<span class="sep"></span><span class="hint">${ui('hint')}</span></div>` +
      `<main class="page" aria-label="${esc(meta.title)}"></main></body></html>`,
  );
  doc.close();
  let size = 'a4';
  const page = doc.querySelector('.page');
  const show = () => {
    page.innerHTML = make(size);
    doc.getElementById('page-size').textContent = `@page { size: ${SIZES[size].page}; margin: 0 }`;
    for (const b of doc.querySelectorAll('[data-size]'))
      b.setAttribute('aria-pressed', String(b.dataset.size === size));
  };
  show();
  doc.querySelector('.bar').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.size) {
      size = b.dataset.size;
      show();
    } else if (b.dataset.do === 'print') win.print();
    else if (b.dataset.do === 'svg') download(make(size), fileName(d.name, size), doc);
    else if (b.dataset.do === 'square') download(make('square'), fileName(d.name, 'square'), doc);
  });
  doc.querySelector('[data-do="print"]').focus();
}

/**
 * Export the build's data sheet. 'svg' downloads one SVG (`size`: a4, letter or square); 'print'
 * opens a window with the sheet, paper-size buttons and print (the browser saves it as PDF).
 * A blocked pop-up falls back to the SVG download. Resolves to what happened: 'window' (the
 * print window opened) or 'download' (a file was saved), for the page's own status line.
 */
export async function exportDatasheet(c, { format = 'svg', size = 'a4' } = {}) {
  if (!c?.model || !c?.hw) throw new Error('A data sheet needs a model and a machine.');
  // Open before any await, while the click still counts as a user gesture.
  const win = format === 'print' ? window.open('', '_blank') : null;
  const css = await benchCss();
  const make = (s) => datasheetSvg(c, { size: s, benchCss: css });
  const d = sheetData(c);
  if (win) {
    printPage(win, { title: say('title', { name: d.name }), name: d.name }, make);
    return 'window';
  }
  download(make(size), fileName(d.name, size));
  return 'download';
}

/** The same from decided values ({ model, hw, ram, count, recipe, engine, ctx, concurrency, … }). */
export function exportBuild(values, options) {
  const clean = Object.fromEntries(
    Object.entries(values ?? {}).filter(([, v]) => v != null && v !== ''),
  );
  return exportDatasheet(makeContext(clean), options);
}

// ---------- one option of another route (an app plan, an API, an endpoint, a rental) ----------
// The same paper, title block and footer as a build's sheet: the route's drawing, the cost at the
// stated use, the privacy line and every fact with its numbered source, checked date and status.
// Nothing is estimated here unless the option says so; unknown stays unknown.

/** One printable page for a candidate (routes contract shape) as an SVG string. */
export function candidateSheetSvg(
  cand,
  { size = 'a4', benchCss = '', routes = {}, date = new Date().toISOString().slice(0, 10) } = {},
) {
  const S = SIZES[size] ?? SIZES.a4;
  const W = S.w;
  const H = S.h;
  const M = 40;
  const inner = W - 2 * M;
  const square = size === 'square';
  const sources = allSources(cand);
  const ref = (list) =>
    list
      .map((s) => sources.findIndex((o) => o.url === s.url) + 1)
      .filter((n) => n > 0)
      .map((n) => `[${n}]`)
      .join('');
  const kind = KIND_WORD[cand.kind] ?? cand.route ?? '';
  let s = frame(W, H);

  // header
  s += label(M, 58, 'PickYour.AI · Option data sheet', 9);
  s += text(M, square ? 92 : 98, cand.title, { size: square ? 26 : 30, weight: 800 });
  s += text(M, square ? 114 : 124, [kind, subtitleOf(cand)].filter(Boolean).join(' · '), {
    size: 12.5,
    fill: MUTED,
    font: MONO,
  });
  s += stamp(W - M - 190, 44, 'SNAPSHOT', 'Check the source before you pay');
  let y = square ? 128 : 142;
  s += `<line x1="${M}" x2="${W - M}" y1="${y}" y2="${y}" stroke="${INK}" stroke-width="1.2"/>`;
  y += 14;

  // the route's drawing and the cost at this use, side by side
  const viewH = square ? 250 : 272;
  const isoW = inner * 0.58;
  s += panel(M, y, isoW, viewH, 'Your setup');
  const scene = {
    ...makeContext(routes.device ? { device: routes.device } : {}),
    route: cand.route,
    shortlist: [cand],
    candidate: cand,
  };
  const scale = Math.min((isoW - 16) / BENCH_W, (viewH - 32) / BENCH_H);
  const bw = BENCH_W * scale;
  const bh = BENCH_H * scale;
  s += `<g class="iso">${staticSvg(scene, { label: `Drawing: ${cand.title}` }).replace(
    '<svg class="iso-svg bench-svg"',
    `<svg x="${(M + 8 + (isoW - 16 - bw) / 2).toFixed(1)}" y="${(y + 24 + (viewH - 32 - bh) / 2).toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" class="iso-svg bench-svg"`,
  )}</g>`;
  const px = M + isoW + 16;
  const pw = inner - isoW - 16;
  s += panel(px, y, pw, viewH, 'Cost at your use');
  const cost = costText(cand.monthlyCost, routes.market);
  let cy = y + 62;
  s += text(px + 12, cy, `${cost.main}${cost.period ?? ''}`, {
    size: 30,
    weight: 800,
    fill: cost.unknown ? MUTED : INK,
  });
  s += text(px + pw - 12, cy, ref(cand.monthlyCost?.sources ?? []), {
    size: 10,
    fill: MUTED,
    anchor: 'end',
    font: MONO,
  });
  cy += 22;
  for (const line of [cost.basis !== cost.sub ? cost.basis : '', cost.sub].filter(Boolean))
    for (const part of wrap(line, pw - 24, 10.5)) {
      s += text(px + 12, cy, part, {
        size: 10.5,
        fill: cost.partial || cost.unknown ? ACCENT : MUTED,
      });
      cy += 14;
    }
  cy += 10;
  const up = upfrontText(cand.upfront);
  s += label(px + 12, cy, 'Upfront', 8);
  cy += 18;
  s += text(px + 12, cy, up.main, { size: 16, weight: 700 });
  s += text(px + pw - 12, cy, ref(cand.upfront?.sources ?? []), {
    size: 10,
    fill: MUTED,
    anchor: 'end',
    font: MONO,
  });
  cy += 16;
  for (const part of wrap(up.sub, pw - 24, 10)) {
    s += text(px + 12, cy, part, { size: 10, fill: MUTED });
    cy += 13;
  }
  // Cost per million output tokens at this use (offers.js economicsFor), when worked out.
  const pm = cand.economics?.perMtok;
  if (pm && cy < y + viewH - 60) {
    const t = perMtokText(pm);
    cy += 8;
    s += label(px + 12, cy, 'Per 1M output tokens', 8);
    cy += 18;
    s += text(px + 12, cy, `${t.main}${t.period ?? ''}`, { size: 14, weight: 700 });
    cy += 15;
    for (const part of wrap(t.sub ?? '', pw - 24, 10).slice(0, 2)) {
      s += text(px + 12, cy, part, { size: 10, fill: MUTED });
      cy += 13;
    }
  }
  const sc = routes.scenario;
  if (sc) {
    cy += 8;
    s += label(px + 12, cy, 'The use it is priced at', 8);
    cy += 16;
    const words = [
      sc.seats && `${sc.seats} seat${sc.seats === 1 ? '' : 's'}`,
      sc.messagesPerDay && `${sc.messagesPerDay} messages a day`,
      sc.requestsPerDay && `${sc.requestsPerDay} requests a day`,
      sc.inputTokens && `${sc.inputTokens} input tokens each`,
      sc.outputTokens && `${sc.outputTokens} output tokens each`,
      sc.hoursPerMonth && `${sc.hoursPerMonth} h a month`,
    ]
      .filter(Boolean)
      .join(' · ');
    for (const part of wrap(words || 'not stated', pw - 24, 10)) {
      if (cy > y + viewH - 8) break;
      s += text(px + 12, cy, part, { size: 10, fill: MUTED });
      cy += 13;
    }
  }
  y += viewH + 18;

  // where your data goes
  const p = cand.privacy;
  s += label(M, y + 8, 'Where your data goes');
  y += 18;
  const privLines = [privacyText(p, cand), ...(p?.summary ? privacyLines(p) : [])];
  const privRef = ref(privacySources(p));
  for (const [i, line] of privLines.entries())
    for (const part of wrap(`${line}${i === 0 && privRef ? `  ${privRef}` : ''}`, inner, 12)) {
      s += text(M, y + 12, part, { size: 12, weight: i === 0 ? 600 : 400, fill: i ? MUTED : INK });
      y += 17;
    }
  y += 14;

  // facts: label, value, status, source reference and checked date
  s += label(M, y + 8, 'Facts');
  y += 18;
  const facts = cand.facts ?? [];
  const rowH = square ? 22 : 26;
  const footTop = H - (square ? 250 : 300);
  s += `<line x1="${M}" x2="${W - M}" y1="${y}" y2="${y}" stroke="${RULE}" stroke-width="0.7"/>`;
  for (const [i, f] of facts.entries()) {
    if (y + rowH > footTop - 10) {
      s += text(M, y + 16, `${facts.length - i} more facts on screen`, { size: 10, fill: MUTED });
      y += rowH;
      break;
    }
    const v = factValue(f);
    const r = ref(factSources(f));
    s += text(M + 4, y + rowH / 2 + 4, labelOf(f), { size: 10.5, weight: 600, fill: MUTED });
    s += text(M + 170, y + rowH / 2 + 4, wrap(v ?? 'unknown', inner * 0.5, 11)[0], {
      size: 11,
      weight: v == null ? 400 : 600,
      fill: v == null ? MUTED : INK,
      font: MONO,
    });
    s += text(M + inner * 0.74, y + rowH / 2 + 4, statusWord(f.status).split(' (')[0], {
      size: 9.5,
      fill: f.status === 'inferred' ? ACCENT : MUTED,
    });
    s += text(W - M - 4, y + rowH / 2 + 4, r || 'no source', {
      size: 9.5,
      fill: MUTED,
      anchor: 'end',
      font: MONO,
    });
    y += rowH;
    s += `<line x1="${M}" x2="${W - M}" y1="${y}" y2="${y}" stroke="${FAINT}" stroke-width="0.7"/>`;
  }

  // footer: numbered sources with their dates and status, and the title block
  // The footer follows the facts (a short list leaves no hole), never lower than its own room.
  y = Math.min(footTop, y + 28);
  s += `<line x1="${M}" x2="${W - M}" y1="${y}" y2="${y}" stroke="${INK}" stroke-width="0.8"/>`;
  const tbW = square ? 300 : 330;
  const listW = inner - tbW - 20;
  s += label(M, y + 17, say('sources'), 8);
  let ly = y + 32;
  const size8 = square ? 7.5 : 8;
  for (const [i, src] of sources.entries()) {
    const line = `[${i + 1}] ${src.url} · checked ${src.checked ?? 'unknown'} · ${statusWord(src.status).split(' (')[0].toLowerCase()}`;
    for (const part of wrap(line, listW, size8, true)) {
      if (ly > H - 46) break;
      s += text(M, ly, part, { size: size8, fill: MUTED, font: MONO });
      ly += size8 + 3;
    }
  }
  if (!sources.length)
    s += text(M, ly, 'No sources: every figure here is unknown.', { size: 9, fill: MUTED });
  const checked = sources
    .map((x) => x.checked)
    .filter(Boolean)
    .sort()
    .at(-1);
  const cells = [
    ['Option', cand.title],
    ['Kind', kind],
    ['Operator', cand.vendor ?? subtitleOf(cand) ?? 'unknown'],
    ['Links', cand.start?.url ? 'official site, no affiliate' : 'none'],
    ['Date', date],
    ['Sources checked', checked ?? 'unknown'],
  ];
  const tbH = Math.min(150, H - 46 - y - 10);
  const rh = tbH / cells.length;
  const tx = W - M - tbW;
  const ty = y + 10;
  s += `<rect x="${tx}" y="${ty}" width="${tbW}" height="${tbH}" fill="#fff" stroke="${INK}" stroke-width="1.2"/>`;
  cells.forEach(([k, v], i) => {
    const yy = ty + i * rh;
    if (i)
      s += `<line x1="${tx}" x2="${tx + tbW}" y1="${yy}" y2="${yy}" stroke="${RULE}" stroke-width="0.7"/>`;
    s += text(tx + 8, yy + rh / 2 + 3, k.toUpperCase(), {
      size: 7,
      weight: 700,
      fill: MUTED,
      spacing: 0.8,
    });
    s += text(tx + 112, yy + rh / 2 + 3.5, wrap(v, tbW - 120, 10)[0], {
      size: 10,
      weight: i === 0 ? 700 : 400,
      font: i === 0 ? SANS : MONO,
    });
  });
  s += `<line x1="${tx + 104}" x2="${tx + 104}" y1="${ty}" y2="${ty + tbH}" stroke="${RULE}" stroke-width="0.7"/>`;

  const title = `Data sheet: ${cand.title}`;
  const desc = [
    `${cand.title}. ${kind}.`,
    `Cost at your use: ${cost.main}${cost.period ?? ''}${cost.sub ? `, ${cost.sub}` : ''}.`,
    `Upfront: ${up.main}.`,
    `Where your data goes: ${privacyText(p, cand)}.`,
    ...facts.map((f) => `${labelOf(f)}: ${factValue(f) ?? 'unknown'} (${statusWord(f.status)}).`),
  ].join(' ');
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${S.width}" height="${S.height}" role="img" aria-labelledby="ds-title ds-desc" font-family="${esc(SANS)}">` +
    `<title id="ds-title">${esc(title)}</title><desc id="ds-desc">${esc(desc)}</desc>` +
    `<style>${benchCss}${BENCH_LIGHT}</style>` +
    s +
    `</svg>`
  );
}

/**
 * Export a candidate's data sheet: 'print' opens the print window (paper sizes, SVG download),
 * 'svg' downloads it. `routes` carries { market, scenario, device } for the cost basis and drawing.
 */
export async function exportCandidate(cand, { format = 'svg', size = 'a4', routes = {} } = {}) {
  const win = format === 'print' ? window.open('', '_blank') : null;
  const css = await benchCss();
  const make = (s) => candidateSheetSvg(cand, { size: s, benchCss: css, routes });
  const meta = { title: `Data sheet: ${cand.title}`, name: cand.title };
  if (win) {
    printPage(win, meta, make);
    return 'window';
  }
  download(make(size), fileName(meta.name, size));
  return 'download';
}

// ---------- decision and evidence request (teams, regulated data, on-prem, hybrid) ----------
// A printable HTML page for a security, privacy or procurement reviewer: the option, what its
// vendor states (with sources and check dates), the evidence still missing and the questions to
// ask. Its header says it is not an approval; the reviewer's own decision has blank fields. It
// never carries records: only the kind of data is named.

const DAY = (d) => d ?? 'unknown';

/**
 * The request as one HTML document string (pure). `input`: { candidate, evidence: { met, missing,
 * checklist }, routes } as the rail and compare hold them.
 */
export function evidenceRequestHtml(
  { candidate: cand = null, evidence = {}, routes = {} } = {},
  { date = new Date().toISOString().slice(0, 10) } = {},
) {
  const met = evidence.met ?? [];
  // An agreement the vendor offers is a statement (met) and a signature to collect, never missing.
  const toSign = evidence.toSign?.length ? evidence.toSign : met.filter((x) => x.toSign);
  const signs = new Set(toSign.map((x) => x.req));
  const missing = (evidence.missing ?? []).filter(
    (x) => x.outcome !== 'to_sign' && x.why !== 'signature' && !signs.has(x.req),
  );
  const checklist = evidence.checklist ?? [];
  const sources = [];
  const ref = (list) =>
    list
      .filter((s) => s?.url)
      .map((s) => {
        let i = sources.findIndex((o) => o.url === s.url);
        if (i < 0) i = sources.push(s) - 1;
        return `<a href="#src-${i + 1}" aria-label="Source ${i + 1}">[${i + 1}]</a>`;
      })
      .join(' ') || '<span class="u">no source</span>';
  const who = cand?.title ?? 'Your setup';
  const kind = cand ? (KIND_WORD[cand.kind] ?? ROUTE_WORD[cand.route] ?? '') : '';
  const reqs = wantedRequirements(routes).map(reqWord);
  const sc = routes.scenario ?? {};
  const cost = cand ? costText(cand.monthlyCost, routes.market) : null;
  const lic = licenseText(cand?.license ?? routes.license);
  const fac = facilityText(routes.facility);
  const load = routes.load ?? null;
  const legs = routes.legs ?? [];
  const meta = [
    ['Prepared', date],
    [
      'Option',
      cand
        ? `${who}${kind ? ` (${kind})` : ''}${cand.vendor ? `, ${cand.vendor}` : ''}`
        : 'not chosen yet',
    ],
    ['Kind of data', dataClassWord(routes.dataClass)],
    ['Must have', reqs.length ? reqs.join('; ') : 'not stated'],
    [
      'Use',
      [
        sc.seats != null && `${sc.seats} seats (accounts)`,
        sc.peakConcurrency != null && `${sc.peakConcurrency} at the same moment at peak`,
      ]
        .filter(Boolean)
        .join('; ') || 'not stated',
    ],
  ];
  // Each row: label, plain text (escaped when written) and our own reference links (HTML).
  if (cost)
    meta.push([
      'Cost at this use',
      `${cost.main}${cost.period ?? ''}${cost.sub ? ` (${cost.sub})` : ''}`,
      ref(costSources(cand.monthlyCost)),
    ]);
  if (lic) meta.push(['License', `${lic.formula} = ${lic.main}${lic.period}`, ref(lic.sources)]);
  if (load?.vendorRun) {
    // A service someone else runs: its capacity is the vendor's; no nodes to count here.
    meta.push([
      'Peak load',
      `${load.peakStreams} at the same moment; the vendor runs the capacity (not published), so ask about rate limits at that peak`,
    ]);
  } else if (load) {
    const a = loadCaseText(load.atTarget);
    const b = loadCaseText(load.withNodeDown);
    meta.push(['At target', `${a.main}; ${a.verdict}${a.sub ? `; ${a.sub}` : ''}`]);
    meta.push(['With one node down', `${b.main}; ${b.verdict}${b.sub ? `; ${b.sub}` : ''}`]);
  }
  if (fac)
    meta.push([
      'Facility power',
      `${fac.main}${fac.period}: ${fac.formula}; ${fac.tariff}${fac.sub ? `; ${fac.sub}` : ''}. ${fac.colo}${fac.coloRef ? `; ${fac.coloRef}` : ''}`,
      ref([...fac.sources, ...fac.refSources]),
    ]);
  for (const leg of legs)
    meta.push([
      `Leg: ${shareText(leg.share)}`,
      `${dataClassWord(leg.dataClass)} to ${leg.candidate?.title ?? 'an option not chosen yet'}; no fallback to another leg`,
    ]);
  const metaRows = meta
    .map(
      ([k, v, refs]) =>
        `<tr><th scope="row">${esc(k)}</th><td>${esc(v)}${refs ? ` ${refs}` : ''}</td></tr>`,
    )
    .join('');
  const outcomeWord = (x) => (x.outcome === 'no' ? 'Not offered' : 'Not confirmed');
  const missingRows = missing
    .map(
      (x) =>
        `<tr><th scope="row">${esc(x.label ?? reqWord(x.req))}</th><td><span aria-hidden="true">${x.outcome === 'no' ? '✗' : '?'} </span>${esc(outcomeWord(x))}</td>` +
        `<td>${esc(x.why ?? 'No published statement found.')}</td><td>${ref(evidenceSources(x))}</td><td class="d">${esc(DAY(x.checked))}</td></tr>`,
    )
    .join('');
  const metRows = met
    .map(
      (x) =>
        `<tr><th scope="row">${esc(x.label ?? reqWord(x.req))}</th><td><span aria-hidden="true">✓ </span>Vendor states: ${esc(factValue(x) ?? 'yes')}${x.note ? ` <span class="u">(${esc(x.note)})</span>` : ''}</td>` +
        `<td>${ref(evidenceSources(x))}</td><td class="d">${esc(DAY(x.checked))}</td></tr>`,
    )
    .join('');
  const signRows = toSign
    .map(
      (x) =>
        `<li><span aria-hidden="true">✎ </span>${esc(x.label ?? reqWord(x.req))} ${ref(evidenceSources(x))}</li>`,
    )
    .join('');
  const questions = checklist
    .map(
      (q) =>
        `<li><p class="q">${esc(q.question)}</p>${q.why ? `<p class="u">Why: ${esc(q.why)}</p>` : ''}<p class="u">Source: ${ref(evidenceSources({ ...q, label: 'Why ask this' }))}</p>` +
        `<p class="ans">Answer and evidence received: <span class="line"></span></p></li>`,
    )
    .join('');
  if (cand) allSources(cand).forEach((s) => ref([s]));
  const srcList = sources
    .map(
      (s, i) =>
        `<li id="src-${i + 1}"><a href="${esc(s.url)}">${esc(s.url)}</a> · checked ${esc(DAY(s.checked))} · ${esc(statusWord(s.status).split(' (')[0].toLowerCase())}${s.label ? ` · ${esc(s.label)}` : ''}</li>`,
    )
    .join('');
  const title = `Decision and evidence request: ${who}`;
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<title>${esc(title)}</title><style>` +
    `@page{size:A4;margin:16mm}html{background:#e9ecef}body{box-sizing:border-box;max-width:210mm;margin:16px auto;padding:18mm 16mm;background:#fff;color:${INK};font:13px/1.45 ${SANS};box-shadow:0 4px 24px rgba(0,0,0,.18)}` +
    `.bar{position:sticky;top:0;display:flex;gap:8px;margin:-18mm -16mm 12mm;padding:10px 14px;background:#fff;border-bottom:1px solid ${RULE}}` +
    `.bar button{font:inherit;padding:8px 14px;border-radius:8px;border:1px solid ${INK};background:#fff;color:${INK};cursor:pointer}.bar button.primary{background:${INK};color:#fff}` +
    `.bar button:focus-visible,a:focus-visible{outline:3px solid ${ACCENT};outline-offset:2px}` +
    `.kicker{margin:0;color:${MUTED};font:700 11px/1.2 ${MONO};letter-spacing:.08em;text-transform:uppercase}h1{margin:4px 0 10px;font-size:26px;line-height:1.15}` +
    `h2{margin:22px 0 8px;padding-top:8px;border-top:1.5px solid ${INK};font-size:15px}` +
    `.notice{margin:0 0 14px;padding:10px 12px;border:2px solid ${ACCENT};border-radius:6px}.notice strong{color:${ACCENT};font-size:14px}` +
    `table{width:100%;border-collapse:collapse;font-size:12px}th,td{padding:5px 6px;border-bottom:1px solid ${FAINT};text-align:left;vertical-align:top}thead th{border-bottom:1px solid ${RULE};color:${MUTED};font-size:10.5px;letter-spacing:.06em;text-transform:uppercase}` +
    `tbody th{width:28%;font-weight:600}.meta th{width:22%;color:${MUTED};font-weight:600}.u{color:${MUTED}}a{color:${INK}}.d{white-space:nowrap}` +
    `ol{padding-left:22px}li{margin:0 0 10px}.q{margin:0;font-weight:600}li p{margin:2px 0}.ans{display:flex;gap:6px;color:${MUTED}}.line{flex:1;border-bottom:1px solid ${RULE}}` +
    `.src{font:10.5px/1.5 ${MONO};color:${MUTED};word-break:break-all}.src li{margin:0 0 3px}` +
    `@media (max-width:640px){body{margin:0;padding:16px;box-shadow:none}.bar{margin:-16px -16px 16px}h1{font-size:22px}th,td{padding:4px 3px}tbody th{width:auto}}` +
    `.sign td{height:28px}.sign th{width:34%}` +
    `@media print{html{background:#fff}body{margin:0;padding:0;max-width:none;box-shadow:none}.bar{display:none}h2{break-after:avoid}tr,li{break-inside:avoid}}` +
    `</style></head><body>` +
    `<div class="bar" role="toolbar" aria-label="Page tools"><button type="button" class="primary" data-do="print">Print or save as PDF</button><button type="button" data-do="html">Download HTML</button></div>` +
    `<main><header><p class="kicker">PickYour.AI · Decision and evidence request</p><h1>${esc(who)}</h1>` +
    `<p class="notice" role="note"><strong>Not an approval.</strong> This page lists what the vendor states, the evidence still missing and the questions to ask. It does not approve, certify or clear this option for any data or deployment; your organisation’s reviewer decides. Do not attach records to this request: it names only the kind of data.</p></header>` +
    `<section aria-labelledby="h-what"><h2 id="h-what">What is being decided</h2><table class="meta"><tbody>${metaRows}</tbody></table></section>` +
    `<section aria-labelledby="h-missing"><h2 id="h-missing">Missing evidence (${missing.length})</h2>` +
    (missing.length
      ? `<table><thead><tr><th scope="col">Requirement</th><th scope="col">Status</th><th scope="col">Why</th><th scope="col">Where we looked</th><th scope="col">Checked</th></tr></thead><tbody>${missingRows}</tbody></table>`
      : `<p class="u">Nothing missing among the stated requirements. That is not an approval: the questions below still apply.</p>`) +
    `</section>` +
    (toSign.length
      ? `<section aria-labelledby="h-sign"><h2 id="h-sign">Agreements to sign (${toSign.length})</h2>` +
        `<p class="u">The vendor states these are offered. They become evidence once your organisation has signed them; keep the signed copy.</p>` +
        `<ul>${signRows}</ul></section>`
      : '') +
    `<section aria-labelledby="h-met"><h2 id="h-met">What the vendor states (${met.length})</h2>` +
    (met.length
      ? `<table><thead><tr><th scope="col">Requirement</th><th scope="col">Statement</th><th scope="col">Source</th><th scope="col">Checked</th></tr></thead><tbody>${metRows}</tbody></table>`
      : `<p class="u">No requirement is stated by the vendor yet.</p>`) +
    `<p class="u">Vendor statements are not independently checked. A signed agreement or configuration in your own account is the evidence that counts.</p></section>` +
    `<section aria-labelledby="h-q"><h2 id="h-q">Questions to ask (${checklist.length})</h2>` +
    (questions ? `<ol>${questions}</ol>` : `<p class="u">No checklist for this kind of data.</p>`) +
    `</section>` +
    `<section aria-labelledby="h-rev"><h2 id="h-rev">For your reviewer</h2><table class="sign"><tbody>` +
    `<tr><th scope="row">Reviewed by</th><td></td></tr><tr><th scope="row">Date</th><td></td></tr><tr><th scope="row">Decision and conditions (your organisation’s)</th><td></td></tr>` +
    `</tbody></table></section>` +
    `<section aria-labelledby="h-src"><h2 id="h-src">Sources</h2>` +
    (srcList ? `<ol class="src">${srcList}</ol>` : `<p class="u">No sources.</p>`) +
    `</section></main></body></html>`
  );
}

/**
 * Open the decision and evidence request in a new window ('print', with print and download
 * buttons), or download it as an HTML file ('html'; also the fallback when pop-ups are blocked).
 * Resolves to 'window' or 'download', like the data sheet exports.
 */
export async function exportEvidence(input, { format = 'print' } = {}) {
  const html = evidenceRequestHtml(input);
  const name = `pickyour-ai-evidence-request-${slug(input?.candidate?.title ?? 'setup')}.html`;
  const save = (doc = document) => {
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    const a = Object.assign(doc.createElement('a'), { href: url, download: name });
    doc.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  const win = format === 'print' ? window.open('', '_blank') : null;
  if (!win) {
    save();
    return 'download';
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.document.querySelector('.bar').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b?.dataset.do === 'print') win.print();
    else if (b?.dataset.do === 'html') save(win.document);
  });
  win.document.querySelector('[data-do="print"]').focus();
  return 'window';
}
