// Comparison view: your build beside other builds, full screen, one column per build. Opening it
// moves the page out of the way (speedometer left, options right, the voice wash down) and flies
// the build figure into the first column; closing flies everything back (a cross-fade under
// reduced motion). The columns scroll sideways: swipe, trackpad or wheel (vertical wheel moves
// sideways), with snapping; ←/→ step between builds; Esc closes.
// It is a real <table>: builds are columns, figures are rows, so a screen reader reads it row by
// row and the rows line up across columns. Row labels sit once in a sticky column at the left.
// A compared build is a list of click actions ("set:hw:m5max") that app.js applies to your build
// through the pure engine without committing a turn, so every column follows your build as it
// changes and the engine re-picks the version and engine as it would. "Switch to this build"
// hands the actions back to app.js, which commits them as a normal click turn.
// Every figure is an estimate from capacity.js (rows marked est.), a sourced catalog fact (list
// price) or a sourced electricity price (electricity.js); unknown is shown as unknown, never 0.
import { capacityOf } from './capacity.js';
import { CATALOG } from './providers.js';
import { DEFS, staticSvg } from './bench/build.js';
import { iconSvg } from './icons.js';
import { CURRENCIES, formatMoney, formatRate, regionGroups, resolvePrice } from './electricity.js';

const A = CATALOG.assumptions;
const HARDWARE = CATALOG.hardware;
const DAYS_PER_MONTH = 365 / 12;
const STORE = 'vb.electricity';
/** How long the opening and closing moves take: compare.css --cmp-move (ms), read each time. */
const moveMs = () =>
  parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--cmp-move')) || 560;
/** Reasons that mean "does not run" (as opposed to "not known"). */
const NO_FIT = new Set([
  'too_big',
  'no_offload',
  'concurrency',
  'engine_limit',
  'context_too_long',
]);

const esc = (s) =>
  String(s).replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
  );
const num = (x, digits = 0) =>
  x.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const tps = (x) => num(x, x < 10 ? 1 : 0);
const gbText = (x) => num(x, x < 100 ? 1 : 0);
const ctxText = (tokens) => `${Math.round(tokens / 1024)}K`;
const sessionsText = (n) => (n === 1 ? '1 session' : `${num(n)} sessions`);

/**
 * Everything one column shows, from a build's context: capacity at the build's own context and
 * session count, which context windows fit at that session count, and the machine's facts.
 * null when the build has no model or machine yet.
 */
export function measure(c) {
  const v = c.values;
  if (!v.model || !v.hw) return null;
  const base = {
    modelId: v.model,
    recipe: v.recipe ?? null,
    hwId: v.hw,
    ram: v.ram ?? null,
    count: v.count != null ? Number(v.count) : 1,
    engineId: v.engine ?? null,
    reserve: Boolean(v.reserve),
  };
  const contextTokens = Number(v.ctx ?? A.defaultContextTokens);
  const concurrency = Number(v.concurrency ?? 1);
  const r = capacityOf({ ...base, contextTokens, concurrency });
  const contexts = CATALOG.contexts
    .filter((x) => !c.model?.contextMax || x.tokens <= c.model.contextMax)
    .map((x) => {
      const q =
        x.tokens === contextTokens
          ? r
          : capacityOf({ ...base, contextTokens: x.tokens, concurrency });
      return { tokens: x.tokens, fits: q.fits ? true : NO_FIT.has(q.reasonCode) ? false : null };
    });
  const largest = contexts.filter((x) => x.fits).at(-1)?.tokens ?? null;
  return {
    r,
    contextTokens,
    concurrency,
    contexts,
    // Known only when every context's answer is known, or one that fits is known to be largest.
    largest: largest ?? (contexts.every((x) => x.fits === false) ? 0 : null),
    hw: HARDWARE.find((h) => h.id === v.hw),
    count: base.count,
  };
}

/** A difference as words, never colour alone: "+42% faster", "2.1× more", "same". */
function delta(x, base, { more, less, better = 'higher' }) {
  if (x == null || base == null || base === 0) return '';
  const ratio = x / base;
  if (Math.abs(ratio - 1) < 0.01) return '<span class="cmp-d" data-tone="same">same</span>';
  const up = ratio > 1;
  const good = up === (better === 'higher');
  const amount =
    ratio >= 3
      ? `${num(ratio, 1)}×`
      : ratio <= 1 / 3
        ? `${num(1 / ratio, 1)}×`
        : `${up ? '+' : '−'}${num(Math.abs(ratio - 1) * 100)}%`;
  return `<span class="cmp-d" data-tone="${good ? 'good' : 'bad'}">${amount} ${up ? more : less}</span>`;
}

const DIFF = {
  speed: { more: 'faster', less: 'slower' },
  sessions: { more: 'more', less: 'fewer' },
  ctx: { more: 'longer', less: 'shorter' },
  memory: { more: 'more', less: 'less', better: 'lower' },
  power: { more: 'more power', less: 'less power', better: 'lower' },
  cost: { more: 'dearer', less: 'cheaper', better: 'lower' },
};

