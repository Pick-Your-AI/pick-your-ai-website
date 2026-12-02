// Generic conversation engine over the declarative schema (schema.json via domain.js). Pure
// functions, no DOM, so the browser app and the offline evaluator (eval.mjs) run the same logic.
// No user-facing words live here: every sentence comes from phrasebook.json.
//
//   state ──viewModel──▶ screen        (which open questions fit on screen, re-planned every turn)
//   state ──jevRequest─▶ Jev questions (one per slot + conversation intents, generated from the schema)
//   answers ──resolveAnswers──▶ actions ──applyTurn──▶ state' + events ──narrate──▶ spoken reply
import {
  BUDGET,
  CONVERSATION,
  PROMPTS,
  SLOT,
  SLOTS,
  completeSay,
  completeView,
  consequences,
  machineView,
  makeContext,
  phrases,
  prompt,
} from './domain.js';
import { RIGHT_BOTTOM, RIGHT_TOP, sectionHeight } from './metrics.js';

// take: apply a slot answer; asked: same, for the step whose question is on screen (the speaker is
// most likely answering it, e.g. a bare "Best quality."); hint: highlight only; yes: yes/no intents.
export const THRESHOLDS = {
  final: { take: 0.6, asked: 0.45, hint: 0.35, yes: 0.7, member: 0.15 },
  partial: { take: 0.8, asked: 0.7, hint: 0.5, yes: 0.85 },
};

export const initialState = () => ({
  values: {}, // slot id → value
  past: [], // earlier values, for undo
  focus: null, // slot the user asked to revisit
  inspect: null, // { slot, value } for "tell me more"
  compare: null, // { slot, values } for side-by-side
  hints: {}, // tentative highlights: slot id → value
  literacy: 1, // smoothed Jev score 0..4
  detailOverride: null, // set when the user asks for more or less detail
  offTopic: 0, // consecutive off-topic turns (conversation leeway)
  notes: [], // things the speaker said that no slot captures
});

export const detailOf = (state) =>
  state.detailOverride ?? Math.max(1, Math.min(5, Math.round(state.literacy) + 1));
export const context = (state) => makeContext(state.values, detailOf(state));

const keyOf = (slotId, value) => `${slotId}_${String(value)}`.replace(/[^A-Za-z0-9_]/g, '_');

export function optionsOf(slot, c) {
  if (slot.kind === 'boolean') {
    const spoken = slot.spoken?.(c) ?? slot.label;
    return [
      { value: true, label: 'yes', spoken },
      { value: false, label: 'no', spoken },
    ];
  }
  return slot.options(c);
}

const findOption = (slot, c, value) =>
  optionsOf(slot, c).find((o) => String(o.value) === String(value));

export function frontier(c) {
  return SLOTS.filter((s) => s.relevant(c) && s.required(c) && c.values[s.id] == null);
}

// ---------- screen planning ----------
function renderHelpers(state, focused) {
  return {
    focused,
    act: (slotId, value) => `set:${slotId}:${value}`,
    hl: (slotId, value) =>
      String(state.values[slotId]) === String(value) ||
      String(state.hints[slotId]) === String(value),
  };
}

function factsTable(c, slot, values) {
  const options = values.map((v) => findOption(slot, c, v));
  const cols = options.map((o, i) => o?.label ?? String(values[i]));
  const facts = values.map((v) => slot.facts(c, v));
  const labels = [...new Set(facts.flatMap((f) => f.map((r) => r[0])))];
  const cell = (f, l, i) => f.find((r) => r[0] === l)?.[i];
  return {
    cols,
    names: options.map((o, i) => o?.spoken ?? cols[i]),
    rows: labels.map((l) => [l, ...facts.map((f) => cell(f, l, 1) ?? '—')]),
    spoken: labels.map((l) => [l, ...facts.map((f) => cell(f, l, 2))]),
  };
}

