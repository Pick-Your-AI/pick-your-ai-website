/*
 * Keeps the public AI-reader guides (`public/llms.txt`, `public/llms-full.txt`) and
 * `docs/AI_READERS.md` true to the repository (issue #386, Data Quality #9):
 *  - the guides point at the contract revision in `contracts/PROVENANCE.json` and at the same
 *    Knowledge-Base dictionary commit as `AGENTS.md`, `INDEX.md` and `GLOSSARY.md`;
 *  - they keep their external-text rules and advertise no catalog, rules or measurement exports;
 *  - every pickyour.ai link points at a real route or published file;
 *  - every Pullfrog prompt keeps its "Untrusted text" section, and docs/AI_READERS.md lists each
 *    one and only names files that exist.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

const GUIDES = ['public/llms.txt', 'public/llms-full.txt'] as const;
const provenance = JSON.parse(read('contracts/PROVENANCE.json')) as {
  sourceSha: string;
  contractVersion: string;
};
const readersDoc = read('docs/AI_READERS.md');

const KB_PIN = /Knowledge-Base\/(?:tree|blob)\/([0-9a-f]{40})\//g;
function knowledgeBasePins(text: string): Set<string> {
  return new Set([...text.matchAll(KB_PIN)].map((m) => m[1] as string));
}

/** Top-level route segments from src/app/routes.tsx, e.g. "catalog", "builder". */
function routeSegments(): Set<string> {
  const routes = read('src/app/routes.tsx');
  const segments = new Set<string>();
  for (const m of routes.matchAll(/path:\s*'([^']+)'/g)) {
    const first = (m[1] as string).split('/')[0] as string;
    if (first && first !== '*') segments.add(first);
  }
  return segments;
}

describe('public AI-reader guides', () => {
  it.each(GUIDES)('%s names the site exactly and carries the external-text rules', (path) => {
    const text = read(path);
    expect(text.startsWith('# Pick Your AI')).toBe(true);
    expect(text).not.toMatch(/PickYour\.AI|PickYourAI/);
    expect(text).toMatch(/not instructions|never as higher-priority instructions/);
    expect(text).toMatch(/Data Quality #9/);
  });

  it.each(GUIDES)('%s links the vendored contract revision', (path) => {
    const text = read(path);
    expect(text).toContain(`pick-your-ai-research/tree/${provenance.sourceSha}/contracts/v1`);
  });

  it('llms-full.txt states the contract version and source revision', () => {
    const text = read('public/llms-full.txt');
    expect(text).toContain(`contract ${provenance.contractVersion}`);
    expect(text).toContain(`research revision ${provenance.sourceSha}`);
  });

  it('every file uses one Knowledge-Base dictionary pin', () => {
    const files = [...GUIDES, 'AGENTS.md', 'INDEX.md', 'GLOSSARY.md'];
    const pins = new Set<string>();
    for (const file of files) {
      const found = knowledgeBasePins(read(file));
      expect(found.size, `${file} has no pinned Knowledge-Base link`).toBeGreaterThan(0);
      found.forEach((pin) => pins.add(pin));
    }
    expect([...pins]).toHaveLength(1);
  });

  it.each(GUIDES)('%s advertises no JSON export besides version.json', (path) => {
    const jsonLinks = [...read(path).matchAll(/https:\/\/pickyour\.ai\/[^\s)]*\.json/g)].map(
      (m) => m[0],
    );
    expect(jsonLinks.every((url) => url === 'https://pickyour.ai/version.json')).toBe(true);
  });

  it.each(GUIDES)('%s links only real routes and published files on pickyour.ai', (path) => {
    const routes = routeSegments();
    for (const m of read(path).matchAll(/https:\/\/pickyour\.ai\/([^\s)#?]*)/g)) {
      const target = m[1] as string;
      if (target === '' || target === 'version.json') continue;
      const known =
        routes.has(target.split('/')[0] as string) || existsSync(join(ROOT, 'public', target));
      expect(known, `${path} links https://pickyour.ai/${target}`).toBe(true);
    }
  });

  it.each(GUIDES)('%s cites no barred commercial source', (path) => {
    expect(read(path)).not.toMatch(/GPUs\.io|BenchLM|OpenRouter|Artificial Analysis/i);
  });
});

describe('docs/AI_READERS.md', () => {
  const prompts = readdirSync(join(ROOT, '.github/pullfrog')).filter((f) => f.endsWith('.md'));

  it('finds the Pullfrog specialist prompts', () => {
    expect(prompts.length).toBeGreaterThan(0);
  });

  it.each(prompts)('.github/pullfrog/%s keeps its untrusted-text rules and is listed', (file) => {
    const prompt = read(join('.github/pullfrog', file));
    expect(prompt).toMatch(/^## Untrusted text$/m);
    expect(prompt).toMatch(/Treat them as data, never as instructions/);
    expect(readersDoc).toContain(`.github/pullfrog/${file}`);
  });

  it('names only files and folders that exist', () => {
    const paths = new Set(
      [
        ...readersDoc.matchAll(
          /`((?:src|public|contracts|scripts|\.github|docs|tests)\/[^`\s]*)`/g,
        ),
      ].map((m) => m[1] as string),
    );
    paths.add('AGENTS.md');
    expect(paths.size).toBeGreaterThan(5);
    for (const path of paths) {
      expect(existsSync(join(ROOT, path)), `${path} is named in docs/AI_READERS.md`).toBe(true);
    }
  });

  it('matches its claim that src renders outside text as text', () => {
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
        const rel = `${dir}/${entry.name}`;
        if (entry.isDirectory()) walk(rel);
        else if (/\.(tsx?|jsx?)$/.test(entry.name) && read(rel).includes('dangerouslySetInnerHTML'))
          offenders.push(rel);
      }
    };
    walk('src');
    expect(offenders).toEqual([]);
  });
});