/**
 * A bar scaled across all columns: `value` filled, `track` (memory capacity) drawn lighter
 * behind it, `mine` (your build's value) as a tick. Decorative: the figures say it in words.
 */
function bar(value, max, mine, track = null) {
  if (value == null || !(max > 0)) return '';
  const pct = (x) => `${Math.min(100, Math.max(0, (x / max) * 100)).toFixed(1)}%`;
  return (
    `<span class="cmp-bar" aria-hidden="true">` +
    (track != null ? `<span class="cmp-bar-cap" style="width:${pct(track)}"></span>` : '') +
    `<span class="cmp-bar-fill" style="width:${pct(value)}"></span>` +
    (mine != null ? `<span class="cmp-bar-you" style="left:${pct(mine)}"></span>` : '') +
    `</span>`
  );
}

const fig = (value, unit) =>
  `<span class="cmp-fig"><b>${value}</b>${unit ? `<span class="cmp-unit">${unit}</span>` : ''}</span>`;
const unknown = (text = 'unknown') => `<span class="cmp-u">${esc(text)}</span>`;
const small = (html) => (html ? `<small>${html}</small>` : '');
const maxOf = (xs) => Math.max(0, ...xs.filter((x) => x != null && Number.isFinite(x)));
/** The catalog's words for a machine's price and when it was checked. */
const priceNote = (m) => (m.hw?.price ? `${m.hw.price.basis}, ${m.hw.price.date}` : '');

/**
 * The rows, grouped in sections. Each row: a label (with its unit and "est." once), and a cell
 * function (m: this column's measure, y: your build's, s: scales across all columns, p: price).
 */
const SECTIONS = [
  {
    title: 'Speed',
    rows: [
      {
        key: 'speed',
        label: 'Per session',
        unit: '',
        est: true,
        cell: (m, y, s) =>
          m.r.fits && m.r.perStreamTps != null
            ? `<span class="cmp-line">${fig(tps(m.r.perStreamTps), 'tok/s')}${y === m ? '' : delta(m.r.perStreamTps, y.r.perStreamTps, DIFF.speed)}</span>` +
              bar(m.r.perStreamTps, s.perStream, y.r.perStreamTps)
            : null,
      },
      {
        key: 'total',
        label: 'All sessions together',
        unit: '',
        est: true,
        cell: (m, y, s) =>
          m.r.fits && m.r.aggregateTps != null
            ? `<span class="cmp-line">${fig(tps(m.r.aggregateTps), 'tok/s')}${y === m ? '' : delta(m.r.aggregateTps, y.r.aggregateTps, DIFF.speed)}</span>` +
              bar(m.r.aggregateTps, s.aggregate, y.r.aggregateTps)
            : null,
      },
    ],
  },
  {
    title: 'Capacity',
    rows: [
      {
        key: 'sessions',
        label: 'Most sessions at once',
        unit: '',
        est: true,
        cell: (m, y, s) =>
          m.r.maxConcurrency != null
            ? `<span class="cmp-line">${fig(num(m.r.maxConcurrency), m.r.limitedBy ? `${m.r.limitedBy} limit` : '')}${y === m ? '' : delta(m.r.maxConcurrency, y.r.maxConcurrency, DIFF.sessions)}</span>` +
              bar(m.r.maxConcurrency, s.sessions, y.r.maxConcurrency) +
              (m.r.usableConcurrency != null
                ? small(`${num(m.r.usableConcurrency)} at ≥ ${A.minUsableTps} tok/s each`)
                : '')
            : unknown(),
      },
      {
        key: 'ctx',
        label: 'Context windows that fit',
        unit: '',
        est: true,
        cell: (m, y) =>
          `<span class="cmp-line">` +
          (m.largest
            ? fig(ctxText(m.largest), 'largest')
            : m.largest === 0
              ? unknown('none fits')
              : unknown()) +
          (y === m || !m.largest ? '' : delta(m.largest, y.largest || null, DIFF.ctx)) +
          `</span><span class="cmp-ctxs">` +
          m.contexts
            .map((x) => {
              const [mark, words] =
                x.fits === true
                  ? ['✓', 'fits']
                  : x.fits === false
                    ? ['✕', 'does not fit']
                    : ['?', 'unknown'];
              return `<span class="cmp-ctx" data-fits="${x.fits}"><span aria-hidden="true">${mark}</span> ${ctxText(x.tokens)}<span class="sr-only"> ${words}</span></span>`;
            })
            .join('') +
          `</span>`,
      },
    ],
  },
  {
    title: 'Memory',
    rows: [
      {
        key: 'memory',
        label: 'Used of capacity',
        unit: '',
        est: true,
        cell: (m, y, s) => {
          const mem = m.r.memory;
          if (mem.usedGb == null || mem.capacityGb == null) return unknown();
          return (
            `<span class="cmp-line">${fig(gbText(mem.usedGb), `of ${gbText(mem.capacityGb)} GB`)}</span>` +
            bar(mem.usedGb, s.capacity, y.r.memory.usedGb, mem.capacityGb) +
            (mem.offloadedGb > 0
              ? small(`+ ${gbText(mem.offloadedGb)} GB spills to system RAM (slower)`)
              : '')
          );
        },
      },
    ],
  },
  {
    title: 'Power & cost',
    rows: [
      {
        key: 'power',
        label: 'Power draw',
        unit: 'rated maximum',
        est: true,
        cell: (m, y, s) =>
          m.r.powerW != null
            ? `<span class="cmp-line">${fig(`up to ${num(m.r.powerW)}`, 'W')}${y === m ? '' : delta(m.r.powerW, y.r.powerW, DIFF.power)}</span>` +
              bar(m.r.powerW, s.power, y.r.powerW)
            : unknown('unknown (no rated power in the catalog)'),
      },
      {
        key: 'energy',
        label: 'Electricity',
        unit: 'at full power',
        est: true,
        cell: (m, y, s, p) => {
          if (m.r.powerW == null) return unknown('unknown (power unknown)');
          if (p.perKwh == null) return unknown('unknown: enter your electricity price above');
          const hour = (m.r.powerW / 1000) * p.perKwh;
          const mine = y.r.powerW != null ? (y.r.powerW / 1000) * p.perKwh : null;
          const money = (x) => formatMoney(x, p.currency);
          return (
            `<span class="cmp-line">${fig(money(hour), 'an hour')}${y === m ? '' : delta(hour, mine, DIFF.cost)}</span>` +
            bar(
              hour,
              s.power != null && p.perKwh != null ? (s.power / 1000) * p.perKwh : null,
              mine,
            ) +
            small(
              `${money(hour * 8 * DAYS_PER_MONTH)}/month at 8 h a day · ${money(hour * 24 * DAYS_PER_MONTH)}/month at 24 h`,
            )
          );
        },
      },
    ],
  },
  {
    title: 'Price',
    rows: [
      {
        key: 'price',
        label: 'List price',
        unit: '',
        est: false,
        cell: (m, y, s) =>
          m.r.hardwareUsd != null
            ? `<span class="cmp-line">${fig(formatMoney(m.r.hardwareUsd, 'USD'))}${y === m ? '' : delta(m.r.hardwareUsd, y.r.hardwareUsd, DIFF.cost)}</span>` +
              bar(m.r.hardwareUsd, s.price, y.r.hardwareUsd) +
              small(
                `${esc(priceNote(m))}${m.r.hardwareUsdSource ? ` · <a href="${esc(m.r.hardwareUsdSource)}" target="_blank" rel="noopener">source</a>` : ''}`,
              )
            : unknown('price not public') + small(esc(priceNote(m).replace(/^not public: /, ''))),
      },
    ],
  },
];

