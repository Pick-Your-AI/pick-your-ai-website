// Capacity map: what one build (model + version + machine + engine) can be expected to do across
// context length (x, log) and concurrent sessions (y, log). Each cell is one capacityGrid()
// estimate, banded by per-stream speed (fast / usable / slow / doesn't fit) with colour, a
// pattern and the number itself. Each column is its context window filled: the speed when every
// session's conversation is full, its slowest point (the speed at a conversation's start is in
// the tooltip and table). The memory frontier and the minimum-usable-speed line are drawn over
// the cells; the current point is marked. Keyboard: arrows move, Enter picks.
// A table view carries the same numbers for screen readers and for anyone who prefers it.
import catalog from './catalog.json' with { type: 'json' };
import { artifactKey, capacityOf, capacityGrid } from './capacity.js';
import { enginesFor } from './providers.js';
import { BAND_LABEL, BOUND_LABEL, bandOf, fmtGb, fmtTokens, fmtTps, fmtUsd } from './gauge.js';

const A = catalog.assumptions;
const MIN_CONTEXT = 4096;
const MAX_ROWS = 11;
const MAX_CONCURRENCY = 16384;

const modelOf = (id) => catalog.models.find((m) => m.id === id) ?? null;
const hwOf = (id) => catalog.hardware.find((h) => h.id === id) ?? null;
const engineName = (id) => catalog.engines.find((e) => e.id === id)?.name ?? id;
const artifactOf = (model, key) =>
  model?.artifacts.find((a) => artifactKey(model, a) === key) ?? null;

function contextsFor(model) {
  const max = model?.contextMax ?? A.defaultContextTokens;
  const out = [];
  for (let t = MIN_CONTEXT; t <= max; t *= 2) out.push(t);
  if (!out.length || out.at(-1) !== max) out.push(max);
  return out;
}

function concurrenciesFor(top) {
  let out = [];
  for (let n = 1; n <= top; n *= 2) out.push(n);
  if (out.length > MAX_ROWS) out = out.filter((_, i) => i % 2 === 0);
  if (out.at(-1) !== top) out.push(top);
  return out;
}

const nextPow2 = (n) => 2 ** Math.ceil(Math.log2(Math.max(1, n)));

/** Fractional index of v on a log axis whose ticks are `list` (clamped to the ends). */
function posOf(list, v) {
  const L = list.map(Math.log);
  const lv = Math.log(v);
  if (lv <= L[0]) return 0;
  for (let i = 0; i < L.length - 1; i++) {
    if (lv <= L[i + 1]) return i + (lv - L[i]) / (L[i + 1] - L[i]);
  }
  return L.length - 1;
}

const sessions = (n) => `${n} session${n === 1 ? '' : 's'}`;

/** Fits, but part of the cache spills to system RAM: speed falls off a cliff there. */
const spills = (r) => r.fits && r.memory?.offloadedGb > 0;

/**
 * A capacityOf() result as the map shows it: speeds when every conversation fills its window
 * (the column's context), with the speed at a conversation's start kept as `startTps`.
 */
const atFull = (r) =>
  r.speed?.full != null
    ? {
        ...r,
        startTps: r.perStreamTps,
        perStreamTps: r.speed.full,
        aggregateTps: r.aggregateTpsFull,
        bound: r.speed.boundFull ?? r.bound,
      }
    : r;

/** One sentence per cell, shared by the grid's labels, the tooltip and the table. */
function describe(r) {
  const head = `${fmtTokens(r.contextTokens)} context × ${sessions(r.concurrency)}`;
  const band = bandOf(r);
  if (band === 'none') return `${head}: doesn't fit${r.reason ? ` (${r.reason})` : ''}`;
  if (band === 'unknown') return `${head}: unknown${r.reason ? ` (${r.reason})` : ''}`;
  const total = r.concurrency > 1 ? `, ${fmtTps(r.aggregateTps)} total` : '';
  const spill = spills(r) ? `, spills ${fmtGb(r.memory.offloadedGb)} GB to system RAM` : '';
  return `${head}: ${fmtTps(r.perStreamTps)} tok/s per stream when every conversation is full${total}, ${BAND_LABEL[band]}${spill} (est.)`;
}

