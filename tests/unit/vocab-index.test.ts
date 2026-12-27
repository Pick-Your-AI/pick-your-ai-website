// @vitest-environment node
/*
 * Keeps INDEX.md (#382) honest. The index tells people and agents where each term is defined, so
 * it must not point at files that moved, name symbols that were renamed, or miss new files in the
 * folders that define the site's vocabulary.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repository = fileURLToPath(new URL('../..', import.meta.url));
const INDEX = readFileSync(join(repository, 'INDEX.md'), 'utf8');

const LINK = /\[[^\]]*\]\(([^)\s]+)\)/g;
const CODE_FILE = /^(src|scripts)\/.+\.(ts|tsx|js|mjs)$/;
const JSON_FILE = /\.json$/;

/** Folders whose files must all be listed, and whether to include their subfolders. */
const INDEXED_FOLDERS: ReadonlyArray<{ path: string; recursive: boolean; only?: RegExp }> = [
  { path: 'src/contracts', recursive: false },
  { path: 'src/data', recursive: true },
  { path: 'src/domain', recursive: true },
  { path: 'src/lib', recursive: true },
  { path: 'src/features', recursive: true, only: /\.ts$/ },
  { path: 'contracts', recursive: false, only: /\.json$/ },
  { path: 'contracts/v1/schemas', recursive: false },
  { path: '.github/workflows', recursive: false },
  { path: 'docs', recursive: false, only: /\.md$/ },
];

interface IndexLine {
  readonly number: number;
  readonly text: string;
  readonly targets: readonly string[];
}

function localTarget(raw: string | undefined): string | null {
  if (raw === undefined || /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith('#')) return null;
  const path = raw.split('#')[0] ?? '';
  return path === '' ? null : path;
}

function indexLines(markdown: string): IndexLine[] {
  return markdown.split('\n').flatMap((text, i) => {
    const targets = [...text.matchAll(LINK)]
      .map((m) => localTarget(m[1]))
      .filter((t): t is string => t !== null);
    return targets.length > 0 ? [{ number: i + 1, text, targets }] : [];
  });
}

/** Backticked spans outside link labels, reduced to plain identifiers (`VITE_*` → `VITE_`). */
function identifiers(line: string): string[] {
  const prose = line.replace(LINK, ' ');
  return [...prose.matchAll(/`([^`]+)`/g)]
    .map((m) => m[1] ?? '')
    .filter((span) => !/[\s/:#=]/.test(span))
    .map((span) => span.replace(/^[[('"]+|[\])'"]+$/g, '').replace(/\*+$/, ''))
    .filter((span) => /^[A-Za-z_$][\w$.]*$/.test(span) && span.length >= 3);
}

function read(path: string): string {
  return readFileSync(join(repository, path), 'utf8');
}

function listFiles(folder: string, recursive: boolean): string[] {
  const absolute = join(repository, folder);
  return readdirSync(absolute).flatMap((name) => {
    const path = join(absolute, name);
    if (statSync(path).isDirectory()) {
      return recursive ? listFiles(relative(repository, path).split(sep).join('/'), true) : [];
    }
    return [relative(repository, path).split(sep).join('/')];
  });
}

const lines = indexLines(INDEX);
const linked = new Set(lines.flatMap((l) => l.targets.map((t) => t.replace(/\/$/, ''))));

describe('INDEX.md (vocabulary index, #382)', () => {
  it('links only to files and folders that exist', () => {
    const missing = lines.flatMap((l) =>
      l.targets
        .filter((t) => !existsSync(join(repository, t)))
        .map((t) => `line ${l.number}: ${t}`),
    );
    expect(missing).toEqual([]);
  });

  it('names only code symbols that still appear in the linked source', () => {
    const stale = lines.flatMap((l) => {
      const code = l.targets.filter((t) => CODE_FILE.test(t) && existsSync(join(repository, t)));
      if (code.length === 0) return [];
      const source = code.map(read).join('\n');
      return identifiers(l.text)
        .filter((id) => !source.includes(id))
        .map((id) => `line ${l.number}: \`${id}\` not found in ${code.join(', ')}`);
    });
    expect(stale).toEqual([]);
  });

  it('names only contract fields and values that still appear in the linked JSON', () => {
    const stale = lines.flatMap((l) => {
      if (l.targets.some((t) => CODE_FILE.test(t))) return [];
      const json = l.targets.filter((t) => JSON_FILE.test(t) && existsSync(join(repository, t)));
      if (json.length === 0) return [];
      const source = json.map(read).join('\n');
      return identifiers(l.text)
        .filter((id) => /^[a-z][a-z0-9_]*$/.test(id) && !source.includes(`"${id}"`))
        .map((id) => `line ${l.number}: "${id}" not found in ${json.join(', ')}`);
    });
    expect(stale).toEqual([]);
  });

  it('lists every file in the folders that define the vocabulary', () => {
    const unlisted = INDEXED_FOLDERS.flatMap(({ path, recursive, only }) =>
      listFiles(path, recursive).filter((file) => (only ? only.test(file) : true)),
    ).filter((file) => !linked.has(file));
    expect(unlisted, 'add a line to INDEX.md that says what each new file defines').toEqual([]);
  });
});

describe('identifiers', () => {
  it('keeps plain identifiers and drops paths, prose and link labels', () => {
    expect(
      identifiers(
        '- [`a.ts`](a.ts): `KIND_LABELS`, `VITE_*`, `demo.*`, `Included*`, `src/x.ts`, `npm run x`, `#382`, `T0`.',
      ),
    ).toEqual(['KIND_LABELS', 'VITE_', 'demo.', 'Included']);
  });
});
