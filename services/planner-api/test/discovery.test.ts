import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, before, test } from 'node:test';
import { exampleBytes } from '../src/seed.ts';
import { INGEST, ingestHeaders, startPilot, type Harness } from './helpers.ts';

let pilot: Harness;
before(async () => {
  pilot = await startPilot();
});
after(() => pilot.close());

const sha = (text: string | Buffer) => createHash('sha256').update(text).digest('hex');

test('health is unauthenticated and exposes no secrets', async () => {
  const res = await pilot.call('GET', '/healthz', { token: null });
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(res.json as object).sort(), [
    'frozen_contract_version',
    'ingestion_enabled',
    'proposal_version',
    'service',
    'status',
  ]);
  assert.ok(!res.text.includes('token'));
});

test('every other route requires a bearer token', async () => {
  for (const path of [
    '/v1/catalog/snapshots/catalog.fixture.1',
    '/proposed/catalog/activation',
    '/proposed/builds/build.fixture.1/resource-estimates?build_revision=1',
  ]) {
    const missing = await pilot.call('GET', path, { token: null });
    assert.equal(missing.status, 401, path);
    assert.equal(missing.headers.get('www-authenticate'), 'Bearer');
    const wrong = await pilot.call('GET', path, { token: 'not-a-valid-token-xyz' });
    assert.equal(wrong.status, 401, path);
  }
});

test('discovery returns a pointer whose digest matches the v1 snapshot bytes exactly', async () => {
  const pointer = await pilot.call('GET', '/proposed/catalog/activation');
  assert.equal(pointer.status, 200);
  assert.equal(pointer.headers.get('cache-control'), 'no-store');
  const activation = pointer.json as Record<string, unknown>;
  assert.equal(activation.snapshot_id, 'catalog.fixture.1');
  assert.equal(activation.previous_activation_id, null);
  assert.equal(activation.snapshot_path, '/v1/catalog/snapshots/catalog.fixture.1');
  assert.equal(pointer.headers.get('etag'), `"${String(activation.activation_id)}"`);
  // The pointer carries no snapshot content.
  assert.ok(!('items' in activation));

  const snapshot = await pilot.call('GET', String(activation.snapshot_path));
  assert.equal(snapshot.status, 200);
  assert.equal(sha(snapshot.text), activation.sha256);
  // Served bytes are the frozen upstream example, unchanged.
  assert.equal(snapshot.text, exampleBytes('catalog').toString('utf8'));
  assert.match(snapshot.headers.get('cache-control') ?? '', /immutable/);
});

test('a malformed path escape is a 400, not an internal error', async () => {
  const res = await pilot.call('GET', '/v1/catalog/snapshots/%E0%A4%A');
  assert.equal(res.status, 400);
  assert.equal((res.json as { code: string }).code, 'invalid_path');
});

test('an unknown immutable snapshot is 404, not a fallback', async () => {
  const res = await pilot.call('GET', '/v1/catalog/snapshots/catalog.missing.1');
  assert.equal(res.status, 404);
  assert.equal((res.json as { code: string }).code, 'not_found');
});

test('no activation is reported as 404, never a fabricated pointer', async () => {
  const empty = await startPilot({ PLANNER_API_SEED: 'none' });
  try {
    const res = await empty.call('GET', '/proposed/catalog/activation');
    assert.equal(res.status, 404);
    assert.equal((res.json as { code: string }).code, 'no_active_snapshot');
  } finally {
    await empty.close();
  }
});

test('activation is compare-and-swap; rollback appends history', async () => {
  const seedPointer = (await pilot.call('GET', '/proposed/catalog/activation')).json as {
    activation_id: string;
    sha256: string;
  };
  const candidate = JSON.parse(exampleBytes('catalog').toString('utf8')) as Record<string, unknown>;
  candidate.id = 'catalog.fixture.2';
  candidate.revision = 2;
  const ingest = await pilot.call('POST', '/proposed/ingest/catalog-snapshots', {
    token: INGEST,
    body: candidate,
    headers: ingestHeaders(),
  });
  assert.equal(ingest.status, 201);
  const receipt = ingest.json as { sha256: string; activated: boolean };
  assert.equal(receipt.activated, false);
  const staged = await pilot.call('GET', '/v1/catalog/snapshots/catalog.fixture.2');
  assert.equal(staged.status, 404);
  // Ingestion alone does not move the pointer.
  const still = (await pilot.call('GET', '/proposed/catalog/activation')).json as {
    activation_id: string;
  };
  assert.equal(still.activation_id, seedPointer.activation_id);

  const readOnly = await pilot.call('POST', '/proposed/catalog/activation', {
    body: {
      snapshot_id: 'catalog.fixture.2',
      sha256: receipt.sha256,
      expected_activation_id: null,
    },
  });
  assert.equal(readOnly.status, 403);
  assert.equal((readOnly.json as { code: string }).code, 'insufficient_scope');

  const stale = await pilot.call('POST', '/proposed/catalog/activation', {
    token: INGEST,
    body: {
      snapshot_id: 'catalog.fixture.2',
      sha256: receipt.sha256,
      expected_activation_id: null,
    },
  });
  assert.equal(stale.status, 409);

  const wrongDigest = await pilot.call('POST', '/proposed/catalog/activation', {
    token: INGEST,
    body: {
      snapshot_id: 'catalog.fixture.2',
      sha256: seedPointer.sha256,
      expected_activation_id: seedPointer.activation_id,
    },
  });
  assert.equal(wrongDigest.status, 422);
  assert.equal((wrongDigest.json as { code: string }).code, 'digest_mismatch');

  const unknown = await pilot.call('POST', '/proposed/catalog/activation', {
    token: INGEST,
    body: {
      snapshot_id: 'catalog.never.1',
      sha256: receipt.sha256,
      expected_activation_id: seedPointer.activation_id,
    },
  });
  assert.equal(unknown.status, 422);

  const promoted = await pilot.call('POST', '/proposed/catalog/activation', {
    token: INGEST,
    body: {
      snapshot_id: 'catalog.fixture.2',
      sha256: receipt.sha256,
      expected_activation_id: seedPointer.activation_id,
    },
  });
  assert.equal(promoted.status, 201);
  const second = promoted.json as { activation_id: string; previous_activation_id: string };
  assert.equal(second.previous_activation_id, seedPointer.activation_id);

  const rollback = await pilot.call('POST', '/proposed/catalog/activation', {
    token: INGEST,
    body: {
      snapshot_id: 'catalog.fixture.1',
      sha256: seedPointer.sha256,
      expected_activation_id: second.activation_id,
    },
  });
  assert.equal(rollback.status, 201);
  const third = rollback.json as { activation_id: string; snapshot_id: string };
  assert.equal(third.snapshot_id, 'catalog.fixture.1');
  assert.notEqual(third.activation_id, seedPointer.activation_id);
  const retained = await pilot.call('GET', '/v1/catalog/snapshots/catalog.fixture.2');
  assert.equal(retained.status, 200);
  assert.equal(retained.text, JSON.stringify(candidate));
  assert.deepEqual(
    pilot.store.activationHistory().map((a) => a.snapshot_id),
    ['catalog.fixture.1', 'catalog.fixture.2', 'catalog.fixture.1'],
  );
});