function tipHtml(r) {
  const band = bandOf(r);
  const row = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
  let out = `<p class="cmap-tip-head">${fmtTokens(r.contextTokens)} context × ${sessions(r.concurrency)}</p><dl>`;
  if (band === 'none') out += row('Fit', `doesn't fit${r.reason ? ` · ${esc(r.reason)}` : ''}`);
  else if (band === 'unknown') out += row('Estimate', esc(r.reason ?? 'unknown'));
  else {
    out += row('Per stream, full', `${fmtTps(r.perStreamTps)} tok/s · ${BAND_LABEL[band]}`);
    if (r.startTps != null) out += row('At the start', `${fmtTps(r.startTps)} tok/s`);
    if (r.concurrency > 1) out += row('Total, full', `${fmtTps(r.aggregateTps)} tok/s`);
    const lim = r.bound ?? r.limitedBy;
    if (lim) out += row('Limited by', BOUND_LABEL[lim] ?? lim);
  }
  const m = r.memory;
  if (m?.usedGb != null && m.capacityGb != null) {
    const off = m.offloadedGb > 0 ? ` (+${fmtGb(m.offloadedGb)} in RAM)` : '';
    const each = r.machines > 1 ? ' per machine' : '';
    out += row('Memory', `${fmtGb(m.usedGb)} / ${fmtGb(m.capacityGb)} GB${off}${each}`);
  }
  // Usable sessions keep every conversation at the speed floor (QA 10); the most that fit in
  // memory is shown only when it differs.
  if (r.usableConcurrency != null)
    out += row('Usable sessions', `${r.usableConcurrency} at ≥ ${A.minUsableTps} tok/s each`);
  if (r.maxConcurrency != null && r.maxConcurrency !== r.usableConcurrency)
    out += row('Most that fit', `${r.maxConcurrency}${r.limitedBy ? ` · ${r.limitedBy}` : ''}`);
  if (r.powerW != null) {
    const usd = fmtUsd(r.electricityUsdPerHour);
    out += row('Power', `${Math.round(r.powerW)} W${usd ? ` · ${usd}/h` : ''}`);
  }
  const per = fmtUsd(r.usdPerMillionTokens);
  if (per && band !== 'none') out += row('Electricity', `${per} / 1M tokens`);
  return `${out}</dl><p class="cmap-tip-est">estimate</p>`;
}

const esc = (s) =>
  String(s).replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
  );

/**
 * Mount a capacity map in `host`. update(base, current) redraws it: `base` is a capacityOf()
 * input without contextTokens/concurrency, `current` the build's { contextTokens, concurrency }.
 * onPick({ contextTokens, concurrency }) fires when a cell is clicked or chosen with Enter.
 */
