// The website owns its index. The Knowledge Base owns shared terms and review decisions.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isSeq, parseDocument, stringify } from 'yaml';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const KB = 'https://raw.githubusercontent.com/Pick-Your-AI/pick-your-ai-knowledge-base';
const HANDBACK = 'vocab/pick-your-ai-website.yaml';
const WEBSITE = 'https://github.com/Pick-Your-AI/pick-your-ai-website';
const READERS = ['AGENTS.md', 'INDEX.md', 'GLOSSARY.md', 'public/llms.txt', 'public/llms-full.txt'];
const PIN =
  /https:\/\/github\.com\/Pick-Your-AI\/(?:pick-your-ai-)?Knowledge-Base\/(?:tree|blob)\/([a-f0-9]{40})\/dictionary(?=[/)#\s]|$)/gi;

async function upstream(revision, path) {
  const response = await fetch(`${KB}/${revision}/${path}`, { signal: AbortSignal.timeout(15000) });
  if (!response.ok)
    throw new Error(`Knowledge Base ${path} at ${revision}: HTTP ${response.status}`);
  return response.text();
}

export function indexEntries(markdown, root) {
  const entries = new Map();
  for (const [i, line] of markdown.split(/\r?\n/).entries()) {
    if (!line.startsWith('- ')) continue;
    const match = line.match(/^- \[`([^`]+)`\]\(([^)]+)\): (.+)$/);
    const where = `INDEX.md:${i + 1}`;
    if (!match || !match[3].trim() || match[3].includes('](')) {
      throw new Error(`${where}: use one linked path and a description per bullet`);
    }
    const [, label, path, what] = match;
    if (path.startsWith('https://')) continue;
    if (
      label !== path ||
      !/^[\w./-]+$/.test(path) ||
      path
        .replace(/\/$/, '')
        .split('/')
        .some((part) => ['', '.', '..'].includes(part))
    ) {
      throw new Error(`${where}: use the same repository-relative path for the label and target`);
    }
    if (!existsSync(join(root, path)))
      throw new Error(`${where}: missing ${path}. Update its link.`);
    if (entries.has(path)) throw new Error(`${where}: duplicate path ${path}`);
    entries.set(path, { path, what });
  }
  if (!entries.size) throw new Error('INDEX.md has no local entries');
  // An alternate bullet style can still pass Markdown link checks while losing an export row.
  for (const [, target] of markdown.matchAll(/\]\(([^)\s#]+)/g)) {
    if (!target.startsWith('https://') && !entries.has(target)) {
      throw new Error(`INDEX.md: give ${target} its own linked bullet and description`);
    }
  }
  return [...entries.values()];
}

// A hand-back can still cite an older snapshot for its glossary and decisions. Identify
// the exact source of the index separately, including when CI tests a synthetic merge.
function indexSource(markdown, entries) {
  const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  const revision = process.env.WEBSITE_INDEX_SHA || git('rev-parse', 'HEAD').trim();
  if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error('Expected a full website commit SHA');
  const paths = new Set(git('ls-tree', '-rtz', '--name-only', revision).split('\0'));
  const tracked = entries.every(({ path }) => paths.has(path.replace(/\/$/, '')));
  if (tracked && git('show', `${revision}:INDEX.md`) === markdown) {
    return `${WEBSITE}/blob/${revision}/INDEX.md`;
  }
  if (process.env.WEBSITE_INDEX_SHA) {
    throw new Error(
      `INDEX.md or its paths differ from ${revision}. Refresh the branch and rerun CI.`,
    );
  }
  return 'local preview (regenerate after committing the index and its files)';
}

export function updateHandback(source, entries, origin) {
  const doc = parseDocument(source);
  if (doc.errors.length) throw doc.errors[0];
  if (
    doc.get('repo') !== 'pick-your-ai-website' ||
    doc.getIn(['local_docs', 'index']) !== 'INDEX.md'
  ) {
    throw new Error(`Expected the website hand-back in ${HANDBACK}`);
  }
  const index = doc.get('index');
  if (!isSeq(index) || index.flow)
    throw new Error('Expected a block list under index in the hand-back');

  // Splice only the sequence. Re-serializing the document would reflow reviewed prose and comments.
  const [start, end] = index.range;
  const indent = source.slice(source.lastIndexOf('\n', start) + 1, start);
  const newline = source.includes('\r\n') ? '\r\n' : '\n';
  // The receiving dictionary gate uses PyYAML, which also recognizes YAML 1.1 scalars.
  const body =
    stringify(entries, { lineWidth: 0, compat: 'yaml-1.1' })
      .trimEnd()
      .replaceAll('\n', newline + indent) + newline;
  const prefix = source.slice(0, start);
  const marker = /(?:^|\n)[ \t]*# Website index source: ([^\r\n]+)\r?\n[ \t]*$/;
  const previous = prefix.match(marker)?.[1];
  // A later commit with the same rows does not warrant another patch.
  if (
    previous?.startsWith(WEBSITE + '/blob/') &&
    /^[a-f0-9]{40}\/INDEX\.md$/.test(previous.slice(WEBSITE.length + '/blob/'.length)) &&
    source.slice(start, end) === body
  )
    return source;
  const comment = `# Website index source: ${origin}${newline}${indent}`;
  return prefix.replace(marker, '\n' + indent) + comment + body + source.slice(end);
}

export function checkGlossary(glossary, terms, classes) {
  const concepts = new Map(
    [...terms.concepts, ...classes.concepts].map((concept) => [concept.id, concept]),
  );
  const local = new Set([...glossary.matchAll(/^\| `(term\.website\.[\w.]+)`/gm)].map((m) => m[1]));
  const references = new Set(
    [...glossary.matchAll(/`((?:term|upper)\.[\w.]+)`/g)].map((m) => m[1]),
  );
  const shared = [...references].filter((id) => !local.has(id));
  if (!shared.length) throw new Error('GLOSSARY.md: no shared concepts found');
  for (const id of shared) {
    const concept = concepts.get(id);
    if (!concept) throw new Error(`GLOSSARY.md: unknown concept ${id}`);
    if (concept.status === 'deprecated') {
      throw new Error(
        `GLOSSARY.md: ${id} is deprecated. Review ${concept.deprecated_by} before adopting it.`,
      );
    }
  }
  for (const row of glossary.split(/\r?\n/).filter((line) => line.startsWith('| `term.meta.'))) {
    const [id, upper, status] = [...row.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
    const concept = concepts.get(id);
    if (!concept || concept.broader !== upper || concept.status !== status) {
      throw new Error(
        `GLOSSARY.md: review the upper class and status of ${id} against the dictionary`,
      );
    }
  }
  return shared.length;
}

export function dictionaryPin(files) {
  const pins = new Set();
  for (const [file, text] of Object.entries(files)) {
    const matches = [...text.matchAll(PIN)];
    if (!matches.length) throw new Error(`${file}: missing pinned dictionary link`);
    for (const match of matches) pins.add(match[1]);
  }
  if (pins.size !== 1)
    throw new Error('The website documents cite conflicting dictionary revisions');
  return [...pins][0];
}

export function repin(text, current, next) {
  // Only touch live dictionary citations, including their displayed revision.
  return text
    .split('\n')
    .map((line) => {
      if (!line.match(PIN)) return line;
      return line
        .replace(PIN, (url) => url.replace(current, next))
        .replace(
          /(pinned at |Knowledge-Base commit )`[a-f0-9]{40}`/g,
          (_, label) => label + '`' + next + '`',
        )
        .replace(/\[`[a-f0-9]{40}`\]\(([^)]+)\)/g, (link, url) =>
          url.match(PIN) ? '[`' + next + '`](' + url + ')' : link,
        );
    })
    .join('\n');
}

// Git produces a reviewable patch for a second checkout and applies multi-file edits as a unit.
function patch(before, after) {
  const dir = mkdtempSync(join(tmpdir(), 'website-vocab-'));
  try {
    for (const [side, files] of [
      ['a', before],
      ['b', after],
    ]) {
      for (const [path, text] of Object.entries(files)) {
        const file = join(dir, side, path);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, text);
      }
    }
    const diff = spawnSync('git', ['diff', '--no-index', '--no-prefix', '--no-color', 'a', 'b'], {
      cwd: dir,
      encoding: 'utf8',
    });
    if (diff.error) throw diff.error;
    if (diff.status !== 0 && diff.status !== 1) throw new Error(diff.stderr);
    return diff.stdout;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main([command, argument, ...extra]) {
  if (extra.length) throw new Error('Too many arguments');
  if (command === 'patch') {
    const markdown = readFileSync(join(ROOT, 'INDEX.md'), 'utf8');
    const entries = indexEntries(markdown, ROOT);
    const origin = indexSource(markdown, entries);
    const source = argument
      ? readFileSync(join(argument, HANDBACK), 'utf8')
      : await upstream('main', HANDBACK);
    const updated = updateHandback(source, entries, origin);
    const diff = patch({ [HANDBACK]: source }, { [HANDBACK]: updated });
    console.error(
      `${entries.length} paths. ${HANDBACK} ${diff ? 'needs an update' : 'is current'}.`,
    );
    process.stdout.write(diff);
    return;
  }

  const files = Object.fromEntries(
    READERS.map((file) => [file, readFileSync(join(ROOT, file), 'utf8')]),
  );
  const current = dictionaryPin(files);
  if (command === 'pin' && !/^[0-9a-f]{40}$/.test(argument)) {
    throw new Error('Usage: npm run vocab:pin -- <full Knowledge Base commit SHA>');
  }
  if (command !== 'pin' && (command !== 'check' || argument))
    throw new Error('Expected check, patch or pin');
  const revision = argument ?? current;
  const [terms, classes] = await Promise.all([
    upstream(revision, 'dictionary/terms.json'),
    upstream(revision, 'dictionary/upper.json'),
  ]);
  const count = checkGlossary(files['GLOSSARY.md'], JSON.parse(terms), JSON.parse(classes));
  console.log(`Verified ${count} shared concept IDs at ${revision}.`);
  if (revision === current) return;

  const updated = Object.fromEntries(
    READERS.map((file) => [file, repin(files[file], current, revision)]),
  );
  execFileSync('git', ['apply', '-'], { cwd: ROOT, input: patch(files, updated) });
  console.log(
    'Updated the five website documents. Review the dictionary changes and run npm test.',
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