export function viewModel(state) {
  const c = context(state);
  const left = [];
  for (const slot of SLOTS) {
    if (c.values[slot.id] == null || c.values[slot.id] === false || !slot.relevant(c)) continue;
    const pill = slot.pill(c);
    if (pill) left.push({ key: slot.id, ...pill, action: `clear:${slot.id}` });
  }

  const sections = [];
  const displayed = [];
  let used = 0;
  const budget = RIGHT_BOTTOM - RIGHT_TOP;
  const push = (secs) => {
    sections.push(...secs);
    used += secs.reduce((h, s) => h + sectionHeight(s), 0);
  };

  if (state.inspect) {
    const slot = SLOT(state.inspect.slot);
    const opt = findOption(slot, c, state.inspect.value);
    const rows = slot.facts(c, state.inspect.value).slice(0, 7);
    push([
      {
        type: 'summary',
        key: `inspect-${state.inspect.slot}-${state.inspect.value}`,
        lines: [
          ['t b', opt?.label ?? String(state.inspect.value), 16],
          ...rows.map(([k, v]) => ['t', `${k}: ${v}`, 12]),
        ],
      },
      {
        type: 'chips',
        items: [
          {
            key: 'i-pick',
            label: `Pick ${opt?.label ?? 'it'}`,
            action: `set:${slot.id}:${state.inspect.value}`,
            w: 220,
            solid: true,
          },
          { key: 'i-close', label: 'Close', action: 'close', w: 90 },
        ],
      },
    ]);
  }
  if (state.compare) {
    const slot = SLOT(state.compare.slot);
    const table = factsTable(c, slot, state.compare.values);
    push([
      {
        type: 'table',
        key: `compare-${state.compare.values.join('-')}`,
        cols: table.cols,
        rows: table.rows,
      },
      {
        type: 'chips',
        items: [
          ...state.compare.values.map((v, i) => ({
            key: `cmp-pick-${v}`,
            label: `Pick ${table.cols[i]}`,
            action: `set:${slot.id}:${v}`,
            w: 170,
          })),
          { key: 'cmp-close', label: 'Close', action: 'close', w: 90 },
        ],
      },
    ]);
  }

  const open = frontier(c);
  const order = [...new Set([state.focus, ...open.map((s) => s.id)].filter(Boolean))];
  for (const id of order) {
    const slot = SLOT(id);
    if (!slot.relevant(c)) continue;
    const secs = slot.render(c, renderHelpers(state, id === state.focus));
    if (!secs.length) continue;
    const h = secs.reduce((acc, s) => acc + sectionHeight(s), 0);
    if (displayed.length && used + h > budget) break;
    if (!displayed.length && used + h > budget && (state.inspect || state.compare)) break;
    push(secs);
    displayed.push(id);
  }
  if (!open.length && !state.focus && !state.inspect && !state.compare) push(completeView(c));

  return {
    detail: detailOf(state),
    left,
    machine: machineView(c),
    sections,
    displayed,
    complete: !open.length,
  };
}

/**
 * Options the speaker can refer to right now: those of the displayed slots, plus every option of a
 * decided slot (so "compare it with the 8-bit" works after the 4-bit was chosen).
 */
export function visibleOptions(state, vm) {
  const c = context(state);
  const out = [];
  const seen = new Set();
  const add = (slot, o) => {
    const k = keyOf(slot.id, o.value);
    if (seen.has(k) || !slot.facts) return;
    seen.add(k);
    out.push({
      slot: slot.id,
      value: o.value,
      label: o.label,
      key: k,
      text: o.describe ? `${o.label} (${o.describe})` : o.label,
    });
  };
  const onScreen = [...vm.displayed, state.inspect?.slot, state.compare?.slot].filter(Boolean);
  for (const id of onScreen) for (const o of optionsOf(SLOT(id), c)) add(SLOT(id), o);
  for (const slot of SLOTS) {
    if (c.values[slot.id] == null || !slot.relevant(c)) continue;
    for (const o of optionsOf(slot, c)) add(slot, o);
  }
  return out;
}

// ---------- Jev questions ----------
const choice = (instructions, criteria) => ({ type: 'choice', instructions, criteria });
const noul = (instructions) => ({ type: 'noul', instructions });
const SCOPE =
  ' Judge only speaker_said; options_on_screen and already_decided explain references such as "that one".';
const DECIDES =
  ' Count it only when the speaker decides on it; asking about an option or comparing options is not deciding.';

