import { describe, expect, it, vi } from 'vitest';
import { KINDS, validateContract, type BuildSnapshot } from '../../src/contracts';
import { DataError } from '../../src/data/errors';
import {
  LocalBuildRepository,
  parseStoredBuild,
  type KeyValueStorage,
} from '../../src/data/local-builds';
import type { StoredBuild } from '../../src/data/types';
import { commit, createBuild, createDraft, MAX_REVISIONS_KEPT } from '../../src/domain/build';

const INDEX_KEY = 'pyai.builds.index';
const BUILD_ID = 'build.synthetic.history';
const RECORD_KEY = `pyai.build.${BUILD_ID}`;
const NOW = '2026-01-01T00:00:00.000Z';

// Synthetic snapshots and in-memory storage only; no browser or HTTP persistence.
function blankBuild(): BuildSnapshot {
  return createBuild({
    id: BUILD_ID,
    name: 'Synthetic history validation fixture',
    catalogSnapshotId: 'catalog.synthetic.history',
    now: NOW,
  });
}

function completeBuild(): BuildSnapshot {
  return {
    ...blankBuild(),
    selections: ['primary', 'secondary'].map((role) => ({
      id: `sel_synthetic_${role}`,
      kind: 'workload',
      catalog_item_id: 'workload.synthetic.history',
      catalog_item_version: '1.0.0',
      role,
      enabled: false,
      settings: {},
    })),
  };
}

function history(): StoredBuild {
  const initial = createDraft(completeBuild());
  const renamed = commit(
    initial,
    (build) => ({ ...build, name: 'Synthetic renamed' }),
    'Rename',
    [],
    NOW,
  );
  return commit(renamed, (build) => build, 'Synthetic review', ['workload'], NOW);
}

function storageWith(entries: [string, string][] = []) {
  const rows = new Map(entries);
  const storage: KeyValueStorage = {
    getItem: (key) => rows.get(key) ?? null,
    setItem: vi.fn((key, value) => void rows.set(key, value)),
    removeItem: vi.fn((key) => void rows.delete(key)),
  };
  return { rows, storage, repo: new LocalBuildRepository(storage) };
}

type InvalidHistory = { label: string; record: () => unknown };

const invalidHistories: InvalidHistory[] = [
  ...[
    ['null', null],
    ['boolean', false],
    ['number', 7],
    ['string', 'revision'],
    ['array', []],
    ['missing snapshot fields', {}],
    ['invalid schema version', { ...completeBuild(), schema_version: '0.0.0' }],
    ['nonpositive revision', { ...completeBuild(), revision: 0 }],
    ['missing name', { ...completeBuild(), name: undefined }],
    ['invalid nested selection', { ...completeBuild(), selections: [null] }],
    ['invalid blank draft metadata', { ...blankBuild(), objectives: null }],
    ['foreign build ID', { ...completeBuild(), id: 'build.synthetic.foreign' }],
  ].map(([label, entry]) => ({
    label: `revision: ${label}`,
    record: () => {
      const valid = history();
      return { ...valid, revisions: [valid.revisions[0], entry, valid.build] };
    },
  })),
  ...[
    ['null', null],
    ['boolean', true],
    ['number', 3],
    ['string', 'change'],
    ['array', []],
    ['missing fields', {}],
    ['missing revision', { at: NOW, summary: 'Synthetic change', changedKinds: [] }],
    ['zero revision', { revision: 0, at: NOW, summary: 'Synthetic change', changedKinds: [] }],
    ['negative revision', { revision: -1, at: NOW, summary: 'Synthetic change', changedKinds: [] }],
    [
      'fractional revision',
      { revision: 1.5, at: NOW, summary: 'Synthetic change', changedKinds: [] },
    ],
    ['string revision', { revision: '1', at: NOW, summary: 'Synthetic change', changedKinds: [] }],
    ['missing timestamp', { revision: 1, summary: 'Synthetic change', changedKinds: [] }],
    ['null timestamp', { revision: 1, at: null, summary: 'Synthetic change', changedKinds: [] }],
    ['number timestamp', { revision: 1, at: 1, summary: 'Synthetic change', changedKinds: [] }],
    ['missing summary', { revision: 1, at: NOW, changedKinds: [] }],
    ['null summary', { revision: 1, at: NOW, summary: null, changedKinds: [] }],
    ['object summary', { revision: 1, at: NOW, summary: {}, changedKinds: [] }],
    ['missing kinds', { revision: 1, at: NOW, summary: 'Synthetic change' }],
    ['null kinds', { revision: 1, at: NOW, summary: 'Synthetic change', changedKinds: null }],
    ['string kinds', { revision: 1, at: NOW, summary: 'Synthetic change', changedKinds: 'model' }],
    ['null kind', { revision: 1, at: NOW, summary: 'Synthetic change', changedKinds: [null] }],
    ['number kind', { revision: 1, at: NOW, summary: 'Synthetic change', changedKinds: [1] }],
    [
      'noncanonical kind among valid kinds',
      {
        revision: 1,
        at: NOW,
        summary: 'Synthetic change',
        changedKinds: ['model', 'MODEL', 'workload'],
      },
    ],
  ].map(([label, entry]) => ({
    label: `change: ${label}`,
    record: () => {
      const valid = history();
      return { ...valid, changes: [valid.changes[0], entry, valid.changes[2]] };
    },
  })),
];

