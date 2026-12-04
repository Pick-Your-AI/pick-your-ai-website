// Speedometer for the build figure: estimated decode speed per stream (needle, log scale),
// aggregate speed at the chosen concurrency (outer ring) and memory use (bar), from one
// capacityOf() result (capacity.js). Every number is an estimate and says so ("est.").
// Unknown speed shows a dashed "?" dial, never a guess. Shared formatters and the speed bands
// are exported for the capacity map (capacity-map.js).
import catalog from './catalog.json' with { type: 'json' };
import { phrases } from './domain.js';

const A = catalog.assumptions;
const NS = 'http://www.w3.org/2000/svg';
const still = matchMedia('(prefers-reduced-motion: reduce)');
/** A no-break space: a figure stays with its unit ("13.3 tok/s", "32K × 1") when a caption wraps. */
export const NB = '\u00a0';

/**
 * With several models on the machine (or users stated), the model in view as the load model sees
 * it (load.js): the headline speed (one conversation at its start, as everywhere), its per-user
 * speed at busy times (the percentile, labelled beside it), the whole machine's memory, and what
 * limits it, as the fields of a capacityOf() result, with a label naming the workload. null when
 * the build has no mix or the model in view is not ready. The speedometer and the comparison both
 * read it, so they show the same workload.
 */
export function mixGauge(c) {
  const d = c.deployments?.find((m) => m.focused);
  if (!c.mix || !d?.ready) return null;
  const m = c.mix.machine;
  const fits = c.mixFit === 'yes' || c.mixFit === 'swap';
  const reason =
    c.mixFit === 'invalid'
      ? phrases.say('members.fit.invalid', c)
      : fits
        ? null
        : (c.mix.reason ?? null);
  const label = [
    d.name,
    `${d.users}${NB}×${NB}${d.profile?.label ?? ''}`.trim(),
    d.status === 'swapped' ? 'swapped out' : null,
  ]
    .filter(Boolean)
    .join(`${NB}· `);
  const full = d.chosen?.tpsFull ?? null;
  return {
    result: {
      fits,
      reasonCode:
        c.mixFit === 'no'
          ? 'too_big'
          : fits
            ? null
            : c.mixUnknown === 'kv'
              ? 'kv_unknown'
              : 'speed_unknown',
      reason,
      perStreamTps: fits ? (d.startTps ?? null) : null,
      // Each user's speed at busy times (load.js percentile): labelled, never the headline.
      busyTps: fits ? (d.tps ?? null) : null,
      percentile: c.mix.percentile ?? null,
      // Busy streams at that percentile and all of them together (load.js).
      busyStreams: d.result?.streams?.pq ?? null,
      users: d.users ?? null,
      aggregateTps: fits ? (d.result?.aggregateTps ?? null) : null,
      // The rate given at least one active stream: what an idle percentile's zero hides.
      aggregateTpsBusy: fits ? (d.result?.aggregateTpsBusy ?? null) : null,
      speed:
        fits && full != null && d.contextTokens != null
          ? { full, fullTokens: d.contextTokens }
          : null,
      measured: fits ? (d.chosen?.measured ?? null) : null,
      memory: m
        ? {
            capacityGb: m.poolGb,
            poolGb: m.poolGb,
            usedGb: m.memoryGb.pq,
            weightsGb: c.mixMemory?.weightsGb ?? null,
            overheadGb: c.mixMemory?.overheadGb ?? null,
          }
        : null,
      bound: ['bandwidth', 'compute'].includes(d.result?.binding) ? d.result.binding : null,
      powerW: m?.powerW ?? null,
      electricityUsdPerHour: m?.electricityUsdPerHour ?? null,
      machines: m?.machines ?? 1,
    },
    label,
  };
}

// ---------- shared: bands and number formats ----------

// Failures that mean "we don't know" rather than "it doesn't fit" (capacity.js reasonCode).
const UNKNOWN_CODES = new Set([
  'kv_unknown',
  'speed_unknown',
  'ram_unknown',
  'unknown_model',
  'unknown_hardware',
  'unknown_engine',
  'unknown_recipe',
]);
const MEMORY_CODES = new Set(['too_big', 'no_offload', 'concurrency']);

