// SVG renderer for the voice builder. Takes a view model and lays it out as keyed items, so
// existing items glide to new positions, new items fade in, and removed items fade out.
import {
  RIGHT_TOP,
  TABLE_ROW,
  chipLayout,
  gridOf,
  sectionHeight,
  summaryHeight,
  tableHeight,
} from './metrics.js';

const NS = 'http://www.w3.org/2000/svg';
const RIGHT_X = 356;

export const esc = (s) =>
  String(s).replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c],
  );

const icon = (id, x, y, s) =>
  `<use href="#i-${id}" x="${x}" y="${y}" width="${s}" height="${s}" class="ic"/>`;
const txt = (x, y, s, cls, size = 12, anchor = 'start') =>
  `<text x="${x}" y="${y}" font-size="${size}" class="${cls}" text-anchor="${anchor}">${esc(s)}</text>`;
const bar = (x, y, w, f) =>
  `<rect x="${x}" y="${y}" width="${w}" height="10" rx="5" class="track"/>` +
  `<rect x="${x}" y="${y}" width="${w}" height="10" rx="5" class="fill" data-f="${Math.max(0, Math.min(1, f))}" style="transform:scaleX(0)"/>`;
const hit = (action, label, inner, tip) =>
  `<g class="hit" data-action="${esc(action)}" tabindex="0" role="button" aria-label="${esc(label)}"${tip ? ` data-tip="${esc(tip)}"` : ''}>${inner}</g>`;

function pill(p) {
  const inner =
    `<rect width="300" height="28" rx="14" class="pill ${p.dashed ? 'dashed' : ''}"/>` +
    icon(p.icon, 10, 4, 20) +
    txt(38, 19, p.label, p.dashed ? 'm' : 't');
  return p.action ? hit(p.action, `${p.label}. ${p.actionLabel ?? 'Remove'}`, inner) : inner;
}

// A suggested option carries a small tag in its top-left corner (text, never colour alone).
const cornerTag = (tag) => (tag ? txt(10, 16, tag, 'a tag b', 9) : '');

function modelCard(m) {
  const inner =
    `<rect width="148" height="150" rx="16" class="card ${m.hl ? 'hl' : ''}"/>${icon('model', 50, 14, 44)}` +
    cornerTag(m.tag) +
    txt(74, 78, m.l1, 't b', 12, 'middle') +
    txt(74, 94, m.l2, 't b', 12, 'middle') +
    txt(74, 114, m.meta, 'm', 10, 'middle') +
    (m.status ? txt(74, 138, m.status[1], m.status[0], 11, 'middle') : '');
  const label = `${m.tag ? `${m.tag}: ` : ''}${m.l1} ${m.l2}. ${m.status ? m.status[1] : ''}`;
  return hit(m.action, label, inner, m.tip);
}

function smallCard(c, w) {
  const inner =
    `<rect width="${w}" height="96" rx="14" class="card ${c.hl ? 'hl' : ''}"/>` +
    cornerTag(c.tag) +
    icon(c.icon, w / 2 - 16, 14, 30) +
    txt(w / 2, 62, c.l1, 't b', 11, 'middle') +
    txt(w / 2, 80, c.l2, 'm', 10, 'middle');
  return c.action ? hit(c.action, `${c.tag ? `${c.tag}: ` : ''}${c.l1}. ${c.l2}`, inner) : inner;
}

function chip(c) {
  const inner = `<rect width="${c.w}" height="30" rx="15" class="chip ${c.solid ? 'solid' : ''}"/>${txt(c.w / 2, 20, c.label, 't', 12, 'middle')}`;
  return c.action ? hit(c.action, c.label, inner) : inner;
}