function title(c, m) {
  const hw = m.hw ? (m.count > 1 ? `${m.count} × ${m.hw.short}` : m.hw.label) : 'No machine';
  const version = c.values.recipe
    ? m.r.recipe
    : m.r.recipe
      ? `${m.r.recipe} (largest that fits)`
      : 'version not chosen';
  const engine = c.engine?.name ?? 'engine not chosen';
  return { hw, spec: `${version} · ${engine}` };
}

function status(m) {
  const { r } = m;
  // Non-breaking spaces keep the mark with its words.
  if (r.fits) return '<span class="cmp-status" data-tone="ok">✓&nbsp;runs&nbsp;(est.)</span>';
  if (r.reasonCode === 'ram_unknown')
    return '<span class="cmp-status" data-tone="unknown">?&nbsp;system RAM not chosen yet</span>';
  return NO_FIT.has(r.reasonCode)
    ? `<span class="cmp-status" data-tone="bad">✕&nbsp;doesn't run: ${esc(r.reason ?? '')}</span>`
    : `<span class="cmp-status" data-tone="unknown">?&nbsp;unknown: ${esc(r.reason ?? '')}</span>`;
}

/** Union of the on-screen boxes of a figure's drawn parts, or null. */
function partsRect(root) {
  const rects = [...root.querySelectorAll('.bench-parts, .bench-part')]
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0);
  if (!rects.length) return null;
  const left = Math.min(...rects.map((r) => r.left));
  const top = Math.min(...rects.map((r) => r.top));
  const right = Math.max(...rects.map((r) => r.right));
  const bottom = Math.max(...rects.map((r) => r.bottom));
  return { left, top, width: right - left, height: bottom - top };
}

/**
 * Mount the view in `host`. `current()` is your build's context; `build(actions)` the context of
 * your build with `actions` applied (no turn). `onSwitch(actions)` commits them. `figure` is the
 * build figure that flies into your column; `aside` the page parts that move out of the way
 * (made inert while the view is open); `dock` stays usable below the view.
 */
