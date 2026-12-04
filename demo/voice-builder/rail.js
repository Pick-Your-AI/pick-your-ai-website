// Option rail: the open question's options as small drawn tiles beside the bench. Each tile draws
// what it stands for (model size, memory capacity, bits and memory use, context cost) with a word
// or two; the full facts open on demand (hover, keyboard focus, the I key, long-press or the info
// button). Rendering is keyed: tiles that stay morph in place, new ones come in one by one,
// removed ones leave fast.

import { ICONS, iconSvg } from './icons.js';
import {
  KIND_WORD,
  ROUTE_WORD,
  NO_RECORDS,
  actionSlot,
  costSources,
  costText,
  dataClassWord,
  evidenceFor,
  evidenceSources,
  facilityText,
  factSources,
  factValue,
  goodFor,
  keyFacts,
  licenseText,
  loadCaseText,
  plainValue,
  privacyLines,
  labelOf,
  privacySources,
  privacyText,
  reqWord,
  requirementRows,
  restrictedClass,
  seatRuleText,
  shareText,
  wantedRequirements,
  statusWord,
  subtitleOf,
  sourceButton,
  sourcePop,
} from './candidate-view.js';
import { SLOT } from './domain.js';

const WIDE = '(min-width: 1200px) and (orientation: landscape)';
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const wideMedia = matchMedia(WIDE);
const LEAVE_MS = 130;
const LONG_PRESS_MS = 450;

const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
  );
const norm = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
const clamp = (x, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x));
const NUM = /(\d[\d,]*(?:\.\d+)?)/;
const num = (s) => {
  const m = NUM.exec(s ?? '');
  return m ? Number(m[1].replace(/,/g, '')) : null;
};
const gbOf = (s) => {
  const m = /(\d[\d,]*(?:\.\d+)?)\s*GB/i.exec(s ?? '');
  return m ? Number(m[1].replace(/,/g, '')) : null;
};
// "32.0 of 32.0 GB", "19.7 of 32 GB": a used/capacity pair, drawn as a gauge.
const ofGb = (s) => {
  const m = /(\d[\d,]*(?:\.\d+)?)\s*(?:GB\s*)?of\s*(\d[\d,]*(?:\.\d+)?)\s*GB/i.exec(s ?? '');
  return m ? clamp(Number(m[1].replace(/,/g, '')) / Number(m[2].replace(/,/g, ''))) : null;
};
const fmt = (x) => (x >= 100 ? Math.round(x) : Math.round(x * 10) / 10).toLocaleString('en');
const KV = /^([^:]{1,28}):\s+(.+)$/;
// Status text starts with its own shape (✓ fits, ◐ partly, ✗ does not, ? unknown); the tone
// colour only repeats it.
const SHAPES = { ok: '✓', warn: '◐', bad: '✗', m: '?' };
const shapeOf = (status) => {
  const first = [...String(status[1] ?? '')][0];
  return '✓◐✗?'.includes(first) ? first : (SHAPES[status[0]] ?? '•');
};
const toneOf = (cls) =>
  ['ok', 'warn', 'bad'].find((t) => String(cls).split(' ').includes(t)) ?? 'm';

// The demo's line icons (icons.js), placed inside a glyph's 48×48 drawing.
const icon = (id, x, y, s) =>
  ICONS[id]
    ? `<svg class="g-ic" x="${x}" y="${y}" width="${s}" height="${s}" viewBox="0 0 24 24">${ICONS[id]}</svg>`
    : '';
const glyph = (inner) =>
  `<svg class="g" viewBox="0 0 48 48" aria-hidden="true" focusable="false"><circle class="g-orb" cx="24" cy="24" r="23"/>${inner}</svg>`;
const STAR =
  '<svg class="mk-ic" viewBox="0 0 12 12"><path d="M6 1l1.5 3.2 3.5.4-2.6 2.4.7 3.5L6 8.8 2.9 10.5l.7-3.5L1 4.6l3.5-.4z"/></svg>';
const DOT = '<svg class="mk-ic" viewBox="0 0 12 12"><circle cx="6" cy="6" r="4"/></svg>';

// ---------- glyphs: the picture carries the number, the words wait in the details ----------

/** Capacity ring: log-scaled against the largest option shown, number in the middle. */
function ringGlyph(gb, max, badge) {
  const f = clamp(Math.log2(gb / 4) / Math.log2(Math.max(max, 8) / 4), 0.04, 1);
  return glyph(
    `<circle class="g-track" cx="24" cy="24" r="18"/>` +
      `<circle class="g-arc" cx="24" cy="24" r="18" pathLength="100" transform="rotate(-90 24 24)" style="stroke-dasharray:${(f * 100).toFixed(1)} 100"/>` +
      `<text class="g-num" x="24" y="22">${esc(fmt(gb))}</text><text class="g-unit" x="24" y="32">GB</text>` +
      (badge ? `<circle class="g-badge" cx="38" cy="38" r="8"/>${icon(badge, 32, 32, 12)}` : ''),
  );
}

// Parameter scale for the model glyph: 1 B at the centre, ~3 T at the rim (log10).
const paramR = (b) => 5 + 17 * clamp(Math.log10(Math.max(b, 1)) / Math.log10(3000));

/** Model size: faint rings per decade (1 B, 10 B, 100 B, 1 T), a disc out to the parameter
 *  count; a mixture of experts gets a dashed rim and a solid core with the active share's area. */
function modelGlyph({ params, active, moe }) {
  if (params == null) return glyph(icon('model', 12, 12, 24));
  const r = paramR(params);
  let s = [1, 10, 100, 1000]
    .filter((d) => d <= params)
    .map((d) => `<circle class="g-decade" cx="24" cy="24" r="${paramR(d).toFixed(1)}"/>`)
    .join('');
  s += `<g transform="translate(24 24)"><circle class="g-size g-scale${moe ? ' is-moe' : ''}" r="1" style="transform:scale(${r.toFixed(2)})"/>`;
  if (active) {
    const core = Math.max(1.6, r * Math.sqrt(clamp(active / params)));
    s += `<circle class="g-core g-scale" r="1" style="transform:scale(${core.toFixed(2)})"/>`;
  }
  return glyph(`${s}</g>`);
}

/** Bits as stacked plates (one per 2 bits) beside a GPU memory gauge, with the reserve line and a
 *  thin RAM gauge when part of the model spills into system RAM. Without memory figures (an
 *  "Also fits" chip) only the plates are drawn. */
function recipeGlyph(r) {
  const bits = r.bits;
  const gauge = r.memFrac != null;
  let s = '';
  if (bits) {
    const n = clamp(Math.round(bits / 2), 1, 8);
    const step = Math.min(4, 26 / n);
    const x = gauge ? 6 : 15;
    for (let i = 0; i < n; i++)
      s += `<rect class="g-plate" x="${x}" y="${(39.5 - i * step).toFixed(1)}" width="${gauge ? 14 : 18}" height="${Math.min(2.6, step - 0.8).toFixed(1)}" rx="1.2"/>`;
  }
  if (!gauge) return glyph(s);
  const g = (x, w, f, cls) =>
    `<rect class="g-gauge" x="${x}" y="15" width="${w}" height="27" rx="${w / 2}"/>` +
    `<rect class="g-fill g-vgrow ${cls}" x="${x}" y="15" width="${w}" height="27" rx="${w / 2}" style="transform:scaleY(${clamp(f).toFixed(3)})"/>`;
  s += g(23, 7, r.memFrac, '');
  if (r.reserveFrac != null) {
    const y = (42 - 27 * clamp(r.reserveFrac)).toFixed(1);
    s += `<line class="g-reserve" x1="21" x2="32" y1="${y}" y2="${y}"/>`;
  }
  if (r.ramFrac) s += g(32.5, 3.5, Math.max(r.ramFrac, 0.06), 'is-warn');
  return glyph(s);
}
// The option tiles only have the version's words ("8-bit GGUF"); the view model carries no bits.
const bitsOf = (text) => num(/(\d+)\s*-?\s*bit/i.exec(text ?? '')?.[1]);

// ---------- per-row badges (wow3): speed and fit of each option for the chosen model ----------
// capacity.js reason codes that mean "does not fit in memory" (a split option's miss).
const SPLIT_MISS = new Set(['too_big', 'no_offload', 'concurrency']);
// Fit enums (estimator placements) as short badge words: shape first, the tone repeats it.
const FIT_BADGE = {
  gpu: ['ok', '✓', 'fits on GPU'],
  unified: ['ok', '✓', 'fits'],
  offload: ['warn', '◐', 'part in RAM'],
  none: ['bad', '✗', 'too big'],
  beside_none: ['bad', '✗', 'no room next to the other model'],
  depends_ram: ['m', '?', 'depends on RAM'],
  unknown: ['m', '?', 'fit unknown'],
};
// The same fits, said for a version or context next to the models already on the machine.
const BESIDE_BADGE = {
  gpu: 'fits next to the other model',
  unified: 'fits next to the other model',
  offload: 'next to the other model: part in RAM',
  none: 'no room next to the other model',
  beside_none: 'no room next to the other model',
  unknown: 'fit next to the other model unknown',
};
const fmtTps = (x) => (x >= 100 ? Math.round(x) : Math.round(x * 10) / 10).toLocaleString('en');
/**
 * A row's badge from the option's own fields: { tps, measured, fit, beside, fastest }. Speed is
 * one conversation at its start (the headline, est.); a public run of the same build is marked.
 */
function badgeHtml(b) {
  if (!b) return { html: '', words: '' };
  const parts = [];
  const words = [];
  if (b.tps != null) {
    parts.push(`<span class="rt-bs">~${esc(fmtTps(b.tps))} tok/s</span>`);
    words.push(`about ${fmtTps(b.tps)} tokens a second at a conversation's start, estimated`);
  }
  // A context's cost in speed: the same conversation once its window is full (labelled).
  if (b.full != null && b.tps != null && b.full < b.tps * 0.98) {
    parts.push(`<span class="rt-bfull">↓ ${esc(fmtTps(b.full))} when full</span>`);
    words.push(`about ${fmtTps(b.full)} when the window is full`);
  }
  if (b.measured?.tps != null) {
    parts.push(`<span class="rt-bm">◆ ${esc(fmtTps(b.measured.tps))} measured</span>`);
    words.push(
      `measured ${fmtTps(b.measured.tps)}${b.measured.match === 'near' ? ' on a near build' : ''}`,
    );
  }
  const fit = b.fit && FIT_BADGE[b.fit];
  if (fit) {
    const w = (b.beside && BESIDE_BADGE[b.fit]) || fit[2];
    parts.push(`<span class="rt-bf t-${fit[0]}">${fit[1]} ${esc(w)}</span>`);
    words.push(w);
  }
  if (b.fastest) {
    parts.push(`<span class="rt-bx">fastest</span>`);
    words.push('the fastest here');
  }
  return parts.length
    ? { html: `<span class="rt-b">${parts.join('')}</span>`, words: sentences(words) }
    : { html: '', words: '' };
}

/** Context: a bubble whose area is the KV cache it adds, against the largest option shown. */
function bubbleGlyph(gb, max) {
  const r = 4 + 15 * Math.sqrt(clamp(gb / (max || gb || 1)));
  return glyph(
    `<g transform="translate(24 24)"><circle class="g-size g-scale" r="1" style="transform:scale(${r.toFixed(2)})"/></g>`,
  );
}

/** Units of a scale-out build: one cell per GPU or machine, the count underneath. */
function countGlyph(n, iconId) {
  const count = Math.max(1, Math.min(8, Math.round(Number(n) || 1)));
  if (count === 1)
    return glyph(`${icon(iconId, 14, 8, 20)}<text class="g-num" x="24" y="37">×1</text>`);
  const cols = Math.min(count, 4);
  const rows = Math.ceil(count / cols);
  const w = cols * 7 + (cols - 1) * 2;
  const y0 = rows === 1 ? 15 : 10;
  let s = '';
  for (let i = 0; i < count; i++)
    s += `<rect class="g-cell" x="${24 - w / 2 + (i % cols) * 9}" y="${y0 + Math.floor(i / cols) * 11}" width="7" height="9" rx="1.5"/>`;
  return glyph(`${s}<text class="g-num" x="24" y="37">×${count}</text>`);
}

const iconGlyph = (id) => glyph(icon(id, 12, 12, 24));
/** A choice's first character, or its whole leading number ("10 hours", "200 at once"): a first
 *  digit alone would draw 10, 100 and 1,000 the same. */
const letterGlyph = (label) => {
  const s = String(label ?? '').trim();
  const n = /^\d[\d,]*(?:\.\d+)?/.exec(s)?.[0];
  const t = n ?? [...s][0] ?? '?';
  return glyph(
    `<text class="g-letter${t.length > 2 ? ' is-long' : ''}" x="24" y="24">${esc(t)}</text>`,
  );
};
/** Words joined as sentences, without doubling a full stop a part already ends with ("est."). */
const sentences = (parts) =>
  parts
    .filter(Boolean)
    .map((s) => String(s).replace(/\.+$/, ''))
    .join('. ');
/** A name that starts with "Your" reads inside a sentence ("to your own server"). */
const lcYour = (s) => String(s ?? '').replace(/^Your\b/, 'your');
/** A part's title without its kind in front ("Engine: llama.cpp", "Context 128K" under Context). */
const bareTitle = (title, kind) => {
  const t = String(title ?? '');
  if (!kind) return t;
  const k = kind.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return t.replace(new RegExp(`^${k}\\s*:?\\s+`, 'i'), '') || t;
};
/**
 * Up or down in a list of tiles laid out in rows: the nearest tile in the next row that way
 * (closest column); null when there is no row that way (the caller wraps through the list).
 */
function verticalOf(list, i, dir) {
  const r = list[i].getBoundingClientRect();
  let best = null;
  let score = Infinity;
  list.forEach((t, j) => {
    if (j === i) return;
    const q = t.getBoundingClientRect();
    const dy = (q.top - r.top) * dir;
    if (dy < 4) return;
    const s = dy * 4 + Math.abs(q.left - r.left);
    if (s < score) [best, score] = [j, s];
  });
  return best;
}

// ---------- view model → rail description ----------

const groupOf = (sec, prev) => (sec.key ? sec.key.split('-')[0] : prev);
const setParts = (action) => {
  const [verb, slot, value] = String(action ?? '').split(':');
  return verb === 'set' ? { slot, value } : null;
};

