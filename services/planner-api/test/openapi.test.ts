import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { PROPOSAL_VERSION, ROUTES } from '../src/app.ts';

const here = dirname(fileURLToPath(import.meta.url));
const specPath = resolve(here, '../openapi/planner-api.proposed.yaml');
const v1Path = resolve(here, '../../../contracts/v1/api/openapi.yaml');

interface Spec {
  info: { version: string; 'x-pya-status': string };
  servers: Array<{ url: string }>;
  paths: Record<string, Record<string, { operationId?: string }>>;
}
const proposed = parse(readFileSync(specPath, 'utf8')) as Spec;
const v1 = parse(readFileSync(v1Path, 'utf8')) as Spec;

const operations = (spec: Spec, prefix: string) =>
  Object.entries(spec.paths).flatMap(([path, item]) =>
    Object.keys(item)
      .filter((key) => ['get', 'post', 'put', 'delete', 'patch'].includes(key))
      .map((method) => `${method.toUpperCase()} ${prefix}${path}`),
  );

test('the proposal is a separate, explicitly unadopted document', () => {
  assert.equal(proposed.info.version, PROPOSAL_VERSION);
  assert.equal(proposed.info['x-pya-status'], 'proposal-not-adopted');
  assert.deepEqual(
    proposed.servers.map((s) => s.url),
    ['/proposed'],
  );
});

test('implemented proposed routes match the proposed OpenAPI exactly', () => {
  const implemented = Object.values(ROUTES)
    .filter((r) => r.spec === 'proposed')
    .map((r) => `${r.method} ${r.path}`)
    .sort();
  assert.deepEqual(operations(proposed, '/proposed').sort(), implemented);
});

test('implemented v1 routes exist unchanged in frozen v1, and no proposal path collides', () => {
  const v1Ops = new Set(operations(v1, '/v1'));
  for (const route of Object.values(ROUTES).filter((r) => r.spec === 'v1')) {
    assert.ok(v1Ops.has(`${route.method} ${route.path}`), route.path);
  }
  const v1Ids = new Set(
    Object.values(v1.paths).flatMap((item) => Object.values(item).map((op) => op.operationId)),
  );
  for (const item of Object.values(proposed.paths)) {
    for (const op of Object.values(item)) assert.ok(!v1Ids.has(op.operationId), op.operationId);
  }
});

test('every relative schema reference resolves to a frozen v1 schema file', () => {
  const text = readFileSync(specPath, 'utf8');
  const refs = [...text.matchAll(/\$ref: '(\.\.\/[^'#]+)'/g)].map((m) => m[1]!);
  assert.ok(refs.length > 0);
  for (const ref of new Set(refs)) {
    const target = resolve(dirname(specPath), ref);
    assert.ok(target.includes('/contracts/v1/schemas/'), ref);
    assert.ok(existsSync(target), ref);
  }
});
