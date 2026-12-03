// Shared words and sources for candidates of any route (the routes contract's c.shortlist items:
// plans, API quotes, provider endpoints, rentals, local builds): the cost at this use, its key
// facts, the privacy line, and every number's source (URL, checked date, status). Pure helpers for
// the rail, the comparison view and the data sheet; createSourcePop() is the one DOM part: the
// "Show source" popover, a small non-modal dialog with the source link, date and status.
// Unknown stays "unknown" with its reason, never 0; an inferred value says it is inferred.

export const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

/** Money in the candidate's own currency (no conversion): cents only when there are cents. */
export function money(amount, currency) {
  if (amount == null || !Number.isFinite(Number(amount))) return null;
  const n = Number(amount);
  const cents = Math.round(n * 100) % 100 !== 0 && n < 1000;
  if (!currency) return n.toLocaleString('en-US', { maximumFractionDigits: cents ? 2 : 0 });
  try {
    return n.toLocaleString('en-US', {
      style: 'currency',
      currency,
      minimumFractionDigits: cents ? 2 : 0,
      maximumFractionDigits: cents ? 2 : 0,
    });
  } catch {
    return `${n.toFixed(cents ? 2 : 0)} ${currency}`;
  }
}

export const ROUTE_WORD = {
  assistant_app: 'App plan',
  model_api: 'Model API',
  hosted_weights: 'Provider endpoint',
  rented_gpu: 'Rented GPU',
  own_device: 'Run it yourself',
};
export const KIND_WORD = {
  plan: 'App plan',
  api: 'Model API',
  endpoint: 'Provider endpoint',
  rental: 'Rented GPU',
  local: 'Run it yourself',
};

const STATUS_WORD = {
  sourced: 'Sourced',
  inferred: 'Inferred (not stated by the source)',
  unknown: 'Unknown',
  verified: 'Verified',
  estimated: 'Estimate',
  user_supplied: 'You said so',
  derived: 'Worked out here',
};
export const statusWord = (status) => STATUS_WORD[status] ?? (status ? String(status) : 'Unknown');

