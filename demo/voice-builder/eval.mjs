// Replays recorded voice turns through the current hearing layer, engine and Jev, and scores the
// outcome against what should have happened: a correction for turns flagged "That's wrong" (or
// labelled in review), otherwise what the UI did (ignored utterances should change nothing).
// Run after changing schema.json, phrasebook.json, catalog.json, engine.js, hearing.js or
// dictionary.json:
//   npm run demo:voice:eval [-- --session <id>] [--corrected-only] [--replies]
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SLOT, makeContext } from './domain.js';
import { applyTurn, initialState, interpret, narrate, viewModel } from './engine.js';
import { clean } from './hearing.js';

const here = dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile(resolve(here, '../../.env'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
const KEY = process.env.TYPESAFE_API_KEY;
const MODEL = process.env.JEV_MODEL || 'jev-latest';
const SESSIONS = join(here, 'sessions');
const dictionary = JSON.parse(await readFile(join(here, 'dictionary.json'), 'utf8'));

const args = process.argv.slice(2);
const sessionFilter = args.includes('--session') ? args[args.indexOf('--session') + 1] : null;
const correctedOnly = args.includes('--corrected-only');
const showReplies = args.includes('--replies');

if (!KEY) {
  console.error('TYPESAFE_API_KEY is empty in .env');
  process.exit(2);
}

async function loadRecords() {
  let files;
  try {
    files = (await readdir(SESSIONS)).filter((f) => f.endsWith('.jsonl'));
  } catch {
    files = [];
  }
  const records = [];
  for (const f of files) {
    for (const line of (await readFile(join(SESSIONS, f), 'utf8')).split('\n')) {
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
  for (const t of records) {
    const previous = lastReply.get(t.session);
    if (t.type === 'turn' && t.reply) lastReply.set(t.session, t.reply);
    if (!((t.type === 'turn' && t.input.kind !== 'click') || t.type === 'ignored')) continue;
    const correction = t.type === 'turn' ? corrections.get(id(t)) : null;
    if (t.type === 'turn' && flags.has(id(t)) && !correction) {
      flaggedWithoutCorrection += 1;
      continue;
    }
    if (correctedOnly && !correction) continue;
    cases.push({
      id: t.type === 'turn' ? id(t) : `${t.session}#ignored@${t.at}`,
      raw: t.input.raw ?? t.input.text,
      echoSources,
      before: t.before,
      expected: correction ? correction.expected : t.after,
      source: correction ? 'correction' : 'accepted',
      note: correction?.note ?? null,
    });
  }
  return { cases, flaggedWithoutCorrection };
}

async function ask(body) {
  const res = await fetch('https://api.typesafe.ai/v1/systemone', {
    method: 'POST',
    headers: { authorization: `Bearer ${KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, ...body }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Jev ${res.status}: ${JSON.stringify(data).slice(0, 300)}`);
  return data;
}

const NAV = ['focus', 'inspect', 'compare'];

// A difference counts only for a step that applies in at least one of the two builds: a stored
// answer to a step that is hidden in both (e.g. the model family once a model is chosen) changes
// nothing the user sees.
function diff(got, expected, known) {
  const out = [];
  const gc = makeContext(got.values);
  const ec = makeContext(expected.values);
  const slots = new Set([...Object.keys(got.values), ...Object.keys(expected.values)]);
  for (const s of slots) {
    const slot = SLOT(s);
    if (slot && !slot.relevant(gc) && !slot.relevant(ec)) continue;
    if (String(got.values[s]) !== String(expected.values[s]))
      out.push({
        field: s,
        got: got.values[s] ?? null,
        expected: expected.values[s] ?? null,
        isNew: Boolean(known && !known.has(s)),
      });
  }
  for (const n of NAV) {
    if (JSON.stringify(got[n] ?? null) !== JSON.stringify(expected[n] ?? null))
      out.push({ field: n, got: got[n] ?? null, expected: expected[n] ?? null });
  }
  return out;
}

async function run(c) {
  const state = { ...initialState(), ...c.before, hints: {} };
  const request = jevRequest(state, c.said, viewModel(state));
  const data = await ask(request.body);
  const { actions } = resolveAnswers(state, data.answers ?? {}, request, false);
  const { state: next } = applyTurn(state, actions);
  return { ...c, actions, diffs: diff(next, c.expected) };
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
  const ok = !r.error && !r.diffs.length;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${r.id.padEnd(34)} [${r.source}] "${r.said}"`);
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
const tokens = results.map((r) => r.tokens).filter(Boolean);
if (tokens.length) console.log(`  Jev request size: up to ~${Math.max(...tokens)} tokens`);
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
