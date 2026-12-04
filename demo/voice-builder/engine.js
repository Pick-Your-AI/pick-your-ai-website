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
  membersView,
  onceDue,
  onceSay,
  explainSay,
  explainView,
  phrases,
  prompt,
  activeRoutes,
  inRouteOf,
} from './domain.js';
import {
  MAX_MEMBERS,
  keyFor,
  embed,
  isMemberSlot,
  memberIndex,
  membersOf,
  project,
  removeMember,
  splitKey,
} from './group.js';
import { RIGHT_BOTTOM, RIGHT_TOP, sectionHeight } from './metrics.js';
import { STEP_TOPICS, entryOf, explainCriteria } from './knowledge.js';

// take: apply a slot answer; asked: same, for the step whose question is on screen (the speaker is
// most likely answering it, e.g. a bare "Best quality."); hint: highlight only; yes: yes/no intents.
export const THRESHOLDS = {
  // early: a step that does not apply yet (answered ahead of time) needs stronger evidence, since
  // words meant for the step on screen ("most headroom") can match it ("the maximum").
  final: { take: 0.6, asked: 0.45, early: 0.7, hint: 0.35, yes: 0.7, member: 0.15, sounds: 0.5 },
  partial: { take: 0.8, asked: 0.7, early: 0.9, hint: 0.5, yes: 0.85 },
};

// Events that answer the speaker even when no decision changes (a fact, a list, a view, a
// setting, small talk): a turn with one of them is not a stalled turn.
const PROGRESS = new Set([
  'focus',
  'inspect',
  'compare',
  'clear',
  'undo',
  'reset',
  'fact',
  'list',
  'explain',
  'detail',
  'profile',
  'voice',
  'clarify',
  'addMember',
  'member',
  'dropMember',
  'social',
  'goal',
]);

export const initialState = () => ({
  values: {}, // slot id → value
  past: [], // earlier values, for undo
  pastAssumed: [], // the assumed marks of each earlier value set, same length as past
  pastDeclined: [], // the refused files of each earlier value set, same length as past
  focus: null, // slot the user asked to revisit
  inspect: null, // { slot, value } for "tell me more"
  explain: null, // { id } of the concept in the Explain panel; { id: null } is the index of concepts
  compare: null, // { slot, values } for side-by-side
  hints: {}, // tentative highlights: slot id → value
  literacy: 1, // smoothed Jev score 0..4
  detailOverride: null, // set when the user asks for more or less detail
  offTopic: 0, // consecutive off-topic turns (conversation leeway)
  notes: [], // things the speaker said that no slot captures
  pending: null, // { slot, values } the assistant asked about ("Did you mean …?")
  // About the person, not the build: kept across "start over" (and by the app across reloads).
  // The assistant was told to be quiet: replies are shown, not spoken, until asked to talk again.
  muted: false,
  stalled: 0, // consecutive turns that changed nothing (the loop breaker, conversation.stall)
  told: [], // lines said once per conversation (conversation.once)
  assumed: {}, // slot id → the value chosen as an example for a bare name ("a MacBook"), not stated
  declined: {}, // slot id of a member (`recipe@1`) → the preference whose named file was refused there
});

export const detailOf = (state) =>
  state.detailOverride ?? Math.max(1, Math.min(5, Math.round(state.literacy) + 1));

// ---------- repeatable groups (group.js) ----------
// `values` holds every member's answers; `dep` is the member the conversation is about. The engine
// works on that member's projection (its answers under the plain slot ids), so every rule below is
// the same for one model or several. A lensed state carries the projection in `values` and the
// full answers in `full`; the states the engine hands out are never lensed.
export const memberOf = (state) => state.dep ?? 0;
const lens = (state) =>
  state.full
    ? state
    : { ...state, full: state.values, values: project(state.values, memberOf(state)) };
const fullValues = (state) =>
  state.full ? embed(state.full, memberOf(state), state.values) : state.values;

/**
 * What conditions may know about the conversation: a newcomer (few technical words so far), and
 * how many turns in a row changed nothing (`stuck`: ask differently; `restart`: offer to start over).
 */
const talkOf = (state) => {
  const stalled = state.stalled ?? 0;
  return {
    literacy: state.literacy,
    newcomer: state.literacy < CONVERSATION.newcomer.literacyBelow,
    expert: state.literacy >= CONVERSATION.newcomer.expertFrom,
    stalled,
    stuck: stalled >= CONVERSATION.stall.rephrase,
    restart: stalled >= CONVERSATION.stall.restart,
    assumed: state.assumed ?? {},
  };
};

/** The context of the member the conversation is about: what every step and phrase sees. */
export const context = (state) =>
  makeContext(fullValues(state), detailOf(state), memberOf(state), memberOf(state), talkOf(state));
/**
 * The build as a whole, seen from its first member (c.model, c.chosen, c.engine are member 0's),
 * with every member in c.members / c.deployments and the focused one named by c.focusDep: what
 * the figure draws.
 */
export const buildContext = (state) =>
  makeContext(fullValues(state), detailOf(state), memberOf(state), 0, talkOf(state));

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
  optionsOf(slot, c).find((o) => String(o.value) === String(value)) ?? slot.option?.(c, value);

/**
 * Open questions: relevant, required, not settled (unanswered, or `openUntil` does not hold yet);
 * higher `priority` first, then schema order.
 */
export function frontier(c) {
  return SLOTS.filter((s) => s.relevant(c) && s.required(c) && s.open(c)).sort(
    (a, b) => b.priority - a.priority,
  );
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
  state = lens(state);
  const c = context(state);
  const left = [];
  for (const slot of SLOTS) {
    if (c.values[slot.id] == null || c.values[slot.id] === false || !slot.relevant(c)) continue;
    const pill = slot.pill(c);
    if (pill)
      left.push({
        key: slot.id,
        ...pill,
        ...(String(state.assumed?.[slot.id]) === String(c.values[slot.id])
          ? { assumed: true }
          : {}),
        action: `clear:${slot.id}`,
      });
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
            label: phrases.say('ui.pick', { label: opt?.label ?? String(state.inspect.value) }),
            action: `set:${slot.id}:${state.inspect.value}`,
            w: 220,
            solid: true,
          },
          { key: 'i-close', label: phrases.say('ui.close'), action: 'close', w: 90 },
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
            label: phrases.say('ui.pick', { label: table.cols[i] }),
            action: `set:${slot.id}:${v}`,
            w: 170,
          })),
          { key: 'cmp-close', label: phrases.say('ui.close'), action: 'close', w: 90 },
        ],
      },
    ]);
  }

  const open = frontier(c);
  // The models on this machine: with the finished build, and whenever there are several. While
  // one of them has no model yet (just added), the list comes first, so the new row is in view
  // above its first question.
  const members =
    state.inspect || state.compare ? [] : membersView(c, !open.length && !state.focus);
  if (c.mixPending) push(members);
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
  if (!c.mixPending) push(members);

  return {
    detail: detailOf(state),
    left,
    machine: machineView(c),
    sections,
    displayed,
    complete: !open.length,
    // The Explain panel (rail.js): a concept at the speaker's detail level with what it means for
    // this build, or the index of concepts; and which steps have a concept behind their ⓘ.
    explain: state.explain ? explainView(state.explain.id, c, { step: open[0]?.id }) : null,
    topics: STEP_TOPIC_VIEW,
    explainOpen: phrases.say('ui.explain.open'),
  };
}

const STEP_TOPIC_VIEW = Object.fromEntries(
  Object.entries(STEP_TOPICS).map(([slot, id]) => [slot, { id, title: entryOf(id).title }]),
);

/**
 * Options the speaker can refer to right now: those of the displayed slots, every option of a
 * decided slot (so "compare it with the 8-bit" works after the 4-bit was chosen), and options of
 * any other step that the utterance names ("tell me about vLLM" before the engine step is open).
 */
