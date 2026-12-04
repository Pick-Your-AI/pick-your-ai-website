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
  cardsOf,
  memoryOf,
  mixOf,
  deploymentMemory,
  deploymentName,
  AZIMUTH,
  VIEW_TURNS,
  frameRegion,
  projectionFor,
  sceneOf,
  sceneTag,
  rackTag,
  facilityLines,
} from './bench/build.js';
import { SLOT, SLOTS } from './domain.js';
import { frontier, optionsOf } from './engine.js';

const NS = 'http://www.w3.org/2000/svg';
const ACCENT_ORDER = [...STEPS, 'count', 'purpose'];
const TWEEN = ['x', 'y', 'width', 'height'];
/** Wide landscape screens: the figure fills the playground (index.html uses the same query). */
export const WIDE_QUERY = '(min-width: 1200px) and (orientation: landscape)';
const RAIL_GAP = 24; // px between the bench's fit area and the rail floating on the right

const swatch = (fill, opacity = 1) =>
  `<svg viewBox="0 0 12 9" aria-hidden="true"><rect x="0.5" y="0.5" width="11" height="8" rx="1" style="fill:${fill};fill-opacity:${opacity};stroke:var(--anatomy-lo);stroke-width:1px"/></svg>`;
/** A model's own pattern on the memory cells (several models): the first solid, then patterned. */
const modelFill = (i) => (i === 0 ? 'var(--anatomy-hi)' : `url(#bench-m${Math.min(5, i)})`);
const gb = (n) => (n >= 100 ? Math.round(n).toString() : n.toFixed(1));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Which slot a part stands for (for fly-ins from the option that was picked). */
function slotsOfPart(key) {
  const kind = key.split(':')[0];
  return (
    {
      board: ['hw', 'rental'],
      gpu: ['count', 'hw'],
      unit: ['count', 'hw'],
      switch: ['count', 'hw'],
      lan: ['count', 'hw'],
      ram: ['ram'],
      holder: ['family', 'model'],
      dock: ['family'],
      station: ['model'],
      park: ['model'],
      plates: ['recipe', 'model'],
      bus: ['recipe'],
      engine: ['engine'],
      cable: ['engine'],
      out: ['usage'],
      ocable: ['usage'],
      purpose: ['purpose'],
      // Route scenes: the cloud block stands for the chosen candidate, the device for the device.
      cloud: ['hostedPlan', 'apiModel', 'endpoint'],
      tag: ['hostedPlan', 'apiModel', 'endpoint', 'rental'],
      device: ['device'],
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
/** An answer in words: its pill, else its option's label; the raw value only as a last resort. */
const valueOf = (c, id) =>
  SLOT(id)?.pill(c)?.label ??
  optionsOf(SLOT(id), c).find((o) => String(o.value) === String(c.values[id]))?.label ??
  String(c.values[id]);

/** The slot a bay stands for now: the dock is the model family, then the model, then its version. */
function slotOfBay(bay, c) {
  const open = bay.slots.filter((s) => relevant(c, s));
  if (!open.length) return null;
  return open.find((s) => !decided(c, s)) ?? open[open.length - 1];
}

// A caption is a title and lines: plain text, or a memory row (its fill swatch, what, how much).
const text = (t) => ({ text: t });
const mem = (fill, label, value, opacity = 1) => ({ fill, label, value, opacity });

/** The memory cells, in words: replaces a legend (each fill pattern named beside its swatch). */
function memoryLines(c, unit = null) {
  const all = memoryOf(c);
  if (!all) return [];
  const m = unit != null && all.units ? { ...all, ...all.units[unit] } : all;
  const kind = all.unified ? 'unified memory' : 'VRAM';
  const est = all.loaded ? ', estimates' : '';
  const out = [
    text(
      unit != null && all.units
        ? `${m.label}: ${gb(m.capacity)} GB ${kind}${est}`
        : `${gb(m.capacity)} GB ${kind}${est}`,
    ),
  ];
  if (m.idle) return [...out, text('Idle: this engine runs on one GPU.')];
  if (all.models) {
    // Several models: each one's memory in its own pattern (machine totals), then what is left.
    for (const d of all.models)
      if (d.resident)
        out.push(
          mem(modelFill(d.index), d.label, `${gb(d.weights + d.reserved + d.busy)} GB`, 0.88),
        );
    if (m.overhead > 0) out.push(mem('url(#bench-oh)', 'engine overhead', `${gb(m.overhead)} GB`));
    if (m.kept > 0) out.push(mem('url(#bench-os)', 'kept for the system', `${gb(m.kept)} GB`));
    out.push(mem('var(--anatomy-shade-0)', 'free', `${gb(m.free)} GB`));
    if (all.over > 0)
      out.push(text(`Doesn't fit: ${gb(all.over)} GB more than there is (estimate).`));
    out.push(
      text('Each model: weights solid, cache it reserves lighter, cache at busy moments lightest.'),
    );
    return out;
  }
  if (all.loaded)
    out.push(
      mem('var(--anatomy-hi)', 'model weights', `${gb(m.weights)} GB`),
      mem('url(#bench-kv)', 'KV cache (context)', `${gb(m.kv)} GB`),
      mem('url(#bench-oh)', 'engine overhead', `${gb(m.overhead)} GB`),
    );
  if (m.kept > 0) out.push(mem('url(#bench-os)', 'kept for the system', `${gb(m.kept)} GB`));
  out.push(mem('var(--anatomy-shade-0)', 'free', `${gb(m.free)} GB`));
  if (!all.loaded) out.push(text('No model loaded yet.'));
  if (all.ram) {
    out.push(
      { ...text(`System RAM ${all.ram.total} GB`), ram: true },
      { ...mem('url(#bench-os)', 'for the OS', `${gb(all.ram.os)} GB`), ram: true },
    );
    if (all.ram.spill > 0)
      out.push({
        ...mem('var(--anatomy-hi)', 'spilled model', `${gb(all.ram.spill)} GB`),
        ram: true,
      });
  }
  return out;
}

/** What a part or bay says: the value standing there and its key numbers, or that it is open. */
function factsOf(slot, c, unit = null) {
  if (slot === 'count') {
    const hw = c.hw;
    const room =
      hw.countUnit === 'gpu'
        ? `Up to ${hw.countMax} GPUs in one ${hw.word}.`
        : `Up to ${hw.countMax} identical machines, each holding a full copy.`;
    return {
      title: countText(hw) || `One ${hw.short}`,
      lines: [text(room)],
      hint: 'Click to choose how many.',
    };
  }
  const label = cap(SLOT(slot).label);
  if (!decided(c, slot))
    return { title: label, lines: [], hint: 'Not chosen yet. Click to see the options.' };
  const title = valueOf(c, slot);
  if (slot === 'hw') {
    const hw = c.hw;
    const count = countText(hw);
    return {
      title,
      lines: [
        ...(count ? [text(count)] : []),
        // Some catalog figures already say "per GPU" (an 8-GPU server's): say it once.
        text(
          `${String(hw.bandwidth ?? '?').replace(/\s*per GPU$/i, '')} memory bandwidth${(hw.gpus ?? 1) > 1 ? ' per GPU' : ''}`,
        ),
        ...memoryLines(c),
      ],
    };
  }
  if (slot === 'ctx') return { title, lines: memoryLines(c, unit) };
  if (slot === 'ram') return { title, lines: memoryLines(c) };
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
    return { title, lines: lines.map(text) };
  }
  if (slot === 'engine' && c.engine) {
    const e = c.engine;
    return {
      title,
      lines: [
        text(
          `${e.chatUi ? 'Has a chat app' : 'No chat app'} · ${e.api === 'openai' ? 'OpenAI-style API' : 'API'}`,
        ),
        text(`Starts with: ${e.server}`),
      ],
    };
  }
  return { title, lines: [] };
}

const sub = (t) => `<span class="bench-caption-sub">${esc(t)}</span>`;
/** A bay's caption as HTML: memory rows get their fill swatch beside them, like a legend. */
function detailsOf(slot, c, unit = null, dep = null) {
  const f = dep ? deploymentFacts(c, dep) : factsOf(slot, c, unit);
  const lines = f.lines.map((l) =>
    l.text != null
      ? sub(l.text)
      : `<span class="bench-caption-row">${l.fill ? swatch(l.fill, l.opacity) : '<span></span>'}<span>${esc(l.label)}</span><span>${esc(l.value)}</span></span>`,
  );
  return `<strong>${esc(f.title)}</strong>${lines.join('')}${f.hint ? sub(f.hint) : ''}`;
}

/**
 * A route scene's bay in words: the cloud block (or rented server) or your device; for servers
 * you run, the racks, the facility strip and the on-site/colocation sign; for a split, each leg.
 */
function sceneFacts(which, c) {
  const s = sceneOf(c);
  if (!s) return { title: '', lines: [] };
  if (which === 'device')
    return {
      title: cap(s.deviceWord),
      lines: [
        'Where you type and read the answers.',
        s.kind === 'hybrid'
          ? 'Each kind of data goes only to its own leg; nothing falls back to the other.'
          : `Where your data goes: ${s.privacy ?? 'unknown until a candidate is chosen'}.`,
      ],
      hint: 'Click to change your device.',
    };
  if (s.kind === 'rack') {
    if (which === 'facility')
      return {
        title: 'Facility power',
        lines: [
          ...facilityLines(s.facility).map(cap),
          ...(s.facility?.sub ? [s.facility.sub] : []),
          'PUE 1.52 is an industry average assumption you can change.',
        ],
        hint: 'Click to change the electricity tariff.',
      };
    if (which === 'colo')
      return {
        title:
          s.colo === true
            ? 'Colocation'
            : s.colo === false
              ? 'On your own site'
              : 'Where the servers stand',
        lines:
          s.colo === true
            ? [
                'Colocation price: quote required.',
                s.facility?.coloRef ?? 'Market reference unknown.',
              ]
            : s.colo === false
              ? ['Your own power, cooling and network.']
              : ['On site or in colocation: not decided yet.'],
        hint: 'Click to change the way.',
      };
    const [count, what] = rackTag(s);
    return {
      title: s.cand?.title ?? cap(s.routeWord),
      lines: [
        cap(count),
        what,
        s.rack.spare
          ? 'The spare node is drawn dashed: it carries the load when one is down.'
          : 'No spare node.',
      ],
      hint: s.chosen ? 'Click to change it.' : 'Click to choose.',
    };
  }
  if (s.kind === 'hybrid') {
    const leg = s.legs[Number(/^leg(\d+)$/.exec(which)?.[1] ?? -1)];
    if (!leg) return { title: cap(s.routeWord), lines: [] };
    return {
      title: leg.cand?.title ?? cap(leg.routeWord),
      lines: [
        `${cap(leg.data)}: ${leg.share} of the work.`,
        leg.local
          ? 'Runs on servers you operate.'
          : `Goes to ${leg.operator ?? 'an operator not chosen yet'}.`,
        'No fallback: if this leg is down, its work waits.',
      ],
      hint: leg.cand ? 'Click to change it.' : 'Not chosen yet. Click to choose.',
    };
  }
  const [tag, sub2] = sceneTag(s);
  const lines = [cap(tag), sub2];
  if (s.rental?.hourly && s.rental.hourlySource)
    lines.push(
      `Rate source: ${s.rental.hourlySource}${s.rental.hourlyChecked ? `, checked ${s.rental.hourlyChecked}` : ''}`,
    );
  if (s.privacy) lines.push(`Your data: ${s.privacy}`);
  return {
    title: s.cand?.title ?? cap(s.routeWord),
    lines,
    hint: s.chosen ? 'Click to change it.' : 'Not chosen yet. Click to see the shortlist.',
  };
}
const sceneCaption = (which, c) => {
  const f = sceneFacts(which, c);
  return `<strong>${esc(f.title)}</strong>${f.lines.map(sub).join('')}${f.hint ? sub(f.hint) : ''}`;
};

/**
 * One of several models on the machine, in words and numbers (estimates from the load model):
 * its version and engine, its users and streams, its speed, its memory, what limits it, and, when
 * swapped out, how long a reload takes.
 */
function deploymentFacts(c, key) {
  const d = mixOf(c)?.find((x) => x.key === key);
  if (!d) return { title: key, lines: [] };
  const r = d.result ?? {};
  const m = deploymentMemory(d);
  const lines = [];
  const ch = d.chosen;
  if (ch) lines.push(text(`${ch.key} · ${ch.bits}-bit · ${gb(ch.gb)} GB file`));
  lines.push(
    text(
      `${d.engine?.name ?? 'engine'} · ${d.users ?? 0} users${d.profile?.label ? `, ${d.profile.label}` : ''}`,
    ),
  );
  if (r.streams)
    lines.push(
      text(
        `${r.streams.p50} streams typical, ${r.streams.p95} at busy moments (95th percentile, estimate)${r.streams.machines > 1 ? ` across all ${r.streams.machines} machines; ${r.streams.perMachine.p95} on the busiest machine` : ''}`,
      ),
    );
  if (r.perStreamTps && d.resident === true)
    lines.push(
      text(
        `about ${Math.round(r.perStreamTps.p50)} tokens/s per stream typical, ${Math.round(r.perStreamTps.pq)} busy (estimate)`,
      ),
    );
  const shares = (r.sharesModelWith ?? []).filter((j) => j < r.index);
  if (d.resident === true && shares.length)
    lines.push(
      text(`Shares one loaded copy with model ${shares[0] + 1} (its memory is counted there)`),
    );
  else if (d.resident === true) {
    const i = d.index;
    lines.push(
      mem(modelFill(i), 'weights (the file)', `${gb(m.weights)} GB`, 0.88),
      mem('url(#bench-oh)', 'engine overhead', `${gb(m.overhead)} GB`),
      mem(modelFill(i), 'cache reserved', `${gb(m.reserved)} GB`, 0.5),
      mem(modelFill(i), 'cache at busy moments', `${gb(m.busy)} GB`, 0.28),
    );
  } else if (d.resident === false)
    lines.push(
      text(
        r.swap?.reloadSeconds != null
          ? `Swapped out: loading it again takes about ${Math.round(r.swap.reloadSeconds * 10) / 10} s (estimate)`
          : 'Swapped out: loaded again when a request needs it',
      ),
    );
  else lines.push(text('Not placed yet: its version or engine is still open.'));
  if (r.binding) lines.push(text(`Limited by ${r.binding}`));
  return {
    title: `${deploymentName(d)}${d.resident === false ? ' (swapped out)' : ''}`,
    lines,
    hint: 'Click to change it.',
  };
}

/** A deployment's key numbers for the overview (estimates; unknown numbers stay absent). */
function deploymentValue(d) {
  const r = d.result ?? {};
  const m = deploymentMemory(d);
  return numbers({
    users: d.users,
    streamsP50: r.streams?.p50,
    streamsP95: r.streams?.p95,
    streamsP95PerMachine: r.streams?.perMachine?.p95,
    tpsP50: r.perStreamTps?.p50,
    tpsP95: r.perStreamTps?.pq,
    memoryGb: m.weights + m.overhead + m.reserved + m.busy,
    weightsGb: m.weights,
    overheadGb: m.overhead,
    reservedGb: m.reserved,
    busyGb: m.busy,
    resident: d.resident,
    reloadSeconds: r.swap?.reloadSeconds,
    maxUsers: r.maxUsers,
    binding: r.binding,
    bits: d.chosen?.bits,
  });
}

/** Which parts the overview lists, in build order (one per decided step that stands on the bench). */
const PART_SLOTS = [
  'family',
  'model',
  'recipe',
  'hw',
  'count',
  'split',
  'link',
  'ram',
  'engine',
  'ctx',
  'kv',
  'concurrency',
  'users',
  'usage',
  'purpose',
];

/** Only finite numbers, words and yes/no answers; an unknown number stays absent. */
function numbers(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields))
    if ((typeof v === 'number' && Number.isFinite(v)) || ['string', 'boolean'].includes(typeof v))
      out[k] = v;
  return out;
}

