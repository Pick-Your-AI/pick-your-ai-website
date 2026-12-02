// Generic conversation engine over the slot schema (slots.js). Pure functions, no DOM, so the
// browser app and the offline evaluator (eval.mjs) run exactly the same logic.
//
//   state ──viewModel──▶ screen        (which open questions fit on screen, re-planned every turn)
//   state ──jevRequest─▶ Jev questions (one per slot + navigation intents, generated from the schema)
//   answers ──resolveAnswers──▶ actions ──applyTurn──▶ state' + events ──narrate──▶ spoken reply
import {
  COMPLETE_SAY,
  SLOT,
  SLOTS,
  complete,
  consequence,
  machineView,
  makeContext,
} from './slots.js';
import { RIGHT_BOTTOM, RIGHT_TOP, sectionHeight } from './metrics.js';

export const THRESHOLDS = {
  final: { take: 0.6, hint: 0.35, yes: 0.7, member: 0.15 },
  partial: { take: 0.8, hint: 0.5, yes: 0.85 },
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
});

export const detailOf = (state) =>
  state.detailOverride ?? Math.max(1, Math.min(5, Math.round(state.literacy) + 1));
export const context = (state) => makeContext(state.values, detailOf(state));

const keyOf = (slotId, value) => `${slotId}_${String(value)}`.replace(/[^A-Za-z0-9_]/g, '_');