function modelFacts(lines, item) {
  const p = lines?.map((l) => /^Parameters:\s*([\d,.]+)\s*B\b/.exec(l)).find(Boolean);
  const params = p ? Number(p[1].replace(/,/g, '')) : null;
  const fromName = /A(\d+(?:\.\d+)?)B\b/.exec(item.l2 ?? '');
  const fromNote = lines?.map((l) => /~?(\d+(?:\.\d+)?)\s*B active/.exec(l)).find(Boolean);
  const active = Number((fromName ?? fromNote)?.[1]) || null;
  const moe = Boolean(active) || Boolean(lines?.some((l) => /\bexperts?\b/i.test(l)));
  return { params, active, moe };
}

// ---------- overview: one round tile per decided part of the build ----------

// Part kinds (a part's `glyph`), with the steps that map onto them when a part names none.
const KIND_OF_SLOT = {
  hw: 'machine',
  ram: 'ram',
  model: 'model',
  recipe: 'version',
  engine: 'engine',
  ctx: 'context',
  usage: 'usage',
  purpose: 'purpose',
  count: 'count',
  concurrency: 'sessions',
  users: 'sessions',
  kv: 'kv',
  split: 'split',
  link: 'link',
  reserve: 'reserve',
};
const KIND_LABEL = {
  machine: 'Machine',
  gpu: 'GPU',
  ram: 'System RAM',
  model: 'Model',
  version: 'Version',
  engine: 'Engine',
  context: 'Context',
  usage: 'Use',
  purpose: 'Purpose',
  count: 'Units',
  sessions: 'Sessions',
  reserve: 'Kept free',
  kv: 'KV cache',
  split: 'GPU split',
  link: 'GPU link',
};
const kindOf = (part) => part.glyph ?? KIND_OF_SLOT[part.slot] ?? part.icon ?? '';
// Capacity rings in the overview share one fixed scale, so sizes compare across parts.
const PART_GB_SCALE = 512;
const has = (x) => typeof x === 'number' && Number.isFinite(x);
// Parts without numbers draw their step's icon.
const PART_ICON = {
  engine: 'engine',
  usage: 'code',
  purpose: 'chat',
  sessions: 'chat',
  reserve: 'shield',
  kv: 'ram',
  split: 'gpu',
  link: 'rack',
};

/** An overview part's picture, drawn only from its numeric `value`; a missing number draws none. */
function partGlyph(part, kind) {
  const v = part.value ?? {};
  switch (kind) {
    case 'model':
      return modelGlyph({
        params: has(v.paramsB) ? v.paramsB : null,
        active: has(v.activeB) ? v.activeB : null,
        moe: has(v.activeB),
      });
    case 'machine':
    case 'gpu': {
      const badge = v.memoryKind === 'unified' ? 'cpu' : 'gpu';
      // Identical machines each hold their own memory: the ring counts all of them.
      return has(v.memoryGb)
        ? ringGlyph(v.memoryGb * (has(v.count) ? v.count : 1), PART_GB_SCALE, badge)
        : iconGlyph(badge);
    }
    case 'ram':
      return has(v.gb) ? ringGlyph(v.gb, PART_GB_SCALE, 'ram') : iconGlyph('ram');
    case 'version': {
      // A version that does not fit needs more than the whole memory: the gauge is full.
      const memFrac =
        v.fits === false
          ? 1
          : has(v.gpuGb) && has(v.gpuOfGb) && v.gpuOfGb > 0
            ? v.gpuGb / v.gpuOfGb
            : null;
      const ramFrac = has(v.ramGb) && has(v.ramOfGb) && v.ramOfGb > 0 ? v.ramGb / v.ramOfGb : 0;
      return recipeGlyph({ bits: has(v.bits) ? v.bits : null, memFrac, ramFrac });
    }
    case 'context':
      // The bubble is the KV cache's share of the machine's memory.
      return has(v.kvGb) && has(v.ofGb) && v.ofGb > 0
        ? bubbleGlyph(v.kvGb, v.ofGb)
        : iconGlyph('ctx');
    case 'count':
      return has(v.n)
        ? countGlyph(v.n, v.unit === 'machine' ? 'server' : 'gpu')
        : iconGlyph('rack');
    default:
      return PART_ICON[kind] ? iconGlyph(PART_ICON[kind]) : letterGlyph(part.title);
  }
}

