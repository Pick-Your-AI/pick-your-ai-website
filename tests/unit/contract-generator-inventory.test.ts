// @vitest-environment node
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { checkContractInventory } from '../../scripts/check-contract-inventory.mjs';

const repository = fileURLToPath(new URL('../..', import.meta.url));
const INVENTORY_FILE = 'contracts/GENERATED_INVENTORY.json';
let fixture: string;

function readJsonFrom(dir: string, relPath: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(dir, relPath), 'utf8')) as Record<string, unknown>;
}

function writeJson(relPath: string, value: Record<string, unknown>): void {
  writeFileSync(join(fixture, relPath), JSON.stringify(value, null, 2) + '\n');
}

function copyFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'website-contract-inventory-'));
  cpSync(join(repository, 'contracts'), join(dir, 'contracts'), { recursive: true });
  mkdirSync(join(dir, 'scripts'));
  copyFileSync(
    join(repository, 'scripts/generate-contract-types.mjs'),
    join(dir, 'scripts/generate-contract-types.mjs'),
  );
  copyFileSync(
    join(repository, 'scripts/check-contract-inventory.mjs'),
    join(dir, 'scripts/check-contract-inventory.mjs'),
  );
  cpSync(join(repository, 'src/contracts/generated'), join(dir, 'src/contracts/generated'), {
    recursive: true,
  });
  mkdirSync(join(dir, '.github/workflows'), { recursive: true });
  copyFileSync(join(repository, '.github/workflows/ci.yml'), join(dir, '.github/workflows/ci.yml'));
  for (const file of [
    'CODEOWNERS',
    'package.json',
    'package-lock.json',
    '.nvmrc',
    '.prettierrc.json',
    '.prettierignore',
    'eslint.config.js',
  ]) {
    copyFileSync(join(repository, file), join(dir, file));
  }
  return dir;
}

beforeEach(() => {
  fixture = copyFixture();
});

afterEach(() => rmSync(fixture, { recursive: true, force: true }));

