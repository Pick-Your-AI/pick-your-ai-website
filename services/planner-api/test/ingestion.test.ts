import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { exampleBytes } from '../src/seed.ts';
import { INGEST, READ, ingestHeaders, startPilot, type Harness } from './helpers.ts';

let pilot: Harness;
before(async () => {
  pilot = await startPilot({ PLANNER_API_MAX_BODY_BYTES: String(256 * 1024) });
});
after(() => pilot.close());

const code = (json: unknown) => (json as { code: string }).code;
const catalog = () =>
  JSON.parse(exampleBytes('catalog').toString('utf8')) as Record<string, unknown>;
const SNAPSHOTS = '/proposed/ingest/catalog-snapshots';
const ESTIMATES = '/proposed/ingest/resource-estimates';

test('ingestion is off unless explicitly enabled, even with the ingestion credential', async () => {
  const off = await startPilot({ PLANNER_API_INGEST_ENABLED: 'false' });
  try {
    const res = await off.call('POST', SNAPSHOTS, {
      token: INGEST,
      body: catalog(),
      headers: ingestHeaders(),
    });
    assert.equal(res.status, 403);
    assert.equal(code(res.json), 'ingestion_disabled');
  } finally {
    await off.close();
  }
});

test('the read credential cannot ingest', async () => {
  const res = await pilot.call('POST', SNAPSHOTS, {
    token: READ,
    body: catalog(),
    headers: ingestHeaders(),
  });
  assert.equal(res.status, 403);
  assert.equal(code(res.json), 'insufficient_scope');
});

test('request hygiene: idempotency key, media type, JSON and size', async () => {
  const noKey = await pilot.call('POST', SNAPSHOTS, { token: INGEST, body: catalog() });
  assert.equal(noKey.status, 400);
  assert.equal(code(noKey.json), 'idempotency_key_required');

  const wrongType = await pilot.call('POST', SNAPSHOTS, {
    token: INGEST,
    raw: '{}',
    headers: { ...ingestHeaders(), 'Content-Type': 'text/plain' },
  });
  assert.equal(wrongType.status, 415);

  const badJson = await pilot.call('POST', SNAPSHOTS, {
    token: INGEST,
    raw: '{',
    headers: ingestHeaders(),
  });
  assert.equal(badJson.status, 400);
  assert.equal(code(badJson.json), 'invalid_json');

  const big = await pilot.call('POST', SNAPSHOTS, {
    token: INGEST,
    raw: JSON.stringify({ pad: 'x'.repeat(300 * 1024) }),
    headers: ingestHeaders(),
  });
  assert.equal(big.status, 413);
});

test('snapshots are schema-validated with the portable v1 validators', async () => {
  const invalid = catalog();
  delete invalid.captured_at;
  const res = await pilot.call('POST', SNAPSHOTS, {
    token: INGEST,
    body: invalid,
    headers: ingestHeaders(),
  });
  assert.equal(res.status, 422);
  assert.equal(code(res.json), 'invalid_payload');
  assert.match(
    (res.json as { message: string }).message,
    /CatalogSnapshot failed schema validation/,
  );

  const badKind = catalog();
  (badKind.items as Array<Record<string, unknown>>)[0]!.kind = 'not_a_kind';
  const kindRes = await pilot.call('POST', SNAPSHOTS, {
    token: INGEST,
    body: badKind,
    headers: ingestHeaders(),
  });
  assert.equal(kindRes.status, 422);
});

test('duplicate item ids are rejected', async () => {
  const dup = catalog();
  dup.id = 'catalog.dup.1';
  const items = dup.items as Array<Record<string, unknown>>;
  items.push({ ...items[0]! });
  const res = await pilot.call('POST', SNAPSHOTS, {
    token: INGEST,
    body: dup,
    headers: ingestHeaders(),
  });
  assert.equal(res.status, 422);
  assert.equal(code(res.json), 'duplicate_item_id');
  assert.equal((res.json as { field_path: string }).field_path, `/items/${items.length - 1}/id`);
});