function recipeCard(r) {
  let s =
    `<rect width="200" height="236" rx="16" class="card ${r.hl ? 'hl' : ''}"/>` +
    txt(16, 26, r.tag, 'a tag b') +
    txt(16, 50, r.title, 't b', 14) +
    txt(16, 68, r.sub, 'm', 11) +
    txt(16, 96, r.memLabel, 't', 11) +
    bar(16, 104, 168, r.memFrac);
  if (r.reserveFrac != null) {
    const x = 16 + 168 * r.reserveFrac;
    s += `<line x1="${x}" y1="100" x2="${x}" y2="118" class="reserve"/>`;
  }
  if (r.ramLabel) s += txt(16, 140, r.ramLabel, 't', 11) + bar(16, 148, 168, r.ramFrac);
  s += txt(16, 184, `Speed: ${r.speed}`, 't', 11) + txt(16, 214, r.status[1], r.status[0], 11);
  return hit(r.action, `${r.tag}: ${r.title}, ${r.sub}`, s);
}

function optionCard(o) {
  const inner =
    `<rect width="196" height="100" rx="14" class="card ${o.hl ? 'hl' : ''}"/>` +
    txt(16, 36, o.big, 't b', 22) +
    txt(16, 60, o.l2, 'm', 11) +
    txt(16, 84, o.status[1], o.status[0], 11);
  return hit(o.action, `${o.big}. ${o.l2}. ${o.status[1]}`, inner);
}

function machine(m) {
  let s = `<rect width="130" height="170" rx="16" class="card"/>`;
  if (m.drawing === 'laptop') {
    s += `<rect x="14" y="30" width="102" height="66" rx="8" class="bg" stroke="var(--fg)"/>`;
    s += `<path d="M6 104h118l-8 14H14z" class="bg" stroke="var(--fg)" stroke-linejoin="round"/>`;
    s += `<g transform="translate(48,46)">${icon('cpu', 0, 0, 34)}</g>`;
  } else if (m.drawing === 'box') {
    s += `<rect x="14" y="44" width="102" height="62" rx="12" class="bg" stroke="var(--fg)"/>`;
    s += `<line x1="26" y1="94" x2="104" y2="94" class="bg" stroke="var(--fg)"/>`;
    s += `<g transform="translate(48,52)">${icon('cpu', 0, 0, 34)}</g>`;
  } else {
    s += `<rect x="12" y="12" width="106" height="146" rx="8" class="bg"/>`;
    s += `<g transform="translate(22,22)">${icon('cpu', 0, 0, 34)}</g>`;
    s += `<rect x="70" y="20" width="9" height="42" rx="2" class="bg" stroke="var(--fg)"/><rect x="84" y="20" width="9" height="42" rx="2" class="bg" stroke="var(--fg)"/>`;
    s += `<rect x="18" y="92" width="94" height="34" rx="8" class="card"/>`;
    s += `<circle cx="44" cy="109" r="11" fill="none" stroke="var(--fg)" stroke-width="1.5"/><circle cx="86" cy="109" r="11" fill="none" stroke="var(--fg)" stroke-width="1.5"/>`;
  }
  s += `<rect x="18" y="134" width="94" height="8" rx="4" class="track"/>`;
  s += `<rect x="18" y="134" width="94" height="8" rx="4" class="fill" data-f="${Math.min(1, m.memFrac)}" style="transform:scaleX(0)"/>`;
  m.lines.forEach((line, i) => (s += txt(150, 30 + i * 22, line, 't', 12)));
  s += txt(150, 138, m.memLabel, 'm', 11);
  return s;
}

function table(sec) {
  const colW = Math.min(220, Math.floor(456 / sec.cols.length));
  let s = `<rect width="616" height="${tableHeight(sec.rows)}" rx="16" class="card"/>`;
  sec.cols.forEach((col, i) => (s += txt(160 + i * colW, 28, col, 't b', 12)));
  sec.rows.forEach(([label, ...vals], r) => {
    const y = 52 + r * TABLE_ROW;
    s += txt(16, y, label, 'm', 11);
    vals.forEach((v, i) => (s += txt(160 + i * colW, y, v, 't', 11)));
  });
  return s;
}