export function visibleOptions(state, vm, text = '') {
  state = lens(state);
  const c = context(state);
  const out = [];
  const seen = new Set();
  const said = new Set(wordsOf(text).filter((w) => w.length > 2 || /\d/.test(w)));
  const names = (o) => said.size > 0 && wordsOf(`${o.label} ${o.spoken}`).some((w) => said.has(w));
  const named = new Set(); // keys of the options the utterance names
  // `marked`: options on screen or of an answered step, which the utterance may name (those go
  // first when the list is cut); options of other steps it names are appended as extras.
  const add = (slot, o, marked = true) => {
    const k = keyOf(slot.id, o.value);
    if (!slot.facts) return;
    if (marked && names(o)) named.add(k);
    if (seen.has(k)) return;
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
  if (said.size) {
    for (const slot of SLOTS) {
      if (!slot.facts || slot.kind !== 'choice' || !(slot.relevant(c) || slot.isStatic(c)))
        continue;
      for (const o of slot.options(c)) if (names(o)) add(slot, o, false);
    }
  }
  // When the list is cut, the options the utterance names go first ("compare llama.cpp with
  // vLLM" after a finished build keeps both engines), then the chosen ones ("compare with a
  // MacBook" compares against the computer chosen); the rest keep their order.
  const max = BUDGET.maxVisibleOptions;
  if (out.length <= max) return out;
  const chosen = (o) =>
    String(c.values[o.slot]) === String(o.value) ||
    (state.inspect?.slot === o.slot && String(state.inspect.value) === String(o.value)) ||
    (state.compare?.slot === o.slot && state.compare.values.map(String).includes(String(o.value)));
  const rank = (o) => (named.has(o.key) ? 0 : chosen(o) ? 1 : 2);
  const kept = new Set([...out].sort((a, b) => rank(a) - rank(b)).slice(0, max));
  return out.filter((o) => kept.has(o));
}

// ---------- Jev questions ----------
const choice = (instructions, criteria) => ({ type: 'choice', instructions, criteria });
const noul = (instructions) => ({ type: 'noul', instructions });
const estimateTokens = (body) => Math.ceil(JSON.stringify(body).length / 4);
const wordsOf = (s) =>
  (
    String(s)
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).filter((w) => w.length > 1);

/**
 * Large option sets are cut to the candidates the utterance plausibly refers to, so one question
 * stays far inside Jev's per-question budget: word overlap with label and description, plus the
 * decided value and current highlight, which are always kept.
 */
function candidates(slot, options, text, state) {
  const max = Math.min(slot.maxOptions ?? Infinity, BUDGET.maxOptionsPerQuestion);
  if (options.length <= max) return options;
  const said = new Set(wordsOf(text));
  const keep = new Set(
    [state.values[slot.id], state.hints[slot.id]].filter((v) => v != null).map(String),
  );
  const score = (o) =>
    (keep.has(String(o.value)) ? 1000 : 0) +
    wordsOf(`${o.label} ${o.describe}`).filter((w) => said.has(w)).length;
  return options
    .map((o, i) => ({ o, i, s: score(o) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, max)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.o);
}

/** One Jev request for an utterance. `only` limits slot questions (second pass of routing). */
export function jevRequest(state, text, vm, { only = null } = {}) {
  state = lens(state);
  const c = context(state);
  const visible = visibleOptions(state, vm, text);
  const questions = {};
  const keys = {}; // question → { criterion key → value }
  const P = PROMPTS;
  // Static slots (options independent of other answers) are asked every turn, so the speaker can
  // answer them in any order; the value waits until the slot becomes relevant. Before a route is
  // chosen, the steps answered so far may already rule routes out (a computer and a model leave
  // the own computer or server): steps of those routes are not asked ahead of time.
  const answered = (s) => c.values[s.id] != null && c.values[s.id] !== false;
  const open = c.routes.length
    ? []
    : SLOT('route')
        .options(c)
        .map((o) => o.value)
        .filter((r) => SLOTS.every((s) => !answered(s) || inRouteOf(s.id, [r])));
  const asked = (slot) =>
    slot.relevant(c) ||
    (slot.isStatic(c) && (!open.length || open.some((r) => inRouteOf(slot.id, [r]))));
  // Questions only a list or a comparison can answer are asked only when the utterance has a word
  // that joins or weighs several things ("and", "or", "compare", "better"): "I pay for ChatGPT and
  // Claude", "compare with a MacBook". Most turns name one thing and skip them.
  const said = new Set(wordsOf(text));
  const cued = (list) => list.some((w) => said.has(w));
  const listing = /[,&]/.test(text) || cued(BUDGET.listWords);
  const comparing = cued(BUDGET.compareWords);

  for (const slot of SLOTS) {
    const name = `slot_${slot.id}`;
    if (only && !only.has(slot.id)) continue;
    if (!asked(slot)) continue;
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
    criteria.none = P.none;
    questions[name] = choice(
      `${slot.jev}${slot.mentionSelects ? '' : P.decides}${P.scope}`,
      criteria,
    );
    // Typed follow-ups: a second answer for a step that takes several ("I pay for two"), how the
    // step was spoken of (chosen, compared or only mentioned), and a must versus a preference.
    if (slot.multi && listing) {
      questions[`${name}_also`] = choice(`${slot.jev}${P.also}${P.scope}`, criteria);
      keys[`${name}_also`] = keys[name];
    }
    if (slot.stance)
      questions[`stance_${slot.id}`] = choice(`${slot.stance.instructions}${P.scope}`, {
        ...slot.stance.criteria,
        none: P.noneShort,
      });
    if (slot.strength)
      questions[`strength_${slot.id}`] = choice(`${slot.strength.instructions}${P.scope}`, {
        ...slot.strength.criteria,
        none: P.noneShort,
      });
  }
  // One number, two possible meanings ("my team of 10": people with an account, or people at the
  // same moment?): a typed question decides which step it answers.
  for (const split of CONVERSATION.splits ?? []) {
    const steps = split.slots.map(SLOT).filter(asked);
    if (steps.length < 2) continue;
    questions[`split_${split.id}`] = choice(`${split.instructions}${P.scope}`, {
      ...split.criteria,
      none: P.noneShort,
    });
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
  questions.intent_quiet = noul(P.quiet);
  // Asked only while quiet: otherwise "go on" is just "go ahead".
  if (state.muted) questions.intent_resume = noul(P.resume);
  questions.intent_list = noul(P.listOptions);
  // Asked only when it would change the setting: reading the options out, or stopping that.
  if (state.profile?.listOptions) questions.intent_can_see = noul(P.canSee);
  else questions.intent_cannot_see = noul(P.cannotSee);
  questions.intent_more_detail = noul(P.moreDetail);
  questions.intent_less_detail = noul(P.lessDetail);
  // Several models on one machine: add one, single one out, remove one.
  const members = c.members ?? [];
  if (c.values.model != null && c.canAddMember)
    questions.intent_add_member = noul(`${P.addMember}${P.scope}`);
  if (members.length > 1) {
    questions.intent_member = choice(`${P.member}${P.scope}`, {
      ...Object.fromEntries(
        members.map((m) => [m.key, prompt(m.name ? P.memberOption : P.memberNew, m)]),
      ),
      none: P.noneShort,
    });
    questions.intent_drop_member = noul(`${P.dropMember}${P.scope}`);
  }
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
  if (comparing && comparable.length) {
    questions.compare_slot = choice(P.compareSlot, {
      ...Object.fromEntries(comparable.map((s) => [s.id, s.plural])),
      none: P.noneShort,
    });
  }
  // "What hardware can I pick from?", "Which computer should I get?": which step's options to read
  // out, or which step a suggestion is asked for (intent_list and the suggestion step say which).
  const listable = SLOTS.filter((s) => s.kind === 'choice' && asked(s));
  questions.named_slot = choice(P.namedSlot, {
    ...Object.fromEntries(listable.map((s) => [s.id, s.plural])),
    none: P.noneShort,
  });
  if (visible.length >= 2) {
    // Two relative questions (first- and last-named option) instead of a yes/no per option:
    // relative choices are more reliable than independent absolute judgments.
    const criteria = {
      ...Object.fromEntries(visible.map((o) => [o.key, o.text])),
      none: P.noneShort,
    };
    questions.compare_first = choice(`${P.compareFirst}${P.scope}`, criteria);
    // The first-named option also corroborates a choice (rule 4c), so only the last waits for a
    // comparison.
    if (comparing) questions.compare_last = choice(`${P.compareLast}${P.scope}`, criteria);
  }
  if (CONVERSATION.goals?.length)
    questions.intent_goal = choice(P.goal, {
      ...Object.fromEntries(CONVERSATION.goals.map((g) => [g.id, g.describe])),
      none: P.noneShort,
    });
  questions.intent_social = choice(P.social, {
    ...Object.fromEntries(CONVERSATION.social.map((s) => [s.id, s.describe])),
    none: P.noneShort,
  });
  // Typed questions about the turn itself (conversation.guards): actual records being shared.
  for (const g of CONVERSATION.guards ?? []) questions[`guard_${g.id}`] = noul(g.instructions);
  // "What's a KV cache?", "Why llama.cpp?": which concept (knowledge.json), by its aliases only, and
  // whether the speaker asks why it is in (or suggested for) this build.
  questions.intent_explain = choice(P.explain, { ...explainCriteria(), none: P.noneShort });
  questions.intent_explain_why = noul(P.explainWhy);
  questions.intent_uncaptured = noul(
    prompt(P.uncaptured, { topics: SLOTS.map((s) => s.label).join(', ') }),
  );
  // Questions about one fact of the build ("how many tokens per second?"), answered from facts.
  const facts = {};
  for (const slot of decided.filter((s) => s.facts)) {
    const option = findOption(slot, c, c.values[slot.id]);
    slot.facts(c, c.values[slot.id]).forEach((row, i) => {
      facts[`fact_${slot.id}_${i}`] = {
        slot: slot.id,
        label: row[0],
        value: row[2] ?? row[1],
        of: option?.spoken,
      };
    });
  }
  if (Object.keys(facts).length) {
    questions.intent_fact = choice(`${P.fact}${P.scope}`, {
      ...Object.fromEntries(Object.entries(facts).map(([k, f]) => [k, prompt(P.factOption, f)])),
      none: P.noneShort,
    });
  }
  // Short utterances may be mishearings of an option on screen ("chatter up" for "Chat app").
  const words = text.split(/\s+/).filter(Boolean).length;
  const sounds = {};
  if (words <= BUDGET.soundsLikeMaxWords) {
    for (const id of vm.displayed) {
      if (SLOT(id).kind !== 'choice') continue;
      for (const o of SLOT(id)
        .options(c)
        .filter((x) => !x.disabled))
        sounds[keyOf(id, o.value)] = { slot: id, value: o.value, label: o.label };
    }
  }
  if (Object.keys(sounds).length) {
    questions.sounds_like = choice(P.soundsLike, {
      ...Object.fromEntries(Object.entries(sounds).map(([k, s]) => [k, s.label])),
      none: P.noneOfThese,
    });
  }
  if (state.pending) questions.intent_confirm = noul(P.confirm);
  questions.literacy = { type: 'score', ...P.literacy };

  const body = {
    state: {
      speaker_said: text,
      options_on_screen: vm.sections.flatMap(sectionLabels),
      already_decided: vm.left.map((p) => p.label),
      // Only with several models, so that "the second one" can be resolved.
      ...(members.length > 1
        ? {
            models_on_this_machine: members.map((m) =>
              prompt(m.name ? P.memberOption : P.memberNew, m),
            ),
          }
        : {}),
    },
    questions,
  };
  // The step whose question is on screen first (a revisited step, else the first open question).
  return {
    body,
    keys,
    members: members.map((m) => m.key),
    visible,
    facts,
    sounds,
    text,
    asked: vm.displayed[0] ?? null,
    // Steps that do not apply yet: answering them ahead of time needs stronger evidence.
    early: new Set(SLOTS.filter((s) => !s.relevant(c)).map((s) => s.id)),
    tokens: estimateTokens(body),
  };
}

/** First pass when one request would be too large: which slots does the utterance touch at all? */
export function routeRequest(state, text) {
  const c = context(state);
  const questions = {};
  for (const slot of SLOTS) {
    if (!slot.relevant(c) && !slot.isStatic(c)) continue;
    const examples = optionsOf(slot, c)
      .slice(0, 3)
      .map((o) => o.label)
      .join(', ');
    questions[`route_${slot.id}`] = noul(prompt(PROMPTS.route, { label: slot.label, examples }));
  }
  return { state: { speaker_said: text }, questions };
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
  if (sec.type === 'members')
    return sec.items.map((m) =>
      [m.ordinalText, m.title ?? m.placeholder, m.engine, m.profileLabel]
        .filter(Boolean)
        .join(', '),
    );
  if (sec.type === 'membersFit') return sec.items.map((x) => x.fitText);
  return [];
}

// ---------- answers → actions ----------
// Spelled-out numbers as digits ("thirty-seven users" → "37 users", "a hundred" → "100"): a run of
// number words starting with a unit or tens word, or "a"/"an" before a hundred/thousand/million.
const UNITS = Object.fromEntries(
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'
    .split(' ')
    .map((w, i) => [w, i]),
);
const TENS = Object.fromEntries(
  'twenty thirty forty fifty sixty seventy eighty ninety'
    .split(' ')
    .map((w, i) => [w, 20 + 10 * i]),
);
const MULTIPLIERS = { hundred: 100, thousand: 1e3, million: 1e6 };
const NUMBER_WORDS = (() => {
  const lead = [...Object.keys(UNITS), ...Object.keys(TENS)].join('|');
  const any = `${lead}|${Object.keys(MULTIPLIERS).join('|')}`;
  return new RegExp(
    `(?<![\\w.])(?:an?[\\s-]+(?=(?:hundred|thousand|million)\\b)|(?:${lead})\\b)(?:[\\s-]*(?:and[\\s-]+)?(?:${any})\\b)*`,
    'gi',
  );
})();
function spelledAsDigits(text) {
  return String(text).replace(NUMBER_WORDS, (phrase) => {
    let total = 0;
    let current = 0;
    for (const w of phrase.toLowerCase().split(/[\s-]+/)) {
      if (w === 'and' || !w) continue;
      if (w === 'a' || w === 'an') current = 1;
      else if (w in UNITS) current += UNITS[w];
      else if (w in TENS) current += TENS[w];
      else if (w === 'hundred') current = (current || 1) * 100;
      else {
        total += (current || 1) * MULTIPLIERS[w];
        current = 0;
      }
    }
    return String(total + current);
  });
}

/**
 * The number the speaker said for a number step: Jev picks the nearest listed option ("about 50"),
 * and a number in the words (digits or spelled out) within a factor of 1.75 of it (or the range's
 * own `tolerance`, for steps whose listed options are far apart), in range, is taken as said ("for
 * 37 users", "for thirty-seven users"). Numbers glued to letters ("27B", "128K") are sizes, not
 * counts, except for a step whose range says it takes units (`units`: "20k requests", "1.5
 * thousand tokens").
 */
const SCALE = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6 };
function statedNumber(range, picked, words) {
  const text = spelledAsDigits(words);
  const said = range.units
    ? [
        ...String(text).matchAll(/(?<![\w.])(\d[\d,]*(?:\.\d+)?)\s?(k|m|thousand|million)?\b/gi),
      ].map(([, n, unit]) =>
        Math.round(Number(n.replace(/,/g, '')) * (SCALE[unit?.toLowerCase()] ?? 1)),
      )
    : (String(text).match(/(?<![\w.])\d[\d,]*(?!\w|\.\d)/g) ?? []).map((s) =>
        Number(s.replace(/,/g, '')),
      );
  const factor = range.tolerance ?? 1.75;
  const near = said
    .filter((n) => Number.isInteger(n) && n >= range.min && n <= range.max)
    .filter((n) => n / picked <= factor && picked / n <= factor)
    .sort((a, b) => Math.abs(Math.log(a / picked)) - Math.abs(Math.log(b / picked)));
  return near[0] ?? picked;
}

/**
 * What a concept (knowledge.json) shows besides its explanation: its own option's card ("Why
 * llama.cpp?" → the llama.cpp card) or its options side by side ("M5 Max or M5 Ultra?"), where
 * the build has them.
 */
function conceptView(concept, state, request) {
  const c = context(state);
  const optionOf = (slotId, value) => {
    const slot = SLOT(slotId);
    if (!slot?.facts || !(slot.relevant(c) || slot.isStatic(c))) return null;
    const seen = request.visible.find(
      (o) => o.slot === slotId && String(o.value) === String(value),
    );
    if (seen) return seen;
    const o = findOption(slot, c, value);
    return o ? { slot: slotId, value: o.value, label: o.label, key: keyOf(slotId, o.value) } : null;
  };
  const option = concept.option ? optionOf(concept.option.slot, concept.option.value) : null;
  const values = concept.compare
    ? concept.compare.values
        .map((v) => optionOf(concept.compare.slot, v)?.value)
        .filter((v) => v != null)
        .slice(0, BUDGET.maxCompared)
    : [];
  return {
    option,
    compare: values.length >= 2 ? { slot: concept.compare.slot, values } : null,
  };
}

export function resolveAnswers(state, answers, request, partial) {
  state = lens(state);
  const T = partial ? THRESHOLDS.partial : THRESHOLDS.final;
  const p = (a) =>
    a?.type === 'choice' && a.choice !== 'none' ? (a.probabilities?.[a.choice] ?? 0) : 0;
  const yes = (name) => (answers[name]?.noul ?? 0) >= T.yes;
  const actions = [];
  const hints = {};
  // An unaddressed utterance changes nothing; the app stays silent instead of "Sorry, I didn't catch that".
  // A borderline reading counts when the speaker clearly states a choice for the build ("They're
  // coding agents." reads like a remark, but answers a step with certainty).
  const addressedP = answers.intent_addressed?.noul ?? 1;
  const decisive =
    answers.intent_act?.choice === 'decide' &&
    p(answers.intent_act) >= T.take &&
    SLOTS.some((s) => p(answers[`slot_${s.id}`]) >= 0.95);
  const addressed = addressedP >= 0.5 || (!partial && addressedP >= 0.4 && decisive);
  if (!addressed) return { actions, hints, addressed };

  if (!partial) {
    if (yes('intent_reset')) return { actions: [{ type: 'reset' }], hints, addressed };
    if (yes('intent_undo')) return { actions: [{ type: 'undo' }], hints, addressed };
    if (yes('intent_flag')) return { actions: [{ type: 'flag' }], hints, addressed };
    // "Stop." / "Quiet please": only that; nothing else is read into the same words.
    if (yes('intent_quiet') && !yes('intent_resume'))
      return { actions: [{ type: 'voice', on: false }], hints, addressed };
    if (yes('intent_resume')) actions.push({ type: 'voice', on: true });
    if (yes('intent_repeat')) actions.push({ type: 'repeat' });
    if (yes('intent_list')) {
      const named = answers.named_slot;
      // Only a clearly named step is listed; otherwise the options of the current question.
      const slot = named?.type === 'choice' && p(named) >= T.take ? named.choice : null;
      actions.push(slot ? { type: 'list', slot } : { type: 'list' });
    }
    // Only a change of the profile is an action ("Stop." when nothing is being read out is not).
    const listing = Boolean(state.profile?.listOptions);
    if (yes('intent_cannot_see') && !listing)
      actions.push({ type: 'profile', profile: { listOptions: true } });
    else if (yes('intent_can_see') && listing)
      actions.push({ type: 'profile', profile: { listOptions: false } });
  }

  // Several models on one machine: which one this utterance is about. Adding a model ("also run
  // Qwen 27B for 50 users") or singling one out ("switch the second one to vLLM") points the
  // turn's answers at that model; removing one ("drop the second model") changes nothing else.
  let view = state;
  let asked = request.asked;
  if (!partial) {
    const act = p(answers.intent_act) >= T.take ? answers.intent_act.choice : 'decide';
    const deciding = act !== 'ask' && act !== 'compare';
    const named =
      p(answers.intent_member) >= T.take ? memberIndex(answers.intent_member.choice) : null;
    const current = memberOf(state);
    const retarget = (k) => {
      view = { ...state, dep: k, values: project(state.full, k) };
      asked = null; // the step on screen belongs to the other model
    };
    if (deciding && named != null && yes('intent_drop_member'))
      actions.push({ type: 'dropMember', member: named });
    else if (deciding && yes('intent_add_member')) {
      actions.push({ type: 'addMember' });
      retarget(Math.max(current, ...membersOf(state.full)) + 1);
    } else if (named != null && named !== current) {
      actions.push({ type: 'member', member: named });
      retarget(named);
    }
  }
  const setSlots = new Set();
  // Steps that do not apply yet are read last: a step that this utterance's other answers make
  // relevant ("the new Qwen model" opens the Qwen models) is read with the normal threshold.
  const early = (slot) => request.early?.has(slot.id);
  const ordered = [...SLOTS.filter((s) => !early(s)), ...SLOTS.filter(early)];
  let opened = null;
  for (const slot of ordered) {
    const name = `slot_${slot.id}`;
    const a = answers[name];
    if (!a) continue;
    if (slot.kind === 'boolean') {
      // A request for a suggestion counts every time it is made, not only the first time.
      if (yes(name) && (!view.values[slot.id] || slot.requestsSuggestion)) {
        actions.push({ type: 'set', slot: slot.id, value: true });
        setSlots.add(slot.id);
        const named = answers.named_slot;
        if (
          slot.requestsSuggestion &&
          named?.type === 'choice' &&
          p(named) >= T.take &&
          SLOT(named.choice)
        )
          actions.push({ type: 'suggest', slot: named.choice });
      }
      continue;
    }
    const prob = p(a);
    const mapped = request.keys[name]?.[a.choice];
    if (!mapped) continue;
    if (early(slot) && !opened) {
      const values = { ...view.values };
      for (const x of actions)
        if (x.type === 'set' && x.value !== undefined) values[x.slot] = x.value;
      opened = makeContext(values);
    }
    const threshold =
      slot.id === asked ? T.asked : early(slot) && !slot.relevant(opened) ? T.early : T.take;
    if (prob >= threshold) {
      if (mapped.unsupported) {
        if (!partial) actions.push({ type: 'unsupported', slot: slot.id });
      } else if (mapped.alias) {
        // Resolved when the turn is applied, after the other answers ("the newest one that fits").
        actions.push({ type: 'set', slot: slot.id, alias: mapped.alias });
        setSlots.add(slot.id);
      } else {
        // A number step takes the number said ("37 users"), not only the nearest listed one.
        const value = slot.range
          ? statedNumber(slot.range, mapped.value, request.text)
          : mapped.value;
        const bare = slot.assumedWhenBare?.find(
          (x) =>
            String(x.value) === String(value) &&
            x.named.test(request.text) &&
            !x.unless.test(request.text),
        );
        // Saying the machine again outright confirms an assumed one: a decision, not a no-op.
        const confirms =
          !bare &&
          view.assumed?.[slot.id] != null &&
          String(view.assumed[slot.id]) === String(value);
        if (String(value) !== String(view.values[slot.id]) || confirms) {
          // A file format said outright ("the four-bit MLX file") is a request for that file, not
          // only for its precision: refused where it cannot run, never swapped for another.
          const format = slot.derive ? findOption(slot, context(view), value)?.item?.format : null;
          const formatNamed =
            format != null && new RegExp(`\\b${format}\\b`, 'i').test(request.text);
          actions.push({
            type: 'set',
            slot: slot.id,
            value,
            ...(bare ? { assumed: bare.say } : {}),
            ...(formatNamed ? { formatNamed: true } : {}),
          });
          setSlots.add(slot.id);
        }
      }
    } else if (prob >= T.hint && !mapped.unsupported) {
      hints[slot.id] = mapped.value;
    }
  }
  // A step yields to another answered in the same utterance ("50 users" is not also 50 sessions),
  // and to the step on screen whenever that step was answered, even with an option it cannot take
  // ("Chat app." on the usage step is how to reach the local engine, not the app route).
  const answeredOnScreen = (id) =>
    id === asked &&
    (p(answers[`slot_${id}`]) >= T.asked || (answers[`slot_${id}`]?.noul ?? 0) >= T.asked);
  const yielded = new Set();
  for (const slot of SLOTS)
    if (
      setSlots.has(slot.id) &&
      slot.yieldsTo.some((id) => setSlots.has(id) || answeredOnScreen(id))
    ) {
      setSlots.delete(slot.id);
      yielded.add(slot.id);
      actions.splice(
        actions.findIndex((x) => x.type === 'set' && x.slot === slot.id),
        1,
      );
    }
  // Typed answers about how a step was spoken of (schema.json): a second answer for a step that
  // takes several, a preference rather than a must, a route compared or only mentioned rather than
  // chosen, one number heard by two steps (a split, or twin steps of different routes).
  const setOf = (id) =>
    actions.find((x) => x.type === 'set' && x.slot === id && x.value !== undefined);
  const unset = (id) => {
    const i = actions.findIndex((x) => x.type === 'set' && x.slot === id);
    if (i >= 0) actions.splice(i, 1);
    setSlots.delete(id);
  };
  const typed = (name) => (p(answers[name]) >= T.take ? answers[name].choice : null);
  let typedCompare = null;
  for (const slot of SLOTS) {
    const name = `slot_${slot.id}`;
    if (slot.multi) {
      const also = answers[`${name}_also`];
      const mapped =
        also?.type === 'choice' && p(also) >= T.take ? request.keys[name]?.[also.choice] : null;
      const first = setOf(slot.id);
      if (mapped?.value !== undefined) {
        if (first && !String(first.value).split(',').includes(String(mapped.value)))
          first.value = `${first.value},${mapped.value}`;
        else if (!first && String(mapped.value) !== String(view.values[slot.id])) {
          actions.push({ type: 'set', slot: slot.id, value: mapped.value });
          setSlots.add(slot.id);
        }
      }
    }
    if (slot.strength) {
      const a = setOf(slot.id);
      const prefer = typed(`strength_${slot.id}`) === 'prefer';
      const soft = a && slot.strength.soften?.[a.value];
      // A preference softens the answer, or moves it to the step that holds preferences
      // ("SSO would be nice" is not a requirement that excludes plans).
      if (a && prefer && slot.strength.preferSlot) {
        unset(slot.id);
        actions.push({ type: 'set', slot: slot.strength.preferSlot, value: a.value });
        setSlots.add(slot.strength.preferSlot);
      } else if (soft && prefer) a.value = soft;
    }
    const stance = slot.stance && !partial ? typed(`stance_${slot.id}`) : null;
    if (stance === 'compared' || stance === 'mentioned') {
      const said = Object.entries(answers[name]?.probabilities ?? {})
        .map(([k, prob]) => ({ prob, mapped: request.keys[name]?.[k] }))
        .filter((x) => x.mapped?.value !== undefined && x.prob >= T.hint)
        .sort((x, y) => y.prob - x.prob)
        .map((x) => String(x.mapped.value));
      unset(slot.id);
      const current = view.values[slot.id];
      const values = [...new Set([...said, ...(current != null ? [String(current)] : [])])];
      if (stance === 'compared' && values.length >= 2)
        typedCompare = { slot: slot.id, values: values.slice(0, BUDGET.maxCompared) };
    }
  }
  for (const split of CONVERSATION.splits ?? []) {
    const named = typed(`split_${split.id}`);
    const winner = split.slots.includes(named) ? named : named === 'unclear' ? split.unclear : null;
    const sets = split.slots.map(setOf).filter(Boolean);
    if (!winner || !sets.length) continue;
    const n = (sets.find((a) => a.slot === winner) ?? sets[0]).value;
    for (const a of sets) if (a.slot !== winner && Number(a.value) === Number(n)) unset(a.slot);
    if (!setOf(winner) && SLOT(winner).option(context(view), n)) {
      actions.push({ type: 'set', slot: winner, value: n });
      setSlots.add(winner);
    }
  }
  const routeNow = setOf('route')?.value ?? view.values.route;
  const routesNow = activeRoutes({
    ...view.values,
    route: routeNow,
    legs: setOf('legs')?.value ?? view.values.legs,
  });
  if (routeNow)
    for (const slot of SLOTS)
      if (slot.twin && setSlots.has(slot.id) && setSlots.has(slot.twin))
        for (const id of [slot.id, slot.twin]) if (!inRouteOf(id, routesNow)) unset(id);
  // Below-threshold readings per slot, best first: evidence for rules 4c and 11 below.
  const unsure = (slot) => {
    const a = answers[`slot_${slot.id}`];
    if (a?.type !== 'choice' || setSlots.has(slot.id) || yielded.has(slot.id)) return [];
    return (
      Object.entries(a.probabilities ?? {})
        .map(([k, prob]) => ({ k, prob, mapped: request.keys[`slot_${slot.id}`]?.[k] }))
        .filter((x) => x.mapped?.value !== undefined && x.prob >= T.hint)
        // An option that cannot be chosen (it was already explained why) is not worth asking about.
        .filter((x) => !findOption(slot, context(view), x.mapped.value)?.disabled)
        .filter((x) => String(x.mapped.value) !== String(view.values[slot.id]))
        .sort((x, y) => y.prob - x.prob)
    );
  };

  if (!partial) {
    // Conflict rules between slot answers and navigation intents. They are generic: they say how to
    // read an utterance, not what a particular phrase means.
    const top = (name) =>
      p(answers[name]) >= T.take ? { value: answers[name].choice, p: p(answers[name]) } : null;
    const act = top('intent_act')?.value ?? 'decide';
    let focus = act === 'navigate' ? top('intent_focus') : null;
    // A concept the question fits better ("What's quantization?") wins over inspecting an option;
    // a concept that is an option ("Why llama.cpp?") opens that option's card as well, unless the
    // speaker is deciding.
    const explainAnswer = top('intent_explain');
    const concept = explainAnswer ? entryOf(explainAnswer.value) : null;
    const shows =
      concept && act !== 'decide' ? conceptView(concept, state, request) : { option: null };
    const inspectCandidate = act === 'ask' ? top('intent_inspect') : null;
    const inspectAnswer =
      inspectCandidate && !(explainAnswer && explainAnswer.p > inspectCandidate.p)
        ? inspectCandidate
        : null;
    let inspected = inspectAnswer
      ? request.visible.find((o) => o.key === inspectAnswer.value)
      : (shows.option ?? null);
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
      // A request for a suggestion ("which one is fastest?") is not a request to compare everything.
      const advised = actions.some((a) => a.type === 'set' && SLOT(a.slot)?.requestsSuggestion);
      const meant =
        !first && !advised && p(answers.compare_slot) >= T.hint
          ? { value: answers.compare_slot.choice }
          : null;
      if (meant) {
        const c = context(state);
        const values = optionsOf(SLOT(meant.value), c)
          .filter((o) => !o.disabled)
          .slice(0, BUDGET.maxCompared)
          .map((o) => o.value);
        if (values.length >= 2) compare = { slot: meant.value, values };
      }
    }
    // A route (or other step with a stance) said to be compared, without naming two options in a
    // way the generic compare questions caught ("an app or my own computer?").
    if (!compare && typedCompare) compare = typedCompare;
    // A concept that compares options ("Q4_K_M vs Q8?") shows them side by side.
    if (!compare && shows.compare && !inspectAnswer) compare = shows.compare;
    // 0. Navigation only counts when the speech act is navigation (see intent_act above).
    // 1. Comparing names two or more options, so it outranks inspecting one or revisiting a step.
    if (compare) inspected = focus = null;
    // 2. Inspecting and revisiting the same step: keep the more probable reading.
    if (focus && inspected && inspected.slot === focus.value) {
      if ((inspectAnswer ?? explainAnswer).p >= focus.p) focus = null;
      else inspected = null;
    }
    // 11. A topic step (`mentionSelects`) that is still open is chosen when one of its options is
    //     asked about: "What Qwen models are there?" opens the Qwen models, not the family's card.
    //     Once the step is answered, or hidden by a later choice, asking about an option opens it.
    if (inspected && SLOT(inspected.slot).mentionSelects) {
      const slot = SLOT(inspected.slot);
      if (slot.relevant(context(view)) && view.values[slot.id] == null) {
        if (!setSlots.has(slot.id)) {
          actions.push({ type: 'set', slot: slot.id, value: inspected.value });
          setSlots.add(slot.id);
        }
        inspected = null;
      }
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
    // 5. Prefer the non-destructive reading: no clear when the same turn navigates or sets that
    //    step, and none while asking or comparing ("What engine?" is not "remove the model").
    const cleared = act === 'ask' || act === 'compare' ? null : top('intent_clear');
    // Removing one model of several is not also removing a step of the model in view.
    const dropping = actions.some((a) => a.type === 'dropMember');
    if (cleared && !dropping && !setSlots.has(cleared.value) && !focus && !inspected && !compare)
      actions.push({ type: 'clear', slot: cleared.value });
    if (focus) actions.push({ type: 'focus', slot: focus.value });
    if (inspected) actions.push({ type: 'inspect', slot: inspected.slot, value: inspected.value });
    if (compare) actions.push({ type: 'compare', ...compare });
    // 4c. Corroboration: a choice below threshold counts when the speaker is deciding and another
    //     question independently names the same option ("Qwen Next on a MacBook" → Qwen3-Next).
    if (act === 'decide') {
      const named = [top('intent_inspect'), top('compare_first')]
        .filter(Boolean)
        .map((x) => x.value);
      for (const slot of SLOTS) {
        const best = unsure(slot)[0];
        if (best && named.includes(best.k)) {
          actions.push({ type: 'set', slot: slot.id, value: best.mapped.value });
          setSlots.add(slot.id);
        }
      }
    }
    // A question about one fact of the build is answered from that fact (rules 6 and 7 yield to
    // it); a concept that fits the question better ("Why llama.cpp?") wins over the fact.
    const factAnswer = act === 'ask' ? top('intent_fact') : null;
    const fact =
      factAnswer && !(explainAnswer && explainAnswer.p > factAnswer.p)
        ? request.facts[factAnswer.value]
        : null;
    if (fact) {
      actions.push({ type: 'fact', ...fact });
      inspected = null;
      for (let i = actions.length - 1; i >= 0; i--)
        if (actions[i].type === 'inspect') actions.splice(i, 1);
    }
    // 6. A general detail request yields to a question about one specific option, fact or term,
    //    and to "go on" after being quiet (carry on talking, not "tell me more").
    const resumed = actions.some((a) => a.type === 'voice' && a.on);
    if (!inspected && !compare && !fact && !resumed && !concept) {
      if (yes('intent_more_detail')) actions.push({ type: 'detail', delta: 1 });
      else if (yes('intent_less_detail')) actions.push({ type: 'detail', delta: -1 });
    }
    // 7. Conversation: a glossary question outranks small talk. Small talk counts when it is the
    //    speech act, or when nothing in the build was chosen or navigated ("What can you do?").
    //    Chatting back is only worth it when the speaker clearly talks to the assistant; a remark
    //    to someone else in the room must not get an answer.
    const addressedP = answers.intent_addressed?.noul ?? 1;
    const actP = p(answers.intent_act);
    const social = top('intent_social');
    // A remark or question about the assistant itself ("So why did you even offer it?") counts as
    // talking to it when the speech act is clearly social, or clearly a question with recognised
    // small talk in it.
    const aimedAtAssistant =
      (act === 'social' || (act === 'ask' && social)) &&
      actP >= CONVERSATION.confidentlyAddressed &&
      addressedP >= 0.5;
    // A technical statement about the domain is talk to the assistant even when only probably
    // addressed ("I'm looking to do some inference engine hill climbing" right after "Hey").
    const onTopic =
      addressedP >= 0.5 &&
      (answers.literacy?.score ?? 0) >= CONVERSATION.onTopic.literacyFrom &&
      (act === 'decide' || act === 'ask');
    const chatty = addressedP >= CONVERSATION.confidentlyAddressed || aimedAtAssistant || onTopic;
    // The concept is explained beside the card or comparison it opened, never beside another one.
    const ownView =
      (!inspected || inspected === shows.option) && (!compare || compare === shows.compare);
    const building = actions.some((a) =>
      [
        'set',
        'unsupported',
        'clear',
        'focus',
        'inspect',
        'compare',
        'fact',
        'list',
        'addMember',
        'member',
        'dropMember',
      ].includes(a.type),
    );
    if (concept && ownView && !fact)
      actions.push({ type: 'explain', term: concept.id, why: yes('intent_explain_why') });
    // Recognised small talk is answered whether the act reads as social, a question or "other"
    // ("Can you help me with that?"); the off-topic reply is for remarks nothing recognises.
    else if (chatty && social && !building && ['social', 'ask', 'other'].includes(act))
      actions.push({ type: 'social', kind: social.value });
    // A goal the builder serves with several steps ("inference engine hill climbing") gets its own
    // answer: what the tool offers for it, and where to start.
    // Guards (conversation.guards): a typed question about the turn itself, such as actual records
    // being pasted or read out, answered with the guard's line. Nothing in it is asked for.
    for (const g of CONVERSATION.guards ?? [])
      if (yes(`guard_${g.id}`)) actions.push({ type: 'guard', id: g.id });
    const goal = top('intent_goal');
    if (goal && CONVERSATION.goals?.some((g) => g.id === goal.value))
      actions.push({ type: 'goal', kind: goal.value });
    // 8. Something said about the situation that no step captures is kept as a note.
    if (
      act === 'decide' &&
      !goal &&
      yes('intent_uncaptured') &&
      !actions.some((a) => a.type === 'profile')
    )
      actions.push({ type: 'noted', text: request.text });
    // 11. Confirmation of what the assistant just asked ("Did you mean a chat app?" "Yes.").
    if (
      state.pending?.values.length === 1 &&
      yes('intent_confirm') &&
      !setSlots.has(state.pending.slot)
    ) {
      // A confirmed mishearing is offered to the dictionary ("chatter up" → "Chat app").
      actions.push({
        type: 'set',
        slot: state.pending.slot,
        value: state.pending.values[0],
        ...(state.pending.heard ? { learn: state.pending.heard } : {}),
      });
      setSlots.add(state.pending.slot);
    }
    // 12. Unsure instead of silent: ask about the likeliest readings of a step that was not decided —
    //     two close options, or one option of the step on screen — even when other steps were
    //     decided in the same turn; failing that, an option on screen that the words sound like.
    const substantive = () => actions.some((a) => !['repeat', 'noted'].includes(a.type));
    const navigating = actions.some((a) =>
      ['focus', 'inspect', 'compare', 'fact', 'clear', 'dropMember'].includes(a.type),
    );
    if (!navigating && (act === 'decide' || act === 'other' || act === 'social')) {
      const candidates = SLOTS.map((slot) => ({ slot, top: unsure(slot) }))
        .filter((x) => x.top.length >= 2 || (x.top.length === 1 && x.slot.id === asked))
        .sort((x, y) => y.top[0].prob - x.top[0].prob)[0];
      if (candidates)
        actions.push({
          type: 'clarify',
          slot: candidates.slot.id,
          values: candidates.top.slice(0, 2).map((x) => x.mapped.value),
        });
      else if (
        !substantive() &&
        answers.sounds_like?.type === 'choice' &&
        p(answers.sounds_like) >= T.sounds
      ) {
        // Clearly the same words ("API." for "API from my code"): take it; otherwise ask.
        const heardAs = request.sounds[answers.sounds_like.choice];
        if (heardAs && p(answers.sounds_like) >= T.yes)
          actions.push({ type: 'set', slot: heardAs.slot, value: heardAs.value });
        else if (heardAs)
          actions.push({
            type: 'clarify',
            slot: heardAs.slot,
            values: [heardAs.value],
            heard: request.text,
          });
      }
    }
    // A clarifying question replaces small talk read into the same words ("Chat up." is not "hi").
    if (actions.some((a) => a.type === 'clarify'))
      for (let i = actions.length - 1; i >= 0; i--)
        if (actions[i].type === 'social') actions.splice(i, 1);
    // 9. Clearly addressed, but neither a choice, a command, nor recognised small talk: off topic.
    if (chatty && !substantive() && (act === 'other' || act === 'social'))
      actions.push({ type: 'offtopic' });
    // 10. Nothing to act on and only probably addressed: stay silent instead of "Sorry, I missed that".
    if (!actions.length && !chatty) return { actions, hints, addressed: false };
    if (answers.literacy?.type === 'score')
      actions.push({ type: 'literacy', score: answers.literacy.score });
  }
  return { actions, hints, addressed };
}

/**
 * Interpret one utterance with Jev. `ask(body)` posts a request and returns Jev's JSON. When the
 * full request would exceed the token budget, a first pass asks which slots the utterance touches
 * and the second pass only asks those (plus the step on screen).
 */
export async function interpret(state, text, vm, ask, { partial = false } = {}) {
  let request = jevRequest(state, text, vm);
  let routed = null;
  if (request.tokens > BUDGET.requestTokens) {
    const first = await ask(routeRequest(state, text));
    routed = new Set(
      SLOTS.filter(
        (s) => (first.answers?.[`route_${s.id}`]?.noul ?? 0) >= BUDGET.routeThreshold,
      ).map((s) => s.id),
    );
    if (request.asked) routed.add(request.asked);
    request = jevRequest(state, text, vm, { only: routed });
  }
  const data = await ask(request.body);
  const resolved = resolveAnswers(state, data.answers ?? {}, request, partial);
  return { ...resolved, data, request, routed: routed ? [...routed] : null };
}

/**
 * Click actions: "set:slot:value", "clear:slot", "focus:slot", "close", "reset", "undo". A step of
 * another model on the machine is named `slot@d1` ("set:users@d1:50", "focus:model@d1"): that
 * model comes into view first. "dep:d1" brings a model into view, "add" adds one, "drop:d1"
 * removes one.
 */
export function parseAction(state, action) {
  // A value may itself hold colons (an offer id such as "runpod:h100-80gb:…").
  const [verb, target, ...rest] = action.split(':');
  const raw = rest.join(':');
  const [slotId, memberName] = String(target ?? '').split('@');
  const member = memberName != null ? memberIndex(memberName) : null;
  const into = member != null && member !== memberOf(state) ? [{ type: 'member', member }] : [];
  if (verb === 'set') {
    const slot = SLOT(slotId);
    const opt = findOption(slot, context({ ...state, dep: member ?? memberOf(state) }), raw);
    return [...into, { type: 'set', slot: slotId, value: opt ? opt.value : raw }];
  }
  if (verb === 'clear') return [...into, { type: 'clear', slot: slotId }];
  if (verb === 'focus') return [...into, { type: 'focus', slot: slotId }];
  if (verb === 'detail') return [{ type: 'detail', delta: Number(slotId) }];
  // "explain:kv_cache" opens a concept in the Explain panel; "explain:index" lists them all.
  if (verb === 'explain')
    return [{ type: 'explain', term: target && target !== 'index' ? target : null, via: 'click' }];
  if (verb === 'dep') return [{ type: 'member', member: memberIndex(target) }];
  if (verb === 'add') return [{ type: 'addMember' }];
  if (verb === 'drop') return [{ type: 'dropMember', member: memberIndex(target) }];
  return [{ type: verb }];
}

// ---------- actions → state ----------
function invalidate(next, events) {
  for (let pass = 0; pass < 5; pass++) {
    const c = context(next);
    let dropped = false;
    for (const slot of SLOTS) {
      const v = next.values[slot.id];
      // Answers to steps of another route are parked, not dropped: switching back restores them.
      if (v == null || !slot.inRoute(c)) continue;
      const opt = slot.kind === 'boolean' ? null : findOption(slot, c, v);
      const valid =
        (slot.relevant(c) || slot.static) && (slot.kind === 'boolean' || (opt && !opt.disabled));
      if (!valid) {
        delete next.values[slot.id];
        events.push({ type: 'dropped', slot: slot.id, value: v });
        dropped = true;
      }
    }
    if (!dropped) return;
  }
}

const matches = (option, match) =>
  Object.entries(match ?? {}).every(([k, v]) => String(option.item?.[k]) === String(v));

/** The owner an answer belongs to (a model's family), per the step's `belongsTo`; null if none. */
const ownerOf = (slot, c, value) =>
  slot.belongsTo ? (findOption(slot, c, value)?.item?.[slot.belongsTo.field] ?? null) : null;

/**
 * Stated preferences fill later steps ("full precision" before any version is on screen): a slot
 * with `derive` takes an enabled option matching the preference option's `match` fields, the one
 * its `derive.prefer` conditions favour (domain.js derivePick).
 * The speaker hears why when the preference was just stated or the step just became relevant.
 */
function derive(prev, next, events, explicit) {
  const setNow = new Set(events.filter((e) => e.type === 'set').map((e) => e.slot));
  for (const slot of SLOTS) {
    // A step with exactly one possible answer is answered ("only one engine runs this version").
    if (slot.autoSingle) {
      const c = context(next);
      if (!slot.relevant(c) || next.values[slot.id] != null) continue;
      const enabled = slot.options(c).filter((o) => !o.disabled);
      if (enabled.length === 1) {
        next.values[slot.id] = enabled[0].value;
        events.push({ type: 'derived', slot: slot.id, value: enabled[0].value, single: true });
      }
      continue;
    }
    if (!slot.derive) continue;
    const c = context(next);
    const prefSlot = SLOT(slot.derive.preference);
    const pref = next.values[prefSlot.id];
    // A file the speaker named that cannot run here stays refused (`declined`) until another
    // answer replaces the preference or the step is decided: no later turn swaps in another file.
    const dk = keyFor(slot.id, memberOf(next));
    const declinedFor = next.declined?.[dk];
    const named = events.find((e) => e.refused === slot.id && e.formatNamed);
    if (
      declinedFor !== undefined &&
      !named &&
      (pref == null || String(declinedFor) !== String(pref) || next.values[slot.id] != null)
    ) {
      next.declined = { ...next.declined };
      delete next.declined[dk];
    }
    if (pref == null || !slot.relevant(c)) continue;
    if (named) next.declined = { ...next.declined, [dk]: String(pref) };
    const prefOption = findOption(prefSlot, c, pref);
    const match = prefOption?.[slot.derive.match];
    const current = next.values[slot.id];
    // Choosing the step directly replaces a preference it contradicts.
    if (explicit.has(slot.id)) {
      const chosen = findOption(slot, c, current);
      if (chosen && !matches(chosen, match)) delete next.values[prefSlot.id];
      continue;
    }
    const prefChanged = setNow.has(prefSlot.id);
    if (current != null && !prefChanged) continue;
    const notify = prefChanged || !slot.relevant(context(prev));
    const candidates = slot.options(c).filter((o) => matches(o, match));
    const pick = slot.derivePick(
      c,
      candidates.filter((o) => !o.disabled),
    );
    if (!named && next.declined?.[dk] !== undefined) continue;
    if (pick && named) {
      // The file asked for cannot run here: say so (the refusal stays) and offer the other.
      events.push({
        type: 'note',
        text: phrases.say('reply.format_alternative', {
          ...c,
          because: prefOption.spoken,
          alternative: pick.spoken ?? pick.label,
        }),
      });
    } else if (pick) {
      if (String(pick.value) === String(current)) continue;
      next.values[slot.id] = pick.value;
      // The preference answers the step: a reading of it refused this turn ("the 4-bit MLX one"
      // on an NVIDIA card, for "the 4-bit version") is moot, so its note is not said.
      const refused = events.findIndex((e) => e.refused === slot.id);
      if (refused >= 0) events.splice(refused, 1);
      events.push({
        type: 'derived',
        slot: slot.id,
        value: pick.value,
        because: prefOption.spoken,
      });
    } else if (notify) {
      if (candidates.length) events.push({ type: 'note', text: candidates[0].disabled });
      else
        events.push({
          type: 'note',
          text: phrases.say('reply.derive_missing', { ...c, because: prefOption.spoken }),
        });
    }
  }
}

/**
 * The answers of a shared or imported build that the steps actually accept: each value must be
 * one of its step's options for the answers kept so far (a version only where its machine and
 * engine allow it, a number inside its range), the step must be relevant, and the option enabled.
 * Passes repeat until nothing more is accepted, so a step is judged after the answers it depends
 * on whatever their order. Answers of every member model are checked in their own projection.
 * Anything else (unknown steps, free text, values the catalog does not offer) is dropped.
 */
export function sharedBuild(full) {
  const input = full ?? {};
  let out = {};
  const map = {}; // member index in the input → index in the result
  let last = 0;
  for (const k of membersOf(input)) {
    if (k !== 0 && last + 1 >= MAX_MEMBERS) break; // at most the group's maximum
    const wanted = project(input, k);
    const kept = {};
    const banned = new Set();
    for (let changed = true; changed;) {
      changed = false;
      for (let progress = true; progress;) {
        progress = false;
        for (const slot of SLOTS) {
          const v = wanted[slot.id];
          if (kept[slot.id] !== undefined || banned.has(slot.id) || v == null || v === false)
            continue;
          if (!(typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string')) continue;
          if (typeof v === 'string' && v.length > 160) continue;
          // An answer is judged with itself present, as it is in a live build: a step that is
          // relevant because it was answered (`needs`) needs no replay of the interview. Only a
          // value the step offers is ever put into a context: an unknown one is rejected first.
          const base = makeContext({ ...kept });
          let value = sharedValue(slot, base, v);
          if (value === undefined && !slot.finalValue) {
            const known = findOption(slot, base, v);
            if (known && !known.disabled && known.value !== false && known.value != null)
              value = sharedValue(
                slot,
                makeContext({ ...kept, [slot.id]: known.value }),
                known.value,
              );
          }
          if (value === undefined) continue;
          kept[slot.id] = value;
          progress = true;
        }
      }
      // Dependent rules, judged against the final projection: an answer accepted early stays only
      // if its step still takes it once every other answer is in place (a model of another family).
      const c = makeContext({ ...kept });
      for (const slot of SLOTS) {
        if (kept[slot.id] === undefined) continue;
        const owner = ownerOf(slot, c, kept[slot.id]);
        const link = slot.belongsTo;
        const foreign =
          link &&
          kept[link.slot] != null &&
          owner != null &&
          String(owner) !== String(kept[link.slot]);
        if (foreign || sharedValue(slot, c, kept[slot.id]) === undefined) {
          delete kept[slot.id];
          banned.add(slot.id);
          changed = true;
        }
      }
    }
    // Members that hold no answer of their own (a model added and never answered) leave no gap.
    if (k !== 0 && !Object.keys(kept).some(isMemberSlot)) continue;
    const target = k === 0 ? 0 : ++last;
    map[k] = target;
    out = embed(out, target, kept);
  }
  return { values: out, map };
}

export const validShared = (full) => sharedBuild(full).values;

/** The canonical value a step takes for `v` (never the raw string), or undefined. */
function sharedValue(slot, c, v) {
  if (slot.finalValue) {
    const value = slot.finalValue(v);
    return value !== undefined && c.values.route === 'hybrid' ? value : undefined;
  }
  if (!slot.static && !slot.relevant(c)) return undefined;
  const opt = findOption(slot, c, v);
  if (!opt || opt.disabled) return undefined;
  if (opt.value === false || opt.value == null) return undefined;
  return opt.value;
}

/**
 * The assumed-hardware marks of a build that still describe its answers: the step's value is the
 * one a bare name stands for. Anything else is a stated answer.
 */
export function validAssumed(assumed, values) {
  const out = {};
  for (const [id, v] of Object.entries(assumed ?? {})) {
    const slot = SLOT(id);
    if (
      slot?.assumedWhenBare?.some((x) => String(x.value) === String(v)) &&
      String(values?.[id]) === String(v)
    )
      out[id] = values[id];
  }
  return out;
}

/**
 * The refused files of a build that still hold: the step belongs to a model that is kept, it is
 * still undecided there, and the preference it was refused for is still that model's answer.
 * `map` carries the model numbers of the input to those of `values`.
 */
export function validDeclined(declined, values, map = { 0: 0 }) {
  const out = {};
  for (const [key, v] of Object.entries(declined ?? {})) {
    const { id, k } = splitKey(key);
    const slot = SLOT(id);
    const target = map[k];
    if (!slot?.derive || target === undefined || typeof v !== 'string') continue;
    const view = project(values, target);
    if (view[id] == null && String(view[slot.derive.preference]) === v) out[keyFor(id, target)] = v;
  }
  return out;
}

/** What a share link and the exported JSON carry: accepted answers, assumed ones, refused files. */
export function shareOf(state) {
  const { values, map } = sharedBuild(state.values);
  return {
    values,
    assumed: validAssumed(state.assumed, values),
    declined: validDeclined(state.declined, values, map),
    // The member in view, under the numbers `values` now carries (members are renumbered).
    dep: map[memberOf(state)] ?? 0,
  };
}

/** A shared build opened as a new turn through the engine's own checks; null when nothing holds. */
export function openBuild(state, data) {
  const { values, map } = sharedBuild(data?.values);
  if (!Object.keys(values).length) return null;
  const assumed = validAssumed(data?.assumed, values);
  const declined = validDeclined(data?.declined, values, map);
  const dep = Number.isInteger(data?.dep) ? (map[data.dep] ?? 0) : 0;
  return applyTurn({ ...state, values, assumed, declined, dep }, []).state;
}

export function applyTurn(state, actions) {
  state = lens(state);
  let next = {
    ...state,
    values: { ...state.values },
    past: state.past,
    hints: {},
    notes: state.notes ?? [],
    pending: null, // a "Did you mean …?" only stays open for the next turn
  };
  const events = [];
  // The same action can arrive more than once in a turn (each partial transcript re-reads the
  // utterance; the final pass reads it again): apply it once.
  const queue = [...new Map(actions.map((a) => [JSON.stringify(a), a])).values()];
  const before = JSON.stringify(state.full);
  /** Bring member k (another model on the machine) into view; the one in view is written back. */
  const switchTo = (k) => {
    next.full = embed(next.full, memberOf(next), next.values);
    next.dep = k;
    next.values = project(next.full, k);
  };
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
        // Start over lands on the same first screen as a fresh visit (QA 33): the literacy guess
        // from clicks starts again too; what the person set themselves (detail, mute) stays.
        next = {
          ...initialState(),
          full: {},
          detailOverride: state.detailOverride,
          profile: state.profile ?? initialState().profile,
          muted: state.muted,
        };
        events.push(a);
      } else if (a.type === 'undo') {
        if (next.past.length) {
          // The model in view stays in view if it still exists after undoing.
          const full = { ...next.past.at(-1) };
          const k = membersOf(full).includes(memberOf(next)) ? memberOf(next) : 0;
          next.full = full;
          next.dep = k;
          next.values = project(full, k);
          next.past = next.past.slice(0, -1);
          const pa = next.pastAssumed ?? [];
          const pd = next.pastDeclined ?? [];
          const parallel = pa.length === next.past.length + 1 && pd.length === next.past.length + 1;
          next.assumed = parallel ? pa.at(-1) : {};
          next.declined = parallel ? pd.at(-1) : {};
          next.pastAssumed = parallel ? pa.slice(0, -1) : [];
          next.pastDeclined = parallel ? pd.slice(0, -1) : [];
          events.push(a);
        } else events.push({ type: 'note', text: phrases.say('reply.nothing_to_undo') });
        next.focus = next.inspect = next.compare = null;
        navigated = true;
      } else if (a.type === 'set') {
        const slot = SLOT(a.slot);
        // An option's side effect never overrides what the speaker said explicitly in the same turn.
        if (a.fromEffect && explicit.has(a.slot)) continue;
        if (a.alias !== undefined) {
          deferredAliases.push(a);
          continue;
        }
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
          events.push({
            type: 'note',
            text: opt.disabled,
            refused: a.slot,
            ...(a.formatNamed ? { formatNamed: true } : {}),
          });
          continue;
        }
        // Already set to this value in this turn (e.g. an alias resolving to the value just set).
        if (touched.has(a.slot) && String(next.values[a.slot]) === String(opt.value)) continue;
        if (!a.fromEffect) explicit.add(a.slot);
        if (!a.fromEffect && slot.literacy != null)
          next.literacy = 0.5 * next.literacy + 0.5 * slot.literacy;
        if (slot.kind === 'choice')
          queue.push(
            ...slot.effects(c, opt).map((x) => ({ ...x, fromEffect: true, cause: a.slot })),
          );
        if (opt.note) events.push({ type: 'note', text: opt.note });
        if (opt.screenNote) events.push({ type: 'note', text: opt.screenNote, screen: true });
        if (!opt.transient) {
          next.values[a.slot] = opt.value;
          touched.add(a.slot);
          // A bare name ("a MacBook") picks an example machine, said so and marked until stated.
          if (a.assumed) {
            next.assumed = { ...next.assumed, [a.slot]: opt.value };
            events.push({ type: 'note', text: phrases.say(a.assumed) });
          } else if (next.assumed?.[a.slot] != null) {
            next.assumed = { ...next.assumed };
            delete next.assumed[a.slot];
          }
          events.push({
            type: 'set',
            slot: a.slot,
            value: opt.value,
            ...(a.cause ? { cause: a.cause } : {}),
          });
          if (a.learn)
            events.push({
              type: 'learn',
              heard: a.learn,
              slot: a.slot,
              value: opt.value,
              label: opt.label,
            });
          queue.push(
            ...slot
              .onSet(c, opt.value)
              .filter((x) => next.values[x.slot] == null)
              .map((x) => ({ ...x, fromEffect: true })),
          );
        }
        if (next.focus === a.slot) next.focus = null;
      } else if (a.type === 'clear') {
        deferredClears.push(a); // applied after every set and side effect of this turn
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
        next.inspect = next.compare = next.focus = next.explain = null;
        navigated = true;
      } else if (a.type === 'explain') {
        // The Explain panel shows the concept (or the index of concepts) until closed.
        next.explain = { id: a.term ?? null };
        events.push(a);
        navigated = true;
      } else if (a.type === 'guard') {
        events.push({
          type: 'note',
          text: prompt(CONVERSATION.guards.find((g) => g.id === a.id).say, context(next)),
        });
      } else if (a.type === 'unsupported') {
        events.push({ type: 'note', text: SLOT(a.slot).unsupported.say(c) });
      } else if (a.type === 'literacy') {
        next.literacy = 0.5 * next.literacy + 0.5 * a.score;
      } else if (a.type === 'detail') {
        next.detailOverride = Math.max(1, Math.min(5, detailOf(next) + a.delta));
        events.push(a);
      } else if (a.type === 'profile') {
        next.profile = { ...(next.profile ?? initialState().profile), ...a.profile };
        events.push(a);
      } else if (a.type === 'voice') {
        next.muted = !a.on;
        events.push(a);
      } else if (a.type === 'noted') {
        next.notes = [...next.notes, a.text].slice(-CONVERSATION.maxNotes);
        events.push(a);
      } else if (a.type === 'clarify') {
        next.pending = { slot: a.slot, values: a.values, heard: a.heard ?? null };
        next.focus = a.slot; // its options on screen, and the lower on-screen threshold applies
        events.push(a);
        navigated = true;
      } else if (a.type === 'addMember') {
        // Another model on the same machine: a new member comes into view, its steps open.
        const ks = membersOf(fullValues(next));
        if (ks.length >= MAX_MEMBERS) {
          events.push({
            type: 'note',
            text: phrases.say('reply.member.full', { max: MAX_MEMBERS }),
          });
          continue;
        }
        const k = Math.max(memberOf(next), ...ks) + 1;
        switchTo(k);
        next.focus = next.inspect = next.compare = null;
        events.push({ type: 'addMember', member: k });
        navigated = true;
      } else if (a.type === 'member') {
        if (a.member === memberOf(next) || !membersOf(fullValues(next)).includes(a.member))
          continue;
        switchTo(a.member);
        next.focus = next.inspect = next.compare = null;
        events.push(a);
        navigated = true;
      } else if (a.type === 'dropMember') {
        const full = fullValues(next);
        const cur = memberOf(next);
        const ks = [...new Set([...membersOf(full), cur])];
        if (!ks.includes(a.member)) continue;
        if (ks.length < 2) {
          events.push({ type: 'note', text: phrases.say('reply.member.only') });
          continue;
        }
        const name = c.members.find((m) => m.index === a.member)?.name ?? null;
        const k = cur === a.member ? Math.max(0, cur - 1) : cur > a.member ? cur - 1 : cur;
        next.full = removeMember(full, a.member);
        // A refused file belongs to its model: later models move up with theirs.
        next.declined = removeMember(next.declined ?? {}, a.member);
        next.dep = k;
        next.values = project(next.full, k);
        next.focus = next.inspect = next.compare = null;
        events.push({ type: 'dropMember', member: a.member, name });
        navigated = true;
      } else {
        events.push(a); // flag, repeat: handled by the app; social, explain, offtopic: narration
      }
    }
  };
  drain();
  for (const a of deferredAliases) {
    const alias = SLOT(a.slot)
      .aliases(context(next))
      .find((x) => x.value === a.alias);
    if (alias?.resolve == null) continue;
    queue.push({ type: 'set', slot: a.slot, value: alias.resolve });
    // An alias that corrects the speaker (a MacBook Pro "with an Ultra chip") says so once.
    const once = `alias:${a.slot}:${a.alias}`;
    if (alias.say && !(next.told ?? []).includes(once)) {
      events.push({ type: 'note', text: alias.say });
      next.told = [...(next.told ?? []), once];
    }
  }
  drain();
  // Prefer the non-destructive reading: never remove a step that this same turn set.
  for (const a of deferredClears) {
    if (touched.has(a.slot) || next.values[a.slot] == null) continue;
    delete next.values[a.slot];
    events.push(a);
  }

  // An answer that belongs to another step's answer (a model to its family): a family set this
  // turn drops a model of another family, unless this turn chose that model, which then sets it.
  for (const slot of SLOTS) {
    const link = slot.belongsTo;
    const v = next.values[slot.id];
    const owner = link && next.values[link.slot];
    if (!link || v == null || owner == null || !touched.has(link.slot)) continue;
    const own = ownerOf(slot, context(next), v);
    if (own == null || String(own) === String(owner)) continue;
    if (explicit.has(slot.id)) next.values[link.slot] = own;
    else {
      delete next.values[slot.id];
      events.push({ type: 'dropped', slot: slot.id, value: v });
    }
  }

  // A change to the shared steps (another machine) can leave another model's answers invalid.
  const cur = memberOf(next);
  for (const k of membersOf(fullValues(next)))
    if (k !== cur) {
      switchTo(k);
      invalidate(next, events);
    }
  if (memberOf(next) !== cur) switchTo(cur);
  invalidate(next, events);
  derive(state, next, events, explicit);
  invalidate(next, events);
  // "Best quality." both set the preference (which derived the version) and half-matched a version:
  // the step is decided now, so asking about it again is moot.
  const moot = events.findIndex(
    (e) => e.type === 'clarify' && events.some((d) => d.type === 'derived' && d.slot === e.slot),
  );
  if (moot >= 0) {
    const [dropped] = events.splice(moot, 1);
    next.pending = null;
    if (next.focus === dropped.slot) next.focus = null;
    navigated = actions.some((a) =>
      [
        'undo',
        'focus',
        'inspect',
        'compare',
        'close',
        'addMember',
        'member',
        'dropMember',
      ].includes(a.type),
    );
  }
  // Leeway: count consecutive off-topic turns; anything on topic resets the count.
  const onTopic = events.some(
    (e) => !['offtopic', 'repeat', 'dropped', 'invalid'].includes(e.type),
  );
  if (events.some((e) => e.type === 'offtopic')) next.offTopic = (state.offTopic ?? 0) + 1;
  else if (onTopic) next.offTopic = 0;
  next.values = fullValues(next);
  delete next.full;
  if (!next.dep) delete next.dep;
  const changed = JSON.stringify(next.values) !== before;
  // A decision is more than values: which answers were only assumed and which files were refused.
  const provenance = (s) => JSON.stringify([s.assumed ?? {}, s.declined ?? {}]);
  if (
    (changed || provenance(next) !== provenance(state)) &&
    !events.some((e) => e.type === 'undo' || e.type === 'reset')
  ) {
    next.past = [...state.past, JSON.parse(before)].slice(-20);
    // Provenance travels with the values it describes, so undo restores both.
    next.pastAssumed = [...(state.pastAssumed ?? []), state.assumed ?? {}].slice(-20);
    next.pastDeclined = [...(state.pastDeclined ?? []), state.declined ?? {}].slice(-20);
  }
  // Revisit / inspect / compare views are transient: any decision that changes the build closes them.
  if (changed && !navigated) next.focus = next.inspect = next.compare = next.explain = null;
  // Loop breaker: turns in a row that changed nothing (no decision, no view, no answer to a
  // question) count up, so the next question can be asked differently (conversation.stall).
  // "Say that again" neither helps nor stalls.
  const answered = events.some((e) => PROGRESS.has(e.type));
  if (!events.length || !events.every((e) => e.type === 'repeat'))
    next.stalled = changed || navigated || answered ? 0 : (state.stalled ?? 0) + 1;
  // Lines said once per conversation (the honest scope line), when their condition first holds.
  for (const id of onceDue(context(next), next.told ?? [])) {
    events.push({ type: 'once', id });
    next.told = [...(next.told ?? []), id];
  }
  return { state: next, events, changed };
}

