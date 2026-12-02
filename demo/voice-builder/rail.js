// Option rail: the open question's options as small drawn tiles beside the bench. Each tile draws
// what it stands for (model size, memory capacity, bits and memory use, context cost) with a word
// or two; the full facts open on demand (hover, keyboard focus, the I key, long-press or the info
// button). Rendering is keyed: tiles that stay morph in place, new ones come in one by one,
// removed ones leave fast.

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

// Line icons (24×24), drawn for this demo; keyed by the vm's `icon` names.
const ICONS = {
  model:
    '<rect x="5" y="2" width="14" height="20" rx="3"/><rect x="8" y="5" width="8" height="6" rx="1.5"/><path d="M8 18v2M11 18v2M14 18v2M17 18v2"/>',
  gpu: '<rect x="1.5" y="6" width="21" height="11" rx="3"/><circle cx="8" cy="11.5" r="3"/><circle cx="16" cy="11.5" r="3"/><path d="M7 17v2h8v-2"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 3v3M12 3v3M15 3v3M9 18v3M12 18v3M15 18v3M3 9h3M3 12h3M3 15h3M18 9h3M18 12h3M18 15h3"/>',
  ram: '<rect x="2" y="7" width="20" height="9" rx="2"/><path d="M5 10h3v3H5zM10.5 10h3v3h-3zM16 10h3v3h-3zM5 16v2M9 16v2M15 16v2M19 16v2"/>',
  server:
    '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M9 7h6M9 11h6"/><circle cx="10" cy="17" r="1"/>',
  rack: '<rect x="3" y="2" width="18" height="20" rx="2"/><path d="M3 7.5h18M3 12h18M3 16.5h18"/>',
  cloud: '<path d="M7 19h10a4.5 4.5 0 0 0 .5-9a6 6 0 0 0-11.3-1A5 5 0 0 0 7 19z"/>',
  shield: '<path d="M12 2l8 3v6c0 5-3.5 9-8 11c-4.5-2-8-6-8-11V5z"/>',
  code: '<path d="M8 7l-5 5l5 5M16 7l5 5l-5 5M14 4l-4 16"/>',
  ctx: '<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 7h8M8 11h8M8 15h5"/>',
  engine:
    '<rect x="2" y="8" width="20" height="12" rx="4"/><rect x="8" y="4" width="8" height="4" rx="1"/><circle cx="7" cy="14" r="1.5"/>',
  chat: '<path d="M4 4h16v12H9l-5 4z"/>',
  reset: '<path d="M4 12a8 8 0 1 0 2.4-5.7M4 4v4.5h4.5"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  pick: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  swap: '<path d="M4 8h14l-4-4M20 16H6l4 4"/>',
  remove: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
  sheet: '<path d="M6 2h8l5 5v15H6z"/><path d="M14 2v5h5M9 12h7M9 15.5h7M9 19h4"/>',
  overview:
    '<circle cx="6" cy="5.5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="6" cy="18.5" r="2.5"/><path d="M11 5.5h10M11 12h10M11 18.5h10"/>',
  back: '<path d="M10 6l-6 6 6 6M4 12h16"/>',
};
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
  const bits = num(/(\d+)\s*-?\s*bit/i.exec(`${r.title ?? ''} ${r.sub ?? ''}`)?.[1]);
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
const letterGlyph = (label) =>
  glyph(`<text class="g-letter" x="24" y="24">${esc([...String(label).trim()][0] ?? '?')}</text>`);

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
};
const kindOf = (part) => part.glyph ?? KIND_OF_SLOT[part.slot] ?? part.icon ?? '';
// Capacity rings in the overview share one fixed scale, so sizes compare across parts.
const PART_GB_SCALE = 512;
// "32.0 GB VRAM", "512 GB unified memory": a machine's memory; never its bandwidth ("1,792 GB/s").
const CAPACITY = /^(\d[\d,]*(?:\.\d+)?)\s*GB\s+(VRAM|unified memory)\b/i;
const linesOf = (part) => (part?.lines ?? []).filter(Boolean).map(String);

