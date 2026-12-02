// Live layer of the build figure (bench/build.js draws it). Parts are keyed per decision: a new
// part drops in on a calm spring (or flies in from the option the user just picked), a removed one
// lifts out and fades, a changed one morphs in place (memory cells fill and drain). Each bay of the
// bench is a button: hovering or focusing it brightens its outline and shows what stands there;
// activating it asks the voice builder for that step's options. Once a model is loaded a token
// shuttle runs laps through its layer plates at a pace taken from the speed estimate. Reduced
// motion gets one still frame.
import {
  DEFS,
  HEIGHT,
  STEPS,
  WIDTH,
  buildBench,
  describeBench,
  esc,
  countText,
  memoryOf,
  projectionFor,
} from './bench/build.js';
import { SLOT } from './domain.js';
import { frontier, optionsOf } from './engine.js';

const NS = 'http://www.w3.org/2000/svg';
const ACCENT_ORDER = [...STEPS, 'count', 'purpose'];
const TWEEN = ['x', 'y', 'width', 'height'];
/** Wide landscape screens: the figure fills the playground (index.html uses the same query). */
export const WIDE_QUERY = '(min-width: 1200px) and (orientation: landscape)';
const RAIL_GAP = 24; // px between the bench's fit area and the rail floating on the right

const swatch = (fill) =>
  `<svg viewBox="0 0 12 9" aria-hidden="true"><rect x="0.5" y="0.5" width="11" height="8" rx="1" style="fill:${fill};stroke:var(--anatomy-lo);stroke-width:1px"/></svg>`;
const gb = (n) => (n >= 100 ? Math.round(n).toString() : n.toFixed(1));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Which slot a part stands for (for fly-ins from the option that was picked). */
function slotsOfPart(key) {
  const kind = key.split(':')[0];
  return (
    {
      board: ['hw'],
      gpu: ['count', 'hw'],
      unit: ['count', 'hw'],
      switch: ['count', 'hw'],
      lan: ['count', 'hw'],
      ram: ['ram'],
      holder: ['family', 'model'],
      plates: ['recipe', 'model'],
      bus: ['recipe'],
      engine: ['engine'],
      cable: ['engine'],
      out: ['usage'],
      ocable: ['usage'],
      purpose: ['purpose'],
    }[kind] ?? []
  );
}

/** Label of the purpose option, for the engraved plate. */
function purposeLabel(c) {
  const value = c.values.purpose;
  if (value == null) return '';
  return optionsOf(SLOT('purpose'), c).find((o) => String(o.value) === String(value))?.label ?? '';
}

const decided = (c, id) => c.values[id] != null && c.values[id] !== false;
const relevant = (c, id) => Boolean(SLOT(id)?.relevant(c));
const valueOf = (c, id) => SLOT(id)?.pill(c)?.label ?? String(c.values[id]);

/** The slot a bay stands for now: the dock is the model family, then the model, then its version. */
function slotOfBay(bay, c) {
  const open = bay.slots.filter((s) => relevant(c, s));
  if (!open.length) return null;
  return open.find((s) => !decided(c, s)) ?? open[open.length - 1];
}

const row = (fill, label, value) =>
  `<span class="bench-caption-row">${fill ? swatch(fill) : '<span></span>'}<span>${esc(label)}</span><span>${esc(value)}</span></span>`;

/** The memory cells, in words: replaces a legend (each fill pattern named beside its swatch). */
function memoryRows(c, unit = null) {
  const all = memoryOf(c);
  if (!all) return '';
  const m = unit != null && all.units ? { ...all, ...all.units[unit] } : all;
  const kind = all.unified ? 'unified memory' : 'VRAM';
  let out =
    unit != null && all.units
      ? `<span class="bench-caption-sub">${esc(m.label)}: ${gb(m.capacity)} GB ${kind}${all.loaded ? ', estimates' : ''}</span>`
      : `<span class="bench-caption-sub">${gb(m.capacity)} GB ${kind}${all.loaded ? ', estimates' : ''}</span>`;
  if (m.idle)
    return `${out}<span class="bench-caption-sub">Idle: this engine runs on one GPU.</span>`;
  if (all.loaded)
    out +=
      row('var(--anatomy-hi)', 'model weights', `${gb(m.weights)} GB`) +
      row('url(#bench-kv)', 'KV cache (context)', `${gb(m.kv)} GB`) +
      row('url(#bench-oh)', 'engine overhead', `${gb(m.overhead)} GB`);
  if (m.kept > 0) out += row('url(#bench-os)', 'kept for the system', `${gb(m.kept)} GB`);
  out += row('var(--anatomy-shade-0)', 'free', `${gb(m.free)} GB`);
  if (!all.loaded) out += `<span class="bench-caption-sub">No model loaded yet.</span>`;
  if (all.ram)
    out +=
      `<span class="bench-caption-sub">System RAM ${all.ram.total} GB</span>` +
      row('url(#bench-os)', 'for the OS', `${gb(all.ram.os)} GB`) +
      (all.ram.spill > 0
        ? row('var(--anatomy-hi)', 'spilled model', `${gb(all.ram.spill)} GB`)
        : '');
  return out;
}