/**
 * A part's key numbers for the overview's drawing, from the same context values its lines come
 * from: machine `{ memoryGb (per machine), memoryKind, count (identical machines) }`, ram `{ gb }`,
 * model `{ paramsB, activeB }`, recipe `{ bits, gpuGb, gpuOfGb, ramGb, ramOfGb, fits }`, ctx
 * `{ kvGb, ofGb }`, count `{ n, unit }`; other parts have none.
 */
function partValue(slot, c) {
  const hw = c.hw;
  if (slot === 'hw' && hw) {
    const unified = hw.memory === 'unified';
    // A machine's own memory: every GPU in it (even when this engine uses one), or its unified pool.
    const cards = cardsOf(hw);
    return numbers({
      memoryGb: unified ? hw.capacityGb : cards.perGb * (hw.gpus ?? 1),
      memoryKind: unified ? 'unified' : 'vram',
      count: hw.machines ?? 1,
    });
  }
  if (slot === 'ram' && hw) return numbers({ gb: hw.ramGb });
  if (slot === 'model' && c.model)
    return numbers({ paramsB: c.model.paramsB, activeB: c.model.activeParamsB });
  if (slot === 'recipe') {
    const ch = c.chosen;
    if (!ch) return { fits: null };
    const spill = ch.fits && ch.ramGb > 0;
    return numbers({
      bits: ch.bits,
      gpuGb: ch.fits ? ch.gpuGb : undefined,
      gpuOfGb: ch.capacityGb,
      ramGb: spill ? ch.ramGb : undefined,
      ramOfGb: spill ? hw?.ramGb : undefined,
      fits: ch.fits,
    });
  }
  if (slot === 'ctx') {
    const m = memoryOf(c);
    // The KV cache is known once a version that fits is placed.
    return m?.loaded ? numbers({ kvGb: m.kv, ofGb: m.capacity }) : {};
  }
  if (slot === 'count' && hw)
    return numbers({
      n: hw.countUnit === 'gpu' ? hw.gpus : hw.machines,
      unit: hw.countUnit === 'gpu' ? 'gpu' : 'machine',
    });
  return {};
}