export function createRail(
  root,
  {
    onAction,
    tipLines,
    optionItem = () => null,
    onFocusPart = () => {},
    onOverview = () => {},
    onOverviewClose = () => {},
  },
) {
  root.classList.add('rail');
  root.setAttribute('role', 'region');
  if (!root.hasAttribute('aria-label')) root.setAttribute('aria-label', 'Options');
  const uid = `rail${Math.random().toString(36).slice(2, 8)}`;
  const keysHint = Object.assign(document.createElement('span'), {
    id: `${uid}-keys`,
    className: 'rail-sr',
    textContent: 'Arrow keys move between options. Press I for details.',
  });
  // Options without details are not promised an I key.
  const keysOnly = Object.assign(document.createElement('span'), {
    id: `${uid}-keys0`,
    className: 'rail-sr',
    textContent: 'Arrow keys move between options.',
  });
  const body = document.createElement('div');
  body.className = 'rail-body';
  // Options that run past the rail's foot: a pinned "More" button says so and scrolls on (the
  // question above them stays pinned, rail.css). A pointer convenience: keys and screen readers
  // reach every option without it.
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'rail-more';
  more.tabIndex = -1;
  more.setAttribute('aria-hidden', 'true');
  more.innerHTML =
    '<span>More</span><svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg>';
  root.replaceChildren(keysHint, keysOnly, body, more);
  function edges() {
    const below = root.scrollHeight - root.clientHeight - root.scrollTop > 4;
    more.classList.toggle('is-on', below);
    root.classList.toggle('has-more', below);
    root.classList.toggle('is-scrolled', root.scrollTop > 2);
  }
  more.addEventListener('click', () =>
    root.scrollBy({
      top: Math.max(80, root.clientHeight * 0.6),
      behavior: reduceMotion.matches ? 'auto' : 'smooth',
    }),
  );
  root.addEventListener('scroll', edges, { passive: true });
  const edgeWatch = new ResizeObserver(edges);
  edgeWatch.observe(root);
  edgeWatch.observe(body);
  // What an export did (a print window, or a download when pop-ups are blocked), said in the page.
  const toastEl = Object.assign(document.createElement('p'), { className: 'rail-toast' });
  toastEl.setAttribute('role', 'status');
  document.body.append(toastEl);
  let toastTimer = 0;
  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-on'), 6500);
  }

  const pop = document.createElement('div');
  pop.className = 'rail-pop';
  pop.id = `${uid}-pop`;
  pop.setAttribute('role', 'tooltip');
  pop.hidden = true;
  document.body.append(pop);

  /** Facts for the details popover, by tile key; rebuilt every update. */
  let details = new Map();
  /** Builds behind the data-sheet buttons, by button key; rebuilt every update. */
  let sheets = new Map();
  let sheetModule = null;
  let sheetLoading = null;
  const loadSheet = () =>
    (sheetLoading ??= import('./datasheet.js').then(
      (m) => (sheetModule = m),
      (error) => {
        sheetLoading = null; // a later click tries again
        throw error;
      },
    ));
  function exportSheet(key) {
    const s = sheets.get(key);
    if (!s) return;
    // Called straight from the click when the module is loaded, so the print window may open.
    const run = (m) =>
      s.evidence
        ? m.exportEvidence(s.evidence, { format: s.format })
        : s.candidate
          ? m.exportCandidate(s.candidate, { format: s.format, routes: s.routes })
          : m.exportBuild(s.build, { format: s.format });
    const fail = (error) => {
      console.error('Data sheet export failed', error);
      toast(`The page could not be made: ${error.message}`);
    };
    const done = (how) =>
      toast(
        how === 'download'
          ? 'Pop-ups are blocked here, so the page was downloaded instead.'
          : how === 'window'
            ? 'Opened in a new window: print it there, or save it as PDF.'
            : 'Opening in a new window (downloaded instead if pop-ups are blocked).',
      );
    // Some exports return a promise, some nothing: both end in the same feedback.
    const go = (m) => {
      try {
        return Promise.resolve(run(m)).then(done, fail);
      } catch (error) {
        return fail(error);
      }
    };
    if (sheetModule) go(sheetModule);
    else loadSheet().then(go, fail);
  }

  /** A setup that meets a stated requirement: units × machine, engine and version, the numbers. */
  function solutionTiles(sec, group) {
    const items = sec.items;
    const fastest = Math.max(0, ...items.map((it) => Number(it.speedFrac) || 0));
    const out = items.map((item) => {
      const status = item.status ? item.status[1] : '';
      const tipL = tipOf(item);
      const meter = fastest && Number(item.speedFrac) ? Number(item.speedFrac) / fastest : null;
      const label = sentences([item.title, item.sub, item.speed, item.power, item.price, status]);
      const info = addDetails(
        item.key,
        item.title,
        [
          item.sub,
          item.speed,
          item.power,
          item.price,
          item.status && { text: status, tone: toneOf(item.status[0]) },
          ...(tipL ?? []),
        ],
        [item.title],
      );
      const sheetKey = `${item.key}-sheet`;
      sheets.set(sheetKey, { build: item.build, format: 'print' });
      const current = group.pill && item.hl;
      return (
        `<li class="rl rl-sol" data-key="${esc(item.key)}">` +
        `<button type="button" class="rt rt-sol${current ? ' is-current' : item.hl ? ' is-hint' : ''}" data-action="${esc(item.action)}"${info ? ` data-detail="${esc(item.key)}" aria-keyshortcuts="I"` : ''} tabindex="-1" aria-label="${esc(label)}">` +
        `<span class="rt-g">${countGlyph(item.count, item.icon ?? 'gpu')}${statusBadge(item.status)}</span>` +
        `<span class="rt-t"><span class="rt-l">${esc(item.title)}</span><span class="rt-s">${esc(item.sub)}</span>` +
        (meter
          ? `<span class="rt-meter" aria-hidden="true">${BOLT}<span class="rt-bar"><span class="rt-fill" style="transform:scaleX(${clamp(meter).toFixed(3)})"></span></span></span>`
          : '') +
        `<span class="rt-n">${esc(item.speed)}</span><span class="rt-n">${esc(item.power)}</span><span class="rt-n rt-price">${esc(item.price)}</span>` +
        `</span></button>` +
        (info
          ? `<button type="button" class="rt-i" data-info="${esc(item.key)}" tabindex="-1" aria-label="Details: ${esc(item.title)}" aria-expanded="false">i</button>`
          : '') +
        `<button type="button" class="rt-x" data-export="${esc(sheetKey)}" aria-label="${esc(`${item.sheet}: ${item.title}, ${item.sub}`)}">${iconSvg('sheet', 14)}<span>${esc(item.sheet)}</span></button>` +
        `</li>`
      );
    });
    return `<ul class="rg-tiles rg-rows rg-sols" role="list" data-key="tiles-${esc(sec.key)}" aria-label="${esc(group.headingText || 'Options')}">${out.join('')}</ul>`;
  }

  /** Data-sheet export buttons (the complete build). */
  function sheetButtons(sec, key) {
    const html = sec.items
      .map((it) => {
        const k = `${it.key}-sheet`;
        sheets.set(k, { build: it.build, format: it.format });
        return (
          `<button type="button" class="ra" data-key="${esc(k)}" data-export="${esc(k)}">` +
          `${iconSvg('sheet', 16)}<span>${esc(it.label)}</span></button>`
        );
      })
      .join('');
    return `<div class="rg-acts rg-sheet" data-key="sheet-${esc(key)}">${html}</div>`;
  }

  const tipCache = new Map();
  const tipOf = (item) => {
    const tip = item.tip ?? (setParts(item.action) ? item.action.slice(4) : null);
    if (!tip) return null;
    if (!tipCache.has(tip)) tipCache.set(tip, tipLines(tip) ?? null);
    return tipCache.get(tip);
  };

  function addDetails(key, title, lines, shown = []) {
    const all = lines.filter(Boolean).map((l) => (typeof l === 'string' ? { text: l } : l));
    // A bare value ("Aug 2026") that a labelled fact repeats ("Released: Aug 2026") goes.
    const values = new Set(
      all
        .map((l) => KV.exec(l.text)?.[2])
        .filter(Boolean)
        .map(norm),
    );
    const seen = new Set([title, ...shown].map(norm));
    const out = [];
    for (const l of all) {
      const n = norm(l.text);
      if (!n || seen.has(n) || (!KV.test(l.text) && values.has(n))) continue;
      seen.add(n);
      out.push(l);
    }
    details.set(key, { title, lines: out });
    return out.length > 0;
  }

  // ----- per-row badges: the option's own fields (`optionItem` reads them from the engine) -----
  const rawOf = (item) => {
    const set = setParts(item.action);
    return set ? optionItem(set.slot.split('@')[0], set.value) : null;
  };
  /** Speed and fit of one option for the chosen model (wow3), or null where none is known. */
  function badgeOf(item, sec) {
    const raw = rawOf(item);
    if (!raw) return null;
    const slot = setParts(item.action).slot.split('@')[0];
    if (slot === 'hw' && 'modelFit' in raw)
      return {
        tps: raw.modelTps,
        measured: raw.modelMeasured,
        fit: raw.modelFit,
        fastest: raw.fastestForModel,
      };
    if (slot === 'engine')
      return raw.compatible && raw.engineTps != null
        ? {
            tps: raw.engineTps,
            // A run on another engine says nothing about this one.
            measured: raw.engineMeasured?.differs?.includes('engine') ? null : raw.engineMeasured,
          }
        : null;
    if (slot === 'ctx' || slot === 'recipe') {
      // The row's own status already says how it fits alone; beside other models, that fit.
      const beside = raw.othersGb > 0;
      const runs = raw.fits || raw.fitBasis === 'measured';
      return {
        tps: runs ? raw.tps : null,
        // Contexts differ in how far the speed falls once the window fills; the run at a
        // conversation's start is the same for each, so it stays with the versions.
        full: slot === 'ctx' && runs ? raw.tpsFull : null,
        measured: slot === 'recipe' ? raw.measured : null,
        fit: beside ? raw.fitWithOthers : sec.type === 'chips' ? raw.fit : null,
        beside,
      };
    }
    // Several GPUs: this build's speed with each split or link (est.), the fastest marked.
    // One that cannot run the build is marked: too big where memory says so, else unknown.
    if (slot === 'split' || slot === 'link') {
      if (raw.tps != null) return { tps: raw.tps, fastest: raw.fastest };
      if (raw.fits === false)
        return { fit: SPLIT_MISS.has(raw.code) ? 'none' : 'unknown', fastest: false };
      return null;
    }
    return null;
  }

  // ----- tiles -----
  /** The current/suggested/tag mark; a tag the row's small line already says is not repeated. */
  function marks(item, current, sub = '', assumed = false) {
    let s = '';
    const said = item.tag && norm(sub).includes(norm(item.tag));
    if (current) s += `<span class="mk mk-cur">${DOT}current</span>`;
    if (current && assumed) s += `<span class="rm-assumed">assumed</span>`;
    else if (item.tag && /suggest/i.test(item.tag))
      s += `<span class="mk mk-sugg">${STAR}${esc(item.tag.toLowerCase())}</span>`;
    else if (item.tag && !said)
      s += `<span class="mk mk-tag">${esc(item.tag.toLowerCase())}</span>`;
    return s;
  }

  function statusBadge(status) {
    if (!status) return '';
    return `<span class="rt-st t-${esc(toneOf(status[0]))}" aria-hidden="true">${esc(shapeOf(status))}</span>`;
  }

  const BOLT =
    '<svg class="mk-ic" viewBox="0 0 12 12"><path d="M7 1L2.5 7H6l-1 4 4.5-6H6z"/></svg>';
  function tileHtml({
    key,
    item,
    kind,
    glyphHtml,
    main,
    mainHtml = esc(main),
    sub,
    meter,
    badge = '',
    label,
    current,
    assumed = false,
    hint,
    info,
  }) {
    // A chip of a step that holds several answers (must-haves) toggles: pressed, not current.
    const multi = SLOT(/^(?:set|clear):([^:@]+)/.exec(item.action ?? '')?.[1])?.multi;
    const on = multi ? Boolean(item.hl) : current;
    const cls = ['rt', `rt-${kind}`, on && 'is-current', !multi && hint && 'is-hint']
      .filter(Boolean)
      .join(' ');
    const state = multi
      ? ''
      : current
        ? assumed
          ? ' Current choice, assumed: an example, not stated.'
          : ' Current choice.'
        : hint
          ? ' Heard.'
          : '';
    const pressed = multi ? ` aria-pressed="${on}"` : current ? ' aria-current="true"' : '';
    return (
      `<li class="rl" data-key="${esc(key)}">` +
      `<button type="button" class="${cls}" data-action="${esc(item.action)}"${info ? ` data-detail="${esc(key)}" aria-keyshortcuts="I"` : ''} tabindex="-1" aria-label="${esc(label + state)}"${pressed}>` +
      `<span class="rt-g">${glyphHtml}${statusBadge(item.status)}</span>` +
      `<span class="rt-t">${main ? `<span class="rt-l${kind === 'row' && String(main).length > 26 ? ' is-long' : ''}" title="${esc(main)}">${mainHtml}</span>` : ''}${sub ? `<span class="rt-s" title="${esc(sub)}">${esc(sub)}</span>` : ''}` +
      (meter || badge
        ? `<span class="rt-mb">${
            meter
              ? `<span class="rt-meter" aria-hidden="true">${BOLT}<span class="rt-bar"><span class="rt-fill" style="transform:scaleX(${clamp(meter).toFixed(3)})"></span></span></span>`
              : ''
          }${badge}</span>`
        : '') +
      `${marks(item, on, sub, assumed)}</span>` +
      `</button>` +
      (info
        ? `<button type="button" class="rt-i" data-info="${esc(key)}" tabindex="-1" aria-label="${esc(`Details: ${[main, sub].filter(Boolean).join(', ')}`)}" aria-expanded="false">i</button>`
        : '') +
      `</li>`
    );
  }

  function tiles(sec, group) {
    if (sec.type === 'solutions') return solutionTiles(sec, group);
    const { pill } = group;
    const decided = Boolean(pill);
    // The chosen option of a decided step: its label is part of the step's pill.
    const p = norm(pill?.label);
    const named = (item) => {
      const c =
        sec.type === 'models'
          ? `${item.l1 ?? ''}${item.l2 ?? ''}`
          : (item.title ?? item.big ?? item.l1 ?? item.label);
      return Boolean(p && norm(c) && p.includes(norm(c)));
    };
    const anyNamed = decided && sec.items.some((it) => it.hl && named(it));
    // A step already decided elsewhere on screen (its pill in another group): its lit option is
    // the current choice, not something heard.
    const decidedSlot = (it) => {
      const set = setParts(it.action);
      return Boolean(set && group.decidedSlots?.has(set.slot));
    };
    const isCurrent = (it) => it.hl && (decided ? (anyNamed ? named(it) : true) : decidedSlot(it));

    // Options the view model holds back (`more`) unfold in place behind a "+N" tile.
    const unfold = Boolean(sec.more?.length) && unfolded.has(sec.key);
    let items = unfold ? [...sec.items, ...sec.more] : sec.items;
    let moreCount = sec.more?.length ?? 0;
    // Two suggestions that are the same build ("fastest" and "lightest" both one model): one row
    // that names both reasons.
    if (sec.type === 'recipes') {
      const same = new Map();
      const all = [...sec.items, ...(sec.more ?? [])];
      for (const it of all) {
        const k = `${it.title}|${it.memLabel ?? ''}|${it.speed ?? ''}`;
        const first = same.get(k);
        if (!first) same.set(k, { ...it, sub: it.sub ?? it.tag });
        else if ((it.sub ?? it.tag) && !String(first.sub).includes(it.sub ?? it.tag))
          first.sub = [first.sub, it.sub ?? it.tag].filter(Boolean).join(' · ');
      }
      const merged = [...same.values()];
      const shown = merged.filter((m) => sec.items.some((it) => it.key === m.key));
      moreCount = merged.length - shown.length;
      items = unfold ? merged : shown;
    }
    const maxGb = Math.max(0, ...items.map((it) => gbOf(it.l2 ?? it.label) ?? 0));
    let kind = 'row';
    // Chips become round orbs when every label is a short name ("Qwen models", "32 GB").
    const orbs = sec.type === 'chips' && items.every((it) => String(it.label).length <= 18);
    const out = items.map((item) => {
      const current = isCurrent(item);
      const hint = item.hl && !current;
      const status = item.status ? item.status[1] : '';
      const tipL = tipOf(item);
      let glyphHtml;
      let main;
      let mainHtml;
      let sub = '';
      let meter = null;
      let label;
      let title;
      let lines = [];
      if (sec.type === 'models') {
        const f = modelFacts(tipL, item);
        glyphHtml = modelGlyph(f);
        // One name, series then size ("Qwen3.6 35B-A3B"): the series alone tells no model apart.
        main = `${item.l1} ${item.l2}`;
        // The size stays in one piece when the name wraps ("Qwen3.6" over "35B-A3B").
        mainHtml = `${esc(item.l1)} <span class="rt-nw">${esc(item.l2)}</span>`;
        title = `${item.l1} ${item.l2}`;
        label = sentences([
          `${item.tag ? `${item.tag}: ` : ''}${title}`,
          f.params != null &&
            `${fmt(f.params)} B parameters${f.active ? `, ${fmt(f.active)} B active` : ''}`,
          item.meta,
          status,
        ]);
        lines = [
          item.tag,
          item.meta,
          item.status && { text: status, tone: toneOf(item.status[0]) },
          ...(tipL ?? []),
        ];
      } else if (sec.type === 'recipes') {
        glyphHtml = recipeGlyph({ ...item, bits: bitsOf(`${item.title} ${item.sub ?? ''}`) });
        main = item.title;
        // Its own line (format, where it runs; for a suggested build, what it is best at); the tag
        // is the mark under it.
        sub = item.sub ?? item.tag;
        title = item.title;
        // Speed as a slim bar against the fastest version shown; the words wait in the details.
        const tps = (it) => num(/~\s*(\d[\d,.]*)/.exec(it.speed ?? '')?.[1]);
        const fastest = Math.max(0, ...items.map((it) => tps(it) ?? 0));
        if (tps(item) && fastest) meter = tps(item) / fastest;
        label = sentences([
          `${item.tag ? `${item.tag}: ` : ''}${item.title}`,
          item.sub,
          item.memLabel,
          item.ramLabel,
          item.speed && `Speed ${item.speed}`,
          status,
        ]);
        lines = [
          item.sub,
          item.memLabel,
          item.ramLabel,
          `Speed: ${item.speed}`,
          item.status && { text: status, tone: toneOf(item.status[0]) },
          ...(tipL ?? []),
        ];
      } else if (sec.type === 'options') {
        const kv = gbOf(item.l2);
        const maxKv = Math.max(...items.map((it) => gbOf(it.l2) ?? 0));
        glyphHtml = kv != null ? bubbleGlyph(kv, maxKv) : iconGlyph('ctx');
        main = item.big;
        sub = String(item.l2).split(' · ')[0];
        title = item.big;
        label = `${item.big}. ${item.l2}. ${status}`;
        lines = [
          tipL ? null : item.l2, // the facts list the same numbers, labelled
          item.status && { text: status, tone: toneOf(item.status[0]) },
          ...(tipL ?? []),
        ];
      } else if (sec.type === 'cards') {
        const gb = gbOf(item.l2);
        const [a, b] = String(item.l1).split(' · ');
        glyphHtml = gb != null ? ringGlyph(gb, maxGb, item.icon) : iconGlyph(item.icon ?? 'model');
        main = b ?? a;
        sub = b ? a : gb == null ? item.l2 : '';
        title = item.l1;
        label = `${item.tag ? `${item.tag}: ` : ''}${item.l1}. ${item.l2}`;
        lines = [item.tag, item.l2, ...(tipL ?? [])];
      } else if (orbs) {
        // short choices of this step: round orbs; a size shows in its ring alone
        kind = 'orb';
        const gb = gbOf(item.label);
        glyphHtml = gb != null ? ringGlyph(gb, maxGb) : letterGlyph(item.label);
        main = gb != null ? '' : item.label;
        title = item.label;
        label = item.label;
        lines = [...(tipL ?? [])];
      } else {
        // longer choices ("Also fits: 8-bit MLX"): a row, the lead-in as its small line
        const kv = KV.exec(item.label);
        main = kv ? kv[2] : item.label;
        // A version the engine lists beside the suggestions ("Also fits"): its memory too.
        const raw = rawOf(item);
        const mem =
          raw?.gb != null
            ? `${fmt(raw.gb)} GB file${raw.ramGb > 0 ? ` · ${fmt(raw.ramGb)} GB in RAM` : ''}`
            : '';
        sub = [kv ? kv[1] : '', mem].filter(Boolean).join(' · ');
        glyphHtml = bitsOf(main) ? recipeGlyph({ bits: bitsOf(main) }) : letterGlyph(main);
        title = item.label;
        label = sentences([item.label, mem]);
        lines = [...(tipL ?? [])];
      }
      const b = badgeHtml(badgeOf(item, sec));
      if (b.words) label = sentences([label, b.words]);
      const info = addDetails(item.key, title, lines, [main, sub]);
      return tileHtml({
        key: item.key,
        item,
        kind,
        glyphHtml,
        main,
        mainHtml,
        sub,
        meter,
        badge: b.html,
        label,
        current,
        assumed: current && Boolean(pill?.assumed),
        hint,
        info,
      });
    });
    if (moreCount > 0 && !unfold) {
      const n = moreCount;
      out.push(
        `<li class="rl rl-more" data-key="${esc(sec.key)}-more">` +
          `<button type="button" class="rt rt-${kind} rt-more" data-more="${esc(sec.key)}" tabindex="-1" aria-label="Show ${n} more" aria-expanded="false">` +
          `<span class="rt-g">${glyph(`<text class="g-letter g-more" x="24" y="24">+${n}</text>`)}</span></button></li>`,
      );
    }
    return `<ul class="rg-tiles rg-${kind}s" role="list" data-key="tiles-${esc(sec.key)}" aria-label="${esc(group.headingText || 'Options')}">${out.join('')}</ul>`;
  }

  // ----- action buttons: a step's own tools (remove, close, start over) are icons beside its
  // question; picks and toggles keep their words -----
  const ICON_ONLY = new Set(['remove', 'close', 'reset']);
  /** An icon-only button: its words are the accessible name and the tooltip. */
  const toolHtml = (attrs, glyphId, name, tip = name) =>
    `<button type="button" class="ra ra-ic" ${attrs} aria-label="${esc(name)}" data-tip="${esc(tip)}">${iconSvg(glyphId, 18)}</button>`;
  function pillHtml({ key, action, label, sr = '', solid, glyphId, pressed }) {
    const attrs = `data-key="${esc(key)}" data-action="${esc(action)}"`;
    if (ICON_ONLY.has(glyphId) && !solid)
      return toolHtml(attrs, glyphId, sr ? `${label} ${sr}` : label);
    return (
      `<button type="button" class="ra${solid ? ' is-solid' : ''}" ${attrs}${pressed != null ? ` aria-pressed="${pressed}"` : ''}>` +
      `${iconSvg(glyphId, 16)}` +
      `<span>${esc(label)}</span>${sr ? `<span class="rail-sr"> ${esc(sr)}</span>` : ''}</button>`
    );
  }
  const glyphFor = (action, slot) => {
    if (action === 'add') return 'model';
    if (action === 'reset') return 'reset';
    if (action === 'close') return 'close';
    if (action.startsWith('clear:')) return 'remove';
    const set = setParts(action);
    if (set && (set.value === 'true' || set.value === 'false')) return 'shield';
    // Picks inside the complete build swap a decided step; elsewhere they choose.
    return set && slot === 'complete' ? 'swap' : 'pick';
  };

  // ----- summary (complete build, inspect) -----
  function summaryHtml(sec) {
    const [first, ...rest] = sec.lines;
    let rows = '';
    for (const [cls, text] of rest) {
      const tone = toneOf(cls);
      if (/^[✓◐✗?]/.test(text)) {
        rows += `<li class="rs-st t-${tone}"><span class="rs-shape" aria-hidden="true">${esc([...text][0])}</span><span>${esc(text.slice(1).trim())}</span></li>`;
        continue;
      }
      // A short label reads as a key ("GPU", "Released"); a long lead-in stays a sentence.
      const kv = /^([^:]{1,16}):\s+(.+)$/.exec(text);
      const f = ofGb(text);
      if (kv)
        rows +=
          `<li class="rs-kv${cls.split(' ').includes('m') ? ' is-muted' : ''}"><span class="rs-k">${esc(kv[1])}</span><span class="rs-v">${esc(kv[2])}</span>` +
          (f != null
            ? `<span class="rs-bar" aria-hidden="true"><span class="rs-fill${f > 0.97 ? ' is-full' : ''}" style="transform:scaleX(${f.toFixed(3)})"></span></span>`
            : '') +
          `</li>`;
      else
        rows += `<li class="rs-tx${tone !== 'm' ? ` t-${tone}` : cls.split(' ').includes('m') ? ' is-muted' : ''}">${esc(text)}</li>`;
    }
    // The panel already shows every row: its details button only opens what the panel does not.
    const extra = addDetails(
      sec.key,
      first[1],
      rest.map(([cls, text]) => ({ text, tone: toneOf(cls) })),
      rest.map(([, text]) => text),
    );
    return (
      `<div class="rs" data-key="sum-${esc(sec.key)}">` +
      `<p class="rs-title"><span>${esc(first[1])}</span>` +
      (extra
        ? `<button type="button" class="rt-i is-inline" data-info="${esc(sec.key)}" aria-label="Details: ${esc(first[1])}" aria-expanded="false">i</button>`
        : '') +
      `</p><ul class="rs-rows" role="list">${rows}</ul></div>`
    );
  }

  // ----- compare table: numbers as bars, short differences as words, the rest in details -----
  function tableHtml(sec) {
    const n = sec.cols.length;
    const head = sec.cols
      .map((col, i) => {
        const key = `${sec.key}-c${i}`;
        addDetails(
          key,
          col,
          sec.rows.map(([label, ...vals]) => `${label}: ${vals[i]}`),
        );
        return `<div class="rc-h"><span>${esc(col)}</span><button type="button" class="rt-i is-inline" data-info="${esc(key)}" aria-label="All facts: ${esc(col)}" aria-expanded="false">i</button></div>`;
      })
      .join('');
    // Each value names its column for screen readers: the grid reads row by row.
    const cell = (v, i, bar) =>
      `<div class="rc-c"><span class="rail-sr">${esc(sec.cols[i])}: </span>${bar}<span class="rc-v">${esc(v)}</span></div>`;
    let body = '';
    let hidden = 0;
    for (const [label, ...vals] of sec.rows) {
      // A number leads the cell ("30.9 GB", "up to ~16 …"); "FP8" or "none" are words.
      const nums = vals.map((v) => (/^(?:up to\s*)?~?\d/i.test(v) ? num(v) : null));
      const same = vals.every((v) => v === vals[0]);
      if (nums.every((x) => x != null) && !same) {
        const max = Math.max(...nums) || 1;
        body +=
          `<div class="rc-k">${esc(label)}</div>` +
          vals
            .map((v, i) => {
              const f = clamp(ofGb(v) ?? nums[i] / max);
              const bar = `<span class="rs-bar" aria-hidden="true"><span class="rs-fill" style="transform:scaleX(${f.toFixed(3)})"></span></span>`;
              return cell(v, i, bar);
            })
            .join('');
      } else if (!same && vals.every((v) => v.length <= 26)) {
        body +=
          `<div class="rc-k">${esc(label)}</div>` + vals.map((v, i) => cell(v, i, '')).join('');
      } else hidden += 1;
    }
    return (
      `<div class="rc" data-key="tbl-${esc(sec.key)}" role="group" aria-label="Comparison" style="--cols:${n}">` +
      `<div class="rc-row">${head}</div>${body}` +
      (hidden
        ? `<p class="rc-more">${hidden} more ${hidden === 1 ? 'fact' : 'facts'} behind each <span aria-hidden="true">ⓘ</span><span class="rail-sr">details button</span></p>`
        : '') +
      `</div>`
    );
  }

  // ----- models on this machine: one row per model, the machine's verdict -----
  // Users per model: the stepper moves between these round numbers; any whole number from 1 to
  // 1,000 can be typed.
  const USER_STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
  const USERS_MIN = USER_STEPS[0];
  const USERS_MAX = USER_STEPS.at(-1);
  const BINDING_ICON = { memory: 'ram', bandwidth: 'gpu', compute: 'cpu', swap: 'swap' };
  const bitsText = (it) =>
    has(it.bits) ? `${it.bits}-bit${it.format ? ` ${String(it.format).toUpperCase()}` : ''}` : '';

  function membersHtml(sec) {
    const rows = sec.items.map((it) => {
      const name = it.title || it.placeholder;
      const sub = [bitsText(it), it.engine].filter(Boolean).join(' · ');
      const users = Number(it.users) || USERS_MIN;
      const up = USER_STEPS.find((n) => n > users);
      const down = [...USER_STEPS].reverse().find((n) => n < users);
      const who = `${it.ordinalText} model, ${name}`;
      const assumed = (stated) => (stated ? '' : `<span class="rm-assumed">assumed</span>`);
      const lim = it.bindingText
        ? `<span class="rm-lim">${iconSvg(BINDING_ICON[it.binding] ?? 'engine', 13)}<span>${esc(it.bindingText)}</span></span>`
        : '';
      const label = sentences([
        `${who[0].toUpperCase()}${who.slice(1)}`,
        sub,
        it.speedText,
        it.bindingText,
        it.focused ? 'In view' : 'Show its steps',
      ]);
      const step = (n, dir, word) =>
        n == null
          ? `<button type="button" class="rm-step" disabled aria-label="${esc(word)}">${dir}</button>`
          : `<button type="button" class="rm-step" data-key="${esc(`${it.key}-${word}`)}" data-action="${esc(`set:users@${it.dep}:${n}`)}" aria-label="${esc(`${word}: ${n}`)}">${dir}</button>`;
      const profiles = (it.profiles ?? [])
        .map(
          (p) =>
            `<option value="${esc(p.id)}"${p.id === it.profile ? ' selected' : ''}>${esc(p.label)}</option>`,
        )
        .join('');
      return (
        `<li class="rm${it.focused ? ' is-focused' : ''}" data-key="${esc(it.key)}">` +
        `<button type="button" class="rm-pick" data-action="dep:${esc(it.dep)}" aria-pressed="${it.focused ? 'true' : 'false'}" aria-label="${esc(label)}">` +
        `<span class="rt-g">${modelGlyph({ params: has(it.paramsB) ? it.paramsB : null, active: has(it.activeB) ? it.activeB : null, moe: has(it.activeB) })}</span>` +
        `<span class="rm-t"><span class="rm-l">${esc(name)}</span>` +
        (sub ? `<span class="rm-s">${esc(sub)}</span>` : '') +
        `<span class="rm-speed">${esc(it.speedText)}</span>${lim}` +
        (it.focused ? `<span class="mk mk-cur">${DOT}in view</span>` : '') +
        `</span></button>` +
        `<div class="rm-ctl" data-key="${esc(`${it.key}-ctl`)}">` +
        // How the users use it matters to the load model only, so it is offered once there is a mix,
        // and only for a chosen model: a row just added stays one line until its model is picked.
        (it.inMix && it.title
          ? `<label class="rm-prof"><span class="rail-sr">How ${esc(name)} is used</span>` +
            `<select data-set="profile@${esc(it.dep)}">${profiles}</select>${assumed(it.profileStated)}</label>`
          : '') +
        (it.title
          ? `<span class="rm-users" role="group" aria-label="${esc(`Users of ${name}`)}">` +
            step(down, '−', 'Fewer users') +
            `<input type="number" inputmode="numeric" min="${USERS_MIN}" max="${USERS_MAX}" step="1" value="${users}" data-set="users@${esc(it.dep)}" aria-label="${esc(`Users of ${name}`)}">` +
            step(up, '+', 'More users') +
            `<span class="rm-u" aria-hidden="true">${users === 1 ? 'user' : 'users'}</span>${assumed(it.usersStated)}</span>`
          : '') +
        (it.removable
          ? toolHtml(
              `data-key="${esc(`${it.key}-drop`)}" data-action="drop:${esc(it.dep)}"`,
              'remove',
              `Remove ${name} from this machine`,
            )
          : '') +
        `</div></li>`
      );
    });
    return `<ul class="rm-list" role="list" data-key="ml-${esc(sec.key)}" aria-label="Models on this machine">${rows.join('')}</ul>`;
  }

  /** Fits / swaps / doesn't fit, memory as weights | reserved cache | busy cache, and the limit. */
  function mixFitHtml(sec) {
    const it = sec.items[0];
    if (!it) return '';
    const tone = { yes: 'ok', swap: 'warn', no: 'bad' }[it.fit] ?? 'm';
    const text = String(it.fitText ?? '');
    const shape = '✓◐✗?⇄'.includes([...text][0]) ? [...text][0] : '?';
    let bar = '';
    if (has(it.poolGb) && it.poolGb > 0 && has(it.usedGb)) {
      const scale = Math.max(it.poolGb, it.usedGb);
      const pct = (gb) => `${(clamp((gb ?? 0) / scale) * 100 || 0).toFixed(2)}%`;
      const over = it.usedGb > it.poolGb;
      const words = sentences([it.memText, it.weightsText, it.reservedText, it.busyText]);
      // The engines' own overhead, drawn apart from the weights (QA 36): what the total holds
      // beyond the files and the caches.
      const overheadGb = Math.max(
        0,
        it.usedGb - (it.weightsGb ?? 0) - (it.reservedGb ?? 0) - (it.busyGb ?? 0),
      );
      const [weightsWords, engineWords] = String(it.weightsText ?? '').split(' + ');
      bar =
        `<div class="rmx-bar${over ? ' is-over' : ''}" role="img" aria-label="${esc(`Memory: ${words}`)}" data-key="${esc(`${sec.key}-bar`)}">` +
        `<span class="rmx-seg rmx-w" style="width:${pct(it.weightsGb)}"></span>` +
        `<span class="rmx-seg rmx-o" style="width:${pct(overheadGb)}"></span>` +
        `<span class="rmx-seg rmx-r" style="width:${pct(it.reservedGb)}"></span>` +
        `<span class="rmx-seg rmx-b" style="width:${pct(it.busyGb)}"></span>` +
        (over ? `<span class="rmx-pool" style="left:${pct(it.poolGb)}"></span>` : '') +
        `</div>` +
        `<p class="rmx-mem" aria-hidden="true">${esc(it.memText)}</p>` +
        `<ul class="rmx-legend" role="list" aria-hidden="true">` +
        [
          ['rmx-w', weightsWords],
          ['rmx-o', engineWords?.replace(/^./, (ch) => ch.toUpperCase())],
          ['rmx-r', it.reservedText],
          ['rmx-b', it.busyText],
        ]
          .filter(([, t]) => t)
          .map(([cls, t]) => `<li><i class="rmx-sw ${cls}"></i>${esc(t)}</li>`)
          .join('') +
        `</ul>`;
    }
    const lim = it.bindingText
      ? `<p class="rmx-lim">${iconSvg(BINDING_ICON[it.binding] ?? 'engine', 14)}<span>${esc(it.bindingText)}</span></p>`
      : '';
    return (
      `<div class="rmx" data-key="mf-${esc(sec.key)}" role="group" aria-label="This machine with all its models">` +
      `<p class="rmx-fit t-${tone}"><span class="rs-shape" aria-hidden="true">${esc(shape)}</span><span>${esc(text.replace(/^[✓◐✗?⇄]\s*/, ''))}</span></p>` +
      bar +
      lim +
      (it.note ? `<p class="rmx-note">${esc(it.note)}</p>` : '') +
      `</div>`
    );
  }

  /** A question with its tools in a small right-aligned toolbar beside it. */
  const headHtml = (k, text, tools, id = '') =>
    `<div class="rg-head" data-key="hd-${esc(k)}"><h2 class="rg-q"${id ? ` id="${esc(id)}"` : ''} data-key="h-${esc(k)}">${esc(text)}</h2>` +
    (tools.length ? `<div class="rg-tools" data-key="tb-${esc(k)}">${tools.join('')}</div>` : '') +
    `</div>`;
  const SEP = '<span class="rg-sep" data-key="sep" aria-hidden="true"></span>';

  /** `lead`: tools for the whole rail (the overview button), beside this group's question. */
  function groupHtml(group, vm, lead = []) {
    const pills = new Map(vm.left.map((p) => [p.key, p]));
    const { key, slot, sections } = group;
    group.pill = pills.get(slot) ?? null;
    group.decidedSlots = new Set(pills.keys());
    group.headingText = sections.find((s) => s.type === 'heading')?.text ?? '';
    const heading = sections.some((s) => s.type === 'heading');
    const focused = Boolean(group.pill) && vm.displayed.includes(slot);
    // A chips section's options of this step are tiles; its other items are action buttons.
    const ownOf = (sec) =>
      sec.items.filter((it) => {
        const set = setParts(it.action);
        // An item marked `own: false` is an action button even though it answers this step.
        return (
          set &&
          set.slot === slot &&
          set.value !== 'true' &&
          set.value !== 'false' &&
          it.own !== false
        );
      });
    let actions = sections
      .filter((sec) => sec.type === 'chips')
      .flatMap((sec) => {
        const own = ownOf(sec);
        return sec.items.filter((it) => it.action && !own.includes(it));
      });
    if (focused)
      actions = [
        {
          key: `${slot}-remove`,
          action: group.pill.action,
          label: 'Remove',
          sr: group.pill.label,
        },
        { key: `${slot}-close`, action: 'close', label: 'Close' },
        ...actions,
      ];
    let tools = [];
    const words = [];
    for (const a of actions) {
      const set = setParts(a.action);
      // An item may name its own icon and say it is not a toggle ("Not sure? Help me choose").
      const toggle = a.toggle ?? Boolean(set && (set.value === 'true' || set.value === 'false'));
      const glyphId = a.icon ?? glyphFor(a.action, slot);
      // A solid action keeps its words even when its icon is a tool's ("Start over" when stuck).
      (ICON_ONLY.has(glyphId) && heading && !a.solid ? tools : words).push(
        pillHtml({
          key: a.key,
          action: a.action,
          label: a.label,
          sr: a.sr,
          solid: a.solid,
          glyphId,
          pressed: toggle ? Boolean(a.hl) : null,
        }),
      );
    }
    // The concept behind this step (knowledge.json), one tap away from its question.
    const topic = vm.topics?.[slot];
    if (topic)
      tools = [
        toolHtml(
          `data-key="kx-${esc(slot)}" data-action="explain:${esc(topic.id)}"`,
          'help',
          `Explain: ${topic.title}`,
        ),
        ...tools,
      ];
    if (lead.length) tools = [...tools, ...(tools.length ? [SEP] : []), ...lead];
    const bar = words.length
      ? `<div class="rg-acts" data-key="acts-${esc(key)}">${words.join('')}</div>`
      : '';
    // A question and its own options share a pin: its heading stays at the rail's top only while
    // they pass under it, never over a summary, a table or buttons further down (QA 44).
    let s = '';
    let pin = null;
    let pinKey = '';
    const close = () => {
      if (pin == null) return;
      s += `<div class="rg-pin" data-key="pin-${esc(pinKey)}">${pin}</div>`;
      pin = null;
    };
    const add = (html, own = true) => {
      if (!html) return;
      if (own && pin != null) pin += html;
      else {
        close();
        s += html;
      }
    };
    sections.forEach((sec, i) => {
      const k = sec.key ?? `${key}-${i}`;
      if (sec.type === 'heading') {
        close();
        pinKey = k;
        // On a revisited step the worded controls sit right under the question.
        pin = headHtml(k, sec.text, tools) + (focused ? bar : '');
      } else if (sec.type === 'text') {
        // "1 more: …" stands in for options the "+N" tile unfolds; with the tile it goes.
        if (!sections.some((o) => o.more?.length && sec.key === `${o.key}-more`))
          add(
            `<p class="rg-note${sec.cls === 'warn' ? ' is-warn' : ''}" data-key="n-${esc(k)}">${esc(sec.text)}</p>`,
          );
      } else if (sec.type === 'summary') add(summaryHtml({ ...sec, key: k }), false);
      else if (sec.type === 'table') add(tableHtml({ ...sec, key: k }), false);
      else if (sec.type === 'datasheet') add(sheetButtons(sec, k), false);
      else if (sec.type === 'members') add(membersHtml({ ...sec, key: k }), false);
      else if (sec.type === 'membersFit') add(mixFitHtml({ ...sec, key: k }), false);
      else if (sec.type === 'chips') {
        const own = ownOf(sec);
        if (own.length) add(tiles({ ...sec, key: k, items: own }, group));
      } else if (sec.items) add(tiles({ ...sec, key: k }, group));
    });
    // The step that chooses among the shortlist: its cards under its question.
    const cards = hasCards(vm.routes) && slot === shortlistSlot(vm.routes);
    if (!(focused && heading)) add(bar, cards);
    if (cards) add(shortlistList(vm.routes, vm.detail ?? 2));
    close();
    return `<section class="rg${focused ? ' is-focused' : ''}" data-key="g-${esc(key)}" data-slot="${esc(slot)}">${s}</section>`;
  }

  function railHtml(vm) {
    const groups = [];
    let prev = null;
    for (const sec of vm.sections) {
      const g = groupOf(sec, prev);
      prev = g;
      const last = groups.at(-1);
      if (last && last.key === g) last.sections.push(sec);
      else groups.push({ key: g, slot: g, sections: [sec] });
    }
    // A group key could repeat (same step twice); keep keys unique.
    const seen = new Map();
    for (const g of groups) {
      const n = seen.get(g.key) ?? 0;
      seen.set(g.key, n + 1);
      if (n) g.key = `${g.key}~${n}`;
    }
    const note = vm.note
      ? `<p class="rail-note is-warn" role="status" data-key="note-${esc(vm.note)}"><span aria-hidden="true">⚠ </span>${esc(vm.note)}</p>`
      : '';
    // The way into the overview, once something is decided, and into the Explain index: beside
    // the first question.
    const open = [
      toolHtml('data-key="kx-open" data-action="explain:index"', 'help', vm.explainOpen ?? ''),
      vm.left.length
        ? toolHtml(
            'data-key="ov-open" data-ov="open"',
            'overview',
            'Overview of your build',
            'Overview',
          )
        : '',
    ].join('');
    const first = groups.findIndex((g) => g.sections.some((s) => s.type === 'heading'));
    const top = first < 0 ? `<div class="rail-top" data-key="ov-top">${open}</div>` : '';
    // A shortlist whose step has no question on screen gets its own group, first.
    const r = vm.routes;
    const own =
      hasCards(r) && !groups.some((g) => g.slot === shortlistSlot(r))
        ? shortlistGroup(r, vm.detail ?? 2)
        : '';
    // The split, capacity and evidence panels follow the shortlist (or open the rail without one).
    const panels = panelsHtml(r);
    const html = groups.map((g, i) => groupHtml(g, vm, i === first ? [open] : []));
    const at = own ? -1 : groups.findIndex((g) => hasCards(r) && g.slot === shortlistSlot(r));
    if (at >= 0) html.splice(at + 1, 0, panels);
    return explainHtml(vm.explain) + top + note + own + (at < 0 ? panels : '') + html.join('');
  }

  // ----- Explain panel: a concept at the speaker's detail level, what it means for this build,
  // related concepts and dated sources; or the index of every concept by category -----
  function explainHtml(x) {
    if (!x) return '';
    const L = x.labels;
    const chip = (it) =>
      `<button type="button" class="ra kx-chip" data-key="kx-c-${esc(it.id)}" data-action="explain:${esc(it.id)}">${esc(it.title)}</button>`;
    const tools = [
      ...(x.id
        ? [
            toolHtml('data-key="kx-less" data-action="detail:-1"', 'simpler', L.simpler),
            toolHtml('data-key="kx-more" data-action="detail:1"', 'more', L.more),
          ]
        : []),
      toolHtml('data-key="kx-close" data-action="close"', 'close', L.close),
    ];
    let s = headHtml('kx', L.heading, tools, `${uid}-kx-h`);
    if (!x.id) {
      s += `<p class="rg-note" data-key="kx-n">${esc(L.index)}</p>`;
      for (const cat of x.index)
        s +=
          `<h3 class="kx-h" data-key="kx-h-${esc(cat.key)}">${esc(cat.label)}</h3>` +
          `<div class="kx-chips" data-key="kx-l-${esc(cat.key)}">${cat.items.map(chip).join('')}</div>`;
    } else {
      s +=
        `<p class="kx-cat" data-key="kx-cat">${esc(x.category)} · <span>${esc(L.level)}</span></p>` +
        x.texts.map((t, i) => `<p class="kx-p" data-key="kx-p${i}">${esc(t)}</p>`).join('');
      if (x.build.length)
        s +=
          `<h3 class="kx-h" data-key="kx-hb">${esc(L.yourBuild)}</h3>` +
          `<ul class="kx-build" data-key="kx-b">${x.build.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`;
      if (x.related.length)
        s +=
          `<h3 class="kx-h" data-key="kx-hr">${esc(L.related)}</h3>` +
          `<div class="kx-chips" data-key="kx-r">${x.related.map(chip).join('')}</div>`;
      const src = x.sources
        .map((v) => {
          const web = /^https:\/\//.test(v.url);
          const name = web ? v.url.replace(/^https:\/\/(www\.)?/, '') : v.url;
          const link = web
            ? `<a href="${esc(v.url)}" target="_blank" rel="noopener noreferrer">${esc(name)}</a>`
            : `<code>${esc(name)}</code>`;
          return `<li>${link} <span class="kx-when">${esc(v.checkedText)}</span></li>`;
        })
        .join('');
      s += `<details class="kx-src" data-key="kx-s"><summary>${esc(L.sources)} (${x.sources.length})</summary><ul>${src}</ul></details>`;
    }
    return `<section class="rg rg-kx" data-key="g-kx-${esc(x.id ?? 'index')}" aria-labelledby="${uid}-kx-h">${s}</section>`;
  }

  // ----- shortlist: 2–3 candidates of a route that is not your own machine -----
  // Each card: title, cost at this use (or unknown with its reason), three key facts, the privacy
  // line, "you have this", Choose, Compare, the official site (new tab) and its data sheet. Every
  // number and policy line has a "Show source" button (URL, checked date, status).
  /** Sources behind the "Show source" buttons, by key; rebuilt every update. */
  let srcs = new Map();
  const srcBtn = (key, title, value, sources, derived = null) => {
    srcs.set(key, { title, value, sources, derived });
    return sourceButton(key, title);
  };
  /** Whether the route has option cards: a shortlist, options listed apart or options left out. */
  const hasCards = (r) =>
    Boolean(r?.shortlist?.length || r?.notConfirmed?.length || r?.excluded?.length);
  const shortlistSlot = (r) =>
    actionSlot(
      [...(r.shortlist ?? []), ...(r.notConfirmed ?? [])].find((x) => x.route === r.route)?.action,
    );
  const idOf = (key) => `${uid}-sl-${String(key).replace(/[^A-Za-z0-9_-]/g, '_')}`;

  /** Cards whose "More about this …" part is open, by candidate key. */
  const openMore = new Set();

  /**
   * One shortlist card. At detail 1 (a newcomer): title, cost at your use, the "good for" line,
   * where the data goes, Choose and the official site; the facts, Compare and the data sheet open
   * behind "More about this plan". From detail 2 everything shows. Values are plain words; their
   * notes, status, source and date are in the "Show source" popover.
   */
  function cardHtml(cand, r, mixed, detail) {
    const k = `sl-${cand.key}`;
    const tid = idOf(cand.key);
    const chosen = r.candidate?.key === cand.key;
    const simple = detail <= 1;
    const open = !simple || openMore.has(cand.key);
    const cost = costText(cand.monthlyCost, r.market);
    const costLine =
      `<div class="sl-cost${cost.unknown ? ' is-unknown' : ''}">` +
      `<span class="sl-k">Cost at your use</span>` +
      `<span class="sl-fig"><b>${esc(cost.main)}</b>${cost.period ? `<span class="sl-per">${esc(cost.period)}</span>` : ''}` +
      srcBtn(
        `${k}-cost`,
        `${cand.title}: cost at your use`,
        [`${cost.main}${cost.period ?? ''}`, cost.basis, cost.sub !== cost.basis ? cost.sub : '']
          .filter(Boolean)
          .join(' · '),
        costSources(cand.monthlyCost),
      ) +
      `</span>` +
      // A partial or unknown cost always says what is missing; the basis is a detail.
      (!simple && cost.basis && cost.basis !== cost.sub
        ? `<span class="sl-sub">${esc(cost.basis)}</span>`
        : '') +
      (cost.sub && (!simple || cost.unknown || cost.partial)
        ? `<span class="sl-sub${cost.unknown || cost.partial ? ' is-warn' : ''}">${esc(cost.sub)}</span>`
        : '') +
      `</div>`;
    const good = goodFor(cand, r.scenario?.needs, r.info?.forNeed);
    const goodLine = good
      ? `<p class="sl-good">${iconSvg('pick', 14)}<span>${esc(good.text)}</span>` +
        srcBtn(
          `${k}-good`,
          `${cand.title}: ${labelOf(good.fact)}`,
          factValue(good.fact) ?? 'unknown',
          factSources(good.fact),
        ) +
        `</p>`
      : cand.why
        ? `<p class="sl-good">${iconSvg('pick', 14)}<span>${esc(cand.why)}</span></p>`
        : '';
    const facts = keyFacts(cand, simple ? Infinity : 3)
      .map((f, i) => [f, i])
      .filter(([f]) => f !== good?.fact)
      .map(([f, i]) => {
        const full = factValue(f);
        const v = plainValue(full);
        return (
          `<li><span class="sl-k">${esc(labelOf(f))}</span>` +
          `<span class="sl-v${v == null ? ' is-unknown' : ''}">${esc(v ?? 'Unknown')}</span>` +
          srcBtn(
            `${k}-f${i}`,
            `${cand.title}: ${labelOf(f)}`,
            [full ?? 'unknown', f.note].filter(Boolean).join(' · '),
            factSources(f),
          ) +
          `</li>`
        );
      })
      .join('');
    const p = cand.privacy;
    const privacy =
      `<p class="sl-priv${p ? '' : ' is-unknown'}">${iconSvg('lock', 14)}` +
      `<span>${esc(privacyText(p, cand))}</span>` +
      srcBtn(
        `${k}-priv`,
        `${cand.title}: where your data goes`,
        [privacyText(p, cand), ...privacyLines(p)].join(' · '),
        privacySources(p),
      ) +
      `</p>`;
    // Team plans: the license (seats × price; seats are accounts, not people at the same moment),
    // the stated requirements as ✓ / ✗ / ? with words, and the admin facts. Each opens its source.
    const lic = licenseText(cand.license, cand.monthlyCost?.currency ?? 'USD');
    const rule = seatRuleText(cand.seatRules);
    const license = lic
      ? `<div class="sl-lic"><span class="sl-k">License</span>` +
        `<span class="sl-row"><span class="sl-v">${esc(lic.formula)} = <b>${esc(lic.main)}</b>${esc(lic.period)}</span>` +
        srcBtn(
          `${k}-lic`,
          `${cand.title}: license`,
          [`${lic.formula} = ${lic.main}${lic.period}`, lic.sub].filter(Boolean).join(' · '),
          lic.sources,
        ) +
        `</span>` +
        (lic.sub ? `<span class="sl-sub is-warn">${esc(lic.sub)}</span>` : '') +
        `<span class="sl-sub">Seats are accounts, not people using it at the same moment.</span>` +
        (rule
          ? `<span class="sl-row"><span class="sl-sub">Plan allows ${esc(rule.charAt(0).toLowerCase() + rule.slice(1))}</span>` +
            srcBtn(
              `${k}-seats`,
              `${cand.title}: seat rules`,
              rule,
              cand.seatRules.source
                ? [
                    {
                      label: 'Seat rules',
                      url: cand.seatRules.source,
                      checked: cand.seatRules.checked ?? null,
                      status: cand.seatRules.status ?? 'sourced',
                    },
                  ]
                : [],
            ) +
            `</span>`
          : '') +
        `</div>`
      : '';
    const rows = requirementRows(cand, wantedRequirements(r));
    const stated = wantedRequirements(r).length > 0;
    const reqs = rows.length
      ? `<div class="sl-reqs"><p class="sl-k" id="${esc(tid)}-req">${stated ? 'Your requirements' : 'What the vendor states'}</p>` +
        `<ul class="sl-req" role="list" aria-labelledby="${esc(tid)}-req">` +
        rows
          .map(
            (row, i) =>
              `<li data-tone="${row.tone}"><span class="req-ic" aria-hidden="true">${row.icon}</span>` +
              `<span class="req-l">${esc(row.label)}</span><span class="req-w">${esc(row.word)}</span>` +
              srcBtn(
                `${k}-r${i}`,
                `${cand.title}: ${row.label}`,
                [row.word, row.fact ? factValue(row.fact) : null, row.note]
                  .filter(Boolean)
                  .join(' · '),
                row.fact ? factSources(row.fact) : [],
              ) +
              `</li>`,
          )
          .join('') +
        `</ul></div>`
      : '';
    const adminFacts = (cand.admin ?? [])
      .map((f, i) => {
        const full = factValue(f);
        const v = plainValue(full);
        return (
          `<li><span class="sl-k">${esc(labelOf(f))}</span>` +
          `<span class="sl-v${v == null ? ' is-unknown' : ''}">${esc(v ?? 'Unknown')}</span>` +
          srcBtn(
            `${k}-a${i}`,
            `${cand.title}: ${labelOf(f)}`,
            [full ?? 'unknown', statusWord(f.status), f.note].filter(Boolean).join(' · '),
            factSources(f),
          ) +
          `</li>`
        );
      })
      .join('');
    const admin = adminFacts
      ? `<div class="sl-admin"><p class="sl-k" id="${esc(tid)}-adm">Admin and agreements, as the vendor states them</p>` +
        `<ul class="sl-facts" role="list" aria-labelledby="${esc(tid)}-adm">${adminFacts}</ul></div>`
      : '';
    // A newcomer sees the requirements they stated; the vendor's full list waits behind "More".
    const reqsUp = stated || !simple;
    const unresolved = (cand.unresolved ?? []).map(reqWord);
    const marks =
      (mixed ? `<span class="mk mk-tag">${esc(KIND_WORD[cand.kind] ?? cand.route)}</span>` : '') +
      (cand.notConfirmed
        ? `<span class="mk mk-nc"><span aria-hidden="true">? </span>not confirmed${unresolved.length ? `: ${esc(unresolved.join(', '))}` : ''}</span>`
        : '') +
      (cand.have ? `<span class="mk mk-have">${DOT}you have this</span>` : '') +
      (chosen ? `<span class="mk mk-cur">${DOT}chosen</span>` : '');
    const sheetKey = `${k}-sheet`;
    sheets.set(sheetKey, { candidate: cand, routes: r, format: 'print' });
    const name = `<span class="rail-sr"> ${esc(cand.title)}</span>`;
    const choose = `<button type="button" class="ra is-solid" data-action="${esc(cand.action)}"${chosen ? ' aria-current="true"' : ''}>${iconSvg('pick', 16)}<span>${chosen ? 'Chosen' : 'Choose'}</span>${name}</button>`;
    const site = cand.start?.url
      ? `<a class="ra sl-link" href="${esc(cand.start.url)}" target="_blank" rel="noopener noreferrer"><span>Official site</span>${name}<span class="rail-sr"> (opens in a new tab)</span><span class="sl-ext" aria-hidden="true">↗</span></a>`
      : '';
    const tools =
      `<div class="sl-acts">` +
      `<button type="button" class="ra" data-cmp="${esc(cand.key)}">${iconSvg('swap', 16)}<span>Compare</span>${name}</button>` +
      `<button type="button" class="ra ra-ic" data-export="${esc(sheetKey)}" aria-label="${esc(`Data sheet: ${cand.title}`)}" data-tip="Data sheet">${iconSvg('sheet', 16)}</button>` +
      `</div>`;
    const more =
      (facts ? `<ul class="sl-facts" role="list">${facts}</ul>` : '') +
      (reqsUp ? '' : reqs) +
      admin +
      (good && cand.why ? `<p class="sl-why">${esc(cand.why)}</p>` : '') +
      tools;
    const what = cand.kind === 'plan' ? 'this plan' : 'this option';
    return (
      `<li class="sl${chosen ? ' is-chosen' : ''}${simple ? ' is-simple' : ''}" data-key="${esc(k)}">` +
      `<article class="sl-card" aria-labelledby="${esc(tid)}">` +
      `<div class="sl-head"><h3 class="sl-t" id="${esc(tid)}">${esc(cand.title)}</h3>` +
      (subtitleOf(cand) ? `<p class="sl-s">${esc(subtitleOf(cand))}</p>` : '') +
      (marks ? `<p class="sl-marks">${marks}</p>` : '') +
      `</div>` +
      costLine +
      goodLine +
      privacy +
      license +
      (reqsUp ? reqs : '') +
      `<div class="sl-acts">${choose}${site}</div>` +
      (simple
        ? `<button type="button" class="sl-more" data-slmore="${esc(cand.key)}" aria-controls="${esc(tid)}-more" aria-expanded="${open}">` +
          `<span>More about ${what}</span><span class="sl-chev" aria-hidden="true">›</span></button>` +
          `<div class="sl-extra" id="${esc(tid)}-more"${open ? '' : ' hidden'}>${more}</div>`
        : more) +
      `</article></li>`
    );
  }

  function shortlistList(r, detail) {
    const all = [...r.shortlist, ...(r.notConfirmed ?? [])];
    const mixed = all.some((x) => x.route !== all[0]?.route);
    const nc = r.notConfirmed ?? [];
    const out = r.excluded ?? [];
    return (
      (r.shortlist.length
        ? `<p class="rg-note" data-key="sl-note">A shortlist, sorted by cost at your use, then name. Not a ranking.</p>` +
          `<ul class="sl-list" role="list" data-key="sl-list" aria-label="Shortlist">${r.shortlist.map((cand) => cardHtml(cand, r, mixed, detail)).join('')}</ul>`
        : `<p class="rg-note is-warn" data-key="sl-none" role="status"><span aria-hidden="true">? </span>No option is confirmed to have everything you must have.</p>`) +
      (nc.length
        ? `<h3 class="sl-h" data-key="sl-nc-h">Listed apart: not confirmed</h3>` +
          `<p class="rg-note" data-key="sl-nc-note">Something these need is not confirmed (each card says what). Ask before you rely on them.</p>` +
          `<ul class="sl-list" role="list" data-key="sl-nc" aria-label="Not confirmed">${nc.map((cand) => cardHtml(cand, r, mixed, detail)).join('')}</ul>`
        : '') +
      (out.length
        ? `<h3 class="sl-h" data-key="sl-out-h">Left out</h3>` +
          `<ul class="sl-out" role="list" data-key="sl-out" aria-label="Left out">` +
          out
            .map(
              (x) =>
                `<li><span class="req-ic" aria-hidden="true">✗</span><span><b>${esc(x.title)}</b>: ${esc(x.why ?? (x.req ? `the vendor states it does not offer ${reqWord(x.req).toLowerCase()}` : 'reason not recorded'))}</span></li>`,
            )
            .join('') +
          `</ul>`
        : '')
    );
  }
  const shortlistGroup = (r, detail) =>
    `<section class="rg rg-sl" data-key="g-shortlist" data-slot="shortlist">` +
    headHtml('sl', 'Your shortlist', []) +
    shortlistList(r, detail) +
    `</section>`;

  // ----- evidence, hybrid legs, capacity and facility (teams, regulated, on-prem, hybrid) -----
  /**
   * The evidence panel for the active option at the stated data class: what is missing, what the
   * vendor states and the questions to ask, each opening its source; and the printable decision
   * and evidence request. Never a verdict: it lists evidence, gaps and questions.
   */
  function evidenceHtml(r) {
    const cand = r.candidate ?? r.shortlist?.[0] ?? r.notConfirmed?.[0] ?? null;
    const ev = evidenceFor(cand, r);
    const met = ev?.met ?? [];
    const missing = ev?.missing ?? [];
    const checklist = ev?.checklist ?? [];
    const records = restrictedClass(r.dataClass);
    if (!met.length && !missing.length && !checklist.length && !records) return '';
    const who = cand?.title ?? 'your setup';
    const id = `${uid}-ev`;
    const item = (x, i, kind) => {
      const label = x.label ?? reqWord(x.req);
      const no = x.outcome === 'no';
      const icon = kind === 'met' ? '✓' : no ? '✗' : '?';
      const tone = kind === 'met' ? 'ok' : no ? 'bad' : 'unknown';
      const text =
        kind === 'met'
          ? `Vendor states: ${plainValue(factValue(x)) ?? 'yes'}`
          : `${no ? 'Not offered' : 'Not confirmed'}: ${x.why ?? 'no published statement found'}`;
      return (
        `<li data-tone="${tone}"><span class="req-ic" aria-hidden="true">${icon}</span>` +
        `<span class="ev-l"><span class="ev-t">${esc(label)}</span><span class="ev-w">${esc(text)}</span></span>` +
        srcBtn(
          `ev-${kind}-${i}`,
          `${who}: ${label}`,
          [kind === 'met' ? (factValue(x) ?? text) : text, x.note].filter(Boolean).join(' · '),
          evidenceSources(x),
        ) +
        `</li>`
      );
    };
    const list = (key, title, items, kind) =>
      items.length
        ? `<h3 class="ev-h" data-key="ev-${key}-h" id="${id}-${key}">${esc(title)} (${items.length})</h3>` +
          `<ul class="ev-list" role="list" data-key="ev-${key}" aria-labelledby="${id}-${key}">${items.map((x, i) => item(x, i, kind)).join('')}</ul>`
        : '';
    sheets.set('ev-sheet', {
      evidence: { candidate: cand, evidence: { met, missing, checklist }, routes: r },
      format: 'print',
    });
    return (
      `<section class="rg rg-ev" data-key="p3-evidence" aria-labelledby="${id}-h">` +
      headHtml('ev', `Evidence for ${who}`, [], `${id}-h`) +
      `<p class="rg-note" data-key="ev-note">What the vendor states, what is missing and what to ask${r.dataClass ? ` for ${esc(dataClassWord(r.dataClass))}` : ''}. Evidence, not an approval.</p>` +
      // One way to the printable request (QA 74), above the lists so it never needs a scroll.
      `<div class="sl-acts" data-key="ev-acts"><button type="button" class="ra" data-export="ev-sheet">${iconSvg('sheet', 16)}<span>Decision and evidence request</span><span class="rail-sr"> (printable page)</span></button></div>` +
      (records
        ? `<p class="ev-rec" role="note" data-key="ev-rec"><span aria-hidden="true">⚠ </span>${esc(NO_RECORDS)}</p>`
        : '') +
      list('missing', 'Missing evidence', missing, 'missing') +
      list('met', 'What the vendor states', met, 'met') +
      (checklist.length
        ? `<h3 class="ev-h" data-key="ev-q-h" id="${id}-q">Questions to ask (${checklist.length})</h3>` +
          `<ol class="ev-list ev-q" data-key="ev-q" aria-labelledby="${id}-q">` +
          checklist
            .map(
              (q, i) =>
                `<li><span class="req-ic" aria-hidden="true">${i + 1}</span><span class="ev-l"><span class="ev-t">${esc(q.question)}</span>${q.why ? `<span class="ev-w">${esc(q.why)}</span>` : ''}</span>` +
                srcBtn(
                  `ev-q-${i}`,
                  `Question ${i + 1}`,
                  q.question,
                  evidenceSources({ ...q, label: 'Why ask this', note: q.why }),
                ) +
                `</li>`,
            )
            .join('') +
          `</ol>`
        : '') +
      `</section>`
    );
  }

  /** Hybrid: each leg's data, share, option and cost; the shares' sum; no fallback between legs. */
  function legsHtml(r) {
    const legs = r.legs ?? [];
    if (!legs.length) return '';
    const total = r.hybridTotal ?? null;
    const pctOf = (s) => (Number(s) <= 1 ? Number(s) * 100 : Number(s));
    const pct =
      total?.shareSum != null
        ? pctOf(total.shareSum)
        : legs.reduce((a, l) => a + (Number.isFinite(Number(l.share)) ? pctOf(l.share) : 0), 0);
    // Nothing stated yet is not an error: the shares are asked for next.
    const stated = Boolean(total?.sharesSet) || legs.some((l) => l.share != null);
    const blocked = legs.filter((l) => l.blocked);
    const unconfirmed = legs.filter((l) => l.unconfirmed);
    const ok = Math.abs(pct - 100) < 0.5 && !blocked.length && !unconfirmed.length;
    // The total names each leg whose cost is unknown by what it is, not by its key.
    const legName = (key) => {
      const leg = legs.find((l) => l.key === key);
      if (!leg) return String(key);
      const what = leg.candidate?.title ?? ROUTE_WORD[leg.route] ?? 'unchosen';
      return /^Your\b/.test(what) ? `${lcYour(what)} leg` : `the ${what} leg`;
    };
    const t = total
      ? costText({ ...total, unknowns: (total.unknowns ?? []).map(legName) }, r.market)
      : null;
    const id = `${uid}-lg`;
    return (
      `<section class="rg rg-lg" data-key="p3-legs" aria-labelledby="${id}-h">` +
      headHtml('lg', 'Your split', [], `${id}-h`) +
      `<ul class="lg-list" role="list" data-key="lg-list">` +
      legs
        .map((leg, i) => {
          const mc = leg.monthlyCost ?? leg.candidate?.monthlyCost ?? null;
          const c = costText(
            mc && { ...mc, unknowns: (mc.unknowns ?? []).filter((u) => u !== 'leg') },
            r.market,
          );
          return (
            `<li class="lg">` +
            `<p class="lg-t"><b>${esc(shareText(leg.share))}</b> ${esc(dataClassWord(leg.dataClass))}</p>` +
            (leg.blocked
              ? `<p class="lg-s lg-blocked" data-key="lg-${i}-blocked">cannot go to ${esc(lcYour(ROUTE_WORD[leg.route] ?? 'an option'))}: ${esc(leg.blocked)}</p>`
              : `<p class="lg-s">to ${esc(leg.candidate ? lcYour(leg.candidate.title) : `${lcYour(ROUTE_WORD[leg.route] ?? 'an option')}, not chosen yet`)}${leg.candidate && leg.example ? ' <span class="lg-auto">(an example: the first on that shortlist, not your choice yet)</span>' : ''}${leg.unconfirmed ? ' <span class="lg-auto">(no option confirmed to meet your requirements)</span>' : ''}</p>`) +
            `<p class="lg-c${c.unknown ? ' is-unknown' : ''}"><span>${c.unknown ? `Cost ${esc(c.sub.replace(/^./, (ch) => ch.toLowerCase()))}` : `${esc(c.main)}${esc(c.period ?? '')}${c.partial ? ` · ${esc(c.sub)}` : ''}`}</span>` +
            srcBtn(
              `lg-${i}-cost`,
              `${leg.candidate?.title ?? 'Leg'}: cost`,
              [`${c.main}${c.period ?? ''}`, c.basis, c.sub].filter(Boolean).join(' · '),
              costSources(mc),
            ) +
            `</p></li>`
          );
        })
        .join('') +
      `</ul>` +
      `<p class="lg-sum" data-key="lg-sum" data-tone="${ok ? 'ok' : stated || blocked.length ? 'bad' : 'unknown'}"><span aria-hidden="true">${ok ? '✓' : stated || blocked.length ? '✗' : '?'} </span>${ok ? 'Shares add up to 100%' : blocked.length ? 'Blocked: your words must stay on this device, so this split cannot be used as set' : unconfirmed.length ? 'Not ready: a leg has no option confirmed to meet your requirements' : stated ? `Shares add up to ${Math.round(pct)}%; they must add up to 100%` : 'Shares not set yet: choose how the work divides below (they add up to 100%).'}</p>` +
      `<p class="rg-note" data-key="lg-fb">No fallback between the legs: if one is down, its work waits. Nothing moves to the other leg.</p>` +
      (t
        ? `<p class="lg-total" data-key="lg-total"><span class="sl-k">Total</span> <b>${esc(t.main)}</b>${esc(t.period ?? '')}${t.unknown || t.partial ? `<span class="sl-sub is-warn">${esc(t.sub)}</span>` : ''}</p>`
        : '') +
      `</section>`
    );
  }

  /** Load unknowns in words (codes from the engine). */
  const UNKNOWN_WORD = {
    speed: 'speed (sized from memory alone)',
    vendor_capacity: 'the vendor’s capacity for your plan',
  };
  /** Own server or buy/colocate: at target vs one node down, and the facility cost. */
  function capacityHtml(r) {
    const load = r.load ?? null;
    const fac = facilityText(r.facility);
    if (!load && !fac) return '';
    const id = `${uid}-cap`;
    const LOAD_DERIVED =
      'Worked out here with load.js from your peak at once: an estimate, not a measurement.';
    const loadRow = (key, label, x) => {
      const t = loadCaseText(x);
      return (
        `<li data-tone="${t.tone}"><span class="sl-k">${esc(label)}</span>` +
        `<span class="cap-v"><span>${esc(t.main)}</span><span class="cap-verdict">${esc(t.verdict)}</span>${t.sub ? `<span class="sl-sub">${esc(t.sub)}</span>` : ''}</span>` +
        srcBtn(
          `cap-${key}`,
          label,
          [t.main, t.verdict, t.sub].filter(Boolean).join(' · '),
          [],
          LOAD_DERIVED,
        ) +
        `</li>`
      );
    };
    const spare = Number(r.values?.nodesSpare ?? load?.spare ?? 0) > 0;
    // What one node down does, from the row above, never a fixed promise.
    const down = load?.withNodeDown ?? null;
    const downFits = down?.fits ?? null;
    const spareText = spare
      ? `Includes one spare node (drawn dashed on the bench).${downFits === false ? ' Even so, with one node down the peak does not fit.' : ''}`
      : downFits === true
        ? 'No spare node needed: with one down, the rest still carry the peak.'
        : downFits === false
          ? `No spare node: with one down, ${down?.nodes ? 'the rest cannot carry the peak' : 'nothing is left to serve the peak'}. A spare node would cover it.`
          : 'No spare node: whether the rest carry the peak with one down is unknown.';
    return (
      `<section class="rg rg-cap" data-key="p3-capacity" aria-labelledby="${id}-h">` +
      headHtml('cap', fac ? 'Capacity and facility' : 'Load', [], `${id}-h`) +
      (load?.vendorRun
        ? // A service someone else runs: the peak is its own row, apart from seats (licenses).
          `<ul class="cap-list" role="list" data-key="cap-load">` +
          `<li data-tone="unknown"><span class="sl-k">Peak at once</span>` +
          `<span class="cap-v"><span>${esc(load.peakStreams)} ${Number(load.peakStreams) === 1 ? 'person' : 'people'} at the same moment</span>` +
          `<span class="sl-sub">The vendor runs the capacity; its limits for your plan are not published.</span></span></li></ul>`
        : load
          ? `<ul class="cap-list" role="list" data-key="cap-load">` +
            loadRow('target', 'At target', load.atTarget) +
            loadRow('down', 'With one node down', load.withNodeDown) +
            `</ul>` +
            `<p class="rg-note" data-key="cap-spare">${esc(spareText)}${load.unknowns?.length ? ` Unknown: ${esc(load.unknowns.map((u) => UNKNOWN_WORD[u] ?? String(u).replace(/_/g, ' ')).join(', '))}.` : ''}</p>`
          : '') +
      (fac
        ? `<div class="cap-fac" data-key="cap-fac"><span class="sl-k">Facility power</span>` +
          `<span class="sl-row"><span class="sl-v"><b>${esc(fac.main)}</b>${esc(fac.period)}</span>` +
          srcBtn(
            'cap-fac',
            'Facility power cost',
            [fac.formula, `${fac.main}${fac.period}`, fac.sub].filter(Boolean).join(' · '),
            fac.sources,
          ) +
          `</span>` +
          `<span class="sl-sub">${esc(fac.formula)}</span>` +
          `<span class="sl-sub">${esc(fac.tariff)}${fac.pueUser ? '' : '; PUE is an industry average assumption you can change'}</span>` +
          (fac.sub ? `<span class="sl-sub is-warn">${esc(fac.sub)}</span>` : '') +
          `<span class="sl-row"><span class="sl-v">${esc(fac.colo)}${fac.coloRef ? ` · ${esc(fac.coloRef)}` : ''}</span>` +
          (fac.refSources.length
            ? srcBtn('cap-colo', 'Colocation market reference', fac.coloRef ?? '', fac.refSources)
            : '') +
          `</span></div>`
        : '') +
      `</section>`
    );
  }

  /** The phase-3 panels in reading order: the split, capacity and facility, then the evidence. */
  const panelsHtml = (r) => (r ? legsHtml(r) + capacityHtml(r) + evidenceHtml(r) : '');

  // ---------- keyed reconcile ----------
  const SKIP = new Set(['tabindex', 'aria-describedby', 'aria-expanded']);
  let entered = [];
  let leaving = 0;
  let refocus = false; // focus sat in a tile that left: hand it to the new step
  let lastPrimary = null; // the question the rail last scrolled to

  function leave(el) {
    if (el.contains(document.activeElement)) refocus = true;
    if (pop.dataset.for && el.querySelector(`[data-detail="${CSS.escape(pop.dataset.for)}"]`))
      hide();
    if (reduceMotion.matches) return el.remove();
    leaving += 1;
    el.classList.add('leaving');
    el.removeAttribute('data-key');
    el.inert = true;
    setTimeout(() => el.remove(), LEAVE_MS);
  }

  function enter(el) {
    entered.push(el);
    for (const d of el.querySelectorAll('[data-key]')) entered.push(d);
  }

  const isKeyed = (n) => n.nodeType === 1 && n.hasAttribute('data-key');
  function patch(a, b) {
    for (const { name, value } of [...b.attributes])
      if (!SKIP.has(name) && a.getAttribute(name) !== value) a.setAttribute(name, value);
    for (const { name } of [...a.attributes])
      if (!SKIP.has(name) && !b.hasAttribute(name)) a.removeAttribute(name);
    patchChildren(a, b);
  }
  function patchChildren(a, b) {
    const an = [...a.childNodes].filter((n) => !n.classList?.contains('leaving'));
    const bn = [...b.childNodes];
    if ((an.length || bn.length) && an.every(isKeyed) && bn.every(isKeyed)) return keyed(a, an, bn);
    if (an.length === bn.length && an.every((n, i) => n.nodeName === bn[i].nodeName)) {
      an.forEach((n, i) => {
        if (n.nodeType === 1) patch(n, bn[i]);
        else if (n.data !== bn[i].data) n.data = bn[i].data;
      });
      return;
    }
    a.replaceChildren(...bn);
  }
  function keyed(parent, an, bn) {
    const old = new Map(an.map((n) => [n.dataset.key, n]));
    const next = bn.map((b) => {
      const a = old.get(b.dataset.key);
      if (!a) {
        enter(b);
        return b;
      }
      old.delete(b.dataset.key);
      patch(a, b);
      return a;
    });
    for (const a of old.values()) leave(a);
    let ref = parent.firstChild;
    for (const n of next) {
      while (ref && ref !== n && ref.classList?.contains('leaving')) ref = ref.nextSibling;
      if (ref === n) ref = ref.nextSibling;
      else parent.insertBefore(n, ref);
    }
  }

  // ---------- roving focus ----------
  function rove(list) {
    // Tiles on their way out (inert, removed after the leave animation) never hold the tab stop.
    const tiles = [...list.querySelectorAll(':scope > .rl > .rt')].filter(
      (t) => !t.closest('.leaving'),
    );
    if (!tiles.length || tiles.some((t) => t.tabIndex === 0)) return;
    const pick =
      tiles.find((t) => t.classList.contains('is-current')) ??
      tiles.find((t) => t.classList.contains('is-hint')) ??
      tiles[0];
    pick.tabIndex = 0;
  }
  function moveTo(tile, focusOptions) {
    const list = tile.closest('.rg-tiles');
    for (const t of list.querySelectorAll(':scope > .rl > .rt')) t.tabIndex = t === tile ? 0 : -1;
    tile.focus(focusOptions);
    // Clear of the question pinned above it and of the "More" button at the foot.
    const head = tile.closest('.rg-pin')?.querySelector('.rg-head');
    tile.style.scrollMargin = `${head ? head.offsetHeight + 8 : 8}px 0 44px`;
    tile.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
      behavior: reduceMotion.matches ? 'auto' : 'smooth',
    });
  }

  // ---------- details popover ----------
  let pinned = false;
  let hoverTimer = 0;
  let anchor = null;

  function show(key, el, pin) {
    const d = details.get(key);
    if (!d) return;
    clearTimeout(hoverTimer);
    if (anchor && anchor !== el) unlink();
    anchor = el;
    pinned = pin;
    pop.dataset.for = key;
    pop.classList.toggle('is-pinned', pin);
    pop.innerHTML =
      `<p class="rp-t">${esc(d.title)}</p><ul class="rp-l" role="list">` +
      d.lines
        .map((l) => {
          const kv = KV.exec(l.text);
          const tone = l.tone && l.tone !== 'm' ? ` t-${l.tone}` : '';
          return kv
            ? `<li class="rp-kv${tone}"><span class="rp-k">${esc(kv[1])}</span><span>${esc(kv[2])}</span></li>`
            : `<li class="rp-x${tone}">${esc(l.text)}</li>`;
        })
        .join('') +
      `</ul>`;
    pop.hidden = false;
    place();
    const tile = el.closest('.rl')?.querySelector('.rt') ?? el;
    tile.setAttribute('aria-describedby', `${pop.id} ${keysHint.id}`);
    el.closest('.rl, .rs, .rc-h')?.querySelector('.rt-i')?.setAttribute('aria-expanded', 'true');
  }
  function place() {
    if (pop.hidden || !anchor?.isConnected) return;
    const r = (anchor.closest('.rl, .rs, .rc-h') ?? anchor).getBoundingClientRect();
    const pw = pop.offsetWidth;
    const ph = pop.offsetHeight;
    const vw = innerWidth;
    const vh = innerHeight;
    let left;
    let top;
    // Wide: beside the whole rail (so a compare column's facts never cover the table).
    const edge = Math.min(r.left, root.getBoundingClientRect().left);
    if (wideMedia.matches && edge - pw - 14 >= 8) {
      left = edge - pw - 14;
      top = clamp(r.top + r.height / 2 - ph / 2, 8, vh - ph - 8);
    } else {
      left = clamp(r.left + r.width / 2 - pw / 2, 8, vw - pw - 8);
      top = r.top - ph - 10 >= 8 ? r.top - ph - 10 : Math.min(r.bottom + 10, vh - ph - 8);
    }
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }
  function unlink() {
    if (!anchor) return;
    const scope = anchor.closest('.rl, .rs, .rc-h');
    scope?.querySelector('.rt')?.setAttribute('aria-describedby', keysHint.id);
    scope?.querySelector('.rt-i')?.setAttribute('aria-expanded', 'false');
  }
  function hide() {
    clearTimeout(hoverTimer);
    unlink();
    anchor = null;
    pinned = false;
    pop.hidden = true;
    delete pop.dataset.for;
  }
  const toggle = (key, el) =>
    !pop.hidden && pinned && pop.dataset.for === key ? hide() : show(key, el, true);

  // ---------- overview ----------
  let lastVm = null;
  /** { parts, selected } while the overview is shown; null shows the open questions. */
  let overview = null;
  /** Sections whose held-back options are unfolded (their "+N" tile was used), by section key. */
  const unfolded = new Set();

  function overviewHtml() {
    const { parts, selected } = overview;
    const items = parts.map((p) => {
      const kind = kindOf(p);
      const kindLabel = KIND_LABEL[kind] ?? '';
      const open = p.slot === selected;
      const id = `${uid}-ov-${p.slot}`;
      const lines = (p.lines ?? [])
        .filter(Boolean)
        .map((text) => {
          const kv = KV.exec(text);
          return kv
            ? `<li class="rp-kv"><span class="rp-k">${esc(kv[1])}</span><span>${esc(kv[2])}</span></li>`
            : `<li class="rp-x">${esc(text)}</li>`;
        })
        .join('');
      // The part's own words without its kind repeated ("Engine: llama.cpp" under "Engine").
      const name = bareTitle(p.title, kindLabel);
      const label = `${kindLabel ? `${kindLabel}: ` : ''}${name}.${open ? ' Shown on the build; description below.' : ''}`;
      return (
        `<li class="rl ov-part${open ? ' is-open' : ''}" data-key="ov-${esc(p.slot)}">` +
        `<button type="button" class="rt rt-row rt-part${open ? ' is-current' : ''}" data-part="${esc(p.slot)}" tabindex="-1" aria-controls="${esc(id)}" aria-label="${esc(label)}"${open ? ' aria-current="true"' : ''}>` +
        `<span class="rt-g">${partGlyph(p, kind)}</span>` +
        `<span class="rt-t"><span class="rt-l">${esc(name)}</span>${kindLabel ? `<span class="rt-s">${esc(kindLabel)}</span>` : ''}` +
        `${open ? `<span class="mk mk-cur">${DOT}on the build</span>` : ''}</span></button>` +
        `<div class="ov-desc" id="${esc(id)}" role="region" aria-label="${esc(p.title)}"><div class="ov-in">` +
        `<p class="ov-t">${esc(p.title)}</p><ul class="rp-l" role="list">${lines}</ul></div></div></li>`
      );
    });
    return (
      `<section class="rg rg-ov" data-key="g-overview" aria-labelledby="${uid}-ov-h">` +
      headHtml(
        'ov',
        'Your build',
        [toolHtml('data-key="ov-back" data-ov="back"', 'back', 'Back to choices')],
        `${uid}-ov-h`,
      ) +
      `<p class="rg-note" data-key="ov-n">Pick a part to see it on the build.</p>` +
      `<ul class="rg-tiles rg-rows ov-list" role="list" data-key="ov-list" aria-label="Parts of your build">${items.join('')}</ul></section>`
    );
  }

  const partTile = (slot) => body.querySelector(`[data-part="${CSS.escape(slot)}"]`);
  function setSelected(slot) {
    if (!overview || overview.selected === slot) return;
    overview.selected = slot;
    render();
    onFocusPart(slot);
    if (!slot) return;
    // Once the description has opened, keep the part and its words in view.
    setTimeout(
      () =>
        partTile(slot)
          ?.closest('.rl')
          ?.scrollIntoView({
            block: 'nearest',
            behavior: reduceMotion.matches ? 'auto' : 'smooth',
          }),
      reduceMotion.matches ? 0 : 460,
    );
  }

  function leaveOverview({ notify }) {
    if (!overview) return;
    const had = root.contains(document.activeElement);
    const selected = overview.selected;
    overview = null;
    if (selected) onFocusPart(null);
    render();
    if (had) body.querySelector('[data-ov="open"]')?.focus({ preventScroll: true });
    if (notify) onOverviewClose();
  }

  /** Show the parts of the build (or, with null, the open questions again). */
  function showOverview(parts) {
    if (!parts) return leaveOverview({ notify: false });
    const entering = !overview;
    const had = root.contains(document.activeElement);
    let selected = overview?.selected ?? null;
    if (selected && !parts.some((p) => p.slot === selected)) {
      selected = null;
      onFocusPart(null);
    }
    overview = { parts, selected };
    if (entering) lastPrimary = null;
    render();
    if (entering && had)
      (partTile(selected ?? parts[0]?.slot ?? '') ?? body.querySelector('[data-ov="back"]'))?.focus(
        { preventScroll: true },
      );
  }

  // ---------- events ----------
  let suppressClick = false;
  let press = null;

  body.addEventListener('click', (e) => {
    const info = e.target.closest('[data-info]');
    if (info) {
      e.preventDefault();
      toggle(info.dataset.info, info);
      return;
    }
    const sheet = e.target.closest('[data-export]');
    if (sheet) {
      e.preventDefault();
      hide();
      exportSheet(sheet.dataset.export);
      return;
    }
    const more = e.target.closest('[data-more]');
    if (more) {
      e.preventDefault();
      hide();
      const list = more.closest('.rg-tiles');
      const before = new Set([...list.querySelectorAll('.rt[data-action]')]);
      unfolded.add(more.dataset.more);
      render();
      // Focus goes to the first option that just appeared, where the "+N" tile was.
      const first = [...list.querySelectorAll('.rt[data-action]')].find((t) => !before.has(t));
      // From a tap the details stay closed; from the keyboard (no pointer: detail 0) they open.
      if (first) moveTo(first, { focusVisible: e.detail === 0 });
      return;
    }
    const ov = e.target.closest('[data-ov]');
    if (ov) {
      e.preventDefault();
      hide();
      if (ov.dataset.ov === 'open') onOverview();
      else leaveOverview({ notify: true });
      return;
    }
    const part = e.target.closest('[data-part]');
    if (part) {
      e.preventDefault();
      setSelected(overview?.selected === part.dataset.part ? null : part.dataset.part);
      return;
    }
    const src = e.target.closest('[data-src]');
    if (src) {
      e.preventDefault();
      hide();
      const entry = srcs.get(src.dataset.src);
      if (entry) sourcePop().open(src, entry);
      return;
    }
    const slMore = e.target.closest('[data-slmore]');
    if (slMore) {
      e.preventDefault();
      hide();
      const key = slMore.dataset.slmore;
      if (openMore.has(key)) openMore.delete(key);
      else openMore.add(key);
      render();
      return;
    }
    const cmp = e.target.closest('[data-cmp]');
    if (cmp) {
      e.preventDefault();
      hide();
      onAction(`cmpc:${cmp.dataset.cmp}`, cmp.getBoundingClientRect());
      return;
    }
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    e.preventDefault();
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    hide();
    onAction(btn.dataset.action, btn.getBoundingClientRect());
  });

  body.addEventListener('keydown', (e) => {
    const tile = e.target.closest('.rt');
    if (e.key === 'Escape' && !pop.hidden) {
      e.preventDefault();
      hide();
      return;
    }
    // Overview: arrows move and show that part; Escape folds the description away.
    if (overview) {
      if (e.key === 'Escape' && overview.selected) {
        e.preventDefault();
        const slot = overview.selected;
        setSelected(null);
        partTile(slot)?.focus();
        return;
      }
      const part = e.target.closest('[data-part]');
      if (part) {
        const list = [...part.closest('.rg-tiles').querySelectorAll(':scope > .rl > .rt')];
        const i = list.indexOf(part);
        const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
        const j = step
          ? (i + step + list.length) % list.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? list.length - 1
              : null;
        if (j == null) return;
        e.preventDefault();
        moveTo(list[j]);
        setSelected(list[j].dataset.part);
        return;
      }
    }
    if (!tile) return;
    if (e.key === 'i' || e.key === 'I' || e.key === '?') {
      e.preventDefault();
      toggle(tile.dataset.detail, tile);
      return;
    }
    const list = [...tile.closest('.rg-tiles').querySelectorAll(':scope > .rl > .rt')];
    const i = list.indexOf(tile);
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    let j = null;
    // In a grid (round tiles in rows) up and down move by row, to the nearest tile in the column.
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') j = verticalOf(list, i, step);
    if (j == null && step) j = (i + step + list.length) % list.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = list.length - 1;
    if (j == null) return;
    e.preventDefault();
    moveTo(list[j]);
  });

  // A model's usage (select) and users (number field): a change is one click action. Typing commits
  // on Enter or when the field is left; arrow keys and the spinner settle for a moment first, so
  // one held key is one turn.
  let typed = null;
  const commitField = (el) => {
    clearTimeout(typed);
    typed = null;
    let value = el.value;
    if (el.type === 'number') {
      const n = Math.round(Number(value));
      if (!Number.isFinite(n)) return;
      value = String(clamp(n, USERS_MIN, USERS_MAX));
      el.value = value;
    }
    delete el.dataset.dirty;
    if (value !== el.getAttribute('value') || el.tagName === 'SELECT')
      onAction(`set:${el.dataset.set}:${value}`, el.getBoundingClientRect());
  };
  body.addEventListener('input', (e) => {
    const el = e.target.closest?.('input[data-set]');
    if (el) el.dataset.dirty = '1';
  });
  body.addEventListener('change', (e) => {
    const el = e.target.closest?.('[data-set]');
    if (!el) return;
    if (el.tagName === 'SELECT') return commitField(el);
    clearTimeout(typed);
    typed = setTimeout(() => commitField(el), 450);
  });
  body.addEventListener('keydown', (e) => {
    const el = e.target.closest?.('input[data-set]');
    if (el && e.key === 'Enter') {
      e.preventDefault();
      commitField(el);
    }
  });

  body.addEventListener('focusin', (e) => {
    const tile = e.target.closest('.rt');
    if (!tile) return;
    for (const t of tile.closest('.rg-tiles').querySelectorAll(':scope > .rl > .rt'))
      t.tabIndex = t === tile ? 0 : -1;
    if (tile.matches(':focus-visible')) show(tile.dataset.detail, tile, false);
  });
  body.addEventListener('focusout', (e) => {
    if (!pinned && e.target.closest('.rt')) hide();
  });

  // A click or tap puts hover details away. They come back only once the mouse really moves (a
  // tile that slides in under a resting pointer does not count), and not on the clicked option
  // until the pointer has left it.
  let quiet = null;
  let still = false;
  const hoverTile = (tile) => {
    if (!tile || pinned || anchor === tile || quiet?.contains(tile)) return;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => show(tile.dataset.detail, tile, false), 280);
  };
  body.addEventListener('pointerdown', (e) => {
    quiet = e.target.closest('.rl');
    still = true;
    if (!pinned) hide();
  });
  body.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'mouse' && !still) hoverTile(e.target.closest('.rt'));
  });
  document.addEventListener(
    'pointermove',
    (e) => {
      if (!still || e.pointerType !== 'mouse' || !(e.movementX || e.movementY)) return;
      still = false;
      if (body.contains(e.target)) hoverTile(e.target.closest('.rt'));
    },
    { passive: true },
  );
  body.addEventListener('pointerout', (e) => {
    if (e.pointerType !== 'mouse' || pinned) return;
    const from = e.target.closest('.rl');
    if (!from || from.contains(e.relatedTarget)) return;
    if (from === quiet) quiet = null;
    clearTimeout(hoverTimer);
    // Details stay only for a tile reached from the keyboard; a clicked tile keeps no tooltip.
    const keyed = document.activeElement === anchor && anchor?.matches(':focus-visible');
    if (anchor && from.contains(anchor) && !keyed) hide();
  });

  // Long-press on touch opens the details instead of choosing.
  body.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    const tile = e.target.closest('.rt');
    if (!tile?.dataset.detail) return;
    press = {
      x: e.clientX,
      y: e.clientY,
      timer: setTimeout(() => {
        suppressClick = true;
        show(tile.dataset.detail, tile, true);
      }, LONG_PRESS_MS),
    };
  });
  const endPress = () => press && (clearTimeout(press.timer), (press = null));
  body.addEventListener('pointermove', (e) => {
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) endPress();
  });
  body.addEventListener('pointerup', endPress);
  body.addEventListener('pointercancel', endPress);
  body.addEventListener('contextmenu', (e) => e.target.closest('.rt') && e.preventDefault());

  document.addEventListener('pointerdown', (e) => {
    if (!pop.hidden && pinned && !root.contains(e.target) && !pop.contains(e.target)) hide();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !pop.hidden && !root.contains(e.target)) hide();
  });
  root.addEventListener('scroll', () => !pop.hidden && place(), { capture: true, passive: true });
  addEventListener('resize', () => !pop.hidden && place(), { passive: true });

  // ---------- update ----------
  /** Rebuild the rail from `build()`, which fills the details and data-sheet maps afresh. */
  function paint(build) {
    details = new Map();
    srcs = new Map();
    sheets = new Map();
    tipCache.clear();
    entered = [];
    leaving = 0;
    refocus = false;
    const tpl = document.createElement('template');
    tpl.innerHTML = build();
    const next = document.createElement('div');
    next.append(tpl.content);
    // One option name under two questions ("Data in the EU" as a must and as a nice-to-have):
    // each button also says which question it answers.
    const byName = new Map();
    for (const b of next.querySelectorAll('button[aria-label]')) {
      const k = b.getAttribute('aria-label');
      byName.set(k, [...(byName.get(k) ?? []), b]);
    }
    for (const [k, same] of byName) {
      if (same.length < 2) continue;
      const qs = same.map((b) => b.closest('section')?.querySelector('.rg-q')?.textContent ?? '');
      if (new Set(qs).size < 2) continue;
      same.forEach((b, i) => qs[i] && b.setAttribute('aria-label', `${k} (${qs[i]})`));
    }
    patchChildren(body, next);

    for (const list of body.querySelectorAll('.rg-tiles')) rove(list);
    // Fields show the build's values unless someone is typing in them.
    for (const el of body.querySelectorAll('[data-set]')) {
      if (el.dataset.dirty && el === document.activeElement) continue;
      const want =
        el.tagName === 'SELECT'
          ? (el.querySelector('option[selected]')?.value ?? el.value)
          : el.getAttribute('value');
      if (el.value !== want) el.value = want;
    }
    if (sheets.size) loadSheet().catch(() => {});
    for (const t of body.querySelectorAll('.rt:not([aria-describedby])'))
      t.setAttribute('aria-describedby', t.dataset.detail ? keysHint.id : keysOnly.id);
    // aria-expanded is runtime state the reconcile leaves alone: set the disclosures' own.
    for (const b of body.querySelectorAll('[data-slmore]'))
      b.setAttribute('aria-expanded', String(openMore.has(b.dataset.slmore)));

    // New content: the question and its tools show at once; only the options (rows, tiles, notes)
    // come in, quickly staggered. Containers never fade, or their heading would wait with them.
    if (entered.length && !reduceMotion.matches) {
      const d0 = leaving ? LEAVE_MS - 40 : 0;
      let i = 0;
      const leaves = entered.filter(
        (el) =>
          !el.matches('.rg, .rg-head, .rg-q, .rg-tools, .rg-tools *, h2, h3, [data-key^="sep"]') &&
          !el.querySelector('[data-key]'),
      );
      for (const el of leaves) {
        el.classList.add('enter');
        if (el.classList.contains('rl') || el.classList.contains('ra')) i += 1;
        el.style.setProperty('--i', String(Math.min(i, 8)));
        el.style.setProperty('--d0', `${d0}ms`);
      }
      body.getBoundingClientRect(); // commit the start state so the transitions run
      requestAnimationFrame(() => {
        for (const el of leaves) el.classList.remove('enter');
      });
    }

    // Focus that sat in a tile that left goes to the new question's options (its roving tile),
    // not to a rail-wide tool above them.
    if (refocus) {
      const live = (el) => !el.closest('.leaving');
      const first =
        [...body.querySelectorAll('.rt[tabindex="0"]')].find(live) ??
        [...body.querySelectorAll('.rg .ra')].find(live);
      first?.focus({ preventScroll: true });
    }
    if (pop.dataset.for && (!details.has(pop.dataset.for) || !anchor?.isConnected)) hide();
    else if (pop.dataset.for) show(pop.dataset.for, anchor, pinned);
  }

  function render() {
    if (overview) {
      paint(overviewHtml);
      // aria-expanded is runtime state the reconcile leaves alone; the parts own theirs.
      for (const b of body.querySelectorAll('[data-part]'))
        b.setAttribute('aria-expanded', String(b.dataset.part === overview.selected));
      return;
    }
    if (!lastVm) return;
    const vm = lastVm;
    paint(() => railHtml(vm));

    // A new question that starts below the fold (the ways out under the model list) scrolls into
    // view once the old tiles have left. A decided step shown only as context is skipped.
    const decided = new Set(vm.left.map((p) => p.key));
    const groups = [...body.querySelectorAll(':scope > .rg:not(.leaving)')];
    const primary =
      groups.find((g) => vm.displayed.includes(g.dataset.slot) || !decided.has(g.dataset.slot)) ??
      groups[0];
    const key = primary?.dataset.key ?? null;
    if (primary && key !== lastPrimary)
      setTimeout(
        () => {
          if (!primary.isConnected || root.scrollHeight <= root.clientHeight) return;
          root.scrollTo({
            top: primary === groups[0] ? 0 : primary.offsetTop - 12,
            behavior: reduceMotion.matches ? 'auto' : 'smooth',
          });
        },
        leaving ? LEAVE_MS + 10 : 0,
      );
    lastPrimary = key;
  }

  function update(vm) {
    lastVm = vm;
    // A section that left the screen folds its extra options away again.
    const keys = new Set(vm.sections.map((s) => s.key));
    for (const k of unfolded) if (!keys.has(k)) unfolded.delete(k);
    // Nothing decided any more (start over): there is no build to look at.
    if (overview && !vm.left.length) leaveOverview({ notify: true });
    else render();
  }

  return { update, showOverview };
}