export function createCapacityMap(host, { onPick } = {}) {
  const uid = Math.random().toString(36).slice(2, 8);
  const root = document.createElement('section');
  root.className = 'cmap';
  root.setAttribute('aria-labelledby', `cmap-t-${uid}`);
  root.innerHTML =
    `<header class="cmap-head"><h2 class="cmap-title" id="cmap-t-${uid}">Capacity map <span class="cmap-est">est.</span></h2>` +
    `<p class="cmap-sub"></p></header>` +
    `<div class="cmap-tools">` +
    `<div class="cmap-chips" role="group" aria-label="Compare engine"></div>` +
    `<div class="cmap-seg" role="group" aria-label="Numbers in the cells">` +
    `<button type="button" data-mode="per" aria-pressed="true">per stream</button>` +
    `<button type="button" data-mode="total" aria-pressed="false">total</button></div>` +
    `<button type="button" class="cmap-tab" aria-pressed="false">Table</button></div>` +
    `<p class="cmap-now"></p>` +
    `<div class="cmap-view">` +
    `<div class="cmap-plot">` +
    `<div class="cmap-ytitle" aria-hidden="true">Sessions</div>` +
    `<div class="cmap-yaxis" aria-hidden="true"></div>` +
    `<div class="cmap-area"><div class="cmap-cells" role="grid"></div>` +
    `<svg class="cmap-lines" aria-hidden="true" focusable="false" preserveAspectRatio="none">` +
    `<path class="cmap-fit"/><path class="cmap-use"/></svg>` +
    `<div class="cmap-you" aria-hidden="true"><i></i><i></i><b>you</b></div>` +
    `<div class="cmap-tip" aria-hidden="true" hidden></div></div>` +
    `<div class="cmap-xaxis" aria-hidden="true"></div>` +
    `<div class="cmap-xtitle" aria-hidden="true">Context per session (tokens)</div></div>` +
    `<div class="cmap-table-wrap" hidden></div>` +
    `<p class="cmap-empty" hidden></p></div>` +
    `<ul class="cmap-legend" aria-label="Legend">` +
    `<li><i class="cmap-sw" data-band="fast"></i>fast ≥ ${A.fastTps}</li>` +
    `<li><i class="cmap-sw" data-band="usable"></i>usable ≥ ${A.minUsableTps}</li>` +
    `<li><i class="cmap-sw" data-band="slow"></i>slow</li>` +
    `<li><i class="cmap-sw" data-band="none"></i>doesn't fit</li>` +
    `<li><i class="cmap-ln is-fit"></i>memory limit</li>` +
    `<li><i class="cmap-sw cmap-spill-sw"></i>spills to RAM</li>` +
    `<li><i class="cmap-ln is-use"></i>${A.minUsableTps} tok/s line</li>` +
    `<li><i class="cmap-dot"></i>your build</li>` +
    `<li>tok/s when every conversation fills its context</li></ul>`;
  host.append(root);

  const $ = (s) => root.querySelector(s);
  const sub = $('.cmap-sub');
  const chips = $('.cmap-chips');
  const seg = $('.cmap-seg');
  const tabBtn = $('.cmap-tab');
  const now = $('.cmap-now');
  const plot = $('.cmap-plot');
  const cells = $('.cmap-cells');
  const yaxis = $('.cmap-yaxis');
  const xaxis = $('.cmap-xaxis');
  const lines = $('.cmap-lines');
  const fitPath = $('.cmap-fit');
  const usePath = $('.cmap-use');
  const you = $('.cmap-you');
  const tip = $('.cmap-tip');
  const area = $('.cmap-area');
  const tableWrap = $('.cmap-table-wrap');
  const empty = $('.cmap-empty');
  const legend = $('.cmap-legend');

  let base = null;
  let shown = null; // the input the map was drawn from: base + engine shown + pinned version
  let options = null; // session counts given by the caller as rows, ascending; null = doubling
  let contextOptions = null; // context lengths given by the caller as columns; null = doubling
  let current = null;
  let engineId = null; // engine shown; the build's own unless a chip picked another
  let mode = 'per';
  let table = false;
  let rows = []; // rows[ri][ci], ri 0 = fewest sessions (bottom)
  let contexts = [];
  let concs = [];
  let focus = [0, 0];

  // ---------- events ----------
  seg.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mode]');
    if (!b) return;
    mode = b.dataset.mode;
    for (const x of seg.querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
    paintNumbers();
  });
  tabBtn.addEventListener('click', () => {
    table = !table;
    tabBtn.setAttribute('aria-pressed', String(table));
    showView();
  });
  chips.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-engine]');
    if (!b || b.dataset.engine === engineId) return;
    engineId = b.dataset.engine;
    render();
  });
  cells.addEventListener('click', (e) => {
    const c = e.target.closest('[data-ci]');
    if (c) pick(+c.dataset.ri, +c.dataset.ci);
  });
  cells.addEventListener('keydown', (e) => {
    const c = e.target.closest('[data-ci]');
    if (!c) return;
    let ri = +c.dataset.ri;
    let ci = +c.dataset.ci;
    const top = concs.length - 1;
    const right = contexts.length - 1;
    switch (e.key) {
      case 'ArrowLeft':
        ci = Math.max(0, ci - 1);
        break;
      case 'ArrowRight':
        ci = Math.min(right, ci + 1);
        break;
      case 'ArrowUp':
        ri = Math.min(top, ri + 1);
        break;
      case 'ArrowDown':
        ri = Math.max(0, ri - 1);
        break;
      case 'Home':
        ci = 0;
        break;
      case 'End':
        ci = right;
        break;
      case 'PageUp':
        ri = top;
        break;
      case 'PageDown':
        ri = 0;
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        pick(ri, ci);
        return;
      case 'Escape':
        hideTip();
        return;
      default:
        return;
    }
    e.preventDefault();
    moveFocus(ri, ci, true);
  });
  cells.addEventListener('focusin', (e) => {
    const c = e.target.closest('[data-ci]');
    if (c) showTip(c);
  });
  cells.addEventListener('focusout', () => hideTip());
  cells.addEventListener('pointerover', (e) => {
    const c = e.target.closest('[data-ci]');
    if (c && e.pointerType !== 'touch') showTip(c);
  });
  cells.addEventListener('pointerleave', () => {
    const f = cells.querySelector('[data-ci]:focus');
    if (f) showTip(f);
    else hideTip();
  });

  function pick(ri, ci) {
    const r = rows[ri]?.[ci];
    if (!r) return;
    current = { contextTokens: r.contextTokens, concurrency: r.concurrency };
    focus = [ri, ci];
    placeYou();
    markCurrent();
    paintNow();
    onPick?.({ contextTokens: r.contextTokens, concurrency: r.concurrency });
  }

  function cellAt(ri, ci) {
    return cells.querySelector(`[data-ri="${ri}"][data-ci="${ci}"]`);
  }

  function moveFocus(ri, ci, take) {
    cellAt(...focus)?.setAttribute('tabindex', '-1');
    focus = [ri, ci];
    const c = cellAt(ri, ci);
    if (!c) return;
    c.setAttribute('tabindex', '0');
    if (take) c.focus();
  }

  function showTip(c) {
    const r = rows[+c.dataset.ri]?.[+c.dataset.ci];
    if (!r) return;
    tip.innerHTML = tipHtml(r);
    tip.hidden = false;
    // Beside the cell (towards the roomier side), inside the plot; above/below on narrow plots.
    const a = area.getBoundingClientRect();
    const b = c.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const cx = b.left - a.left;
    const cy = b.top - a.top;
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const right = cx + b.width + 6;
    const left = cx - t.width - 6;
    const fitsRight = right + t.width <= a.width + 8;
    const fitsLeft = left >= -8;
    let x;
    let y;
    if (fitsRight || fitsLeft) {
      x = (cx + b.width / 2 > a.width / 2 ? fitsLeft : !fitsRight) ? left : right;
      y = clamp(cy + b.height / 2 - t.height / 2, -8, a.height - t.height + 8);
    } else {
      x = clamp(cx + b.width / 2 - t.width / 2, -4, a.width - t.width + 4);
      y = cy - t.height - 6 >= -8 ? cy - t.height - 6 : cy + b.height + 6;
    }
    tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }
  function hideTip() {
    tip.hidden = true;
  }

  // ---------- drawing ----------
  function showView() {
    const ready = rows.length > 0;
    plot.hidden = !ready || table;
    tableWrap.hidden = !ready || !table;
    empty.hidden = ready;
    legend.hidden = !ready || table;
  }

  function drawChips(model, hw, recipe) {
    const art = artifactOf(model, recipe);
    const list = hw && art ? enginesFor(hw, art) : [];
    chips.hidden = list.length < 2;
    chips.innerHTML = list
      .map(
        (e) =>
          `<button type="button" class="cmap-chip" data-engine="${e.id}" aria-pressed="${e.id === engineId}">` +
          `${esc(e.name)}${e.id === base.engineId ? '<span class="cmap-chip-own"> · yours</span>' : ''}</button>`,
      )
      .join('');
  }

  function render() {
    hideTip();
    const model = modelOf(base?.modelId);
    const hw = hwOf(base?.hwId);
    if (!model || !hw) {
      rows = [];
      sub.textContent = '';
      chips.innerHTML = '';
      now.textContent = '';
      empty.textContent = 'Pick a model and a machine to see what this build can do.';
      showView();
      return;
    }
    // Another engine's tab: the build's KV-cache setting as that engine names it (same bits, e.g.
    // llama.cpp q8_0 → vLLM fp8), else its default; a setting mismatch is not a fit verdict (QA 62).
    const eng = catalog.engines.find((e) => e.id === engineId);
    const own = catalog.engines.find((e) => e.id === base.engineId);
    const kvOpts = eng?.kvCache?.options ?? [];
    const bits = own?.kvCache?.options?.find((o) => o.id === base.kvCache)?.bits;
    const kvCache =
      base.kvCache == null || kvOpts.some((o) => o.id === base.kvCache)
        ? base.kvCache
        : (kvOpts.find((o) => o.bits === bits)?.id ?? null);
    const b = { ...base, engineId, kvCache };
    const count = b.count ?? 1;
    contexts = contextOptions ?? contextsFor(model);
    // Probe the smallest context with one session: the version capacity picked, and the most
    // sessions that fit, which sets the top of the concurrency axis.
    const probe = capacityOf({ ...b, contextTokens: contexts[0], concurrency: 1 });
    sub.textContent = [
      `${model.l1} ${model.l2}`,
      probe.recipe,
      `${count > 1 ? `${count} × ` : ''}${hw.short ?? hw.label}`,
      engineId ? engineName(engineId) : null,
      kvCache !== base.kvCache ? `KV cache ${kvCache ?? 'default'}` : null,
    ]
      .filter(Boolean)
      .join(' · ');
    drawChips(model, hw, probe.recipe);
    // One version across the whole map (capacity picks per context when the build has none).
    if (probe.recipe != null) b.recipe = probe.recipe;
    shown = b;

    const maxC = probe.maxConcurrency;
    if (options) {
      // The session options, up to the first one that doesn't fit at the smallest context (so
      // the limit shows), and at least up to the build's own value.
      const miss = maxC == null ? -1 : options.findIndex((n) => n > maxC);
      const own = options.indexOf(current?.concurrency ?? 1);
      const last = miss === -1 ? options.length - 1 : Math.max(miss, own);
      concs = options.slice(0, last + 1);
    } else {
      const top = Math.min(
        MAX_CONCURRENCY,
        nextPow2(Math.max(maxC != null ? maxC + 1 : 32, current?.concurrency ?? 1, 8)),
      );
      concs = concurrenciesFor(top);
    }
    const grid = capacityGrid(b, { contexts, concurrencies: concs }).map(atFull);
    const at = new Map(grid.map((r) => [`${r.contextTokens}|${r.concurrency}`, r]));
    rows = concs.map((n) => contexts.map((t) => at.get(`${t}|${n}`)));
    legend.querySelector('.cmap-spill-sw').parentElement.hidden = !rows.flat().some(spills);

    const hadFocus = cells.contains(document.activeElement);
    const R = concs.length;
    const C = contexts.length;
    cells.style.setProperty('--cols', C);
    cells.setAttribute(
      'aria-label',
      `Estimated speed by context (columns) and concurrent sessions (rows). ${sub.textContent}`,
    );
    let html = '';
    for (let ri = R - 1; ri >= 0; ri--) {
      html += '<div class="cmap-row" role="row">';
      for (let ci = 0; ci < C; ci++) {
        const r = rows[ri][ci];
        html +=
          `<div class="cmap-cell" role="gridcell" tabindex="-1" data-ri="${ri}" data-ci="${ci}" ` +
          `data-band="${bandOf(r)}"${spills(r) ? ' data-spill="true"' : ''} aria-label="${esc(describe(r))}">` +
          `<span aria-hidden="true"></span></div>`;
      }
      html += '</div>';
    }
    cells.innerHTML = html;
    yaxis.innerHTML = concs
      .map((n) => `<span>${n >= 1024 ? fmtTokens(n) : n}</span>`)
      .reverse()
      .join('');
    xaxis.style.setProperty('--cols', C);
    xaxis.innerHTML = contexts.map((t) => `<span>${fmtTokens(t)}</span>`).join('');

    // Frontiers: how many rows from the bottom fit / stay at or above the usable speed.
    lines.setAttribute('viewBox', `0 0 ${C} ${R}`);
    const reach = (ok) =>
      contexts.map((_, ci) => {
        let k = 0;
        while (k < R && ok(rows[k][ci])) k++;
        return k;
      });
    const step = (k) => k.map((v, ci) => `${ci ? 'V' : 'M0 '}${R - v}H${ci + 1}`).join('');
    fitPath.setAttribute('d', step(reach((r) => r.fits)));
    usePath.setAttribute(
      'd',
      step(reach((r) => r.fits && r.perStreamTps != null && r.perStreamTps >= A.minUsableTps)),
    );

    paintNumbers();
    drawTable();
    placeYou();
    markCurrent();
    paintNow();
    const [fr, fc] = nearest();
    focus = [Math.min(fr, R - 1), Math.min(fc, C - 1)];
    moveFocus(focus[0], focus[1], hadFocus);
    showView();
  }

  function paintNumbers() {
    for (const c of cells.querySelectorAll('[data-ci]')) {
      const r = rows[+c.dataset.ri][+c.dataset.ci];
      const band = bandOf(r);
      c.firstChild.textContent =
        band === 'none'
          ? ''
          : band === 'unknown'
            ? '?'
            : fmtTps(mode === 'total' ? r.aggregateTps : r.perStreamTps);
    }
  }

  function drawTable() {
    const head = contexts.map((t) => `<th scope="col">${fmtTokens(t)}</th>`).join('');
    const body = concs
      .map((n, ri) => {
        const tds = rows[ri]
          .map((r) => {
            const band = bandOf(r);
            if (band === 'none') return `<td>doesn't fit</td>`;
            if (band === 'unknown') return `<td>unknown</td>`;
            const total = n > 1 ? ` (${fmtTps(r.aggregateTps)} total)` : '';
            const start = r.startTps != null ? `; ${fmtTps(r.startTps)} at the start` : '';
            return `<td>${fmtTps(r.perStreamTps)}${total} · ${BAND_LABEL[band]}${start}</td>`;
          })
          .join('');
        return `<tr><th scope="row">${sessions(n)}</th>${tds}</tr>`;
      })
      .join('');
    tableWrap.innerHTML =
      `<table class="cmap-table"><caption>Estimated tok/s per stream (total) when every ` +
      `conversation fills its context, by context and concurrent sessions. ` +
      `${esc(sub.textContent)}</caption>` +
      `<thead><tr><th scope="col">Sessions \\ context</th>${head}</tr></thead><tbody>${body}</tbody></table>`;
    tableWrap.setAttribute('tabindex', '0');
    tableWrap.setAttribute('aria-label', 'Capacity table');
  }

  function nearest() {
    if (!current)
      return [0, Math.min(contexts.length - 1, posOf(contexts, A.defaultContextTokens) | 0)];
    return [
      Math.round(posOf(concs, current.concurrency ?? 1)),
      Math.round(posOf(contexts, current.contextTokens ?? A.defaultContextTokens)),
    ];
  }

  function placeYou() {
    if (!current?.contextTokens || !rows.length) {
      you.hidden = true;
      return;
    }
    you.hidden = false;
    const px = posOf(contexts, current.contextTokens);
    const py = posOf(concs, current.concurrency ?? 1);
    // On a grid point the cell's own outline marks it; the ring is for points between cells.
    you.dataset.on = String(Number.isInteger(px) && Number.isInteger(py));
    you.style.setProperty('--x', `${(((px + 0.5) / contexts.length) * 100).toFixed(2)}%`);
    you.style.setProperty('--y', `${((1 - (py + 0.5) / concs.length) * 100).toFixed(2)}%`);
  }

  function markCurrent() {
    for (const c of cells.querySelectorAll('[aria-selected="true"]'))
      c.removeAttribute('aria-selected');
    if (!current) return;
    const r = rows
      .flat()
      .find(
        (x) =>
          x.contextTokens === current.contextTokens && x.concurrency === (current.concurrency ?? 1),
      );
    if (!r) return;
    const ri = concs.indexOf(r.concurrency);
    const ci = contexts.indexOf(r.contextTokens);
    cellAt(ri, ci)?.setAttribute('aria-selected', 'true');
  }

  function paintNow() {
    if (!current?.contextTokens || !base || !rows.length) {
      now.textContent = '';
      return;
    }
    const point = { contextTokens: current.contextTokens, concurrency: current.concurrency ?? 1 };
    const r = { ...atFull(capacityOf({ ...shown, ...point })), ...point };
    // With users (load.js), the row is the streams busy at once at the percentile, not one
    // session per user: say both, so "× 1 session" never reads as the build's user count (QA 10).
    const users =
      current.users != null
        ? `${current.users} user${current.users === 1 ? '' : 's'}, ${point.concurrency} busy at once (p${Math.round((current.percentile ?? 0.95) * 100)}) · `
        : '';
    now.textContent = `Your build: ${users}${describe(r)}${
      r.usableConcurrency != null
        ? ` · up to ${sessions(r.usableConcurrency)} at ≥ ${A.minUsableTps} tok/s each`
        : ''
    }`;
  }

  /**
   * `nextCurrent`: { contextTokens, concurrency, users?, percentile? }. With `users`, the
   * concurrency is the streams busy at once at `percentile` (load.js), and the header says so.
   * `concurrencies` (optional): the session counts to use as rows, e.g. the concurrency step's
   * options; trimmed to the build. Without it the rows double from 1 past the memory limit.
   * `contexts` (optional): the context lengths to use as columns, e.g. the context step's
   * options, so every cell can be picked; without it they double from 4K to the model's maximum.
   */
  function update(nextBase, nextCurrent, { concurrencies, contexts: columns } = {}) {
    const same = (k) => nextBase?.[k] === base?.[k];
    const rebuilt = !['modelId', 'recipe', 'hwId', 'count', 'engineId'].every(same);
    base = nextBase ?? null;
    current = nextCurrent ?? null;
    options = concurrencies?.length
      ? [...new Set(concurrencies.map(Number).filter((n) => n >= 1))].sort((a, b) => a - b)
      : null;
    contextOptions = columns?.length
      ? [...new Set(columns.map(Number).filter((n) => n > 0))].sort((a, b) => a - b)
      : null;
    if (rebuilt) engineId = base?.engineId ?? null;
    render();
  }

  showView();
  return { el: root, update };
}