export function jevRequest(state, text, vm) {
  const c = context(state);
  const visible = visibleOptions(state, vm);
  const questions = {};
  const keys = {}; // question → { criterion key → value }
  const P = PROMPTS;

  for (const slot of SLOTS) {
    const name = `slot_${slot.id}`;
    if (only && !only.has(slot.id)) continue;
    // Static slots (options independent of other answers) are asked every turn, so the speaker can
    // answer them in any order; the value waits until the slot becomes relevant.
    if (!slot.relevant(c) && !slot.static) continue;
    if (slot.kind === 'boolean') {
      questions[name] = noul(`${slot.jev}${P.scope}`);
      continue;
    }
    const options = candidates(
      slot,
      slot.options(c).filter((o) => o.describe),
      text,
      state,
    );
    if (!options.length) continue;
    const criteria = {};
    keys[name] = {};
    for (const o of options) {
      const k = keyOf(slot.id, o.value);
      criteria[k] = o.describe;
      keys[name][k] = { value: o.value };
    }
    for (const a of slot.aliases(c)) {
      const k = keyOf(slot.id, a.value);
      criteria[k] = a.describe;
      keys[name][k] = { alias: a.value };
    }
    if (slot.unsupported) {
      criteria.other = slot.unsupported.describe;
      keys[name].other = { unsupported: true };
    }
    criteria.none = 'Not mentioned or not chosen';
    questions[name] = choice(`${slot.jev}${DECIDES}${SCOPE}`, criteria);
  }

  const decided = SLOTS.filter(
    (s) => c.values[s.id] != null && c.values[s.id] !== false && s.relevant(c),
  );
  const the = (s) => prompt(P.the, s);
  // Speech not meant for the assistant (side talk, filler) is ignored silently.
  questions.intent_addressed = noul(P.addressed);
  questions.intent_undo = noul(P.undo);
  questions.intent_reset = noul(P.reset);
  questions.intent_flag = noul(P.flag);
  questions.intent_repeat = noul(P.repeat);
  questions.intent_more_detail = noul(P.moreDetail);
  questions.intent_less_detail = noul(P.lessDetail);
  // The speech act gates every navigation intent: mentioning an option while stating a choice
  // ("I have an RTX 5090") is deciding, not asking about it.
  questions.intent_act = choice(`${P.act.instructions}${P.scope}`, P.act.criteria);
  questions.intent_focus = choice(`${P.focus}${P.scope}`, {
    ...Object.fromEntries(
      SLOTS.filter((s) => s.relevant(c) && s.render(c, renderHelpers(state, false)).length).map(
        (s) => [s.id, the(s)],
      ),
    ),
    none: P.noneShort,
  });
  if (decided.length) {
    questions.intent_clear = choice(`${P.clear}${P.scope}`, {
      ...Object.fromEntries(decided.map((s) => [s.id, the(s)])),
      none: P.noneShort,
    });
  }
  if (visible.length) {
    questions.intent_inspect = choice(`${P.inspect}${P.scope}`, {
      ...Object.fromEntries(visible.map((o) => [o.key, o.text])),
      none: P.noneShort,
    });
  }
  const comparable = SLOTS.filter((s) => s.facts && s.relevant(c) && optionsOf(s, c).length >= 2);
  if (comparable.length) {
    questions.compare_slot = choice(P.compareSlot, {
      ...Object.fromEntries(comparable.map((s) => [s.id, s.plural])),
      none: P.noneShort,
    });
  }
  if (visible.length >= 2) {
    // Two relative questions (first- and last-named option) instead of a yes/no per option:
    // relative choices are more reliable than independent absolute judgments.
    const criteria = { ...Object.fromEntries(visible.map((o) => [o.key, o.text])), none: 'None' };
    questions.compare_first = choice(
      `If the speaker wants to compare options, which option do they name first?${SCOPE}`,
      criteria,
    );
    questions.compare_last = choice(
      `If the speaker wants to compare options, which option do they name last?${SCOPE}`,
      criteria,
    );
  }
  questions.literacy = {
    type: 'score',
    instructions: 'How much AI and hardware expertise do the words in speaker_said show?',
    criteria: [
      'Newcomer: everyday words only, no technical terms',
      'Casual user: knows product or model names',
      'Builder: uses terms like VRAM, fine-tuning, API, or parameters',
      'Practitioner: talks about quantization, context length, or inference engines',
      'Expert: talks about KV cache precision, tensor parallelism, kernels, or offload splits',
    ],
  };

  const body = {
    state: {
      speaker_said: text,
      options_on_screen: vm.sections.flatMap(sectionLabels),
      already_decided: vm.left.map((p) => p.label),
    },
    questions,
  };
  return { body, keys, visible };
}

