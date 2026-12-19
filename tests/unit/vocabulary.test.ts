// @vitest-environment node
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { onTestFinished, test } from 'vitest';
import { parse } from 'yaml';
import {
  checkGlossary,
  dictionaryPin,
  indexEntries,
  repin,
  updateHandback,
} from '../../scripts/vocabulary.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const website = 'https://github.com/Pick-Your-AI/pick-your-ai-website/blob/';
const origin = website + 'a'.repeat(40) + '/INDEX.md';
const draft = `repo: pick-your-ai-website
local_docs:
  index: INDEX.md
handback: draft
index:
  - path: old.md
    what: Previous description

# Lead-reviewed fields
terms: []
notes: "keep: exact wording"
`;

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'handback-test-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('apply the website patch once, preserve the rest of the draft and emit nothing on retry', () => {
  const kb = fixture();
  mkdirSync(join(kb, 'vocab'));
  const handback = join(kb, 'vocab/pick-your-ai-website.yaml');
  writeFileSync(handback, draft);
  const exportPatch = (revision = '') =>
    execFileSync(process.execPath, ['scripts/vocabulary.mjs', 'patch', kb], {
      cwd: root,
      env: { ...process.env, WEBSITE_INDEX_SHA: revision },
      encoding: 'utf8',
      stdio: 'pipe',
    });
  assert.throws(() => exportPatch('main'), /full website commit SHA/);
  execFileSync('git', ['apply', '-'], { cwd: kb, input: exportPatch() });
  const updated = readFileSync(handback, 'utf8');
  assert.ok(updated.startsWith(draft.slice(0, draft.indexOf('  - path:'))));
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
  }).trim();
  const committed = execFileSync('git', ['show', 'HEAD:INDEX.md'], { cwd: root, encoding: 'utf8' });
  const current = readFileSync(join(root, 'INDEX.md'), 'utf8');
  const source = committed === current ? website + revision + '/INDEX.md' : 'local preview';
  assert.ok(updated.includes('# Website index source: ' + source));
  assert.ok(updated.endsWith(draft.slice(draft.indexOf('# Lead-reviewed'))));
  const rows: { path: string; what: string }[] = parse(updated).index;
  assert.deepEqual(rows, indexEntries(current, root));
  assert.ok(rows.some(({ path }) => path === 'public/llms-full.txt'));
  assert.ok(rows.every(({ path }) => !path.startsWith('https:')));
  assert.equal(exportPatch(), '');
});

test('one edit repairs a rename without losing punctuation or creating duplicate paths', () => {
  const dir = fixture();
  const line = '- [`old.md`](old.md): Path: #123 and `id`.';
  writeFileSync(join(dir, 'old.md'), '');
  renameSync(join(dir, 'old.md'), join(dir, 'new.md'));
  assert.throws(() => indexEntries(line, dir), /INDEX.md:1: missing old.md/);
  const fixed = line.replaceAll('old.md', 'new.md');
  const updated = updateHandback(draft, indexEntries(fixed, dir), origin);
  assert.deepEqual(parse(updated).index, [{ path: 'new.md', what: 'Path: #123 and `id`.' }]);
  assert.throws(() => indexEntries(fixed + '\n' + fixed, dir), /duplicate/);
  assert.throws(
    () => indexEntries(fixed + '\n* [`old.md`](old.md): Other', dir),
    /own linked bullet/,
  );
  assert.throws(() => indexEntries(line.replaceAll('old.md', '../old.md'), dir), /relative path/);
  assert.throws(
    () => updateHandback(draft.replace('pick-your-ai-website', 'other'), [], origin),
    /website hand-back/,
  );
});

test('keep YAML 1.1 words and dates as text for the Knowledge Base checker', () => {
  const entries = [{ path: 'on', what: '2026-12-19' }];
  const updated = updateHandback(draft.replaceAll('\n', '\r\n'), entries, origin);
  assert.deepEqual(parse(updated, { version: '1.1' }).index, entries);
  const later = website + 'b'.repeat(40) + '/INDEX.md';
  assert.equal(updateHandback(updated, entries, later), updated);
  const preview = updateHandback(draft.replaceAll('\n', '\r\n'), entries, 'local preview');
  assert.equal(updateHandback(preview, entries, origin), updated);
  assert.equal(
    updateHandback(updated.replace(origin, website + 'main/INDEX.md'), entries, origin),
    updated,
  );
  const changed = updateHandback(updated, [{ path: 'new', what: 'Moved' }], later);
  assert.ok(changed.includes(later));
  assert.ok(!changed.includes(origin));
  assert.equal(changed.match(/# Website index source:/g)?.length, 1);
});

test('resolve shared and local IDs, including changes to status and class', () => {
  const glossary =
    '| `term.meta.index` | index | `upper.Document` | `frozen` |\n| `term.website.local` | label | `upper.Document` |';
  const terms = {
    concepts: [{ id: 'term.meta.index', status: 'frozen', broader: 'upper.Document' }],
  };
  const classes = { concepts: [{ id: 'upper.Document' }] };
  assert.equal(checkGlossary(glossary, terms, classes), 2);
  assert.throws(
    () => checkGlossary(glossary + '\n`term.unknown`', terms, classes),
    /unknown concept/,
  );
  assert.throws(() => checkGlossary(glossary.replace('frozen', 'draft'), terms, classes), /review/);
  const retired = {
    concepts: [
      { id: 'term.meta.index', status: 'deprecated', deprecated_by: 'term.meta.replacement' },
    ],
  };
  assert.throws(() => checkGlossary(glossary, retired, classes), /term.meta.replacement/);
});

test('refresh the five real dictionary citations and displayed SHAs without changing other references', () => {
  const files = ['AGENTS.md', 'INDEX.md', 'GLOSSARY.md', 'public/llms.txt', 'public/llms-full.txt'];
  const docs = Object.fromEntries(
    files.map((name) => [name, readFileSync(join(root, name), 'utf8')]),
  );
  const current = dictionaryPin(docs);
  const next = 'b'.repeat(40);
  const updated: Record<string, string> = {};
  for (const [name, text] of Object.entries(docs)) {
    updated[name] = repin(text, current, next);
    assert.equal(updated[name], text.replaceAll(current, next));
    assert.equal(repin(updated[name], next, next), updated[name]);
  }
  assert.equal(dictionaryPin(updated), next);
  assert.throws(() => dictionaryPin({ ...updated, old: docs['INDEX.md']! }), /conflicting/);
  const history = ' [Archive](https://example.org/tree/' + current + ')';
  const citation = 'https://github.com/Pick-Your-AI/Knowledge-Base/tree/' + current + '/dictionary';
  assert.equal(repin(citation + history, current, next), citation.replace(current, next) + history);
});
