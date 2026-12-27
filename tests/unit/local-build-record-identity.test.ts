/* Synthetic browser records: storage keys must identify the head they contain. */
import { beforeAll, describe, expect, it } from 'vitest';
import { validatorsReady } from '../../src/contracts';
import { HttpBuildRepository } from '../../src/data/http/providers';
import { ContractHttpClient } from '../../src/data/http/client';
import { LocalBuildRepository, type KeyValueStorage } from '../../src/data/local-builds';
import { createBuild, createDraft } from '../../src/domain/build';
import { apiChat } from './scenarios';

const requestedId = 'build.requested';
const foreignId = 'build.foreign';
const unrelatedId = 'build.unrelated';
const indexKey = 'pyai.builds.index';
const bodyKey = (id: string) => `pyai.build.${id}`;
const snapshot = (id = requestedId, revision = 1) => ({
  ...createBuild({ id, catalogSnapshotId: 'catalog.demo.1', now: '2026-10-16T12:00:00Z' }),
  revision,
});

function harness(raw = JSON.stringify(createDraft(snapshot(foreignId)))) {
  const unrelated = JSON.stringify(createDraft(snapshot(unrelatedId)));
  const records = new Map([
    [indexKey, JSON.stringify([requestedId, unrelatedId])],
    [bodyKey(requestedId), raw],
    [bodyKey(unrelatedId), unrelated],
  ]);
  const storage: KeyValueStorage = {
    getItem: (key) => records.get(key) ?? null,
    setItem: (key, value) => void records.set(key, value),
    removeItem: (key) => void records.delete(key),
  };
  return { records, storage, repo: new LocalBuildRepository(storage) };
}

beforeAll(async () => {
  await validatorsReady;
});

describe('local saved-record identity admission', () => {
  it('rejects a foreign head rather than opening it under the requested key', async () => {
    const h = harness();
    const before = [...h.records];
    await expect(h.repo.get(requestedId)).rejects.toMatchObject({ kind: 'malformed' });
    expect([...h.records]).toEqual(before);
  });

  it('keeps an unreadable card under the original index identity', async () => {
    const h = harness();
    const before = [...h.records];
    expect(await h.repo.list()).toEqual(
      expect.arrayContaining([
        {
          id: requestedId,
          name: '(unreadable saved build)',
          revision: 0,
          updatedAt: '',
          selectionCount: 0,
        },
        expect.objectContaining({ id: unrelatedId, revision: 1 }),
      ]),
    );
    expect((await h.repo.list()).some((entry) => entry.id === foreignId)).toBe(false);
    expect([...h.records]).toEqual(before);
  });

  it.each([null, 1, 7])(
    'preserves a foreign head before save with expected revision %s',
    async (expected) => {
      const h = harness();
      const before = [...h.records];
      await expect(
        h.repo.save(createDraft(snapshot(requestedId, 2)), expected),
      ).rejects.toMatchObject({ kind: 'malformed' });
      expect([...h.records]).toEqual(before);
    },
  );

  it.each(['', '{synthetic-invalid-json', '{"build":{"id":1}}'])(
    'preserves malformed record bytes %j during read, listing and unconditional save',
    async (raw) => {
      const h = harness(raw);
      const before = [...h.records];
      await expect(h.repo.get(requestedId)).rejects.toMatchObject({ kind: 'malformed' });
      expect(await h.repo.list()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: requestedId,
            revision: 0,
            name: '(unreadable saved build)',
          }),
        ]),
      );
      await expect(h.repo.save(createDraft(snapshot()), null)).rejects.toMatchObject({
        kind: 'malformed',
      });
      expect([...h.records]).toEqual(before);
    },
  );

  it('recovers in the same repository after the stored record is corrected', async () => {
    const h = harness();
    await expect(h.repo.get(requestedId)).rejects.toMatchObject({ kind: 'malformed' });
    h.storage.setItem(bodyKey(requestedId), JSON.stringify(createDraft(snapshot())));
    expect((await h.repo.get(requestedId)).build.id).toBe(requestedId);
    expect(await h.repo.list()).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: requestedId, revision: 1 })]),
    );
    await h.repo.save(createDraft(snapshot(requestedId, 2)), 1);
    expect((await h.repo.get(requestedId)).build.revision).toBe(2);
    await expect(h.repo.save(createDraft(snapshot(requestedId, 3)), 1)).rejects.toMatchObject({
      kind: 'conflict',
    });
    expect((await h.repo.get(requestedId)).build.revision).toBe(2);
  });

  it('does not recreate a deleted build when an old tab saves a later revision', async () => {
    const h = harness(JSON.stringify(createDraft(snapshot())));
    const tab = new LocalBuildRepository(h.storage);
    const { build } = await tab.get(requestedId);
    await h.repo.remove(requestedId);
    const afterDelete = [...h.records];
    await expect(
      tab.save(createDraft(snapshot(requestedId, 2)), build.revision),
    ).rejects.toMatchObject({
      kind: 'conflict',
      status: 409,
    });
    expect([...h.records]).toEqual(afterDelete);
  });

  it('keeps creation, unconditional matching replacement and empty drafts supported', async () => {
    const h = harness();
    const freshId = 'build.new';
    await h.repo.save(createDraft(snapshot(freshId)), null);
    await h.repo.save(createDraft(snapshot(freshId, 2)), null);
    expect((await h.repo.get(freshId)).build).toMatchObject({
      id: freshId,
      revision: 2,
      selections: [],
    });
  });

  it('allows explicit removal of the unreadable entry without removing the foreign identity', async () => {
    const h = harness();
    const foreign = JSON.stringify(createDraft(snapshot(foreignId)));
    h.storage.setItem(bodyKey(foreignId), foreign);
    await h.repo.remove(requestedId);
    expect(h.storage.getItem(bodyKey(requestedId))).toBeNull();
    expect(h.storage.getItem(bodyKey(foreignId))).toBe(foreign);
    expect((await h.repo.list()).map((entry) => entry.id)).toEqual([unrelatedId]);
  });

  it('retains a matching HTTP acknowledgement and warns without replacing a foreign cached head', async () => {
    const h = harness(JSON.stringify(createDraft(snapshot(foreignId, 9))));
    const before = [...h.records];
    const accepted = { ...apiChat(), id: requestedId, revision: 2 };
    const client = new ContractHttpClient({
      baseUrl: '/v1',
      fetch: async () => new Response(JSON.stringify(accepted), { status: 200 }),
    });
    const remote = new HttpBuildRepository(client, h.repo);
    const result = await remote.save(createDraft(accepted), 1);
    expect(result.build).toEqual(accepted);
    expect(result.cacheWarning).toEqual(expect.any(String));
    expect([...h.records]).toEqual(before);
  });
});
