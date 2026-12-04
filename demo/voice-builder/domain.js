// Runtime for schema.json: turns the declarative slots into the objects the generic engine uses.
// Nothing here knows about models or hardware; that lives in catalog.json (facts), schema.json
// (decisions, conditions, layout) and phrasebook.json (words). providers.js computes the numbers.
import phrasebook from './phrasebook.json' with { type: 'json' };
import rawSchema from './schema.json' with { type: 'json' };
import { holds } from './expressions.js';
import { splitKey } from './group.js';
import {
  COLLECTIONS,
  LEG_CLASSES,
  LEG_ROUTES,
  activeRoutes,
  deriveContext,
  legsOf,
  legsValue,
} from './providers.js';
import { CATEGORIES, ENTRIES, buildFacts, entryOf } from './knowledge.js';
import { createPhrasebook, get } from './template.js';

// Named conditions: "@needsPath" wherever a condition goes stands for schema.conditions.needsPath.
const NAMED = rawSchema.conditions ?? {};
function expandNamed(node) {
  if (typeof node === 'string') {
    const name = node.startsWith('@') ? node.slice(1) : null;
    return name && name !== 'about' && name in NAMED ? expandNamed(NAMED[name]) : node;
  }
  if (Array.isArray(node)) return node.map(expandNamed);
  if (node && typeof node === 'object')
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, expandNamed(v)]));
  return node;
}
const schema = expandNamed(rawSchema);

export const phrases = createPhrasebook(phrasebook);
export const PROMPTS = schema.prompts;
export const CONVERSATION = schema.conversation;
export const BUDGET = schema.budget;

/**
 * Context for the decided values (all members of the repeatable group, group.js): `focus` is the
 * member the conversation is about, `view` the member whose answers are the plain fields.
 * Answers to steps of another route are parked: kept in the values (a switch back restores them),
 * but nothing is derived from them while another route is active.
 */
export const makeContext = (values, detail = 2, focus = 0, view = focus, talk = {}) =>
  withWords(deriveContext(unparked(values), detail, focus, view, talk));

// Steps that only apply on some routes (`routes` in schema.json); a route not chosen yet keeps
// every step, so a conversation without a route behaves as before routes existed. A hybrid keeps
// the steps of its own and of every leg's route (activeRoutes).
const ROUTED = new Map(rawSchema.slots.filter((s) => s.routes).map((s) => [s.id, s.routes]));
export const inRouteOf = (id, routes) =>
  !routes.length || !ROUTED.has(id) || ROUTED.get(id).some((r) => routes.includes(r));
export { activeRoutes };

function unparked(values) {
  const routes = activeRoutes(values);
  if (!routes.length) return values;
  const out = {};
  for (const [key, v] of Object.entries(values))
    if (inRouteOf(splitKey(key).id, routes)) out[key] = v;
  return out;
}

// ---------- words for route candidates (providers.js computes numbers, never words) ----------
const TRAINING = (v) => {
  const s = String(v ?? '').toLowerCase();
  if (/^(off|no)\b/.test(s)) return 'off';
  if (/^(on|yes)\b/.test(s)) return 'on';
  if (/^user/.test(s)) return 'user_choice';
  return 'unknown';
};

