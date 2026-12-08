import { describe, expect, it, vi } from 'vitest';
import { LocalBuildRepository, type KeyValueStorage } from '../../src/data/local-builds';
import { HttpBuildRepository } from '../../src/data/http/providers';
import { ContractHttpClient } from '../../src/data/http/client';
import { createDraft } from '../../src/domain/build';
import { apiChat } from './scenarios';

const id = 'build.synthetic-independent';
const index = 'pyai.builds.index';
const body = `pyai.build.${id}`;
const snapshot = (revision: number) => ({ ...apiChat(), id, revision });
function deferred() {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function storageHarness() {
  const rows = new Map<string, string>();
  const faults = { failIndexWrite: false };
  const storage: KeyValueStorage = {
    getItem: (key) => rows.get(key) ?? null,
    setItem: (key, value) => {
      if (key === index && faults.failIndexWrite)
        throw new DOMException('Synthetic quota', 'QuotaExceededError');
      rows.set(key, value);
    },
    removeItem: (key) => {
      rows.delete(key);
    },
  };
  return { rows, faults, local: new LocalBuildRepository(storage) };
}
async function delayedService() {
  const h = storageHarness();
  await h.local.save(createDraft(snapshot(1)), null);
  const accepted = deferred();
  const released = deferred();
  let head = 1;
  const repo = new HttpBuildRepository(
    new ContractHttpClient({
      baseUrl: 'https://synthetic.invalid/v1',
      fetch: async (_url, init) => {
        expect(new Headers(init?.headers).get('If-Match')).toBe(`"${head}"`);
        head += 1;
        const response = snapshot(head);
        if (head === 2) {
          accepted.resolve();
          await released.promise;
        }
        return new Response(JSON.stringify(response), { status: 200 });
      },
    }),
    h.local,
  );
  return { ...h, repo, accepted, released };
}

describe('browser cache ordering and Forget (synthetic only)', () => {
  it('keeps the newer cache when an older acknowledgement arrives late', async () => {
    const h = await delayedService();
    const older = h.repo.save(createDraft(snapshot(2)), 1);
    await h.accepted.promise;
    await h.repo.save(createDraft(snapshot(3)), 2);
    expect((await h.local.get(id)).build.revision).toBe(3);
    h.released.resolve();
    expect((await older).build.revision).toBe(2);
    expect((await h.local.get(id)).build.revision).toBe(3);
  });

  it('keeps a forgotten entry absent after an in-flight save is acknowledged', async () => {
    const h = await delayedService();
    const pending = h.repo.save(createDraft(snapshot(2)), 1);
    await h.accepted.promise;
    await h.repo.remove(id);
    expect(await h.repo.list()).toEqual([]);
    h.released.resolve();
    expect((await pending).build.revision).toBe(2);
    expect(await h.repo.list()).toEqual([]);
  });

  it('allows an explicit post-Forget save without admitting the older pending response', async () => {
    const h = await delayedService();
    const pending = h.repo.save(createDraft(snapshot(2)), 1);
    await h.accepted.promise;
    await h.repo.remove(id);
    expect((await h.repo.save(createDraft(snapshot(3)), 2)).cacheWarning).toBeUndefined();
    h.released.resolve();
    expect((await pending).build.revision).toBe(2);
    expect((await h.local.get(id)).build.revision).toBe(3);
  });

  it('does not fence acknowledgements when Forget fails, and recovers the cache queue', async () => {
    const h = await delayedService();
    const pending = h.repo.save(createDraft(snapshot(2)), 1);
    await h.accepted.promise;
    h.rows.set(index, 'synthetic invalid index');
    await expect(h.repo.remove(id)).rejects.toMatchObject({ kind: 'malformed' });
    h.rows.set(index, JSON.stringify([id]));
    h.released.resolve();
    expect((await pending).cacheWarning).toBeUndefined();
    expect((await h.local.get(id)).build.revision).toBe(2);
  });

  it('serializes Forget after a cache save that has already started', async () => {
    const h = await delayedService();
    const entered = deferred();
    const resume = deferred();
    const save = h.local.save.bind(h.local);
    vi.spyOn(h.local, 'save').mockImplementationOnce(async (stored, expected) => {
      entered.resolve();
      await resume.promise;
      return save(stored, expected);
    });
    const pending = h.repo.save(createDraft(snapshot(2)), 1);
    await h.accepted.promise;
    h.released.resolve();
    await entered.promise;
    const forgotten = h.repo.remove(id);
    resume.resolve();
    await Promise.all([pending, forgotten]);
    expect(await h.repo.list()).toEqual([]);
  });

  it('characterizes local partial-write recovery: a failed index write advances body and stale retry conflicts', async () => {
    const h = storageHarness();
    await h.local.save(createDraft(snapshot(1)), null);
    h.faults.failIndexWrite = true;
    await expect(h.local.save(createDraft(snapshot(2)), 1)).rejects.toThrow();
    expect((await h.local.get(id)).build.revision).toBe(2);
    h.faults.failIndexWrite = false;
    await expect(h.local.save(createDraft(snapshot(2)), 1)).rejects.toMatchObject({
      kind: 'conflict',
    });
    await h.local.save(createDraft(snapshot(3)), 2);
    expect((await h.local.get(id)).build.revision).toBe(3);
  });

  it('keeps GET read-only even with an invalid browser index', async () => {
    const h = storageHarness();
    h.rows.set(index, 'synthetic invalid index');
    const before = [...h.rows];
    const repo = new HttpBuildRepository(
      new ContractHttpClient({
        baseUrl: 'https://synthetic.invalid/v1',
        fetch: async (_url, init) => {
          expect(init?.method).toBe('GET');
          return new Response(JSON.stringify(snapshot(2)), { status: 200 });
        },
      }),
      h.local,
    );
    expect((await repo.get(id)).build.revision).toBe(2);
    expect([...h.rows]).toEqual(before);
  });

  it.each(['["build.synthetic-independent",3]', 'null', ''])(
    'preserves all bytes before save/remove with malformed index %s',
    async (raw) => {
      const h = storageHarness();
      await h.local.save(createDraft(snapshot(1)), null);
      h.rows.set(index, raw);
      const before = [...h.rows];
      await expect(h.local.save(createDraft(snapshot(2)), 1)).rejects.toMatchObject({
        kind: 'malformed',
      });
      await expect(h.local.remove(id)).rejects.toMatchObject({ kind: 'malformed' });
      expect([...h.rows]).toEqual(before);
      expect(h.rows.get(body)).toBe(before.find(([key]) => key === body)?.[1]);
    },
  );
});
