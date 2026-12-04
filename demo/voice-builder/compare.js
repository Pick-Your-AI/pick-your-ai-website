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
// Quality rows come from quality.js: per-task benchmark scores with their source, independent
// first and the vendor's own number beside it, never one score of ours.
import { artifactKey, capacityOf } from './capacity.js';
import { CATALOG, COLLECTIONS, gpuChoiceOf } from './providers.js';
import { DEFS, staticSvg } from './bench/build.js';
import { iconSvg } from './icons.js';
import { CURRENCIES, formatMoney, formatRate, regionGroups, resolvePrice } from './electricity.js';
import { makeContext } from './domain.js';
import { economicsFor, priceGapWords } from './offers.js';
import addOptions from './compare.json' with { type: 'json' };
import { fmtMeasured, measuredHtml, measuredNear, mixGauge, ttftText } from './gauge.js';
import {
  ECI_CAPTION,
  QUALITY_TASKS,
  measuredWords,
  qualityFor,
  quantQualityFor,
  quantWords,
  scoreLine,
  stepText,
} from './quality.js';
import {
  KIND_WORD,
  comparablePrice,
  costSources,
  costText,
  factSources,
  factValue,
  labelOf,
  money,
  perMtokText,
  plainValue,
  privacySources,
  privacyLines,
  privacyText,
  subtitleOf,
  sourceButton,
  sourcePop,
  upfrontText,
  evidenceFor,
  evidenceSources,
  facilityText,
  licenseText,
  loadCaseText,
  OUTCOME,
  reqWord,
  requirementRows,
  seatRuleText,
  tcoText,
  unknownWord,
  wantedRequirements,
} from './candidate-view.js';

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
 * The options of every other way of getting the AI, one group per route (compare.json): up front
 * the plans you already have, the group's `first` ids, the route's shortlist (on its own route) or
 * its first pick, then one per vendor until `show`; the rest behind "More". Options left out by a
 * requirement are not offered; `shown` keys (columns already there) are skipped.
 */
export function routeGroups(you, shown = new Set()) {
  return addOptions.groups.map((g) => {
    const all = (COLLECTIONS[g.collection]?.(you) ?? []).filter(
      (x) => x && x.eligibility !== 'excluded',
    );
    const picked = new Map();
    // An unconfirmed option is offered (inspection stays allowed) but never promoted up front.
    const confirmed = (x) => x.eligibility !== 'not_confirmed';
    const take = (x) => x && (x.have || confirmed(x)) && !picked.has(x.key) && picked.set(x.key, x);
    all.filter((x) => x.have).forEach(take);
    for (const id of g.first) take(all.find((x) => String(x.id) === id));
    if (you.route === g.route)
      (you.shortlist ?? []).forEach((s) => take(all.find((x) => x.key === s.key) ?? s));
    else take(you.routeTops?.[g.route]);
    const vendors = new Set([...picked.values()].map((x) => x.vendor ?? x.title));
    for (const x of all) {
      if (picked.size >= g.show) break;
      const v = x.vendor ?? x.title;
      if (vendors.has(v) || !confirmed(x)) continue;
      vendors.add(v);
      take(x);
    }
    const up = [...picked.values()].filter((x) => !shown.has(x.key));
    const rest = all
      .filter((x) => !picked.has(x.key) && !shown.has(x.key))
      .sort((a, b) => Number(!confirmed(a)) - Number(!confirmed(b)));
    return { ...g, up, rest };
  });
}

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
    // The cache precision and GPU split the build chose, as the gauge and the map use (QA 58).
    kvCache: v.kv ?? null,
    ...gpuChoiceOf(v),
  };
  const contextTokens = Number(v.ctx ?? c.opts?.contextTokens ?? A.defaultContextTokens);
  // Several models on the machine, or users stated: the load model's figures, as the speedometer
  // shows them (gauge.js mixGauge): the headline speed, each user's at busy times and the whole
  // machine's memory. One model with its users keeps its capacity at the busy streams (QA 12);
  // with other models beside it, which other context lengths would fit is not estimated (unknown).
  // A load model that cannot place the model (its status unknown) takes no single-model figures:
  // a session count or a fitting context under an unknown status would contradict it.
  const mix = mixGauge(c)?.result ?? null;
  const alone = (c.deployments?.length ?? 1) <= 1;
  const own = alone && (!mix || mix.fits);
  const concurrency =
    mix?.busyStreams != null ? Math.max(1, mix.busyStreams) : Number(v.concurrency ?? 1);
  const single = capacityOf({ ...base, contextTokens, concurrency });
  const r = mix
    ? {
        ...single,
        ...mix,
        aggregateTps: mix.aggregateTps ?? (own ? single.aggregateTps : null),
        memory: { ...single.memory, ...mix.memory },
        maxConcurrency: own ? single.maxConcurrency : null,
        usableConcurrency: own ? single.usableConcurrency : null,
        usdPerMillionTokens: null,
      }
    : single;
  const verdict = (q) => (q.fits ? true : NO_FIT.has(q.reasonCode) ? false : null);
  const other = (tokens) => {
    if (mix && !alone) return null;
    const fits = verdict(capacityOf({ ...base, contextTokens: tokens, concurrency }));
    // Under an unknown load-model status only a sure miss is said.
    return own ? fits : fits === false ? false : null;
  };
  const contexts = CATALOG.contexts
    .filter((x) => !c.model?.contextMax || x.tokens <= c.model.contextMax)
    .map((x) => ({
      tokens: x.tokens,
      fits: x.tokens === contextTokens ? verdict(r) : other(x.tokens),
    }));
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
    // Time to first token for the stated prompt (estimate; a public run's where one exists).
    ttft: r.fits ? (c.ttft ?? null) : null,
  };
}

/** A difference as words, never colour alone: "+42% faster", "2.1× more", "same". */
function delta(x, base, { more, less, better = 'higher' }) {
  if (x == null || base == null || base === 0 || x === 0) return '';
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
        // The headline everywhere: one conversation at its start; busy times are labelled under it.
        unit: "at a conversation's start",
        est: true,
        cell: (m, y, s) =>
          m.r.fits && m.r.perStreamTps != null
            ? `<span class="cmp-line">${fig(tps(m.r.perStreamTps), 'tok/s')}${y === m ? '' : delta(m.r.perStreamTps, y.r.perStreamTps, DIFF.speed)}</span>` +
              bar(m.r.perStreamTps, s.perStream, y.r.perStreamTps) +
              (m.r.busyTps != null
                ? small(
                    `${tps(m.r.busyTps)} tok/s per user at busy times (p${Math.round((m.r.percentile ?? 0.95) * 100)})`,
                  )
                : '') +
              (m.r.measured ? `<span class="cmp-meas">${measuredHtml(m.r.measured)}</span>` : '')
            : null,
      },
      {
        key: 'total',
        label: 'All sessions together',
        unit: '',
        est: true,
        cell: (m, y, s) =>
          m.r.fits && m.r.aggregateTps === 0 && m.r.busyStreams === 0
            ? `<span class="cmp-line">${fig(`idle at p${Math.round((m.r.percentile ?? 0.95) * 100)}`)}</span>` +
              small(
                m.r.aggregateTpsBusy != null
                  ? `${tps(m.r.aggregateTpsBusy)} tok/s while at least one stream is busy`
                  : '',
              )
            : m.r.fits && m.r.aggregateTps != null
              ? `<span class="cmp-line">${fig(tps(m.r.aggregateTps), 'tok/s')}${y === m ? '' : delta(m.r.aggregateTps, y.r.aggregateTps, DIFF.speed)}</span>` +
                bar(m.r.aggregateTps, s.aggregate, y.r.aggregateTps) +
                small(
                  m.r.busyStreams != null
                    ? `${num(m.concurrency)} busy at once (p${Math.round((m.r.percentile ?? 0.95) * 100)})`
                    : `${num(m.concurrency)} at once`,
                )
              : null,
      },
      {
        key: 'ttft',
        label: 'First token',
        unit: 'for the stated prompt',
        est: true,
        cell: (m) => {
          const t = ttftText(m.ttft);
          return t
            ? `<span class="cmp-line">${fig(esc(t.short.replace(/^first token /, '')))}</span>` +
                small(esc(t.long.replace(/^./, (ch) => ch.toUpperCase())))
            : unknown();
        },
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
            `<span class="cmp-line">${fig(`${mem.lowerBound ? 'at least ' : ''}${gbText(mem.usedGb)}`, `of ${gbText(mem.capacityGb)} GB`)}</span>` +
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
            ? `<span class="cmp-line">${fig(formatMoney(m.r.hardwareUsd, 'USD'))}${y === m || !comparablePrice(m.hw?.price, y.hw?.price) ? '' : delta(m.r.hardwareUsd, y.r.hardwareUsd, DIFF.cost)}</span>` +
              bar(m.r.hardwareUsd, s.price, y.r.hardwareUsd) +
              small(
                `${esc(priceNote(m))}${m.r.hardwareUsdSource ? ` · <a href="${esc(m.r.hardwareUsdSource)}" target="_blank" rel="noopener">source</a>` : ''}`,
              )
            : unknown(priceGapWords(m.r.hardwareUsdStatus)) +
              small(esc(priceNote(m).replace(/^not public: /, ''))),
      },
    ],
  },
];
/** One comparison row's cell for a column (checks drive the rendered text through it). */
export const cellOf = (key, m, y, s) =>
  SECTIONS.flatMap((x) => x.rows)
    .find((row) => row.key === key)
    ?.cell(m, y, s) ?? null;