/** What a bay's caption says: the value standing there and its key numbers, or that it is open. */
function detailsOf(slot, c, unit = null) {
  if (slot === 'count') {
    const hw = c.hw;
    const gpus = hw.countUnit === 'gpu';
    const what = countText(hw) || `One ${hw.short}`;
    const room = gpus
      ? `Up to ${hw.countMax} GPUs in one ${hw.word}.`
      : `Up to ${hw.countMax} identical machines, each holding a full copy.`;
    return `<strong>${esc(what)}</strong><span class="bench-caption-sub">${esc(room)} Click to choose how many.</span>`;
  }
  const label = cap(SLOT(slot).label);
  if (!decided(c, slot))
    return `<strong>${esc(label)}</strong><span class="bench-caption-sub">Not chosen yet. Click to see the options.</span>`;
  const head = `<strong>${esc(valueOf(c, slot))}</strong>`;
  if (slot === 'hw') {
    const hw = c.hw;
    const count = countText(hw);
    return `${head}${count ? `<span class="bench-caption-sub">${esc(count)}</span>` : ''}<span class="bench-caption-sub">${esc(hw.bandwidth)} memory bandwidth${(hw.gpus ?? 1) > 1 ? ' per GPU' : ''}</span>${memoryRows(c)}`;
  }
  if (slot === 'ctx') return `${head}${memoryRows(c, unit)}`;
  if (slot === 'ram') return `${head}${memoryRows(c)}`;
  if (slot === 'family' || slot === 'model' || slot === 'recipe') {
    const lines = [];
    if (c.model) lines.push(`${c.model.name} · ${c.model.paramsB} B parameters`);
    const ch = c.chosen;
    if (ch) {
      lines.push(`${ch.key} · ${ch.bits}-bit · ${gb(ch.gb)} GB file`);
      lines.push(
        !ch.fits
          ? `Does not fit: needs about ${gb(ch.totalGb)} GB`
          : ch.offloaded
            ? `${gb(ch.gpuGb)} GB on the GPU + ${gb(ch.ramGb)} GB in RAM (estimate)`
            : `${gb(ch.gpuGb)} of ${Math.round(ch.capacityGb)} GB (estimate)`,
      );
      if (ch.fits && ch.tps) lines.push(`about ${Math.round(ch.tps)} tokens/s (estimate)`);
    } else if (c.model) lines.push('Version not chosen, so the fit is unknown.');
    return head + lines.map((l) => `<span class="bench-caption-sub">${esc(l)}</span>`).join('');
  }
  if (slot === 'engine' && c.engine) {
    const e = c.engine;
    return (
      head +
      `<span class="bench-caption-sub">${e.chatUi ? 'Has a chat app' : 'No chat app'} · ${e.api === 'openai' ? 'OpenAI-style API' : 'API'}</span>` +
      `<span class="bench-caption-sub">Starts with: ${esc(e.server)}</span>`
    );
  }
  return head;
}

