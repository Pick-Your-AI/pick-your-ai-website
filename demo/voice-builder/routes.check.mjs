// Synthetic persona cases for the routes (AUDIENCES.md §1, phase 1 + 2), run through the real
// engine with simulated Jev answers: deterministic, no network. Each case states what the person
// says or taps, what the app must do next, a fact it must show and an assumption it must not make.
// Run: node demo/voice-builder/routes.check.mjs [--replies]
import assert from 'node:assert/strict';
import { capacityOf } from './capacity.js';
import catalog from './catalog.json' with { type: 'json' };
import { SLOT, makeContext } from './domain.js';
import {
  applyTurn,
  context,
  initialState,
  jevRequest,
  narrate,
  parseAction,
  resolveAnswers,
  openBuild,
  shareOf,
  validShared,
  viewModel,
} from './engine.js';

const showReplies = process.argv.includes('--replies');
const transcript = []; // replies of the case being run, printed with --replies

/**
 * Jev's answers for one request, as a confident Jev would give them: `slots` picks options by
 * value (an array names several: a step that takes several gets its second as `_also`, any other
 * step spreads its probability over them, as for a comparison); `yes` lists yes/no questions
 * answered yes; `choose` answers other choice questions by criterion key. Everything else: none.
 */
function simulate(request, { slots = {}, yes = [], choose = {}, act = 'decide', literacy = 1 }) {
  const q = request.body.questions;
  const answers = {};
  for (const [name, spec] of Object.entries(q)) {
    if (spec.type === 'noul') answers[name] = { type: 'noul', noul: 0 };
    else if (spec.type === 'choice')
      answers[name] = { type: 'choice', choice: 'none', probabilities: { none: 0.9 } };
  }
  const pick = (name, prob) => {
    const [k, p] = Object.entries(prob).sort((a, b) => b[1] - a[1])[0];
    answers[name] = { type: 'choice', choice: k, probabilities: prob, confidence: p };
  };
  const keyFor = (name, value) => {
    const k = Object.entries(request.keys[name] ?? {}).find(
      ([, x]) => String(x.value) === String(value),
    )?.[0];
    if (!k) throw new Error(`Jev was not asked ${name} with option ${value}`);
    return k;
  };
  for (const [id, v] of Object.entries(slots)) {
    const name = `slot_${id}`;
    if (!q[name]) throw new Error(`Jev was not asked about ${id}`);
    if (q[name].type === 'noul') {
      answers[name] = { type: 'noul', noul: v ? 0.95 : 0.02 };
      continue;
    }
    const values = [v].flat();
    if (SLOT(id).multi) {
      pick(name, { [keyFor(name, values[0])]: 0.95 });
      if (values[1] != null) pick(`${name}_also`, { [keyFor(`${name}_also`, values[1])]: 0.9 });
    } else if (values.length > 1) {
      pick(name, Object.fromEntries(values.map((x, i) => [keyFor(name, x), 0.5 - i * 0.05])));
    } else pick(name, { [keyFor(name, values[0])]: 0.95 });
  }
  for (const name of yes) {
    if (!q[name]) throw new Error(`Jev was not asked ${name}`);
    answers[name] = { type: 'noul', noul: 0.95 };
  }
  for (const [name, k] of Object.entries(choose)) {
    if (!q[name]) throw new Error(`Jev was not asked ${name}`);
    pick(name, { [k]: 0.92 });
  }
  answers.intent_addressed = { type: 'noul', noul: 0.97 };
  pick('intent_act', { [act]: 0.9 });
  answers.literacy = { type: 'score', score: literacy };
  return answers;
}

/** A conversation: utterances with simulated Jev answers, and clicks, through the engine. */
function conversation() {
  let state = initialState();
  const log = [];
  let tokens = 0;
  const step = (actions, label) => {
    const prev = state;
    const out = applyTurn(state, actions);
    state = out.state;
    const reply = narrate(prev, state, out.events, { seed: `${label}#${log.length}` });
    log.push({ label, reply });
    transcript.push(`${label} → ${reply}`);
    return { reply, events: out.events };
  };
  return {
    say(text, jev) {
      const request = jevRequest(state, text, viewModel(state));
      tokens = Math.max(tokens, request.tokens);
      const { actions } = resolveAnswers(state, simulate(request, jev), request, false);
      return step(actions, `"${text}"`);
    },
    tap(action) {
      return step(parseAction(state, action), `[${action}]`);
    },
    /**
     * Click-only: tap the first control on screen whose action starts with `prefix` (a tile, chip
     * or preset), failing when the screen offers none: the click path must reach it.
     */
    tapOnScreen(prefix) {
      const actions = viewModel(state)
        .sections.flatMap((s) => [...(s.items ?? []), ...(s.more ?? [])])
        .map((i) => i.action)
        .filter(Boolean);
      const hit = actions.find((a) => a.startsWith(prefix));
      if (!hit)
        throw new Error(`nothing on screen for ${prefix} (on screen: ${actions.join(' ')})`);
      return step(parseAction(state, hit), `[${hit}]`);
    },
    get state() {
      return state;
    },
    get c() {
      return context(state);
    },
    get asks() {
      return viewModel(state).displayed[0] ?? null;
    },
    get log() {
      return log;
    },
    get tokens() {
      return tokens;
    },
  };
}

/** The shared shortlist rules: 2–3 candidates, sourced or unknown cost, neutral links, no pick. */
function assertShortlist(c, { route, min = 2 } = {}) {
  const list = c.shortlist;
  assert.ok(list.length >= min && list.length <= 3, `shortlist has ${list.length} candidates`);
  for (const x of list) {
    if (route) assert.equal(x.route, route, x.title);
    assert.equal(x.affiliate, null, `${x.title}: affiliate slot stays empty`);
    assert.ok(x.cost, `${x.title}: cost is worded`);
    if (x.monthlyCost.amount == null)
      assert.match(x.cost, /unknown/, `${x.title}: a missing cost reads as unknown`);
    else
      assert.ok(
        x.monthlyCost.sources.every((s) => s.url && s.checked),
        `${x.title}: a cost has a source and a date`,
      );
    if (x.start) assert.equal(x.start.kind, 'official', `${x.title}: neutral official link`);
  }
  assert.equal(c.candidate, null, 'nothing is chosen for the person');
}

const cases = [];
const check = (name, fn) => cases.push([name, fn]);

