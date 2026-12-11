/*
 * Optional seed from the frozen upstream examples in `contracts/v1/examples`. Those examples
 * are FICTIONAL test fixtures (their own provenance notes say so); they are loaded byte for
 * byte, validated with the same portable validators, and never presented as real records.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { SeedMode } from './config.ts';
import type { PilotStore } from './store.ts';
import { validatePilotContract } from './validation.ts';

const EXAMPLES = new URL('../../../contracts/v1/examples/', import.meta.url);

export function exampleBytes(name: 'catalog' | 'build' | 'resource-estimate'): Buffer {
  return readFileSync(fileURLToPath(new URL(`${name}.json`, EXAMPLES)));
}

function parseValid<N extends 'CatalogSnapshot' | 'BuildSnapshot' | 'ResourceEstimate'>(
  name: N,
  bytes: Buffer,
) {
  const result = validatePilotContract(name, JSON.parse(bytes.toString('utf8')));
  if (!result.ok) throw new Error(`Seed example is invalid: ${result.message}`);
  return result.value;
}

export function seedStore(store: PilotStore, mode: SeedMode): void {
  if (mode === 'none') return;

  const catalogBytes = exampleBytes('catalog');
  const catalog = parseValid('CatalogSnapshot', catalogBytes);
  store.putSnapshot(catalog, catalogBytes);
  const stored = store.getSnapshot(catalog.id);
  if (!stored) throw new Error('Seed snapshot was not stored.');
  store.activate(catalog.id, stored.sha256, store.currentActivation()?.activation_id ?? null);

  store.putBuildRevision(parseValid('BuildSnapshot', exampleBytes('build')));

  const estimateBytes = exampleBytes('resource-estimate');
  store.putEstimate(parseValid('ResourceEstimate', estimateBytes), estimateBytes);
}
