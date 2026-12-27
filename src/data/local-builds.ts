/*
 * Browser-local build repository (My Builds). Drafts live only in this browser's localStorage;
 * nothing is sent anywhere. Each stored record is validated on read; corrupt records are reported,
 * not silently dropped or "repaired".
 */
import type { BuildSnapshot } from '../contracts';
import { validateContract, validatorsReady } from '../contracts';
import { DataError } from './errors';
import type { BuildRepository, SavedBuildSummary, StoredBuild } from './types';

const PREFIX = 'pyai.build.';
const INDEX_KEY = 'pyai.builds.index';

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function memoryStorage(): KeyValueStorage {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  };
}

export function defaultStorage(): KeyValueStorage {
  // Only non-browser consumers get an intentional, per-instance ephemeral store.
  if (typeof window === 'undefined') return memoryStorage();

  // Resolve storage for each operation so denial can recover in this instance.
  // Do not probe with writes: readable records must survive write restrictions.
  const withBrowserStorage = <T>(operation: (storage: Storage) => T): T => {
    try {
      const storage = window.localStorage;
      if (storage) return operation(storage);
    } catch (cause) {
      throw new DataError('unsupported', 'Browser storage is unavailable.', { cause });
    }
    throw new DataError('unsupported', 'Browser storage is unavailable.');
  };
  return {
    getItem: (key) => withBrowserStorage((storage) => storage.getItem(key)),
    setItem: (key, value) => withBrowserStorage((storage) => storage.setItem(key, value)),
    removeItem: (key) => withBrowserStorage((storage) => storage.removeItem(key)),
  };
}

/** Drafts with fewer than two selections are not yet schema-valid snapshots; validate the rest. */
export function validateDraftBuild(build: unknown): string | null {
  if (!build || typeof build !== 'object') return 'not an object';
  const b = build as BuildSnapshot;
  const candidate =
    Array.isArray(b.selections) && b.selections.length < 2
      ? { ...b, selections: [...b.selections, ...PLACEHOLDER_SELECTIONS].slice(0, 2) }
      : b;
  const result = validateContract('BuildSnapshot', candidate);
  return result.ok ? null : result.summary;
}

const PLACEHOLDER_SELECTIONS = [
  {
    id: 'sel_placeholder_a',
    kind: 'workload',
    catalog_item_id: 'placeholder.item',
    catalog_item_version: '0',
    role: 'placeholder-a',
    enabled: false,
    settings: {},
  },
  {
    id: 'sel_placeholder_b',
    kind: 'workload',
    catalog_item_id: 'placeholder.item',
    catalog_item_version: '0',
    role: 'placeholder-b',
    enabled: false,
    settings: {},
  },
] as const;

export function parseStoredBuild(raw: string): StoredBuild {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (cause) {
    throw new DataError('malformed', 'Saved build is not valid JSON.', { cause });
  }
  const d = data as Partial<StoredBuild>;
  if (
    !d ||
    typeof d !== 'object' ||
    !d.build ||
    !Array.isArray(d.revisions) ||
    !Array.isArray(d.changes)
  ) {
    throw new DataError('malformed', 'Saved build record is incomplete.');
  }
  const problem = validateDraftBuild(d.build);
  if (problem)
    throw new DataError('malformed', `Saved build is invalid: ${problem}`, {
      contract: 'BuildSnapshot',
    });
  return d as StoredBuild;
}

/** A valid snapshot under another browser key is still an unreadable record. */
function parseStoredBuildForId(raw: string, buildId: string): StoredBuild {
  const stored = parseStoredBuild(raw);
  if (stored.build.id !== buildId) {
    throw new DataError('malformed', 'Saved build does not match its browser storage key.', {
      contract: 'BuildSnapshot',
    });
  }
  return stored;
}

/*
 * Saves and removals for one storage run one at a time, and each one runs in microtasks right
 * after the change that asked for it. A cross-tab Web Lock was tried here (#427), but the browser
 * grants it in a later task, so a reload or address-bar navigation straight after a change dropped
 * the change before it was written. Keeping the write immediate matters more than serializing
 * the rare save that lands in two tabs at the same moment.
 */
const storageQueues = new WeakMap<KeyValueStorage, Promise<void>>();

function withStorageLock<T>(storage: KeyValueStorage, task: () => Promise<T>): Promise<T> {
  const prev = storageQueues.get(storage) ?? Promise.resolve();
  const run = prev.then(task, task);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  storageQueues.set(storage, tail);
  return run;
}