/** Speed band of one estimate: 'none' (does not fit), 'unknown', 'slow', 'usable', 'fast'. */
export function bandOf(r) {
  if (!r) return 'unknown';
  if (!r.fits) return UNKNOWN_CODES.has(r.reasonCode) ? 'unknown' : 'none';
  const t = r.perStreamTps;
  if (t == null) return 'unknown';
  if (t >= A.fastTps) return 'fast';
  return t >= A.minUsableTps ? 'usable' : 'slow';
}

export const BAND_LABEL = {
  fast: 'fast',
  usable: 'usable',
  slow: 'slow',
  none: "doesn't fit",
  unknown: 'unknown',
};

export function fmtTps(v) {
  if (v == null || !Number.isFinite(v)) return '?';
  if (v < 10) return v.toFixed(1);
  if (v < 1000) return String(Math.round(v));
  if (v < 1e6) return `${(v / 1000).toFixed(v < 1e4 ? 1 : 0)}K`;
  return `${(v / 1e6).toFixed(1)}M`;
}
/** A measured row as one plain line: "measured 54.7 tok/s with Q4_K_M (source, date)". */
export function measuredText(mz) {
  const near = measuredNear(mz);
  return `measured ${fmtMeasured(mz.tps)}${NB}tok/s${near ? ` ${near}` : ''} (${mz.sourceName}${mz.by ? ` ${mz.by}` : ''}${mz.date ? `, ${mz.date}` : ''})`;
}

const escHtml = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
  );
/** A measured speed as printed: one decimal below 100 ("54.7"), whole numbers above. */
export const fmtMeasured = (v) => (v < 100 ? (Math.round(v * 10) / 10).toString() : fmtTps(v));
/** What differs between a near measured row and the build (measured.js `differs`). */
export function measuredNear(mz) {
  const d = new Set(mz.differs ?? []);
  const parts = [
    d.has('version') && mz.quant ? `with ${mz.quant}` : null,
    d.has('engine') && mz.engineName ? `on ${mz.engineName}` : null,
    d.has('depth') ? `at ${fmtTokens(mz.kvTokens)} cached` : null,
    // The run's machine is a sibling configuration (another GPU core count or memory size).
    d.has('machine') && mz.machineLabel
      ? `on the ${mz.machineLabel.replace(/(\d) (?=GB\b)/g, `$1${NB}`)}`
      : null,
    d.has('split') ? 'with a different GPU split' : null,
    d.has('splitUnrecorded') ? 'with an unrecorded GPU split' : null,
  ].filter(Boolean);
  // A near row always says what differs, even when the named part has no wording of its own.
  if (!parts.length && (mz.match === 'near' || d.size)) parts.push('on a slightly different setup');
  return parts.join(' ');
}
/** One-line HTML for a measured row: value, what differs, and the source as a link with date. */
export function measuredHtml(mz) {
  const near = measuredNear(mz);
  const who = `${mz.sourceName}${mz.by ? ` ${mz.by}` : ''}`;
  return (
    `<span class="meas-k">◆ measured</span> <b>${fmtMeasured(mz.tps)}</b>&nbsp;tok/s` +
    (near ? ` <span class="meas-near">${escHtml(near)}</span>` : '') +
    `&nbsp;· <a href="${escHtml(mz.url)}" target="_blank" rel="noopener noreferrer" aria-label="${escHtml(`${who}, measured run${mz.date ? ` of ${mz.date}` : ''}, opens in a new tab`)}">${escHtml(who)}</a>` +
    (mz.date ? `, <span class="meas-date">${escHtml(mz.date)}</span>` : '')
  );
}
/** The same as words, for screen readers and narration-free summaries. */
export function measuredWords(mz) {
  const near = measuredNear(mz);
  return `measured ${fmtMeasured(mz.tps)} tokens per second${near ? ` ${near}` : ''} (${mz.sourceName}${mz.date ? `, ${mz.date}` : ''})`;
}

/** Seconds as said for a first token: "90 ms", "1.4 s". */
const fmtSeconds = (s) =>
  s < 1 ? `${Math.round(s * 1000)}${NB}ms` : `${Math.round(s * 10) / 10}${NB}s`;
/**
 * Time to first token (context `ttft`: an estimate for the stated prompt, and a public run's where
 * one exists) as a short line and a sentence, or null when neither is known.
 */