/**
 * Every decided part of the build in plain words with its key numbers, for the overview list:
 * `[{ slot, title, lines, value }]`, the same facts the bench's captions show (estimates say
 * so); `value` holds the numbers the overview draws (see partValue).
 */
export function partDescriptions(c) {
  const out = [];
  const mix = mixOf(c);
  for (const slot of PART_SLOTS) {
    // Several models: one entry per deployment takes the place of the single model and version.
    if (mix && (slot === 'model' || slot === 'recipe')) {
      if (slot === 'recipe') continue;
      for (const d of mix) {
        const f = deploymentFacts(c, d.key);
        out.push({
          slot: `model@${d.key}`,
          title: f.title,
          lines: f.lines.map((l) => (l.text != null ? l.text : `${l.label}: ${l.value} est.`)),
          value: deploymentValue(d),
        });
      }
      continue;
    }
    if (slot === 'count') {
      if (!(c.hw && (c.hw.gpus > 1 || c.hw.machines > 1))) continue;
    } else if (!decided(c, slot) || !relevant(c, slot)) continue;
    const f = factsOf(slot, c);
    const loaded = memoryOf(c)?.loaded;
    // Each part keeps its own share of the memory story: the machine its memory, the RAM its
    // RAM, the context its KV cache and what is left free.
    let kept = f.lines;
    if (slot === 'hw') kept = kept.filter((l) => !l.ram);
    else if (slot === 'ram') kept = kept.filter((l) => l.ram);
    else if (slot === 'ctx')
      kept = kept.filter(
        (l, i) => i === 0 || l.label === 'KV cache (context)' || l.label === 'free',
      );
    let lines = kept.map((l) =>
      l.text != null
        ? l.text.replace(', estimates', '')
        : `${l.label}: ${l.value}${loaded ? ' est.' : ''}`,
    );
    // The dock's caption tells the whole stack; the list gives each step its own share of it.
    if (slot === 'family') lines = [];
    else if (slot === 'model') lines = lines.slice(0, c.model ? 1 : 0);
    else if (slot === 'recipe') lines = lines.slice(c.model ? 1 : 0);
    out.push({ slot, title: f.title, lines, value: partValue(slot, c) });
  }
  return out;
}