export class LocalBuildRepository implements BuildRepository {
  private readonly storage: KeyValueStorage;
  constructor(storage: KeyValueStorage = defaultStorage()) {
    this.storage = storage;
  }

  private index(): string[] {
    let raw: string | null;
    try {
      raw = this.storage.getItem(INDEX_KEY);
    } catch (cause) {
      throw new DataError('unsupported', 'Browser storage is unavailable.', { cause });
    }
    if (raw === null) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (cause) {
      throw new DataError('malformed', 'Saved build index is not valid JSON.', { cause });
    }
    if (!Array.isArray(parsed) || !parsed.every((id) => typeof id === 'string')) {
      throw new DataError('malformed', 'Saved build index must be a list of build IDs.');
    }
    return parsed;
  }

  private writeIndex(ids: string[]): string {
    const serialized = JSON.stringify([...new Set(ids)]);
    this.storage.setItem(INDEX_KEY, serialized);
    return serialized;
  }

  /** Best effort: revert only our own unindexed record write if indexing fails, leaving newer concurrent writes untouched. */
  private restoreRecord(id: string, previous: string | null, written: string) {
    try {
      if (this.storage.getItem(PREFIX + id) !== written) return;
      if (previous === null) this.storage.removeItem(PREFIX + id);
      else this.storage.setItem(PREFIX + id, previous);
    } catch {
      // The caller reports the save error; that is the error the user needs to see.
    }
  }

  async list(): Promise<SavedBuildSummary[]> {
    await validatorsReady;
    const out: SavedBuildSummary[] = [];
    for (const id of this.index()) {
      const raw = this.storage.getItem(PREFIX + id);
      if (raw === null) continue;
      try {
        const { build } = parseStoredBuildForId(raw, id);
        out.push({
          id: build.id,
          name: build.name,
          revision: build.revision,
          updatedAt: build.updated_at,
          selectionCount: build.selections.length,
        });
      } catch {
        out.push({
          id,
          name: '(unreadable saved build)',
          revision: 0,
          updatedAt: '',
          selectionCount: 0,
        });
      }
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async get(buildId: string): Promise<StoredBuild> {
    await validatorsReady;
    const raw = this.storage.getItem(PREFIX + buildId);
    if (raw === null)
      throw new DataError('not_found', `No saved build ${buildId} in this browser.`);
    return parseStoredBuildForId(raw, buildId);
  }

  async save(stored: StoredBuild, expectedRevision: number | null): Promise<StoredBuild> {
    await validatorsReady;
    return withStorageLock(this.storage, async () => {
      const id = stored.build.id;
      const raw = this.storage.getItem(PREFIX + id);
      if (raw !== null) {
        // Even unconditional saves must preserve malformed or foreign existing records.
        const current = parseStoredBuildForId(raw, id).build.revision;
        if (expectedRevision !== null && current !== expectedRevision) {
          throw new DataError(
            'conflict',
            `This build was changed in another tab (revision ${current}); reload it before saving.`,
            { status: 409 },
          );
        }
      } else if (expectedRevision !== null && expectedRevision !== 0) {
        // The HTTP cache uses 0 for an empty slot. A saved revision must still exist.
        throw new DataError(
          'conflict',
          'This build is no longer saved in this browser. Go to My Builds and choose Save a copy to keep your edits.',
          { status: 409 },
        );
      }
      const problem = validateDraftBuild(stored.build);
      if (problem)
        throw new DataError('malformed', `Refusing to save an invalid build: ${problem}`);
      // An unreadable index is not an empty one. Resolve it before changing any record.
      this.index();
      // Write the record first, then re-read and update the index so quota failures never
      // require restoring or deleting the shared index across tabs.
      const written = JSON.stringify(stored);
      try {
        this.storage.setItem(PREFIX + id, written);
      } catch (cause) {
        throw new DataError('unsupported', 'Browser storage is full or unavailable.', { cause });
      }
      try {
        const currentIndex = this.index();
        this.writeIndex([id, ...currentIndex]);
      } catch (cause) {
        this.restoreRecord(id, raw, written);
        if (cause instanceof DataError) throw cause;
        throw new DataError('unsupported', 'Browser storage is full or unavailable.', { cause });
      }
      return stored;
    });
  }

  async remove(buildId: string): Promise<void> {
    return withStorageLock(this.storage, async () => {
      const index = this.index();
      this.storage.removeItem(PREFIX + buildId);
      this.writeIndex(index.filter((x) => x !== buildId));
    });
  }
}