export function optionsOf(slot, c) {
  if (slot.kind === 'boolean') {
    return [
      { value: true, label: 'yes', spoken: slot.spoken?.(c) ?? slot.label },
      { value: false, label: 'no', spoken: `not ${slot.spoken?.(c) ?? slot.label}` },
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
  if (!open.length && !state.focus && !state.inspect && !state.compare) push(complete(c));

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

  for (const slot of SLOTS) {
    const name = `slot_${slot.id}`;
    // Static slots (options independent of other answers) are asked every turn, so the speaker can
    // answer them in any order; the value waits until the slot becomes relevant.
    if (!slot.relevant(c) && !slot.static) continue;
    if (slot.kind === 'boolean') {
      questions[name] = noul(`${slot.jev}${SCOPE}`);
      continue;
    }
    const options = slot.options(c).filter((o) => o.describe);
    if (!options.length) continue;
    const criteria = {};
    keys[name] = {};
    for (const o of options) {
      const k = keyOf(slot.id, o.value);
      criteria[k] = o.describe;
      keys[name][k] = { value: o.value };
    }
    for (const a of slot.aliases?.(c) ?? []) {
      const k = keyOf(slot.id, a.value);
      criteria[k] = a.describe;
      keys[name][k] = { value: a.resolve };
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
  questions.intent_undo = noul('Does the speaker ask to go back or undo the last change?');
  questions.intent_reset = noul('Does the speaker ask to start over or clear everything?');
  questions.intent_flag = noul(
    'Does the speaker say the app got it wrong, misunderstood them, or did the wrong thing?',
  );
  questions.intent_repeat = noul('Does the speaker ask the assistant to repeat what it just said?');
  questions.intent_more_detail = noul(
    'Does the speaker ask for more detail or more technical information in general?',
  );
  questions.intent_less_detail = noul(
    'Does the speaker ask for simpler explanations or less detail?',
  );
  // The speech act gates every navigation intent: mentioning an option while stating a choice
  // ("I have an RTX 5090") is deciding, not asking about it.
  questions.intent_act = choice(`What is the speaker mainly doing?${SCOPE}`, {
    decide: 'Stating a choice, a preference, or a fact about their situation',
    ask: 'Asking for information or an explanation about an option',
    compare: 'Asking to compare options',
    navigate:
      'Asking to go back, see a step again, or change something without naming the new choice',
    other: 'Something else',
  });
  questions.intent_focus = choice(
    `Which part of the build does the speaker want to see again, revisit or change, without naming the new choice?${SCOPE}`,
    {
      ...Object.fromEntries(
        SLOTS.filter((s) => s.relevant(c) && s.render(c, renderHelpers(state, false)).length).map(
          (s) => [s.id, `The ${s.label}`],
        ),
      ),
      none: 'None',
    },
  );
  if (decided.length) {
    questions.intent_clear = choice(
      `Which earlier decision does the speaker want to remove without replacing it?${SCOPE}`,
      {
        ...Object.fromEntries(decided.map((s) => [s.id, `The ${s.label}`])),
        none: 'None',
      },
    );
  }
  if (visible.length) {
    questions.intent_inspect = choice(
      `Which option does the speaker want to hear more about, or ask a question about?${SCOPE}`,
      {
        ...Object.fromEntries(visible.map((o) => [o.key, o.text])),
        none: 'None',
      },
    );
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
  if (sec.type === 'table') return [`Comparing ${sec.cols.join(' and ')}`];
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

  if (!partial) {
    if (yes('intent_reset')) return { actions: [{ type: 'reset' }], hints };
    if (yes('intent_undo')) return { actions: [{ type: 'undo' }], hints };
    if (yes('intent_flag')) return { actions: [{ type: 'flag' }], hints };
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
    if (prob >= T.take) {
      if (mapped.unsupported) {
        if (!partial) actions.push({ type: 'unsupported', slot: slot.id });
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
    // 5. Prefer the non-destructive reading: no clear when the same turn navigates or sets that step.
    const cleared = top('intent_clear');
    if (cleared && !setSlots.has(cleared.value) && !focus && !inspected && !compare)
      actions.push({ type: 'clear', slot: cleared.value });
    if (focus) actions.push({ type: 'focus', slot: focus.value });
    if (inspected) actions.push({ type: 'inspect', slot: inspected.slot, value: inspected.value });
    if (compare) actions.push({ type: 'compare', ...compare });
    // 6. A general detail request yields to a question about one specific option.
    if (!inspected && !compare) {
      if (yes('intent_more_detail')) actions.push({ type: 'detail', delta: 1 });
      else if (yes('intent_less_detail')) actions.push({ type: 'detail', delta: -1 });
    }
    if (answers.literacy?.type === 'score')
      actions.push({ type: 'literacy', score: answers.literacy.score });
  }
  return { actions, hints };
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
      events.push({ type: 'note', text: SLOT(a.slot).unsupported.say });
    } else if (a.type === 'literacy') {
      next.literacy = 0.5 * next.literacy + 0.5 * a.score;
    } else if (a.type === 'detail') {
      next.detailOverride = Math.max(1, Math.min(5, detailOf(next) + a.delta));
      events.push(a);
    } else {
      events.push(a); // flag, repeat: handled by the app
    }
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

export function narrate(prev, next, events) {
  const pc = context(prev);
  const c = context(next);
  const parts = [];
  // Acknowledge what was decided, except steps that another answer in this turn made moot.
  const sets = events.filter(
    (e) =>
      e.type === 'set' &&
      e.slot !== 'hosting' &&
      !(SLOT(e.slot).relevant(pc) && !SLOT(e.slot).relevant(c)),
  );
  if (sets.length) {
    const said = sets.map((e) => findOption(SLOT(e.slot), c, e.value)?.spoken ?? String(e.value));
    parts.push(`Okay: ${said.join(', ')}.`);
  }
  for (const e of events) {
    if (e.type === 'note') parts.push(e.text);
    if (e.type === 'undo') parts.push('Okay, I undid that.');
    if (e.type === 'reset') parts.push("Okay, let's start over.");
    if (e.type === 'clear') parts.push(`Okay, I removed the ${SLOT(e.slot).label}.`);
    if (e.type === 'detail')
      parts.push(e.delta > 0 ? "Sure, I'll show more detail." : "Sure, I'll keep it simpler.");
  }
  const cons = consequence(pc, c);
  if (cons) parts.push(cons);

  const inspect = events.find((e) => e.type === 'inspect');
  const compare = events.find((e) => e.type === 'compare');
  const focus = events.find((e) => e.type === 'focus');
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
      `Comparing ${table.names.join(' and ')}.`,
      ...diffs.map(
        ([k, ...vals]) => `${k}: ${vals.map((v, i) => `${v} for ${table.names[i]}`).join(', ')}.`,
      ),
    );
  } else if (focus) {
    parts.push(SLOT(focus.slot).question?.(c) ?? `Here is the ${SLOT(focus.slot).label}.`);
  } else {
    const open = frontier(c);
    if (open.length) parts.push(open[0].question(c));
    else if (c.chosen) parts.push(COMPLETE_SAY(c));
  }
  if (!sets.length && !events.length) parts.unshift("Sorry, I didn't catch a choice there.");
  return speakify(parts.join(' '));
}