/** A machine part's memory: GB per machine, how many full copies, unified or dedicated. */
function machineMemory(part) {
  const lines = linesOf(part);
  const m = lines.map((l) => CAPACITY.exec(l)).find(Boolean);
  if (!m) return null;
  // "2 × M5 Ultra, each a full copy": identical machines, each with its own memory.
  const copies = num(lines.find((l) => /^\d+\s*×.*full copy/i.test(l))) ?? 1;
  return { gb: Number(m[1].replace(/,/g, '')), copies, unified: /unified/i.test(m[2]) };
}

function partGlyph(part, kind, parts) {
  const lines = linesOf(part);
  const text = [part.title, ...lines].join(' · ');
  const line = (re) => lines.find((l) => re.test(l));
  const machine = () => machineMemory(parts.find((p) => p.slot === 'hw'));
  switch (kind) {
    case 'model': {
      // "Qwen3.6 35B-A3B · 36 B parameters"; the active share from the name ("-A3B").
      const params = num(/(\d[\d,]*(?:\.\d+)?)\s*B parameters/i.exec(text)?.[1]);
      const fromName = /A(\d+(?:\.\d+)?)B\b/.exec(part.title);
      const fromNote = /~?(\d+(?:\.\d+)?)\s*B active/i.exec(text);
      const active = Number((fromName ?? fromNote)?.[1]) || null;
      const moe = Boolean(active) || /\bexperts?\b/i.test(text);
      return modelGlyph({ params, active, moe });
    }
    case 'machine':
    case 'gpu': {
      const mem = machineMemory(part);
      const badge = mem?.unified ? 'cpu' : 'gpu';
      return mem ? ringGlyph(mem.gb * mem.copies, PART_GB_SCALE, badge) : iconGlyph(badge);
    }
    case 'ram': {
      const gb = gbOf(part.title) ?? gbOf(line(/^System RAM/i));
      return gb ? ringGlyph(gb, PART_GB_SCALE, 'ram') : iconGlyph('ram');
    }
    case 'version': {
      // "78.3 of 512 GB (estimate)", or "32.0 GB on the GPU + 2.0 GB in RAM (estimate)" (the GPU
      // is full, the rest spills into the system RAM), or "Does not fit: needs about … GB".
      const share = lines.map(ofGb).find((f) => f != null);
      const split = lines
        .map((l) => /^(\d[\d,.]*)\s*GB on the GPU \+ (\d[\d,.]*)\s*GB in RAM/i.exec(l))
        .find(Boolean);
      const cap = machine()?.gb;
      const ramGb = gbOf(parts.find((p) => p.slot === 'ram')?.title);
      let memFrac = share ?? undefined;
      if (memFrac == null && split && cap) memFrac = num(split[1]) / cap;
      if (memFrac == null && line(/^Does not fit/i)) memFrac = 1;
      const ramFrac = split && ramGb ? num(split[2]) / ramGb : 0;
      return recipeGlyph({ title: part.title, sub: text, memFrac, ramFrac });
    }
    case 'context': {
      // The bubble is the KV cache's share of the machine's memory.
      const kv = gbOf(line(/^KV cache/i));
      const cap = machineMemory(part)?.gb ?? machine()?.gb;
      return kv && cap ? bubbleGlyph(kv, cap) : iconGlyph('ctx');
    }
    case 'usage':
      return iconGlyph(/api|code/i.test(text) ? 'code' : 'chat');
    case 'count':
      return countGlyph(num(part.title), /full copy/i.test(text) ? 'server' : 'gpu');
    case 'sessions':
      return countGlyph(num(part.title), 'chat');
    case 'reserve':
      return iconGlyph('shield');
    default:
      return ICONS[kind] ? iconGlyph(kind) : letterGlyph(part.title);
  }
}