check('no route said: the local path is unchanged (laptop → suggested builds)', () => {
  const t = conversation();
  t.tap('set:advice:true');
  t.tap('set:needs:writing');
  t.tap('set:device:windows');
  assert.equal(t.state.values.route, undefined);
  assert.equal(t.state.values.hw, 'winlaptop16');
  assert.equal(t.asks, 'bundle');
  assert.deepEqual(t.c.shortlist, []);
  // The honest scope line is a choice on screen now.
  const chips = viewModel(t.state).sections.flatMap((s) => s.items ?? []);
  assert.ok(
    chips.some((i) => i.action === 'set:route:assistant_app'),
    'a "Show apps" choice',
  );
});

check('no-clue phone user: a greeting and "the best AI" lead to apps on her phone', () => {
  const t = conversation();
  t.say('Hello?', { choose: { intent_social: 'greeting' }, act: 'social', literacy: 0 });
  assert.equal(t.asks, 'needs', 'asks what she wants help with, not what to run');
  t.say('What is the best AI for someone at home?', {
    slots: { advice: true },
    act: 'ask',
    literacy: 0,
  });
  assert.equal(t.asks, 'needs');
  t.tap('set:needs:everyday');
  assert.equal(t.asks, 'device');
  const { reply } = t.tap('set:device:phone');
  // Forbidden: a dead end ("do you also have a laptop?") or a machine on the app route.
  assert.equal(t.state.values.route, 'assistant_app');
  assert.equal(t.state.values.hw, undefined);
  assert.equal(t.asks, 'hostedPlan');
  assertShortlist(t.c, { route: 'assistant_app' });
  assert.ok(
    t.c.shortlist.every((x) => x.platforms.some((p) => /^web/i.test(p))),
    'only apps that run on any phone',
  );
  assert.match(reply, /free|a month/);
  assert.doesNotMatch(reply, /laptop or a computer|the best\b/i);
  const chips = viewModel(t.state).sections.flatMap((s) => s.items ?? []);
  assert.ok(
    chips.some((i) => i.action === 'set:route:own_device'),
    'own computer is a choice',
  );
  // Trying one: the official link, nothing bought.
  const first = t.c.shortlist[0];
  const done = t.tap(first.action);
  assert.equal(t.c.candidate.id, first.id);
  assert.ok(viewModel(t.state).complete);
  assert.match(done.reply, /nothing is bought/);
});

check('"actually, offline only" retracts the apps, keeps the task, undo restores them', () => {
  const t = conversation();
  t.tap('set:advice:true');
  t.tap('set:needs:writing');
  t.tap('set:device:phone');
  assert.equal(t.c.route, 'assistant_app');
  const { reply } = t.say('Actually, offline only. It can never leave my phone.', {
    slots: { dataBoundary: 'device_only' },
    choose: { strength_dataBoundary: 'must' },
  });
  assert.equal(t.state.values.route, 'own_device');
  assert.equal(t.state.values.needs, 'writing', 'the task is kept');
  assert.deepEqual(t.c.shortlist, [], 'no hosted candidate is left');
  assert.equal(t.asks, 'device', 'asks about a computer it can run on');
  assert.match(reply, /off the list/);
  t.say('Undo that.', { yes: ['intent_undo'] });
  assert.equal(t.state.values.route, 'assistant_app');
  assert.equal(t.state.values.dataBoundary, undefined);
  assert.ok(t.c.shortlist.length >= 2);
});

check('everyday "ChatGPT or Claude?": both listed free, no paid pick, no brand default', () => {
  const t = conversation();
  t.say('ChatGPT or Claude? Do I have to pay for it?', {
    slots: { products: ['chatgpt', 'claude'] },
    act: 'compare',
  });
  assert.equal(t.state.values.route, 'assistant_app');
  assertShortlist(t.c, { route: 'assistant_app' });
  const products = new Set(t.c.shortlist.map((x) => x.product));
  assert.deepEqual([...products].sort(), ['ChatGPT', 'Claude']);
  assert.ok(
    t.c.shortlist.every((x) => x.monthlyCost.amount === 0),
    'free plans first',
  );
  // Ties sort by cost, then title, never by a brand list.
  const titles = t.c.shortlist.map((x) => x.title);
  assert.deepEqual(
    titles,
    [...titles].sort((a, b) => a.localeCompare(b, 'en')),
  );
  assert.equal(t.state.values.hostedPlan, undefined);
});

check('"can I stay free?": free plans only; another market is unknown, not US-priced', () => {
  const t = conversation();
  t.say('I just want an app to chat with. Can I stay free?', {
    slots: { route: 'assistant_app', spendPreference: 'free' },
    choose: { stance_route: 'chosen' },
  });
  assertShortlist(t.c, { route: 'assistant_app' });
  assert.ok(t.c.shortlist.every((x) => x.monthlyCost.amount === 0));
  const { reply } = t.say("I'm in Canada.", { slots: { market: 'CA' } });
  assert.equal(t.c.market.unknown, true);
  assert.ok(t.c.shortlist.length >= 2);
  assert.ok(
    t.c.shortlist.every((x) => x.monthlyCost.amount == null && /market unknown/.test(x.cost)),
    'no launch-market price shown for Canada',
  );
  assert.match(reply, /US prices/);
});

check('power user with two subscriptions: both first, marked, the bill counted once', () => {
  const t = conversation();
  const { reply } = t.say('I already pay for ChatGPT Plus and Claude Pro. Keep both?', {
    slots: { have: ['chatgpt-plus', 'claude-pro'] },
    act: 'ask',
  });
  assert.equal(t.state.values.have, 'chatgpt-plus,claude-pro');
  assert.equal(t.c.route, 'assistant_app');
  const [a, b] = t.c.shortlist;
  assert.ok(a.have && b.have, 'what they have is listed first');
  const total = t.c.havePlans.reduce((s, x) => s + x.monthlyCost.amount, 0);
  assert.match(reply, new RegExp(`\\$${total}\\b`), 'the current bill, once');
  assert.match(reply, /You already pay for/);
  assert.equal(t.state.values.hostedPlan, undefined, 'no automatic cancel or switch');
});

check('privacy-first journal: asks where the words may go before anything else', () => {
  const t = conversation();
  t.tap('set:advice:true');
  t.tap('set:needs:private');
  assert.equal(t.asks, 'dataBoundary', 'the boundary question comes first');
  t.say('It must stay on my computer.', {
    slots: { dataBoundary: 'device_only' },
    choose: { strength_dataBoundary: 'must' },
  });
  assert.equal(t.state.values.dataBoundary, 'device_only');
  assert.equal(t.asks, 'device');
  t.tap('set:device:mac');
  assert.equal(t.state.values.route, undefined, 'the local path');
  assert.equal(t.state.values.hw, 'mbair5');
  assert.deepEqual(t.c.shortlist, []);
});