describe('contract generator inventory (#450)', () => {
  it('verifies the live repository inventory offline using PROVENANCE.json', () => {
    const provenance = readJsonFrom(repository, 'contracts/PROVENANCE.json');
    const summary = checkContractInventory(repository);
    expect(provenance.sourceSha).toMatch(/^[0-9a-f]{40}$/);
    expect(summary).toEqual({
      generator: 'scripts/generate-contract-types.mjs',
      sourceSha: provenance.sourceSha,
      inputsCount: 15,
      outputsCount: 3,
    });
  });

  it('pins the generator, constraints, provenance reference, outputs, review routing, and commands', () => {
    const inventory = readJsonFrom(fixture, INVENTORY_FILE);
    const generator = inventory.generator as Record<string, unknown>;
    const constraints = inventory.runtimeConstraints as Record<string, unknown>;
    const invProvenance = inventory.provenance as Record<string, unknown>;
    const outputs = inventory.outputs as Array<Record<string, unknown>>;
    const ownership = inventory.ownership as Record<string, unknown>;

    expect(generator.path).toBe('scripts/generate-contract-types.mjs');
    expect(generator.regenerateCommand).toBe('npm run contracts:types');
    expect(generator.verifyCommand).toBe('npm run contracts:inventory');
    expect(constraints.enginesNode).toBe('>=22');
    expect(constraints.nvmrc).toBe('22');
    expect(constraints.ciNodeVersion).toBe('22');
    expect(constraints.lockfileVersion).toBe(3);
    expect(invProvenance.provenanceFile).toBe('contracts/PROVENANCE.json');
    expect(invProvenance.sourceShaSource).toBe('contracts/PROVENANCE.json#sourceSha');
    expect(invProvenance.inputsSource).toBe(
      'contracts/PROVENANCE.json#files (contracts/v1/schemas/)',
    );
    expect(outputs.map((entry) => entry.path)).toEqual([
      'src/contracts/generated/contract-types.ts',
      'src/contracts/generated/validators.js',
      'src/contracts/generated/validators.d.ts',
    ]);
    expect(outputs.map((entry) => entry.kind)).toEqual([
      'typescript-types',
      'javascript-validators',
      'typescript-declarations',
    ]);
    expect(ownership.contractsReviewOwners).toBe('@CompleteDotTech');
    expect(ownership.defaultReviewOwners).toContain('@Pick-Your-AI/lead-maintainers-main-website');
  });

  // Dependabot cannot edit the inventory, so a pinned tool in a shared group would block that whole group.
  it('keeps every pinned tool in its own Dependabot group', () => {
    const { tooling } = readJsonFrom(repository, INVENTORY_FILE) as {
      tooling: { dependencies: object; devDependencies: object };
    };
    const runtime = Object.keys(tooling.dependencies);
    const dev = Object.keys(tooling.devDependencies);
    const dependabot = parse(readFileSync(join(repository, '.github/dependabot.yml'), 'utf8'));

    expect(dependabot.updates[0].groups).toMatchObject({
      'contract-tooling': { patterns: [...runtime, ...dev] },
      'dev-tooling': { 'exclude-patterns': dev },
      runtime: { 'exclude-patterns': runtime },
    });
  });

  it('fails when the generator is absent', () => {
    rmSync(join(fixture, 'scripts/generate-contract-types.mjs'));
    expect(existsSync(join(fixture, 'scripts/generate-contract-types.mjs'))).toBe(false);
    expect(() => checkContractInventory(fixture)).toThrow(/missing contract generator/);
  });

  it.each([
    'src/contracts/generated/contract-types.ts',
    'src/contracts/generated/validators.js',
    'src/contracts/generated/validators.d.ts',
  ])('fails when declared output %s is absent', (outputPath) => {
    rmSync(join(fixture, outputPath));
    expect(() => checkContractInventory(fixture)).toThrow(
      new RegExp(
        `missing declared .* output: ${outputPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
      ),
    );
  });

  it('fails on malformed PROVENANCE.json SHA or missing vendored schema input', () => {
    const provenance = readJsonFrom(fixture, 'contracts/PROVENANCE.json');
    provenance.sourceSha = 'not-a-sha';
    writeJson('contracts/PROVENANCE.json', provenance);
    expect(() => checkContractInventory(fixture)).toThrow(/40-char hex git SHA/);

    writeJson('contracts/PROVENANCE.json', readJsonFrom(repository, 'contracts/PROVENANCE.json'));
    rmSync(join(fixture, 'contracts/v1/schemas/build.schema.json'));
    expect(() => checkContractInventory(fixture)).toThrow(/missing declared input schema/);
  });

  it('fails closed when tooling is omitted or package-lock version drifts', () => {
    const inventory = readJsonFrom(fixture, INVENTORY_FILE);
    delete inventory.tooling;
    writeJson(INVENTORY_FILE, inventory);
    expect(() => checkContractInventory(fixture)).toThrow(/inventory\.tooling must be an object/);

    writeJson(INVENTORY_FILE, readJsonFrom(repository, INVENTORY_FILE));
    const lock = readJsonFrom(fixture, 'package-lock.json');
    const packages = lock.packages as Record<string, Record<string, unknown>>;
    packages['node_modules/ajv'] = { ...packages['node_modules/ajv'], version: '8.0.0' };
    writeJson('package-lock.json', lock);
    expect(() => checkContractInventory(fixture)).toThrow(
      /package-lock\.json version mismatch for ajv/,
    );
  });

  it('fails on undeclared output files, Node/CI constraint drift, or CODEOWNERS routing mismatch', () => {
    writeFileSync(join(fixture, 'src/contracts/generated/unexpected.ts'), '// stale\n');
    expect(() => checkContractInventory(fixture)).toThrow(
      /undeclared file in src\/contracts\/generated/,
    );
    rmSync(join(fixture, 'src/contracts/generated/unexpected.ts'));

    writeFileSync(join(fixture, '.nvmrc'), '20\n');
    expect(() => checkContractInventory(fixture)).toThrow(/\.nvmrc mismatch/);
    copyFileSync(join(repository, '.nvmrc'), join(fixture, '.nvmrc'));

    const ci = readFileSync(join(fixture, '.github/workflows/ci.yml'), 'utf8').replace(
      "NODE_VERSION: '22'",
      "NODE_VERSION: '20'",
    );
    writeFileSync(join(fixture, '.github/workflows/ci.yml'), ci);
    expect(() => checkContractInventory(fixture)).toThrow(/NODE_VERSION does not match/);
    copyFileSync(
      join(repository, '.github/workflows/ci.yml'),
      join(fixture, '.github/workflows/ci.yml'),
    );

    const codeowners = readFileSync(join(fixture, 'CODEOWNERS'), 'utf8').replace(
      '/contracts/           @CompleteDotTech',
      '/contracts/           @someone-else',
    );
    writeFileSync(join(fixture, 'CODEOWNERS'), codeowners);
    expect(() => checkContractInventory(fixture)).toThrow(/\/contracts\/ routing mismatch/);
  });
});