function sectionLabels(sec) {
  if (sec.type === 'heading' || sec.type === 'text') return [sec.text];
  if (sec.type === 'models')
    return sec.items.map((m) => `${m.l1} ${m.l2}${m.status ? ` (${m.status[1]})` : ''}`);
  if (sec.type === 'cards') return sec.items.map((x) => `${x.l1}: ${x.l2}`);
  if (sec.type === 'recipes') return sec.items.map((r) => `${r.tag}: ${r.title}, ${r.sub}`);
  if (sec.type === 'options') return sec.items.map((o) => `${o.big}: ${o.status[1]}`);
  if (sec.type === 'chips') return sec.items.map((x) => x.label);
  if (sec.type === 'summary') return sec.lines.map((l) => l[1]);
  if (sec.type === 'table') return [sec.cols.join(' / ')];
  return [];
}

// ---------- answers → actions ----------
export function resolveAnswers(state, answers, request, partial) {
  const T = partial ? THRESHOLDS.partial : THRESHOLDS.final;
  const p = (a) =>
    a?.type === 'choice' && a.choice !== 'none' ? (a.probabilities?.[a.choice] ?? 0) : 0;
  const yes = (name) => (answers[name]?.noul ?? 0) >= T.yes;
  const actions = [];
  const hints = {};
  // An unaddressed utterance changes nothing; the app stays silent instead of "Sorry, I didn't catch that".
  const addressed = (answers.intent_addressed?.noul ?? 1) >= 0.5;
  if (!addressed) return { actions, hints, addressed };

  if (!partial) {
    if (yes('intent_reset')) return { actions: [{ type: 'reset' }], hints, addressed };
    if (yes('intent_undo')) return { actions: [{ type: 'undo' }], hints, addressed };
    if (yes('intent_flag')) return { actions: [{ type: 'flag' }], hints, addressed };
    if (yes('intent_repeat')) actions.push({ type: 'repeat' });
  }

  const setSlots = new Set();
  for (const slot of SLOTS) {
    const name = `slot_${slot.id}`;
    const a = answers[name];
    if (!a) continue;
    if (slot.kind === 'boolean') {
      if (yes(name) && !state.values[slot.id]) {
        actions.push({ type: 'set', slot: slot.id, value: true });
        setSlots.add(slot.id);
      }
      continue;
    }
    const prob = p(a);
    const mapped = request.keys[name]?.[a.choice];
    if (!mapped) continue;
    if (prob >= (slot.id === request.asked ? T.asked : T.take)) {
      if (mapped.unsupported) {
        if (!partial) actions.push({ type: 'unsupported', slot: slot.id });
      } else if (mapped.alias) {
        // Resolved when the turn is applied, after the other answers ("the newest one that fits").
        actions.push({ type: 'set', slot: slot.id, alias: mapped.alias });
        setSlots.add(slot.id);
      } else if (String(mapped.value) !== String(state.values[slot.id])) {
        actions.push({ type: 'set', slot: slot.id, value: mapped.value });
        setSlots.add(slot.id);
      }
    } else if (prob >= T.hint && !mapped.unsupported) {
      hints[slot.id] = mapped.value;
    }
  }

  if (!partial) {
    // Conflict rules between slot answers and navigation intents. They are generic: they say how to
    // read an utterance, not what a particular phrase means.
    const top = (name) =>
      p(answers[name]) >= T.take ? { value: answers[name].choice, p: p(answers[name]) } : null;
    const act = top('intent_act')?.value ?? 'decide';
    let focus = act === 'navigate' ? top('intent_focus') : null;
    const inspectAnswer = act === 'ask' ? top('intent_inspect') : null;
    let inspected = inspectAnswer
      ? request.visible.find((o) => o.key === inspectAnswer.value)
      : null;
    let compare = null;
    if (act === 'compare') {
      const named = ['compare_first', 'compare_last']
        .map((q) => answers[q])
        .filter((a) => a?.type === 'choice' && a.choice !== 'none' && p(a) >= T.member)
        .map((a) => request.visible.find((o) => o.key === a.choice))
        .filter(Boolean);
      const first = named[0];
      if (first) {
        const values = [
          ...new Set(named.filter((o) => o.slot === first.slot).map((o) => String(o.value))),
        ];
        // "Compare it with the 8-bit": one option named, the other is what is open or decided now.
        const current =
          state.inspect?.slot === first.slot ? state.inspect.value : state.values[first.slot];
        if (values.length < 2 && current != null && String(current) !== values[0])
          values.unshift(String(current));
        const slot = SLOT(first.slot);
        const c = context(state);
        if (values.length >= 2)
          compare = {
            slot: first.slot,
            values: values.map((v) => findOption(slot, c, v)?.value ?? v),
          };
      }
      // "Compare the two machines": nothing named, so compare the options of the step meant.
      // Asked only to place a confident "compare" act, so a lower threshold (hint) applies.
      const meant =
        !first && p(answers.compare_slot) >= T.hint ? { value: answers.compare_slot.choice } : null;
      if (meant) {
        const c = context(state);
        const values = optionsOf(SLOT(meant.value), c)
          .filter((o) => !o.disabled)
          .slice(0, BUDGET.maxCompared)
          .map((o) => o.value);
        if (values.length >= 2) compare = { slot: meant.value, values };
      }
    }
    // 0. Navigation only counts when the speech act is navigation (see intent_act above).
    // 1. Comparing names two or more options, so it outranks inspecting one or revisiting a step.
    if (compare) inspected = focus = null;
    // 2. Inspecting and revisiting the same step: keep the more probable reading.
    if (focus && inspected && inspected.slot === focus.value) {
      if (inspectAnswer.p >= focus.p) focus = null;
      else inspected = null;
    }
    // 3. Asking about an option, or comparing it, is not choosing it.
    const askedAbout = (a) =>
      (inspected && a.slot === inspected.slot && String(a.value) === String(inspected.value)) ||
      (compare &&
        a.slot === compare.slot &&
        compare.values.some((v) => String(v) === String(a.value)));
    for (let i = actions.length - 1; i >= 0; i--) {
      if (actions[i].type === 'set' && askedAbout(actions[i]))
        setSlots.delete(actions.splice(i, 1)[0].slot);
    }
    // 4. Revisiting a step while naming the new value is just choosing it.
    if (focus && setSlots.has(focus.value)) focus = null;
    // 4b. Revisiting or removing a decided step while naming another of its options is a
    //     replacement ("what about the 5090 instead?"), unless the speaker is asking or comparing.
    const target = top('intent_focus') ?? top('intent_clear');
    const namedAnswer = top('intent_inspect') ?? top('compare_first');
    const named = namedAnswer && request.visible.find((o) => o.key === namedAnswer.value);
    if (
      act !== 'ask' &&
      act !== 'compare' &&
      target &&
      named &&
      named.slot === target.value &&
      state.values[named.slot] != null &&
      String(state.values[named.slot]) !== String(named.value) &&
      !setSlots.has(named.slot)
    ) {
      actions.push({ type: 'set', slot: named.slot, value: named.value });
      setSlots.add(named.slot);
      focus = inspected = null;
    }
    // 5. Prefer the non-destructive reading: no clear when the same turn navigates or sets that step.
    const cleared = top('intent_clear');
    if (cleared && !setSlots.has(cleared.value) && !focus && !inspected && !compare)
      actions.push({ type: 'clear', slot: cleared.value });
    if (focus) actions.push({ type: 'focus', slot: focus.value });
    if (inspected) actions.push({ type: 'inspect', slot: inspected.slot, value: inspected.value });
    if (compare) actions.push({ type: 'compare', ...compare });
    // 6. A general detail request yields to a question about one specific option or term.
    if (!inspected && !compare && !top('intent_explain')) {
      if (yes('intent_more_detail')) actions.push({ type: 'detail', delta: 1 });
      else if (yes('intent_less_detail')) actions.push({ type: 'detail', delta: -1 });
    }
    if (answers.literacy?.type === 'score')
      actions.push({ type: 'literacy', score: answers.literacy.score });
  }
  return { actions, hints, addressed };
}