test('snapshot ids are immutable; identical bytes replay', async () => {
  const body = catalog();
  body.id = 'catalog.immutable.1';
  const raw = JSON.stringify(body);
  const first = await pilot.call('POST', SNAPSHOTS, {
    token: INGEST,
    raw,
    headers: ingestHeaders('a'),
  });
  assert.equal(first.status, 201);
  const replay = await pilot.call('POST', SNAPSHOTS, {
    token: INGEST,
    raw,
    headers: ingestHeaders('b'),
  });
  assert.equal(replay.status, 200);
  assert.equal((replay.json as { replayed: boolean }).replayed, true);

  // Same content, different bytes (whitespace) is still a different immutable artifact.
  const reformatted = JSON.stringify(body, null, 2);
  const conflict = await pilot.call('POST', SNAPSHOTS, {
    token: INGEST,
    raw: reformatted,
    headers: ingestHeaders('c'),
  });
  assert.equal(conflict.status, 409);
  assert.equal(code(conflict.json), 'immutable_conflict');

  const served = await pilot.call('GET', '/v1/catalog/snapshots/catalog.immutable.1');
  assert.equal(served.text, raw);
});

test('seeded upstream example is the conflict reference for its own id', async () => {
  const res = await pilot.call('POST', SNAPSHOTS, {
    token: INGEST,
    raw: exampleBytes('catalog').toString('utf8'),
    headers: ingestHeaders(),
  });
  assert.equal(res.status, 200);
});

const estimate = () =>
  JSON.parse(exampleBytes('resource-estimate').toString('utf8')) as Record<string, unknown>;

test('estimates must reference an existing build revision and its selections', async () => {
  const unknownRevision = estimate();
  unknownRevision.id = 'resources.pilot.unknown-rev';
  unknownRevision.build_revision = 99;
  const r1 = await pilot.call('POST', ESTIMATES, {
    token: INGEST,
    body: unknownRevision,
    headers: ingestHeaders(),
  });
  assert.equal(r1.status, 422);
  assert.equal(code(r1.json), 'unknown_build_revision');

  const unknownSelection = estimate();
  unknownSelection.id = 'resources.pilot.unknown-sel';
  const rows = unknownSelection.estimates as Array<{ selection_ids: string[] }>;
  rows[0]!.selection_ids = ['sel_model', 'sel_not_in_build'];
  const r2 = await pilot.call('POST', ESTIMATES, {
    token: INGEST,
    body: unknownSelection,
    headers: ingestHeaders(),
  });
  assert.equal(r2.status, 422);
  assert.equal(code(r2.json), 'unknown_selection_id');
  assert.equal((r2.json as { field_path: string }).field_path, '/estimates/0/selection_ids/1');

  const invalid = estimate();
  invalid.id = 'resources.pilot.invalid';
  (invalid.estimates as Array<Record<string, unknown>>)[0]!.confidence = 'certain';
  const r3 = await pilot.call('POST', ESTIMATES, {
    token: INGEST,
    body: invalid,
    headers: ingestHeaders(),
  });
  assert.equal(r3.status, 422);
  assert.equal(code(r3.json), 'invalid_payload');
});

test('estimates are stored as given and are immutable by id', async () => {
  const record = estimate();
  record.id = 'resources.pilot.stored';
  const created = await pilot.call('POST', ESTIMATES, {
    token: INGEST,
    body: record,
    headers: ingestHeaders(),
  });
  assert.equal(created.status, 201);
  assert.deepEqual(created.json, record);

  const changed = { ...record, generated_at: '2026-10-17T09:00:00Z' };
  const conflict = await pilot.call('POST', ESTIMATES, {
    token: INGEST,
    body: changed,
    headers: ingestHeaders(),
  });
  assert.equal(conflict.status, 409);
});