// ---------- candidates of any route ----------
// Plans, API quotes, provider endpoints, rentals and local builds in one table: the common rows
// first (cost at this use, upfront, privacy, speed, limits, setup, capabilities), then one section
// per kind with that kind's own facts. A cell that cannot apply to a column stays empty with an
// "n/a" reason; a difference is worded only between two complete, sourced figures in the same
// currency (never against an estimate or a partial total).
const COMMON_FACT_ROWS = [
  ['speed', 'Speed'],
  ['limits', 'Limits'],
  ['setup', 'Setup'],
  ['capabilities', 'Capabilities'],
];
const KIND_ORDER = ['plan', 'api', 'endpoint', 'rental', 'system', 'local'];
const KIND_SECTION = {
  plan: 'App plan',
  api: 'Model API',
  endpoint: 'Provider endpoint',
  rental: 'Rented GPU',
  system: 'Servers to buy',
  local: 'Your own machine',
};
const NOT_KIND = {
  plan: 'not an app plan',
  api: 'not a model API',
  endpoint: 'not a provider endpoint',
  rental: 'not a rental',
  system: 'not a server to buy',
  local: 'not your own machine',
};
const ESTIMATE = 'Estimate from the catalog formulas (capacity.js), not a measurement.';

/**
 * A local build as a candidate (kind 'local'): cost at this use is its electricity (an estimate,
 * at full power for the stated hours; unknown without them), upfront its list price if bought,
 * speed and limits from capacity.js. `given` is the shortlist's own local item, whose cost,
 * upfront, privacy and facts take precedence where it states them.
 */
export function localCandidate(c, m, price, scenario = null, given = null) {
  const r = m.r;
  const hwName = m.hw ? (m.count > 1 ? `${m.count} × ${m.hw.short}` : m.hw.label) : 'your machine';
  const est = (key, label, value, unit, row) => ({
    key,
    label,
    value,
    unit,
    row,
    status: 'estimated',
    derived: ESTIMATE,
  });
  const hour = r.powerW != null && price?.perKwh != null ? (r.powerW / 1000) * price.perKwh : null;
  const hours = scenario?.hoursPerMonth ?? null;
  const elecSource = price?.url
    ? [
        {
          label: 'Electricity price',
          url: price.url,
          checked: null,
          status: 'sourced',
          note: `${price.sourceName ?? ''} ${price.periodShort ?? ''}`.trim(),
        },
      ]
    : [];
  const monthlyCost =
    hour != null && hours != null
      ? {
          amount: hour * hours,
          currency: price.currency,
          basis: `electricity at full power: ${formatMoney(hour, price.currency)}/h × ${hours} h (est.)`,
          partial: false,
          estimate: true,
          unknowns: [],
          sources: elecSource,
        }
      : {
          amount: null,
          currency: price?.currency ?? null,
          basis: 'electricity at your use',
          partial: true,
          unknowns: [
            r.powerW == null
              ? 'power draw'
              : price?.perKwh == null
                ? 'your electricity price'
                : 'hours of use',
          ],
          // Hours unknown: the same 8 h / 24 h a day band the builds table shows (QA 25).
          band:
            hour != null
              ? {
                  low: hour * 8 * DAYS_PER_MONTH,
                  high: hour * 24 * DAYS_PER_MONTH,
                  currency: price.currency,
                  hour,
                }
              : null,
          sources: elecSource,
        };
  const upfront =
    r.hardwareUsd != null
      ? {
          amount: r.hardwareUsd,
          currency: 'USD',
          basis: `list price if you buy it${m.hw?.price ? ` (${m.hw.price.basis}, ${m.hw.price.date})` : ''}`,
          // What the price buys (graphics card only, whole computer), for comparablePrice.
          scope: m.hw?.price?.scope ?? null,
          sources: r.hardwareUsdSource
            ? [
                {
                  label: 'List price',
                  url: r.hardwareUsdSource,
                  checked: m.hw?.price?.date ?? null,
                  status: 'sourced',
                },
              ]
            : [],
        }
      : { amount: null, currency: 'USD', basis: priceGapWords(r.hardwareUsdStatus), sources: [] };
  const facts = [
    r.fits && r.perStreamTps != null
      ? est('tps', 'Per session', tps(r.perStreamTps), 'tok/s', 'speed')
      : est('tps', 'Per session', null, 'tok/s', 'speed'),
    // The measured speed of the same build (or a near one), cited: measured.js.
    ...(r.fits && r.measured
      ? [
          {
            key: 'measured',
            label: 'Measured',
            value: `${fmtMeasured(r.measured.tps)}${measuredNear(r.measured) ? ` ${measuredNear(r.measured)}` : ''}`,
            unit: 'tok/s',
            row: 'speed',
            status: 'sourced',
            source: r.measured.url,
            checked: r.measured.date,
            note: `${r.measured.sourceName}${r.measured.licence ? ` (${r.measured.licence})` : ''}`,
          },
        ]
      : []),
    est(
      'sessions',
      'Sessions at once',
      r.maxConcurrency != null ? num(r.maxConcurrency) : null,
      '',
      'limits',
    ),
    est('ctx', 'Largest context', m.largest ? ctxText(m.largest) : null, 'tokens', 'limits'),
    {
      key: 'setup',
      label: 'Steps',
      value: `Install ${c.engine?.name ?? 'an engine'}, download ${r.recipe ?? 'the model'}`,
      row: 'setup',
      status: 'derived',
      derived: 'From the build: the engine and version it uses.',
    },
    est('power', 'Power draw', r.powerW != null ? `up to ${num(r.powerW)}` : null, 'W'),
    est(
      'memory',
      'Memory used',
      r.memory?.usedGb != null && r.memory?.capacityGb != null
        ? `${r.memory.lowerBound ? 'at least ' : ''}${gbText(r.memory.usedGb)} of ${gbText(r.memory.capacityGb)}`
        : null,
      'GB',
    ),
  ];
  return {
    key: given?.key ?? `local:${JSON.stringify(c.values)}`,
    route: 'own_device',
    kind: 'local',
    id: given?.id ?? m.hw?.id ?? 'local',
    title: given?.title ?? `${c.model?.name ?? 'Model'} on ${hwName}`,
    subtitle:
      given?.subtitle ??
      `${r.recipe ?? 'version not chosen'} · ${c.engine?.name ?? 'engine not chosen'}`,
    facts: [...(given?.facts ?? []).filter((f) => !facts.some((x) => x.key === f.key)), ...facts],
    monthlyCost: given?.monthlyCost?.amount != null ? given.monthlyCost : monthlyCost,
    upfront: given?.upfront ?? upfront,
    privacy: given?.privacy?.summary
      ? given.privacy
      : {
          summary: 'Inference runs on this machine',
          trainingDefault: 'none',
          retention: 'yours to keep or delete',
          derived:
            'From the build: the model runs on your own machine. Tools, plugins, updates and voice services can still send data elsewhere.',
        },
    start: given?.start ?? null,
    affiliate: null,
    have: given?.have ?? false,
    why: given?.why ?? '',
    action: given?.action ?? 'set:route:own_device',
    fits: r.fits,
    // Unit economics of this build at your use (offers.js economicsFor via providers.js).
    economics: given?.economics ?? c.routeTops?.own_device?.economics ?? null,
  };
}

/** The scenario in words, for the view's subtitle (only what was stated). */
function scenarioText(s, market) {
  if (!s) return '';
  const bits = [];
  if (s.seats) bits.push(`${num(s.seats)} ${s.seats === 1 ? 'seat' : 'seats'}`);
  if (s.messagesPerDay) bits.push(`${num(s.messagesPerDay)} messages a day`);
  if (s.requestsPerDay)
    bits.push(
      `${num(s.requestsPerDay)} requests a day${s.inputTokens ? ` × ${num(s.inputTokens)} in` : ''}${s.outputTokens ? ` + ${num(s.outputTokens)} out tokens` : ''}`,
    );
  if (s.peakConcurrency) bits.push(`${num(s.peakConcurrency)} at once at peak`);
  if (s.hoursPerMonth) bits.push(`${num(s.hoursPerMonth)} h a month`);
  if (market?.id)
    bits.push(market.unknown ? `${market.id}: prices unknown` : `${market.id}, ${market.currency}`);
  return bits.join(' · ');
}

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
    : `<span class="cmp-status" data-tone="unknown">?&nbsp;${r.reason ? `unknown: ${esc(r.reason)}` : 'not worked out yet'}</span>`;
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
 * your build with `actions` applied (no turn). `onSwitch(actions)` commits them and closes the
 * view; `onCommit(actions)` commits a choice made in your own column and keeps it open. `figure` is the
 * build figure that flies into your column; `aside` the page parts that move out of the way
 * (made inert while the view is open); `dock` stays usable below the view.
 */