export function createBench(root, { onAction = () => {} } = {}) {
  const tipId = `bench-caption-${Math.random().toString(36).slice(2, 8)}`;
  root.innerHTML =
    `<div class="iso bench-plate">` +
    `<span class="bench-corner" data-corner="fig" aria-hidden="true">Fig. 1 · Your build</span>` +
    `<div class="bench-view"><svg class="iso-svg bench-svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="group" aria-label="Your build">${DEFS}` +
    `<g class="bench-camera"><g class="bench-world"><g class="bench-parts" aria-hidden="true"></g><g class="bench-bays"></g></g></g></svg></div>` +
    `<p class="bench-sr" id="${tipId}-desc"></p>` +
    `<div class="bench-caption" id="${tipId}" role="tooltip" hidden></div>` +
    `<span class="bench-probe" aria-hidden="true"></span>` +
    `</div>`;
  const plate = root.querySelector('.bench-plate');
  const svg = root.querySelector('svg');
  const camera = svg.querySelector('.bench-camera');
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
  // Where in the frame the bench is fitted and from which side it is seen: the frame minus the
  // rail, minus whatever the page asked it to avoid (bench.avoid), turned to fit that best.
  let region = frameRegion(HEIGHT, WIDTH);
  let azimuth = AZIMUTH;
  let avoidRects = [];
  let focusSlot = null;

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

  // A removed part lifts a little out of its place, shrinking slightly toward its base, and fades
  // (back to front, a quick stagger when several go at once); reduced motion only fades it,
  // briefly. It runs on animation frames (like the glide it hands over to), and the part is
  // wrapped so that a glide of the bench to a new fit, which waits for the lift-out, cannot carry
  // it along meanwhile.
  const LEAVE_MS = 420;
  const LEAVE_STILL_MS = 160;
  let leavingUntil = 0;
  const leavers = new Set();
  let leaveFrame = 0;
  function leave(g, delay = 0) {
    const ms = still.matches ? LEAVE_STILL_MS : LEAVE_MS;
    const w = document.createElementNS(NS, 'g');
    w.classList.add('bench-leave');
    w.base = worldM;
    g.replaceWith(w);
    w.append(g);
    hold(w);
    g.classList.remove('entering');
    g.classList.add('leaving');
    const start = performance.now() + delay;
    leavers.add({ g, w, start, ms });
    leavingUntil = Math.max(leavingUntil, start + ms);
    if (!leaveFrame) leaveFrame = requestAnimationFrame(stepLeavers);
  }
  function stepLeavers() {
    const now = performance.now(); // the same clock as `start` (a slowed page clock included)
    for (const l of leavers) {
      const u = Math.max(0, Math.min(1, (now - l.start) / l.ms));
      const e = u * u * u; // ease-in: it lets go slowly, then is gone
      if (!still.matches) l.g.style.transform = `translateY(${-14 * e}px) scale(${1 - 0.05 * e})`;
      l.g.style.opacity = String(1 - u * u);
      if (u < 1) continue;
      l.w.remove();
      leavers.delete(l);
    }
    leaveFrame = leavers.size ? requestAnimationFrame(stepLeavers) : 0;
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
    const step = () => {
      const now = performance.now();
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
    step();
    requestAnimationFrame(frameAt);
    return duration + delay;
  }

  // ---------- shuttles ----------
  // Every loaded model has a runner: its cars lap the model's track at its pace (one car, more
  // when the model is busier). Each car is moved by its own `transform` attribute inside its part
  // (which owns the CSS enter/leave transform and its spring transition): a transition on the
  // moving element would chase every frame's position with an overshooting spring, and an
  // entering transform would replace the position outright.
  const runners = new Map(); // key → { data, cars: [{ el, car }], svg, phase, lap, hot }
  let laps = 0;
  let frame = 0;
  let last = 0;
  let visible = true;

  /** The layer plate a runner's lead car is passing lights up, like the shuttle's tip. */
  function lightPlate(r, index) {
    if (index === r.hot) return;
    const scope = `[data-key^="${r.data.plates}"]`;
    svg.querySelector(`${scope} .bench-plate[data-hot]`)?.removeAttribute('data-hot');
    if (index >= 0)
      svg.querySelector(`${scope} .bench-plate[data-i="${index}"]`)?.setAttribute('data-hot', '');
    r.hot = index;
  }

  function placeRunner(r) {
    const { samples } = r.data;
    const n = samples.length;
    r.cars.forEach((c, k) => {
      const at = ((((r.phase + k / r.cars.length) % 1) + 1) % 1) * n;
      const i = Math.floor(at) % n;
      const t = at - Math.floor(at);
      const a = samples[i];
      const b = samples[(i + 1) % n];
      const [, , front, plateIndex] = a;
      const dx = a[0] + (b[0] - a[0]) * t;
      const dy = a[1] + (b[1] - a[1]) * t;
      c.car.setAttribute('transform', `translate(${dx.toFixed(2)} ${dy.toFixed(2)})`);
      const slot = nodes.get(front ? r.data.front : r.data.back);
      if (slot && c.el.parentNode !== slot) slot.append(c.el);
      if (k === 0) lightPlate(r, plateIndex);
    });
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
    if (!runners.size || still.matches || !visible) return;
    let lead = true;
    for (const r of runners.values()) {
      // Speed changes glide: the lap time eases toward the model's own.
      if (!r.lap) r.lap = r.data.lap;
      r.lap += (r.data.lap - r.lap) * Math.min(1, dt / 0.8);
      r.phase += dt / r.lap;
      if (r.phase >= 1) {
        r.phase -= 1;
        if (lead) {
          laps = (laps + 1) % 64;
          showCount();
        }
      }
      lead = false;
      placeRunner(r);
    }
    frame = requestAnimationFrame(tick);
  }
  const run = () => {
    if (!frame && runners.size && visible && !still.matches) {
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

  /** The runners of the loaded models; each keeps its place on the lap across redraws. */
  function setShuttles(list, delay) {
    const keep = new Set(list.map((d) => d.key));
    for (const [key, r] of runners) {
      if (keep.has(key)) continue;
      lightPlate(r, -1);
      r.cars.forEach((c) => leave(c.el));
      runners.delete(key);
    }
    for (const data of list) {
      let r = runners.get(data.key);
      if (!r) {
        // Runners start spread round their laps, so several models' cars do not move in step.
        r = { data, cars: [], svg: '', phase: (runners.size * 0.37) % 1, lap: 0, hot: -1 };
        runners.set(data.key, r);
      }
      r.data = data;
      while (r.cars.length < data.cars) {
        const el = document.createElementNS(NS, 'g');
        el.classList.add('bench-part', 'bench-shuttle');
        const car = document.createElementNS(NS, 'g');
        el.append(car);
        r.cars.push({ el, car });
        r.svg = '';
        if (delay >= 0) enter(el, delay);
      }
      while (r.cars.length > data.cars) leave(r.cars.pop().el);
      // Cars are drawn at the track's start in the current projection: redraw when that moved.
      if (r.svg !== data.svg) {
        for (const c of r.cars) c.car.innerHTML = data.svg;
        r.svg = data.svg;
      }
      lightPlate(r, -1);
      placeRunner(r);
    }
    run();
  }
  const carsIn = (g) =>
    [...runners.values()].flatMap((r) => r.cars).filter((c) => g.contains(c.el));

  // ---------- bays: hover, focus, activate ----------
  let tipBay = null;
  function showTip(g) {
    const c = lastContext;
    if (!c || !g.dataset.slot) return;
    tipBay = g;
    tip.innerHTML = g.dataset.route
      ? sceneCaption(g.dataset.route, c)
      : detailsOf(
          g.dataset.slot,
          c,
          g.dataset.unit != null ? Number(g.dataset.unit) : null,
          g.dataset.dep ?? null,
        );
    tip.hidden = false;
    // Hang the caption above the bay; without room there, beside it (clear of the rail), else below.
    const [x, y] = g.dataset.top.split(',').map(Number);
    const host = plate.getBoundingClientRect();
    const p = new DOMPoint(x, y).matrixTransform(world.getScreenCTM());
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
  // A clicked or tapped bay puts its card away. It comes back only once the mouse really moves (a
  // bay that lands under a resting pointer does not count), and not on the clicked bay until the
  // pointer has left it; a bay reached from the keyboard shows it.
  let quiet = null;
  let resting = false;
  const hoverBay = (g) => g && g !== tipBay && g !== quiet && showTip(g);
  svg.addEventListener('pointerdown', (e) => {
    quiet = bayOf(e) ?? null;
    resting = true;
    hideTip();
  });
  svg.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'mouse' && !resting) hoverBay(bayOf(e));
  });
  document.addEventListener(
    'pointermove',
    (e) => {
      if (!resting || e.pointerType !== 'mouse' || !(e.movementX || e.movementY)) return;
      resting = false;
      if (svg.contains(e.target)) hoverBay(bayOf(e));
    },
    { passive: true },
  );
  svg.addEventListener('pointerout', (e) => {
    const g = bayOf(e);
    if (!g || g.contains(e.relatedTarget)) return;
    if (g === quiet) quiet = null;
    hideTip(g);
  });
  svg.addEventListener('focusin', (e) => {
    const g = bayOf(e);
    if (g?.matches(':focus-visible')) showTip(g);
  });
  svg.addEventListener('focusout', (e) => hideTip(bayOf(e)));
  const activate = (e) => {
    const g = bayOf(e);
    if (!g?.dataset.slot) return;
    e.preventDefault();
    // One of several models: its deployment travels with the step (`focus:model@d1`).
    onAction(`focus:${g.dataset.slot}${g.dataset.dep ? `@${g.dataset.dep}` : ''}`);
  };
  svg.addEventListener('click', activate);
  svg.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && activate(e));

  /** Keyed bay buttons, lowest first, for the slots that are relevant now. */
  function drawBays(c, bays) {
    const keep = new Set();
    let before = null;
    for (const bay of bays) {
      const slot = bay.dep ? 'model' : bay.always ? bay.slots[0] : slotOfBay(bay, c);
      // A route scene's bay stands for a step only when the schema has that step.
      if (!slot || (bay.route && !SLOT(slot))) continue;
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
      if (bay.dep) g.dataset.dep = bay.dep;
      else delete g.dataset.dep;
      g.toggleAttribute('data-empty', !filled);
      if (bay.route) g.dataset.route = bay.route;
      else delete g.dataset.route;
      const which = bay.unit != null ? ` (${memoryOf(c)?.units?.[bay.unit]?.label ?? ''})` : '';
      const dep = bay.dep ? mixOf(c)?.find((d) => d.key === bay.dep) : null;
      g.setAttribute(
        'aria-label',
        dep
          ? `${deploymentName(dep)}${dep.resident === false ? ', swapped out' : ''}: change`
          : bay.route
            ? `${sceneFacts(bay.route, c).title}: ${filled ? 'change' : 'choose'}`
            : (bay.label ??
              (filled
                ? `${label}: ${valueOf(c, slot)}, change${which}`
                : `${label}: choose${which}`)),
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

    const before0 = projectionFor(region, extra, azimuth);
    const {
      parts,
      shuttles: tracks,
      bays,
      extra: grown,
    } = buildBench(c, { purposeLabel: purposeLabel(c), region, azimuth });
    // The bench grew or shrank (cards or machines added or taken away): glide to the new fit,
    // once the parts that left have lifted out.
    const refit = grown !== extra && !instant;
    extra = grown;
    const keys = new Set(parts.map((p) => p.key));
    const gone = [];
    for (const [key, g] of nodes) {
      if (keys.has(key)) continue;
      nodes.delete(key);
      sources.delete(key);
      for (const c of carsIn(g)) layer.append(c.el);
      gone.push(g);
    }
    // Back to front (paint order), 40 ms apart.
    gone.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    gone.forEach((g, i) => leave(g, instant ? 0 : i * 40));
    if (refit) glide(before0, projectionFor(region, extra, azimuth));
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
    setShuttles(tracks, instant ? -1 : 60 + entering * 90);
    drawBays(c, bays);

    const open = frontier(c).map((s) => s.label);
    // With no part on the bench yet, the description still names what was decided ("For: Writing
    // & emails"): each answer's pill, as the build's pills show it; a flag such as "help me
    // choose" or a value with no words of its own is never read out raw ("true", "writing").
    const said = SLOTS.filter((s) => decided(c, s.id) && relevant(c, s.id))
      .map((s) => (c.values[s.id] === false ? null : s.pill(c)?.label))
      .filter(Boolean);
    desc.textContent = describeBench(c, open, said);
    if (focusSlot) focusOn(focusSlot, !instant);
  }

  // ---------- layout: the frame follows the playground, the bench makes room for the rail ----------
  let shift = 0;
  const matrix = (m) => `matrix(${m.map((n) => Math.round(n * 1000) / 1000).join(' ')})`;
  /** a ∘ b for SVG matrices [a b c d e f]. */
  const mul = (a, b) => [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
  const invert = (m) => {
    const d = m[0] * m[3] - m[1] * m[2];
    return [
      m[3] / d,
      -m[1] / d,
      -m[2] / d,
      m[0] / d,
      (m[2] * m[5] - m[3] * m[4]) / d,
      (m[1] * m[4] - m[0] * m[5]) / d,
    ];
  };
  let worldM = [1, 0, 0, 1, 0, 0]; // the glide's current mapping of the drawing
  /** Keep a lifting part where it was drawn, whatever the bench's glide does meanwhile. */
  function hold(w) {
    w.setAttribute('transform', matrix(mul(invert(worldM), w.base)));
  }
  function setWorld(m) {
    worldM = m ?? [1, 0, 0, 1, 0, 0];
    if (m) world.setAttribute('transform', matrix(m));
    else world.removeAttribute('transform');
    for (const w of layer.querySelectorAll(':scope > .bench-leave')) hold(w);
  }
  /**
   * Glide the whole drawing from the old fit to the new one (both seen from the same side). It
   * waits, holding the old fit, until parts that are leaving have lifted out.
   */
  function glide(oldP, newP) {
    if (still.matches) return;
    const s = newP.scale / oldP.scale;
    const tx = newP.origin[0] - s * oldP.origin[0];
    const ty = newP.origin[1] - s * oldP.origin[1];
    const start = Math.max(performance.now(), leavingUntil);
    cancelAnimationFrame(shift);
    world.style.opacity = '';
    const step = () => {
      const now = performance.now();
      const u = Math.max(0, Math.min(1, (now - start) / 600));
      const e = 1 - ease(u);
      // At e = 1 the new drawing is mapped back onto the old one; it eases to identity.
      const k = 1 + (1 / s - 1) * e;
      setWorld(u < 1 ? [k, 0, 0, k, (-tx / s) * e, (-ty / s) * e] : null);
      if (u < 1) shift = requestAnimationFrame(step);
    };
    step();
  }

  /** The drawing's outline box in frame units (without any glide or camera). */
  const boxOf = (el) => {
    const b = el.getBBox();
    return { x: b.x, y: b.y, w: b.width, h: b.height };
  };
  /** Maps box a onto box b: same centre, scaled by the ratio of their sizes. */
  function mapBox(a, b) {
    const s = Math.sqrt((b.w * b.h) / Math.max(1, a.w * a.h));
    return [s, 0, 0, s, b.x + b.w / 2 - s * (a.x + a.w / 2), b.y + b.h / 2 - s * (a.y + a.h / 2)];
  }
  const lerpM = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const IDENTITY = [1, 0, 0, 1, 0, 0];
  /**
   * The bench turned: a drawing seen from another side cannot be scaled into the new one, so the
   * old picture (a still copy) slides and fades into the new place while the new one grows out of
   * the old place.
   */
  function turnInto(ghost, oldBox) {
    const newBox = boxOf(layer);
    const out = mapBox(oldBox, newBox);
    const back = mapBox(newBox, oldBox);
    const start = performance.now();
    cancelAnimationFrame(shift);
    const step = () => {
      const now = performance.now();
      const u = Math.min(1, (now - start) / 700);
      const e = ease(u);
      ghost.setAttribute('transform', matrix(lerpM(IDENTITY, out, e)));
      ghost.style.opacity = String(Math.max(0, 1 - e * 1.6));
      setWorld(lerpM(back, IDENTITY, e));
      world.style.opacity = String(Math.min(1, e * 1.4));
      if (u < 1) shift = requestAnimationFrame(step);
      else {
        ghost.remove();
        setWorld(null);
        world.style.opacity = '';
      }
    };
    shift = requestAnimationFrame(step);
  }

  /**
   * Where to fit the bench and from which side: the largest bench that fits the frame (minus the
   * rail) clear of every avoided rectangle, over the free regions between them and the turns the
   * drawing supports. The usual turn wins ties, then the nearest one.
   */
  function chooseView() {
    const base = frameRegion(frameH, fitW);
    const normal = { region: base, azimuth: AZIMUTH };
    const ctm = svg.getScreenCTM();
    if (!avoidRects.length || !ctm) return normal;
    const inv = ctm.inverse();
    const M = 12; // frame units kept clear around what is avoided
    const blocks = [];
    for (const r of avoidRects) {
      const a = new DOMPoint(r.left, r.top).matrixTransform(inv);
      const b = new DOMPoint(r.right, r.bottom).matrixTransform(inv);
      // Whole frame units, rounded outward, so a region ending at a block's edge stays clear of it.
      const o = {
        l: Math.floor(Math.max(base.x, Math.min(a.x, b.x) - M)),
        r: Math.ceil(Math.min(base.x + base.w, Math.max(a.x, b.x) + M)),
        t: Math.floor(Math.max(base.y, Math.min(a.y, b.y) - M)),
        b: Math.ceil(Math.min(base.y + base.h, Math.max(a.y, b.y) + M)),
      };
      if (o.r > o.l && o.b > o.t) blocks.push(o);
    }
    if (!blocks.length) return normal;
    const edges = (lo, hi, a, b) =>
      [...new Set([lo, hi, ...blocks.flatMap((o) => [o[a], o[b]])])].sort((p, q) => p - q);
    const xs = edges(base.x, base.x + base.w, 'l', 'r');
    const ys = edges(base.y, base.y + base.h, 't', 'b');
    let best = null;
    for (const x0 of xs)
      for (const x1 of xs) {
        if (x1 - x0 < 160) continue;
        for (const y0 of ys)
          for (const y1 of ys) {
            if (y1 - y0 < 100) continue;
            if (blocks.some((o) => o.l < x1 && o.r > x0 && o.t < y1 && o.b > y0)) continue;
            const reg = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
            for (const az of VIEW_TURNS) {
              const score =
                projectionFor(reg, extra, az).scale * (1 - Math.abs(az - AZIMUTH) * 0.002);
              if (!best || score > best.score) best = { score, region: reg, azimuth: az };
            }
          }
      }
    return best ? { region: best.region, azimuth: best.azimuth } : normal;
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
    const reshaped = height !== frameH;
    frameH = height;
    fitW = fit;
    if (reshaped) svg.setAttribute('viewBox', `0 0 ${WIDTH} ${frameH}`);
    const next = chooseView();
    const r = next.region;
    if (
      !reshaped &&
      next.azimuth === azimuth &&
      r.x === region.x &&
      r.y === region.y &&
      r.w === region.w &&
      r.h === region.h
    )
      return;
    const oldP = projectionFor(region, extra, azimuth);
    const animate = !reshaped && lastContext && !still.matches;
    const turned = next.azimuth !== azimuth;
    let ghost = null;
    let oldBox = null;
    if (animate && turned) {
      oldBox = boxOf(layer);
      ghost = layer.cloneNode(true);
      ghost.classList.replace('bench-parts', 'bench-ghost');
      ghost.setAttribute('transform', world.getAttribute('transform') ?? '');
      camera.insertBefore(ghost, world);
    }
    region = r;
    azimuth = next.azimuth;
    // Keep the shuttles (and their places on the lap): the redraw below re-seats and redraws them.
    for (const r of runners.values()) for (const c of r.cars) c.el.remove();
    for (const g of nodes.values()) g.remove();
    nodes.clear();
    sources.clear();
    if (lastContext) update(lastContext, { instant: true });
    if (ghost) turnInto(ghost, oldBox);
    else if (animate) glide(oldP, projectionFor(region, extra, azimuth));
    if (focusSlot) focusOn(focusSlot, animate);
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

  // ---------- focus: bring one part close, the rest stays in view, dimmed ----------
  const FOCUS_KINDS = {
    family: ['holder', 'dock', 'station', 'plates', 'posts', 'shuttle'],
    model: ['holder', 'station', 'plates', 'posts', 'shuttle', 'park'],
    recipe: ['plates', 'holder', 'station', 'posts', 'shuttle', 'bus'],
    hw: ['board', 'gpu', 'unit', 'switch', 'lan'],
    count: ['gpu', 'unit', 'switch'],
    ram: ['ram'],
    engine: ['engine'],
    usage: ['out'],
    purpose: ['purpose'],
    // The context lives in the memory cells, on the cards or machines (their bays outline them).
    ctx: ['gpu', 'board', 'unit'],
    device: ['device', 'flow', 'flowlabel'],
    hostedPlan: ['cloud', 'tag', 'flowlabel'],
    apiModel: ['cloud', 'tag', 'flowlabel'],
    endpoint: ['cloud', 'tag', 'flowlabel'],
    rental: ['board', 'tag'],
  };
  let cam = IDENTITY;
  let camFrame = 0;
  function setCamera(m) {
    cam = m;
    if (m === IDENTITY) camera.removeAttribute('transform');
    else camera.setAttribute('transform', matrix(m));
    svg.toggleAttribute('data-zoomed', m !== IDENTITY);
  }
  function moveCamera(to, animate) {
    cancelAnimationFrame(camFrame);
    if (!animate || still.matches) return setCamera(to);
    const from = cam;
    const start = performance.now();
    const step = () => {
      const now = performance.now();
      const u = Math.min(1, (now - start) / 650);
      setCamera(u < 1 ? lerpM(from, to, ease(u)) : to);
      if (u < 1) camFrame = requestAnimationFrame(step);
    };
    camFrame = requestAnimationFrame(step);
  }
  /**
   * The parts that stand for `slot`, and their outline box in frame units (null: none drawn).
   * `slot@d1` narrows it to one of several models: that deployment's station, plates, posts and
   * shuttle, or its place in the parking area.
   */
  function partsOf(target) {
    const [slot, dep] = target.split('@');
    const kinds = FOCUS_KINDS[slot];
    const mine = (key) => !dep || (key.split(':')[1] ?? '').split('+').includes(dep);
    const els = kinds
      ? [...nodes.entries()]
          .filter(([key]) => kinds.includes(key.split(':')[0]) && mine(key))
          .map(([, g]) => g)
      : [];
    // The context lives in the memory cells: their bays outline them.
    const boxes = (
      slot === 'ctx' ? [...bayNodes.values()].filter((g) => g.dataset.slot === 'ctx') : els
    )
      .map(boxOf)
      .filter((b) => b.w > 0 && b.h > 0);
    if (!boxes.length) return { els, box: null };
    const x = Math.min(...boxes.map((b) => b.x));
    const y = Math.min(...boxes.map((b) => b.y));
    const w = Math.max(...boxes.map((b) => b.x + b.w)) - x;
    const h = Math.max(...boxes.map((b) => b.y + b.h)) - y;
    return { els, box: { x, y, w, h } };
  }
  function focusOn(slot, animate) {
    for (const g of layer.querySelectorAll('[data-focus-on]')) g.removeAttribute('data-focus-on');
    const { els, box } = partsOf(slot);
    if (!box) {
      delete svg.dataset.focus;
      return moveCamera(IDENTITY, animate);
    }
    svg.dataset.focus = slot;
    for (const g of els) g.setAttribute('data-focus-on', '');
    // The part takes about a third of the free region, the bench stays recognisable around it:
    // a gentle zoom (never out past the full view), centred on the part, then shifted back so an
    // edge of the bench stays in view on each axis.
    // At most 1.35×, so the board's far edge stays clear of the rail (QA: 1.6× slid under it).
    const s = Math.max(1, Math.min(1.35, (0.33 * region.w) / box.w, (0.33 * region.h) / box.h));
    const bench = nodes.get('bench') ? boxOf(nodes.get('bench')) : box;
    const inset = 0.06;
    const place = (lo, size, b0, bsize, p0, psize) => {
      let t = lo + size / 2 - s * (p0 + psize / 2);
      const near = lo + size * inset; // the bench's edge may come no further in than this…
      const far = lo + size * (1 - inset);
      const left = t + s * b0;
      const right = t + s * (b0 + bsize);
      // …and when both edges are out of view, the nearer one is brought back in.
      if (left < lo && right > lo + size)
        t += lo - left < right - (lo + size) ? near - left : far - right;
      // The part's centre stays inside the free region.
      const c = t + s * (p0 + psize / 2);
      return t + (c < near ? near - c : c > far ? far - c : 0);
    };
    moveCamera(
      [
        s,
        0,
        0,
        s,
        place(region.x, region.w, bench.x, bench.w, box.x, box.w),
        place(region.y, region.h, bench.y, bench.h, box.y, box.h),
      ],
      animate,
    );
    // Fade the drawing out toward the free region's edges instead of cutting it hard.
    const ctm = svg.getScreenCTM();
    const host = svg.getBoundingClientRect();
    if (ctm) {
      const px = (x, y) => new DOMPoint(x, y).matrixTransform(ctm);
      const a = px(region.x, region.y);
      const b = px(region.x + region.w, region.y + region.h);
      svg.style.setProperty('--fx0', `${Math.round(a.x - host.left)}px`);
      svg.style.setProperty('--fx1', `${Math.round(b.x - host.left)}px`);
      svg.style.setProperty('--fy0', `${Math.round(a.y - host.top)}px`);
      svg.style.setProperty('--fy1', `${Math.round(b.y - host.top)}px`);
    }
  }

  return {
    update(c, opts = {}) {
      update(c, { from: opts.from ?? null });
      schedule();
    },
    /**
     * Keep the bench clear of these screen rectangles (viewport DOMRects: a panel over the page).
     * It re-fits, turned if that fits it larger, into the largest free part of its frame; pass
     * them again after the page's layout changes, and [] to return to the normal fit.
     */
    avoid(rects = []) {
      avoidRects = [...rects];
      measure();
    },
    /**
     * Bring the part standing for `slot` close (hw, count, ram, family, model, recipe, engine,
     * ctx, usage, purpose; with several models `model@d1` or `recipe@d1` for one of them),
     * centred in the free region with the rest dimmed; null: the full view.
     */
    focusPart(slot = null) {
      focusSlot = slot;
      if (slot) focusOn(slot, true);
      else {
        for (const g of layer.querySelectorAll('[data-focus-on]'))
          g.removeAttribute('data-focus-on');
        delete svg.dataset.focus;
        moveCamera(IDENTITY, true);
      }
    },
  };
}