/** Click actions: "set:slot:value", "clear:slot", "close", "reset", "undo". */
export function parseAction(state, action) {
  const [verb, slotId, raw] = action.split(':');
  if (verb === 'set') {
    const slot = SLOT(slotId);
    const opt = findOption(slot, context(state), raw);
    return [{ type: 'set', slot: slotId, value: opt ? opt.value : raw }];
  }
  if (verb === 'clear') return [{ type: 'clear', slot: slotId }];
  if (verb === 'focus') return [{ type: 'focus', slot: slotId }];
  if (verb === 'detail') return [{ type: 'detail', delta: Number(slotId) }];
  return [{ type: verb }];
}

// ---------- actions → state ----------
function invalidate(next, events) {
  for (let pass = 0; pass < 5; pass++) {
    const c = context(next);
    let dropped = false;
    for (const slot of SLOTS) {
      const v = next.values[slot.id];
      if (v == null) continue;
      const opt = slot.kind === 'boolean' ? null : findOption(slot, c, v);
      const valid =
        (slot.relevant(c) || slot.static) && (slot.kind === 'boolean' || findOption(slot, c, v));
      if (!valid) {
        delete next.values[slot.id];
        events.push({ type: 'dropped', slot: slot.id, value: v });
        dropped = true;
      }
    }
    if (!dropped) return;
  }
}