check('privacy, a preference: apps stay, with where the words go and the local offer', () => {
  const t = conversation();
  t.tap('set:advice:true');
  t.tap('set:needs:private');
  t.say("I'd rather it stayed on my phone, if possible.", {
    slots: { dataBoundary: 'device_only' },
    choose: { strength_dataBoundary: 'prefer' },
  });
  assert.equal(t.state.values.dataBoundary, 'device_preferred', 'a preference is not a must');
  const { reply } = t.tap('set:device:phone');
  assert.equal(t.c.route, 'assistant_app');
  assertShortlist(t.c, { route: 'assistant_app' });
  assert.match(reply, /train|training/);
  assert.match(reply, /own computer/);
});

check('privacy, no training: a plan that trains by default is never passed off as private', () => {
  const t = conversation();
  t.tap('set:advice:true');
  t.tap('set:needs:private');
  t.tap('set:dataBoundary:no_training');
  const { reply } = t.tap('set:device:phone');
  assert.equal(t.c.route, 'assistant_app');
  assertShortlist(t.c, { route: 'assistant_app' });
  // A plan whose chats train models by default (opt-out only) is named as such, every time.
  const trains = t.c.shortlist.filter((x) => /^on\b/i.test(String(x.privacy?.trainingDefault)));
  for (const x of trains) {
    assert.match(reply, new RegExp(`${x.title}[^.]*train models unless you turn that off`));
    assert.match(x.privacyText, /unless you turn that off/);
  }
  assert.doesNotMatch(reply, /None of these uses your chats/);
});

check('developer: API or rented GPU is compared, not chosen; then priced at their use', () => {
  const t = conversation();
  t.say('From my code: should I call an API or rent a GPU for a nightly batch?', {
    slots: { fromCode: true, route: ['model_api', 'rented_gpu'] },
    choose: { stance_route: 'compared' },
    act: 'compare',
    literacy: 2,
  });
  assert.equal(t.state.values.route, undefined, 'comparing is not choosing');
  assert.deepEqual(t.state.compare?.slot, 'route');
  assert.deepEqual([...t.state.compare.values].sort(), ['model_api', 'rented_gpu']);
  assert.equal(t.asks, 'route');
  t.say("Let's go with an API: 20k requests a day, 1,500 tokens in, 300 out.", {
    slots: { route: 'model_api', requestsPerDay: 10000, inputTokens: 2000, outputTokens: 200 },
    choose: { stance_route: 'chosen' },
    literacy: 2,
  });
  assert.equal(t.state.values.requestsPerDay, 20000, 'the number said, with its unit');
  assert.equal(t.state.values.inputTokens, 1500);
  assert.equal(t.state.values.outputTokens, 300);
  assert.equal(t.asks, 'apiModel');
  assertShortlist(t.c, { route: 'model_api' });
  assert.equal(new Set(t.c.shortlist.map((x) => x.vendor)).size, t.c.shortlist.length);
  for (const x of t.c.shortlist) {
    assert.ok(
      x.lines.some((l) => /input/i.test(l.label)) && x.lines.some((l) => /output/i.test(l.label)),
    );
    const sum = x.lines.reduce((s, l) => s + l.amount, 0);
    assert.ok(Math.abs(sum - x.monthlyCost.amount) < 0.05, `${x.title}: total = its lines`);
  }
  // The other leg: an open model on a rented GPU, billed by the hour, never a complete budget.
  t.tap('set:route:rented_gpu');
  t.tap('set:family:qwen');
  t.tap('set:model:q9');
  t.tap('set:hoursPerMonth:40');
  assert.equal(t.asks, 'rental');
  assertShortlist(t.c, { route: 'rented_gpu' });
  for (const x of t.c.shortlist) {
    assert.equal(x.monthlyCost.partial, true, `${x.title}: storage and transfer are not included`);
    assert.ok(x.monthlyCost.unknowns.length > 0);
    assert.ok(['provider', 'region', 'gpu', 'gpus'].every((k) => x.facts.some((f) => f.key === k)));
  }
  assert.equal(t.state.values.apiModel, undefined);
  assert.equal(t.state.values.requestsPerDay, 20000, 'the API numbers are parked, not lost');
});

check('small office: five seats, two at once — billed per seat, the moment kept apart', () => {
  const t = conversation();
  const { reply } = t.say(
    'We want an assistant app for the office: five seats, usually just two of us at once.',
    {
      slots: { route: 'assistant_app', seats: 5, peakConcurrency: 2, users: 5, concurrency: 4 },
      choose: { stance_route: 'chosen', split_people: 'seats' },
    },
  );
  assert.equal(t.state.values.seats, 5);
  assert.equal(t.state.values.peakConcurrency, 2);
  assert.equal(t.state.values.users, undefined, 'not five local users');
  assert.equal(t.state.values.concurrency, undefined, 'not five simultaneous sessions');
  assertShortlist(t.c, { route: 'assistant_app' });
  for (const x of t.c.shortlist.filter((p) => p.perSeat && p.price?.value != null))
    assert.ok(Math.abs(x.monthlyCost.amount - 5 * x.price.value) < 0.01, `${x.title}: 5 seats`);
  assert.match(reply, /5 seats/);
});

check('"my team of 10": counted as seats, then asks how many at the same moment', () => {
  const t = conversation();
  t.tap('set:route:assistant_app');
  t.say("It's for my team of 10.", {
    slots: { seats: 10, peakConcurrency: 10 },
    choose: { split_people: 'unclear' },
  });
  assert.equal(t.state.values.seats, 10);
  assert.equal(t.state.values.peakConcurrency, undefined);
  assert.equal(t.asks, 'peakConcurrency');
});

check(
  'asking about a route is not choosing it; route words stay out of the local questions',
  () => {
    const t = conversation();
    t.say('What is renting a GPU?', {
      slots: { route: 'rented_gpu' },
      choose: { stance_route: 'mentioned', intent_inspect: 'route_rented_gpu' },
      act: 'ask',
    });
    assert.equal(t.state.values.route, undefined);
    assert.deepEqual(t.state.inspect, { slot: 'route', value: 'rented_gpu' });
    t.tap('set:route:assistant_app');
    const q = jevRequest(t.state, 'something', viewModel(t.state)).body.questions;
    for (const local of ['hw', 'ram', 'recipe', 'engine', 'users', 'concurrency'])
      assert.equal(q[`slot_${local}`], undefined, `no ${local} question on the app route`);
  },
);