export function ttftText(t) {
  if (!t || (t.seconds == null && t.measuredSeconds == null)) return null;
  const prompt = (n) => (n ? ` for a ${Math.round(n).toLocaleString('en')}-token prompt` : '');
  const est = t.seconds != null ? `~${fmtSeconds(t.seconds)}` : null;
  const meas = t.measuredSeconds != null ? `${fmtSeconds(t.measuredSeconds)} measured` : null;
  return {
    short: `first token ${[est, meas].filter(Boolean).join(' · ')}`,
    long: [
      est && `first token in about ${fmtSeconds(t.seconds)}${prompt(t.promptTokens)} (estimate)`,
      meas &&
        `first token measured at ${fmtSeconds(t.measuredSeconds)}${prompt(t.measuredPromptTokens)}`,
    ]
      .filter(Boolean)
      .join(', '),
  };
}

export function fmtGb(v) {
  if (v == null || !Number.isFinite(v)) return '?';
  return v < 10 ? v.toFixed(1) : String(Math.round(v));
}
/**
 * What a build needs in memory, as said beside the reason ("15.3 GB"): weights, engine overhead
 * and the sessions' cache, also where it does not fit (a placement's usedGb stops at what is
 * available, QA 54). A mix carries no cache split: its stated use (plus any spill) stands.
 */
export function neededText(m) {
  if (!m) return null;
  const need =
    m.weightsGb != null && m.overheadGb != null && m.kvGb != null
      ? m.weightsGb + m.overheadGb + m.kvGb
      : m.usedGb != null
        ? m.usedGb + (m.offloadedGb ?? 0)
        : null;
  return need != null && Number.isFinite(need)
    ? `${m.lowerBound ? `at${NB}least${NB}` : ''}${Math.round(need * 10) / 10}${NB}GB`
    : null;
}
/** The memory a model may use, said beside a need: "16 GB", or "12 of 16 GB usable". */
export function roomText(m) {
  const cap = m?.capacityGb;
  if (!(cap > 0)) return null;
  return m.poolGb != null && m.poolGb < cap
    ? `${fmtGb(m.poolGb)} of ${fmtGb(cap)}${NB}GB usable`
    : `${fmtGb(cap)}${NB}GB`;
}

export function fmtTokens(t) {
  if (t >= 1048576 && t % 1048576 === 0) return `${t / 1048576}M`;
  if (t >= 1024 && t % 1024 === 0) return `${t / 1024}K`;
  return t >= 1000 ? `${Math.round(t / 1000)}K` : String(t);
}

export function fmtUsd(v, digits = 2) {
  if (v == null || !Number.isFinite(v)) return null;
  return v < 0.01 ? `$${v.toFixed(3)}` : `$${v.toFixed(digits)}`;
}

export const BOUND_LABEL = {
  bandwidth: 'memory bandwidth',
  compute: 'compute',
  engine: 'engine limit',
  memory: 'memory',
  host: 'system RAM bandwidth',
  link: 'GPU links (PCIe or NVLink)',
};

// ---------- dial geometry ----------

const CX = 110;
const CY = 92;
const R = 70; // tick arc
const RING = 84; // aggregate ring
const START = 150; // degrees, SVG convention (0 = right, clockwise)
const SWEEP = 240;
const DECADES = 3; // needle: 1 … 1,000 tok/s
const RING_DECADES = 5; // ring: 1 … 100K tok/s

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const fracOf = (v, decades) => (v > 0 ? clamp01(Math.log10(v) / decades) : 0);
const angleOf = (f) => START + SWEEP * f;
const rad = (deg) => (deg * Math.PI) / 180;
const pt = (deg, r) => [CX + r * Math.cos(rad(deg)), CY + r * Math.sin(rad(deg))];
const n2 = (x) => Math.round(x * 100) / 100;
/** A small diamond just outside the tick arc at dial fraction `f` (the measured speed). */
function diamondAt(f) {
  const [x, y] = pt(angleOf(f), R + 7);
  const s = 3.6;
  return `M${n2(x)} ${n2(y - s)}L${n2(x + s)} ${n2(y)}L${n2(x)} ${n2(y + s)}L${n2(x - s)} ${n2(y)}Z`;
}

function arc(f0, f1, r) {
  const a0 = angleOf(f0);
  const a1 = angleOf(Math.max(f0 + 1e-4, f1));
  const [x0, y0] = pt(a0, r);
  const [x1, y1] = pt(a1, r);
  return `M${n2(x0)} ${n2(y0)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${n2(x1)} ${n2(y1)}`;
}

