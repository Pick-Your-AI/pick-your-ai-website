// Live layer of the build figure (bench/build.js draws it). Parts are keyed per decision: a new
// part drops in on a calm spring, a removed one lifts out and fades, a changed one morphs in place
// (memory cells fill and drain). Once a model is loaded a token shuttle runs laps through its
// layer plates at a pace taken from the speed estimate. Reduced motion gets one still frame.
import {
  DEFS,
  HEIGHT,
  STEPS,
  WIDTH,
  buildBench,
  describeBench,
  esc,
  readoutOf,
} from './bench/build.js';
import { SLOT } from './domain.js';
import { frontier, optionsOf } from './engine.js';

const NS = 'http://www.w3.org/2000/svg';
const ACCENT_ORDER = [...STEPS, 'purpose'];
const TWEEN = ['x', 'y', 'width', 'height'];
/** Wide landscape screens: the figure fills the left of the viewport (index.html uses the same query). */
export const WIDE_QUERY = '(min-width: 1200px) and (orientation: landscape)';

const swatch = (fill, extra = '') =>
  `<svg viewBox="0 0 12 9" aria-hidden="true"><rect x="0.5" y="0.5" width="11" height="8" rx="1" style="fill:${fill};stroke:var(--anatomy-lo);stroke-width:1px"${extra}/></svg>`;

const LEGEND = [
  ['var(--anatomy-hi)', 'model weights'],
  ['url(#bench-kv)', 'KV cache (context)'],
  ['url(#bench-oh)', 'engine overhead'],
  ['url(#bench-os)', 'kept for the system'],
  ['var(--anatomy-shade-0)', 'free'],
];

/** Label of the purpose option, for the engraved plate. */
function purposeLabel(c) {
  const value = c.values.purpose;
  if (value == null) return '';
  const slot = SLOT('purpose');
  return optionsOf(slot, c).find((o) => String(o.value) === String(value))?.label ?? '';
}