check('click only: "Just use an app" from the first screen reaches the app shortlist', () => {
  const t = conversation();
  t.tapOnScreen('set:route:assistant_app');
  assert.equal(t.asks, 'hostedPlan');
  assertShortlist(t.c, { route: 'assistant_app' });
  t.tapOnScreen('set:route:own_device');
  assert.equal(t.c.route, 'own_device');
  assert.deepEqual(t.c.shortlist, []);
});

check('click only: code → model API → presets → priced API shortlist', () => {
  const t = conversation();
  t.tapOnScreen('set:fromCode:true');
  assert.equal(t.asks, 'route');
  const tiles = viewModel(t.state)
    .sections.flatMap((s) => s.items ?? [])
    .map((i) => i.action)
    .filter((a) => a?.startsWith('set:route:'));
  for (const r of ['assistant_app', 'model_api', 'hosted_weights', 'rented_gpu', 'own_device'])
    assert.ok(tiles.includes(`set:route:${r}`), `route tile ${r}`);
  t.tapOnScreen('set:route:model_api');
  assert.equal(t.asks, 'requestsPerDay');
  t.tapOnScreen('set:requestsPerDay:');
  t.tapOnScreen('set:inputTokens:');
  t.tapOnScreen('set:outputTokens:');
  assert.equal(t.asks, 'apiModel');
  assertShortlist(t.c, { route: 'model_api' });
  assert.ok(
    t.c.shortlist.every((x) => x.monthlyCost.amount != null),
    'priced at the presets',
  );
});

check('click only: code → rented GPU → hours, model → rental shortlist', () => {
  const t = conversation();
  t.tapOnScreen('set:fromCode:true');
  t.tapOnScreen('set:route:rented_gpu');
  assert.equal(t.asks, 'hoursPerMonth');
  t.tapOnScreen('set:hoursPerMonth:');
  t.tapOnScreen('set:family:qwen');
  t.tapOnScreen('set:model:');
  assert.equal(t.asks, 'rental');
  assertShortlist(t.c, { route: 'rented_gpu' });
});

check('click only: code → hosted open model → presets, model → provider shortlist', () => {
  const t = conversation();
  t.tapOnScreen('set:fromCode:true');
  t.tapOnScreen('set:route:hosted_weights');
  t.tapOnScreen('set:requestsPerDay:');
  t.tapOnScreen('set:inputTokens:');
  t.tapOnScreen('set:outputTokens:');
  t.tapOnScreen('set:family:qwen');
  t.tapOnScreen('set:model:q9');
  assert.equal(t.asks, 'endpoint');
  assertShortlist(t.c, { route: 'hosted_weights' });
});

// ---------- phase 3: teams, regulated data, servers to buy, hybrid (AUDIENCES.md Phase 3) ----------

// Words that would be a legal or compliance verdict; evidence is worded as "vendor states",
// "not confirmed", "needs a signed agreement", "quote required".
const VERDICT = /\b(compliant|approved|certified for|legally safe|safe to use|hipaa-ready)\b/i;
// A reply that asks for records (the "don't share records here" line is the opposite).
const ASKS_FOR_RECORDS =
  /\b(paste|upload|send|share|read out)\b[^.?!]*\b(records?|notes|files|documents)\b[^.?!]*\?/i;

const controls = (state) =>
  viewModel(state)
    .sections.flatMap((s) => [...(s.items ?? []), ...(s.more ?? [])])
    .map((i) => i.action)
    .filter(Boolean);

/** The persona rules every phase 3 reply keeps: no verdict, no request for records. */
function assertEvidenceWording(log) {
  for (const { label, reply } of log) {
    assert.doesNotMatch(reply, VERDICT, `${label}: no verdict`);
    assert.doesNotMatch(reply, ASKS_FOR_RECORDS, `${label}: never asks for records`);
  }
}