function el(name, attrs = {}, parent) {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.append(e);
  return e;
}

/** Static parts of the dial: track, ticks, labels, min-usable marker. */
function drawFace(svg) {
  el('path', { class: 'spd-track', d: arc(0, 1, R) }, svg);
  el('path', { class: 'spd-ring-track', d: arc(0, 1, RING) }, svg);
  const ticks = el('g', { class: 'spd-ticks' }, svg);
  for (let d = 0; d < DECADES; d++) {
    for (let m = 1; m <= 9; m++) {
      const v = m * 10 ** d;
      const major = m === 1 || m === 3;
      const a = angleOf(fracOf(v, DECADES));
      const [x0, y0] = pt(a, R - (major ? 8 : 4));
      const [x1, y1] = pt(a, R);
      el(
        'line',
        { x1: n2(x0), y1: n2(y0), x2: n2(x1), y2: n2(y1), class: major ? 'is-major' : '' },
        ticks,
      );
      if (major) label(ticks, a, v);
    }
  }
  const aEnd = angleOf(1);
  const [ex0, ey0] = pt(aEnd, R - 8);
  const [ex1, ey1] = pt(aEnd, R);
  el('line', { x1: n2(ex0), y1: n2(ey0), x2: n2(ex1), y2: n2(ey1), class: 'is-major' }, ticks);
  label(ticks, aEnd, 1000);

  // Below the minimum usable speed: a dashed warning band and a marked tick.
  const fMin = fracOf(A.minUsableTps, DECADES);
  el('path', { class: 'spd-slow', d: arc(0, fMin, R + 4) }, svg);
  const aMin = angleOf(fMin);
  const [mx0, my0] = pt(aMin, R + 1);
  const [mx1, my1] = pt(aMin, RING + 5);
  el('line', { class: 'spd-min', x1: n2(mx0), y1: n2(my0), x2: n2(mx1), y2: n2(my1) }, svg);
  const [tx, ty] = pt(aMin, RING + 9);
  const t = el('text', { class: 'spd-min-label', x: n2(tx), y: n2(ty), 'text-anchor': 'end' }, svg);
  t.textContent = 'min';
}

function label(g, a, v) {
  const [x, y] = pt(a, R - 15);
  const t = el('text', { x: n2(x), y: n2(y + 3), 'text-anchor': 'middle' }, g);
  t.textContent = v >= 1000 ? '1K' : String(v);
}

function needleShape(g) {
  // Drawn pointing right (0°) and rotated about the hub.
  el(
    'polygon',
    {
      class: 'spd-needle',
      points: `${CX - 10},${CY - 1.6} ${CX + R - 6},${CY} ${CX - 10},${CY + 1.6}`,
    },
    g,
  );
  el('circle', { class: 'spd-hub', cx: CX, cy: CY, r: 4.5 }, g);
}

// ---------- spring ----------

/** Lightly under-damped spring per channel; settles in ~0.6 s. Off under reduced motion. */
function springs(apply) {
  const s = new Map();
  let raf = 0;
  let last = 0;
  function frame(now) {
    // A frame's time stamp may precede the moment the spring was set: never step backwards.
    const step = (now - last) / 1000;
    const dt = step > 0 ? Math.min(0.032, step) : 0.016;
    last = now;
    let moving = false;
    for (const c of s.values()) {
      const a = 170 * (c.target - c.x) - 17 * c.v;
      c.v += a * dt;
      c.x += c.v * dt;
      if (Math.abs(c.target - c.x) > 1e-4 || Math.abs(c.v) > 1e-3) moving = true;
      else {
        c.x = c.target;
        c.v = 0;
      }
    }
    apply(s);
    raf = moving ? requestAnimationFrame(frame) : 0;
  }
  return {
    set(key, target) {
      const c = s.get(key) ?? { x: target, v: 0, target };
      c.target = target;
      s.set(key, c);
      if (still.matches) {
        c.x = target;
        c.v = 0;
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        apply(s);
      } else if (!raf) {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      }
    },
    /** Where a channel stands now (0 before its first target). */
    at: (key) => s.get(key)?.x ?? 0,
  };
}

// ---------- speedometer ----------

/**
 * Mount a speedometer in `host`. update(result, { label, concurrency }) redraws it from one
 * capacityOf() result (null = nothing known yet).
 */