/** A label as it starts a line ("context" → "Context"). */
export const labelOf = (f) => {
  const s = String(f?.label ?? f?.key ?? '');
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/** A value that may itself be a fact ({ value, … }) or a plain value. */
const plain = (v) => (v && typeof v === 'object' && 'value' in v ? v.value : v);

/**
 * A fact's value in words, or null when it has none (the caller says "unknown"): money for a
 * currency unit, the price line's quantity × rate when it carries them.
 */
export function factValue(f) {
  const raw = plain(f?.value);
  if (raw == null || raw === '' || typeof raw === 'object') return null;
  // The route's own words for a value (a GPU's label rather than its id) win.
  if (f.display != null && f.display !== '') return String(f.display);
  const n = typeof raw === 'number' ? raw : null;
  let v;
  if (n != null && /^[A-Z]{3}$/.test(f.unit ?? '')) v = money(n, f.unit);
  else if (n != null)
    v = `${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}${f.unit ? ` ${f.unit}` : ''}`;
  else v = `${raw}${f.unit ? ` ${f.unit}` : ''}`;
  if (f.quantity != null && f.rate != null)
    v += ` (${Number(f.quantity).toLocaleString('en-US', { maximumFractionDigits: 2 })}${f.quantityUnit ? ` ${f.quantityUnit}` : ''} × ${f.rate}${f.rateUnit ? ` ${f.rateUnit}` : ''})`;
  return v;
}

/**
 * A value as a newcomer reads it: the parenthetical notes and the explanation after a dash go
 * (they stay in the source popover), the first letter capitalised. "yes — chat assistant (listed
 * on the plan page)" → "Yes"; "not published (pricing matrix …)" → "Not published".
 */
export function plainValue(text) {
  if (text == null) return null;
  let s = String(text);
  for (let prev = ''; prev !== s;) {
    prev = s;
    s = s.replace(/\s*\([^()]*\)/g, '');
  }
  s = s.split(/\s+[—–]\s+/)[0].trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : null;
}

/**
 * The "good for" line: whether the option is stated to cover the need the person named, from
 * its `need_<id>` fact; `forNeed` is the need in words ("for help with writing and emails").
 * null when no need was stated or the option has no fact for it.
 */
export function goodFor(cand, need, forNeed) {
  const f = need ? cand.facts?.find((x) => x.key === `need_${need}`) : null;
  if (!f) return null;
  const what = forNeed ?? `for ${String(f.label ?? need).toLowerCase()}`;
  const v = plainValue(factValue(f));
  if (v && /^yes\b/i.test(v)) return { text: `Good ${what}`, fact: f };
  if (v && /^no\b/i.test(v)) return { text: `Not ${what}`, fact: f };
  return { text: `Not confirmed ${what}`, fact: f };
}

/** The line under a candidate's title: its own subtitle, else its vendor when that adds words. */
export const subtitleOf = (cand) =>
  cand.subtitle ?? (cand.vendor && cand.vendor !== cand.title ? cand.vendor : null);

// A cost's basis given as a short code (the route's words are preferred when it has them).
const BASIS_WORD = {
  usage: 'at your requests and tokens',
  hours: 'at your hours a month',
  electricity: 'electricity at your use',
  hardware: 'hardware price',
  annual: 'paid for the year up front',
};
const basisOf = (b) => (b ? (BASIS_WORD[b] ?? b) : '');

/**
 * The cost at this use as words: `main` (the figure or "unknown"), `period`, `sub` (the basis or
 * the reason), `partial` (a known subtotal with named unknowns), `amount` and `currency` for
 * comparisons, `complete` when a difference may be worded against another complete cost.
 */
export function costText(mc, market = null) {
  if (market?.unknown)
    return {
      main: 'unknown',
      sub: 'Price for your market unknown',
      unknown: true,
      complete: false,
    };
  if (!mc) return { main: 'unknown', sub: 'No cost found for this use', unknown: true };
  const unknowns = (mc.unknowns ?? []).filter(Boolean);
  if (mc.amount == null)
    return {
      main: 'unknown',
      sub: unknowns.length
        ? `Unknown: ${unknowns.join(', ')}`
        : basisOf(mc.basis) || 'No published price',
      basis: basisOf(mc.basis),
      unknown: true,
      complete: false,
    };
  // Usage that rounds to nothing still costs something: only a plan that costs nothing reads $0.
  const figure = mc.amount > 0 && mc.amount < 0.01 ? 'under 1¢' : money(mc.amount, mc.currency);
  if (mc.partial || unknowns.length)
    return {
      main: `${figure}+`,
      period: '/month',
      sub: `Known so far; not included: ${unknowns.length ? unknowns.join(', ') : 'some costs'}`,
      basis: basisOf(mc.basis),
      partial: true,
      amount: mc.amount,
      currency: mc.currency,
      complete: false,
    };
  return {
    main: figure,
    period: '/month',
    sub: basisOf(mc.basis),
    basis: basisOf(mc.basis),
    amount: mc.amount,
    currency: mc.currency,
    complete: true,
  };
}

/** Upfront cash: none, a figure, or unknown with its basis. */
export function upfrontText(up) {
  if (up == null) return { main: 'none', sub: 'Nothing to buy up front', none: true };
  if (up.amount == null)
    return { main: 'unknown', sub: basisOf(up.basis) || 'No published price', unknown: true };
  return {
    main: money(up.amount, up.currency),
    sub: basisOf(up.basis),
    amount: up.amount,
    currency: up.currency,
    complete: true,
  };
}

/** A privacy field as words: a plain value, or a fact object's value ("inferred" said so). */
function fieldText(v) {
  const x = plain(v);
  if (x == null || x === '' || typeof x === 'object') return null;
  return v?.status === 'inferred' ? `${x} (inferred)` : String(x);
}
/** Training and retention as short lines ("Training: off", "Kept: 30 days"); absent ones left out. */
export function privacyLines(p) {
  return [
    fieldText(p?.trainingDefault) && `Training: ${fieldText(p.trainingDefault)}`,
    fieldText(p?.retention) && `Kept: ${fieldText(p.retention)}`,
  ].filter(Boolean);
}

/**
 * The privacy line: the summary, else composed from who receives the data and the sourced
 * training and retention fields; "unknown" when there is nothing (never a reassurance).
 */
export function privacyText(p, cand = null) {
  if (p?.summary) return p.summary;
  const to = cand?.vendor && cand.kind !== 'local' ? `Goes to ${cand.vendor}` : null;
  const lines = privacyLines(p).map((l) => l.charAt(0).toLowerCase() + l.slice(1));
  if (!lines.length)
    return to ? `${to}; what happens to it: unknown` : 'Where your data goes: unknown';
  return [to, ...lines]
    .filter(Boolean)
    .join('; ')
    .replace(/^./, (ch) => ch.toUpperCase());
}

/** The card's key facts: the first `n`, in the order the route gives them. */
export function keyFacts(cand, n = 3) {
  return (cand.facts ?? []).slice(0, n);
}

/** A fact's sources as a list (one fact cites one URL; a cost may cite several rows). */
export const factSources = (f) =>
  f?.source
    ? [{ label: f.label, url: f.source, checked: f.checked, status: f.status, note: f.note }]
    : [];
export const costSources = (x) => (x?.sources ?? []).filter((s) => s?.url);
/** The privacy record's source, and each of its fields' own sources when they are facts. */
export function privacySources(p) {
  if (!p) return [];
  const out = [];
  const add = (s) => s.url && !out.some((o) => o.url === s.url) && out.push(s);
  if (p.source)
    add({
      label: 'Privacy terms',
      url: p.source,
      checked: p.checked,
      status: /inferred/i.test(`${p.summary ?? ''}`) ? 'inferred' : 'sourced',
    });
  for (const [field, label] of [
    ['trainingDefault', 'Training default'],
    ['retention', 'Retention'],
    ['optOut', 'Opt-out'],
  ]) {
    const f = p[field];
    if (f && typeof f === 'object' && f.source)
      add({ label, url: f.source, checked: f.checked, status: f.status, note: f.note });
  }
  return out;
}

/** The slot a candidate's action sets ("set:hostedPlan:x" → "hostedPlan"). */
export const actionSlot = (action) => /^set:([^:]+):/.exec(action ?? '')?.[1] ?? null;

/** Every source a candidate cites, de-duplicated by URL (the data sheet's footer). */
export function allSources(cand) {
  const out = [];
  const add = (s) => s?.url && !out.some((o) => o.url === s.url) && out.push(s);
  costSources(cand.monthlyCost).forEach(add);
  costSources(cand.upfront).forEach(add);
  for (const f of cand.facts ?? []) factSources(f).forEach(add);
  privacySources(cand.privacy).forEach(add);
  if (cand.hourly?.source)
    add({
      label: 'Hourly rate',
      url: cand.hourly.source,
      checked: cand.hourly.checked,
      status: 'sourced',
    });
  return out;
}

const hostPath = (url) => {
  try {
    const u = new URL(url);
    const path = u.pathname.replace(/\/$/, '');
    return `${u.hostname.replace(/^www\./, '')}${path.length > 32 ? `${path.slice(0, 31)}…` : path}`;
  } catch {
    return String(url);
  }
};

/**
 * "Show source" button for a number or policy line; the caller keeps the entry under `key`.
 * With no source the popover still opens and says the source is unknown (or how it is derived).
 */
export function sourceButton(key, label) {
  return (
    `<button type="button" class="src-b" data-src="${esc(key)}" aria-haspopup="dialog" aria-expanded="false" aria-label="${esc(`Show source: ${label}`)}" data-tip="Show source">` +
    `<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M6.5 9.5l3-3M7 4.6l1.2-1.2a2.6 2.6 0 013.7 3.7L10.7 8.3M9 11.4l-1.2 1.2a2.6 2.6 0 01-3.7-3.7L5.3 7.7"/></svg>` +
    `</button>`
  );
}

/**
 * The source popover: one per page. `open(button, entry)` shows `entry` ({ title, value, sources:
 * [{ label, url, checked, status, note }] }) beside the button and moves focus into it; Escape,
 * the close button or a click outside closes it and returns focus to the button.
 */
export function createSourcePop(doc = document) {
  const pop = doc.createElement('div');
  pop.className = 'src-pop';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-modal', 'false');
  pop.hidden = true;
  const titleId = `src-pop-${Math.random().toString(36).slice(2, 8)}`;
  pop.setAttribute('aria-labelledby', titleId);
  doc.body.append(pop);
  let owner = null;

  function place() {
    if (!owner?.isConnected) return;
    const r = owner.getBoundingClientRect();
    const pw = pop.offsetWidth;
    const ph = pop.offsetHeight;
    const vw = doc.documentElement.clientWidth;
    const vh = doc.documentElement.clientHeight;
    let left = r.left + r.width / 2 - pw / 2;
    left = Math.max(8, Math.min(vw - pw - 8, left));
    let top = r.bottom + 8;
    if (top + ph > vh - 8) top = Math.max(8, r.top - ph - 8);
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  function close({ focus = true } = {}) {
    if (pop.hidden) return;
    pop.hidden = true;
    const b = owner;
    owner = null;
    b?.setAttribute('aria-expanded', 'false');
    if (focus && b?.isConnected) b.focus({ preventScroll: true });
  }

  function open(button, entry) {
    if (owner === button && !pop.hidden) return close();
    owner?.setAttribute('aria-expanded', 'false');
    owner = button;
    const list = entry.sources?.length
      ? entry.sources
          .map(
            (s) =>
              `<li class="src-row">` +
              (entry.sources.length > 1 && s.label ? `<p class="src-l">${esc(s.label)}</p>` : '') +
              `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(hostPath(s.url))}<span class="src-sr"> (opens in a new tab)</span></a>` +
              `<dl class="src-dl"><dt>Checked</dt><dd>${esc(s.checked ?? 'unknown')}</dd>` +
              `<dt>Status</dt><dd data-status="${esc(s.status ?? 'unknown')}">${esc(statusWord(s.status))}</dd></dl>` +
              (s.note ? `<p class="src-note">${esc(s.note)}</p>` : '') +
              `</li>`,
          )
          .join('')
      : entry.derived
        ? `<li class="src-row"><p class="src-note"><b>Worked out here, not quoted:</b> ${esc(entry.derived)}</p></li>`
        : `<li class="src-row"><p class="src-note">Source unknown: no source URL and check date for this figure, so treat it as unknown.</p></li>`;
    pop.innerHTML =
      `<div class="src-head"><p class="src-t" id="${titleId}">${esc(entry.title)}</p>` +
      `<button type="button" class="src-x" aria-label="Close source">×</button></div>` +
      (entry.value ? `<p class="src-v">${esc(entry.value)}</p>` : '') +
      `<ul class="src-list" role="list">${list}</ul>` +
      (entry.derived && entry.sources?.length
        ? `<p class="src-note"><b>Worked out here:</b> ${esc(entry.derived)}</p>`
        : '');
    pop.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    place();
    (pop.querySelector('a') ?? pop.querySelector('.src-x')).focus({ preventScroll: true });
  }

  pop.addEventListener('click', (e) => {
    if (e.target.closest('.src-x')) close();
  });
  pop.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  });
  doc.addEventListener(
    'pointerdown',
    (e) => {
      if (!pop.hidden && !pop.contains(e.target) && !owner?.contains(e.target))
        close({ focus: false });
    },
    true,
  );
  pop.addEventListener('focusout', (e) => {
    if (
      !pop.hidden &&
      e.relatedTarget &&
      !pop.contains(e.relatedTarget) &&
      e.relatedTarget !== owner
    )
      close({ focus: false });
  });
  addEventListener('resize', place, { passive: true });
  doc.addEventListener('scroll', place, { capture: true, passive: true });

  return { open, close, isOpenFor: (b) => owner === b && !pop.hidden };
}

let shared = null;
/** The page's one source popover (created on first use). */
export const sourcePop = () => (shared ??= createSourcePop());