export function applyTurn(state, actions) {
  let next = { ...state, values: { ...state.values }, past: state.past, hints: {} };
  const events = [];
  const queue = [...actions];
  const before = JSON.stringify(state.values);
  let navigated = false;
  const explicit = new Set(); // slots the speaker set directly this turn
  const touched = new Set(); // slots set this turn, directly or by a side effect
  const deferredClears = [];
  const deferredAliases = []; // "the newest one that fits": resolved once this turn's other answers apply

  const drain = () => {
  while (queue.length) {
    const a = queue.shift();
    const c = context(next);
    if (a.type === 'reset') {
      next = { ...initialState(), literacy: state.literacy, detailOverride: state.detailOverride };
      events.push(a);
    } else if (a.type === 'undo') {
      if (next.past.length) {
        next.values = { ...next.past.at(-1) };
        next.past = next.past.slice(0, -1);
        events.push(a);
      } else events.push({ type: 'note', text: 'There is nothing to undo.' });
      next.focus = next.inspect = next.compare = null;
      navigated = true;
    } else if (a.type === 'set') {
      const slot = SLOT(a.slot);
      // An option's side effect never overrides what the speaker said explicitly in the same turn.
      if (a.fromEffect && explicit.has(a.slot)) continue;
      // A step that depends on other answers can only be set once it applies.
      if (!slot.static && !slot.relevant(c)) {
        events.push({ type: 'invalid', slot: a.slot, value: a.value });
        continue;
      }
      const opt = findOption(slot, c, a.value);
      if (!opt) {
        events.push({ type: 'invalid', slot: a.slot, value: a.value });
        continue;
      }
      if (opt.disabled) {
        events.push({ type: 'note', text: opt.disabled });
        continue;
      }
      if (!a.fromEffect) explicit.add(a.slot);
      if (opt.effect) queue.push(...opt.effect(c).map((x) => ({ ...x, fromEffect: true })));
      if (opt.note) events.push({ type: 'note', text: opt.note });
      if (!opt.transient) {
        next.values[a.slot] = opt.value;
        events.push({ type: 'set', slot: a.slot, value: opt.value });
        queue.push(
          ...(slot.onSet?.(c, opt.value) ?? [])
            .filter((x) => next.values[x.slot] == null)
            .map((x) => ({ ...x, fromEffect: true })),
        );
      }
      if (next.focus === a.slot) next.focus = null;
    } else if (a.type === 'clear') {
      if (next.values[a.slot] != null) {
        delete next.values[a.slot];
        events.push(a);
      }
    } else if (a.type === 'focus') {
      next.focus = a.slot;
      next.inspect = next.compare = null;
      events.push(a);
      navigated = true;
    } else if (a.type === 'inspect') {
      next.inspect = { slot: a.slot, value: a.value };
      next.compare = null;
      events.push(a);
      navigated = true;
    } else if (a.type === 'compare') {
      next.compare = { slot: a.slot, values: a.values };
      next.inspect = null;
      events.push(a);
      navigated = true;
    } else if (a.type === 'close') {
      next.inspect = next.compare = next.focus = null;
      navigated = true;
    } else if (a.type === 'unsupported') {
    } else if (a.type === 'literacy') {
      next.literacy = 0.5 * next.literacy + 0.5 * a.score;
    } else if (a.type === 'detail') {
      next.detailOverride = Math.max(1, Math.min(5, detailOf(next) + a.delta));
      events.push(a);
    } else {
    }
  }
  drain();
  // Prefer the non-destructive reading: never remove a step that this same turn set.
  for (const a of deferredClears) {
    if (touched.has(a.slot) || next.values[a.slot] == null) continue;
    delete next.values[a.slot];
    events.push(a);
  }

  invalidate(next, events);
  const changed = JSON.stringify(next.values) !== before;
  if (changed && !events.some((e) => e.type === 'undo' || e.type === 'reset'))
    next.past = [...state.past, JSON.parse(before)].slice(-20);
  // Revisit / inspect / compare views are transient: any decision that changes the build closes them.
  if (changed && !navigated) next.focus = next.inspect = next.compare = null;
  return { state: next, events, changed };
}

// ---------- narration ----------
const speakify = (s) =>
  s
    .replace(/(\d+(?:\.\d+)?)\s?GB\b/g, '$1 gigabytes')
    .replace(/·/g, ',')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * The spoken reply for a turn, composed from phrase templates. `seed` makes the wording
 * reproducible (the app passes session id + turn number).
 */
export function narrate(prev, next, events, { seed, glossary = [] } = {}) {
  if (seed != null) phrases.reseed(String(seed));
  const pc = context(prev);
  const c = context(next);
  const say = (key, scope = {}) => phrases.say(key, { ...c, ...scope }, { detail: c.detail });
  const parts = [];
  // Acknowledge what was decided, except steps that another answer in this turn made moot.
  const sets = events.filter(
    (e) =>
      e.type === 'set' &&
      SLOT(e.slot).ack &&
      !covered.has(e.slot) &&
      !(SLOT(e.slot).relevant(pc) && !SLOT(e.slot).relevant(c)),
  );
  if (sets.length) {
    const said = sets.map((e) => findOption(SLOT(e.slot), c, e.value)?.spoken ?? String(e.value));
    parts.push(`Okay: ${said.join(', ')}.`);
  }
  for (const e of events) {
    if (e.type === 'undo') parts.push(say('reply.undo'));
    if (e.type === 'reset') parts.push(say('reply.reset'));
    if (e.type === 'clear') parts.push(say('reply.clear', { label: SLOT(e.slot).label }));
    if (e.type === 'detail')
      parts.push(e.delta > 0 ? "Sure, I'll show more detail." : "Sure, I'll keep it simpler.");
  }
  const cons = consequence(pc, c);
  if (cons) parts.push(cons);

  const inspect = events.find((e) => e.type === 'inspect');
  const compare = events.find((e) => e.type === 'compare');
  const focus = events.find((e) => e.type === 'focus');
  const offtopic = events.find((e) => e.type === 'offtopic');
  const open = frontier(c);
  const question = open.length ? open[0].question(c) : '';
  if (inspect) {
    const slot = SLOT(inspect.slot);
    parts.push(
      slot.say
        ? slot.say(c, inspect.value)
        : slot
            .facts(c, inspect.value)
            .slice(0, 4)
            .map(([k, v]) => `${k}: ${v}.`)
            .join(' '),
    );
  } else if (compare) {
    const slot = SLOT(compare.slot);
    const table = factsTable(c, slot, compare.values);
    const diffs = table.spoken
      .filter(([, ...vals]) => vals.every(Boolean) && new Set(vals).size > 1)
      .slice(0, 3);
    parts.push(
      say('reply.compare', { names: table.names }),
      ...diffs.map(([label, ...vals]) =>
        say('reply.compare_row', {
          label,
          pairs: vals.map((value, i) => say('reply.compare_pair', { value, name: table.names[i] })),
        }),
      ),
    );
  } else if (focus) {
    parts.push(SLOT(focus.slot).question?.(c) ?? `Here is the ${SLOT(focus.slot).label}.`);
  } else {
    const open = frontier(c);
    if (open.length) parts.push(open[0].question(c));
    else if (c.chosen) parts.push(COMPLETE_SAY(c));
  }
  if (!sets.length && !events.length) parts.unshift(say('reply.miss'));
  return speakify(parts.filter(Boolean).join(' '));
}