export function createRail(
  root,
  { onAction, tipLines, onFocusPart = () => {}, onOverview = () => {}, onOverviewClose = () => {} },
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
  const body = document.createElement('div');
  body.className = 'rail-body';
  root.replaceChildren(keysHint, body);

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
    const run = (m) => m.exportBuild(s.build, { format: s.format });
    const fail = (error) => console.error('Data sheet export failed', error);
    if (sheetModule) run(sheetModule).catch(fail);
    else loadSheet().then(run).catch(fail);
  }

  /** A setup that meets a stated requirement: units × machine, engine and version, the numbers. */
  function solutionTiles(sec, group) {
    const items = sec.items;
    const fastest = Math.max(0, ...items.map((it) => Number(it.speedFrac) || 0));
    const out = items.map((item) => {
      const status = item.status ? item.status[1] : '';
      const tipL = tipOf(item);
      const meter = fastest && Number(item.speedFrac) ? Number(item.speedFrac) / fastest : null;
      const label = [item.title, item.sub, item.speed, item.power, item.price, status]
        .filter(Boolean)
        .map((s) => String(s).replace(/\.$/, ''))
        .join('. ');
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
        `<button type="button" class="rt-x" data-export="${esc(sheetKey)}" aria-label="${esc(`${item.sheet}: ${item.title}, ${item.sub}`)}">${icon('sheet', 0, 0, 14).replace('<svg', '<svg aria-hidden="true" focusable="false"')}<span>${esc(item.sheet)}</span></button>` +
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
          `${icon('sheet', 0, 0, 16).replace('<svg', '<svg aria-hidden="true" focusable="false"')}<span>${esc(it.label)}</span></button>`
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

  // ----- tiles -----
  function marks(item, current) {
    let s = '';
    if (current) s += `<span class="mk mk-cur">${DOT}current</span>`;
    else if (item.tag && /suggest/i.test(item.tag))
      s += `<span class="mk mk-sugg">${STAR}${esc(item.tag.toLowerCase())}</span>`;
    else if (item.tag) s += `<span class="mk mk-tag">${esc(item.tag.toLowerCase())}</span>`;
    return s;
  }

  function statusBadge(status) {
    if (!status) return '';
    return `<span class="rt-st t-${esc(toneOf(status[0]))}" aria-hidden="true">${esc(shapeOf(status))}</span>`;
  }

  const BOLT =
    '<svg class="mk-ic" viewBox="0 0 12 12"><path d="M7 1L2.5 7H6l-1 4 4.5-6H6z"/></svg>';
  function tileHtml({ key, item, kind, glyphHtml, main, sub, meter, label, current, hint, info }) {
    const cls = ['rt', `rt-${kind}`, current && 'is-current', hint && 'is-hint']
      .filter(Boolean)
      .join(' ');
    const state = current ? ' Current choice.' : hint ? ' Heard.' : '';
    return (
      `<li class="rl" data-key="${esc(key)}">` +
      `<button type="button" class="${cls}" data-action="${esc(item.action)}"${info ? ` data-detail="${esc(key)}" aria-keyshortcuts="I"` : ''} tabindex="-1" aria-label="${esc(label + state)}"${current ? ' aria-current="true"' : ''}>` +
      `<span class="rt-g">${glyphHtml}${statusBadge(item.status)}</span>` +
      `<span class="rt-t">${main ? `<span class="rt-l">${esc(main)}</span>` : ''}${sub ? `<span class="rt-s">${esc(sub)}</span>` : ''}` +
      (meter
        ? `<span class="rt-meter" aria-hidden="true">${BOLT}<span class="rt-bar"><span class="rt-fill" style="transform:scaleX(${clamp(meter).toFixed(3)})"></span></span></span>`
        : '') +
      `${marks(item, current)}</span>` +
      `</button>` +
      (info
        ? `<button type="button" class="rt-i" data-info="${esc(key)}" tabindex="-1" aria-label="Details: ${esc(main)}" aria-expanded="false">i</button>`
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
    const isCurrent = (it) => decided && it.hl && (anyNamed ? named(it) : true);

    const items = sec.items;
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
      let sub = '';
      let meter = null;
      let label;
      let title;
      let lines = [];
      if (sec.type === 'models') {
        const f = modelFacts(tipL, item);
        glyphHtml = modelGlyph(f);
        main = item.l2;
        sub = item.l1;
        title = `${item.l1} ${item.l2}`;
        label = [
          `${item.tag ? `${item.tag}: ` : ''}${title}`,
          f.params != null &&
            `${fmt(f.params)} B parameters${f.active ? `, ${fmt(f.active)} B active` : ''}`,
          item.meta,
          status,
        ]
          .filter(Boolean)
          .join('. ');
        lines = [
          item.tag,
          item.meta,
          item.status && { text: status, tone: toneOf(item.status[0]) },
          ...(tipL ?? []),
        ];
      } else if (sec.type === 'recipes') {
        glyphHtml = recipeGlyph(item);
        main = item.title;
        sub = item.tag;
        title = item.title;
        // Speed as a slim bar against the fastest version shown; the words wait in the details.
        const tps = (it) => num(/~\s*(\d[\d,.]*)/.exec(it.speed ?? '')?.[1]);
        const fastest = Math.max(0, ...items.map((it) => tps(it) ?? 0));
        if (tps(item) && fastest) meter = tps(item) / fastest;
        label = [
          `${item.tag}: ${item.title}`,
          item.sub,
          item.memLabel,
          item.ramLabel,
          `Speed ${item.speed}`,
          status,
        ]
          .filter(Boolean)
          .join('. ');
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
        sub = kv ? kv[1] : '';
        glyphHtml = /\d+\s*-?\s*bit/i.test(main) ? recipeGlyph({ title: main }) : letterGlyph(main);
        title = item.label;
        label = item.label;
        lines = [...(tipL ?? [])];
      }
      const info = addDetails(item.key, title, lines, [main, sub]);
      return tileHtml({
        key: item.key,
        item,
        kind,
        glyphHtml,
        main,
        sub,
        meter,
        label,
        current,
        hint,
        info,
      });
    });
    return `<ul class="rg-tiles rg-${kind}s" role="list" data-key="tiles-${esc(sec.key)}" aria-label="${esc(group.headingText || 'Options')}">${out.join('')}</ul>`;
  }

  // ----- action pills (pick, compare with, close, start over, remove) -----
  function pillHtml({ key, action, label, sr = '', solid, glyphId, pressed }) {
    return (
      `<button type="button" class="ra${solid ? ' is-solid' : ''}" data-key="${esc(key)}" data-action="${esc(action)}"${pressed != null ? ` aria-pressed="${pressed}"` : ''}>` +
      `${icon(glyphId, 0, 0, 16).replace('<svg', '<svg aria-hidden="true" focusable="false"')}` +
      `<span>${esc(label)}</span>${sr ? `<span class="rail-sr"> ${esc(sr)}</span>` : ''}</button>`
    );
  }
  const glyphFor = (action, slot) => {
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
    addDetails(
      sec.key,
      first[1],
      rest.map(([cls, text]) => ({ text, tone: toneOf(cls) })),
    );
    return (
      `<div class="rs" data-key="sum-${esc(sec.key)}">` +
      `<p class="rs-title"><span>${esc(first[1])}</span>` +
      `<button type="button" class="rt-i is-inline" data-info="${esc(sec.key)}" aria-label="Details: ${esc(first[1])}" aria-expanded="false">i</button></p>` +
      `<ul class="rs-rows" role="list">${rows}</ul></div>`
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

  function groupHtml(group, vm) {
    const pills = new Map(vm.left.map((p) => [p.key, p]));
    const { key, slot, sections } = group;
    group.pill = pills.get(slot) ?? null;
    group.headingText = sections.find((s) => s.type === 'heading')?.text ?? '';
    const focused = Boolean(group.pill) && vm.displayed.includes(slot);
    let s = '';
    let actions = [];
    sections.forEach((sec, i) => {
      const k = sec.key ?? `${key}-${i}`;
      if (sec.type === 'heading')
        s += `<h2 class="rg-q" data-key="h-${esc(k)}">${esc(sec.text)}</h2>`;
      else if (sec.type === 'text')
        s += `<p class="rg-note${sec.cls === 'warn' ? ' is-warn' : ''}" data-key="n-${esc(k)}">${esc(sec.text)}</p>`;
      else if (sec.type === 'summary') s += summaryHtml({ ...sec, key: k });
      else if (sec.type === 'table') s += tableHtml({ ...sec, key: k });
      else if (sec.type === 'datasheet') s += sheetButtons(sec, k);
      else if (sec.type === 'chips') {
        const own = sec.items.filter((it) => {
          const set = setParts(it.action);
          return set && set.slot === slot && set.value !== 'true' && set.value !== 'false';
        });
        if (own.length) s += tiles({ ...sec, key: k, items: own }, group);
        actions.push(...sec.items.filter((it) => it.action && !own.includes(it)));
      } else if (sec.items) s += tiles({ ...sec, key: k }, group);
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
    if (actions.length) {
      const html = actions
        .map((a) => {
          const set = setParts(a.action);
          const toggle = set && (set.value === 'true' || set.value === 'false');
          return pillHtml({
            key: a.key,
            action: a.action,
            label: a.label,
            sr: a.sr,
            solid: a.solid,
            glyphId: glyphFor(a.action, slot),
            pressed: toggle ? Boolean(a.hl) : null,
          });
        })
        .join('');
      // On a revisited step the controls sit right under the question.
      const bar = `<div class="rg-acts" data-key="acts-${esc(key)}">${html}</div>`;
      s = focused ? s.replace(/(<\/h2>)/, `$1${bar}`) : s + bar;
    }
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
    // The way into the overview, once something is decided.
    const open = vm.left.length
      ? `<div class="rail-top" data-key="ov-open"><button type="button" class="ra ra-ov" data-ov="open">${icon('overview', 0, 0, 16).replace('<svg', '<svg aria-hidden="true" focusable="false"')}<span>Overview</span><span class="rail-sr"> of your build</span></button></div>`
      : '';
    return open + note + groups.map((g) => groupHtml(g, vm)).join('');
  }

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
    const tiles = [...list.querySelectorAll(':scope > .rl > .rt')];
    if (!tiles.length || tiles.some((t) => t.tabIndex === 0)) return;
    const pick =
      tiles.find((t) => t.classList.contains('is-current')) ??
      tiles.find((t) => t.classList.contains('is-hint')) ??
      tiles[0];
    pick.tabIndex = 0;
  }
  function moveTo(tile) {
    const list = tile.closest('.rg-tiles');
    for (const t of list.querySelectorAll(':scope > .rl > .rt')) t.tabIndex = t === tile ? 0 : -1;
    tile.focus();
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
      const label = `${kindLabel ? `${kindLabel}: ` : ''}${p.title}.${open ? ' Shown on the build; description below.' : ''}`;
      return (
        `<li class="rl ov-part${open ? ' is-open' : ''}" data-key="ov-${esc(p.slot)}">` +
        `<button type="button" class="rt rt-row rt-part${open ? ' is-current' : ''}" data-part="${esc(p.slot)}" tabindex="-1" aria-controls="${esc(id)}" aria-label="${esc(label)}"${open ? ' aria-current="true"' : ''}>` +
        `<span class="rt-g">${partGlyph(p, kind, parts)}</span>` +
        `<span class="rt-t"><span class="rt-l">${esc(p.title)}</span>${kindLabel ? `<span class="rt-s">${esc(kindLabel)}</span>` : ''}` +
        `${open ? `<span class="mk mk-cur">${DOT}on the build</span>` : ''}</span></button>` +
        `<div class="ov-desc" id="${esc(id)}" role="region" aria-label="${esc(p.title)}"><div class="ov-in">` +
        `<p class="ov-t">${esc(p.title)}</p><ul class="rp-l" role="list">${lines}</ul></div></div></li>`
      );
    });
    return (
      `<section class="rg rg-ov" data-key="g-overview" aria-labelledby="${uid}-ov-h">` +
      `<div class="rg-acts ov-acts" data-key="ov-acts"><button type="button" class="ra" data-ov="back">${icon('back', 0, 0, 16).replace('<svg', '<svg aria-hidden="true" focusable="false"')}<span>Back to choices</span></button></div>` +
      `<h2 class="rg-q" id="${uid}-ov-h" data-key="ov-h">Your build</h2>` +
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
    if (step) j = (i + step + list.length) % list.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = list.length - 1;
    if (j == null) return;
    e.preventDefault();
    moveTo(list[j]);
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

  body.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse' || pinned) return;
    const tile = e.target.closest('.rt');
    if (!tile || anchor === tile) return;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => show(tile.dataset.detail, tile, false), 280);
  });
  body.addEventListener('pointerout', (e) => {
    if (e.pointerType !== 'mouse' || pinned) return;
    const from = e.target.closest('.rl');
    if (!from || from.contains(e.relatedTarget)) return;
    clearTimeout(hoverTimer);
    if (anchor && from.contains(anchor) && document.activeElement !== anchor) hide();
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
  function paint(html) {
    details = new Map();
    sheets = new Map();
    tipCache.clear();
    entered = [];
    leaving = 0;
    refocus = false;
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    const next = document.createElement('div');
    next.append(tpl.content);
    patchChildren(body, next);

    for (const list of body.querySelectorAll('.rg-tiles')) rove(list);
    if (sheets.size) loadSheet().catch(() => {});
    for (const t of body.querySelectorAll('.rt:not([aria-describedby])'))
      t.setAttribute('aria-describedby', keysHint.id);

    if (entered.length && !reduceMotion.matches) {
      const d0 = leaving ? LEAVE_MS - 20 : 0;
      let i = 0;
      for (const el of entered) {
        el.classList.add('enter');
        if (el.classList.contains('rl') || el.classList.contains('ra')) i += 1;
        el.style.setProperty('--i', String(Math.min(i, 12)));
        el.style.setProperty('--d0', `${d0}ms`);
      }
      body.getBoundingClientRect(); // commit the start state so the transitions run
      requestAnimationFrame(() => {
        for (const el of entered) el.classList.remove('enter');
      });
    }

    if (refocus) {
      const first = [...body.querySelectorAll('.rt[tabindex="0"], .ra')].find(
        (el) => !el.closest('.leaving'),
      );
      first?.focus({ preventScroll: true });
    }
    if (pop.dataset.for && (!details.has(pop.dataset.for) || !anchor?.isConnected)) hide();
    else if (pop.dataset.for) show(pop.dataset.for, anchor, pinned);
  }

  function render() {
    if (overview) {
      paint(overviewHtml());
      // aria-expanded is runtime state the reconcile leaves alone; the parts own theirs.
      for (const b of body.querySelectorAll('[data-part]'))
        b.setAttribute('aria-expanded', String(b.dataset.part === overview.selected));
      return;
    }
    if (!lastVm) return;
    const vm = lastVm;
    paint(railHtml(vm));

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
    // Nothing decided any more (start over): there is no build to look at.
    if (overview && !vm.left.length) leaveOverview({ notify: true });
    else render();
  }

  return { update, showOverview };
}
