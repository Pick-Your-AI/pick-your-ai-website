import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { encodeCursor } from '../src/app.ts';
import { exampleBytes } from '../src/seed.ts';
import type { BuildSnapshot } from '../src/validation.ts';
import { INGEST, ingestHeaders, startPilot, type Harness } from './helpers.ts';

let pilot: Harness;
before(async () => {
  pilot = await startPilot({ PLANNER_API_PAGE_SIZE: '2' });
  // Synthetic revision 2 of the fictional example build, with no evidence.
  const build = JSON.parse(exampleBytes('build').toString('utf8')) as BuildSnapshot;
  pilot.store.putBuildRevision({ ...build, revision: 2 });
});
after(() => pilot.close());

const PATH = '/proposed/builds/build.fixture.1/resource-estimates';
const code = (json: unknown) => (json as { code: string }).code;
interface Page {
  build_id: string;
  build_revision: number;
  items: Array<{ id: string; build_revision: number }>;
  next_cursor: string | null;
}

test('build_revision is required and strictly an integer >= 1 (no implicit head)', async () => {
  const missing = await pilot.call('GET', PATH);
  assert.equal(missing.status, 400);
  assert.equal(code(missing.json), 'build_revision_required');
  for (const bad of ['0', '-1', '1.5', '01', 'latest', '', '1e3']) {
    const res = await pilot.call('GET', `${PATH}?build_revision=${encodeURIComponent(bad)}`);
    assert.equal(res.status, 400, bad);
    assert.equal(code(res.json), 'invalid_build_revision', bad);
  }
});

test('unknown build or revision is 404', async () => {
  const build = await pilot.call(
    'GET',
    '/proposed/builds/build.missing/resource-estimates?build_revision=1',
  );
  assert.equal(build.status, 404);
  assert.equal(code(build.json), 'build_not_found');
  const revision = await pilot.call('GET', `${PATH}?build_revision=3`);
  assert.equal(revision.status, 404);
  assert.equal(code(revision.json), 'build_revision_not_found');
});

test('a revision without evidence returns an empty collection, not a fabricated estimate', async () => {
  const res = await pilot.call('GET', `${PATH}?build_revision=2`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.json, {
    build_id: 'build.fixture.1',
    build_revision: 2,
    items: [],
    next_cursor: null,
  });
});

test('returns unchanged v1 records and no verdict fields', async () => {
  const res = await pilot.call('GET', `${PATH}?build_revision=1`);
  assert.equal(res.status, 200);
  const page = res.json as Page;
  assert.deepEqual(Object.keys(page).sort(), [
    'build_id',
    'build_revision',
    'items',
    'next_cursor',
  ]);
  assert.deepEqual(page.items[0], JSON.parse(exampleBytes('resource-estimate').toString('utf8')));
  assert.ok(page.items.every((item) => item.build_revision === 1));
});

test('pagination is revision-scoped and stable while new evidence is appended', async () => {
  const template = JSON.parse(exampleBytes('resource-estimate').toString('utf8')) as Record<
    string,
    unknown
  >;
  const publish = async (id: string) => {
    const res = await pilot.call('POST', '/proposed/ingest/resource-estimates', {
      token: INGEST,
      body: { ...template, id },
      headers: ingestHeaders(id),
    });
    assert.equal(res.status, 201);
  };
  await publish('resources.pilot.page.2');
  await publish('resources.pilot.page.3');

  const first = (await pilot.call('GET', `${PATH}?build_revision=1`)).json as Page;
  assert.deepEqual(
    first.items.map((i) => i.id),
    ['resources.fixture.1', 'resources.pilot.page.2'],
  );
  assert.ok(first.next_cursor);

  // Published between pages: appears after earlier pages, nothing omitted or duplicated.
  await publish('resources.pilot.page.4');

  const second = (
    await pilot.call(
      'GET',
      `${PATH}?build_revision=1&cursor=${encodeURIComponent(first.next_cursor)}`,
    )
  ).json as Page;
  assert.deepEqual(
    second.items.map((i) => i.id),
    ['resources.pilot.page.3', 'resources.pilot.page.4'],
  );
  assert.equal(second.next_cursor, null);

  const reused = await pilot.call(
    'GET',
    `${PATH}?build_revision=2&cursor=${encodeURIComponent(first.next_cursor)}`,
  );
  assert.equal(reused.status, 400);
  assert.equal(code(reused.json), 'cursor_scope_mismatch');

  for (const bad of [
    'garbage',
    Buffer.from('null').toString('base64url'),
    encodeCursor('build.fixture.1', 1, 99),
    encodeCursor('build.fixture.1', 1, 0),
  ]) {
    const res = await pilot.call(
      'GET',
      `${PATH}?build_revision=1&cursor=${encodeURIComponent(bad)}`,
    );
    assert.equal(res.status, 400, bad);
  }
});

test('reads are GET only', async () => {
  const res = await pilot.call('POST', `${PATH}?build_revision=1`, { body: {} });
  assert.equal(res.status, 405);
  assert.equal(res.headers.get('allow'), 'GET');
});
