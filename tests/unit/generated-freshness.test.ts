// @vitest-environment node
/*
 * Generated-file freshness guard (#448: #451 detection, #452 CI use, #453 evidence).
 *
 * Each test copies the generator, the vendored contract and the committed outputs into a throwaway
 * git repository, breaks one thing, and checks that `scripts/check-generated-freshness.mjs` reports
 * it with the right category, path and repair command, without touching the fixture's files.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import {
  checkGeneratedFreshness,
  describeDifference,
  formatReport,
  type FreshnessResult,
} from '../../scripts/check-generated-freshness.mjs';

const repository = fileURLToPath(new URL('../..', import.meta.url));
const OUT = 'src/contracts/generated';
const GENERATOR = 'scripts/generate-contract-types.mjs';
const SCHEMA = 'contracts/v1/schemas/catalog-item.schema.json';
const TIMEOUT = 60_000;
let fixture: string;

function git(...args: string[]): string {
  return execFileSync(
    'git',
    ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', ...args],
    { cwd: fixture, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
}

function makeFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'website-freshness-'));
  cpSync(join(repository, 'contracts'), join(dir, 'contracts'), { recursive: true });
  cpSync(join(repository, 'scripts'), join(dir, 'scripts'), { recursive: true });
  cpSync(join(repository, OUT), join(dir, OUT), { recursive: true });
  for (const file of ['package.json', '.prettierrc.json']) {
    copyFileSync(join(repository, file), join(dir, file));
  }
  symlinkSync(join(repository, 'node_modules'), join(dir, 'node_modules'), 'dir');
  writeFileSync(join(dir, '.gitignore'), 'node_modules\n');
  return dir;
}

function treeHash(dir: string): string {
  const hash = createHash('sha256');
  const visit = (current: string): void => {
    for (const name of readdirSync(current).sort()) {
      if (name === 'node_modules' || name === '.git') continue;
      const full = join(current, name);
      if (statSync(full).isDirectory()) visit(full);
      else hash.update(relative(dir, full)).update('\0').update(readFileSync(full));
    }
  };
  visit(dir);
  return hash.digest('hex');
}

function check(runs = 2): FreshnessResult {
  return checkGeneratedFreshness({ rootDir: fixture, runs });
}

function kinds(result: FreshnessResult): string[] {
  return result.findings.map((f) => `${f.category}:${f.kind}:${f.path}`);
}

function regenerateInFixture(): void {
  execFileSync(process.execPath, [join(fixture, GENERATOR)], { cwd: fixture, stdio: 'ignore' });
}

/** A schema edit that changes the generated TypeScript (its doc comment). */
function editSchema(): void {
  const path = join(fixture, SCHEMA);
  const schema = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  schema.description = 'Fixture-only description change that the generator must pick up.';
  writeFileSync(path, JSON.stringify(schema, null, 2) + '\n');
}

/** Record the edited schema's hash so the vendor layer accepts it, as a re-vendor would. */
function acceptSchemaInProvenance(): void {
  const provenancePath = join(fixture, 'contracts/PROVENANCE.json');
  const provenance = JSON.parse(readFileSync(provenancePath, 'utf8')) as {
    sourceSha: string;
    files: { path: string; sha256: string }[];
  };
  const bytes = readFileSync(join(fixture, SCHEMA));
  const entry = provenance.files.find((f) => `contracts/v1/${f.path}` === SCHEMA);
  if (!entry) throw new Error(`${SCHEMA} is not listed in PROVENANCE.json`);
  entry.sha256 = createHash('sha256').update(bytes).digest('hex');
  writeFileSync(provenancePath, JSON.stringify(provenance, null, 2) + '\n');
}

function patchGenerator(find: string, replace: string): void {
  const path = join(fixture, GENERATOR);
  const source = readFileSync(path, 'utf8');
  if (!source.includes(find)) throw new Error(`generator no longer contains: ${find}`);
  writeFileSync(path, source.replace(find, replace));
}

/** The check that CI ran before #448: regenerate in place, then `git diff --exit-code`. */
function previousCiCheck(): { passed: boolean } {
  const generatorPresent = (() => {
    try {
      return statSync(join(fixture, GENERATOR)).isFile();
    } catch {
      return false;
    }
  })();
  if (!generatorPresent) return { passed: true };
  regenerateInFixture();
  const diff = spawnSync('git', ['diff', '--exit-code', '--', OUT], { cwd: fixture });
  return { passed: diff.status === 0 };
}

