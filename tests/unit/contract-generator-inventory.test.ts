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
import { checkContractInventory } from '../../scripts/check-contract-inventory.mjs';

const repository = fileURLToPath(new URL('../..', import.meta.url));
const INVENTORY_FILE = 'contracts/GENERATED_INVENTORY.json';
let fixture: string;

function readJson(relPath: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(fixture, relPath), 'utf8')) as Record<string, unknown>;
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
  for (const file of [
    'package.json',
    'package-lock.json',
    '.nvmrc',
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

describe('contract generator inventory (W448-1)', () => {
  it('verifies the live repository inventory offline', () => {
    const summary = checkContractInventory(repository);
    expect(summary).toEqual({
      generator: 'scripts/generate-contract-types.mjs',
      sourceSha: 'd4bdca479f78439b3b98e7418b37acbaccbaa63c',
      inputsCount: 15,
      outputsCount: 3,
    });
  });

  it('pins the generator, constraints, provenance SHA, outputs, ownership, and exact command', () => {
    const inventory = readJson(INVENTORY_FILE);
    const provenance = readJson('contracts/PROVENANCE.json');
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
    expect(constraints.lockfileVersion).toBe(3);
    expect(invProvenance.sourceSha).toBe(provenance.sourceSha);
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
    expect(ownership.upstreamInputs).toBe('@CompleteDotTech');
    expect(ownership.generatorAndOutputs).toContain('@Pick-Your-AI/lead-maintainers-main-website');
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

  it('fails on provenance SHA drift', () => {
    const provenance = readJson('contracts/PROVENANCE.json');
    provenance.sourceSha = '0'.repeat(40);
    writeJson('contracts/PROVENANCE.json', provenance);
    expect(() => checkContractInventory(fixture)).toThrow(/sourceSha mismatch/);
  });

  it('fails on undeclared output files or Node constraint mismatch', () => {
    writeFileSync(join(fixture, 'src/contracts/generated/unexpected.ts'), '// stale\n');
    expect(() => checkContractInventory(fixture)).toThrow(
      /undeclared file in src\/contracts\/generated/,
    );
    rmSync(join(fixture, 'src/contracts/generated/unexpected.ts'));

    writeFileSync(join(fixture, '.nvmrc'), '20\n');
    expect(() => checkContractInventory(fixture)).toThrow(/\.nvmrc mismatch/);
  });
});
