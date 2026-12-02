// Replays recorded voice turns through the current engine and Jev, and scores the outcome against
// what should have happened: the user's correction for turns flagged "That's wrong", otherwise what
// the UI did (the user let it stand). Run after changing slots.js or engine.js:
//   npm run demo:voice:eval [-- --session <id>] [--corrected-only]
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyTurn, initialState, jevRequest, resolveAnswers, viewModel } from './engine.js';

const here = dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile(resolve(here, '../../.env'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
const KEY = process.env.TYPESAFE_API_KEY;
const MODEL = process.env.JEV_MODEL || 'jev-latest';
const SESSIONS = join(here, 'sessions');

const args = process.argv.slice(2);
const sessionFilter = args.includes('--session') ? args[args.indexOf('--session') + 1] : null;
const correctedOnly = args.includes('--corrected-only');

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
  for (const t of records.filter((r) => r.type === 'turn' && r.input.kind !== 'click')) {
    const correction = corrections.get(id(t));
    if (flags.has(id(t)) && !correction) {
      flaggedWithoutCorrection += 1;
      continue;
    }
    if (correctedOnly && !correction) continue;
    cases.push({
      id: id(t),
      said: t.input.text,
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

function diff(got, expected) {
  const out = [];
  const slots = new Set([...Object.keys(got.values), ...Object.keys(expected.values)]);
  for (const s of slots) {
    if (String(got.values[s]) !== String(expected.values[s]))
      out.push({ field: s, got: got.values[s] ?? null, expected: expected.values[s] ?? null });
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

const byField = new Map();
for (const r of results) {
  const ok = !r.error && !r.diffs.length;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${r.id.padEnd(34)} [${r.source}] "${r.said}"`);
  if (r.error) console.log(`      error: ${r.error}`);
  for (const d of r.diffs) {
    console.log(
      `      ${d.field}: got ${JSON.stringify(d.got)}, expected ${JSON.stringify(d.expected)}`,
    );
    byField.set(d.field, (byField.get(d.field) ?? 0) + 1);
  }
  if (!ok && r.note) console.log(`      note: ${r.note}`);
}
const passed = results.filter((r) => !r.error && !r.diffs.length).length;
console.log(
  `\n${passed}/${results.length} turns match (${Math.round((passed / results.length) * 100)}%).`,
);
for (const source of ['correction', 'accepted']) {
  const group = results.filter((r) => r.source === source);
  if (group.length)
    console.log(
      `  ${source}: ${group.filter((r) => !r.error && !r.diffs.length).length}/${group.length}`,
    );
}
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
