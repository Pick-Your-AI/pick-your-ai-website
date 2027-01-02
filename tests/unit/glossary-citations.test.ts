/*
 * GLOSSARY.md (#383) maps website terms to Knowledge-Base concept IDs and cites the file and lines
 * that define each one. Line citations drift silently when code moves, so this test reads the
 * glossary and checks, on every `npm test`:
 *  - every `path:lines` citation names a file in this repository and lines that exist in it;
 *  - every backticked repository path (under src/, contracts/, scripts/, tests/, docs/, public/)
 *    and every relative Markdown link points at a file that exists;
 *  - every `term.website.*` row has a unique ID, one `upper.*` class and at least one citation;
 *  - line citations appear only in `term.website.*` rows and in bullets listed in BULLET_ANCHORS;
 *  - the cited lines of each row and bullet still contain every identifier listed for it
 *    (ANCHORS / BULLET_ANCHORS below), and each single citation contains at least one of them,
 *    so no citation in a row can drift to unrelated lines unnoticed.
 *
 * When a citation fails, find where the identifier lives now and update the glossary row. When you
 * add a row or a cited bullet, add its anchors here too.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const GLOSSARY = readFileSync(join(ROOT, 'GLOSSARY.md'), 'utf8');
const LINES = GLOSSARY.split('\n');

/** Identifiers each website term's cited lines must still contain. */
const ANCHORS: Record<string, RegExp[]> = {
  'term.website.component_kind': [/ComponentKind/, /KindActivation/],
  'term.website.stack_tier': [/export const LAYERS/, /TIER_LABELS/, /TIER_SUMMARIES/],
  'term.website.display_label_sidecar': [/KIND_LABELS/],
  'term.website.catalog_item': [/"billing_class"/, /"provenance"/, /"updated_at"/],
  'term.website.catalog_snapshot': [/"captured_at"/, /"revision"/, /"catalog_snapshot_id"/],
  'term.website.build_snapshot': [/MAX_REVISIONS_KEPT = 50/, /"lifecycle"/, /"selections"/],
  'term.website.selection_role': [/role: "primary"/, /ROLE_SEQUENCE/, /additional-/],
  'term.website.cas_revision': [/expectedRevision/, /DataError\('conflict'\)/],
  'term.website.starter_stack': [
    /export const STARTERS/,
    /Start a BLANK build/,
    /Starting a build must be an explicit choice/,
  ],
  'term.website.kind_need': [/kindNeed/, /'depends_on_mode'/],
  'term.website.rule_outcome': [/worstOutcome/, /fail > unknown > pass > skipped/],
  'term.website.rule_severity': [/const SEVERITY/],
  'term.website.compatibility_verdict': [
    /CompatibilityVerdict = 'compatible' \| 'incompatible' \| 'unknown'/,
    /compatibleOptions/,
    /No new rule failures/,
  ],
  'term.website.deployment_readiness': [/'blocked'/, /'needs_review'/],
  'term.website.on_unknown_policy': [/"on_unknown"/, /"defer"/],
  'term.website.graph_invalidation': [/affectedByChange/],
  'term.website.evaluation_number': [/#coefficient/, /private runtime brand/],
  'term.website.billing_class': [/`unknown` billing class is never zero/],
  'term.website.cost_coverage': [/'partial'/, /lower bound/],
  'term.website.evidence_date': [/Research #41/, /type EvidenceDate/],
  'term.website.recorded_verification': [/Recorded: verified/, /does not establish currentness/],
  'term.website.synthetic_flag': [/SyntheticBadge/],
  'term.website.data_mode': [/VITE_DATA_MODE/],
  'term.website.build_export': [/pickyour\.ai\/build-export/, /MAX_IMPORT_BYTES/, /`b1\./],
  'term.website.catalog_slug': [/idToSlug/, /slugToId/],
  'term.website.build_stamp': [/version\.json/, /dataMode/],
};

/** Bullets with line citations, keyed by text unique to the bullet. */
const BULLET_ANCHORS: Record<string, RegExp[]> = {
  '`term.deployment.serving_mode`': [
    /DeploymentModeValue/,
    /embedding_dimensions/,
    /similarity_metrics/,
  ],
  '`term.cost.monthly_budget`': [/monthly_budget/],
  '**`model`**': [/"model": "AI Model"/],
  '**`context`**': [/interface BuildContext/],
  '**`unknown`**': [/UNKNOWN/],
};

interface Citation {
  path: string;
  lines: number[];
  raw: string;
}

/** Parses `path:12`, `path:1-3,9` citations (repository files only). */
function citationsIn(text: string): Citation[] {
  const found: Citation[] = [];
  for (const m of text.matchAll(/`([A-Za-z0-9_./-]+\.[a-z]+):([0-9][0-9,-]*)`/g)) {
    const [raw, path, spec] = m as unknown as [string, string, string];
    const lines: number[] = [];
    for (const part of spec.split(',')) {
      const [a, b = a] = part.split('-').map(Number) as [number, number?];
      if (!(b >= a)) throw new Error(`${raw}: range runs backwards`);
      for (let n = a; n <= b; n++) lines.push(n);
    }
    found.push({ path, lines, raw });
  }
  return found;
}

function citedText(citations: Citation[]): string {
  return citations
    .map(({ path, lines }) => {
      const file = readFileSync(join(ROOT, path), 'utf8').split('\n');
      return lines.map((n) => file[n - 1] ?? '').join('\n');
    })
    .join('\n');
}

/** Every anchor is somewhere in the cited lines, and every single citation holds one of them. */
function expectAnchored(label: string, citations: Citation[], anchors: RegExp[]) {
  const all = citedText(citations);
  for (const anchor of anchors) {
    expect(all, `${label}: cited lines no longer contain ${anchor}`).toMatch(anchor);
  }
  for (const citation of citations) {
    const own = citedText([citation]);
    expect(
      anchors.some((a) => a.test(own)),
      `${label}: ${citation.raw} contains none of its anchors (${anchors.join(', ')})`,
    ).toBe(true);
  }
}

interface Row {
  id: string;
  upper: string;
  definition: string;
  citations: Citation[];
}

const ROWS: Row[] = LINES.filter((l) => l.startsWith('| `term.website.')).map((line) => {
  const cells = line
    .split('|')
    .slice(1, -1)
    .map((c) => c.trim());
  if (cells.length !== 5) throw new Error(`row does not have five cells: ${line.slice(0, 60)}`);
  const [id, , upper, definition, cite] = cells as [string, string, string, string, string];
  return { id: id.replace(/`/g, ''), upper, definition, citations: citationsIn(cite) };
});

describe('GLOSSARY.md citations (#383)', () => {
  it('cites only files and lines that exist', () => {
    const all = citationsIn(GLOSSARY);
    expect(all.length).toBeGreaterThan(30);
    for (const { path, lines, raw } of all) {
      const full = join(ROOT, path);
      expect(existsSync(full) && statSync(full).isFile(), `${raw}: file is missing`).toBe(true);
      const length = readFileSync(full, 'utf8').split('\n').length;
      for (const n of lines) {
        expect(n, `${raw}: line ${n} is outside the file`).toBeGreaterThanOrEqual(1);
        expect(n, `${raw}: line ${n} is past the end (${length} lines)`).toBeLessThanOrEqual(
          length,
        );
      }
    }
  });

  it('names only repository paths that exist', () => {
    const roots = /^(src|contracts|scripts|tests|docs|public)\//;
    const paths = [...GLOSSARY.matchAll(/`([A-Za-z0-9_./-]+\.[a-z]+)(?::[0-9][0-9,-]*)?`/g)]
      .map((m) => m[1] as string)
      .filter((p) => roots.test(p));
    expect(paths.length).toBeGreaterThan(30);
    for (const path of paths) {
      expect(existsSync(join(ROOT, path)), `${path} is missing`).toBe(true);
    }
  });

  it('keeps line citations to website rows and anchored bullets', () => {
    for (const line of LINES) {
      if (citationsIn(line).length === 0) continue;
      const allowed =
        line.startsWith('| `term.website.') ||
        (line.startsWith('- ') && Object.keys(BULLET_ANCHORS).some((k) => line.includes(k)));
      expect(allowed, `un-anchored line citation in: ${line.slice(0, 80)}`).toBe(true);
    }
  });

  it('links only to files that exist', () => {
    for (const m of GLOSSARY.matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = (m[1] as string).split('#')[0] as string;
      if (/^[a-z]+:/i.test(target) || target === '') continue;
      expect(existsSync(join(ROOT, target)), `link target ${target} is missing`).toBe(true);
    }
  });

  it('gives every website term a unique ID, one upper class and a citation', () => {
    expect(ROWS.length).toBeGreaterThan(0);
    const ids = ROWS.map((r) => r.id);
    expect(new Set(ids).size, 'duplicate term IDs').toBe(ids.length);
    for (const row of ROWS) {
      expect(row.id).toMatch(/^term\.website\.[a-z][a-z0-9_]*$/);
      expect(row.upper, `${row.id}: upper class`).toMatch(/^`upper\.[A-Z][A-Za-z]+`$/);
      expect(row.definition.length, `${row.id}: definition`).toBeGreaterThan(20);
      expect(row.citations.length, `${row.id}: needs a path:lines citation`).toBeGreaterThan(0);
    }
  });

  it('has anchors for exactly the website terms in the table', () => {
    expect(ROWS.map((r) => r.id).sort()).toEqual(Object.keys(ANCHORS).sort());
  });

  it.each(Object.entries(ANCHORS))('%s cites lines that still define it', (id, anchors) => {
    const row = ROWS.find((r) => r.id === id);
    expect(row, `${id} is missing from GLOSSARY.md`).toBeDefined();
    expectAnchored(id, row!.citations, anchors);
  });

  it('checks every bullet that cites lines', () => {
    const bullets = LINES.filter((l) => l.startsWith('- ') && citationsIn(l).length > 0);
    expect(bullets.length).toBeGreaterThan(0);
    const used = new Set<string>();
    for (const bullet of bullets) {
      const keys = Object.keys(BULLET_ANCHORS).filter((k) => bullet.includes(k));
      expect(keys, `no BULLET_ANCHORS entry for: ${bullet.slice(0, 80)}`).toHaveLength(1);
      const key = keys[0] as string;
      used.add(key);
      expectAnchored(key, citationsIn(bullet), BULLET_ANCHORS[key] as RegExp[]);
    }
    expect([...used].sort()).toEqual(Object.keys(BULLET_ANCHORS).sort());
  });
});
