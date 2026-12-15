/* Synthetic quota failures: a failed save must leave browser storage consistent. */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { validatorsReady } from '../../src/contracts';
import { LocalBuildRepository, type KeyValueStorage } from '../../src/data/local-builds';
import { createBuild, createDraft } from '../../src/domain/build';

const indexKey = 'pyai.builds.index';
const bodyKey = (id: string) => `pyai.build.${id}`;
const snapshot = (id: string, revision = 1) => ({
  ...createBuild({ id, catalogSnapshotId: 'catalog.demo.1', now: '2026-10-16T12:00:00Z' }),
  revision,
});

function quotaError() {
  return new DOMException('The quota has been exceeded.', 'QuotaExceededError');
}

function harness(failKey: string, seed: [string, string][] = []) {
  const records = new Map(seed);
  let failing = true;
  const storage: KeyValueStorage = {
    getItem: (key) => records.get(key) ?? null,
    setItem: (key, value) => {
      if (failing && key === failKey) throw quotaError();
      records.set(key, value);
    },
    removeItem: (key) => void records.delete(key),
  };
  return {
    records,
    repo: new LocalBuildRepository(storage),
    recover: () => {
      failing = false;
    },
  };
}

beforeAll(async () => {
  await validatorsReady;
});

describe('local build save under a full storage quota', () => {
  it('does not keep a new record that the index cannot list', async () => {
    const h = harness(indexKey);
    await expect(h.repo.save(createDraft(snapshot('build.new')), null)).rejects.toMatchObject({
      kind: 'unsupported',
    });
    expect([...h.records]).toEqual([]);
    expect(await h.repo.list()).toEqual([]);
  });

  it('keeps the other builds listed when the index write fails', async () => {
    const existing = JSON.stringify(createDraft(snapshot('build.old')));
    const seed: [string, string][] = [
      [indexKey, JSON.stringify(['build.old'])],
      [bodyKey('build.old'), existing],
    ];
    const h = harness(indexKey, seed);
    await expect(h.repo.save(createDraft(snapshot('build.new')), null)).rejects.toMatchObject({
      kind: 'unsupported',
    });
    expect([...h.records]).toEqual(seed);
    expect((await h.repo.list()).map((entry) => entry.id)).toEqual(['build.old']);
  });

  it('leaves the index untouched when a new record write fails', async () => {
    const seed: [string, string][] = [[indexKey, JSON.stringify([])]];
    const h = harness(bodyKey('build.new'), seed);
    await expect(h.repo.save(createDraft(snapshot('build.new')), null)).rejects.toMatchObject({
      kind: 'unsupported',
    });
    expect([...h.records]).toEqual(seed);
  });

  it('keeps the last saved revision when a later save fails', async () => {
    const h = harness('none');
    await h.repo.save(createDraft(snapshot('build.a')), null);
    const before = [...h.records];
    const failing = harness(bodyKey('build.a'), before);
    await expect(failing.repo.save(createDraft(snapshot('build.a', 2)), 1)).rejects.toMatchObject({
      kind: 'unsupported',
    });
    expect([...failing.records]).toEqual(before);
    failing.recover();
    await failing.repo.save(createDraft(snapshot('build.a', 2)), 1);
    expect((await failing.repo.get('build.a')).build.revision).toBe(2);
    expect((await failing.repo.list()).map((entry) => entry.id)).toEqual(['build.a']);
  });

  it('keeps the last saved revision when the index write fails', async () => {
    const h = harness('none');
    await h.repo.save(createDraft(snapshot('build.a')), null);
    const before = [...h.records];
    const failing = harness(indexKey, before);
    await expect(failing.repo.save(createDraft(snapshot('build.a', 2)), 1)).rejects.toMatchObject({
      kind: 'unsupported',
    });
    expect([...failing.records]).toEqual(before);
    failing.recover();
    await failing.repo.save(createDraft(snapshot('build.a', 2)), 1);
    expect((await failing.repo.get('build.a')).build.revision).toBe(2);
  });

  it('leaves the index untouched when a record write fails after another writer saves', async () => {
    const records = new Map<string, string>();
    const otherBuild = createDraft(snapshot('build.other'));
    let indexSetCalls = 0;
    const storage: KeyValueStorage = {
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => {
        if (key === indexKey) indexSetCalls += 1;
        if (key === bodyKey('build.new')) {
          const current = JSON.parse(records.get(indexKey) ?? '[]') as string[];
          records.set(indexKey, JSON.stringify(['build.other', ...current]));
          records.set(bodyKey('build.other'), JSON.stringify(otherBuild));
          throw quotaError();
        }
        records.set(key, value);
      },
      removeItem: (key) => void records.delete(key),
    };
    const repo = new LocalBuildRepository(storage);
    await expect(repo.save(createDraft(snapshot('build.new')), null)).rejects.toMatchObject({
      kind: 'unsupported',
    });
    expect(indexSetCalls).toBe(0);
    expect(records.has(bodyKey('build.new'))).toBe(false);
    expect(JSON.parse(records.get(indexKey) ?? '[]')).toEqual(['build.other']);
    expect((await repo.list()).map((entry) => entry.id)).toEqual(['build.other']);
    expect((await repo.get('build.other')).build.id).toBe('build.other');
  });

  it('rolls back only the new record on index quota failure even when another writer interleaves', async () => {
    const records = new Map<string, string>();
    const otherBuild = createDraft(snapshot('build.other'));
    let wroteNewBody = false;
    let interleaved = false;
    const storage: KeyValueStorage = {
      getItem: (key) => {
        const value = records.get(key) ?? null;
        if (key === indexKey && wroteNewBody && !interleaved) {
          interleaved = true;
          const current = JSON.parse(value ?? '[]') as string[];
          records.set(indexKey, JSON.stringify(['build.other', ...current]));
          records.set(bodyKey('build.other'), JSON.stringify(otherBuild));
          return records.get(key) ?? null;
        }
        return value;
      },
      setItem: (key, value) => {
        if (key === bodyKey('build.new')) wroteNewBody = true;
        if (key === indexKey) throw quotaError();
        records.set(key, value);
      },
      removeItem: (key) => void records.delete(key),
    };
    const repo = new LocalBuildRepository(storage);
    await expect(repo.save(createDraft(snapshot('build.new')), null)).rejects.toMatchObject({
      kind: 'unsupported',
    });
    expect(interleaved).toBe(true);
    expect(records.has(bodyKey('build.new'))).toBe(false);
    expect(JSON.parse(records.get(indexKey) ?? '[]')).toEqual(['build.other']);
    expect((await repo.list()).map((entry) => entry.id)).toEqual(['build.other']);
    expect((await repo.get('build.other')).build.id).toBe('build.other');
  });

  it('restores only the prior record on index quota failure during update when another writer interleaves', async () => {
    const records = new Map<string, string>();
    const seedRepo = new LocalBuildRepository({
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => void records.set(key, value),
      removeItem: (key) => void records.delete(key),
    });
    await seedRepo.save(createDraft(snapshot('build.a', 1)), null);

    const otherBuild = createDraft(snapshot('build.other', 1));
    let interleaved = false;
    const failingRepo = new LocalBuildRepository({
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => {
        if (key === indexKey) {
          if (!interleaved) {
            interleaved = true;
            const current = JSON.parse(records.get(indexKey) ?? '[]') as string[];
            records.set(indexKey, JSON.stringify(['build.other', ...current]));
            records.set(bodyKey('build.other'), JSON.stringify(otherBuild));
          }
          throw quotaError();
        }
        records.set(key, value);
      },
      removeItem: (key) => void records.delete(key),
    });
    await expect(failingRepo.save(createDraft(snapshot('build.a', 2)), 1)).rejects.toMatchObject({
      kind: 'unsupported',
    });
    expect(interleaved).toBe(true);
    expect(JSON.parse(records.get(indexKey) ?? '[]')).toEqual(['build.other', 'build.a']);
    expect((await seedRepo.list()).map((entry) => entry.id)).toEqual(['build.other', 'build.a']);
    expect((await seedRepo.get('build.a')).build.revision).toBe(1);
    expect((await seedRepo.get('build.other')).build.id).toBe('build.other');
  });

  it('serializes concurrent saves across repository writers on shared storage', async () => {
    const records = new Map<string, string>();
    const sharedStorage: KeyValueStorage = {
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => {
        if (key === bodyKey('build.fail')) throw quotaError();
        records.set(key, value);
      },
      removeItem: (key) => void records.delete(key),
    };
    const writerA = new LocalBuildRepository(sharedStorage);
    const writerB = new LocalBuildRepository(sharedStorage);

    const [resA, resB] = await Promise.allSettled([
      writerA.save(createDraft(snapshot('build.fail')), null),
      writerB.save(createDraft(snapshot('build.ok')), null),
    ]);
    expect(resA.status).toBe('rejected');
    expect(resB.status).toBe('fulfilled');
    expect(JSON.parse(records.get(indexKey) ?? '[]')).toEqual(['build.ok']);
    expect((await writerB.list()).map((entry) => entry.id)).toEqual(['build.ok']);
  });

  it('does not revert a newer concurrent revision when its own index write fails', async () => {
    const records = new Map<string, string>();
    const storage: KeyValueStorage = {
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => void records.set(key, value),
      removeItem: (key) => void records.delete(key),
    };
    const writerB = new LocalBuildRepository(storage);
    await writerB.save(createDraft(snapshot('build.a', 1)), null);

    let interleaved = false;
    const writerA = new LocalBuildRepository({
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => {
        if (key === indexKey) {
          if (!interleaved) {
            interleaved = true;
            const rev2 = JSON.parse(records.get(bodyKey('build.a')) ?? '{}') as {
              build?: { revision?: number };
            };
            expect(rev2.build?.revision).toBe(2);
            records.set(bodyKey('build.a'), JSON.stringify(createDraft(snapshot('build.a', 3))));
            records.set(indexKey, JSON.stringify(['build.a']));
          }
          throw quotaError();
        }
        records.set(key, value);
      },
      removeItem: (key) => void records.delete(key),
    });

    await expect(writerA.save(createDraft(snapshot('build.a', 2)), 1)).rejects.toMatchObject({
      kind: 'unsupported',
    });
    expect(interleaved).toBe(true);
    expect((await writerB.get('build.a')).build.revision).toBe(3);
    expect(JSON.parse(records.get(indexKey) ?? '[]')).toEqual(['build.a']);
  });

  it('uses navigator.locks.request when available and falls back if unavailable', async () => {
    const records = new Map<string, string>();
    const repo = new LocalBuildRepository({
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => void records.set(key, value),
      removeItem: (key) => void records.delete(key),
    });
    const request = vi.fn(async (_name: string, callback: () => Promise<unknown>) => callback());
    const descriptor = Object.getOwnPropertyDescriptor(globalThis.navigator, 'locks');
    Object.defineProperty(globalThis.navigator, 'locks', {
      configurable: true,
      value: { request },
    });
    try {
      await repo.save(createDraft(snapshot('build.locked', 1)), null);
      await repo.remove('build.locked');
      expect(request).toHaveBeenCalledTimes(2);
      expect(request.mock.calls.map(([name]) => name)).toEqual([
        'pyai.local-builds.v1',
        'pyai.local-builds.v1',
      ]);

      request.mockRejectedValueOnce(new DOMException('Locks unavailable', 'SecurityError'));
      await repo.save(createDraft(snapshot('build.fallback', 1)), null);
      expect((await repo.get('build.fallback')).build.id).toBe('build.fallback');
    } finally {
      if (descriptor) Object.defineProperty(globalThis.navigator, 'locks', descriptor);
      else Reflect.deleteProperty(globalThis.navigator, 'locks');
    }
  });
});
