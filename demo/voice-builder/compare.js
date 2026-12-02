// Comparison strip: your build beside other builds, one card each, scrolled or swiped sideways.
// A compared build is a list of click actions ("set:hw:m5max") that app.js applies to your build
// through the pure engine without committing a turn, so every card follows your build as it
// changes and the engine re-picks the version and engine as it would. "Switch to this build"
// hands the actions back to app.js, which commits them as a normal click turn.
// Every figure is an estimate from capacity.js (marked est.), a sourced catalog fact (list price)
// or a sourced electricity price (electricity.js); unknown is shown as unknown, never as 0.
import { capacityOf } from './capacity.js';
import { CATALOG } from './providers.js';
import { DEFS, staticSvg } from './bench/build.js';
import { iconSvg } from './icons.js';
import { CURRENCIES, formatMoney, formatRate, regionGroups, resolvePrice } from './electricity.js';

const A = CATALOG.assumptions;
const HARDWARE = CATALOG.hardware;
const DAYS_PER_MONTH = 365 / 12;
const STORE = 'vb.electricity';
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

/**
 * Everything one card shows, from a build's context: capacity at the build's own context and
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
  power: { more: 'more power', less: 'less power', better: 'lower' },
  cost: { more: 'dearer', less: 'cheaper', better: 'lower' },
};

/** Card rows, in order; each card fills the same rows so they line up (CSS subgrid). */
const ROWS = ['speed', 'total', 'sessions', 'ctx', 'memory', 'power', 'energy', 'price'];

function title(c, m) {
  const hw = m.hw ? (m.count > 1 ? `${m.count} × ${m.hw.short}` : m.hw.label) : 'No machine';
  const version = c.values.recipe
    ? m.r.recipe
    : m.r.recipe
      ? `${m.r.recipe} (largest that fits; not chosen)`
      : 'version not chosen';
  const engine = c.engine?.name ?? 'engine not chosen';
  return { hw, sub: `${c.model?.name ?? ''} · ${version} · ${engine}` };
}

/** One card's body rows as [label, html] pairs; `y` is your build's measure for differences. */
function rows(m, y, price) {
  const { r } = m;
  const runs = r.fits;
  const no = NO_FIT.has(r.reasonCode);
  const missing = (what = 'unknown') =>
    `<span class="cmp-u">${no ? "doesn't run" : esc(what)}</span>`;
  const est = '<abbr class="cmp-est" title="estimate">est.</abbr>';
  const d = (key, x, base) => (y ? delta(x, base, DIFF[key]) : '');
  const out = {};
  const sessions = m.concurrency === 1 ? '1 session' : `${num(m.concurrency)} sessions`;

  out.speed = [
    `Speed per session ${est}`,
    runs && r.perStreamTps != null
      ? `<b>${tps(r.perStreamTps)}</b> tok/s ${d('speed', r.perStreamTps, y?.r.perStreamTps)}`
      : missing(),
  ];
  out.total = [
    `Total at ${sessions} ${est}`,
    runs && r.aggregateTps != null
      ? `<b>${tps(r.aggregateTps)}</b> tok/s ${d('speed', r.aggregateTps, y?.r.aggregateTps)}`
      : missing(),
  ];
  out.sessions = [
    `Max sessions at ${ctxText(m.contextTokens)} ${est}`,
    r.maxConcurrency != null
      ? `<b>${num(r.maxConcurrency)}</b>${r.limitedBy ? ` (${r.limitedBy} limit)` : ''} ${d('sessions', r.maxConcurrency, y?.r.maxConcurrency)}` +
        (r.usableConcurrency != null
          ? `<small>${num(r.usableConcurrency)} at ≥ ${A.minUsableTps} tok/s each</small>`
          : '')
      : `<span class="cmp-u">unknown</span>`,
  ];
  const fitting = m.contexts.filter((x) => x.fits).map((x) => ctxText(x.tokens));
  const unknown = m.contexts.filter((x) => x.fits == null).map((x) => ctxText(x.tokens));
  out.ctx = [
    `Context windows at ${sessions} ${est}`,
    (m.largest
      ? `Largest <b>${ctxText(m.largest)}</b> ${d('ctx', m.largest, y?.largest || null)}`
      : m.largest === 0
        ? '<span class="cmp-u">none fits</span>'
        : '<span class="cmp-u">unknown</span>') +
      (fitting.length ? `<small>fits: ${fitting.join(' · ')}</small>` : '') +
      (unknown.length ? `<small>unknown: ${unknown.join(' · ')}</small>` : ''),
  ];
  const mem = r.memory;
  out.memory = [
    `Memory used ${est}`,
    mem.usedGb != null && mem.capacityGb != null
      ? `<b>${gbText(mem.usedGb)}</b> of ${gbText(mem.capacityGb)} GB` +
        (mem.offloadedGb > 0 ? `<small>+ ${gbText(mem.offloadedGb)} GB in system RAM</small>` : '')
      : `<span class="cmp-u">unknown</span>`,
  ];
  out.power = [
    `Power draw, rated max ${est}`,
    r.powerW != null
      ? `up to <b>${num(r.powerW)}</b> W ${d('power', r.powerW, y?.r.powerW)}`
      : '<span class="cmp-u">unknown</span>',
  ];
  const perHour =
    r.powerW != null && price.perKwh != null ? (r.powerW / 1000) * price.perKwh : null;
  const yHour =
    y?.r.powerW != null && price.perKwh != null ? (y.r.powerW / 1000) * price.perKwh : null;
  const money = (x) => formatMoney(x, price.currency);
  out.energy = [
    `Electricity at full power ${est}`,
    perHour != null
      ? `<b>${money(perHour)}</b> an hour ${d('cost', perHour, yHour)}` +
        `<small>${money(perHour * 8 * DAYS_PER_MONTH)}/month at 8 h/day · ` +
        `${money(perHour * 24 * DAYS_PER_MONTH)} at 24 h/day</small>`
      : `<span class="cmp-u">${r.powerW == null ? 'unknown (power unknown)' : 'unknown (enter your electricity price above)'}</span>`,
  ];
  out.price = [
    'List price',
    r.hardwareUsd != null
      ? `<b>${formatMoney(r.hardwareUsd, 'USD')}</b> ${d('cost', r.hardwareUsd, y?.r.hardwareUsd)}` +
        `<small>${esc(r.hardwareUsdNote ?? '')}${r.hardwareUsdSource ? ` · <a href="${esc(r.hardwareUsdSource)}" target="_blank" rel="noopener">source</a>` : ''}</small>`
      : `<span class="cmp-u">price not public</span>${r.hardwareUsdNote ? `<small>${esc(r.hardwareUsdNote.replace(/^not public: /, ''))}</small>` : ''}`,
  ];
  return out;
}

