// Shared words and sources for candidates of any route (the routes contract's c.shortlist items:
// plans, API quotes, provider endpoints, rentals, local builds): the cost at this use, its key
// facts, the privacy line, and every number's source (URL, checked date, status). Pure helpers for
// the rail, the comparison view and the data sheet; createSourcePop() is the one DOM part: the
// "Show source" popover, a small non-modal dialog with the source link, date and status.
// Unknown stays "unknown" with its reason, never 0; an inferred value says it is inferred.
import { impliedRequirements } from './offers.js';
import { freshnessLabel } from './offers/sources.js';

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
  own_server: 'Your own server',
  buy_or_colo: 'Buy servers',
  hybrid: 'Split across two ways',
};
export const KIND_WORD = {
  plan: 'App plan',
  api: 'Model API',
  endpoint: 'Provider endpoint',
  rental: 'Rented GPU',
  local: 'Run it yourself',
  system: 'Server to buy',
};

const STATUS_WORD = {
  vendor_states: 'Vendor states (not independently checked)',
  reference: 'Market reference, not a price',
  range: 'Published range, not a quote',
  user: 'You set this',
  assumed: 'Assumption',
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
  // A server you buy runs where you put it: the seller never receives your data.
  if (cand?.kind === 'system') return 'Stays on the servers you run (the seller gets no data)';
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
  if (cand.license?.source)
    add({
      label: 'Seat price',
      url: cand.license.source,
      checked: cand.license.checked ?? null,
      status: 'sourced',
    });
  for (const f of cand.admin ?? []) factSources(f).forEach(add);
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

// ---------- teams, regulated data, on-prem and hybrid (phase 3) ----------
// Requirements are worded as what a buyer must have; outcomes as what the vendor states, never as
// a verdict ("compliant", "approved", "safe" are not words this tool uses).

/**
 * The requirements that apply: the ones stated, plus those the data class implies (offers.js:
 * health data needs a signed BAA even when nobody named it).
 */
export const wantedRequirements = (routes) => [
  ...new Set([...(routes?.requirements ?? []), ...impliedRequirements(routes?.dataClass)]),
];
/** A requirement key in words. */
export const REQ_WORD = {
  sso: 'Single sign-on (SSO)',
  scim: 'Automatic user provisioning (SCIM)',
  audit_logs: 'Audit logs',
  retention_controls: 'Retention controls',
  residency_us: 'Data stored in the US',
  residency_eu: 'Data stored in the EU',
  baa: 'Signed health-data agreement (BAA)',
  no_training: 'Not used to train models',
  dpa: 'Data processing agreement (DPA)',
  fedramp_moderate: 'FedRAMP Moderate',
};
export const reqWord = (req) => REQ_WORD[req] ?? String(req ?? '').replace(/_/g, ' ');

/** The admin/compliance fact that is the evidence for a requirement. */
const REQ_FACT = {
  residency_us: 'residency',
  residency_eu: 'residency',
  fedramp_moderate: 'fedramp',
};

/** An outcome: its shape (never colour alone), its words and its tone. */
export const OUTCOME = {
  yes: { icon: '✓', word: 'Vendor states it', tone: 'ok' },
  no: { icon: '✗', word: 'Not offered', tone: 'bad' },
  not_confirmed: { icon: '?', word: 'Not confirmed', tone: 'unknown' },
};

/** A `meets` entry ('yes' | 'no' | 'not_confirmed', or { outcome, note, fact }) as one shape. */
export function outcomeOf(entry) {
  const outcome = typeof entry === 'string' ? entry : (entry?.outcome ?? null);
  const obj = entry && typeof entry === 'object' ? entry : null;
  return {
    outcome: OUTCOME[outcome] ? outcome : 'not_confirmed',
    note: obj?.note ?? null,
    factKey: obj?.fact ?? null,
  };
}

/**
 * A candidate's requirement checklist: one row per stated requirement (every requirement the
 * plan has an answer for when none was stated), each with its outcome, its note and the fact
 * behind it. The plan's own rows (offers.js teamPlansFor `requirements`) win: they also carry the
 * requirements a data class implies (health data → a BAA). A requirement the plan has no answer
 * for is "not confirmed", never met.
 */
export function requirementRows(cand, requirements = []) {
  const meets = cand?.meets ?? null;
  const own = Array.isArray(cand?.requirements) ? cand.requirements : null;
  if (!meets && !own) return [];
  const keys = [
    ...new Set([
      ...(requirements?.length ? requirements : Object.keys(meets ?? {})),
      ...(own ?? []).filter((r) => r.implied || !requirements?.length).map((r) => r.key),
    ]),
  ];
  return keys.map((req) => {
    const row = own?.find((r) => r.key === req) ?? null;
    const o = row
      ? { outcome: OUTCOME[row.outcome] ? row.outcome : 'not_confirmed', note: row.note ?? null }
      : outcomeOf(meets?.[req]);
    const key = o.factKey ?? REQ_FACT[req] ?? req;
    const fact =
      (row?.source ? row : null) ??
      (cand.admin ?? []).find((f) => f.key === key || f.key === req) ??
      null;
    return {
      req,
      label: `${reqWord(req)}${row?.implied ? ' (needed for this data)' : ''}`,
      ...o,
      ...OUTCOME[o.outcome],
      fact,
      implied: Boolean(row?.implied),
    };
  });
}

/** A requirement row as an evidence item: met (the vendor's statement) or missing (and why). */
function evidenceItem(r, kind) {
  if (kind === 'met') return { ...(r.fact ?? {}), req: r.req, label: reqWord(r.req), note: r.note };
  return {
    req: r.req,
    label: reqWord(r.req),
    outcome: r.outcome === 'yes' ? 'not_confirmed' : r.outcome,
    why:
      r.note ??
      (r.outcome === 'no'
        ? 'The vendor states it is not offered on this plan.'
        : 'No published statement found.'),
    source: r.fact?.source ?? null,
    checked: r.fact?.checked ?? null,
  };
}

/** The engine's reason codes for missing evidence, in words. */
const WHY_WORD = {
  not_offered: 'The vendor states it is not offered for this option.',
  not_confirmed: 'No published statement confirms it for this option.',
  signature: 'Offered, but only with an agreement your organisation signs.',
  no_record: 'No vendor record for this option.',
  own_controls: 'Depends on how your organisation configures and runs it.',
  no_candidate: 'No option chosen yet.',
};

/** Evidence lists may name requirements by key (offers.js); each becomes a full item. */
function evidenceItems(list, cand, kind) {
  return (list ?? []).map((x) => {
    if (typeof x !== 'string')
      return WHY_WORD[x.why]
        ? {
            ...x,
            outcome: x.outcome ?? (x.why === 'not_offered' ? 'no' : 'not_confirmed'),
            why: WHY_WORD[x.why],
          }
        : x;
    const r = requirementRows(cand, [x]).find((row) => row.req === x);
    return evidenceItem(r ?? { req: x, outcome: 'not_confirmed', note: null, fact: null }, kind);
  });
}

/**
 * The evidence for a candidate at the stated data class: its own, else the context's when it is
 * the active candidate, else worked out from its requirement rows (met = vendor states it; missing
 * = not offered or not confirmed). Checklist questions belong to the data class, not the option.
 */
export function evidenceFor(cand, routes) {
  const checklist = routes?.evidence?.checklist ?? [];
  const active = routes?.candidate ?? routes?.shortlist?.[0] ?? null;
  const own =
    cand?.evidence ??
    (routes?.evidence && (!cand || active?.key === cand.key) ? routes.evidence : null);
  if (own)
    return {
      met: evidenceItems(own.met, cand, 'met'),
      missing: evidenceItems(own.missing, cand, 'missing'),
      checklist: Array.isArray(own.checklist) ? own.checklist : checklist,
    };
  if (!cand?.meets && !cand?.requirements) return null;
  const rows = requirementRows(cand, wantedRequirements(routes));
  return {
    met: rows.filter((r) => r.outcome === 'yes').map((r) => evidenceItem(r, 'met')),
    missing: rows.filter((r) => r.outcome !== 'yes').map((r) => evidenceItem(r, 'missing')),
    checklist,
  };
}

/** A data class in words ("health" → "health records"). */
export const DATA_CLASS_WORD = {
  health: 'health records',
  legal: 'privileged legal files',
  public_sector: 'government data',
  eu_personal: 'EU personal data',
  student: 'student records',
  none: 'no restricted data',
  restricted: 'restricted documents',
  public: 'public text',
};
export const dataClassWord = (dc) =>
  dc ? (DATA_CLASS_WORD[dc] ?? String(dc).replace(/_/g, ' ')) : 'data not stated';
/** Whether a data class is a restricted one (the "don't share records here" line applies). */
export const restrictedClass = (dc) => Boolean(dc) && dc !== 'none' && dc !== 'public';
export const NO_RECORDS =
  'Please don’t paste or upload actual records here. This tool needs only the kind of data, never the data itself.';

const n0 = (x) => Number(x).toLocaleString('en-US', { maximumFractionDigits: 0 });
const n1 = (x) => Number(x).toLocaleString('en-US', { maximumFractionDigits: 1 });
const amountOf = (v) => (v && typeof v === 'object' ? (v.amount ?? v.value ?? null) : v);

/**
 * License cost in words: seats × price per seat = a month. Seats are accounts, not people using
 * it at the same moment; an unknown price stays unknown and a partial total says so.
 */
export function licenseText(l, currency = 'USD') {
  if (!l) return null;
  const seats = l.seats ?? null;
  const per = amountOf(l.perSeat);
  const monthly = amountOf(l.monthly);
  const cur = l.currency ?? l.perSeat?.currency ?? l.monthly?.currency ?? currency;
  const seatWord =
    seats == null ? 'seats not stated' : `${n0(seats)} ${Number(seats) === 1 ? 'seat' : 'seats'}`;
  const perWord = per == null ? 'price per seat unknown' : `${money(per, cur)} a seat`;
  const unknowns = (l.unknowns ?? []).filter(Boolean);
  return {
    main: monthly == null ? 'unknown' : `${money(monthly, cur)}${l.partial ? '+' : ''}`,
    period: monthly == null ? '' : '/month',
    formula: `${seatWord} × ${perWord}`,
    sub: l.partial
      ? `Known so far; not included: ${unknowns.join(', ') || 'some costs'}`
      : monthly == null
        ? 'Seat price not published for your market'
        : '',
    unknown: monthly == null,
    partial: Boolean(l.partial),
    complete: monthly != null && !l.partial,
    amount: monthly,
    currency: cur,
    sources: l.source
      ? [
          {
            label: 'Seat price',
            url: l.source,
            checked: l.checked ?? null,
            status: l.status ?? 'sourced',
          },
        ]
      : [],
  };
}

/** Seat rules in words ("2 to 150 seats"), or null. */
export function seatRuleText(r) {
  if (!r || (r.min == null && r.max == null)) return null;
  if (r.min != null && r.max != null) return `${n0(r.min)} to ${n0(r.max)} seats`;
  return r.min != null ? `At least ${n0(r.min)} seats` : `Up to ${n0(r.max)} seats`;
}

/** Why a load case does not fit, in words (capacity.js reason codes). */
const LIMIT_WORD = {
  too_slow: 'too slow per person at the peak',
  too_big: 'the model does not fit on a node',
  concurrency: 'too many at once for the memory',
  context_too_long: 'the context is too long',
};
/**
 * One load case in words: nodes, streams at once against the peak, the wait for a first token and
 * the speed, and whether the peak fits (null = unknown). Figures come from load.js: estimates.
 */
export function loadCaseText(x) {
  if (!x)
    return { main: 'unknown', verdict: '? not worked out', sub: '', fits: null, tone: 'unknown' };
  const nodes =
    x.nodes != null
      ? `${n0(x.nodes)} ${Number(x.nodes) === 1 ? 'node' : 'nodes'}`
      : 'nodes unknown';
  const cap =
    x.capacityStreams != null ? `${n0(x.capacityStreams)} at once` : 'streams at once unknown';
  const peak = x.peakStreams != null ? ` (peak ${n0(x.peakStreams)})` : '';
  const fits = x.fits ?? null;
  return {
    main: `${nodes}: ${cap}${peak}`,
    verdict:
      fits === true
        ? '✓ peak fits (est.)'
        : fits === false
          ? '✗ peak does not fit (est.)'
          : '? fit unknown',
    tone: fits === true ? 'ok' : fits === false ? 'bad' : 'unknown',
    sub: [
      x.ttftMs != null
        ? `first token ~${x.ttftMs >= 1000 ? `${n1(x.ttftMs / 1000)} s` : `${n0(x.ttftMs)} ms`}`
        : null,
      x.tps != null ? `~${n1(x.tps)} tok/s each` : null,
      x.note ?? LIMIT_WORD[x.limit] ?? null,
    ]
      .filter(Boolean)
      .join(' · '),
    fits,
  };
}

export const TARIFF_WORD = {
  residential: 'home (residential) rate',
  commercial: 'business (commercial) rate',
  industrial: 'industrial rate',
};

/**
 * The facility cost in words (offers.js facilityCost): IT power × PUE × the tariff's price ×
 * hours, the monthly figure as a known subtotal with its unknowns, and the colocation market
 * reference, which is a reference and never a price.
 */
export function facilityText(f) {
  if (!f) return null;
  const m = f.monthly ?? {};
  const cur = m.currency ?? 'USD';
  const line = (k) => (f.lines ?? []).find((l) => l.key === k) ?? null;
  const assumption = (k) => (f.assumptions ?? []).find((a) => a.key === k) ?? null;
  const rate = line('it')?.rate ?? line('overhead')?.rate ?? null;
  const pue = amountOf(assumption('pue')?.value) ?? f.pue ?? null;
  const hours = amountOf(assumption('hours')?.value) ?? f.hoursPerMonth ?? 730;
  const tariffKey = amountOf(assumption('tariff')?.value) ?? f.tariff ?? null;
  const tariff = TARIFF_WORD[tariffKey] ?? (tariffKey ? `${tariffKey} rate` : 'tariff not chosen');
  // Each choice says where it came from: stated, or the default for a company or a home.
  const tariffWhy =
    f.tariffBasis === 'stated'
      ? 'you chose it'
      : f.tariffBasis === 'home'
        ? 'default for a home'
        : f.tariffBasis === 'company'
          ? 'default for a company'
          : null;
  const where = !f.state
    ? 'place not stated'
    : f.state === 'US'
      ? `US average${f.stateAssumed ? ' (state not stated)' : ''}`
      : f.state;
  const unknowns = (m.unknowns ?? []).filter(Boolean);
  const ref = line('colo') ?? f.coloReference ?? null;
  const refRate = ref ? (ref.rate ?? amountOf(ref.value) ?? null) : null;
  const src = (x) =>
    x?.source
      ? [
          {
            label: x.label,
            url: x.source,
            checked: x.checked ?? null,
            status: x.status ?? 'sourced',
            note: x.note,
          },
        ]
      : [];
  const all = [...(f.lines ?? []), ...(f.assumptions ?? [])]
    .filter((x) => x.key !== 'colo')
    .flatMap(src);
  // A price per kWh reads in cents (13.5¢), where dollars would round it away.
  const perKwh =
    rate == null
      ? null
      : cur === 'USD'
        ? `${(Number(rate) * 100).toFixed(1)}¢/kWh`
        : `${money(rate, cur)}/kWh`;
  // Colocation: the published per-kW range that fits the load (retail rate cards, or the
  // wholesale benchmark from 250 kW), × kW when the load is known, then where it came from
  // ("snapshot · date" or "live · …"), then the CBRE market reference. Never a quote.
  const fit =
    ref?.tier === 'wholesale' ? ref.wholesale : ref?.tier === 'retail' ? ref.retail : null;
  const shown = ref?.tier ? fit : (ref?.retail ?? ref?.wholesale ?? null);
  const perKw = (r) =>
    r.low === r.high ? `${money(r.low, 'USD')}` : `${money(r.low, 'USD')}–${money(r.high, 'USD')}`;
  const amountRange = ref?.amountRange;
  const rangeText = shown
    ? `Published ${shown === ref.wholesale ? 'wholesale benchmark' : 'retail rate cards'} ${perKw(shown)} per kW-month` +
      (amountRange && f.itKw != null
        ? ` (≈ ${perKw(amountRange)}/month at ${n1(f.itKw)} kW)`
        : '') +
      ', not a quote'
    : ref?.tier
      ? `No published ${ref.tier} rate here`
      : null;
  const freshness =
    ref?.freshness ?? (ref?.snapshot ? freshnessLabel({ checkedAt: ref.snapshot }) : null);
  const refWords = ref
    ? refRate != null
      ? `Market reference ${money(refRate, cur)} per kW-month (not a quote)`
      : 'Market reference unknown'
    : null;
  const reference = ref?.reference ?? (ref?.source ? ref : null);
  const coloSources = [
    ...(ref?.sources ?? []),
    ...(shown?.sources ?? []).map((s) => ({
      label: s.label,
      url: s.url,
      checked: s.checked ?? null,
      status: 'sourced',
    })),
    ...(reference?.source
      ? [
          {
            label: reference.citation ? `${reference.citation}: market reference` : reference.label,
            url: reference.source,
            checked: reference.checked ?? null,
            status: 'reference',
            note: reference.note,
          },
        ]
      : []),
  ].filter((s) => s.url);
  return {
    main: m.amount == null ? 'unknown' : `${money(m.amount, cur)}${m.partial ? '+' : ''}`,
    period: m.amount == null ? '' : '/month',
    unknown: m.amount == null,
    partial: Boolean(m.partial || unknowns.length),
    sub: unknowns.length ? `Not included: ${unknowns.join(', ')}` : '',
    power: f.itKw != null ? `${n1(f.itKw)} kW` : 'unknown',
    pue: pue != null ? String(pue) : 'unknown',
    pueUser: assumption('pue')?.status === 'user' || f.pueAssumed === false,
    tariff: `${tariff}${tariffWhy ? ` (${tariffWhy})` : ''}, ${where}`,
    rate: perKwh ?? 'unknown',
    hours: `${n0(hours)} h`,
    formula: `${f.itKw != null ? `${n1(f.itKw)} kW` : '? kW'} × PUE ${pue ?? '?'} × ${perKwh ?? '? per kWh'} × ${n0(hours)} h`,
    colo: f.colo ? 'Colocation: quote required' : 'On your own site',
    coloRate: refRate != null ? `${money(refRate, cur)} per kW-month` : null,
    coloRef: ref ? [rangeText, rangeText && freshness, refWords].filter(Boolean).join(' · ') : null,
    sources: all.filter((s, i) => all.findIndex((o) => o.url === s.url) === i),
    pueSources: src(assumption('pue')),
    rateSources: src(assumption('price') ?? line('it')),
    refSources: coloSources.filter(
      (s, i) => coloSources.findIndex((o) => o.url === s.url && o.label === s.label) === i,
    ),
  };
}

/** A leg's share as a percentage (0.3 or 30 → "30%"). */
export const shareText = (share) => {
  if (share == null || !Number.isFinite(Number(share))) return 'share not stated';
  const s = Number(share);
  return `${n0(s <= 1 ? s * 100 : s)}%`;
};
/** The source of an evidence item (a fact, or a missing item that cites where it looked). */
export const evidenceSources = (x) =>
  x?.source
    ? [
        {
          label: x.label ?? reqWord(x.req),
          url: x.source,
          checked: x.checked ?? null,
          status: x.status ?? 'sourced',
          note: x.note ?? x.why,
        },
      ]
    : [];