// Money as published: cents kept ($19.99 stays $19.99), whole dollars without them.
const money = (v) =>
  `$${Number.isInteger(v) ? v.toLocaleString('en') : v < 1 ? v.toFixed(2) : (Math.round(v * 100) / 100).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Cost inputs the speaker can state (their own use); anything else is a fact nobody here knows.
const ASKABLE_COST = new Set(['requestsPerDay', 'inputTokens', 'outputTokens']);

function costWords(cost, scope) {
  const unknowns = (cost?.unknowns ?? []).map((u) =>
    phrases.has(`unknown.${u}`) ? phrases.say(`unknown.${u}`, {}) : u,
  );
  if (cost?.amount == null) {
    if ((cost?.unknowns ?? []).includes('market')) return phrases.say('cost.unknown_market', {});
    if (!unknowns.length) return phrases.say('cost.unknown', {});
    // "until I know" only for what the speaker can tell; an unpublished price is not (QA 68).
    const askable = cost.unknowns.every((u) => ASKABLE_COST.has(u));
    return phrases.say(askable ? 'cost.unknown_why' : 'cost.unknown_because', { unknowns });
  }
  // A usage bill that rounds to zero cents is small, not free; only a plan fee of 0 is free.
  if (cost.amount === 0)
    return phrases.say(cost.basisCode === 'plan' ? 'cost.free' : 'cost.under_cent', {});
  const key =
    cost.partial || unknowns.length
      ? 'cost.partial'
      : scope.seats > 1
        ? 'cost.seats'
        : 'cost.month';
  return phrases.say(key, { ...scope, amount: money(cost.amount), unknowns });
}

function privacyWords(x) {
  if (['rental', 'local', 'system'].includes(x.kind))
    return phrases.say(`privacy.${x.route === 'own_server' ? 'server' : x.kind}`, {});
  if (!x.privacy) return phrases.say('privacy.unknown', {});
  return phrases.say(`privacy.${x.kind}.${TRAINING(x.privacy.trainingDefault)}`, {});
}

/** Money paid once (a purchase): the total for its nodes, or why it is unknown (a quote). */
function upfrontWords(x) {
  const u = x.upfront;
  if (!u || x.kind !== 'system') return null;
  if (u.amount != null)
    return phrases.say('upfront.nodes', { amount: money(u.amount), nodes: x.nodes });
  if (!u.quote && u.unknowns?.includes('nodes') && !u.unknowns.includes('price'))
    return phrases.say('upfront.size_unknown', {});
  return phrases.say(u.quote ? 'upfront.quote' : 'upfront.unknown', {});
}

/**
 * A candidate's words. Cost, privacy and reason are rendered once (single-variant phrases, so no
 * seeded choice is used up); the load and the unresolved requirements follow the scenario.
 */
function worded(x, c) {
  if (!x) return x;
  x.loadText = x.load ? loadWords(x.load) : null;
  x.unresolvedText = x.unresolved?.length ? reqList(x.unresolved) : null;
  if (x.cost !== undefined) return x;
  x.cost = costWords(x.monthlyCost, { seats: x.perSeat ? c.scenario?.seats : null });
  // A record's own policy summary (an endpoint's terms) is kept as written.
  x.privacyText = x.privacy?.summary ?? privacyWords(x);
  if (x.privacy && !x.privacy.summary) x.privacy.summary = x.privacyText;
  x.subtitle = x.vendor && !x.title.startsWith(x.vendor) ? x.vendor : null;
  x.why = x.reasonText ?? phrases.say(`why.route.${x.reason}`, {});
  x.spoken = x.spokenTitle ?? x.title;
  x.upfrontText = upfrontWords(x);
  return x;
}

const reqList = (keys) => phrases.list(keys.map((k) => phrases.say(`req.label.${k}`, {})));

/**
 * The load row in words: a service someone else runs (its capacity is theirs), or nodes at
 * target beside one node down, each an estimate (or memory only), never a guarantee.
 */
function loadWords(load) {
  if (load.vendorRun) return phrases.say('load.vendor', { peak: load.peakStreams });
  const side = (r) =>
    phrases.say(
      `load.side.${
        r.nodes === 0
          ? 'none'
          : r.capacityStreams == null
            ? 'unknown_all'
            : r.fits === true
              ? 'fits'
              : r.fits === false
                ? 'short'
                : 'unknown'
      }`,
      { nodes: r.nodes, streams: r.capacityStreams?.toLocaleString('en'), peak: r.peakStreams },
    );
  return phrases.say(`load.${load.basis}`, {
    peak: load.peakStreams,
    target: side(load.atTarget),
    down: side(load.withNodeDown),
  });
}

/** The facility bill in words: power × PUE at the tariff, and colocation as a market reference. */
function facilityWords(f) {
  if (!f) return '';
  const parts = [
    f.monthly.amount != null
      ? phrases.say('facility.energy', {
          amount: money(f.monthly.amount),
          kw: f.itKw,
          pue: f.pue,
          tariff: phrases.say(`tariff.spoken.${f.tariff}`, {}),
          state: f.state,
        })
      : phrases.say('facility.energy_unknown', {}),
    f.coloReference
      ? phrases.say('facility.colo', {
          rate: f.coloReference.value,
          unit: f.coloReference.unit,
        })
      : '',
  ];
  return parts.filter(Boolean).join(' ');
}

const say1 = (key, scope = {}) => phrases.say(key, scope);

/** Sentences about the shortlist as a whole, for the questions and the screen (schema.json). */
function withWords(c) {
  for (const x of c.shortlist ?? []) worded(x, c);
  for (const x of c.notConfirmed ?? []) worded(x, c);
  for (const x of Object.values(c.routeTops ?? {})) worded(x, c);
  for (const x of c.havePlans ?? []) worded(x, c);
  for (const leg of c.legs ?? []) worded(leg.candidate, c);
  worded(c.candidate, c);
  const list = c.shortlist ?? [];
  const have = c.havePlans ?? [];
  const boundary = c.values?.dataBoundary;
  // Where the words go matters when the speaker said so, or the task is private notes.
  const privacyMatters =
    ['no_training', 'device_preferred'].includes(boundary) || c.values?.needs === 'private';
  const trains = list
    .filter((x) => TRAINING(x.privacy?.trainingDefault) === 'on')
    .map((x) => x.title);
  const unconfirmed = list
    .filter((x) => !['on', 'off'].includes(TRAINING(x.privacy?.trainingDefault)))
    .map((x) => x.title);
  const privacyLine =
    privacyMatters && list.length && c.route === 'assistant_app'
      ? [
          trains.length ? say1('shortlist.privacy.trains', { titles: trains }) : '',
          unconfirmed.length ? say1('shortlist.privacy.unconfirmed', { titles: unconfirmed }) : '',
          !trains.length && !unconfirmed.length ? say1('shortlist.privacy.none') : '',
          boundary === 'device_preferred' ? say1('shortlist.privacy.local_offer') : '',
        ]
          .filter(Boolean)
          .join(' ')
      : '';
  const checked = list.map((x) => x.monthlyCost?.sources?.[0]?.checked).find(Boolean) ?? null;
  const haveTotal =
    have.length && have.every((x) => x.monthlyCost?.amount != null)
      ? have.reduce((a, x) => a + x.monthlyCost.amount, 0)
      : null;
  // Unknowns every option shares (a rental's storage and egress) are said once, after the list;
  // each option then reads its known amount only ("about $1,460.50 a month").
  const unknownsOf = (x) => [...(x.monthlyCost?.unknowns ?? [])].sort().join('|');
  const shared =
    list.length > 1 &&
    list.every((x) => x.monthlyCost?.amount != null && x.monthlyCost.unknowns?.length) &&
    list.every((x) => unknownsOf(x) === unknownsOf(list[0]))
      ? list[0].monthlyCost.unknowns
      : null;
  for (const x of list)
    x.costShort = shared
      ? phrases.say('cost.about', { amount: money(x.monthlyCost.amount) })
      : x.cost;
  const need = list[0]?.facts?.find((f) => f.key === 'need');
  c.shortlistInfo = {
    count: list.length,
    titles: list.map((x) => x.title),
    allFree: list.length > 0 && list.every((x) => x.monthlyCost?.amount === 0),
    anyHave: list.some((x) => x.have),
    forNeed: c.need ? say1('shortlist.for', { need: c.need }) : '',
    privacyLine,
    marketLine: c.market?.unknown
      ? say1('shortlist.market.unknown')
      : checked
        ? say1('shortlist.market.us', { checked })
        : '',
    haveLine: have.length
      ? say1(haveTotal != null ? 'shortlist.have' : 'shortlist.have_unknown', {
          titles: have.map((x) => x.title),
          total: haveTotal != null ? money(haveTotal) : null,
        })
      : '',
    needGb: need?.value ?? null,
    // A rental's version and the GPU memory it leaves free on the tightest one listed (QA 31).
    needBits: need?.bits ?? null,
    minFreeGb: need
      ? Math.min(...list.map((x) => x.facts?.find((f) => f.key === 'need')?.freeGb ?? Infinity))
      : null,
    hours: c.scenario?.hoursPerMonth ?? null,
    checked,
    sharedUnknownsLine: shared
      ? say1('shortlist.shared_unknowns', {
          unknowns: shared.map((u) =>
            phrases.has(`unknown.${u}`) ? phrases.say(`unknown.${u}`, {}) : u,
          ),
        })
      : '',
    ...phase3Words(c),
  };
  return c;
}

/**
 * Sentences for teams, regulated data, servers and hybrids: what was left out and why, what is
 * listed apart as not confirmed, the evidence still missing (never a verdict), seats beside the
 * peak, the load at target beside one node down, the facility bill, and the legs of a hybrid.
 */
function phase3Words(c) {
  const excluded = (c.excluded ?? []).slice(0, 3);
  const apart = c.notConfirmed ?? [];
  const ev = c.evidence;
  const missing = [...new Set((ev?.missing ?? []).map((m) => m.req))];
  const unsigned = (ev?.missing ?? []).filter((m) => m.why === 'signature').map((m) => m.req);
  const open = missing.filter((k) => !unsigned.includes(k));
  const legs = c.legs ?? [];
  const total = c.hybridTotal;
  return {
    excludedLine: excluded.length
      ? say1('shortlist.excluded', {
          items: excluded.map((e) =>
            say1('shortlist.excluded_item', {
              title: e.title,
              why: e.why ?? (e.whyCode ? say1(`excluded.${e.whyCode}`) : say1('excluded.other')),
            }),
          ),
        })
      : '',
    notConfirmedLine: apart.length
      ? say1('shortlist.not_confirmed', {
          items: apart.map((x) =>
            x.unresolvedText
              ? say1('shortlist.not_confirmed_item', { title: x.title, what: x.unresolvedText })
              : x.title,
          ),
        })
      : '',
    // A rental states nothing about training: under the no-training rule none is confirmed.
    trainingLine:
      c.route === 'rented_gpu' && c.values?.dataBoundary === 'no_training'
        ? say1('shortlist.rental_training')
        : '',
    missingCount: missing.length,
    evidenceLine: ev
      ? [
          open.length ? say1('evidence.missing', { what: reqList(open) }) : '',
          unsigned.length ? say1('evidence.unsigned', { what: reqList(unsigned) }) : '',
          ev.checklist.length ? say1('evidence.checklist', { count: ev.checklist.length }) : '',
        ]
          .filter(Boolean)
          .join(' ')
      : '',
    licenseLine:
      c.license && c.load?.peakStreams != null
        ? say1('license.line', {
            seats: c.license.seats,
            peak: c.load.peakStreams,
            amount: c.license.monthly != null ? money(c.license.monthly) : null,
          })
        : '',
    loadLine: c.load && !c.load.vendorRun ? loadWords(c.load) : '',
    facilityLine: facilityWords(c.facility),
    legsLine: legs.length
      ? say1('legs.line', {
          items: legs.map((l) =>
            say1(l.share == null ? 'legs.item' : 'legs.item_share', {
              data: say1(`legclass.label.${l.dataClass}`),
              route: say1(`route.spoken.${l.route}`),
              share: l.share,
            }),
          ),
        })
      : '',
    totalLine: total
      ? total.amount == null
        ? say1('legs.total_unknown')
        : say1(total.partial ? 'legs.total_partial' : 'legs.total', {
            amount: money(total.amount),
            unknowns: legs
              .filter((l) => l.monthlyCost.amount == null)
              .map((l) => say1(`legclass.label.${l.dataClass}`)),
          })
      : '',
  };
}

const envOf = (c, scope = {}, changed, changedAny) => ({
  answers: c.values,
  context: c,
  item: scope.item,
  option: scope.option,
  changed,
  changedAny,
});

/**
 * Resolve a field spec: a template string, a literal, a list of { when, text } alternatives (first
 * that holds wins), or an object whose fields are resolved in turn ({ when } gates the whole object).
 * A template that is exactly one placeholder keeps the value's type ("{item.gb}" stays a number).
 */
export function resolve(spec, scope, env) {
  if (typeof spec === 'string') {
    const single = /^\{([^{}|@]+)\}$/.exec(spec);
    return single
      ? get(scope, single[1].trim())
      : phrases.render(spec, scope, { detail: scope.detail });
  }
  if (Array.isArray(spec)) {
    const hit = spec.find((alt) => alt.when === undefined || holds(alt.when, env));
    return hit ? resolve(hit.text, scope, env) : undefined;
  }
  if (spec && typeof spec === 'object') {
    if ('when' in spec && !holds(spec.when, env)) return undefined;
    const keys = Object.keys(spec).filter((k) => k !== 'when');
    if (keys.length === 1 && keys[0] === 'text') return resolve(spec.text, scope, env);
    return Object.fromEntries(keys.map((k) => [k, resolve(spec[k], scope, env)]));
  }
  return spec;
}

const OPTION_LITERALS = new Set(['transient', 'effect']);

function buildOptions(spec, c) {
  const sources = Array.isArray(spec.options) ? spec.options : spec.options ? [spec.options] : [];
  const out = [];
  for (const source of sources) {
    let items = source.list ?? COLLECTIONS[source.from](c);
    if (source.orderBy) {
      const desc = source.orderBy.startsWith('-');
      const key = source.orderBy.replace(/^-/, '');
      items = [...items].sort(
        (a, b) => String(a[key]).localeCompare(String(b[key])) * (desc ? -1 : 1),
      );
    }
    for (const item of items) {
      const fields = source.item ?? item;
      const scope = { ...c, item };
      const env = envOf(c, scope);
      if (source.where && !holds(source.where, env)) continue;
      const option = { item };
      for (const [k, v] of Object.entries(fields))
        option[k] = OPTION_LITERALS.has(k) ? v : resolve(v, scope, env);
      if (option.disabled === undefined) delete option.disabled;
      out.push(option);
    }
  }
  // Recommendation: the first rule (in schema order) that an enabled option satisfies picks it.
  for (const rule of spec.recommend ?? []) {
    const pick = out.find((o) => !o.disabled && holds(rule.when, envOf(c, { item: o.item })));
    if (!pick) continue;
    pick.recommended = true;
    pick.because = resolve(
      rule.because,
      { ...c, item: pick.item, option: pick },
      envOf(c, { item: pick.item }),
    );
    break;
  }
  return out;
}

function slotScope(slot, c, extra = {}) {
  const options = slot.kind === 'choice' ? slot.options(c) : [];
  const selected =
    options.find((o) => String(o.value) === String(c.values[slot.id])) ??
    (c.values[slot.id] != null ? slot.option(c, c.values[slot.id]) : undefined);
  return {
    ...c,
    options,
    // What can be said aloud as choices: only options that can actually be picked.
    optionsSpoken: options.filter((o) => !o.disabled).map((o) => o.spoken),
    optionLabels: options.filter((o) => !o.disabled).map((o) => o.label),
    selected,
    // The option a `recommend` rule picked, for words that name it ("Here's my pick: …").
    suggested: options.find((o) => o.recommended && !o.disabled),
    option: selected,
    item: selected?.item,
    ...extra,
  };
}

function renderItems(slot, sec, c, r, scope) {
  const items = [];
  let hidden = [];
  let more = [];
  (sec.items ?? []).forEach((spec, i) => {
    const item = resolve(spec, scope, envOf(c, scope));
    if (item) items.push({ key: `${slot.id}-${spec.key ?? i}`, ...item });
  });
  if (sec.from === 'options') {
    // One option as a drawn item: its fields from the section's spec, its action and highlight.
    const optionItem = (o) => {
      const s = { ...scope, item: o.item, option: o };
      const fields = resolve(sec.item, s, envOf(c, s));
      const hl = r.hl(slot.id, o.value);
      return {
        key: `${slot.id}-${o.value}`,
        action: r.act(slot.id, o.value),
        hl,
        solid: hl,
        ...fields,
        tip: sec.item.tip ? `${slot.id}:${o.value}` : undefined,
      };
    };
    let options = scope.options;
    if (sec.where)
      options = options.filter((o) => holds(sec.where, envOf(c, { item: o.item, option: o })));
    if (sec.limit && options.length > sec.limit) {
      // Highlighted, chosen or suggested options always stay on screen; the rest are named in a
      // note (and handed along as `more`, for a view that can unfold them).
      const keep = options.filter((o) => r.hl(slot.id, o.value) || o.recommended);
      const rest = options.filter((o) => !keep.includes(o));
      const shown = new Set([...keep, ...rest.slice(0, Math.max(0, sec.limit - keep.length))]);
      hidden = options.filter((o) => !shown.has(o));
      options = options.filter((o) => shown.has(o));
    }
    items.push(...options.map(optionItem));
    more = hidden.map(optionItem);
  }
  if (sec.each) {
    get(c, sec.each)
      .slice(0, sec.limit ?? Infinity)
      .forEach((each, i) => {
        const s = { ...scope, each };
        items.push({ key: `${slot.id}-${sec.each}-${i}`, ...resolve(sec.item, s, envOf(c, s)) });
      });
  }
  // Status is drawn as [tone, text].
  for (const it of [...items, ...more])
    if (it.status && !Array.isArray(it.status)) it.status = [it.status.tone, it.status.text];
  return { items, hidden, more };
}

export function renderSections(slot, specs, c, r, scope) {
  const out = [];
  specs.forEach((sec, i) => {
    if (sec.when !== undefined && !holds(sec.when, envOf(c, scope))) return;
    const key = `${slot.id}-${sec.type}-${i}`;
    if (sec.type === 'embed') out.push(...SLOT(sec.slot).render(c, { ...r, focused: false }));
    else if (sec.type === 'heading' || sec.type === 'text') {
      const text = resolve(sec.text, scope, envOf(c, scope));
      if (text) out.push({ type: sec.type, key, text, cls: sec.cls });
    } else if (sec.type === 'summary') {
      const lines = sec.lines
        .filter((l) => l.when === undefined || holds(l.when, envOf(c, scope)))
        .map((l) => [l.cls, resolve(l.text, scope, envOf(c, scope)), l.size])
        .filter((l) => l[1]);
      out.push({ type: 'summary', key, lines });
    } else {
      const { items, hidden, more } = renderItems(slot, sec, c, r, scope);
      out.push({ type: sec.type, key, w: sec.w, items, ...(more.length ? { more } : {}) });
      if (hidden.length && sec.more) {
        const s = { ...scope, count: hidden.length, hidden: hidden.map((o) => o.label) };
        out.push({ type: 'text', key: `${key}-more`, text: resolve(sec.more, s, envOf(c, s)) });
      }
    }
  });
  return out;
}

function facts(spec, c, value, slot) {
  const option = slot.option(c, value);
  const scope = { ...c, item: option?.item, option };
  const rows = [];
  for (const row of spec) {
    if (row.when !== undefined && !holds(row.when, envOf(c, scope))) continue;
    const each = row.each ? (get(scope, row.each) ?? []) : [undefined];
    for (const e of each) {
      const s = { ...scope, each: e };
      const env = envOf(c, s);
      const value = resolve(row.value, s, env);
      if (value == null || value === '') continue;
      rows.push([
        resolve(row.label, s, env),
        value,
        row.spoken ? resolve(row.spoken, s, env) : undefined,
      ]);
    }
  }
  return rows;
}

/**
 * A hybrid's legs as a finished answer, not an edit: two or three distinct routes, each with a
 * known data class; shares either all unset or all set and adding up to 100.
 */
function finalLegs(value) {
  const legs = legsOf(value);
  if (legs.length < 2 || legs.length > 3) return undefined;
  if (new Set(legs.map((l) => l.route)).size !== legs.length) return undefined;
  if (!legs.every((l) => LEG_ROUTES.includes(l.route) && LEG_CLASSES.includes(l.dataClass)))
    return undefined;
  const shares = legs.map((l) => l.share);
  const set = shares.filter((s) => s != null);
  if (set.length && (set.length !== legs.length || !set.every((s) => Number.isInteger(s) && s > 0)))
    return undefined;
  if (set.length && set.reduce((a, b) => a + b, 0) !== 100) return undefined;
  const canonical = legsValue(legs);
  return canonical === String(value) ? canonical : undefined;
}
const FINAL_VALUES = { legs: finalLegs };

function buildSlot(spec) {
  const slot = {
    id: spec.id,
    // A finished value of a step whose options are only edits of its current value: returns the
    // canonical value, or undefined when it is not a complete valid answer.
    finalValue: FINAL_VALUES[spec.id],
    label: spec.label,
    topic: spec.topic ?? spec.label,
    summary: spec.summary !== false,
    plural: spec.plural ?? spec.label,
    autoSingle: Boolean(spec.autoSingle),
    priority: spec.priority ?? 0,
    icon: spec.icon,
    kind: spec.kind,
    static: Boolean(spec.static),
    // Steps that apply only on some routes: `inRoute` is false while another route is chosen (its
    // answers are parked); `isStatic` asks a static step ahead of time only on its routes, and a
    // static condition ({ … }) narrows that further (the API usage numbers: only on code routes).
    inRoute: (c) => inRouteOf(spec.id, c.routes),
    isStatic: (c) =>
      Boolean(spec.static) &&
      inRouteOf(spec.id, c.routes) &&
      (spec.static === true || holds(spec.static, envOf(c))),
    // Several answers at once ("I pay for ChatGPT Plus and Claude Pro"), stored joined by commas.
    multi: Boolean(spec.multi),
    // Cap on options sent to Jev for this step (word overlap picks them, engine.js candidates).
    maxOptions: spec.maxOptions ?? null,
    // Typed questions about how the step was spoken of (schema `stance`: chosen / compared /
    // mentioned; `strength`: a must or a preference, with the value a preference softens to).
    stance: spec.stance ?? null,
    strength: spec.strength ?? null,
    // The same number heard by two steps: the step of the other route yields (seats vs users).
    twin: spec.twin ?? null,
    mentionSelects: Boolean(spec.mentionSelects),
    ack: spec.ack !== false,
    // A yes on this slot asks for a suggestion on the step at hand ("I don't know which one").
    requestsSuggestion: Boolean(spec.requestsSuggestion),
    // Choosing this step is evidence of the speaker's vocabulary (0 = everyday words … 4 = expert),
    // smoothed into the literacy like Jev's score: an everyday tile picked by click counts too.
    literacy: spec.literacy ?? null,
    jev: spec.jev,
    // A number step ({ min, max }): the listed options are what Jev chooses from; any whole number
    // in the range is a valid answer too (a stepper, or the exact number the speaker said).
    range: spec.range ?? null,
    // Steps that win when both are answered in the same utterance ("50 users" is a number of users,
    // not also a number of sessions at once).
    yieldsTo: spec.yieldsTo ?? [],
    // The value an unanswered step amounts to (no route = the own-computer path as before routes).
    unsetIs: spec.unsetIs ?? null,
    // Changing this step re-reads the finished build's summary (false for figures that only tune
    // the load, such as a number of users).
    summarize: spec.summarize !== false,
    // An alias resolves to an option by position ({ index }) or to the first option whose item
    // satisfies a condition ({ first }); unresolvable aliases resolve to undefined.
    aliases: (c) => [
      ...(spec.aliases ?? []).map((a) => {
        const options = slot.options(c);
        const hit =
          a.resolve.first !== undefined
            ? options.find((o) => !o.disabled && holds(a.resolve.first, envOf(c, { item: o.item })))
            : options[a.resolve.index];
        const say = a.say ? resolve(a.say, c, envOf(c)) : null;
        return { value: a.value, describe: a.describe, resolve: hit?.value, say };
      }),
      // "Use the suggested one": every step with suggestions understands it.
      ...(spec.recommend
        ? [
            {
              value: 'suggested',
              describe: PROMPTS.suggestedAlias,
              resolve: slot.options(c).find((o) => o.recommended && !o.disabled)?.value,
            },
          ]
        : []),
    ],
    // Machines a bare name ("a MacBook") stands for, said to be an assumed example (engine.js).
    assumedWhenBare: (spec.assumedWhenBare ?? []).map((x) => ({
      value: x.value,
      named: new RegExp(x.named, 'i'),
      unless: new RegExp(x.unless, 'i'),
      say: x.say,
    })),
    derive: spec.derive ?? null,
    // Which of the enabled options a preference matches it fills the step with: those meeting the
    // first `derive.prefer` condition any of them meets ("4-bit" names no file format), else all;
    // then the first in option order.
    derivePick: (c, options) => {
      for (const when of spec.derive?.prefer ?? []) {
        const hit = options.find((o) => holds(when, envOf(c, { item: o.item })));
        if (hit) return hit;
      }
      return options[0];
    },
    // An answer that belongs to another step's answer ({ slot, field }: a model to its family).
    // Changing that step drops an answer of this one that no longer belongs; choosing this step
    // directly makes that step follow it (engine.js applyTurn).
    belongsTo: spec.belongsTo ?? null,
    relevant: (c) => inRouteOf(spec.id, c.routes) && holds(spec.relevant, envOf(c)),
    // Still asked while unanswered, or until `openUntil` holds: an answer that does not settle the
    // step ("I only have a phone") is kept, and the step stays open.
    open: (c) =>
      c.values[spec.id] == null ||
      (spec.openUntil !== undefined && !holds(spec.openUntil, envOf(c))),
    required: (c) => holds(spec.required, envOf(c)),
    options: (c) => buildOptions(spec, c),
    question: (c) => resolve(spec.question, slotScope(slot, c), envOf(c, slotScope(slot, c))),
    // Said when a suggestion was asked for but no option qualifies yet.
    noSuggestion: (c) =>
      spec.noSuggestion
        ? resolve(spec.noSuggestion, slotScope(slot, c), envOf(c, slotScope(slot, c)))
        : null,
    onSet: () => (spec.onSet ?? []).map((x) => ({ type: 'set', slot: x.slot, value: x.value })),
    pill: (c) => {
      if (!spec.pill) return null;
      const scope = slotScope(slot, c);
      return resolve(spec.pill, scope, envOf(c, scope)) ?? null;
    },
    render: (c, r) => {
      const scope = slotScope(slot, c, {
        revisiting: r.focused ? phrases.say('word.revisiting') : '',
      });
      return renderSections(slot, spec.render ?? [], c, r, scope);
    },
  };
  if (spec.unsupported)
    slot.unsupported = {
      describe: spec.unsupported.describe,
      say: (c) => resolve(spec.unsupported.say, slotScope(slot, c), envOf(c)),
    };
  if (spec.spoken) slot.spoken = (c) => resolve(spec.spoken, c, envOf(c));
  if (spec.facts) slot.facts = (c, value) => facts(spec.facts, c, value, slot);
  if (spec.say)
    slot.say = (c, value) => {
      const option = slot.option(c, value);
      const scope = { ...c, item: option?.item, option };
      return resolve(spec.say, scope, envOf(c, scope));
    };
  /** Resolve an option's side effects ({ when, slot, value }) into actions. */
  slot.effects = (c, option) =>
    (option.effect ?? [])
      .filter((e) => e.when === undefined || holds(e.when, envOf(c, { item: option.item })))
      .map((e) => ({
        type: 'set',
        slot: e.slot,
        value: resolve(e.value, { ...c, item: option.item }, envOf(c)),
      }));
  /**
   * The option for a value: a listed one; for a number step any whole number in its range; for a
   * step with several answers, the listed options joined ("chatgpt-plus,claude-pro").
   */
  slot.option = (c, value) => {
    if (slot.kind !== 'choice') return undefined;
    const options = slot.options(c);
    const listed = options.find((o) => String(o.value) === String(value));
    if (listed) return listed;
    if (spec.multi && String(value).includes(',')) {
      const parts = String(value)
        .split(',')
        .map((v) => options.find((o) => String(o.value) === v));
      if (parts.some((p) => !p)) return undefined;
      return {
        value: String(value),
        label: phrases.list(parts.map((p) => p.label)),
        spoken: phrases.list(parts.map((p) => p.spoken)),
        parts,
        item: parts[0].item,
        effect: parts[0].effect,
      };
    }
    if (!spec.range) return undefined;
    const n = Number(value);
    if (!Number.isInteger(n) || n < spec.range.min || n > spec.range.max) return undefined;
    return buildOptions({ options: { ...spec.options, list: [{ n }] } }, c)[0];
  };
  return slot;
}

export const SLOTS = schema.slots.map(buildSlot);
export const SLOT = (id) => SLOTS.find((s) => s.id === id);

/** Left-column machine picture. */
export function machineView(c) {
  const spec = schema.views.machine;
  if (!holds(spec.when, envOf(c))) return null;
  const env = envOf(c);
  return {
    drawing: resolve(spec.drawing, c, env),
    lines: spec.lines
      .filter((l) => l.when === undefined || holds(l.when, env))
      .map((l) => resolve(l.text, c, env)),
    memFrac: resolve(spec.memFrac, c, env) ?? 0,
    memLabel: resolve(spec.memLabel, c, env),
  };
}

const COMPLETE = { id: 'complete' };

/**
 * The finished view: a hybrid's legs, a route's chosen candidate, or the local build. Steps embedded
 * in it (a tariff, a spare node) keep their own options, actions and highlights.
 */
const completeSpec = (c) =>
  c.route === 'hybrid' && schema.views.hybrid
    ? schema.views.hybrid
    : c.candidate && schema.views.route
      ? schema.views.route
      : schema.views.complete;

/** Right column when every open question is answered: the local build, or a route's choice. */
export function completeView(c) {
  const spec = completeSpec(c);
  if (!holds(spec.when, envOf(c))) return [];
  const scope = { ...c, item: c.candidate ?? c.chosen };
  const helpers = {
    hl: (slotId, value) => String(c.values[slotId]) === String(value),
    act: (slotId, value) => `set:${slotId}:${value}`,
  };
  return renderSections(COMPLETE, spec.sections, c, helpers, scope);
}

const MEMBERS = { id: 'members' };

/**
 * The members of the repeatable group (models on this machine), with the finished build
 * (`complete`) and whenever there are several. Empty when the view's condition does not hold.
 */
export function membersView(c, complete) {
  const spec = schema.views.members;
  if (!spec) return [];
  const cc = { ...c, complete };
  if (!holds(spec.when, envOf(cc))) return [];
  return renderSections(MEMBERS, spec.sections, cc, { hl: () => false, act: () => '' }, cc);
}

export function completeSay(c) {
  const spec = completeSpec(c);
  const scope = { ...c, item: c.candidate ?? c.chosen };
  return holds(spec.when, envOf(c)) ? resolve(spec.say, scope, envOf(c)) : '';
}

/**
 * Lines said once per conversation (`conversation.once`): the ids whose condition holds now and
 * that were not said yet (`told`).
 */
export function onceDue(c, told = []) {
  return (CONVERSATION.once ?? [])
    .filter((x) => !told.includes(x.id) && holds(x.when, envOf(c)))
    .map((x) => x.id);
}

export const onceSay = (id, c) =>
  resolve(CONVERSATION.once.find((x) => x.id === id).say, c, envOf(c));

/**
 * What changed in the build, said out loud after a turn. `changed`: steps of the model in view
 * (and shared steps); `changedAny`: steps changed for any model on the machine.
 */
export function consequences(c, changed, changedAny = changed) {
  const env = envOf(c, {}, changed, changedAny);
  return schema.consequences
    .filter((x) => holds(x.when, env))
    .map((x) => resolve(x.say, c, env))
    .filter(Boolean);
}

// ---------- explanations (knowledge.json, numbers from knowledge.js) ----------
// A concept is said at the speaker's detail level and followed by what it means for the build in
// view: the entry's `context` kinds pick phrasebook `explain.ctx.*` lines over the build's own
// numbers (knowledge.js buildFacts) and its options (chosen, suggested, ruled out). Kinds that need
// a build say so once when there is none yet; nothing is guessed.
const BUILD_KINDS = new Set(['speed', 'depth', 'faster', 'memory', 'estimate', 'kvcache']);
const sayIn = (c, key, scope = {}) => phrases.say(key, { ...c, ...scope }, { detail: c.detail });
const optionIn = (slot, c, value) =>
  value == null ? null : (slot.options(c).find((o) => String(o.value) === String(value)) ?? null);
const nameOf = (o) => o.spoken ?? o.label;

/** The option a concept names, in this build: chosen, suggested, ruled out, or beside another. */
function optionLines(slot, c, value) {
  if (!slot || !slot.inRoute(c) || !slot.relevant(c) || slot.kind !== 'choice') return [];
  const o = optionIn(slot, c, value);
  if (!o) return [];
  const current = optionIn(slot, c, c.values[slot.id]);
  const suggested = slot.options(c).find((x) => x.recommended && !x.disabled) ?? null;
  const s = { name: nameOf(o), label: slot.label, because: o.because };
  const same = (x) => x && String(x.value) === String(o.value);
  if (same(current))
    return [
      sayIn(
        c,
        same(suggested) ? 'explain.ctx.option.chosen_suggested' : 'explain.ctx.option.chosen',
        s,
      ),
    ];
  if (o.disabled) return [sayIn(c, 'explain.ctx.option.ruled_out', { ...s, reason: o.disabled })];
  if (current) return [sayIn(c, 'explain.ctx.option.instead', { ...s, current: nameOf(current) })];
  if (same(suggested)) return [sayIn(c, 'explain.ctx.option.suggested', s)];
  if (suggested)
    return [
      sayIn(c, 'explain.ctx.option.other', {
        ...s,
        suggested: nameOf(suggested),
        because: suggested.because,
      }),
    ];
  return [sayIn(c, 'explain.ctx.option.available', s)];
}

/** The step a concept explains: what the build has there, or what is suggested for it. */
function stepLines(slot, c) {
  if (!slot || !slot.inRoute(c) || !slot.relevant(c) || slot.kind !== 'choice') return [];
  const current = optionIn(slot, c, c.values[slot.id]);
  if (current)
    return [sayIn(c, 'explain.ctx.step.chosen', { label: slot.label, name: nameOf(current) })];
  const suggested = slot.options(c).find((x) => x.recommended && !x.disabled);
  return suggested
    ? [
        sayIn(c, 'explain.ctx.step.suggested', {
          label: slot.label,
          name: nameOf(suggested),
          because: suggested.because,
        }),
      ]
    : [];
}

/**
 * What would make the build faster (an entry's `levers`): a fact that holds (`fact`, optionally
 * `below` another times `factor`), or the first / fastest option of a step whose `field` beats
 * the current speed by `gain`.
 */
function leverItems(levers, c, scope) {
  const tps = scope.f?.tps;
  const items = [];
  for (const l of levers ?? []) {
    if (l.fact) {
      const v = get(scope, l.fact);
      if (!v) continue;
      if (l.below && !(v < (l.factor ?? 1) * (get(scope, l.below) ?? -Infinity))) continue;
      items.push(sayIn(c, l.say, scope));
    } else if (l.slot && tps) {
      const slot = SLOT(l.slot);
      if (!slot?.relevant(c) && !slot?.isStatic(c)) continue;
      const better = slot
        .options(c)
        .filter((o) => !o.disabled && String(o.value) !== String(c.values[slot.id]))
        .map((o) => ({ o, v: get(o.item ?? {}, l.field) }))
        .filter((x) => typeof x.v === 'number' && x.v >= l.gain * tps);
      const pick = l.pick === 'max' ? better.sort((a, b) => b.v - a.v)[0] : better[0];
      if (pick) items.push(sayIn(c, l.say, { ...scope, name: nameOf(pick.o), tps: pick.v }));
    }
  }
  return items;
}

function contextLines(entry, c, { step } = {}) {
  const f = buildFacts(c);
  const scope = {
    f,
    item: c.chosen,
    ctxK: Math.round(c.opts.contextTokens / 1024),
    maxK: c.model?.contextMax ? Math.round(c.model.contextMax / 1024) : null,
  };
  const say = (key, extra = {}) => sayIn(c, key, { ...scope, ...extra });
  const out = [];
  for (const kind of entry.context ?? []) {
    const n = out.length;
    if (kind === 'option' && entry.option)
      out.push(...optionLines(SLOT(entry.option.slot), c, entry.option.value));
    else if (kind === 'step') out.push(...stepLines(SLOT(entry.step ?? step), c));
    else if (kind === 'speed' && f?.tps) {
      out.push(say('explain.ctx.speed'));
      if (f.bound && phrases.has(`explain.ctx.bound.${f.bound}`))
        out.push(say(`explain.ctx.bound.${f.bound}`));
    } else if (kind === 'depth' && f?.tps && f.tpsFull) {
      out.push(say('explain.ctx.depth'));
      if (f.kvTip?.full) out.push(say('explain.ctx.depth_kv'));
    } else if (kind === 'faster' && f?.tps) {
      const items = leverItems(entry.levers, c, { ...c, ...scope });
      out.push(
        items.length ? say('explain.ctx.faster', { items }) : say('explain.ctx.faster_none'),
      );
    } else if (kind === 'memory' && f?.usedGb) {
      out.push(say('explain.ctx.memory'));
      if (c.chosen?.offloaded) out.push(say('explain.ctx.memory_ram'));
    } else if (kind === 'moe' && c.model) {
      const m = c.model;
      if (m.experts !== undefined && m.activeParamsB)
        out.push(
          say(
            m.experts?.total && m.experts?.active
              ? 'explain.ctx.moe'
              : 'explain.ctx.moe_counts_unknown',
          ),
        );
      else if (m.paramsSpoken) out.push(say('explain.ctx.dense'));
    } else if (kind === 'context' && c.model && scope.maxK) {
      out.push(say('explain.ctx.context'));
      if (f?.kvPerSessionGb) out.push(say('explain.ctx.context_kv'));
    } else if (kind === 'kvcache' && f) {
      if (f.kvTip?.gb) out.push(say('explain.ctx.kvcache.tip'));
      else if (f.kvGb) out.push(say('explain.ctx.kvcache.size'));
    } else if (kind === 'quant' && c.chosen) out.push(say('explain.ctx.quant'));
    else if (kind === 'offload' && c.chosen)
      out.push(say(c.chosen.offloaded ? 'explain.ctx.offload' : 'explain.ctx.offload_none'));
    else if (kind === 'estimate' && f?.tps && f.efficiencyPct != null)
      out.push(say('explain.ctx.estimate'));
    else if (kind === 'speculative' && f?.speculative) {
      const s = f.speculative;
      if (s.speedup != null) out.push(say('explain.ctx.spec.measured'));
      else if (s.supported) out.push(say('explain.ctx.spec.supported'));
      else if (s.mtpLayers || s.drafts) out.push(say('explain.ctx.spec.model'));
    }
    if (
      out.length === n &&
      BUILD_KINDS.has(kind) &&
      !f &&
      !out.includes(say('explain.ctx.needs_build'))
    )
      out.push(say('explain.ctx.needs_build'));
  }
  return out.filter(Boolean);
}

/** Text of a concept at a detail level: plain first, then more, then the specifics. */
const levelTexts = (e, detail) =>
  detail <= 1 ? [e.short] : detail === 2 ? [e.short, e.detail] : [e.detail, e.technical];

/**
 * The Explain panel for a concept (null id: the index of every concept by category), with the
 * build's own lines, related concepts and sources. `step` is the step on screen ("why this one?").
 */
export function explainView(id, c, { step = null } = {}) {
  const detail = c.detail;
  const e = id ? entryOf(id) : null;
  const ui = (key, scope = {}) => phrases.say(`ui.explain.${key}`, scope);
  const labels = {
    heading: e ? ui('term', { title: e.title }) : ui('heading'),
    simpler: ui('simpler'),
    more: ui('more'),
    close: phrases.say('ui.close'),
    level: ui('level', { level: detail }),
    yourBuild: ui('your_build'),
    related: ui('related'),
    sources: ui('sources'),
    index: ui('index'),
  };
  if (!e)
    return {
      id: null,
      detail,
      labels,
      index: Object.entries(CATEGORIES).map(([key, label]) => ({
        key,
        label,
        items: ENTRIES.filter((x) => x.category === key).map((x) => ({ id: x.id, title: x.title })),
      })),
    };
  return {
    id: e.id,
    title: e.title,
    category: CATEGORIES[e.category] ?? '',
    detail,
    labels,
    texts: levelTexts(e, detail),
    build: contextLines(e, c, { step }),
    related: (e.related ?? [])
      .map(entryOf)
      .filter(Boolean)
      .map((x) => ({ id: x.id, title: x.title })),
    sources: e.sources.map((s) => ({ ...s, checkedText: ui('checked', s) })),
  };
}

/**
 * A concept said aloud: plain at detail 1–2, more at 3, the specifics from 4, then what it means
 * for this build. Asked as "why …?" the build's own reason comes first.
 */
export function explainSay(id, c, { why = false, step = null } = {}) {
  const e = entryOf(id);
  if (!e) return '';
  const text = c.detail <= 2 ? e.short : c.detail === 3 ? e.detail : e.technical;
  const lines = contextLines(e, c, { step });
  return (why && lines.length ? [...lines, text] : [text, ...lines]).join(' ');
}

/** A prompt template from schema.json, filled in. */
export const prompt = (template, scope = {}) => phrases.render(template, scope);

/** Words the speech recognizer should expect, taken from option fields named in schema.hearing. */
export function hearingTerms() {
  const c = makeContext({});
  return (schema.hearing?.keyterms ?? []).flatMap(({ slot, fields }) =>
    SLOT(slot)
      .options(c)
      .flatMap((o) => fields.map((f) => get(o, f)))
      .filter(Boolean),
  );
}