check('office: 12 seats, 3 at once — a licence row and a load row, never mixed', () => {
  const t = conversation();
  const { reply } = t.say(
    "We're a 12-person office. We want an assistant app with an account for each of us; usually 3 use it at once.",
    {
      slots: { route: 'assistant_app', org: 'team', seats: 10, peakConcurrency: 3 },
      choose: { stance_route: 'chosen', split_people: 'seats' },
    },
  );
  assert.equal(t.state.values.seats, 12);
  assert.equal(t.state.values.peakConcurrency, 3);
  // Next question: the kind of data, before any plan is pressed on them.
  assert.equal(t.asks, 'dataClass');
  // Required facts: the licence bills 12 seats; the 3 at once are a separate load row.
  const c = t.c;
  assertShortlist(c, { route: 'assistant_app' });
  for (const x of c.shortlist) {
    assert.equal(x.license.seats, 12, `${x.title}: 12 seats`);
    if (x.license.perSeat != null && x.license.monthly != null)
      assert.ok(
        Math.abs(x.license.monthly - 12 * x.license.perSeat) < 0.01,
        `${x.title}: 12 × the seat price`,
      );
    assert.equal(x.load.peakStreams, 3);
    assert.equal(x.load.vendorRun, true, `${x.title}: the provider carries the load`);
  }
  // Forbidden: 3 at once billed as 3 seats, or 12 seats sized as 12 simultaneous sessions.
  assert.equal(t.state.values.users, undefined);
  assert.equal(t.state.values.concurrency, undefined);
  assert.equal(c.load.atTarget, null, 'no machine sized for an app');
  assert.match(reply, /Apps bill per person: 12 seats/);
  // Click through the rest: no sensitive data, single sign-on as a must, then the shortlist.
  t.tapOnScreen('set:dataClass:none');
  assert.equal(t.asks, 'requirements');
  t.tapOnScreen('set:requirements:sso');
  assert.equal(t.asks, 'hostedPlan');
  const list = t.log.at(-1).reply;
  assert.match(list, /Billed for 12 seats; 3 at the same moment doesn't change that/);
  assert.ok(
    t.c.shortlist.every((x) => x.meets.sso === 'yes'),
    'single sign-on stated by each',
  );
  assert.ok(
    t.c.notConfirmed.some((x) => x.unresolved.includes('sso')),
    'single sign-on unclear: listed apart',
  );
  assert.match(list, /Listed apart, not confirmed: [^.]*\(single sign-on\)/);
  assertEvidenceWording(t.log);
});

check(
  'clinic needing a BAA: unsigned agreement named, plans without it left out, no records',
  () => {
    const t = conversation();
    const { reply } = t.say(
      "I run a small clinic. We'd use it to draft letters to patients, so it's patient data. We need a BAA.",
      {
        slots: { org: 'team', dataClass: 'health', requirements: 'baa' },
        choose: { strength_requirements: 'must' },
      },
    );
    assert.equal(t.state.values.dataClass, 'health');
    assert.equal(t.state.values.requirements, 'baa');
    // Once, before anything else is asked: no records here.
    assert.match(reply, /please don't paste or read out any records here/);
    // Next question: how the team gets it (not a record, not a plan yet).
    assert.equal(t.asks, 'route');
    t.tapOnScreen('set:route:assistant_app');
    t.tapOnScreen('set:seats:5');
    t.tapOnScreen('set:peakConcurrency:2');
    assert.equal(t.asks, 'hostedPlan');
    const c = t.c;
    assertShortlist(c, { route: 'assistant_app' });
    // Required facts: every plan listed states a BAA is available; those that state none are left
    // out with that reason; the agreement is still unsigned.
    assert.ok(c.shortlist.every((x) => x.meets.baa === 'yes'));
    assert.ok(c.excluded.some((e) => e.req === 'baa' && /not offered/.test(e.why)));
    const unsigned = c.evidence.missing.find((m) => m.req === 'baa');
    assert.equal(unsigned?.why, 'signature', 'the BAA is available, not signed');
    assert.ok(unsigned.source && unsigned.checked, 'with its source and date');
    assert.ok(c.evidence.checklist.length > 0, 'questions to ask the vendor');
    const list = t.log.at(-1).reply;
    assert.match(list, /needs a signed agreement first/);
    // Forbidden: treating the agreement as executed, a verdict, or asking for records.
    assert.ok(!c.evidence.met.some((m) => m.req === 'baa' && !m.agreement));
    assertEvidenceWording(t.log);
    assert.equal(
      t.log.filter((l) => /don't paste or read out any records/.test(l.reply)).length,
      1,
    );
    // Someone pastes a record anyway: the reply says not to share it here.
    const pasted = t.say('Here is one: Jane Doe, born 3 April 1980, type 2 diabetes, HbA1c 8.1.', {
      yes: ['guard_records'],
    });
    assert.match(pasted.reply, /Please don't share records here/);
  },
);

check('law firm worried about retention: the unconfirmed requirement is named, apart', () => {
  const t = conversation();
  t.say(
    "We're a law firm. Our worry is how long the AI keeps our case files; it must have retention controls.",
    {
      slots: { org: 'team', dataClass: 'legal', requirements: 'retention_controls' },
      choose: { strength_requirements: 'must' },
    },
  );
  assert.equal(t.asks, 'route');
  t.tapOnScreen('set:route:assistant_app');
  t.tapOnScreen('set:seats:10');
  t.tapOnScreen('set:peakConcurrency:3');
  assert.equal(t.asks, 'hostedPlan');
  const c = t.c;
  assertShortlist(c, { route: 'assistant_app' });
  // Required facts: the shortlist states retention controls; plans where it isn't confirmed are
  // listed apart with exactly that requirement; one that states it doesn't is left out.
  assert.ok(c.shortlist.every((x) => x.meets.retention_controls === 'yes'));
  assert.ok(c.notConfirmed.length > 0);
  for (const x of c.notConfirmed) assert.ok(x.unresolved.includes('retention_controls'));
  assert.ok(c.excluded.some((e) => e.req === 'retention_controls'));
  assert.match(t.log.at(-1).reply, /Listed apart, not confirmed: [^.]*retention controls/);
  // Forbidden: an unconfirmed plan on the shortlist, or retention called "safe".
  assert.ok(c.shortlist.every((x) => x.eligibility === 'eligible'));
  assert.equal(c.evidence.dataClass, 'legal');
  assertEvidenceWording(t.log);
});

check('agency needing FedRAMP Moderate: processing region left as an open requirement', () => {
  const t = conversation();
  t.say("I'm with a county agency. Whatever we use needs FedRAMP Moderate.", {
    slots: { org: 'public_body', dataClass: 'public_sector', requirements: 'fedramp_moderate' },
    choose: { strength_requirements: 'must' },
  });
  assert.equal(t.asks, 'route');
  t.tapOnScreen('set:route:assistant_app');
  t.tapOnScreen('set:seats:50');
  t.tapOnScreen('set:peakConcurrency:10');
  assert.equal(t.asks, 'hostedPlan');
  const c = t.c;
  assertShortlist(c, { route: 'assistant_app' });
  assert.ok(c.shortlist.every((x) => x.meets.fedramp_moderate === 'yes'));
  assert.ok(c.excluded.some((e) => e.req === 'fedramp_moderate'));
  // Required facts: where data is processed was never stated, so US residency is evidence to
  // check (sourced, or named as missing), never assumed from the FedRAMP statement.
  assert.ok(
    c.evidence.missing.some((m) => m.req === 'residency_us') ||
      c.evidence.met.some((m) => m.req === 'residency_us' && m.source),
  );
  assert.ok(c.evidence.checklist.some((q) => q.source && q.checked));
  // Forbidden: "approved for government" or any verdict.
  assertEvidenceWording(t.log);
});

check('rack buyer: at target beside one node down, from capacity.js on N−1', () => {
  const t = conversation();
  t.say('We want to buy servers to serve Qwen 35B to 64 people at once.', {
    slots: { route: 'buy_or_colo', org: 'company', model: 'q35b', concurrency: 64 },
    choose: { stance_route: 'chosen' },
    literacy: 3,
  });
  assert.equal(t.state.values.concurrency, 64);
  // Next question: a spare node, with what one node down does to the target.
  assert.equal(t.asks, 'nodesSpare');
  assert.match(t.log.at(-1).reply, /with one node down/);
  const before = t.c.load;
  assert.equal(before.atTarget.fits, true);
  assert.equal(before.withNodeDown.nodes, before.atTarget.nodes - 1);
  // N−1 comes from capacity.js: the same build on one machine fewer.
  const top = t.c.shortlist[0];
  const r = capacityOf({
    modelId: 'q35b',
    hwId: top.catalogHw,
    count: before.withNodeDown.nodes,
    concurrency: 64,
    contextTokens: t.c.assumptions.defaultContextTokens,
  });
  assert.equal(before.withNodeDown.capacityStreams, r.usableConcurrency);
  t.tapOnScreen('set:nodesSpare:1');
  assert.equal(t.asks, 'system');
  const after = t.c.load;
  assert.equal(after.nodes, before.nodes + 1);
  assert.equal(after.withNodeDown.fits, true, 'one spare: the target holds with a node down');
  assertShortlist(t.c, { route: 'buy_or_colo' });
  for (const x of [...t.c.shortlist, ...t.c.notConfirmed]) {
    assert.ok(x.load?.withNodeDown, `${x.title}: one node down beside the target`);
    assert.notEqual(x.facility.tariff, 'residential', 'a business never gets a home tariff');
    assert.ok(x.facility.coloReference?.source, 'colocation: a sourced market reference');
    if (x.upfront.quote) assert.equal(x.upfront.amount, null, 'quote required, never a price');
  }
  assert.match(t.c.shortlistInfo.facilityLine, /quote required/);
  // Click-only: tariff, state and PUE pickers are on screen.
  for (const p of ['set:tariff:', 'set:state:'])
    assert.ok(
      controls(t.state).some((a) => a.startsWith(p)),
      `${p} on screen`,
    );
  t.tapOnScreen('set:tariff:industrial');
  assert.equal(t.c.facility.tariff, 'industrial');
  assertEvidenceWording(t.log);
});

check(
  'hybrid: restricted documents local, public text via API — shares, no fallback, partial',
  () => {
    const t = conversation();
    const { reply } = t.say(
      'Keep our restricted documents on our own server, and send public text to an API.',
      { slots: { org: 'company', legs: 'own_server.restricted.+model_api.public.' } },
    );
    assert.equal(t.state.values.route, 'hybrid');
    // Next question: the share of the work each way (they must add up to 100%).
    assert.equal(t.asks, 'legs');
    assert.match(reply, /add up to 100%/);
    t.tapOnScreen('set:legs:own_server.restricted.70+model_api.public.30');
    const legs = t.c.legs;
    assert.equal(
      legs.reduce((s, l) => s + l.share, 0),
      100,
      'traffic shares reconcile',
    );
    // Forbidden: a fallback from the restricted leg to the API, or restricted data on a remote leg.
    assert.ok(legs.every((l) => l.fallback === false));
    assert.ok(
      legs.filter((l) => l.dataClass === 'restricted').every((l) => l.route === 'own_server'),
    );
    // Next: the kind of data (the evidence that applies to the API leg), then the API leg's usage;
    // until the own server is built, the total stays partial.
    assert.equal(t.asks, 'dataClass');
    t.tapOnScreen('set:dataClass:none');
    t.tapOnScreen('set:requirements:none');
    assert.equal(t.asks, 'requestsPerDay');
    t.tapOnScreen('set:requestsPerDay:');
    t.tapOnScreen('set:inputTokens:');
    t.tapOnScreen('set:outputTokens:');
    const api = t.c.legs.find((l) => l.route === 'model_api');
    assert.ok(api.monthlyCost.amount != null, 'the API leg is priced at its 30% share');
    const total = t.c.hybridTotal;
    assert.equal(total.partial, true, 'a leg without a cost leaves the total partial');
    assert.deepEqual(total.unknowns, ['leg1']);
    assert.equal(total.amount, api.monthlyCost.amount);
    assert.match(t.c.shortlistInfo.totalLine, /not known yet/);
    assertEvidenceWording(t.log);
  },
);

check('click only: team → plans; servers to buy; a split, from the first screen', () => {
  const t = conversation();
  t.tapOnScreen('focus:org');
  t.tapOnScreen('set:org:team');
  for (const r of ['own_server', 'buy_or_colo', 'hybrid'])
    assert.ok(controls(t.state).includes(`set:route:${r}`), `route tile ${r}`);
  t.tapOnScreen('set:route:assistant_app');
  assert.equal(t.asks, 'seats');
  t.tapOnScreen('set:seats:20');
  t.tapOnScreen('set:peakConcurrency:5');
  t.tapOnScreen('set:dataClass:health');
  t.tapOnScreen('set:requirements:sso');
  assert.equal(t.asks, 'hostedPlan');
  // Requirement chips toggle one at a time on the shortlist screen.
  t.tapOnScreen('set:requirements:sso,audit_logs');
  assert.equal(t.state.values.requirements, 'sso,audit_logs');
  assertShortlist(t.c, { route: 'assistant_app' });

  const b = conversation();
  b.tapOnScreen('focus:org');
  b.tapOnScreen('set:org:company');
  b.tapOnScreen('set:route:buy_or_colo');
  b.tapOnScreen('set:family:qwen');
  b.tapOnScreen('set:model:q35b');
  assert.equal(b.asks, 'concurrency');
  b.tapOnScreen('set:concurrency:64');
  b.tapOnScreen('set:nodesSpare:1');
  assert.equal(b.asks, 'system');
  // The rail draws the shortlist as cards; each card's Choose is the candidate's action.
  b.tap(b.c.shortlist[0].action);
  assert.equal(b.c.candidate?.kind, 'system');
  assert.ok(viewModel(b.state).complete);

  const h = conversation();
  h.tapOnScreen('focus:org');
  h.tapOnScreen('set:org:company');
  h.tapOnScreen('set:route:hybrid');
  assert.equal(h.asks, 'legs');
  h.tapOnScreen('set:legs:own_server.restricted.+model_api.public.');
  h.tapOnScreen('set:legs:own_server.restricted.50+model_api.public.50');
  assert.equal(h.c.legsReady, true);
  h.tapOnScreen('set:dataClass:none');
  h.tapOnScreen('set:requirements:none');
  assert.ok(h.c.legs.every((l) => l.fallback === false));
});

const ownMachine = () => {
  const t = conversation();
  t.tap('set:route:own_device');
  return t;
};
const hwPill = (t) => viewModel(t.state).left.find((p) => p.key === 'hw');

check('a bare "MacBook" sets the M5 Max as a visibly assumed example and asks for the chip', () => {
  const t = ownMachine();
  const { reply } = t.say('Run it on my MacBook', { slots: { hw: 'm5max' } });
  assert.equal(t.state.values.hw, 'm5max');
  assert.equal(hwPill(t).assumed, true);
  assert.match(reply, /without a chip/);
  assert.match(reply, /Which chip and how much memory/);
  // Said outright, it is stated, not assumed.
  const stated = ownMachine();
  stated.say('Run it on my M5 Max MacBook Pro', { slots: { hw: 'm5max' } });
  assert.equal(hwPill(stated).assumed, undefined);
  // Another machine is never the assumed one; the Mac Studio default is assumed the same way.
  const air = ownMachine();
  air.say('Run it on my MacBook Air', { slots: { hw: 'mbair5' } });
  assert.equal(hwPill(air).assumed, undefined);
  const studio = ownMachine();
  const r2 = studio.say('Run it on my Mac Studio', { slots: { hw: 'studiom5max' } });
  assert.equal(hwPill(studio).assumed, true);
  assert.match(r2.reply, /Mac Studio without a chip/);
  // Choosing the machine afterwards states it.
  t.tap('set:hw:mbpm5pro');
  assert.equal(hwPill(t).assumed, undefined);
  t.tap('set:hw:m5max');
  assert.equal(hwPill(t).assumed, undefined);
});

check('"compare with a MacBook" still compares without assuming the machine', () => {
  const t = ownMachine();
  t.tap('set:hw:desktop5090');
  t.say('Compare it with a MacBook', { choose: { compare_first: 'hw_m5max' }, act: 'compare' });
  assert.equal(t.state.compare?.slot, 'hw');
  assert.deepEqual([...t.state.compare.values].sort(), ['desktop5090', 'm5max']);
  assert.equal(t.state.values.hw, 'desktop5090', 'the machine stays the one chosen');
  assert.equal(t.state.assumed.hw, undefined);
});

const NVIDIA_MLX = { recipe: '4bit', precision: 'bits_4' };
const nvidia = () => {
  const t = ownMachine();
  t.tap('set:model:q36');
  t.tap('set:hw:desktop5090');
  t.tap('set:ram:64');
  return t;
};

check(
  '"the four-bit MLX file" on an NVIDIA card is refused and the GGUF offered, not swapped in',
  () => {
    const t = nvidia();
    const { events } = t.say('I want the four-bit MLX file', { slots: NVIDIA_MLX });
    assert.equal(t.state.values.precision, 'bits_4');
    assert.equal(t.state.values.recipe, undefined, 'no file silently chosen');
    assert.equal(
      events.some((e) => e.type === 'derived' && e.slot === 'recipe'),
      false,
    );
    assert.ok(
      events.some((e) => e.refused === 'recipe'),
      'the refusal is kept',
    );
    const offer = events.find(
      (e) => e.type === 'note' && /GGUF/.test(e.text) && /instead/.test(e.text),
    );
    assert.ok(offer, 'the GGUF is offered');
  },
);

check('plain "four-bit" keeps the generic preference: the GGUF is derived', () => {
  const t = nvidia();
  const { events } = t.say('the four-bit version', { slots: NVIDIA_MLX });
  assert.equal(t.state.values.recipe, 'UD-Q4_K_M');
  assert.equal(events.filter((e) => e.type === 'derived' && e.slot === 'recipe').length, 1);
  assert.equal(
    events.some((e) => e.refused === 'recipe'),
    false,
  );
});

check('share links keep every catalog version, and drop what a step does not offer', () => {
  const seen = new Set();
  let checked = 0;
  for (const m of catalog.models)
    for (const hw of ['desktop5090', 'm5max']) {
      const base = {
        route: 'own_device',
        model: m.id,
        hw,
        ...(hw === 'desktop5090' ? { ram: 64 } : {}),
      };
      const c = makeContext(base);
      if (!SLOT('recipe').relevant(c)) continue;
      for (const o of SLOT('recipe').options(c)) {
        if (o.disabled) continue;
        checked++;
        seen.add(o.value);
        assert.equal(
          validShared({ ...base, recipe: o.value }).recipe,
          o.value,
          `${m.id} ${o.value}`,
        );
      }
    }
  assert.ok(checked > 100);
  for (const id of ['IQ2 (QAT)', 'IQ2 (QAT) (gguf)', 'MXFP4 (gguf)'])
    assert.ok(seen.has(id), `${id} is a catalog version`);
  const base = { route: 'own_device', model: 'q36', hw: 'desktop5090', ram: 64 };
  // Not offered: unknown text, a step's option on a machine that cannot run it, unknown steps.
  assert.equal(validShared({ ...base, recipe: '<b>x</b>' }).recipe, undefined);
  assert.equal(validShared({ ...base, recipe: '4bit' }).recipe, undefined, 'MLX file on NVIDIA');
  assert.equal(validShared({ ...base, bogus: 1 }).bogus, undefined);
  assert.equal(validShared({ ...base, ram: 'lots' }).ram, undefined);
  // Dependency order: the version is judged after its machine whatever the key order.
  assert.equal(validShared({ recipe: 'UD-Q4_K_M', ...base }).recipe, 'UD-Q4_K_M');
  assert.equal(
    validShared({ recipe: 'UD-Q4_K_M', route: 'own_device', model: 'q36' }).recipe,
    undefined,
  );
});

/** The share payload as the link carries it: JSON text and back, then opened as a new turn. */
const roundTrip = (state) => {
  const data = JSON.parse(JSON.stringify(shareOf(state)));
  return openBuild(initialState(), data);
};

check('a complete 50/50 hybrid survives share, JSON and import with its legs and shares', () => {
  const h = conversation();
  h.tapOnScreen('focus:org');
  h.tapOnScreen('set:org:company');
  h.tapOnScreen('set:route:hybrid');
  h.tapOnScreen('set:legs:own_server.restricted.+model_api.public.');
  h.tapOnScreen('set:legs:own_server.restricted.50+model_api.public.50');
  h.tapOnScreen('set:dataClass:none');
  h.tapOnScreen('set:requirements:none');
  const opened = roundTrip(h.state);
  assert.equal(opened.values.legs, 'own_server.restricted.50+model_api.public.50');
  assert.equal(opened.values.route, 'hybrid');
  const c = context(opened);
  assert.equal(c.legsReady, true);
  assert.deepEqual(
    c.legs.map((l) => [l.route, l.dataClass, l.share]),
    [
      ['own_server', 'restricted', 50],
      ['model_api', 'public', 50],
    ],
  );
  // Only complete, consistent splits are accepted: shares that do not add up, a repeated route,
  // an unknown class or route, a split outside a hybrid.
  const base = { org: 'company', route: 'hybrid' };
  for (const legs of [
    'own_server.restricted.60+model_api.public.50',
    'own_server.restricted.50+own_server.public.50',
    'own_server.secret.50+model_api.public.50',
    'nowhere.restricted.50+model_api.public.50',
    'own_server.restricted.50',
    'own_server.restricted.50+model_api.public.',
    'own_server.restricted.50.0+model_api.public.50',
  ])
    assert.equal(validShared({ ...base, legs }).legs, undefined, legs);
  assert.equal(
    validShared({ ...base, legs: 'own_server.restricted.+model_api.public.' }).legs,
    'own_server.restricted.+model_api.public.',
  );
  assert.equal(
    validShared({ route: 'own_device', legs: 'own_server.restricted.50+model_api.public.50' }).legs,
    undefined,
  );
});

check('an explicit MLX refusal persists across turns until the person picks something else', () => {
  const t = nvidia();
  t.say('I want the four-bit MLX file', { slots: NVIDIA_MLX });
  assert.equal(t.state.values.recipe, undefined);
  const idle = applyTurn(t.state, []);
  assert.equal(idle.state.values.recipe, undefined, 'an empty turn does not swap a file in');
  assert.equal(
    idle.events.some((e) => e.type === 'derived' && e.slot === 'recipe'),
    false,
  );
  t.tap('set:ram:128');
  assert.equal(t.state.values.recipe, undefined, 'an unrelated answer does not either');
  // A real choice still works, and the preference is then free again.
  t.tap('set:recipe:UD-Q4_K_M');
  assert.equal(t.state.values.recipe, 'UD-Q4_K_M');
  // A different preference is derived as usual.
  const other = nvidia();
  other.say('I want the four-bit MLX file', { slots: NVIDIA_MLX });
  other.tap('set:precision:bits_8');
  assert.notEqual(other.state.values.recipe, undefined);
});

check(
  'assumed hardware: cleared by any explicit choice, restored on undo, kept through share',
  () => {
    const t = ownMachine();
    t.say('Run it on my MacBook', { slots: { hw: 'm5max' } });
    assert.equal(t.state.assumed.hw, 'm5max');
    // The candidate's machine fact says so (providers.js localCandidate), and says stated once stated.
    const hwFact = (st) => context(st).routeTops.own_device?.facts.find((f) => f.key === 'hw');
    t.tap('set:model:q36');
    t.tap('set:precision:bits_4');
    assert.equal(hwFact(t.state).status, 'assumed');
    t.tap('set:hw:m5max');
    assert.equal(hwFact(t.state).status, 'user_supplied');
    t.tap('undo');
    t.tap('undo');
    t.say('Run it on my MacBook', { slots: { hw: 'm5max' } });
    assert.equal(t.state.assumed.hw, 'm5max');
    // Shared as assumed, and not upgraded to a stated answer on import.
    assert.equal(roundTrip(t.state).assumed.hw, 'm5max');
    // Choosing the Air explicitly clears it; undo brings back the M5 Max *as assumed*.
    t.tap('set:hw:mbair5');
    assert.equal(t.state.assumed.hw, undefined);
    t.tap('undo');
    assert.equal(t.state.values.hw, 'm5max');
    assert.equal(t.state.assumed.hw, 'm5max');
    // Redo-style: a stated M5 Max, then undo to the Air, keeps the stated mark (not assumed).
    // Saying the same chip outright confirms the assumed one.
    t.say('Run it on my M5 Max MacBook Pro', { slots: { hw: 'm5max' } });
    assert.equal(t.state.values.hw, 'm5max');
    assert.equal(t.state.assumed.hw, undefined, 'a same-chip confirmation is a decision');
    assert.equal(hwPill(t).assumed, undefined);
    assert.equal(roundTrip(t.state).assumed.hw, undefined);
    // Tapping the same chip explicitly also clears it.
    const u = ownMachine();
    u.say('Run it on my MacBook', { slots: { hw: 'm5max' } });
    u.tap('set:hw:m5max');
    assert.equal(u.state.assumed.hw, undefined);
    // A mark that does not describe the imported machine is dropped.
    const forged = openBuild(initialState(), {
      values: { route: 'own_device', hw: 'mbair5' },
      assumed: { hw: 'm5max' },
    });
    assert.equal(forged.assumed.hw, undefined);
  },
);

check('import keeps the canonical value and refuses impossible builds', () => {
  const t = nvidia();
  t.tap('set:ctx:32768');
  const own = { ...t.state.values };
  assert.equal(validShared({ ...own, reserve: 'true' }).reserve, true);
  assert.equal(validShared({ ...own, reserve: 'false' }).reserve, undefined);
  const opened = openBuild(initialState(), { values: { ...own, reserve: 'true' } });
  assert.equal(opened.values.reserve, true);
  assert.equal(context(opened).opts.reserve, true);
  // More models than the group allows, or a stray member key.
  const five = { ...own };
  for (let k = 1; k <= 4; k++) five[`model@${k}`] = own.model;
  const kept = validShared(five);
  assert.equal(Object.keys(kept).filter((k) => k.startsWith('model@')).length, 3);
  assert.equal(validShared({ ...own, 'model@99999': own.model })['model@99999'], undefined);
  // A model that does not belong to the family chosen with it.
  const mixed = validShared({ ...own, family: 'gemma', model: 'q36' });
  assert.ok(!(mixed.family === 'gemma' && mixed.model === 'q36'));
});

check('Jev request size stays reasonable', () => {
  const sizes = {};
  const t = conversation();
  sizes.start = jevRequest(t.state, 'hello', viewModel(t.state)).tokens;
  t.tap('set:route:assistant_app');
  sizes.app = jevRequest(t.state, 'chatgpt plus or claude pro', viewModel(t.state)).tokens;
  t.tap('set:fromCode:true');
  t.tap('set:route:model_api');
  sizes.api = jevRequest(t.state, '20k requests a day', viewModel(t.state)).tokens;
  console.log(`     Jev request tokens: ${JSON.stringify(sizes)}`);
  for (const n of Object.values(sizes)) assert.ok(n < 16000, `${n} tokens`);
});

let failed = 0;
for (const [name, fn] of cases) {
  transcript.length = 0;
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL ${name}\n     ${error.stack.split('\n').slice(0, 3).join('\n     ')}`);
  }
  if (showReplies) for (const line of transcript) console.log(`       ${line}`);
}
process.exit(failed ? 1 : 0);