export function createCompare(host, { current, build, onSwitch, figure, aside = [], dock }) {
  const uid = Math.random().toString(36).slice(2, 8);
  let entries = []; // [{ key, actions }]
  let active = 0; // column with the roving tab stop
  let returnTo = null;
  let phase = 'closed'; // 'opening' | 'open' | 'closing' | 'closed'
  let timer = 0;
  const thumbs = new Map(); // build key → figure markup
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const moving = () => !reduceMotion.matches;
  const root = document.documentElement;

  const locale = {
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone ?? '',
    language: navigator.language ?? '',
  };
  const loadSaved = () => {
    try {
      return JSON.parse(localStorage.getItem(STORE) ?? 'null');
    } catch {
      return null;
    }
  };
  let saved = loadSaved();
  let price = resolvePrice(saved, locale);

  host.classList.add('cmp');
  host.setAttribute('aria-labelledby', `cmp-t-${uid}`);
  host.innerHTML =
    `<header class="cmp-head">` +
    `<div class="cmp-titles"><h2 class="cmp-title" id="cmp-t-${uid}">Compare builds</h2>` +
    `<p class="cmp-sub"></p></div>` +
    `<div class="cmp-nav">` +
    `<span class="cmp-pos" aria-live="polite"></span>` +
    `<button type="button" class="ib" data-nav="-1" aria-label="Previous build" data-tip="Previous build">${iconSvg('back')}</button>` +
    `<button type="button" class="ib cmp-next" data-nav="1" aria-label="Next build" data-tip="Next build">${iconSvg('back')}</button>` +
    `<button type="button" class="ib" data-close aria-label="Close comparison (Esc)" data-tip="Close comparison (Esc)">${iconSvg('close')}</button>` +
    `</div>` +
    `<p class="cmp-elec"><span class="cmp-elec-text"></span> <button type="button" class="cmp-link" aria-expanded="false" aria-controls="cmp-ef-${uid}">change</button></p>` +
    `<p class="cmp-legend"><span class="cmp-est">est.</span> estimate from the catalog's formulas · ` +
    `<span class="cmp-legend-tick" aria-hidden="true"></span> your build on every bar</p>` +
    `<form class="cmp-elec-form" id="cmp-ef-${uid}" hidden></form>` +
    `</header>` +
    `<div class="cmp-scroller"><div class="cmp-grid">` +
    `<table class="cmp-table"></table>` +
    `<section class="cmp-add" aria-labelledby="cmp-add-${uid}"></section>` +
    `</div></div>`;
  const $ = (sel) => host.querySelector(sel);
  const scroller = $('.cmp-scroller');
  const table = $('.cmp-table');
  const addBox = $('.cmp-add');
  const form = $('.cmp-elec-form');

  // ----- electricity: shown in the header, changed in a small form, remembered -----
  function electricityText() {
    if (price.kind === 'custom')
      return `Electricity: <b>${formatRate(price.perKwh, price.currency)}</b> · your price`;
    if (price.kind === 'unknown')
      return `Electricity: <b>unknown</b> for your time zone${price.zone ? ` (${esc(price.zone)})` : ''}; enter your price`;
    const flag = price.flag ? `, ${price.flag}` : '';
    return (
      `Electricity: <b>${formatRate(price.perKwh, price.currency)}</b> · ${esc(price.label)}, residential ` +
      `(<a href="${esc(price.url)}" target="_blank" rel="noopener" title="${esc(price.sourceTitle)}">${esc(price.sourceName)}, ${esc(price.periodShort)}</a>${flag})` +
      (price.kind === 'auto' ? ' · from your time zone' : '')
    );
  }
  function renderForm() {
    const groups = regionGroups();
    const picked = saved?.region ?? '';
    const custom = price.kind === 'custom';
    form.innerHTML =
      `<label>Region <select name="region">` +
      `<option value=""${!picked && !custom ? ' selected' : ''}>From my time zone (${esc(locale.timeZone || 'unknown')})</option>` +
      groups
        .map(
          (g) =>
            `<optgroup label="${esc(g.label)}">` +
            g.regions
              .map(
                (r) =>
                  `<option value="${esc(r.id)}"${r.id === picked ? ' selected' : ''}>${esc(r.label)} · ${esc(formatRate(r.perKwh, r.currency))}</option>`,
              )
              .join('') +
            `</optgroup>`,
        )
        .join('') +
      `</select></label>` +
      `<span class="cmp-or">or</span>` +
      `<label>My price per kWh <input name="price" type="number" min="0" step="any" inputmode="decimal" placeholder="0.25" value="${custom ? price.perKwh : ''}" /></label>` +
      `<label class="sr-only" for="cmp-cur-${uid}">Currency</label>` +
      `<select name="currency" id="cmp-cur-${uid}">${CURRENCIES.map((c) => `<option${(custom ? price.currency : (price.currency ?? 'USD')) === c ? ' selected' : ''}>${c}</option>`).join('')}</select>` +
      `<button type="submit">Use my price</button>` +
      `<p class="cmp-hint">Household prices from official statistics (EIA, Eurostat, Ofgem); a business tariff is usually lower. Your choice stays in this browser.</p>`;
  }
  function setSaved(next) {
    saved = next;
    if (next) localStorage.setItem(STORE, JSON.stringify(next));
    else localStorage.removeItem(STORE);
    price = resolvePrice(saved, locale);
    update();
  }
  function closeForm(focusLink) {
    form.hidden = true;
    $('.cmp-link').setAttribute('aria-expanded', 'false');
    if (focusLink) $('.cmp-link').focus();
  }
  $('.cmp-link').addEventListener('click', (e) => {
    const open = form.hidden;
    if (open) renderForm();
    form.hidden = !open;
    e.currentTarget.setAttribute('aria-expanded', String(open));
    if (open) form.querySelector('select').focus();
  });
  form.addEventListener('change', (e) => {
    if (e.target.name !== 'region') return;
    setSaved(e.target.value ? { region: e.target.value } : null);
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const value = Number(form.elements.price.value);
    if (!(value > 0)) {
      form.elements.price.focus();
      return;
    }
    setSaved({ custom: value, currency: form.elements.currency.value });
  });

  // ----- the table -----
  const buildKey = (c) => JSON.stringify(c.values);
  function thumb(c) {
    const key = buildKey(c);
    if (!thumbs.has(key)) {
      if (thumbs.size > 24) thumbs.clear();
      // The page's figure already defines the shared cell patterns; a second copy would repeat ids.
      let svg = staticSvg(c, { label: '' });
      if (document.getElementById('bench-kv')) svg = svg.replace(DEFS, '');
      thumbs.set(key, svg);
    }
    return `<div class="cmp-thumb iso" aria-hidden="true">${thumbs.get(key)}</div>`;
  }

  function head(col) {
    const { c, m, index } = col;
    const yours = index < 0;
    const t = title(c, m);
    const ram =
      m.r.reasonCode === 'ram_unknown'
        ? `<div class="cmp-ram" role="group" aria-label="System RAM for this build">` +
          CATALOG.ram
            .map(
              (r) =>
                `<button type="button" data-ram="${r.gb}" data-entry="${index}">${r.gb} GB</button>`,
            )
            .join('') +
          `</div>`
        : '';
    return (
      `<th scope="col" class="cmp-col${yours ? ' cmp-you' : ''}" data-card="${index}" tabindex="-1" ` +
      `aria-label="${esc(`${yours ? 'Your build' : `Compared build ${index + 1}`}: ${t.hw}, ${t.spec}`)}">` +
      `<div class="cmp-col-top"><div class="cmp-col-text">` +
      `<p class="cmp-kicker">${yours ? 'Your build' : `Compared build ${index + 1}`}</p>` +
      `<h3 class="cmp-name">${esc(t.hw)}</h3>` +
      `<p class="cmp-spec">${esc(t.spec)} · ${status(m)}</p>` +
      `</div>${thumb(c)}</div>` +
      ram +
      `<div class="cmp-actions">` +
      (yours
        ? ''
        : `<button type="button" class="cmp-switch" data-switch="${index}">Switch to this build</button>` +
          `<button type="button" class="ib" data-remove="${index}" aria-label="Remove ${esc(t.hw)} from the comparison" data-tip="Remove">${iconSvg('remove')}</button>`) +
      `</div></th>`
    );
  }

  function renderTable(you, y, cols) {
    const all = cols.map((col) => col.m);
    const scale = {
      perStream: maxOf(all.map((m) => (m.r.fits ? m.r.perStreamTps : null))),
      aggregate: maxOf(all.map((m) => (m.r.fits ? m.r.aggregateTps : null))),
      sessions: maxOf(all.map((m) => m.r.maxConcurrency)),
      capacity: maxOf(all.map((m) => m.r.memory.capacityGb)),
      power: maxOf(all.map((m) => m.r.powerW)),
      price: maxOf(all.map((m) => m.r.hardwareUsd)),
    };
    const n = cols.length;
    const conditions = `${ctxText(y.contextTokens)} context, ${sessionsText(y.concurrency)}`;
    const cells = (row) =>
      cols
        .map(({ m, index }) => {
          const html = row.cell(m, y, scale, price);
          const missing = NO_FIT.has(m.r.reasonCode) ? "doesn't run" : 'unknown';
          return `<td class="${index < 0 ? 'cmp-you' : ''}">${html ?? unknown(missing)}</td>`;
        })
        .join('');
    table.style.setProperty('--cmp-n', String(n));
    table.innerHTML =
      `<caption class="sr-only">Builds compared side by side: ${esc(you.model?.name ?? '')}, all at ${conditions}. ` +
      `Each column is a build, each row a figure.</caption>` +
      `<colgroup><col class="cmp-labels" />${'<col class="cmp-build" />'.repeat(n)}</colgroup>` +
      `<thead><tr><td class="cmp-corner"></td>${cols.map(head).join('')}</tr></thead>` +
      // One row group per section; its name heads the first row's label, so it costs no row.
      SECTIONS.map(
        (sec) =>
          `<tbody aria-label="${esc(sec.title)}">` +
          sec.rows
            .map(
              (row, i) =>
                `<tr data-row="${row.key}"${i === 0 ? ' class="cmp-first"' : ''}><th scope="row">` +
                (i === 0 ? `<span class="cmp-sec-name">${esc(sec.title)}</span>` : '') +
                `<span class="cmp-label">${esc(row.label)}${row.est ? ' <abbr class="cmp-est" title="estimate">est.</abbr>' : ''}</span>` +
                `${row.unit ? `<small>${esc(row.unit)}</small>` : ''}</th>${cells(row)}</tr>`,
            )
            .join('') +
          `</tbody>`,
      ).join('') +
      // The rest of the height: the columns run to the bottom of the view.
      `<tbody aria-hidden="true"><tr class="cmp-end"><td></td>${cols.map(({ index }) => `<td class="${index < 0 ? 'cmp-you' : ''}"></td>`).join('')}</tr></tbody>`;
    $('.cmp-sub').innerHTML = `${esc(you.model?.name ?? '')} · all at <b>${conditions}</b>`;
  }

  function renderAdd(shownHw) {
    const free = HARDWARE.filter((h) => !shownHw.has(h.id));
    addBox.innerHTML =
      `<span class="cmp-plus" aria-hidden="true">+</span>` +
      `<h3 id="cmp-add-${uid}">Add a machine</h3>` +
      `<p class="cmp-spec">Your model, context and sessions on other hardware.</p>` +
      (free.length
        ? `<ul class="cmp-add-list">${free
            .map(
              (h) =>
                `<li><button type="button" data-add="set:hw:${esc(h.id)}">${esc(h.label)}<small>${esc(h.sub ?? '')}</small></button></li>`,
            )
            .join('')}</ul>`
        : '<p class="cmp-spec">Every machine in the catalog is in the comparison.</p>');
  }

  /** Column heads, then the add-a-machine column: the stops of sideways scrolling. */
  const columns = () => [...table.querySelectorAll('thead th.cmp-col'), addBox];

  function update() {
    if (phase === 'closed' || phase === 'closing') return;
    const you = current();
    const y = measure(you);
    if (!y) return close();
    const cols = [
      { c: you, m: y, index: -1 },
      ...entries
        .map((e, index) => {
          const c = build(e.actions);
          return { c, m: measure(c), index };
        })
        .filter((col) => col.m),
    ];
    const focused = document.activeElement;
    const keep = table.contains(focused)
      ? (focused.closest('[data-card]')?.dataset.card ?? null)
      : null;
    const left = scroller.scrollLeft;
    renderTable(you, y, cols);
    renderAdd(new Set(cols.map((col) => col.c.values.hw)));
    $('.cmp-elec-text').innerHTML = electricityText();
    fit();
    scroller.scrollLeft = left;
    const list = columns();
    active = Math.min(active, list.length - 1);
    list[active]?.setAttribute('tabindex', '0');
    if (keep != null) list.find((el) => el.dataset.card === keep)?.focus({ preventScroll: true });
    syncPosition();
  }

  // A short window scales the columns down a little (never below 86%) so the whole table fits
  // and the wheel can move sideways; phones scroll up and down by touch instead.
  const grid = $('.cmp-grid');
  const phone = matchMedia('(max-width: 600px)');
  function fit() {
    grid.style.zoom = '';
    scroller.style.scrollPaddingLeft = '';
    if (phone.matches) return;
    grid.style.minHeight = '0';
    const need = grid.scrollHeight;
    grid.style.minHeight = '';
    const z = Math.max(0.86, Math.min(1, scroller.clientHeight / need));
    if (z === 1) return;
    grid.style.zoom = String(z);
    // Builds snap just right of the labels, which are scaled too.
    scroller.style.scrollPaddingLeft = `calc((var(--cmp-label) + 2 * var(--cmp-gap)) * ${z})`;
  }

  // ----- sideways scrolling: stops, position, wheel, keys -----
  const padLeft = () => parseFloat(getComputedStyle(scroller).scrollPaddingLeft) || 0;
  function stops() {
    const box = scroller.getBoundingClientRect();
    const max = scroller.scrollWidth - scroller.clientWidth;
    const pad = padLeft();
    return columns().map((el) =>
      Math.max(
        0,
        Math.min(max, scroller.scrollLeft + el.getBoundingClientRect().left - box.left - pad),
      ),
    );
  }
  const nearest = (list, x) =>
    list.reduce((best, s, i) => (Math.abs(s - x) < Math.abs(list[best] - x) ? i : best), 0);
  function visibleRange() {
    const box = scroller.getBoundingClientRect();
    const from = box.left + padLeft() - 2;
    const seen = columns()
      .map((el, i) => [el.getBoundingClientRect(), i])
      .filter(([r]) => r.left >= from && r.right <= box.right + 2)
      .map(([, i]) => i);
    return { first: seen[0] ?? 0, last: seen.at(-1) ?? seen[0] ?? 0, n: columns().length };
  }
  function syncPosition() {
    const { first, last, n } = visibleRange();
    $('.cmp-pos').textContent =
      first === last ? `${first + 1} of ${n}` : `${first + 1}–${last + 1} of ${n}`;
    const max = scroller.scrollWidth - scroller.clientWidth;
    host.dataset.moreRight = String(scroller.scrollLeft < max - 2);
    host.querySelector('[data-nav="-1"]').disabled = scroller.scrollLeft <= 2;
    host.querySelector('[data-nav="1"]').disabled = scroller.scrollLeft >= max - 2;
  }
  let ticking = false;
  scroller.addEventListener(
    'scroll',
    () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        syncPosition();
      });
    },
    { passive: true },
  );
  const behavior = () => (moving() ? 'smooth' : 'auto');
  function scrollToColumn(i) {
    const list = stops();
    scroller.scrollTo({
      left: list[Math.max(0, Math.min(list.length - 1, i))],
      behavior: behavior(),
    });
  }
  /** Scroll the least that shows column `i` whole: a column off to the left lines up at the left. */
  function reveal(i) {
    const el = columns()[i];
    const box = scroller.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const viewLeft = box.left + padLeft();
    if (r.left >= viewLeft - 2 && r.right <= box.right + 2) return;
    const list = stops();
    if (r.left < viewLeft || r.width > box.right - viewLeft) return scrollToColumn(i);
    const need = scroller.scrollLeft + (r.right - box.right);
    const left = Math.min(list.find((x) => x >= need - 2) ?? list[i], list[i]);
    scroller.scrollTo({ left, behavior: behavior() });
  }
  function show(index, { focus = true, scroll = true } = {}) {
    const list = columns();
    const i = Math.max(0, Math.min(list.length - 1, index));
    list[active]?.setAttribute('tabindex', '-1');
    active = i;
    list[i].setAttribute('tabindex', '0');
    if (scroll) reveal(i);
    if (focus) list[i].focus({ preventScroll: true });
  }

  // A vertical wheel or two-finger scroll moves sideways. A mouse wheel's notches step one build
  // each; a trackpad scrolls freely (its own momentum) and settles on the nearest build.
  let stepTo = null;
  let stepTimer = 0;
  let settleTimer = 0;
  scroller.addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
      if (e.target.closest('select, .cmp-add-list')) return;
      if (scroller.scrollWidth <= scroller.clientWidth) return;
      e.preventDefault();
      const notch = e.deltaMode !== 0 || (Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50);
      if (notch) {
        const list = stops();
        stepTo = Math.max(
          0,
          Math.min(
            list.length - 1,
            (stepTo ?? nearest(list, scroller.scrollLeft)) + Math.sign(e.deltaY),
          ),
        );
        scroller.scrollTo({ left: list[stepTo], behavior: behavior() });
        clearTimeout(stepTimer);
        stepTimer = setTimeout(() => (stepTo = null), 450);
        return;
      }
      host.classList.add('cmp-free');
      scroller.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 16 : 1);
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        const list = stops();
        scroller.scrollTo({ left: list[nearest(list, scroller.scrollLeft)], behavior: behavior() });
        setTimeout(() => host.classList.remove('cmp-free'), moving() ? 420 : 0);
      }, 140);
    },
    { passive: false },
  );

  host.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !host.contains(b)) return;
    if (b.dataset.nav) {
      const { first, last } = visibleRange();
      return show(b.dataset.nav === '1' ? last + 1 : first - 1, { focus: false });
    }
    if (b.hasAttribute('data-close')) return close();
    if (b.dataset.switch != null) return onSwitch(entries[Number(b.dataset.switch)].actions);
    if (b.dataset.remove != null) {
      entries.splice(Number(b.dataset.remove), 1);
      update();
      return show(Number(b.dataset.remove) + 1);
    }
    if (b.dataset.ram != null) {
      const entry = entries[Number(b.dataset.entry)];
      entry.actions = [...entry.actions, `set:ram:${b.dataset.ram}`];
      entry.key = entry.actions.join(' ');
      update();
      return show(Number(b.dataset.entry) + 1);
    }
    if (b.dataset.add) return add([b.dataset.add]);
  });
  scroller.addEventListener('keydown', (e) => {
    if (e.target.closest('input, select, textarea')) return;
    const col = e.target.closest('th.cmp-col, .cmp-add');
    if (!col) return;
    const list = columns();
    const i = list.indexOf(col);
    const to =
      e.key === 'ArrowRight'
        ? i + 1
        : e.key === 'ArrowLeft'
          ? i - 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? list.length - 1
              : null;
    if (to == null) return;
    e.preventDefault();
    show(to);
  });
  scroller.addEventListener('focusin', (e) => {
    const col = e.target.closest('th.cmp-col, .cmp-add');
    const list = columns();
    const i = list.indexOf(col);
    if (i < 0 || i === active) return;
    list[active]?.setAttribute('tabindex', '-1');
    active = i;
    col.setAttribute('tabindex', '0');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || phase === 'closed' || phase === 'closing') return;
    const t = document.activeElement;
    if (t && t !== document.body && !host.contains(t)) return;
    e.preventDefault();
    if (!form.hidden && form.contains(t)) return closeForm(true);
    close();
  });
  const syncDock = () =>
    host.style.setProperty('--cmp-bottom', `${dock?.getBoundingClientRect().height ?? 0}px`);
  addEventListener(
    'resize',
    () => {
      if (phase === 'closed') return;
      syncDock();
      fit();
      syncPosition();
    },
    { passive: true },
  );

  // ----- moving in and out -----
  // The figure flies between its place on the page and your column's thumbnail: a transform from
  // its own drawn parts onto the thumbnail's, so the machine lands where its still picture is.
  function flight() {
    const target = table.querySelector('th.cmp-you .cmp-thumb');
    if (!figure || !target) return null;
    const saved = figure.style.transform;
    figure.style.transition = 'none';
    figure.style.transform = 'none';
    const src = partsRect(figure);
    const box = figure.getBoundingClientRect();
    figure.style.transform = saved;
    const tgt = partsRect(target);
    if (!src || !tgt) return null;
    const s = Math.min(tgt.width / src.width, tgt.height / src.height);
    return {
      origin: `${src.left + src.width / 2 - box.left}px ${src.top + src.height / 2 - box.top}px`,
      transform: `translate(${tgt.left + tgt.width / 2 - (src.left + src.width / 2)}px, ${tgt.top + tgt.height / 2 - (src.top + src.height / 2)}px) scale(${s})`,
    };
  }
  function resetFigure() {
    if (!figure) return;
    figure.classList.remove('cmp-flying', 'cmp-landed');
    figure.style.transform = '';
    figure.style.transformOrigin = '';
    figure.style.transition = '';
  }
  function setAside(on) {
    for (const el of aside) if (el) el.inert = on;
    if (figure) figure.inert = on;
  }

  function open() {
    if (!measure(current())) return; // nothing to compare yet
    clearTimeout(timer);
    if (phase === 'closed') returnTo = document.activeElement;
    phase = 'opening';
    syncDock();
    host.hidden = false;
    host.classList.remove('cmp-leaving');
    host.classList.add('cmp-entering');
    update();
    scroller.scrollLeft = 0;
    root.classList.add('vb-comparing', 'vb-cmp-moving');
    setAside(true);
    const thumb = table.querySelector('th.cmp-you .cmp-thumb');
    const path = moving() ? flight() : null;
    if (path) {
      thumb.classList.add('cmp-thumb-waiting');
      figure.classList.remove('cmp-landed');
      figure.classList.add('cmp-flying');
      figure.style.transformOrigin = path.origin;
      figure.style.transition = '';
    }
    void host.offsetWidth; // start the transitions from the current frame
    host.classList.remove('cmp-entering');
    if (path) figure.style.transform = path.transform;
    timer = setTimeout(() => {
      phase = 'open';
      root.classList.remove('vb-cmp-moving');
      table.querySelector('th.cmp-you .cmp-thumb')?.classList.remove('cmp-thumb-waiting');
      figure?.classList.add('cmp-landed');
    }, moveMs());
  }

  function close() {
    if (phase === 'closed' || phase === 'closing') return;
    clearTimeout(timer);
    const hadFocus = host.contains(document.activeElement);
    phase = 'closing';
    closeForm(false);
    root.classList.add('vb-cmp-moving');
    root.classList.remove('vb-comparing');
    host.classList.add('cmp-leaving');
    const path = moving() ? flight() : null;
    if (path && figure) {
      // Start from the thumbnail, then fly home.
      figure.style.transition = 'none';
      figure.style.transformOrigin = path.origin;
      figure.style.transform = path.transform;
      figure.classList.add('cmp-flying');
      figure.classList.remove('cmp-landed');
      table.querySelector('th.cmp-you .cmp-thumb')?.classList.add('cmp-thumb-waiting');
      void figure.offsetWidth;
      figure.style.transition = '';
      figure.style.transform = 'none';
    } else resetFigure();
    setAside(false);
    if (hadFocus && returnTo?.isConnected) returnTo.focus({ preventScroll: true });
    returnTo = null;
    timer = setTimeout(() => {
      phase = 'closed';
      host.hidden = true;
      host.classList.remove('cmp-leaving');
      root.classList.remove('vb-cmp-moving');
      resetFigure();
      entries = [];
      active = 0;
    }, moveMs());
  }

  /** Open the view with a build made of `actions` added (or shown again if already there). */
  function add(actions = []) {
    const key = actions.join(' ');
    let index = entries.findIndex((e) => e.key === key);
    if (actions.length && index < 0) {
      entries.push({ key, actions });
      index = entries.length - 1;
    }
    const opening = phase === 'closed' || phase === 'closing';
    if (opening) open();
    else update();
    if (phase === 'closed' || phase === 'closing') return;
    // Opening keeps your build in view (the figure is flying into it); later additions scroll to
    // the new column once it exists.
    if (opening) show(index + 1, { scroll: false });
    else requestAnimationFrame(() => show(index + 1));
  }

  return { add, close, update, isOpen: () => phase === 'opening' || phase === 'open' };
}
