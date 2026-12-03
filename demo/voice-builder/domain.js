// Runtime for schema.json: turns the declarative slots into the objects the generic engine uses.
// Nothing here knows about models or hardware; that lives in catalog.json (facts), schema.json
// (decisions, conditions, layout) and phrasebook.json (words). providers.js computes the numbers.
import phrasebook from './phrasebook.json' with { type: 'json' };
import rawSchema from './schema.json' with { type: 'json' };
import { holds } from './expressions.js';
import { COLLECTIONS, deriveContext } from './providers.js';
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
 */
export const makeContext = (values, detail = 2, focus = 0, view = focus, talk = {}) =>
  deriveContext(values, detail, focus, view, talk);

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

function buildSlot(spec) {
  const slot = {
    id: spec.id,
    label: spec.label,
    topic: spec.topic ?? spec.label,
    summary: spec.summary !== false,
    plural: spec.plural ?? spec.label,
    autoSingle: Boolean(spec.autoSingle),
    priority: spec.priority ?? 0,
    icon: spec.icon,
    kind: spec.kind,
    static: Boolean(spec.static),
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
        return { value: a.value, describe: a.describe, resolve: hit?.value };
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
    derive: spec.derive ?? null,
    relevant: (c) => holds(spec.relevant, envOf(c)),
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
  /** The option for a value: a listed one, or for a number step any whole number in its range. */
  slot.option = (c, value) => {
    if (slot.kind !== 'choice') return undefined;
    const listed = slot.options(c).find((o) => String(o.value) === String(value));
    if (listed || !spec.range) return listed;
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

/** Right column when every open question is answered. */
export function completeView(c) {
  const spec = schema.views.complete;
  if (!holds(spec.when, envOf(c))) return [];
  const scope = { ...c, item: c.chosen };
  return renderSections(COMPLETE, spec.sections, c, { hl: () => false, act: () => '' }, scope);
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
  const spec = schema.views.complete;
  return holds(spec.when, envOf(c)) ? resolve(spec.say, { ...c, item: c.chosen }, envOf(c)) : '';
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