function status(m) {
  const { r } = m;
  if (r.fits) return '<p class="cmp-status" data-tone="ok">Runs this build (est.)</p>';
  if (r.reasonCode === 'ram_unknown')
    return '<p class="cmp-status" data-tone="unknown">System RAM not chosen yet</p>';
  return `<p class="cmp-status" data-tone="${NO_FIT.has(r.reasonCode) ? 'bad' : 'unknown'}">${NO_FIT.has(r.reasonCode) ? "Doesn't run" : 'Unknown'}: ${esc(r.reason ?? '')}</p>`;
}

/**
 * Mount the strip in `host`. `current()` is your build's context; `build(actions)` the context of
 * your build with `actions` applied (no turn). `onSwitch(actions)` commits them; `onLayout()` is
 * called whenever the strip opens, closes or changes size, so the figure can make room.
 */
export function createCompare(host, { current, build, onSwitch, onLayout = () => {} }) {
  const uid = Math.random().toString(36).slice(2, 8);
  let entries = []; // [{ key, actions }]
  let active = 0; // card with the roving tab stop
  let returnTo = null;
  const thumbs = new Map(); // build key → figure markup
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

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
    `<h2 class="cmp-title" id="cmp-t-${uid}">Compare builds</h2>` +
    `<p class="cmp-sub"></p>` +
    `<div class="cmp-nav">` +
    `<span class="cmp-pos" aria-live="polite"></span>` +
    `<button type="button" class="ib" data-nav="-1" aria-label="Previous build" data-tip="Previous build">${iconSvg('back')}</button>` +
    `<button type="button" class="ib cmp-next" data-nav="1" aria-label="Next build" data-tip="Next build">${iconSvg('back')}</button>` +
    `<button type="button" class="ib" data-close aria-label="Close comparison (Esc)" data-tip="Close comparison (Esc)">${iconSvg('close')}</button>` +
    `</div>` +
    `<p class="cmp-elec"><span class="cmp-elec-text"></span> <button type="button" class="cmp-link" aria-expanded="false" aria-controls="cmp-ef-${uid}">change</button></p>` +
    `<form class="cmp-elec-form" id="cmp-ef-${uid}" hidden></form>` +
    `</header>` +
    `<div class="cmp-scroller"><ol class="cmp-track" aria-label="Builds side by side"></ol></div>`;
  const $ = (sel) => host.querySelector(sel);
  const track = $('.cmp-track');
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
  $('.cmp-link').addEventListener('click', (e) => {
    const open = form.hidden;
    if (open) renderForm();
    form.hidden = !open;
    e.currentTarget.setAttribute('aria-expanded', String(open));
    if (open) form.querySelector('select').focus();
    onLayout();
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

  // ----- cards -----
  const buildKey = (c) => JSON.stringify(c.values);
  function thumb(c, label) {
    const key = buildKey(c);
    if (!thumbs.has(key)) {
      if (thumbs.size > 24) thumbs.clear();
      // The page's figure already defines the shared cell patterns; a second copy would repeat ids.
      let svg = staticSvg(c, { label });
      if (document.getElementById('bench-kv')) svg = svg.replace(DEFS, '');
      thumbs.set(key, svg);
    }
    return `<div class="cmp-thumb iso" aria-hidden="true">${thumbs.get(key)}</div>`;
  }

  function card(c, m, y, index) {
    const t = title(c, m);
    const id = `cmp-c-${uid}-${index}`;
    const yours = index < 0;
    const body = rows(m, y, price);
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
      `<li class="cmp-card${yours ? ' cmp-yours' : ''}" tabindex="-1" aria-labelledby="${id}" data-card="${index}">` +
      thumb(c, `${t.hw}, ${t.sub}`) +
      `<div class="cmp-card-head"><p class="cmp-kicker">${yours ? 'Your build' : `Compared build ${index + 1}`}</p>` +
      `<h3 id="${id}">${esc(t.hw)}</h3><p class="cmp-card-sub">${esc(t.sub)}</p></div>` +
      `<div class="cmp-card-status">${status(m)}${ram}</div>` +
      `<div class="cmp-actions">` +
      (yours
        ? '<span class="cmp-pin">Other cards: differences from this one.</span>'
        : `<button type="button" class="cmp-switch" data-switch="${index}">Switch to this build</button>` +
          `<button type="button" class="ib" data-remove="${index}" aria-label="Remove ${esc(t.hw)} from the comparison" data-tip="Remove">${iconSvg('remove')}</button>`) +
      `</div>` +
      ROWS.map(
        (k) =>
          `<div class="cmp-row" data-row="${k}"><span class="cmp-k">${body[k][0]}</span><span class="cmp-v">${body[k][1]}</span></div>`,
      ).join('') +
      `</li>`
    );
  }

  function addCard(shownHw) {
    const free = HARDWARE.filter((h) => !shownHw.has(h.id));
    return (
      `<li class="cmp-card cmp-add" tabindex="-1" aria-labelledby="cmp-add-${uid}" data-card="add">` +
      `<div class="cmp-add-head"><span class="cmp-plus" aria-hidden="true">+</span>` +
      `<h3 id="cmp-add-${uid}">Compare another machine</h3>` +
      `<p class="cmp-card-sub">Your model, context and sessions on other hardware.</p></div>` +
      (free.length
        ? `<ul class="cmp-add-list">${free
            .map(
              (h) =>
                `<li><button type="button" data-add="set:hw:${esc(h.id)}">${esc(h.label)}<small>${esc(h.sub ?? '')}</small></button></li>`,
            )
            .join('')}</ul>`
        : '<p class="cmp-card-sub">Every machine in the catalog is on the strip.</p>') +
      `</li>`
    );
  }

  function cards() {
    return [...track.querySelectorAll(':scope > .cmp-card')];
  }

  function update() {
    if (host.hidden) return;
    const you = current();
    const y = measure(you);
    if (!y) return close();
    const alts = entries.map((e) => {
      const c = build(e.actions);
      return { e, c, m: measure(c) };
    });
    const focused = document.activeElement;
    const keep =
      host.contains(focused) && track.contains(focused)
        ? (focused.closest('[data-card]')?.dataset.card ?? null)
        : null;
    const scroll = track.parentElement.scrollLeft;
    const shownHw = new Set([you.values.hw, ...alts.map((a) => a.c.values.hw)]);
    track.innerHTML =
      card(you, y, null, -1) +
      alts.map((a, i) => (a.m ? card(a.c, a.m, y, i) : '')).join('') +
      addCard(shownHw);
    track.style.setProperty('--cmp-rows', String(ROWS.length + 4));
    $('.cmp-sub').innerHTML =
      `${esc(you.model?.name ?? '')}, ${ctxText(y.contextTokens)} context, ${y.concurrency === 1 ? '1 session' : `${num(y.concurrency)} sessions`} on every machine; ` +
      `est. = estimate from the catalog's formulas.`;
    $('.cmp-elec-text').innerHTML = electricityText();
    track.parentElement.scrollLeft = scroll;
    const list = cards();
    active = Math.min(active, list.length - 1);
    list[active]?.setAttribute('tabindex', '0');
    if (keep != null) list.find((el) => el.dataset.card === keep)?.focus({ preventScroll: true });
    syncPosition();
    onLayout();
  }

  // ----- scrolling: arrows, buttons, position and edge hints -----
  const scroller = track.parentElement;
  function visibleRange() {
    const box = scroller.getBoundingClientRect();
    const list = cards();
    const seen = list
      .map((el, i) => [el.getBoundingClientRect(), i])
      .filter(([r]) => r.left >= box.left - 2 && r.right <= box.right + 2)
      .map(([, i]) => i);
    return { list, first: seen[0] ?? 0, last: seen.at(-1) ?? 0 };
  }
  function syncPosition() {
    const { list, first, last } = visibleRange();
    const n = list.length;
    $('.cmp-pos').textContent = n
      ? first === last
        ? `${first + 1} of ${n}`
        : `${first + 1}–${last + 1} of ${n}`
      : '';
    const max = scroller.scrollWidth - scroller.clientWidth;
    host.dataset.moreLeft = String(scroller.scrollLeft > 2);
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
  const behavior = () => (reduceMotion.matches ? 'auto' : 'smooth');
  function show(index, focus = true) {
    const list = cards();
    const i = Math.max(0, Math.min(list.length - 1, index));
    list[active]?.setAttribute('tabindex', '-1');
    active = i;
    list[i].setAttribute('tabindex', '0');
    list[i].scrollIntoView({ behavior: behavior(), block: 'nearest', inline: 'nearest' });
    if (focus) list[i].focus({ preventScroll: true });
  }
  host.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || !host.contains(b)) return;
    if (b.dataset.nav) {
      const { first, last } = visibleRange();
      return show(b.dataset.nav === '1' ? last + 1 : first - 1, false);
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
  track.addEventListener('keydown', (e) => {
    if (e.target.closest('input, select, textarea')) return;
    const card = e.target.closest('.cmp-card');
    if (!card) return;
    const i = cards().indexOf(card);
    const to =
      e.key === 'ArrowRight'
        ? i + 1
        : e.key === 'ArrowLeft'
          ? i - 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? cards().length - 1
              : null;
    if (to == null) return;
    e.preventDefault();
    show(to);
  });
  track.addEventListener('focusin', (e) => {
    const card = e.target.closest('.cmp-card');
    const i = cards().indexOf(card);
    if (i < 0 || i === active) return;
    cards()[active]?.setAttribute('tabindex', '-1');
    active = i;
    card.setAttribute('tabindex', '0');
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || host.hidden) return;
    const t = document.activeElement;
    if (t && t !== document.body && !host.contains(t)) return;
    if (!form.hidden && form.contains(t)) {
      form.hidden = true;
      $('.cmp-link').setAttribute('aria-expanded', 'false');
      $('.cmp-link').focus();
      onLayout();
      return;
    }
    e.preventDefault();
    close();
  });
  addEventListener('resize', () => !host.hidden && syncPosition(), { passive: true });

  // ----- open, add, close -----
  /** Open the strip with a build made of `actions` added (or shown again if already there). */
  function add(actions = []) {
    const opening = host.hidden;
    if (opening) {
      returnTo = document.activeElement;
      host.hidden = false;
    }
    const key = actions.join(' ');
    let index = entries.findIndex((e) => e.key === key);
    if (actions.length && index < 0) {
      entries.push({ key, actions });
      index = entries.length - 1;
    }
    update();
    if (host.hidden) return; // nothing to compare yet
    if (opening) host.scrollIntoView({ behavior: behavior(), block: 'nearest' });
    show(index + 1);
  }
  function close() {
    if (host.hidden) return;
    const hadFocus = host.contains(document.activeElement);
    host.hidden = true;
    form.hidden = true;
    $('.cmp-link').setAttribute('aria-expanded', 'false');
    entries = [];
    active = 0;
    onLayout();
    if (hadFocus && returnTo?.isConnected) returnTo.focus({ preventScroll: true });
    returnTo = null;
  }

  return { add, close, update, isOpen: () => !host.hidden };
}