/** View model → keyed items with positions. Heights come from metrics.js, shared with the planner. */
export function layout(vm) {
  const items = [];
  const add = (key, x, y, html) => items.push({ key, x, y, html });

  vm.left.forEach((p, i) => add(`L-${p.key}`, 24, 76 + i * 34, pill(p)));
  if (vm.machine) add(`machine-${vm.machine.drawing}`, 24, 352, machine(vm.machine));

  let y = RIGHT_TOP;
  for (const sec of vm.sections) {
    if (sec.type === 'heading') add(sec.key, RIGHT_X, y + 14, txt(0, 0, sec.text, 't b', 13));
    else if (sec.type === 'text')
      add(sec.key, RIGHT_X, y + 12, txt(0, 0, sec.text, sec.cls ?? 'm', 11));
    else if (['models', 'cards', 'recipes', 'options'].includes(sec.type)) {
      // Cards wrap into rows; the planner reserves the same height (metrics.js).
      const g = gridOf(sec);
      const draw = {
        models: modelCard,
        cards: (c) => smallCard(c, g.w),
        recipes: recipeCard,
        options: optionCard,
      }[sec.type];
      sec.items.forEach((c, i) =>
        add(
          sec.type === 'models' ? `M-${c.key}` : c.key,
          RIGHT_X + (i % g.perRow) * (g.w + g.gap),
          y + Math.floor(i / g.perRow) * (g.h + g.gap),
          draw(c),
        ),
      );
    } else if (sec.type === 'chips') {
      const { at } = chipLayout(sec.items);
      sec.items.forEach((c, i) => add(c.key, RIGHT_X + at[i].x, y + at[i].y, chip(c)));
    } else if (sec.type === 'summary') {
      let ly = 34;
      let body = '';
      for (const [cls, text, size = 13] of sec.lines) {
        body += txt(24, ly, text, cls, size);
        ly += size + 12;
      }
      add(
        sec.key,
        RIGHT_X,
        y,
        `<rect width="616" height="${summaryHeight(sec.lines)}" rx="16" class="card"/>${body}`,
      );
    } else if (sec.type === 'table') add(sec.key, RIGHT_X, y, table(sec));
    y += sectionHeight(sec);
  }
  if (vm.note) add('note', RIGHT_X, 528, txt(0, 0, vm.note, 'warn', 12));
  return items;
}