export function createBench(root, { onAction = () => {} } = {}) {
  const tipId = `bench-caption-${Math.random().toString(36).slice(2, 8)}`;
  root.innerHTML =
    `<div class="iso bench-plate">` +
    `<span class="bench-corner" data-corner="fig" aria-hidden="true">Fig. 1 · Your build</span>` +
    `<div class="bench-view"><svg class="iso-svg bench-svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="group" aria-label="Your build">${DEFS}` +
    `<g class="bench-world"><g class="bench-parts" aria-hidden="true"></g><g class="bench-bays"></g></g></svg></div>` +
    `<p class="bench-sr" id="${tipId}-desc"></p>` +
    `<div class="bench-caption" id="${tipId}" role="tooltip" hidden></div>` +
    `<span class="bench-probe" aria-hidden="true"></span>` +
    `</div>`;
  const plate = root.querySelector('.bench-plate');
  const svg = root.querySelector('svg');
  const world = svg.querySelector('.bench-world');
  const layer = svg.querySelector('.bench-parts');
  const bayLayer = svg.querySelector('.bench-bays');
  const tip = root.querySelector('.bench-caption');
  const desc = root.querySelector('.bench-sr');
  const probe = root.querySelector('.bench-probe');
  const view = root.querySelector('.bench-view');
  svg.setAttribute('aria-describedby', desc.id);
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const wide = matchMedia(WIDE_QUERY);
  const nodes = new Map(); // key → <g>
  const sources = new Map(); // key → the svg it was drawn from
  const bayNodes = new Map(); // bay id → <g role=button>
  let previous = null; // values at the last update, to find what changed
  let accent = '';
  let lastContext = null;
  // The frame: WIDTH × frameH user units. Stacked it is the card's 340; on a wide screen it takes
  // the playground's shape, and the bench is fitted into its left `fitW` (the rail floats right).
  let frameH = HEIGHT;
  let fitW = WIDTH;
  let extra = 0; // how far the bench has grown toward the front (several GPUs or machines)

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

  const ease = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);
  /** Screen rect → the svg's user units. */
  function toUser(rect) {
    const m = svg.getScreenCTM()?.inverse();
    if (!m) return null;
    const p = (x, y) => new DOMPoint(x, y).matrixTransform(m);
    const a = p(rect.left, rect.top);
    const b = p(rect.right, rect.bottom);
    return { x: a.x, y: a.y, w: b.x - a.x, h: b.y - a.y };
  }

  /**
   * Fly a new part in from the tile the user picked it on: from the tile's centre at the tile's
   * size, along an arc that rises and comes down into its bay, then settle like a dropped part.
   */
  function flyIn(g, rect, delay) {
    const box = g.getBBox();
    const src = toUser(rect);
    if (!src || !box.width) return false;
    const to = [box.x + box.width / 2, box.y + box.height / 2];
    const from = [src.x + src.w / 2, src.y + src.h / 2];
    const s0 = Math.max(0.06, Math.min(1, Math.min(src.w / box.width, src.h / box.height) * 1.6));
    const lift = Math.min(160, Math.hypot(to[0] - from[0], to[1] - from[1]) * 0.35);
    const ctrl = [(from[0] + to[0]) / 2, Math.min(from[1], to[1]) - lift];
    const duration = 820;
    const start = performance.now() + delay;
    // The transform attribute is also the CSS transform: the part's own transition must not lag it.
    g.style.transition = 'none';
    const step = (now) => {
      const u = Math.min(1, Math.max(0, (now - start) / duration));
      const e = ease(u);
      const q = (a, b, cc) => (1 - e) * (1 - e) * a + 2 * (1 - e) * e * cc + e * e * b;
      const x = q(from[0], to[0], ctrl[0]);
      // A short settle at the end: past the bay by a hair, then back (the spring drop's feel).
      const settle = u > 0.82 ? Math.sin(((u - 0.82) / 0.18) * Math.PI) * 3 : 0;
      const y = q(from[1], to[1], ctrl[1]) + settle;
      const s = s0 + (1 - s0) * (1 - Math.pow(1 - u, 3));
      g.setAttribute(
        'transform',
        `translate(${x} ${y}) scale(${s}) translate(${-to[0]} ${-to[1]})`,
      );
      g.style.opacity = String(Math.min(1, 0.35 + u * 2));
      return u;
    };
    const frameAt = (now) => {
      if (step(now) < 1) requestAnimationFrame(frameAt);
      else {
        g.removeAttribute('transform');
        g.style.opacity = '';
        g.style.transition = '';
      }
    };
    step(performance.now());
    requestAnimationFrame(frameAt);
    return duration + delay;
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
    const [dx, dy, front, plateIndex] = samples[i];
    shuttle.el.setAttribute('transform', `translate(${dx} ${dy})`);
    const slot = nodes.get(front ? 'shuttle:front' : 'shuttle:back');
    if (slot && shuttle.el.parentNode !== slot) slot.append(shuttle.el);
    // The layer the token is passing lights up, like the shuttle's tip.
    if (plateIndex !== hot) {
      svg.querySelector('.bench-plate[data-hot]')?.removeAttribute('data-hot');
      if (plateIndex >= 0)
        svg.querySelector(`.bench-plate[data-i="${plateIndex}"]`)?.setAttribute('data-hot', '');
      hot = plateIndex;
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

  // ---------- bays: hover, focus, activate ----------
  let tipBay = null;
  function showTip(g) {
    const c = lastContext;
    if (!c || !g.dataset.slot) return;
    tipBay = g;
    tip.innerHTML = detailsOf(
      g.dataset.slot,
      c,
      g.dataset.unit != null ? Number(g.dataset.unit) : null,
    );
    tip.hidden = false;
    // Hang the caption above the bay; without room there, beside it (clear of the rail), else below.
    const [x, y] = g.dataset.top.split(',').map(Number);
    const host = plate.getBoundingClientRect();
    const p = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM());
    const r = g.querySelector('.bay-hit').getBoundingClientRect();
    const box = {
      l: r.left - host.left,
      r: r.right - host.left,
      t: r.top - host.top,
      b: r.bottom - host.top,
    };
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    const right = host.width - (wide.matches ? probe.offsetWidth : 0) - 8;
    const bottom = host.height - 8;
    const clampX = (v) => Math.max(8, Math.min(right - w, v));
    const clampY = (v) => Math.max(8, Math.min(bottom - h, v));
    const at = [
      p.y - host.top - h - 10 >= 8 && [clampX(p.x - host.left - w / 2), p.y - host.top - h - 10],
      box.r + 12 + w <= right && [box.r + 12, clampY(box.t + 8)],
      box.l - 12 - w >= 8 && [box.l - 12 - w, clampY(box.t + 8)],
    ].find(Boolean) || [clampX(p.x - host.left - w / 2), clampY(box.b + 10)];
    tip.style.left = `${at[0]}px`;
    tip.style.top = `${at[1]}px`;
    g.setAttribute('aria-describedby', tip.id);
  }
  function hideTip(g) {
    if (g && g !== tipBay) return;
    tip.hidden = true;
    tipBay?.removeAttribute('aria-describedby');
    tipBay = null;
  }
  const bayOf = (e) => e.target.closest?.('.bench-bay');
  svg.addEventListener('pointerover', (e) => {
    const g = bayOf(e);
    if (g) showTip(g);
  });
  svg.addEventListener('pointerout', (e) => {
    const g = bayOf(e);
    if (g && !g.contains(e.relatedTarget)) hideTip(g);
  });
  svg.addEventListener('focusin', (e) => {
    const g = bayOf(e);
    if (g) showTip(g);
  });
  svg.addEventListener('focusout', (e) => hideTip(bayOf(e)));
  const activate = (e) => {
    const g = bayOf(e);
    if (!g?.dataset.slot) return;
    e.preventDefault();
    onAction(`focus:${g.dataset.slot}`);
  };
  svg.addEventListener('click', activate);
  svg.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && activate(e));

  /** Keyed bay buttons, lowest first, for the slots that are relevant now. */
  function drawBays(c, bays) {
    const keep = new Set();
    let before = null;
    for (const bay of bays) {
      const slot = bay.always ? bay.slots[0] : slotOfBay(bay, c);
      if (!slot) continue;
      keep.add(bay.id);
      let g = bayNodes.get(bay.id);
      if (!g) {
        g = document.createElementNS(NS, 'g');
        g.classList.add('bench-bay');
        g.setAttribute('role', 'button');
        g.setAttribute('tabindex', '0');
        g.innerHTML =
          '<path class="bay-hit"/><path class="bay-edge"/><path class="bay-mark iso-line"/>';
        bayNodes.set(bay.id, g);
      }
      bayLayer.insertBefore(g, before ? before.nextSibling : bayLayer.firstChild);
      before = g;
      const filled = bay.empty != null ? !bay.empty : decided(c, slot);
      const label = cap(SLOT(slot)?.label ?? slot);
      g.dataset.slot = slot;
      g.dataset.top = bay.top.join(',');
      if (bay.unit != null) g.dataset.unit = String(bay.unit);
      else delete g.dataset.unit;
      g.toggleAttribute('data-empty', !filled);
      const which = bay.unit != null ? ` (${memoryOf(c)?.units?.[bay.unit]?.label ?? ''})` : '';
      g.setAttribute(
        'aria-label',
        bay.label ??
          (filled ? `${label}: ${valueOf(c, slot)}, change${which}` : `${label}: choose${which}`),
      );
      g.querySelector('.bay-hit').setAttribute('d', bay.d);
      g.querySelector('.bay-edge').setAttribute('d', bay.d);
      g.querySelector('.bay-mark').setAttribute('d', bay.mark ?? '');
    }
    for (const [id, g] of bayNodes) {
      if (keep.has(id)) continue;
      if (g === tipBay) hideTip(g);
      g.remove();
      bayNodes.delete(id);
    }
    if (tipBay) showTip(tipBay);
  }

  // ---------- update ----------
  /**
   * Draw the build for context `c`. `from` maps a slot to the screen rect of the option just
   * picked for it: that step's new part flies in from there.
   */
  function update(c, { from = null, instant = false } = {}) {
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

    const before0 = projectionFor(frameH, fitW, extra);
    const {
      parts,
      shuttle: track,
      bays,
      extra: grown,
    } = buildBench(c, { purposeLabel: purposeLabel(c), height: frameH, fitWidth: fitW });
    // The bench grew or shrank (cards or machines added or taken away): glide to the new fit.
    if (grown !== extra) {
      extra = grown;
      if (!instant) glide(before0, projectionFor(frameH, fitW, extra));
    }
    const keys = new Set(parts.map((p) => p.key));
    for (const [key, g] of nodes) {
      if (keys.has(key)) continue;
      nodes.delete(key);
      sources.delete(key);
      if (shuttle && g.contains(shuttle.el)) layer.append(shuttle.el);
      leave(g);
    }
    let before = null;
    let entering = 0;
    let flown = 0;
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
        // The bench itself is there from the start; everything else drops in, one after another,
        // or flies in from the option it was picked on.
        const delay = part.key === 'bench' ? 0 : 60 + entering++ * 90;
        const rect =
          from &&
          slotsOfPart(part.key)
            .map((s) => from[s])
            .find(Boolean);
        const flight = !instant && !still.matches && rect ? flyIn(g, rect, flown++ * 90) : 0;
        if (!flight && !instant && part.key !== 'bench') enter(g, delay);
        if (!instant) fillIn(g, flight ? flight + 120 : delay + 260);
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
    drawBays(c, bays);

    const open = frontier(c).map((s) => s.label);
    desc.textContent = describeBench(c, open);
  }

  // ---------- layout: the frame follows the playground, the bench makes room for the rail ----------
  let shift = 0;
  /** Glide the whole drawing from the old fit to the new one (both are the same camera). */
  function glide(oldP, newP) {
    if (still.matches) return;
    const s = newP.scale / oldP.scale;
    const tx = newP.origin[0] - s * oldP.origin[0];
    const ty = newP.origin[1] - s * oldP.origin[1];
    const start = performance.now();
    cancelAnimationFrame(shift);
    const step = (now) => {
      const u = Math.min(1, (now - start) / 600);
      const e = 1 - ease(u);
      // At e = 1 the new drawing is mapped back onto the old one; it eases to identity.
      const k = 1 + (1 / s - 1) * e;
      world.setAttribute('transform', `matrix(${k} 0 0 ${k} ${(-tx / s) * e} ${(-ty / s) * e})`);
      if (u < 1) shift = requestAnimationFrame(step);
      else world.removeAttribute('transform');
    };
    shift = requestAnimationFrame(step);
  }

  /** Re-fit the drawing to its region: redraw every part at once, without entrances. */
  function measure() {
    let height = HEIGHT;
    let fit = WIDTH;
    if (wide.matches && view.clientWidth > 0 && view.clientHeight > 0) {
      const raw = (WIDTH * view.clientHeight) / view.clientWidth;
      height = Math.max(300, Math.min(1400, Math.round(raw / 10) * 10));
      const rail = probe.offsetWidth;
      const free = rail ? (view.clientWidth - rail - RAIL_GAP) / view.clientWidth : 1;
      fit = Math.round(WIDTH * Math.max(0.45, Math.min(1, free)));
    }
    if (height === frameH && fit === fitW) return;
    const railMoved = height === frameH;
    const oldP = projectionFor(frameH, fitW, extra);
    frameH = height;
    fitW = fit;
    svg.setAttribute('viewBox', `0 0 ${WIDTH} ${frameH}`);
    if (shuttle) shuttle.el.remove();
    shuttle = null;
    for (const g of nodes.values()) g.remove();
    nodes.clear();
    sources.clear();
    if (lastContext) update(lastContext, { instant: true });
    if (railMoved && lastContext) glide(oldP, projectionFor(frameH, fitW, extra));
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
  new ResizeObserver(schedule).observe(probe);
  new MutationObserver(schedule).observe(root, {
    attributes: true,
    attributeFilter: ['style', 'class'],
  });
  wide.addEventListener('change', schedule);
  measure();

  return {
    update(c, opts = {}) {
      update(c, { from: opts.from ?? null });
      schedule();
    },
  };
}