export function createCompare(
  host,
  { current, build, onSwitch, onCommit, figure, aside = [], dock },
) {
  const uid = Math.random().toString(36).slice(2, 8);
  let entries = []; // [{ key, actions }] (a variant of your build) or [{ key, cand, snap }]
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
        : `<button type="button" class="cmp-switch" data-switch="${index}">Switch to this build<span class="sr-only">: ${esc(t.hw)}, ${esc(t.spec)}</span></button>` +
          `<button type="button" class="ib" data-remove="${index}" aria-label="Remove ${esc(t.hw)} from the comparison" data-tip="Remove">${iconSvg('remove')}</button>`) +
      `</div></th>`
    );
  }

  function renderTable(you, y, cols) {
    srcs = new Map();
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
    // Where your column is not pinned beside the others (narrow screens), each figure says yours
    // too, so a paged-to column never loses the baseline its differences are measured against.
    const mine = cols.find((col) => col.index < 0);
    const FIG = /<span class="cmp-fig"><b>(.*?)<\/b>(?:<span class="cmp-unit">(.*?)<\/span>)?/;
    const cells = (row) => {
      const own = mine ? FIG.exec(row.cell(mine.m, y, scale, price) ?? '') : null;
      const base = own
        ? `<small class="cmp-base" aria-hidden="true">Your build: ${own[1]}${own[2] ? ` ${own[2]}` : ''}</small>`
        : '';
      return cols
        .map(({ m, index }) => {
          const html = row.cell(m, y, scale, price);
          const missing = NO_FIT.has(m.r.reasonCode) ? "doesn't run" : 'unknown';
          return `<td class="${index < 0 ? 'cmp-you' : ''}">${html ?? unknown(missing)}${index < 0 ? '' : base}</td>`;
        })
        .join('');
    };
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
      qualitySection(you, cols) +
      // The rest of the height: the columns run to the bottom of the view.
      `<tbody aria-hidden="true"><tr class="cmp-end"><td></td>${cols.map(({ index }) => `<td class="${index < 0 ? 'cmp-you' : ''}"></td>`).join('')}</tr></tbody>`;
    $('.cmp-sub').innerHTML = `${esc(you.model?.name ?? '')} · all at <b>${conditions}</b>`;
  }

  /** Buttons that add other options (data-addc) to the comparison; `kind`: say each one's kind. */
  const optionList = (list, kind = true) =>
    `<ul class="cmp-add-list">${list
      .map(
        (x) =>
          `<li><button type="button" data-addc="${esc(x.key)}">${esc(x.title)}<small>${esc([kind && KIND_WORD[x.kind], subtitleOf(x), x.eligibility === 'not_confirmed' ? `not confirmed${x.reasonText ? `: ${x.reasonText}` : ''}` : null].filter(Boolean).join(' · '))}</small></button></li>`,
      )
      .join('')}</ul>`;

  /**
   * The other ways, grouped by route: tops of routes without a group (your own machine or
   * server) first, then each group's options up front and the rest behind a "More" disclosure.
   */
  function waysHtml(you, shown, { local = true } = {}) {
    const grouped = new Set(addOptions.groups.map((g) => g.route));
    const own = Object.entries(you.routeTops ?? {})
      .filter(([route, x]) => x && !grouped.has(route) && !shown.has(x.key))
      .filter(([, x]) => local || x.kind !== 'local')
      .map(([, x]) => x);
    const groups = routeGroups(you, shown).filter((g) => g.up.length || g.rest.length);
    return (
      (own.length ? optionList(own) : '') +
      groups
        .map(
          (g, i) =>
            `<h4 class="cmp-add-h" id="cmp-add-${uid}-${i}">${esc(g.title)}</h4>` +
            `<div role="group" aria-labelledby="cmp-add-${uid}-${i}">` +
            (g.up.length ? optionList(g.up, false) : '') +
            (g.rest.length
              ? `<details class="cmp-add-more"><summary>${esc(g.more)} <span class="cmp-add-n">(${g.rest.length})</span></summary>${optionList(g.rest, false)}</details>`
              : '') +
            `</div>`,
        )
        .join('')
    );
  }

  function renderAdd(you, shownHw) {
    const free = HARDWARE.filter((h) => !shownHw.has(h.id));
    const ways = waysHtml(you, new Set(), { local: false });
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
        : '<p class="cmp-spec">Every machine in the catalog is in the comparison.</p>') +
      (ways
        ? `<h3 class="cmp-add-h">Or not on your own machine</h3>` +
          `<p class="cmp-spec">Other ways to get an AI at your use. Each runs its own model, named under it${you.model?.name ? `, not ${esc(you.model.name)}` : ''}.</p>` +
          ways
        : '');
  }

  /** Column heads, then the add-a-machine column: the stops of sideways scrolling. */
  const columns = () => [...table.querySelectorAll('thead th.cmp-col'), addBox];

  // ----- candidates: any route, one table -----
  /** Sources behind the "Show source" buttons in the table, by key; rebuilt every render. */
  let srcs = new Map();
  const srcBtn = (key, title, value, sources, derived = null) => {
    srcs.set(key, { title, value, sources, derived });
    return sourceButton(key, title);
  };
  let sheetModule = null;
  const loadSheet = () => import('./datasheet.js').then((m) => (sheetModule = m)).catch(() => null);
  const candidateMode = () => entries.some((e) => e.cand);
  /** Options that can be added: the shortlist, the first option of every route, then every
   *  option of the grouped routes (routeGroups). */
  const offered = (you) => {
    const out = [];
    const groups = routeGroups(you).flatMap((g) => [...g.up, ...g.rest]);
    for (const x of [...(you.shortlist ?? []), ...Object.values(you.routeTops ?? {}), ...groups])
      if (x && !out.some((o) => o.key === x.key)) out.push(x);
    return out;
  };
  /** An option by key, from your build now (it follows the scenario), else its last copy. */
  function findCand(you, e) {
    const now =
      offered(you).find((x) => x.key === e.cand) ??
      (you.candidate?.key === e.cand ? you.candidate : null);
    if (now) e.snap = now;
    return e.snap ?? null;
  }
  /** The columns of the candidate table, your own first (your build, else your chosen option). */
  function candidateColumns(you, y) {
    const scenario = you.scenario ?? null;
    const cols = [];
    if (y) cols.push({ cand: localCandidate(you, y, price, scenario), c: you, m: y, index: -1 });
    else if (you.candidate && !entries.some((e) => e.cand === you.candidate.key))
      cols.push({ cand: you.candidate, index: -1 });
    entries.forEach((e, index) => {
      if (e.actions) {
        const c = build(e.actions);
        const m = measure(c);
        if (m) cols.push({ cand: localCandidate(c, m, price, scenario), c, m, index });
        return;
      }
      const given = findCand(you, e);
      if (!given) return;
      if (given.kind === 'local' && given.values) {
        const c = makeContext(given.values);
        const m = measure(c);
        if (m)
          return cols.push({ cand: localCandidate(c, m, price, scenario, given), c, m, index });
      }
      cols.push({ cand: given, index });
    });
    return cols;
  }

  function candThumb(you, col) {
    if (col.c && col.m) return thumb(col.c);
    const cand = col.cand;
    const key = `cand:${cand.key}:${you.values?.device ?? ''}`;
    if (!thumbs.has(key)) {
      let svg = staticSvg(
        { ...you, route: cand.route, shortlist: [cand], candidate: cand },
        { label: '' },
      );
      if (document.getElementById('bench-kv')) svg = svg.replace(DEFS, '');
      thumbs.set(key, svg);
    }
    return `<div class="cmp-thumb iso" aria-hidden="true">${thumbs.get(key)}</div>`;
  }

  function candHead(you, col) {
    const { cand, index } = col;
    const yours = index < 0;
    const kicker = [
      yours ? (cand.kind === 'local' ? 'Your build' : 'Your choice') : KIND_WORD[cand.kind],
      cand.have ? 'you have this' : null,
    ]
      .filter(Boolean)
      .join(' · ');
    return (
      `<th scope="col" class="cmp-col${yours ? ' cmp-you' : ''}" data-card="${index}" tabindex="-1" ` +
      `aria-label="${esc(`${kicker}: ${cand.title}${subtitleOf(cand) ? `, ${subtitleOf(cand)}` : ''}`)}">` +
      `<div class="cmp-col-top"><div class="cmp-col-text">` +
      `<p class="cmp-kicker">${esc(kicker)}</p>` +
      `<h3 class="cmp-name">${esc(cand.title)}</h3>` +
      (subtitleOf(cand) ? `<p class="cmp-spec">${esc(subtitleOf(cand))}</p>` : '') +
      `</div>${candThumb(you, col)}</div>` +
      `<div class="cmp-actions">` +
      (yours
        ? ''
        : `<button type="button" class="cmp-switch" data-switch="${index}">${entries[index]?.actions ? 'Switch to this build' : 'Choose this'}<span class="sr-only"> ${esc(cand.title)}</span></button>`) +
      (cand.start?.url
        ? `<a class="cmp-out" href="${esc(cand.start.url)}" target="_blank" rel="noopener noreferrer">Official site<span class="sr-only"> of ${esc(cand.title)} (opens in a new tab)</span><span aria-hidden="true"> ↗</span></a>`
        : '') +
      (cand.kind !== 'local'
        ? `<button type="button" class="ib" data-sheet="${index}" aria-label="${esc(`Data sheet: ${cand.title}`)}" data-tip="Data sheet">${iconSvg('sheet')}</button>`
        : '') +
      (yours
        ? ''
        : `<button type="button" class="ib" data-remove="${index}" aria-label="Remove ${esc(cand.title)} from the comparison" data-tip="Remove">${iconSvg('remove')}</button>`) +
      `</div></th>`
    );
  }

  /** A worded difference against the reference column: both complete, same currency, sourced. */
  function moneyDelta(x, ref) {
    if (!x || !ref || x === ref || !x.complete || !ref.complete || x.estimate || ref.estimate)
      return '';
    if (x.currency !== ref.currency) return '';
    const d = x.amount - ref.amount;
    if (Math.abs(d) < 0.005) return '<span class="cmp-d" data-tone="same">same</span>';
    return `<span class="cmp-d" data-tone="${d < 0 ? 'good' : 'bad'}">${esc(money(Math.abs(d), x.currency))} ${d < 0 ? 'cheaper' : 'dearer'}</span>`;
  }
  const estTag = ' <abbr class="cmp-est" title="estimate">est.</abbr>';
  const naCell = (kind) =>
    `<span class="cmp-na">n/a</span><small>${esc(NOT_KIND[kind] ?? 'does not apply')}</small>`;

  /** A fact in plain words; its notes, status, source and date are in its "Show source" popover. */
  function factHtml(colKey, f, title, i) {
    const v = factValue(f);
    const est = f.status === 'estimated';
    return (
      `<span class="cmp-fact"><span class="cmp-fk">${esc(labelOf(f))}</span> ` +
      (v == null ? unknown() : `<b>${esc(plainValue(v))}</b>`) +
      (est ? estTag : '') +
      srcBtn(
        `${colKey}-f${i}-${f.key}`,
        `${title}: ${labelOf(f)}`,
        [v ?? 'unknown', f.note].filter(Boolean).join(' · '),
        factSources(f),
        f.derived ?? null,
      ) +
      `</span>`
    );
  }

  // ----- teams, regulated data, servers you run: License, Load, Facility, Evidence -----
  // License rows (seats × price) and load rows (peak streams → machines) stay separate: seats are
  // accounts, not people using it at the same moment. A cell that cannot apply says why.
  const RACK_ROUTES = new Set(['own_server', 'buy_or_colo']);
  const na = (why) => `<span class="cmp-na">n/a</span><small>${esc(why)}</small>`;
  /** Whether a column is servers someone runs (its load and facility apply). */
  const runsServers = (you, col) =>
    col.cand.kind === 'system' ||
    RACK_ROUTES.has(col.cand.route) ||
    (col.index < 0 && RACK_ROUTES.has(you.route) && col.cand.kind === 'local');
  /** A column's own load or facility, else your context's when the column is your choice. */
  const ownOr = (you, col, field) =>
    col.cand[field] ??
    (col.index < 0 ||
    col.cand.key === you.candidate?.key ||
    col.cand.key === you.shortlist?.[0]?.key
      ? (you[field] ?? null)
      : null);
  /** A column's outcome for one requirement: ✓ / ✗ / ? with its words and source, or null. */
  function reqOutcome(you, cand, req) {
    if (cand.meets) {
      const r = requirementRows(cand, [req])[0];
      return {
        ...r,
        sources: r.fact ? factSources(r.fact) : [],
        value: r.fact ? factValue(r.fact) : null,
      };
    }
    const ev = evidenceFor(cand, you);
    const met = ev?.met?.find((x) => x.req === req);
    if (met)
      return {
        ...OUTCOME.yes,
        outcome: 'yes',
        note: met.note ?? null,
        sources: evidenceSources(met),
        value: factValue(met),
      };
    const miss = ev?.missing?.find((x) => x.req === req);
    if (miss) {
      const o = OUTCOME[miss.outcome] ? miss.outcome : 'not_confirmed';
      return {
        ...OUTCOME[o],
        outcome: o,
        note: miss.why ?? null,
        sources: evidenceSources(miss),
        value: null,
      };
    }
    return null;
  }

  // ----- unit economics (wow4/5): cost per million output tokens, break-even against the cheapest
  // API at your use, and cash over 1, 3 and 5 years (offers.js economicsFor, via providers.js).
  // Unknowns stay named; nothing unknown is drawn or summed as $0.
  const reqText = (n) =>
    n >= 1e6
      ? `${Math.round(n / 1e5) / 10}M`
      : n >= 1e4
        ? `${Math.round(n / 1e3)}K`
        : n >= 1e3
          ? `${Math.round(n / 100) / 10}K`
          : `${Math.round(n)}`;
  const usd = (x) => money(x, 'USD');
  /** Who the fixed line is: owning (your machine, servers) or renting. */
  const fixedWord = (cand) => (cand.kind === 'rental' ? 'Renting' : 'Owning');
  /** The break-even in one sentence (the chart's text alternative and its visible caption). */
  function breakEvenWords(be, cand, refTitle) {
    const who = fixedWord(cand);
    const r = be.requestsPerDay;
    const cap = be.capacityRequestsPerDay;
    const parts = [
      `${who} beats ${refTitle} above about ${reqText(r)} requests a day`,
      be.within === false
        ? `but this option serves only about ${reqText(cap)} a day, so the API stays cheaper at every rate it can serve`
        : cap != null
          ? `it serves up to about ${reqText(cap)} a day`
          : null,
    ].filter(Boolean);
    let s = `${parts.join('; ')}.`;
    if (be.stated != null)
      s += ` At your ${reqText(be.stated)} a day, ${be.statedBeats ? who.toLowerCase() : 'the API'} is cheaper.`;
    if (be.partial) s += ` Not included: ${be.unknowns.map(unknownWord).join(', ')}.`;
    return s;
  }
  /**
   * Break-even mini chart: $ a month (y) against requests a day (x), the fixed cost of owning or
   * renting (solid, ending at what the option can serve) against the API (dashed), the crossing
   * marked, and your stated rate as a tick. Shapes and dash, never colour alone.
   */
  function breakEvenSvg(be, words) {
    const pts = be.series;
    const W = 232;
    const H = 118;
    const L = 40;
    const R = 10;
    const T = 10;
    const B = 24;
    const xMax = pts.at(-1).requestsPerDay || 1;
    const yMax =
      Math.max(...pts.map((p) => Math.max(p.api ?? 0, p.fixedHigh ?? p.fixed ?? 0))) * 1.1 || 1;
    const x = (q) => (L + (W - L - R) * (q / xMax)).toFixed(1);
    const y = (v) => (T + (H - T - B) * (1 - v / yMax)).toFixed(1);
    const path = (key) =>
      pts
        .filter((p) => p[key] != null)
        .map((p, i) => `${i ? 'L' : 'M'}${x(p.requestsPerDay)} ${y(p[key])}`)
        .join(' ');
    const fixed = pts.find((p) => p.fixed != null)?.fixed ?? null;
    const ranged = pts.filter((p) => p.fixedLow != null && p.fixed != null);
    const band = ranged.length
      ? `<path class="cmp-be-band" d="${ranged.map((p, i) => `${i ? 'L' : 'M'}${x(p.requestsPerDay)} ${y(p.fixedHigh)}`).join(' ')} ${[
          ...ranged,
        ]
          .reverse()
          .map((p) => `L${x(p.requestsPerDay)} ${y(p.fixedLow)}`)
          .join(' ')} Z"/>`
      : '';
    const cap = be.capacityRequestsPerDay;
    const capMark =
      cap != null && cap < xMax
        ? `<line class="cmp-be-cap" x1="${x(cap)}" x2="${x(cap)}" y1="${T}" y2="${H - B}"/>` +
          `<text class="cmp-be-t" x="${x(cap)}" y="${T - 2}" text-anchor="middle">capacity</text>`
        : '';
    const r = be.requestsPerDay;
    const cross =
      r != null && r <= xMax && fixed != null
        ? `<circle class="cmp-be-x" cx="${x(r)}" cy="${y(fixed)}" r="3.5"/>`
        : '';
    const you =
      be.stated != null && be.stated <= xMax
        ? `<path class="cmp-be-you" d="M${x(be.stated)} ${H - B} l-4 7 h8 z"/>` +
          `<text class="cmp-be-t" x="${x(be.stated)}" y="${H - 2}" text-anchor="middle">you</text>`
        : '';
    return (
      `<svg class="cmp-be" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`Break-even chart, monthly cost against requests a day. ${words}`)}" focusable="false">` +
      `<line class="cmp-be-axis" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/>` +
      `<line class="cmp-be-axis" x1="${L}" x2="${L}" y1="${T}" y2="${H - B}"/>` +
      `<text class="cmp-be-t" x="${L - 4}" y="${T + 4}" text-anchor="end">${esc(usd(yMax))}</text>` +
      `<text class="cmp-be-t" x="${L - 4}" y="${H - B}" text-anchor="end">$0</text>` +
      `<text class="cmp-be-t" x="${L}" y="${H - B + 11}" text-anchor="start">0</text>` +
      `<text class="cmp-be-t" x="${W - R}" y="${H - B + 11}" text-anchor="end">${esc(reqText(xMax))}/day</text>` +
      band +
      `<path class="cmp-be-api" d="${path('api')}"/>` +
      `<path class="cmp-be-own" d="${path('fixed')}"/>` +
      capMark +
      cross +
      you +
      `</svg>`
    );
  }
  function economicsSection(you, cols, row, keyOf) {
    // Options added from the lists carry no economics yet: worked out here the same way
    // providers.js does for the shortlist (same reference API, rental and tariff).
    const v = you.values ?? {};
    const ctx = {
      scenario: you.scenario ?? {},
      reference: you.routeTops?.model_api ?? null,
      rental: you.routeTops?.rented_gpu ?? null,
      rentalSessions: Number(v.peakConcurrency ?? 1),
      state: v.state ?? 'US',
      tariff: v.tariff ?? (v.org && v.org !== 'me' ? 'commercial' : 'residential'),
    };
    const econs = cols.map((col) => col.cand.economics ?? economicsFor(col.cand, ctx));
    if (!econs.some(Boolean)) return '';
    const notWorked = unknown('not worked out') + small('No cost figures for this option yet');
    const ref = econs.find((e) => e?.reference?.title)?.reference ?? null;
    const rows = [
      row(
        'permtok',
        'Cost per million tokens',
        'output tokens, at your use',
        (col, i) => {
          const e = econs[i];
          if (!e) return notWorked;
          const t = perMtokText(e.perMtok);
          if (t.na) return na(t.sub);
          return (
            `<span class="cmp-line">${t.unknown ? unknown(t.main) : fig(esc(t.main), esc(t.period ?? ''))}${t.estimate ? estTag : ''}` +
            srcBtn(
              `${keyOf(col)}-mtok`,
              `${col.cand.title}: cost per million output tokens`,
              [`${t.main}${t.period ?? ''}`, t.sub].filter(Boolean).join(' · '),
              (e.perMtok?.inputs ?? []).flatMap((f) =>
                f.source
                  ? [{ label: f.label, url: f.source, checked: f.checked, status: f.status }]
                  : [],
              ),
              t.estimate ? ESTIMATE : null,
            ) +
            `</span>` +
            small(esc(t.sub))
          );
        },
        true,
        'Unit economics',
      ),
      row(
        'breakeven',
        'Break-even with an API',
        ref?.title ? `against ${ref.title}, $ a month` : '$ a month against requests a day',
        (col, i) => {
          const e = econs[i];
          if (!e) return notWorked;
          const be = e.breakEven;
          if (!be) return na('pays per use: nothing fixed to win back');
          const refTitle = e.reference?.title ?? 'the cheapest API';
          if (be.requestsPerDay == null || !be.series?.length)
            return (
              unknown('unknown') +
              small(
                esc(
                  `Unknown: ${(be.unknowns ?? []).map(unknownWord).join(', ') || 'not worked out'}`,
                ),
              )
            );
          const words = breakEvenWords(be, col.cand, refTitle);
          return (
            `<figure class="cmp-be-fig">${breakEvenSvg(be, words)}` +
            `<figcaption class="cmp-be-key" aria-hidden="true"><span class="cmp-be-k-own">${esc(fixedWord(col.cand).toLowerCase())}</span><span class="cmp-be-k-api">API</span></figcaption></figure>` +
            small(esc(words))
          );
        },
      ),
      ...[1, 3, 5].map((n) =>
        row(
          `tco${n}`,
          `Cash over ${n} ${n === 1 ? 'year' : 'years'}`,
          'up front + every month',
          (col, i) => {
            const e = econs[i];
            if (!e) return notWorked;
            if (!e.tco) return na('no purchase or rental to add up');
            const t = tcoText(e.tco.years.find((y) => y.years === n));
            if (!t) return unknown();
            const line = (word, x) =>
              x.na
                ? ''
                : `<span class="cmp-tco-l"><span class="cmp-tco-k">${esc(word)}</span> ${x.unknown ? unknown(x.main) : `<b>${esc(x.main)}</b>`}${x.sub ? `<small>${esc(x.sub)}</small>` : ''}</span>`;
            return (
              `<span class="cmp-tco">` +
              line('Own', t.own) +
              line(e.tco.rental?.title ? `Rent (${e.tco.rental.title})` : 'Rent', t.rent) +
              line(e.reference?.title ? `API (${e.reference.title})` : 'API', t.api) +
              `</span>`
            );
          },
        ),
      ),
    ];
    return `<tbody aria-label="Unit economics">${rows.join('')}</tbody>`;
  }

  function phase3Sections(you, cols, row, keyOf) {
    const out = [];
    const section = (name, rows) =>
      rows.length ? `<tbody aria-label="${esc(name)}">${rows.join('')}</tbody>` : '';
    // License: seats × price a seat (team plans).
    const lic = cols.map((col) =>
      licenseText(col.cand.license, col.cand.monthlyCost?.currency ?? 'USD'),
    );
    if (lic.some(Boolean)) {
      const ref = lic.find((t) => t?.complete) ?? null;
      const noSeat = 'not a seat license';
      out.push(
        section('License', [
          row(
            'seats',
            'Seats',
            'accounts, not people at once',
            (col, i) => {
              if (!lic[i]) return na(noSeat);
              const rule = seatRuleText(col.cand.seatRules);
              return (
                `<span class="cmp-line"><b>${esc(lic[i].formula)}</b></span>` +
                small(
                  esc(rule ? `Plan allows ${rule.replace(/^./, (ch) => ch.toLowerCase())}` : ''),
                )
              );
            },
            true,
            'License',
          ),
          row('license', 'License', 'a month', (col, i) => {
            const t = lic[i];
            if (!t) return na(noSeat);
            return (
              `<span class="cmp-line">${t.unknown ? unknown(t.main) : fig(esc(t.main), esc(t.period))}${moneyDelta(t, ref)}` +
              srcBtn(
                `${keyOf(col)}-lic`,
                `${col.cand.title}: license`,
                [`${t.formula} = ${t.main}${t.period}`, t.sub].filter(Boolean).join(' · '),
                t.sources,
              ) +
              `</span>` +
              small(esc(t.sub))
            );
          }),
        ]),
      );
    }
    // Load: peak at once, at target and with one node down (load.js on N and N−1 replicas).
    // A service someone else runs (an app or API) still has your peak, but the vendor's capacity.
    const loads = cols.map((col) =>
      runsServers(you, col)
        ? ownOr(you, col, 'load')
        : you.load?.vendorRun && col.cand.kind !== 'local'
          ? you.load
          : null,
    );
    if (loads.some(Boolean)) {
      const LOAD =
        'Worked out here with load.js from your peak at once: an estimate, not a measurement.';
      const noLoad = (col) =>
        runsServers(you, col) ? unknown('not worked out') : na('no servers of yours to size');
      const loadCell = (field, words) => (col, i) => {
        const x = loads[i];
        if (!x) return noLoad(col);
        if (x.vendorRun)
          return unknown('vendor’s capacity') + small('Not published; the vendor runs it');
        const t = loadCaseText(x[field]);
        return (
          `<span class="cmp-line"><span class="cmp-status" data-tone="${t.tone}">${esc(t.verdict).replace(/ /g, '&nbsp;')}</span>` +
          srcBtn(
            `${keyOf(col)}-${field}`,
            `${col.cand.title}: ${words}`,
            [t.main, t.verdict, t.sub].filter(Boolean).join(' · '),
            [],
            LOAD,
          ) +
          `</span>` +
          small(esc([t.main, t.sub].filter(Boolean).join(' · ')))
        );
      };
      out.push(
        section('Load', [
          row(
            'peak',
            'Peak at once',
            'streams',
            (col, i) =>
              loads[i]
                ? loads[i].peakStreams != null
                  ? fig(esc(String(loads[i].peakStreams)))
                  : unknown('not stated')
                : noLoad(col),
            true,
            'Load',
          ),
          // Node rows only when some column is servers someone runs.
          ...(loads.some((x) => x && !x.vendorRun)
            ? [
                row('atTarget', 'At target', 'all nodes up', loadCell('atTarget', 'at target')),
                row(
                  'withNodeDown',
                  'With one node down',
                  'N−1 nodes',
                  loadCell('withNodeDown', 'with one node down'),
                ),
              ]
            : []),
        ]),
      );
    }
    // Facility: IT power × PUE × the tariff's price × hours; colocation as a market reference.
    const facs = cols.map((col) =>
      runsServers(you, col) ? facilityText(ownOr(you, col, 'facility')) : null,
    );
    if (facs.some(Boolean)) {
      const noFac = (col) =>
        runsServers(you, col) ? unknown('not worked out') : na('no facility of yours');
      const cell = (fn) => (col, i) => (facs[i] ? fn(facs[i], col) : noFac(col));
      out.push(
        section('Facility', [
          row(
            'power',
            'Power × PUE',
            'IT load × overhead',
            cell(
              (f, col) =>
                `<span class="cmp-line"><b>${esc(f.power)} × ${esc(f.pue)}</b>` +
                srcBtn(
                  `${keyOf(col)}-pue`,
                  `${col.cand.title}: PUE`,
                  `PUE ${f.pue}`,
                  f.pueSources,
                ) +
                `</span>` +
                small(
                  esc(f.pueUser ? 'PUE you set' : 'PUE: industry average assumption, editable'),
                ),
            ),
            true,
            'Facility',
          ),
          row(
            'tariff',
            'Electricity price',
            'tariff',
            cell(
              (f, col) =>
                `<span class="cmp-line"><b>${esc(f.rate)}</b>` +
                srcBtn(
                  `${keyOf(col)}-rate`,
                  `${col.cand.title}: electricity price`,
                  `${f.rate} · ${f.tariff}`,
                  f.rateSources,
                ) +
                `</span>` +
                small(esc(f.tariff)),
            ),
          ),
          row(
            'energy',
            'Energy',
            'a month',
            cell(
              (f, col) =>
                `<span class="cmp-line">${f.unknown ? unknown(f.main) : fig(esc(f.main), esc(f.period))}` +
                srcBtn(
                  `${keyOf(col)}-energy`,
                  `${col.cand.title}: energy a month`,
                  [f.formula, `${f.main}${f.period}`, f.sub].filter(Boolean).join(' · '),
                  f.sources,
                ) +
                `</span>` +
                small(esc([f.formula, f.sub].filter(Boolean).join(' · '))),
            ),
          ),
          row(
            'colo',
            'Colocation',
            '',
            cell(
              (f, col) =>
                `<span class="cmp-line"><span class="cmp-text">${esc(f.colo)}</span>` +
                (f.refSources.length
                  ? srcBtn(
                      `${keyOf(col)}-colo`,
                      `${col.cand.title}: colocation market reference`,
                      f.coloRef ?? '',
                      f.refSources,
                    )
                  : '') +
                `</span>` +
                small(esc(f.coloRef ?? '')),
            ),
          ),
        ]),
      );
    }
    // Evidence: per stated requirement, what each option's vendor states (never a verdict).
    const reqs = wantedRequirements(you);
    if (reqs.length) {
      const keys = reqs;
      const rows = keys.map((req, r) =>
        row(
          `req-${req}`,
          reqWord(req),
          '',
          (col) => {
            const o = reqOutcome(you, col.cand, req);
            if (!o)
              return runsServers(you, col)
                ? unknown('yours to set up') +
                    small('Servers you run: this control is your own configuration')
                : unknown('not assessed') + small('No evidence for this option');
            return (
              `<span class="cmp-line"><span class="cmp-status" data-tone="${o.tone}"><span aria-hidden="true">${o.icon}</span>&nbsp;${esc(o.word).replace(/ /g, '&nbsp;')}</span>` +
              srcBtn(
                `${keyOf(col)}-req-${req}`,
                `${col.cand.title}: ${reqWord(req)}`,
                [o.word, o.value, o.note].filter(Boolean).join(' · '),
                o.sources,
              ) +
              `</span>` +
              small(esc(o.note ?? ''))
            );
          },
          r === 0,
          'Evidence',
        ),
      );
      rows.push(
        row('evreq', 'Evidence request', 'printable, not an approval', (col) =>
          col.cand.kind === 'local' && !evidenceFor(col.cand, you)
            ? na('no vendor to ask')
            : `<button type="button" class="cmp-evreq" data-evreq="${col.index}">Decision and evidence request<span class="sr-only"> for ${esc(col.cand.title)} (printable)</span></button>`,
        ),
      );
      out.push(section('Evidence', rows));
    }
    return out.join('');
  }

  // ----- quality (quality.js): what the model scores, task by task -----
  // The index (Epoch's composite, the only single number), then 3–5 tasks: the independent score
  // first and the vendor's own beside it, labelled; then what this version's quantization costs,
  // from a general study (not this model) and from the publisher where it measured this model.
  /** The catalog id or API id whose quality a column shows, or why none applies. */
  function modelOf(you, col) {
    const kind = col.cand?.kind;
    if (col.c?.values?.model) return { id: col.c.values.model, own: true };
    if (kind === 'api') return { id: String(col.cand.id) };
    if (kind === 'plan') return { na: 'an app plan picks its own model' };
    // Endpoints, rentals and servers run your chosen open model.
    if (you.values?.model) return { id: you.values.model, own: true, yours: true };
    return { unknown: 'model not chosen yet' };
  }
  const catalogName = (id) => {
    const m = CATALOG.models.find((x) => x.id === id);
    return m ? `${m.l1} ${m.l2}` : null;
  };
  /** The version a column runs: a catalog artifact, an endpoint's stated precision, or null. */
  function versionOf(col) {
    if (col.c?.model && col.m?.r?.recipe)
      return (
        col.c.model.artifacts.find((a) => artifactKey(col.c.model, a) === col.m.r.recipe) ?? null
      );
    if (col.cand?.kind === 'endpoint') {
      const f = (col.cand.facts ?? []).find((x) => x.key === 'quantization');
      const v = f ? factValue(f) : null;
      return v ? String(v) : null;
    }
    return null;
  }
  const qSources = (s) =>
    [
      {
        label: s.sourceName,
        url: s.url,
        checked: s.checked,
        status: s.vendor ? 'vendor_states' : 'sourced',
        note: [
          s.label,
          s.setting !== s.effortWords ? `Setting: ${s.setting}` : null,
          s.votes != null
            ? `${s.votes.toLocaleString('en-US')} votes, published ${s.published}`
            : null,
          s.caveat,
          `Licence: ${s.licence}. Credit: ${s.credit}.`,
        ]
          .filter(Boolean)
          .join(' · '),
      },
      s.log
        ? {
            label: 'Run log',
            url: s.log,
            checked: s.checked,
            status: 'sourced',
            note: 'Epoch AI evaluation log',
          }
        : null,
      s.data ? { label: 'Data', url: s.data, checked: s.checked, status: 'sourced' } : null,
    ].filter(Boolean);
  const KIND_TAG = { preference: 'human preference', composite: 'index' };
  function qScore(s, key, title) {
    const tag = s.vendor
      ? '<span class="q-tag q-tag-v">vendor-reported</span>'
      : `<span class="q-tag">${esc(KIND_TAG[s.kind] ?? 'independent')}</span>`;
    const how = s.by === 'lmarena' ? s.ciText : (s.effortWords ?? (s.vendor ? s.setting : null));
    const value = [
      scoreLine(s),
      s.others.length
        ? `Also run at: ${s.others.map((o) => `${o.setting} ${o.text}`).join(', ')}`
        : null,
    ]
      .filter(Boolean)
      .join(' · ');
    return (
      `<div class="q-s${s.vendor ? ' q-vendor' : ''}">` +
      `<span class="cmp-line">${fig(esc(s.text), esc(s.unitWord))}` +
      srcBtn(key, title, value, qSources(s)) +
      `</span>` +
      small(`${tag} ${esc([s.name, how].filter(Boolean).join(' · '))}`) +
      `</div>`
    );
  }
  function quantCell(x, key, title) {
    const sources = [];
    if (x.study)
      sources.push({
        label: x.study.name,
        url: x.study.url,
        checked: x.checked,
        status: 'sourced',
        note: `${x.study.label}. Measured on ${x.study.model ?? 'other models'}, not this model. ${x.study.setting}. Licence: ${x.study.licence}.`,
      });
    if (x.url)
      sources.push({ label: 'Model card', url: x.url, checked: x.checked, status: 'sourced' });
    for (const g of x.measured?.groups ?? [])
      sources.push({
        label: `${g.publisher}: ${g.repo}`,
        url: g.url,
        checked: x.checked,
        status: 'vendor_states',
        note: `Publisher-measured${g.sameFile ? ', this file' : ', another build of this model'}: ${g.rows.map((r) => `${r.bench} ${r.points > 0 ? '+' : ''}${r.points}`).join('; ')}`,
      });
    if (x.link)
      sources.push({
        label: x.link.name,
        url: x.link.url,
        checked: x.checked,
        status: 'reference',
        note: x.link.words,
      });
    const words = [quantWords(x), measuredWords(x.measured)].filter(Boolean).join(' ');
    const btn = srcBtn(
      key,
      title,
      words,
      sources,
      x.kind === 'reference'
        ? 'Full precision is the baseline every study compares against.'
        : null,
    );
    const ladder =
      x.kind === 'ladder'
        ? `<ol class="q-ladder" aria-label="${esc(`${x.study.name}: ${x.study.words}`)}">` +
          x.steps
            // The importance-matrix steps only where this version is one of them.
            .filter((s) => s.current || x.family !== 'gguf' || s.imatrix == null)
            .map(
              (s) =>
                `<li${s.current ? ' aria-current="true"' : ''}>${esc(stepText(x.family, s))}${s.current ? '<span class="sr-only"> (this version)</span>' : ''}</li>`,
            )
            .join('') +
          `</ol>`
        : '';
    return (
      `<span class="cmp-line">${fig(esc(x.q))}` +
      (x.kind === 'unknown'
        ? unknown('not measured')
        : x.kind === 'ladder'
          ? `<span class="q-tag">general study</span>${estTag}`
          : '') +
      `${btn}</span>` +
      ladder +
      small(esc(quantWords(x))) +
      (x.measured
        ? small(`<span class="q-tag">publisher-measured</span> ${esc(measuredWords(x.measured))}`)
        : '') +
      (x.link
        ? small(
            `<a href="${esc(x.link.url)}" target="_blank" rel="noopener noreferrer">${esc(x.link.name)}<span class="sr-only"> (opens in a new tab)</span></a>: ${esc(x.link.words)}`,
          )
        : '')
    );
  }
  function qualitySection(you, cols) {
    const keyOf = (col) => `q${col.index}`;
    const titleOf = (col) => col.cand?.title ?? (col.m ? title(col.c, col.m).hw : 'Build');
    const models = cols.map((col) => modelOf(you, col));
    const quality = models.map((x) => (x.id ? qualityFor(x.id) : null));
    if (!quality.some(Boolean)) return '';
    const taskIds = QUALITY_TASKS.map((t) => t.id).filter((id) =>
      quality.some((q) => q?.tasks.some((t) => t.id === id)),
    );
    const tr = (key, label, unit, cells, first = false) =>
      `<tr data-row="q-${esc(key)}"${first ? ' class="cmp-first"' : ''}><th scope="row">` +
      (first ? '<span class="cmp-sec-name">Quality</span>' : '') +
      `<span class="cmp-label">${esc(label)}</span>${unit ? `<small>${esc(unit)}</small>` : ''}` +
      (first
        ? '<small class="q-credit">Data: Epoch AI, LMArena (CC-BY-4.0); vendors’ own cards</small>'
        : '') +
      `</th>` +
      cols
        .map((col, i) => `<td class="${col.index < 0 ? 'cmp-you' : ''}">${cells(col, i)}</td>`)
        .join('') +
      `</tr>`;
    const none = (i) => (models[i].na ? na(models[i].na) : unknown(models[i].unknown ?? 'unknown'));
    const eciRow = tr(
      'eci',
      'Capabilities index',
      ECI_CAPTION,
      (col, i) => {
        const q = quality[i];
        if (!q) return none(i);
        const name = models[i].own ? catalogName(q.modelId) : null;
        const who = name ? small(esc(`${models[i].yours ? 'Your model: ' : ''}${name}`)) : '';
        if (!q.eci)
          return (
            `<span class="cmp-line">${unknown(q.known ? 'not in the index' : 'no benchmark found')}</span>` +
            who +
            small(esc(q.gap ?? 'Epoch AI has not scored this model.'))
          );
        return (
          `<span class="cmp-line">${fig(esc(q.eci.text), 'ECI')}` +
          srcBtn(
            `${keyOf(col)}-eci`,
            `${titleOf(col)}: ${ECI_CAPTION}`,
            `${q.eci.text} ECI (${q.eci.ciText}); relative scale, higher is more capable`,
            qSources(q.eci),
          ) +
          `</span>` +
          small(`<span class="q-tag">index</span> ${esc(`${q.eci.ciText} · relative scale`)}`) +
          who +
          (q.gap ? small(esc(q.gap)) : '')
        );
      },
      true,
    );
    const taskRows = taskIds.map((id) => {
      const def = QUALITY_TASKS.find((t) => t.id === id);
      return tr(id, def.label, def.ask, (col, i) => {
        const q = quality[i];
        if (!q) return none(i);
        const t = q.all[id];
        const head = `${titleOf(col)}: ${def.label}`;
        if (!t.known)
          return (
            unknown('no benchmark found') +
            small(
              esc(
                def.independent.length
                  ? 'None in the independent or vendor sources checked'
                  : 'Only vendors publish this task; none found for this model',
              ),
            )
          );
        const ind = t.independent
          ? qScore(t.independent, `${keyOf(col)}-${id}-i`, head)
          : `<div class="q-s">${unknown(def.independent.length ? 'no independent benchmark' : 'vendor figures only')}</div>`;
        const ven = t.vendor
          ? qScore(t.vendor, `${keyOf(col)}-${id}-v`, `${head} (vendor-reported)`)
          : '';
        const also = t.also.length
          ? small(
              esc(
                `Also: ${t.also.map((s) => `${s.text}${s.unitWord ? ` ${s.unitWord}` : ''} ${s.name}`).join(', ')}`,
              ),
            )
          : '';
        return `<div class="q-pair">${ind}${ven}</div>${also}`;
      });
    });
    const quantRow = tr(
      'quant',
      'This version',
      'what its quantization costs in quality',
      (col, i) => {
        const v = versionOf(col);
        const x = v ? quantQualityFor(v, { modelId: models[i].id ?? null }) : null;
        if (x) return quantCell(x, `${keyOf(col)}-quant`, `${titleOf(col)}: quality of ${x.q}`);
        if (col.cand?.kind === 'plan') return na('an app plan picks its own model');
        if (col.cand?.kind === 'api')
          return (
            unknown('not published') +
            small('The vendor does not say at what precision it serves the model')
          );
        if (col.cand?.kind === 'endpoint')
          return unknown('not stated') + small('The provider does not state its precision');
        return unknown('version not chosen');
      },
    );
    return `<tbody aria-label="Quality">${eciRow}${taskRows.join('')}${quantRow}</tbody>`;
  }

  function renderCandidates(you, cols) {
    srcs = new Map();
    const n = cols.length;
    const keyOf = (col) => `c${col.index}`;
    const costs = cols.map((col) => {
      const t = costText(col.cand.monthlyCost, you.market);
      return { ...t, estimate: Boolean(col.cand.monthlyCost?.estimate) };
    });
    const ups = cols.map((col) => {
      const t = upfrontText(col.cand.upfront);
      return t.none ? { ...t, amount: 0, currency: null, complete: true, any: true } : t;
    });
    const refCost = costs.find((t) => t.complete && !t.estimate) ?? null;
    const refUpIndex = ups.findIndex((t) => t.complete);
    const refUp = ups[refUpIndex] ?? null;
    const upDelta = (t, i) => {
      if (!refUp || t === refUp || !t.complete || (t.any && refUp.any)) return '';
      // "Nothing to buy" compares with any currency; two prices need the same one, and must buy
      // the same kind of thing (a graphics card alone is not a whole computer: QA 26).
      if (!t.any && !refUp.any && t.currency !== refUp.currency) return '';
      if (
        !t.any &&
        !refUp.any &&
        !comparablePrice(cols[i].cand.upfront, cols[refUpIndex].cand.upfront)
      )
        return '';
      const cur = t.any ? refUp.currency : t.currency;
      return moneyDelta(
        { ...t, currency: cur, complete: true },
        { ...refUp, currency: cur, complete: true },
      );
    };
    const row = (key, label, unit, cells, first, secName) =>
      `<tr data-row="${esc(key)}"${first ? ' class="cmp-first"' : ''}><th scope="row">` +
      (first ? `<span class="cmp-sec-name">${esc(secName)}</span>` : '') +
      `<span class="cmp-label">${esc(label)}</span>${unit ? `<small>${esc(unit)}</small>` : ''}</th>` +
      cols
        .map((col, i) => `<td class="${col.index < 0 ? 'cmp-you' : ''}">${cells(col, i)}</td>`)
        .join('') +
      `</tr>`;
    const common = [
      row(
        'monthly',
        'Cost at this use',
        'a month',
        (col, i) => {
          const t = costs[i];
          const mc = col.cand.monthlyCost;
          // Your own machine without hours of use: electricity at 8 h and at 24 h a day, as the
          // builds table shows it (an estimate, never one figure).
          const band = t.unknown && mc?.band ? mc.band : null;
          const bandMain = band
            ? `${money(band.low, band.currency)}–${money(band.high, band.currency)}`
            : null;
          return (
            `<span class="cmp-line">${band ? fig(esc(bandMain), '/month') + estTag : t.unknown ? unknown(t.main) : fig(esc(t.main), esc(t.period ?? ''))}${t.estimate ? estTag : ''}${moneyDelta(t, refCost)}` +
            srcBtn(
              `${keyOf(col)}-cost`,
              `${col.cand.title}: cost at this use`,
              band
                ? `${bandMain}/month · electricity at full power, 8 h to 24 h a day`
                : [`${t.main}${t.period ?? ''}`, t.basis].filter(Boolean).join(' · '),
              costSources(mc),
              mc?.estimate || band ? ESTIMATE : null,
            ) +
            `</span>` +
            small(
              esc(
                band
                  ? `Electricity at full power (${money(band.hour, band.currency)}/h): 8 h a day to 24 h a day; your hours of use are not stated`
                  : [t.basis !== t.sub ? t.basis : '', t.sub].filter(Boolean).join(' · '),
              ),
            )
          );
        },
        true,
        'At your use',
      ),
      row('upfront', 'Upfront', 'to pay before you start', (col, i) => {
        const t = ups[i];
        return (
          `<span class="cmp-line">${t.unknown ? unknown(t.main) : fig(esc(t.main))}${upDelta(t, i)}` +
          (t.none
            ? ''
            : srcBtn(
                `${keyOf(col)}-up`,
                `${col.cand.title}: upfront`,
                [t.main, t.sub].filter(Boolean).join(' · '),
                costSources(col.cand.upfront),
              )) +
          `</span>` +
          small(esc(t.sub))
        );
      }),
      row('privacy', 'Where your data goes', '', (col) => {
        const p = col.cand.privacy;
        // The summary may already be made of these lines: then they are not repeated.
        const more = p?.summary ? privacyLines(p).join(' · ') : '';
        return (
          `<span class="cmp-line"><span class="cmp-text${p ? '' : ' cmp-u'}">${esc(privacyText(p, col.cand))}</span>` +
          srcBtn(
            `${keyOf(col)}-priv`,
            `${col.cand.title}: where your data goes`,
            [privacyText(p, col.cand), more].filter(Boolean).join(' · '),
            privacySources(p),
            p?.derived ?? null,
          ) +
          `</span>` +
          small(esc(more))
        );
      }),
      ...COMMON_FACT_ROWS.map(([key, label]) =>
        row(key, label, '', (col) => {
          const facts = (col.cand.facts ?? []).map((f, i) => [f, i]).filter(([f]) => f.row === key);
          return facts.length
            ? facts.map(([f, i]) => factHtml(keyOf(col), f, col.cand.title, i)).join('')
            : unknown('not stated') + small('No sourced figure for this option');
        }),
      ),
    ];
    // One section per kind present, with that kind's own facts; other columns: n/a.
    const kinds = KIND_ORDER.filter((k) => cols.some((col) => col.cand.kind === k));
    const sections = kinds
      .map((kind) => {
        const keys = [];
        for (const col of cols)
          if (col.cand.kind === kind)
            for (const f of col.cand.facts ?? [])
              if (!f.row && !keys.some((x) => x.key === f.key)) keys.push(f);
        if (!keys.length) return '';
        return (
          `<tbody aria-label="${esc(KIND_SECTION[kind])}">` +
          keys
            .map((proto, r) =>
              row(
                proto.key,
                labelOf(proto),
                '',
                (col) => {
                  if (col.cand.kind !== kind) return naCell(kind);
                  const i = (col.cand.facts ?? []).findIndex((f) => f.key === proto.key && !f.row);
                  return i < 0
                    ? unknown('not stated')
                    : factHtml(keyOf(col), col.cand.facts[i], col.cand.title, i);
                },
                r === 0,
                KIND_SECTION[kind],
              ),
            )
            .join('') +
          `</tbody>`
        );
      })
      .join('');
    table.style.setProperty('--cmp-n', String(n));
    table.innerHTML =
      `<caption class="sr-only">Options compared side by side at your use: ${esc(cols.map((c) => c.cand.title).join(', '))}. ` +
      `Each column is an option, each row a figure; n/a marks a row that does not apply to that kind of option.</caption>` +
      `<colgroup><col class="cmp-labels" />${'<col class="cmp-build" />'.repeat(n)}</colgroup>` +
      `<thead><tr><td class="cmp-corner"></td>${cols.map((col) => candHead(you, col)).join('')}</tr></thead>` +
      `<tbody aria-label="At your use">${common.join('')}</tbody>` +
      economicsSection(you, cols, row, keyOf) +
      qualitySection(you, cols) +
      phase3Sections(you, cols, row, keyOf) +
      sections +
      `<tbody aria-hidden="true"><tr class="cmp-end"><td></td>${cols.map(({ index }) => `<td class="${index < 0 ? 'cmp-you' : ''}"></td>`).join('')}</tr></tbody>`;
    $('.cmp-title').textContent = 'Compare options';
    const words = scenarioText(you.scenario, you.market);
    $('.cmp-sub').innerHTML = words ? `All at your use: <b>${esc(words)}</b>` : 'At your use';
  }

  function renderAddCandidates(you, cols, y) {
    const shown = new Set(cols.map((col) => col.cand.key));
    // Your own build is already your column: its route's option is not offered again.
    const ways = waysHtml(you, shown, { local: !y });
    addBox.innerHTML =
      `<span class="cmp-plus" aria-hidden="true">+</span>` +
      `<h3 id="cmp-add-${uid}">Add an option</h3>` +
      `<p class="cmp-spec">Every way to get the AI, at the same use.</p>` +
      (ways || '<p class="cmp-spec">Every option offered is in the comparison.</p>');
  }

  function update() {
    if (phase === 'closed' || phase === 'closing') return;
    const you = current();
    const y = measure(you);
    const cand = candidateMode();
    let cols;
    if (cand) {
      cols = candidateColumns(you, y);
      if (!cols.length) return close();
      sheetModule ?? loadSheet();
    } else {
      if (!y) return close();
      cols = [
        { c: you, m: y, index: -1 },
        ...entries
          .map((e, index) => {
            const c = build(e.actions);
            return { c, m: measure(c), index };
          })
          .filter((col) => col.m),
      ];
    }
    const focused = document.activeElement;
    const keep = table.contains(focused)
      ? (focused.closest('[data-card]')?.dataset.card ?? null)
      : null;
    const left = scroller.scrollLeft;
    if (cand) {
      renderCandidates(you, cols);
      renderAddCandidates(you, cols, y);
    } else {
      $('.cmp-title').textContent = 'Compare builds';
      renderTable(you, y, cols);
      renderAdd(you, new Set(cols.map((col) => col.c.values.hw)));
    }
    // Electricity matters only beside a machine; the bars' legend only to the builds table.
    const local = cols.some((col) => col.m);
    $('.cmp-elec').hidden = !local;
    $('.cmp-legend').hidden = cand;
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
  // Matches compare.css: from this width your column stays pinned beside the labels.
  const pinnedYou = matchMedia('(min-width: 900px)');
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
    // Wide screens pin your column beside them too (compare.css), so builds snap right of it: a
    // build snapped under it would show half-clipped (QA 27).
    const pinned = pinnedYou.matches ? ' + var(--cmp-col) + var(--cmp-gap)' : '';
    scroller.style.scrollPaddingLeft = `calc((var(--cmp-label) + 2 * var(--cmp-gap)${pinned}) * ${z})`;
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
  const underStyle = host.appendChild(document.createElement('style'));
  function syncPosition() {
    const { first, last, n } = visibleRange();
    $('.cmp-pos').textContent =
      first === last ? `${first + 1} of ${n}` : `${first + 1}–${last + 1} of ${n}`;
    const max = scroller.scrollWidth - scroller.clientWidth;
    host.dataset.moreRight = String(scroller.scrollLeft < max - 2);
    host.querySelector('[data-nav="-1"]').disabled = scroller.scrollLeft <= 2;
    host.querySelector('[data-nav="1"]').disabled = scroller.scrollLeft >= max - 2;
    // A build partly under the pinned labels (and your pinned column) is faded out, never shown
    // half-clipped beside them (QA 27).
    const view = scroller.getBoundingClientRect().left + padLeft() - 2;
    const under = [...table.querySelectorAll('thead th.cmp-col')]
      .map((th, i) => [th, i + 2])
      .filter(
        ([th]) => getComputedStyle(th).left === 'auto' && th.getBoundingClientRect().left < view,
      )
      .map(([, k]) => `.cmp-table tr > :nth-child(${k})`);
    underStyle.textContent = under.length
      ? `${under.join(',')}{clip-path:inset(0 100% 0 0);pointer-events:none}`
      : '';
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
      if (e.target.closest('select, .cmp-add-list, .cmp-add-more')) return;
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
    if (b.dataset.src) {
      const entry = srcs.get(b.dataset.src);
      if (entry) sourcePop().open(b, entry);
      return;
    }
    if (b.dataset.switch != null) {
      const e2 = entries[Number(b.dataset.switch)];
      if (e2.actions) return onSwitch(e2.actions);
      // A candidate of another route: the route changes first, or its slot action is not relevant.
      const you = current();
      const cand = findCand(you, e2);
      const route = cand?.route && cand.route !== you.route ? `set:route:${cand.route}` : null;
      return onSwitch([route, cand?.action].filter(Boolean));
    }
    if (b.dataset.sheet != null) {
      const you = current();
      const col = candidateColumns(you, measure(you)).find(
        (x) => String(x.index) === b.dataset.sheet,
      );
      if (!col) return;
      const run = (m) =>
        m.exportCandidate(col.cand, {
          format: 'print',
          routes: { market: you.market, scenario: you.scenario },
        });
      if (sheetModule) return run(sheetModule);
      return loadSheet().then((m) => m && run(m));
    }
    if (b.dataset.evreq != null) {
      const you = current();
      const col = candidateColumns(you, measure(you)).find(
        (x) => String(x.index) === b.dataset.evreq,
      );
      if (!col) return;
      const ev = evidenceFor(col.cand, you) ?? { met: [], missing: [], checklist: [] };
      const input = {
        candidate: col.cand,
        evidence: {
          ...ev,
          checklist: ev.checklist?.length ? ev.checklist : (you.evidence?.checklist ?? []),
        },
        routes: you,
      };
      // Open straight from the click when the module is loaded, so the print window may open.
      if (sheetModule) return sheetModule.exportEvidence(input);
      return loadSheet().then((m) => m?.exportEvidence(input));
    }
    if (b.dataset.addc) return addCandidate(b.dataset.addc);
    if (b.dataset.remove != null) {
      entries.splice(Number(b.dataset.remove), 1);
      update();
      return show(Number(b.dataset.remove) + 1);
    }
    if (b.dataset.ram != null) {
      // Your own column (index -1): the RAM is a choice for your build.
      if (Number(b.dataset.entry) < 0) return onCommit([`set:ram:${b.dataset.ram}`]);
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
    const you = current();
    // Nothing to compare yet: no build of yours and no option added.
    if (candidateMode() ? !candidateColumns(you, measure(you)).length : !measure(you)) return;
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
    showEntry(index);
  }

  /** Open the view with a shortlist option added (by its key), beside your build or choice. */
  function addCandidate(key) {
    const you = current();
    // Nothing of yours to stand beside it (no build, no choice): the whole shortlist side by side.
    const alone = !entries.some((e) => e.cand) && !you.candidate && !measure(you);
    const keys = alone ? (you.shortlist ?? []).map((x) => x.key) : [];
    for (const k of keys.includes(key) ? keys : [key])
      if (!entries.some((e) => e.cand === k))
        entries.push({ key: `cand:${k}`, cand: k, snap: null });
    showEntry(entries.findIndex((e) => e.cand === key));
  }

  /** Open (or refresh) the view and bring entry `index`'s column into view. */
  function showEntry(index) {
    const opening = phase === 'closed' || phase === 'closing';
    if (opening) open();
    else update();
    if (phase === 'closed' || phase === 'closing') return;
    // Opening keeps your column in view (the figure is flying into it); later additions scroll to
    // the new column once it exists.
    const at = () => columns().findIndex((el) => el.dataset.card === String(index));
    if (opening) show(Math.max(0, at()), { scroll: false });
    else requestAnimationFrame(() => show(Math.max(0, at())));
  }

  return {
    add,
    addCandidate,
    close,
    update,
    isOpen: () => phase === 'opening' || phase === 'open',
  };
}