// ---------- narration ----------
function speakify(s) {
  let out = s;
  for (const [pattern, replacement] of phrases.speech)
    out = out.replace(new RegExp(pattern, 'g'), replacement);
  return out.replace(/\s+/g, ' ').trim();
}

/**
 * The spoken reply for a turn, composed from phrase templates. `seed` makes the wording
 * reproducible (the app passes session id + turn number).
 */
export function narrate(prev, next, events, { seed } = {}) {
  if (seed != null) phrases.reseed(String(seed));
  const pc = context(prev);
  const c = context(next);
  const say = (key, scope = {}) => phrases.say(key, { ...c, ...scope }, { detail: c.detail });
  const parts = [];
  // Which model on the machine this turn is about, before what was decided for it.
  for (const e of events) {
    const member = (k) => c.members.find((m) => m.index === k);
    if (e.type === 'addMember') parts.push(say('reply.member.added', { ordinal: e.member + 1 }));
    if (e.type === 'member' && member(e.member)?.name)
      parts.push(say('reply.member.focus', { ordinal: e.member + 1, name: member(e.member).name }));
    if (e.type === 'dropMember')
      parts.push(say('reply.member.removed', { name: e.name ?? say('members.new') }));
  }
  // Acknowledge what was decided, except steps that another answer in this turn made moot, and a
  // preference whose step was chosen in the same turn (the chosen version already says it).
  const setNow = new Set(events.filter((e) => e.type === 'set').map((e) => e.slot));
  const covered = new Set(
    SLOTS.filter((s) => s.derive && setNow.has(s.id)).map((s) => s.derive.preference),
  );
  // One acknowledgement per step: its final value this turn. An answer's side effects are not
  // acknowledged again: an acknowledged answer speaks for them ("writing and emails" also sets what
  // it is for), and an answer that is not kept (a suggested build) is acknowledged by its first.
  const lastSet = new Map(events.filter((e) => e.type === 'set').map((e) => [e.slot, e]));
  const spoke = new Set();
  const sets = [...lastSet.values()].filter((e) => {
    const keep =
      SLOT(e.slot).ack &&
      !(e.cause && SLOT(e.cause).ack && lastSet.has(e.cause)) &&
      !(e.cause && spoke.has(e.cause)) &&
      String(c.values[e.slot]) === String(e.value) &&
      !covered.has(e.slot) &&
      !(SLOT(e.slot).relevant(pc) && !SLOT(e.slot).relevant(c));
    if (keep && e.cause) spoke.add(e.cause);
    return keep;
  });
  if (sets.length)
    parts.push(
      say('reply.ack', {
        items: sets.map((e) => findOption(SLOT(e.slot), c, e.value)?.spoken ?? String(e.value)),
      }),
    );
  // Order: what the speaker did, what it caused, what could not be done, then the next question.
  const say1 = (type, fn) => events.filter((e) => e.type === type).forEach(fn);
  for (const e of events) {
    if (e.type === 'undo') parts.push(say('reply.undo'));
    if (e.type === 'reset') parts.push(say('reply.reset'));
    if (e.type === 'clear') parts.push(say('reply.clear', { label: SLOT(e.slot).label }));
    if (e.type === 'detail') {
      parts.push(say(e.delta > 0 ? 'reply.detail.more' : 'reply.detail.less'));
      // The concept in the Explain panel, said again at the new level.
      if (next.explain?.id && !events.some((x) => x.type === 'explain'))
        parts.push(explainSay(next.explain.id, c, { step: frontier(c)[0]?.id }));
    }
    if (e.type === 'goal')
      parts.push(
        phrases.render(CONVERSATION.goals.find((g) => g.id === e.kind).say, c, {
          detail: c.detail,
        }),
      );
    if (e.type === 'social')
      parts.push(
        phrases.render(CONVERSATION.social.find((s) => s.id === e.kind).say, c, {
          detail: c.detail,
        }),
      );
    if (e.type === 'profile')
      parts.push(say(e.profile.listOptions ? 'reply.profile.list_on' : 'reply.profile.list_off'));
    if (e.type === 'voice') parts.push(say(e.on ? 'reply.voice.on' : 'reply.voice.off'));
    if (e.type === 'fact')
      parts.push(say('reply.fact', { label: e.label, value: e.value, of: e.of }));
    if (e.type === 'explain')
      parts.push(
        e.term
          ? explainSay(e.term, c, { why: e.why, step: frontier(c)[0]?.id })
          : say('explain.index'),
      );
  }
  // Steps with one workable option, picked together: one sentence, not one each (QA 67).
  const singles = events.filter((e) => e.type === 'derived' && e.single);
  const spokenOf = (e) => findOption(SLOT(e.slot), c, e.value)?.spoken;
  if (singles.length > 1)
    parts.push(say('reply.only_options', { items: singles.map(spokenOf).filter(Boolean) }));
  say1('derived', (e) => {
    if (e.single && singles.length > 1) return;
    parts.push(
      e.single
        ? say('reply.only_option', { spoken: spokenOf(e) })
        : say('reply.derived', { because: e.because, spoken: spokenOf(e) }),
    );
  });
  // What changed: for the model in view (as with one model; after switching to another model, only
  // the shared steps and what this turn set for it), and for any model on the machine
  // ("users@1" counts as "users").
  const before = fullValues(prev);
  const after = fullValues(next);
  const changedAny = new Set(
    [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter((k) => String(before[k]) !== String(after[k]))
      .map((k) => splitKey(k).id),
  );
  const sameMember = memberOf(prev) === memberOf(next);
  const changedSlots = new Set(
    SLOTS.filter((s) =>
      sameMember || !isMemberSlot(s.id) || setNow.has(s.id)
        ? String(pc.values[s.id]) !== String(c.values[s.id])
        : false,
    ).map((s) => s.id),
  );
  parts.push(...consequences(c, changedSlots, changedAny));
  // Notes meant for the screen only (a caveat such as "you can change that later") are not said.
  parts.push(...new Set(events.filter((e) => e.type === 'note' && !e.screen).map((e) => e.text)));
  say1('noted', () => parts.push(say('reply.noted')));
  say1('once', (e) => parts.push(onceSay(e.id, c)));

  const inspect = events.find((e) => e.type === 'inspect');
  const compare = events.find((e) => e.type === 'compare');
  const focus = events.find((e) => e.type === 'focus');
  const offtopic = events.find((e) => e.type === 'offtopic');
  const clarify = events.find((e) => e.type === 'clarify');
  const open = frontier(c);
  const question = open.length ? open[0].question(c) : '';
  // A card a concept opened ("Why llama.cpp?") is said by the explanation, not read out again.
  const explained = events.find((e) => e.type === 'explain' && e.term);
  const cardSaid = explained && entryOf(explained.term)?.option?.slot === inspect?.slot;
  if (inspect) {
    const slot = SLOT(inspect.slot);
    if (!cardSaid)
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
    parts.push(
      SLOT(focus.slot).question?.(c) || say('reply.revisit', { label: SLOT(focus.slot).label }),
    );
  } else if (clarify) {
    const slot = SLOT(clarify.slot);
    parts.push(
      say('reply.clarify', { options: clarify.values.map((v) => findOption(slot, c, v)?.spoken) }),
    );
  } else if (offtopic) {
    // Leeway: the first off-topic turns get a friendly reply only; after that, steer back.
    if (next.offTopic < CONVERSATION.leeway) parts.push(say('offtopic.1'));
    else if (next.offTopic === CONVERSATION.leeway) parts.push(say('offtopic.2'), question);
    else if (question) parts.push(say('reply.steer', { question }));
    else parts.push(say('offtopic.2'));
  } else {
    // After several facts at once, say what is still missing before asking the next question.
    const filled = sets.length + events.filter((e) => e.type === 'derived').length;
    // Alternatives offered instead of a step (suggested builds) are not "still open" steps.
    const steps = open.filter((s) => s.summary);
    if (filled >= 2 && steps.length >= 2)
      parts.push(say('reply.still_open', { topics: steps.map((s) => s.topic) }));
    // A goal's own answer ends with where to start ("Which model and machine are you tuning?").
    const goalAsks = events.some(
      (e) => e.type === 'goal' && CONVERSATION.goals.find((g) => g.id === e.kind)?.replacesQuestion,
    );
    // A concept opened by a click on the Explain panel is read without the open question again.
    const panelOnly = events.some((e) => e.type === 'explain' && e.via === 'click');
    if (question && !goalAsks && !panelOnly) parts.push(question);
    // The finished build is summarised when it changed, not after every remark, and not for a
    // figure that only tunes the load (a number of users).
    else if (completeSay(c) && [...changedSlots].some((id) => SLOT(id)?.summarize !== false))
      parts.push(completeSay(c));
  }
  // A suggestion when a step opens, and the options read aloud only when asked for or for someone
  // who cannot see the screen (reading every option by default is tiring).
  // Options read out are the ones on screen when the step shows a subset ("what DeepSeek models
  // are there?" lists the DeepSeek models, not every model); otherwise every enabled option.
  const shown = viewModel(next)
    .sections.flatMap((s) => s.items ?? [])
    .map((i) => i.action)
    .filter(Boolean);
  const enabledOf = (slot) => {
    const all = optionsOf(slot, c).filter((o) => !o.disabled);
    const onScreen = all.filter((o) => shown.includes(`set:${slot.id}:${o.value}`));
    return onScreen.length ? onScreen : all;
  };
  const listedSlot = events.find((e) => e.type === 'list' && e.slot)?.slot;
  if (listedSlot) {
    const options = enabledOf(SLOT(listedSlot));
    parts.push(
      say('reply.options_for', {
        topic: SLOT(listedSlot).plural,
        options: options.map((o) => o.spoken),
      }),
    );
  }
  const asking = focus || (!inspect && !compare && !clarify && !offtopic && question);
  const target = focus ? SLOT(focus.slot) : open[0];
  // A suggestion when a step opens, or on request ("I don't know which one", "which computer
  // should I get?"): for the step named, else the current one; failing that, what it needs.
  const advised = events.some((e) => e.type === 'set' && SLOT(e.slot)?.requestsSuggestion);
  // A suggestion for a step this turn just decided ("I want the fastest") is moot.
  const decidedNow = (slot) =>
    events.some((x) => (x.type === 'set' || x.type === 'derived') && x.slot === slot);
  const named = events.find((e) => e.type === 'suggest' && !decidedNow(e.slot))?.slot;
  const suggestFor = named ? SLOT(named) : asking && target?.kind === 'choice' ? target : null;
  if (suggestFor) {
    const suggested = optionsOf(suggestFor, c).find((o) => o.recommended && !o.disabled);
    const opened = !named && (frontier(pc)[0]?.id !== suggestFor.id || focus);
    // A question that already names the suggestion ("For emails on your laptop, I'd pick …")
    // is not followed by it again.
    if (suggested && (opened || advised) && !question.includes(suggested.spoken))
      parts.push(say('reply.suggest', { spoken: suggested.spoken, because: suggested.because }));
    else if (advised) parts.push(suggestFor.noSuggestion(c));
  }
  if (asking && target?.kind === 'choice') {
    const options = enabledOf(target);
    const listAll = events.some((e) => e.type === 'list' && !e.slot) || next.profile?.listOptions;
    if (listAll && !listedSlot)
      parts.push(
        say('reply.options', { count: options.length, options: options.map((o) => o.spoken) }),
      );
  } else if (events.some((e) => e.type === 'list' && !e.slot) && !open.length) {
    parts.push(say('reply.nothing_to_list'));
  }
  // Nothing understood: after a few such turns, say so differently (the question changes too).
  if (!sets.length && !events.length)
    parts.unshift(say(c.talk.stuck ? 'reply.miss_again' : 'reply.miss'));
  return speakify(parts.filter(Boolean).join(' '));
}