export function createView(svg, { onAction, tipLines }) {
  const layer = svg.querySelector('#items');
  const tipG = svg.querySelector('#tip');
  const detailEl = svg.querySelector('#detail');
  const committedEl = svg.querySelector('#tx-committed');
  const partialEl = svg.querySelector('#tx-partial');
  const nodes = new Map();
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const place = (g, x, y) => (g.style.transform = `translate(${x}px, ${y}px)`);
  const grow = (g) =>
    g
      .querySelectorAll('.fill[data-f]')
      .forEach((r) => (r.style.transform = `scaleX(${r.dataset.f})`));

  function showTip(el) {
    const g = el.closest('.item');
    const node = [...nodes.values()].find((n) => n.g === g);
    const lines = tipLines(el.dataset.tip);
    if (!node || !lines) return;
    const h = 20 + lines.length * 18;
    tipG.innerHTML =
      `<rect width="320" height="${h}" rx="12" class="card hl"/>` +
      lines
        .map((l, i) => txt(14, 24 + i * 18, l, i === 0 ? 't b' : 'm', i === 0 ? 12 : 11))
        .join('');
    place(tipG, Math.min(650, node.x), node.y + 158);
    tipG.style.opacity = 1;
  }
  const hideTip = () => (tipG.style.opacity = 0);

  function activate(event) {
    const el = event.target.closest('[data-action]');
    if (!el) return;
    event.preventDefault();
    onAction(el.dataset.action);
  }
  svg.addEventListener('click', activate);
  svg.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && activate(e));
  for (const type of ['mouseover', 'focusin']) {
    svg.addEventListener(type, (e) => {
      const el = e.target.closest('[data-tip]');
      if (el) showTip(el);
    });
  }
  for (const type of ['mouseout', 'focusout']) {
    svg.addEventListener(type, (e) => {
      const el = e.target.closest('[data-tip]');
      if (el && !el.contains(e.relatedTarget)) hideTip();
    });
  }

  /**
   * Update a drawn item in place: same structure → attributes and text change where they are, so
   * bars slide from their old length and changed words cross-fade; a different structure is
   * replaced.
   */
  function morph(a, b) {
    const ac = [...a.childNodes];
    const bc = [...b.childNodes];
    if (ac.length !== bc.length || ac.some((n, i) => n.nodeName !== bc[i].nodeName)) {
      a.replaceChildren(...bc);
      return true;
    }
    ac.forEach((n, i) => {
      const m = bc[i];
      if (n.nodeType === Node.TEXT_NODE) {
        if (n.data !== m.data) n.data = m.data;
        return;
      }
      for (const { name, value } of [...m.attributes]) {
        // A bar keeps its current length; grow() moves it to the new one.
        if (name === 'style' && n.classList.contains('fill')) continue;
        if (n.getAttribute(name) !== value) n.setAttribute(name, value);
      }
      for (const { name } of [...n.attributes])
        if (!m.hasAttribute(name) && name !== 'style') n.removeAttribute(name);
      if (n.nodeName === 'text') {
        if (n.textContent !== m.textContent) {
          n.textContent = m.textContent;
          n.classList.remove('swap');
          n.getBBox(); // restart the cross-fade
          n.classList.add('swap');
        }
      } else morph(n, m);
    });
    return false;
  }

  function update(vm) {
    detailEl.textContent = 'detail ' + '●'.repeat(vm.detail) + '○'.repeat(5 - vm.detail);
    const items = layout(vm);
    const keys = new Set(items.map((it) => it.key));
    // Leave first and fast, upwards; entering items wait for that, then come in one by one.
    let leaving = 0;
    for (const [key, node] of nodes) {
      if (keys.has(key)) continue;
      nodes.delete(key);
      leaving += 1;
      node.g.classList.add('leaving');
      node.g.style.opacity = 0;
      place(node.g, node.x, node.y - 8);
      setTimeout(() => node.g.remove(), reduce ? 0 : 260);
    }
    let entering = 0;
    // DOM order is reading order for screen readers: a new item goes right after the previous one.
    let previous = null;
    for (const it of items) {
      let node = nodes.get(it.key);
      if (!node) {
        const g = document.createElementNS(NS, 'g');
        g.classList.add('item');
        g.style.opacity = 0;
        place(g, it.x, it.y + 14);
        g.innerHTML = it.html;
        layer.insertBefore(g, previous ? previous.nextSibling : layer.firstChild);
        node = { g, html: it.html, x: it.x, y: it.y };
        previous = g;
        nodes.set(it.key, node);
        if (!reduce)
          g.style.transitionDelay = `${(leaving ? 140 : 0) + Math.min(entering, 10) * 35}ms`;
        entering += 1;
        g.getBoundingClientRect(); // commit the start state so the transition runs
        g.style.opacity = 1;
        place(g, it.x, it.y);
        grow(g);
        setTimeout(() => (g.style.transitionDelay = ''), 900);
        continue;
      }
      if (node.html !== it.html) {
        const next = document.createElementNS(NS, 'g');
        next.innerHTML = it.html;
        morph(node.g, next);
        node.html = it.html;
        node.g.getBoundingClientRect();
        grow(node.g);
      }
      node.x = it.x;
      node.y = it.y;
      node.g.style.opacity = 1;
      place(node.g, it.x, it.y);
      previous = node.g;
    }
    if (!vm.sections.some((s) => s.type === 'models')) hideTip();
  }

  function setTranscript(committed, partial) {
    const max = 110;
    let a = committed;
    let b = partial ? (committed ? ' ' : '') + partial : '';
    if (a.length + b.length > max) {
      const keep = Math.max(0, max - b.length);
      a = keep ? '…' + a.slice(-keep) : '';
      if (b.length > max) b = '…' + b.slice(-max);
    }
    committedEl.textContent = a;
    partialEl.textContent = b;
  }

  return { update, setTranscript, showTip, hideTip };
}