describe('stored build history trust boundary', () => {
  it.each(invalidHistories)('parser rejects $label', ({ record }) => {
    let caught: unknown;
    try {
      parseStoredBuild(JSON.stringify(record()));
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(DataError);
    expect(caught).toMatchObject({ kind: 'malformed' });
  });

  it.each(invalidHistories)('get and list preserve unreadable $label', async ({ record }) => {
    const raw = JSON.stringify(record());
    const index = JSON.stringify([BUILD_ID]);
    const { repo, storage, rows } = storageWith([
      [INDEX_KEY, index],
      [RECORD_KEY, raw],
    ]);
    const before = [...rows];

    await expect(repo.get(BUILD_ID)).rejects.toBeInstanceOf(DataError);
    await expect(repo.get(BUILD_ID)).rejects.toMatchObject({ kind: 'malformed' });
    expect(await repo.list()).toEqual([
      {
        id: BUILD_ID,
        name: '(unreadable saved build)',
        revision: 0,
        updatedAt: '',
        selectionCount: 0,
      },
    ]);
    expect([...rows]).toEqual(before);
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();
  });

  it.each(invalidHistories)(
    'save rejects incoming $label before overwriting storage',
    async ({ record }) => {
      const existing = history();
      const { repo, storage, rows } = storageWith([
        [INDEX_KEY, JSON.stringify(['build.synthetic.other', BUILD_ID])],
        [RECORD_KEY, JSON.stringify(existing)],
      ]);
      const before = [...rows];

      // Exercise the runtime boundary even when a caller bypasses the TypeScript interface.
      await expect(
        repo.save(record() as StoredBuild, existing.build.revision),
      ).rejects.toMatchObject({
        kind: 'malformed',
      });
      expect([...rows]).toEqual(before);
      expect(storage.setItem).not.toHaveBeenCalled();
      expect(storage.removeItem).not.toHaveBeenCalled();
    },
  );

  it.each(['revisions', 'changes'] as const)(
    'rejects invalid %s before creating a record or index',
    async (field) => {
      const incoming = { ...history(), [field]: [null] } as unknown as StoredBuild;
      const { repo, storage, rows } = storageWith();

      await expect(repo.save(incoming, null)).rejects.toMatchObject({ kind: 'malformed' });
      expect([...rows]).toEqual([]);
      expect(storage.setItem).not.toHaveBeenCalled();
    },
  );

  describe.each([false, true])(
    'incoming non-JSON objects with an existing record: %s',
    (hasExisting) => {
      it.each<InvalidHistory>([
        {
          label: 'sparse changedKinds',
          record: () => {
            const changedKinds: StoredBuild['changes'][number]['changedKinds'] = [];
            changedKinds.length = 2;
            changedKinds[1] = 'model';
            return {
              ...history(),
              changes: [{ revision: 1, at: NOW, summary: 'Synthetic sparse kinds', changedKinds }],
            };
          },
        },
        { label: 'array carrying record fields', record: () => Object.assign([], history()) },
        {
          label: 'array carrying revision fields',
          record: () => ({ ...history(), revisions: [Object.assign([], completeBuild())] }),
        },
        {
          label: 'array carrying change fields',
          record: () => ({
            ...history(),
            changes: [Object.assign([], createDraft(completeBuild()).changes[0])],
          }),
        },
      ])('save rejects $label before any mutation', async ({ record }) => {
        const existing = history();
        const entries: [string, string][] = hasExisting
          ? [
              [INDEX_KEY, JSON.stringify([BUILD_ID])],
              [RECORD_KEY, JSON.stringify(existing)],
            ]
          : [];
        const { repo, rows, storage } = storageWith(entries);
        const before = [...rows];

        // Pass the original object: JSON drops array properties and fills holes with null.
        await expect(
          repo.save(record() as StoredBuild, hasExisting ? existing.build.revision : null),
        ).rejects.toMatchObject({ kind: 'malformed' });
        expect([...rows]).toEqual(before);
        expect(storage.setItem).not.toHaveBeenCalled();
        expect(storage.removeItem).not.toHaveBeenCalled();
      });
    },
  );
});

describe('legitimate stored histories', () => {
  it.each([0, 1, 2])('round-trips createDraft with %i selections', async (count) => {
    const build = { ...completeBuild(), selections: completeBuild().selections.slice(0, count) };
    const draft = createDraft(build);
    const { repo } = storageWith();

    expect(parseStoredBuild(JSON.stringify(draft))).toEqual(draft);
    await expect(repo.save(draft, null)).resolves.toEqual(draft);
    await expect(repo.get(BUILD_ID)).resolves.toEqual(draft);
    expect(await repo.list()).toEqual([
      {
        id: BUILD_ID,
        name: build.name,
        revision: 1,
        updatedAt: NOW,
        selectionCount: count,
      },
    ]);
  });

  it.each([
    { label: 'empty histories', revisions: [], changes: [] },
    { label: 'HTTP GET shape with empty changes', revisions: [completeBuild()], changes: [] },
  ])('accepts $label', async ({ revisions, changes }) => {
    const stored = { build: completeBuild(), revisions, changes };
    const { repo } = storageWith();

    expect(validateContract('BuildSnapshot', stored.build).ok).toBe(true);
    expect(parseStoredBuild(JSON.stringify(stored))).toEqual(stored);
    await expect(repo.save(stored, null)).resolves.toEqual(stored);
    await expect(repo.get(BUILD_ID)).resolves.toEqual(stored);
  });

  it('accepts canonical change kinds without inventing timestamp or summary formatting rules', async () => {
    const stored = {
      build: completeBuild(),
      revisions: [completeBuild()],
      changes: [{ revision: 1, at: '', summary: '', changedKinds: KINDS.map(({ kind }) => kind) }],
    };
    const { repo } = storageWith();

    expect(parseStoredBuild(JSON.stringify(stored))).toEqual(stored);
    await expect(repo.save(stored, null)).resolves.toEqual(stored);
    await expect(repo.get(BUILD_ID)).resolves.toEqual(stored);
  });

  it('preserves earlier blank drafts through commits and retained-history round trips', async () => {
    const { repo } = storageWith();
    const initial = createDraft(blankBuild());
    await repo.save(initial, null);
    let draft = commit(
      initial,
      () => completeBuild(),
      'Synthetic selections added',
      ['workload'],
      NOW,
    );
    await repo.save(draft, initial.build.revision);
    await expect(repo.get(BUILD_ID)).resolves.toEqual(draft);
    expect((await repo.get(BUILD_ID)).revisions[0]?.selections).toEqual([]);

    for (let i = 0; i < MAX_REVISIONS_KEPT + 2; i++) {
      const previousRevision = draft.build.revision;
      draft = commit(
        draft,
        (build) => ({ ...build, name: `Synthetic edit ${i}` }),
        'Rename',
        [],
        NOW,
      );
      await repo.save(draft, previousRevision);
    }

    expect(draft.revisions).toHaveLength(MAX_REVISIONS_KEPT);
    expect(draft.changes).toHaveLength(MAX_REVISIONS_KEPT);
    expect(draft.revisions[0]?.revision).toBeGreaterThan(1);
    expect(parseStoredBuild(JSON.stringify(draft))).toEqual(draft);
    await expect(repo.get(BUILD_ID)).resolves.toEqual(draft);
  });
});