export function createBench(root) {
  root.innerHTML =
    `<div class="iso bench-plate">` +
    `<span class="bench-corner" data-corner="fig" aria-hidden="true">Fig. 1</span>` +
    `<span class="bench-corner" data-corner="title" aria-hidden="true">Your build</span>` +
    `<div class="bench-view"><svg class="iso-svg bench-svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img">${DEFS}<g class="bench-parts"></g></svg></div>` +
    `<p class="bench-legend">${LEGEND.map(([fill, label]) => `<span>${swatch(fill)}${esc(label)}</span>`).join('')}</p>` +
    `<span class="bench-corner" data-corner="hint" aria-hidden="true"></span>` +
    `<span class="bench-corner" data-corner="readout" aria-hidden="true"></span>` +
    `</div>`;
  const svg = root.querySelector('svg');
  const layer = svg.querySelector('.bench-parts');
  const hintEl = root.querySelector('[data-corner="hint"]');
  const readoutEl = root.querySelector('[data-corner="readout"]');
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const nodes = new Map(); // key → <g>
  let previous = null; // values at the last update, to find what changed
  const sources = new Map(); // key → the svg it was drawn from
  let accent = '';
  // Frame height of the drawing: the card's 340 when stacked; on a wide screen the figure fills
  // the left of the viewport and the frame takes that region's shape (the bench is re-fitted).
  let frameH = HEIGHT;
  let lastContext = null;
  const view = root.querySelector('.bench-view');
  const wide = matchMedia(WIDE_QUERY);

  // ---------- fills: tween rect geometry so memory fills and drains ----------
  let tweens = [];
  let tweenFrame = 0;
  const rectOf = (el) => Object.fromEntries(TWEEN.map((a) => [a, Number(el.getAttribute(a))]));
  const setRect = (el, r) => TWEEN.forEach((a) => el.setAttribute(a, String(r[a])));
  function tweenTo(el, from, to, delay) {
    if (still.matches) return setRect(el, to);
    setRect(el, from);
    tweens = tweens.filter((t) => t.el !== el);
    tweens.push({ el, from, to, start: performance.now() + delay });
    if (!tweenFrame) tweenFrame = requestAnimationFrame(stepTweens);
  }
  function stepTweens(now) {
    tweens = tweens.filter((t) => {
      const u = Math.min(1, Math.max(0, (now - t.start) / 650));
      const e = 1 - Math.pow(1 - u, 3);
      const r = {};
      for (const a of TWEEN) r[a] = t.from[a] + (t.to[a] - t.from[a]) * e;
      setRect(t.el, r);
      return u < 1;
    });
    tweenFrame = tweens.length ? requestAnimationFrame(stepTweens) : 0;
  }
  /** An empty fill at the start of its cell: the bottom edge for upright cells, the left for flat. */
  const emptyOf = (r, el) =>
    el.closest('[data-axis="along"]') ? { ...r, width: 0 } : { ...r, y: r.y + r.height, height: 0 };

  function fillIn(g, delay) {
    g.querySelectorAll('rect[data-tween]').forEach((el) => {
      const to = rectOf(el);
      tweenTo(el, emptyOf(to, el), to, delay + Number(el.dataset.i ?? 0) * 22);
    });
  }

  /** Update a part in place when only attributes changed; otherwise replace its contents. */
  function morph(a, b) {
    const ac = [...a.childNodes];
    const bc = [...b.childNodes];
    if (ac.length !== bc.length || ac.some((n, i) => n.nodeName !== bc[i].nodeName)) {
      a.replaceChildren(...bc);
      return;
    }
    ac.forEach((n, i) => {
      const m = bc[i];
      if (n.nodeType !== Node.ELEMENT_NODE) {
        if (n.nodeValue !== m.nodeValue) n.nodeValue = m.nodeValue;
        return;
      }
      if (n.hasAttribute('data-tween')) {
        const from = rectOf(n);
        const to = rectOf(m);
        if (TWEEN.some((k) => from[k] !== to[k]))
          tweenTo(n, from, to, Number(n.dataset.i ?? 0) * 18);
        return;
      }
      for (const { name, value } of [...m.attributes])
        if (n.getAttribute(name) !== value) n.setAttribute(name, value);
      for (const { name } of [...n.attributes]) if (!m.hasAttribute(name)) n.removeAttribute(name);
      morph(n, m);
    });
  }

  // ---------- parts ----------
  function enter(g, delay) {
    if (still.matches) return;
    g.classList.add('entering');
    g.getBoundingClientRect();
    setTimeout(() => g.classList.remove('entering'), delay);
  }

  function leave(g) {
    if (still.matches) return g.remove();
    g.classList.add('leaving');
    setTimeout(() => g.remove(), 360);
  }

  // ---------- shuttle ----------
  let shuttle = null; // { el, data }
  let phase = 0;
  let laps = 0;
  let hot = -1; // index of the lit layer plate
  let frame = 0;
  let last = 0;
  let visible = true;

  function placeShuttle() {
    const { samples } = shuttle.data;
    const i = Math.floor(phase * samples.length) % samples.length;
    const [dx, dy, front, plate] = samples[i];
    shuttle.el.setAttribute('transform', `translate(${dx} ${dy})`);
    const slot = nodes.get(front ? 'shuttle:front' : 'shuttle:back');
    if (slot && shuttle.el.parentNode !== slot) slot.append(shuttle.el);
    // The layer the token is passing lights up, like the shuttle's tip.
    if (plate !== hot) {
      svg.querySelector('.bench-plate[data-hot]')?.removeAttribute('data-hot');
      if (plate >= 0)
        svg.querySelector(`.bench-plate[data-i="${plate}"]`)?.setAttribute('data-hot', '');
      hot = plate;
    }
  }

  /** Token counter on the engine: the laps run so far, in binary on its six lamps. */
  function showCount() {
    svg.querySelectorAll('.bench-led').forEach((el) => {
      const bit = 5 - Number(el.dataset.led);
      el.dataset.on = (laps >> bit) & 1 ? '1' : '0';
    });
  }

  function tick(now) {
    const dt = last ? Math.min((now - last) / 1000, 1 / 30) : 1 / 60;
    last = now;
    frame = 0;
    if (!shuttle || still.matches || !visible) return;
    phase += dt / shuttle.data.lap;
    if (phase >= 1) {
      phase -= 1;
      laps = (laps + 1) % 64;
      showCount();
    }
    placeShuttle();
    frame = requestAnimationFrame(tick);
  }
  const run = () => {
    if (!frame && shuttle && visible && !still.matches) {
      last = 0;
      frame = requestAnimationFrame(tick);
    }
  };
  new IntersectionObserver(
    (entries) => {
      visible = entries[entries.length - 1].isIntersecting;
      run();
    },
    { rootMargin: '120px 0px' },
  ).observe(svg);
  still.addEventListener('change', run);

  function setShuttle(data, delay) {
    if (!data) {
      if (shuttle) leave(shuttle.el);
      shuttle = null;
      return;
    }
    if (!shuttle) {
      const el = document.createElementNS(NS, 'g');
      el.classList.add('bench-part', 'bench-shuttle');
      el.innerHTML = data.svg;
      shuttle = { el, data };
      phase = 0;
      placeShuttle();
      if (delay >= 0) enter(el, delay);
    } else shuttle.data = data;
    svg.querySelector('.bench-plate[data-hot]')?.removeAttribute('data-hot');
    hot = -1;
    placeShuttle();
    run();
  }

  // ---------- update ----------
  function update(c, { instant = false } = {}) {
    lastContext = c;
    const values = c.values;
    if (previous) {
      const changed = ACCENT_ORDER.filter(
        (s) => String(values[s] ?? '') !== String(previous[s] ?? ''),
      );
      const added = changed.filter((s) => values[s] != null && values[s] !== false);
      // Several steps can be decided in one turn (an engine picked for you): light the first.
      if (changed.length) accent = added[0] ?? '';
    }
    previous = { ...values };
    svg.dataset.accent = accent;

    const { parts, shuttle: track } = buildBench(c, {
      purposeLabel: purposeLabel(c),
      height: frameH,
    });
    const keys = new Set(parts.map((p) => p.key));
    for (const [key, g] of nodes) {
      if (keys.has(key)) continue;
      nodes.delete(key);
      sources.delete(key);
      if (shuttle && g.contains(shuttle.el)) svg.querySelector('.bench-parts').append(shuttle.el);
      leave(g);
    }
    let before = null;
    let entering = 0;
    for (const part of parts) {
      let g = nodes.get(part.key);
      if (!g) {
        g = document.createElementNS(NS, 'g');
        g.classList.add('bench-part');
        g.dataset.key = part.key;
        g.innerHTML = part.svg;
        layer.insertBefore(g, before ? before.nextSibling : layer.firstChild);
        nodes.set(part.key, g);
        sources.set(part.key, part.svg);
        // The bench itself is there from the start; everything else drops in, one after another.
        const delay = part.key === 'bench' ? 0 : 60 + entering++ * 90;
        if (!instant && part.key !== 'bench') enter(g, delay);
        if (!instant) fillIn(g, delay + 260);
      } else if (sources.get(part.key) !== part.svg) {
        sources.set(part.key, part.svg);
        const next = document.createElementNS(NS, 'g');
        next.innerHTML = part.svg;
        morph(g, next);
        if (g.previousSibling !== before && before) layer.insertBefore(g, before.nextSibling);
      }
      before = g;
    }
    setShuttle(track, instant ? -1 : 60 + entering * 90);

    const open = frontier(c).map((s) => s.label);
    hintEl.textContent = open.length
      ? `Open · ${open.slice(0, 3).join(' · ')}${open.length > 3 ? ' …' : ''}`
      : 'Build complete';
    readoutEl.textContent = readoutOf(c);
    svg.setAttribute('aria-label', describeBench(c, open));
  }

  /** Re-fit the drawing to its region: redraw every part at once, without entrances. */
  function measure() {
    let height = HEIGHT;
    if (wide.matches && view.clientWidth > 0 && view.clientHeight > 0) {
      const raw = (WIDTH * view.clientHeight) / view.clientWidth;
      height = Math.max(300, Math.min(1400, Math.round(raw / 10) * 10));
    }
    if (height === frameH) return;
    frameH = height;
    svg.setAttribute('viewBox', `0 0 ${WIDTH} ${frameH}`);
    if (shuttle) shuttle.el.remove();
    shuttle = null;
    for (const g of nodes.values()) g.remove();
    nodes.clear();
    sources.clear();
    if (lastContext) update(lastContext, { instant: true });
  }
  let measuring = 0;
  const schedule = () => {
    if (!measuring)
      measuring = requestAnimationFrame(() => {
        measuring = 0;
        measure();
      });
  };
  new ResizeObserver(schedule).observe(view);
  wide.addEventListener('change', schedule);
  measure();

  return { update };
}