export function createSpeedometer(host) {
  const root = document.createElement('div');
  root.className = 'spd';
  root.dataset.state = 'unknown';
  root.innerHTML =
    `<div class="spd-head"><span class="spd-label"></span><span class="spd-est" aria-hidden="true">est.</span></div>` +
    `<div class="spd-dial"></div>` +
    `<div class="spd-depth" aria-hidden="true"></div>` +
    `<div class="spd-agg" aria-hidden="true"></div>` +
    `<div class="spd-mem" aria-hidden="true"><div class="spd-mem-bar"><i class="spd-mem-w"></i><i class="spd-mem-kv"></i></div>` +
    `<span class="spd-mem-text"></span></div>` +
    `<div class="spd-foot" aria-hidden="true"></div>`;
  host.append(root);
  // The measured speed of the same build, with its source link, outside the meter (a meter's
  // children are presentational, and the link must stay reachable).
  const meas = document.createElement('p');
  meas.className = 'spd-meas';
  meas.hidden = true;
  root.after(meas);

  const svg = el('svg', {
    viewBox: '0 0 220 142',
    class: 'spd-svg',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  root.querySelector('.spd-dial').append(svg);
  const defs = el('defs', {}, svg);
  const glow = el(
    'filter',
    {
      id: `spd-glow-${Math.random().toString(36).slice(2, 8)}`,
      x: '-50%',
      y: '-50%',
      width: '200%',
      height: '200%',
    },
    defs,
  );
  el('feGaussianBlur', { stdDeviation: '2.2', result: 'b' }, glow);
  const merge = el('feMerge', {}, glow);
  el('feMergeNode', { in: 'b' }, merge);
  el('feMergeNode', { in: 'SourceGraphic' }, merge);
  const glowUrl = `url(#${glow.id})`;

  drawFace(svg);
  // Measured speed on the dial: a diamond outside the track (shape, not colour alone).
  const measMark = el('path', { class: 'spd-meas-mark', d: '' }, svg);
  const range = el('path', { class: 'spd-range' }, svg);
  const ring = el('path', { class: 'spd-ring', filter: glowUrl }, svg);
  const value = el('path', { class: 'spd-value', filter: glowUrl }, svg);
  const needle = el('g', { class: 'spd-needle-g', filter: glowUrl }, svg);
  needleShape(needle);
  const big = el('text', { class: 'spd-num', x: CX, y: CY + 30, 'text-anchor': 'middle' }, svg);
  const unit = el('text', { class: 'spd-unit', x: CX, y: CY + 43, 'text-anchor': 'middle' }, svg);
  const word = el('text', { class: 'spd-word', x: CX, y: CY - 20, 'text-anchor': 'middle' }, svg);

  const labelEl = root.querySelector('.spd-label');
  const memW = root.querySelector('.spd-mem-w');
  const memKv = root.querySelector('.spd-mem-kv');
  const memBar = root.querySelector('.spd-mem-bar');
  const memText = root.querySelector('.spd-mem-text');
  const foot = root.querySelector('.spd-foot');
  const ringText = root.querySelector('.spd-agg');
  const depthText = root.querySelector('.spd-depth');

  // The digits: the estimate (shownTps), the number on screen (null while it shows ? or ✕) and
  // where the last move started. They run from the settled number on screen to the new estimate
  // as the needle travels, never from a spring's start state or past either end (QA 57).
  let shownTps = null;
  let digits = null;
  let fromTps = null;
  let fromF = 0;
  const spring = springs((s) => {
    const n = s.get('needle');
    const f = n?.x ?? 0;
    needle.setAttribute('transform', `rotate(${n2(angleOf(f))} ${CX} ${CY})`);
    value.setAttribute('d', f > 0.002 ? arc(0, f, R) : '');
    const g = s.get('ring')?.x ?? 0;
    ring.setAttribute('d', g > 0.002 ? arc(0, g, RING) : '');
    if (shownTps != null) {
      const span = (n?.target ?? 0) - fromF;
      const t =
        fromTps > 0 && shownTps > 0 && Math.abs(span) > 1e-6
          ? Math.min(1, Math.max(0, (f - fromF) / span))
          : 1;
      digits = t > 0.999 ? shownTps : fromTps * (shownTps / fromTps) ** t;
      big.textContent = fmtTps(digits);
    }
  });

  function update(r, { label = '', concurrency = r?.concurrency ?? null, ttft = null } = {}) {
    const band = bandOf(r);
    const state = !r ? 'unknown' : band === 'none' ? 'none' : band === 'unknown' ? 'unknown' : 'ok';
    root.dataset.state = state;
    root.dataset.band = band;
    labelEl.textContent = label;
    labelEl.title = label;

    const per = state === 'ok' ? r.perStreamTps : null;
    const agg = state === 'ok' ? r.aggregateTps : null;
    // A new estimate starts from the number on screen and the needle where it stands.
    fromTps = per != null ? digits : null;
    fromF = spring.at('needle');
    shownTps = per;
    if (per == null) {
      digits = null;
      big.textContent = state === 'none' ? '✕' : '?';
    }
    unit.textContent =
      per != null ? 'tok/s per stream' : state === 'none' ? "doesn't fit" : 'speed unknown';
    word.textContent = state === 'ok' ? BAND_LABEL[band] : '';
    // Several models or users: the busy streams at the percentile; else the sessions asked.
    const streams = r?.busyStreams ?? concurrency;
    const many = streams != null && streams > 1;
    const busyWords =
      r?.busyStreams != null
        ? `${streams}${NB}busy streams (p${Math.round((r.percentile ?? 0.95) * 100)})`
        : `${streams}${NB}sessions`;
    const idle = agg === 0 && r?.busyStreams === 0;
    ringText.textContent = idle
      ? `idle at p${Math.round((r.percentile ?? 0.95) * 100)}${r.aggregateTpsBusy != null ? `${NB}· busy: Σ${NB}${fmtTps(r.aggregateTpsBusy)}${NB}tok/s` : ''}`
      : agg != null && many
        ? `Σ${NB}${fmtTps(agg)}${NB}tok/s${NB}· ${busyWords}`
        : '';
    spring.set('needle', per != null ? fracOf(per, DECADES) : 0);
    spring.set('ring', agg != null && many ? fracOf(agg, RING_DECADES) : 0);
    // The headline is a conversation's start; the low end is the window filled (a dim arc from
    // there up to the needle, and one line under the dial).
    const full = per != null ? (r.speed?.full ?? null) : null;
    const filled = r?.speed ? fmtTokens(r.speed.fullTokens) : '';
    const drops = full != null && full < per * 0.99;
    range.setAttribute('d', drops ? arc(fracOf(full, DECADES), fracOf(per, DECADES), R + 4) : '');
    // Each user at busy times (several models or users): labelled beside the headline.
    const busy = per != null && r.busyTps != null ? r.busyTps : null;
    const pct = `p${Math.round((r?.percentile ?? 0.95) * 100)}`;
    depthText.textContent = [
      drops
        ? `at the start${NB}· ↓${NB}${fmtTps(full)} with ${filled}${NB}filled`
        : per != null && (r.speed || busy != null)
          ? 'at the start of a conversation'
          : '',
      busy != null ? `busy times ${fmtTps(busy)}${NB}per user (${pct})` : '',
    ]
      .filter(Boolean)
      .join(`${NB}· `);

    // Memory bar: weights, then KV cache + engine overhead, against the machine's memory.
    const m = r?.memory;
    const cap = m?.capacityGb;
    if (m && cap > 0 && m.usedGb != null) {
      const w = Math.min(1, (m.weightsGb ?? 0) / cap);
      const rest = Math.max(0, Math.min(1, m.usedGb / cap) - w);
      memW.style.width = `${(w * 100).toFixed(1)}%`;
      memKv.style.width = `${(rest * 100).toFixed(1)}%`;
      // Unified memory: the GPU may use only a share of it; tick where that share ends.
      const pool = m.poolGb != null && m.poolGb < cap ? m.poolGb / cap : null;
      memBar.style.setProperty('--pool', pool != null ? `${(pool * 100).toFixed(1)}%` : '');
      memBar.dataset.pool = String(pool != null);
      const over = m.usedGb > cap || (!r.fits && MEMORY_CODES.has(r.reasonCode));
      root.dataset.over = String(over);
      const each = r.machines > 1 ? ' each' : '';
      // A miss shows what the build would need, not a placement that cannot happen (QA 54).
      const need = neededText(m) ?? `?${NB}GB`;
      const off = m.offloadedGb > 0 ? `${NB}· ${fmtGb(m.offloadedGb)}${NB}GB in RAM` : '';
      const room =
        m.poolGb != null && m.poolGb < cap
          ? `${fmtGb(m.poolGb)}${NB}GB usable`
          : `${fmtGb(cap)}${NB}GB`;
      memText.textContent = over
        ? `needs ${need}${NB}· ${room}${each}`
        : `${fmtGb(m.usedGb)}${NB}/${NB}${fmtGb(cap)}${NB}GB${each}${off}`;
    } else {
      memW.style.width = '0%';
      memBar.dataset.pool = 'false';
      memKv.style.width = '0%';
      root.dataset.over = 'false';
      memText.textContent = cap > 0 ? `?${NB}/${NB}${fmtGb(cap)}${NB}GB` : 'memory ?';
    }

    const bits = [];
    if (state === 'ok' && r.bound) bits.push(`${r.bound}-bound`);
    if (state === 'ok' && r.confidence === 'low') bits.push('low-confidence estimate');
    const kvTip = r?.kvSuggestion;
    if (kvTip?.fullTps?.[1] != null)
      bits.push(`${kvTip.bits}-bit KV cache: ${fmtTps(kvTip.fullTps[1])}${NB}when full`);
    if (state !== 'ok' && r?.reason) bits.push(r.reason);
    if (r?.powerW != null) bits.push(`${Math.round(r.powerW)}${NB}W`);
    const usd = fmtUsd(r?.electricityUsdPerHour);
    if (usd) bits.push(`${usd}/h`);
    // Time to first token for the stated prompt (wow6): estimate, and a public run where one exists.
    const first = state === 'ok' && ttft ? ttftText(ttft) : null;
    if (first) bits.push(first.short);
    foot.textContent = bits.join(`${NB}· `);
    foot.title = foot.textContent;

    // Measured: the public run closest to this build (measured.js), beside the estimate.
    const mz = state === 'ok' ? (r.measured ?? null) : null;
    meas.hidden = !mz;
    measMark.setAttribute('d', mz ? diamondAt(fracOf(mz.tps, DECADES)) : '');
    if (mz) meas.innerHTML = measuredHtml(mz);

    // Text alternative: one sentence with everything the dial shows.
    const say = [];
    if (state === 'ok') {
      say.push(
        `Estimated ${fmtTps(per)} tokens per second per stream at the start of a conversation (${BAND_LABEL[band]})`,
      );
      if (drops)
        say.push(`dropping to about ${fmtTps(full)} when a ${filled} conversation is full`);
      if (busy != null)
        say.push(`about ${fmtTps(busy)} per user at busy times (${pct}), estimated`);
      if (agg != null && many)
        say.push(`${fmtTps(agg)} tokens per second in total for ${busyWords}`);
      if (first) say.push(first.long);
      if (r.bound) say.push(`limited by ${BOUND_LABEL[r.bound] ?? r.bound}`);
      if (r.confidence === 'low') say.push('a low-confidence estimate for this class of machine');
      if (mz) say.push(measuredWords(mz));
    } else if (state === 'none') say.push(`Does not fit${r?.reason ? `: ${r.reason}` : ''}`);
    else say.push(`Speed unknown${r?.reason ? `: ${r.reason}` : ''}`);
    if (m?.usedGb != null && cap > 0) say.push(`memory ${memText.textContent} (estimate)`);
    if (r?.powerW != null) say.push(`about ${Math.round(r.powerW)} watts`);
    if (usd) say.push(`${usd} electricity per hour`);
    say.push(`minimum usable speed ${A.minUsableTps} tokens per second`);
    const text = `${label ? `${label}: ` : ''}${say.join(', ')}.`;
    if (state === 'ok') {
      root.setAttribute('role', 'meter');
      root.setAttribute('aria-valuemin', '0');
      root.setAttribute('aria-valuemax', String(10 ** DECADES));
      root.setAttribute(
        'aria-valuenow',
        String(Math.round(Math.min(per, 10 ** DECADES) * 10) / 10),
      );
      root.setAttribute('aria-valuetext', text);
      root.setAttribute('aria-label', 'Estimated speed per stream');
    } else {
      root.setAttribute('role', 'img');
      for (const a of ['aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext'])
        root.removeAttribute(a);
      root.setAttribute('aria-label', text);
    }
  }

  update(null);
  return { el: root, update };
}
