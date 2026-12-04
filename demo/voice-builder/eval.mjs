// Replays recorded voice turns through the current hearing layer, engine and Jev, and scores the
// outcome against what should have happened: a correction for turns flagged "That's wrong" (or
// labelled in review), otherwise what the UI did (ignored utterances should change nothing).
// Run after changing schema.json, phrasebook.json, catalog.json, engine.js, hearing.js or
// dictionary.json:
//   npm run demo:voice:eval [-- --session <id>] [--corrected-only] [--replies]
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { SLOT, makeContext } from './domain.js';
import { applyTurn, initialState, interpret, narrate, viewModel } from './engine.js';
import { clean, mergeDictionaries } from './hearing.js';

const here = dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile(resolve(here, '../../.env'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
const KEY = process.env.TYPESAFE_API_KEY;
const MODEL = process.env.JEV_MODEL || 'jev-latest';
const SESSIONS = join(here, 'sessions');
// Labelled recordings can also live in a private folder (they hold real people's words, and this
// repo is public): `--evals <dir>` or VOICE_EVALS_DIR, read from <dir>/sessions. A file there wins
// over a local file with the same name.
// The dictionary the page uses: the tracked seed plus this machine's learned entries (if any).
const readJson = (file) =>
  readFile(join(here, file), 'utf8').then(JSON.parse, (error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
const dictionary = mergeDictionaries(
  await readJson('dictionary.json'),
  await readJson('dictionary.local.json'),
);

const args = process.argv.slice(2);
const sessionFilter = args.includes('--session') ? args[args.indexOf('--session') + 1] : null;
const correctedOnly = args.includes('--corrected-only');
const showReplies = args.includes('--replies');
const evalsDir = args.includes('--evals')
  ? args[args.indexOf('--evals') + 1]
  : process.env.VOICE_EVALS_DIR || null;

if (!KEY) {
  console.error('TYPESAFE_API_KEY is empty in .env');
  process.exit(2);
}

async function loadRecords() {
  const byName = new Map();
  for (const dir of [SESSIONS, evalsDir && join(evalsDir, 'sessions')].filter(Boolean)) {
    let files;
    try {
      files = (await readdir(dir)).filter((f) => f.endsWith('.jsonl'));
    } catch {
      files = [];
    }
    for (const f of files) byName.set(f, join(dir, f));
  }
  const records = [];
  for (const path of byName.values()) {
    for (const line of (await readFile(path, 'utf8')).split('\n')) {
      if (line.trim()) records.push(JSON.parse(line));
    }
  }
  return records.filter((r) => !sessionFilter || r.session === sessionFilter);
}

function buildCases(records) {
  const id = (r) => `${r.session}#${r.turn}`;
  const flags = new Set(records.filter((r) => r.type === 'flag').map(id));
  const corrections = new Map(
    records.filter((r) => r.type === 'correction').map((r) => [id(r), r]),
  );
  const cases = [];
  let flaggedWithoutCorrection = 0;
  const lastReply = new Map(); // session → previous spoken reply (echo source for old recordings)
  // Recordings made before `pending` was recorded: the previous turn's "did you mean …?" (a clarify
  // action) is what a "Yes." answers.
  const lastPending = new Map();
  for (const t of records) {
    const previous = lastReply.get(t.session);
    const pending = lastPending.get(t.session) ?? null;
    if (t.type === 'turn' && t.reply) lastReply.set(t.session, t.reply);
    if (t.type === 'turn') {
      const clarify = (t.actions ?? []).find((a) => a.type === 'clarify');
      lastPending.set(
        t.session,
        clarify
          ? { slot: clarify.slot, values: clarify.values, heard: clarify.heard ?? null }
          : null,
      );
    }
    if (!((t.type === 'turn' && t.input.kind !== 'click') || t.type === 'ignored')) continue;
    // An ignored utterance is labelled with `"turn": "ignored@<at>"`.
    const correction = corrections.get(t.type === 'turn' ? id(t) : `${t.session}#ignored@${t.at}`);
    if (t.type === 'turn' && flags.has(id(t)) && !correction) {
      flaggedWithoutCorrection += 1;
      continue;
    }
    if (correctedOnly && !correction) continue;
    // Recordings made before the hearing layer have no raw text or echo sources: assume the previous
    // reply may have been playing from its start.
    const echoSources =
      t.input.echoSources ??
      (t.input.kind === 'speech' && previous ? [{ text: previous, from: 0, window: 3 }] : []);
    cases.push({
      id: t.type === 'turn' ? id(t) : `${t.session}#ignored@${t.at}`,
      raw: t.input.raw ?? t.input.text,
      echoSources,
      before: t.before && !('pending' in t.before) ? { ...t.before, pending } : t.before,
      expected: correction ? correction.expected : t.type === 'turn' ? t.after : t.before,
      source: correction
        ? `correction${correction.by ? ` (${correction.by})` : ''}`
        : t.type === 'turn'
          ? 'accepted'
          : `ignored (${t.reason})`,
      note: correction?.note ?? null,
      // Steps that existed when an accepted turn was recorded: the ones Jev was asked about, and
      // every step answered in the recorded snapshots (a value derived this turn, such as the
      // version a "best quality" preference picks, is known without its own question). Answers to
      // steps added since cannot be judged against that baseline; they are reported as "new".
      known:
        !correction && t.jev?.answers
          ? new Set([
              ...Object.keys(t.jev.answers)
                .filter((k) => k.startsWith('slot_'))
                .map((k) => k.slice(5)),
              ...Object.keys(t.before?.values ?? {}),
              ...Object.keys(t.after?.values ?? {}),
            ])
          : null,
    });
  }
  return { cases, flaggedWithoutCorrection };
}

async function ask(body) {
  const res = await fetch('https://api.typesafe.ai/v1/systemone', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${KEY}`,
      'content-type': 'application/json',
      'content-encoding': 'gzip',
    },
    body: gzipSync(JSON.stringify({ model: MODEL, ...body })),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Jev ${res.status}: ${JSON.stringify(data).slice(0, 300)}`);
  return data;
}

/** `ask` for one turn, adding up the round-trip time and billable input tokens of its calls. */
function timedAsk() {
  const jev = { ms: 0, inputTokens: 0, calls: 0 };
  const call = async (body) => {
    const started = performance.now();
    const data = await ask(body);
    jev.ms += performance.now() - started;
    jev.inputTokens += data.usage?.input_tokens ?? 0;
    jev.calls += 1;
    return data;
  };
  return { jev, call };
}

// Navigation and the person's settings ("quiet please", "read the options aloud") are scored too.
const NAV = ['focus', 'inspect', 'compare'];
// Recorded in snapshots since they carry them: compared when the expected state has the field.
const SETTINGS = ['muted', 'profile'];
// A step asked or answered in the recording is known. A later model's step ("model@1") is known
// when the step is and the recording already had that model on the machine: recordings made
// before several models were supported do not penalise answers about a second one.
function isKnown(known, key) {
  if (known.has(key)) return true;
  const [slot, member] = String(key).split('@');
  if (!known.has(slot)) return false;
  return member == null || [...known].some((k) => k.endsWith(`@${member}`));
}

// A difference counts only for a step that applies in at least one of the two builds: a stored
// answer to a step that is hidden in both (e.g. the model family once a model is chosen) changes
// nothing the user sees. Answers parked by another route are not part of the build, and a step's
// `unsetIs` value equals no answer (no route is the own-computer path). A label may also name the
// question that should be asked next (`asks`: the first step on screen), for turns where what
// matters is where the conversation goes.
function diff(got, expected, known) {
  const out = [];
  // A route the recording never had (reported as "new") must not also park the recorded answers
  // of the other route and fail them: those are judged on the recorded route.
  const newRoute = known && !isKnown(known, 'route') && got.values.route !== expected.values.route;
  const gc = makeContext(newRoute ? { ...got.values, route: expected.values.route } : got.values);
  const ec = makeContext(expected.values);
  const active = (c, values, s) => {
    const slot = SLOT(s);
    const v = slot && !slot.inRoute(c) ? undefined : values[s];
    return String(v ?? slot?.unsetIs ?? null);
  };
  const slots = new Set([...Object.keys(got.values), ...Object.keys(expected.values)]);
  for (const s of slots) {
    const slot = SLOT(s);
    if (slot && !slot.relevant(gc) && !slot.relevant(ec)) continue;
    if (active(gc, got.values, s) !== active(ec, expected.values, s))
      out.push({
        field: s,
        got: got.values[s] ?? null,
        expected: expected.values[s] ?? null,
        isNew: Boolean(known && !isKnown(known, s)),
      });
  }
  for (const n of [...NAV, ...SETTINGS.filter((k) => k in expected)]) {
    if (JSON.stringify(got[n] ?? null) !== JSON.stringify(expected[n] ?? null))
      out.push({ field: n, got: got[n] ?? null, expected: expected[n] ?? null });
  }
  if (expected.asks !== undefined) {
    // One step, or a list of steps that would all move the conversation forward.
    const asks = viewModel(got).displayed[0] ?? null;
    if (![expected.asks].flat().includes(asks))
      out.push({ field: 'asks', got: asks, expected: expected.asks });
  }
  // Routes: `shortlist` ({ route, min, max }) is the candidate list the turn must end with (2–3
  // by default, all of that route); `forbid` lists steps that must be neither asked nor answered
  // (no hardware question on the app route).
  if (expected.shortlist !== undefined) {
    const want = expected.shortlist;
    const list = gc.shortlist ?? [];
    const ok =
      list.length >= (want.min ?? 2) &&
      list.length <= (want.max ?? 3) &&
      (!want.route || (gc.route === want.route && list.every((x) => x.route === want.route)));
    if (!ok) out.push({ field: 'shortlist', got: list.map((x) => x.key), expected: want });
  }
  for (const id of expected.forbid ?? []) {
    const asked = viewModel(got).displayed.includes(id);
    if (asked || gc.values[id] != null)
      out.push({ field: `forbid:${id}`, got: asked ? 'asked' : gc.values[id], expected: null });
  }
  return out;
}

async function run(c) {
  const state = { ...initialState(), ...c.before, hints: {} };
  const heard = clean(c.raw, { echoSources: c.echoSources, dictionary });
  if (!heard.text)
    return {
      ...c,
      heard: '',
      outcome: 'ignored: echo',
      actions: [],
      diffs: diff(state, c.expected),
    };
  const { jev, call } = timedAsk();
  const { actions, addressed, request } = await interpret(
    state,
    heard.text,
    viewModel(state),
    call,
  );
  const tokens = request.tokens;
  if (!addressed)
    return {
      ...c,
      heard: heard.text,
      outcome: 'ignored: not addressed',
      actions,
      tokens,
      jev,
      // A label that expects an answer (`addressed: true`) fails when the turn is ignored.
      diffs: [
        ...diff(state, c.expected),
        ...(c.expected.addressed ? [{ field: 'addressed', got: false, expected: true }] : []),
      ],
    };
  const { state: next, events } = applyTurn(state, actions);
  const reply = narrate(state, next, events, { seed: c.id });
  return {
    ...c,
    heard: heard.text,
    outcome: 'applied',
    actions,
    tokens,
    jev,
    reply,
    diffs: diff(next, c.expected, c.known),
  };
}

const records = await loadRecords();
const { cases, flaggedWithoutCorrection } = buildCases(records);
if (!cases.length) {
  console.log(
    'No recorded spoken or typed turns yet. Use the demo (npm run demo:voice), then run this again.',
  );
  process.exit(0);
}

const results = [];
let next = 0;
await Promise.all(
  Array.from({ length: 4 }, async () => {
    while (next < cases.length) {
      const c = cases[next++];
      try {
        results.push(await run(c));
      } catch (error) {
        results.push({ ...c, error: error.message, diffs: [] });
      }
    }
  }),
);
results.sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));

const failing = (r) => r.diffs.filter((d) => !d.isNew);
const byField = new Map();
for (const r of results) {
  const ok = !r.error && !failing(r).length;
  console.log(
    `${ok ? 'PASS' : 'FAIL'}  ${r.id.padEnd(34)} [${r.source}] "${r.raw}"${r.heard !== undefined && r.heard !== r.raw ? ` → "${r.heard}"` : ''} (${r.outcome ?? 'error'})`,
  );
  if (r.error) console.log(`      error: ${r.error}`);
  for (const d of r.diffs) {
    console.log(
      `      ${d.isNew ? 'new ' : ''}${d.field}: got ${JSON.stringify(d.got)}, expected ${JSON.stringify(d.expected)}`,
    );
    if (!d.isNew) byField.set(d.field, (byField.get(d.field) ?? 0) + 1);
  }
  if (showReplies && r.reply) console.log(`      reply: ${r.reply}`);
  if (!ok && r.note) console.log(`      note: ${r.note}`);
}
const passed = results.filter((r) => !r.error && !failing(r).length).length;
console.log(
  `\n${passed}/${results.length} turns match (${Math.round((passed / results.length) * 100)}%).`,
);
for (const source of [...new Set(results.map((r) => r.source))]) {
  const group = results.filter((r) => r.source === source);
  if (group.length)
    console.log(
      `  ${source}: ${group.filter((r) => !r.error && !failing(r).length).length}/${group.length}`,
    );
}
// Per Jev turn (a routed turn adds both calls): the request size as estimated by the engine and
// as billed by Jev, and the round-trip time (4 turns run at once, as above).
const percentile = (xs, q) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * q))];
};
const spread = (label, xs, unit) =>
  xs.length &&
  console.log(
    `  ${label}: p50 ${Math.round(percentile(xs, 0.5))}${unit}, p95 ${Math.round(percentile(xs, 0.95))}${unit}, max ${Math.round(Math.max(...xs))}${unit}`,
  );
const asked = results.filter((r) => r.jev?.calls);
spread(
  'Jev request size (estimate)',
  asked.map((r) => r.tokens),
  ' tokens',
);
spread('Jev billed input', asked.map((r) => r.jev.inputTokens).filter(Boolean), ' tokens');
spread(
  'Jev round trip',
  asked.map((r) => r.jev.ms),
  ' ms',
);
if (byField.size)
  console.log(`  mismatches by field: ${[...byField].map(([f, n]) => `${f} ${n}`).join(', ')}`);
if (flaggedWithoutCorrection)
  console.log(
    `  ${flaggedWithoutCorrection} flagged turn(s) have no saved correction and were skipped.`,
  );

const report = join(SESSIONS, `eval-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
await writeFile(
  report,
  JSON.stringify({ model: MODEL, passed, total: results.length, results }, null, 2),
);
console.log(`Report: ${report}`);