beforeEach(() => {
  fixture = makeFixture();
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'fixture baseline');
});

afterEach(() => rmSync(fixture, { recursive: true, force: true }));

describe('generated-file freshness guard (#451)', () => {
  it(
    'passes on the live repository with two identical offline runs',
    () => {
      const result = checkGeneratedFreshness({ rootDir: repository, runs: 2 });
      expect(kinds(result)).toEqual([]);
      expect(result.ok).toBe(true);
      expect(result.summary).toMatchObject({
        generator: GENERATOR,
        regenerateCommand: 'npm run contracts:types',
        runs: 2,
        outputs: [`${OUT}/contract-types.ts`, `${OUT}/validators.d.ts`, `${OUT}/validators.js`],
      });
      expect(formatReport(result)).toMatch(/^Generated outputs fresh @ [0-9a-f]{12}: 3 declared/);
    },
    TIMEOUT,
  );

  it(
    'passes on a clean fixture baseline and leaves its files untouched',
    () => {
      const before = treeHash(fixture);
      const result = check();
      expect(kinds(result)).toEqual([]);
      expect(result.summary.gitChecked).toBe(true);
      expect(treeHash(fixture)).toBe(before);
      expect(git('status', '--porcelain')).toBe('');
    },
    TIMEOUT,
  );

  it(
    'fails a schema change without regeneration; the documented command clears it and keeps the pin',
    () => {
      const pinned = JSON.parse(readFileSync(join(fixture, 'contracts/PROVENANCE.json'), 'utf8'))
        .sourceSha as string;
      editSchema();
      acceptSchemaInProvenance();
      const stale = check();
      // Both the types (doc comment) and the validators (embedded schema) change.
      expect(kinds(stale)).toEqual([
        `local-generation:stale-output:${OUT}/contract-types.ts`,
        `local-generation:stale-output:${OUT}/validators.js`,
      ]);
      const finding = stale.findings[0]!;
      expect(finding.repair).toBe(`npm run contracts:types, then commit ${OUT}/contract-types.ts`);
      expect(finding.diff).toContain('Fixture-only description change');

      regenerateInFixture();
      const repaired = check();
      expect(kinds(repaired)).toEqual([]);
      expect(repaired.summary.sourceSha).toBe(pinned);
    },
    TIMEOUT,
  );

  it(
    'reports an unrecorded schema edit as upstream-vendor, separately from local drift',
    () => {
      editSchema();
      const result = check();
      expect(kinds(result)).toEqual([
        `upstream-vendor:vendored-modified:${SCHEMA}`,
        `local-generation:stale-output:${OUT}/contract-types.ts`,
        `local-generation:stale-output:${OUT}/validators.js`,
      ]);
      expect(result.findings[0]!.repair).toContain('npm run contracts:verify');
      const report = formatReport(result);
      expect(report.indexOf('Upstream vendor integrity')).toBeLessThan(
        report.indexOf('Local generation drift'),
      );
    },
    TIMEOUT,
  );

  it(
    'detects a manual edit to a generated output',
    () => {
      appendFileSync(join(fixture, OUT, 'validators.js'), '\n// hand edit\n');
      git('commit', '-q', '-am', 'hand edit');
      const result = check();
      expect(kinds(result)).toEqual([`local-generation:stale-output:${OUT}/validators.js`]);
      expect(result.findings[0]!.diff).toContain('- // hand edit');
    },
    TIMEOUT,
  );

  it(
    'detects a deleted declaration file',
    () => {
      unlinkSync(join(fixture, OUT, 'validators.d.ts'));
      const result = check();
      expect(kinds(result)).toEqual([`local-generation:missing-output:${OUT}/validators.d.ts`]);
      expect(result.findings[0]!.repair).toBe(
        `npm run contracts:types, then commit ${OUT}/validators.d.ts`,
      );
    },
    TIMEOUT,
  );

  it(
    'detects a newly generated validator that is neither declared nor committed',
    () => {
      patchGenerator(
        "writeFileSync(join(OUT_DIR, 'validators.d.ts'), dts);",
        "writeFileSync(join(OUT_DIR, 'validators.d.ts'), dts);\nwriteFileSync(join(OUT_DIR, 'extra-validator.js'), '// new\\n');",
      );
      const result = check();
      expect(kinds(result)).toEqual([
        `local-generation:undeclared-generated:${OUT}/extra-validator.js`,
      ]);
      expect(result.findings[0]!.repair).toContain('contracts/GENERATED_INVENTORY.json');
    },
    TIMEOUT,
  );

  it(
    'detects an obsolete tracked extra and an uncommitted stray in the generator-owned directory',
    () => {
      writeFileSync(join(fixture, OUT, 'old-validator.js'), '// retired\n');
      git('add', '-A');
      git('commit', '-q', '-m', 'obsolete output');
      writeFileSync(join(fixture, OUT, 'scratch.ts'), 'export {};\n');
      const result = check();
      expect(kinds(result)).toEqual([
        `local-generation:stale-extra:${OUT}/old-validator.js`,
        `local-generation:stale-extra:${OUT}/scratch.ts`,
      ]);
      expect(result.findings[0]!.repair).toBe(
        `git rm ${OUT}/old-validator.js (or delete it if it was never committed)`,
      );
    },
    TIMEOUT,
  );

  it(
    'detects a declared output that exists but was never committed',
    () => {
      git('rm', '-q', '--cached', `${OUT}/validators.d.ts`);
      git('commit', '-q', '-m', 'untrack declaration');
      const result = check();
      expect(kinds(result)).toEqual([`local-generation:untracked-output:${OUT}/validators.d.ts`]);
    },
    TIMEOUT,
  );

  it(
    'detects a declared output that the generator no longer produces',
    () => {
      patchGenerator("writeFileSync(join(OUT_DIR, 'validators.d.ts'), dts);", '');
      const result = check();
      expect(kinds(result)).toEqual([
        `local-generation:declared-not-generated:${OUT}/validators.d.ts`,
      ]);
    },
    TIMEOUT,
  );

  it('fails with an actionable message when the generator is removed', () => {
    unlinkSync(join(fixture, GENERATOR));
    const result = check();
    expect(kinds(result)).toEqual([`local-generation:missing-generator:${GENERATOR}`]);
    expect(result.findings[0]!.repair).toContain(`restore ${GENERATOR}`);
    expect(formatReport(result)).toContain('npm run contracts:types');
  });

  it(
    'reports a crashing generator with the tail of its error output',
    () => {
      patchGenerator(
        'const files = readdirSync(SCHEMA_DIR)',
        "throw new Error('fixture crash');\nconst files = readdirSync(SCHEMA_DIR)",
      );
      const result = check();
      expect(kinds(result)).toEqual([`local-generation:generator-failed:${GENERATOR}`]);
      expect(result.findings[0]!.diff).toContain('fixture crash');
    },
    TIMEOUT,
  );

  it(
    'checks a generator change even when no schema changed',
    () => {
      patchGenerator('printWidth: 100 });\nmkdirSync', 'printWidth: 80 });\nmkdirSync');
      const result = check();
      expect(kinds(result)).toEqual([`local-generation:stale-output:${OUT}/contract-types.ts`]);
    },
    TIMEOUT,
  );

  it(
    'flags output that differs between two runs with identical inputs instead of stale-output',
    () => {
      patchGenerator(
        "writeFileSync(join(OUT_DIR, 'validators.d.ts'), dts);",
        "writeFileSync(join(OUT_DIR, 'validators.d.ts'), dts + `// ${process.hrtime.bigint()}\\n`);",
      );
      const result = check();
      expect(kinds(result)).toEqual([`local-generation:nondeterministic:${OUT}/validators.d.ts`]);
    },
    TIMEOUT,
  );

  it('rejects escaping or non-normalized inventory paths without creating files or running the generator', () => {
    const inventoryFile = join(fixture, 'contracts/GENERATED_INVENTORY.json');
    const baseline = JSON.parse(readFileSync(inventoryFile, 'utf8')) as {
      outputDirectory: string;
      generator: { path: string; regenerateCommand: string };
      provenance: { provenanceFile: string; schemaDirectory: string };
      outputs: { path: string; kind: string; description: string }[];
    };
    const siblingName = `pyai-escape-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const siblingInTmp = join(tmpdir(), siblingName);
    const siblingOfFixture = join(fixture, '..', siblingName);

    const cases: { name: string; mutate: (inv: typeof baseline) => void }[] = [
      {
        name: 'parent-traversal outputDirectory',
        mutate: (inv) => {
          inv.outputDirectory = `../${siblingName}`;
          inv.outputs = inv.outputs.map((o) => ({
            ...o,
            path: `../${siblingName}/${o.path.split('/').pop()}`,
          }));
        },
      },
      {
        name: 'parent-traversal declared output path',
        mutate: (inv) => {
          inv.outputs[0]!.path = `${OUT}/../../escaped.ts`;
        },
      },
      {
        name: 'absolute outputDirectory',
        mutate: (inv) => {
          inv.outputDirectory = siblingInTmp;
          inv.outputs = inv.outputs.map((o) => ({
            ...o,
            path: `${siblingInTmp}/${o.path.split('/').pop()}`,
          }));
        },
      },
      {
        name: 'parent-traversal generator path',
        mutate: (inv) => {
          inv.generator.path = '../scripts/generate-contract-types.mjs';
        },
      },
      {
        name: 'parent-traversal provenanceFile',
        mutate: (inv) => {
          inv.provenance.provenanceFile = '../contracts/PROVENANCE.json';
        },
      },
      {
        name: 'parent-traversal schemaDirectory',
        mutate: (inv) => {
          inv.provenance.schemaDirectory = '../contracts/v1/schemas';
        },
      },
    ];

    for (const { name, mutate } of cases) {
      const bad = structuredClone(baseline);
      mutate(bad);
      writeFileSync(inventoryFile, JSON.stringify(bad, null, 2) + '\n');
      const result = check();
      expect(result.ok, name).toBe(false);
      expect(kinds(result), name).toEqual([
        'inventory:inventory-invalid:contracts/GENERATED_INVENTORY.json',
      ]);
      expect(result.summary.runs, name).toBe(0);
      expect(existsSync(siblingInTmp), `${name}: must not create in tmpdir`).toBe(false);
      expect(existsSync(siblingOfFixture), `${name}: must not create sibling of rootDir`).toBe(
        false,
      );
    }
  });

  it('rejects symlinked outputDirectory escaping the repository root', () => {
    const outside = mkdtempSync(join(tmpdir(), 'website-outside-'));
    try {
      rmSync(join(fixture, OUT), { recursive: true, force: true });
      symlinkSync(outside, join(fixture, OUT), 'dir');
      const result = check();
      expect(result.ok).toBe(false);
      expect(kinds(result)).toEqual([
        'inventory:inventory-invalid:contracts/GENERATED_INVENTORY.json',
      ]);
      expect(result.summary.runs).toBe(0);
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('rejects nonexistent outputDirectory beneath shared node_modules without writing to repo node_modules', () => {
    const inventoryFile = join(fixture, 'contracts/GENERATED_INVENTORY.json');
    const bad = JSON.parse(readFileSync(inventoryFile, 'utf8')) as {
      outputDirectory: string;
      outputs: { path: string }[];
    };
    const probeDir = 'node_modules/freshness-output-regression';
    const repoProbePath = join(repository, probeDir);
    const fixtureProbePath = join(fixture, probeDir);
    rmSync(repoProbePath, { recursive: true, force: true });

    try {
      bad.outputDirectory = probeDir;
      bad.outputs = bad.outputs.map((o) => ({
        ...o,
        path: `${probeDir}/${o.path.split('/').pop()}`,
      }));
      writeFileSync(inventoryFile, JSON.stringify(bad, null, 2) + '\n');

      const result = check();
      expect(result.ok).toBe(false);
      expect(kinds(result)).toEqual([
        'inventory:inventory-invalid:contracts/GENERATED_INVENTORY.json',
      ]);
      expect(result.summary.runs).toBe(0);
      expect(existsSync(repoProbePath)).toBe(false);
      expect(existsSync(fixtureProbePath)).toBe(false);
    } finally {
      rmSync(repoProbePath, { recursive: true, force: true });
    }
  });

  it('rejects nonexistent outputDirectory beneath a symlinked or dangling ancestor', () => {
    const outside = mkdtempSync(join(tmpdir(), 'website-outside-ancestor-'));
    const inventoryFile = join(fixture, 'contracts/GENERATED_INVENTORY.json');
    const baseline = JSON.parse(readFileSync(inventoryFile, 'utf8')) as {
      outputDirectory: string;
      outputs: { path: string }[];
    };
    try {
      symlinkSync(outside, join(fixture, 'linked-parent'), 'dir');
      symlinkSync(join(outside, 'dangling-target'), join(fixture, 'dangling-parent'), 'dir');

      for (const dirName of ['linked-parent/freshness-out', 'dangling-parent/freshness-out']) {
        const bad = structuredClone(baseline);
        bad.outputDirectory = dirName;
        bad.outputs = bad.outputs.map((o) => ({
          ...o,
          path: `${dirName}/${o.path.split('/').pop()}`,
        }));
        writeFileSync(inventoryFile, JSON.stringify(bad, null, 2) + '\n');

        const result = check();
        expect(result.ok, dirName).toBe(false);
        expect(kinds(result), dirName).toEqual([
          'inventory:inventory-invalid:contracts/GENERATED_INVENTORY.json',
        ]);
        expect(result.summary.runs, dirName).toBe(0);
        expect(existsSync(join(outside, 'freshness-out')), dirName).toBe(false);
        expect(existsSync(join(outside, 'dangling-target')), dirName).toBe(false);
      }
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe('evidence: the previous CI step missed drift that the guard catches (#453)', () => {
  it(
    'previous check passes a newly generated untracked validator; the guard fails it',
    () => {
      patchGenerator(
        "writeFileSync(join(OUT_DIR, 'validators.d.ts'), dts);",
        "writeFileSync(join(OUT_DIR, 'validators.d.ts'), dts);\nwriteFileSync(join(OUT_DIR, 'extra-validator.js'), '// new\\n');",
      );
      git('commit', '-q', '-am', 'generator writes another file');
      expect(check().ok).toBe(false);
      expect(previousCiCheck().passed).toBe(true);
    },
    TIMEOUT,
  );

  it(
    'previous check passes an uncommitted stray in the output directory; the guard fails it',
    () => {
      writeFileSync(join(fixture, OUT, 'scratch.ts'), 'export {};\n');
      expect(check().ok).toBe(false);
      expect(previousCiCheck().passed).toBe(true);
    },
    TIMEOUT,
  );

  it('previous check silently skipped a removed generator; the guard fails it', () => {
    unlinkSync(join(fixture, GENERATOR));
    git('commit', '-q', '-am', 'remove generator');
    expect(previousCiCheck().passed).toBe(true);
    expect(check().ok).toBe(false);
  });
});

describe('freshness guard in website CI (#452)', () => {
  const workflow = parse(readFileSync(join(repository, '.github/workflows/ci.yml'), 'utf8')) as {
    on: Record<string, unknown>;
    jobs: Record<string, { steps?: { name?: string; run?: string }[] }>;
  };
  const quality = workflow.jobs.quality?.steps ?? [];
  const names = quality.map((s) => s.name ?? s.run ?? '');
  const runOf = (name: string): string => quality.find((s) => s.name === name)?.run ?? '';

  it('runs on every pull request, with no path filter that could skip generator or lock changes', () => {
    expect(workflow.on).toHaveProperty('pull_request');
    expect(workflow.on.pull_request ?? {}).not.toHaveProperty('paths');
    expect(workflow.on.pull_request ?? {}).not.toHaveProperty('paths-ignore');
  });

  it('keeps upstream vendor verification and local generation as separate required steps', () => {
    const vendor = names.indexOf('Verify vendored contract against pinned upstream SHA');
    const fresh = names.indexOf('Generated outputs are fresh (local generation)');
    expect(vendor).toBeGreaterThan(-1);
    expect(fresh).toBeGreaterThan(vendor);
    expect(runOf('Generated outputs are fresh (local generation)')).toBe(
      'npm run contracts:inventory && npm run contracts:freshness',
    );
    expect(runOf('Generated outputs are fresh (local generation)')).not.toMatch(/if \[/);
    expect(workflow.jobs['ci-required']).toBeDefined();
  });

  it('documents the command, the limits and how to enrol or retire an output', () => {
    const testing = readFileSync(join(repository, 'docs/TESTING.md'), 'utf8');
    for (const phrase of [
      'npm run contracts:freshness',
      'Enrolling a new generated output',
      'Retiring an output',
      'Intentional generator or tooling upgrades',
      'Nondeterministic outputs',
      'Catalog Pipeline comparison',
      'Covered and outstanding artifact families',
    ]) {
      expect(testing).toContain(phrase);
    }
  });
});

describe('describeDifference', () => {
  it('keeps binary differences out of logs', () => {
    const text = describeDifference(Buffer.from([0, 1, 2]), Buffer.from([0, 1, 3, 4]));
    expect(text).toMatch(/^binary content differs: committed 3 bytes/);
    expect(text).not.toContain('\u0001');
  });

  it('bounds long text diffs', () => {
    const a = Buffer.from(Array.from({ length: 100 }, (_, i) => `a${i}`).join('\n'));
    const b = Buffer.from(Array.from({ length: 100 }, (_, i) => `b${i}`).join('\n'));
    const text = describeDifference(a, b);
    expect(text.split('\n').length).toBeLessThanOrEqual(42);
    expect(text).toContain('160 more changed lines not shown');
  });
});
