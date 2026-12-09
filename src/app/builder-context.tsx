/*
 * The working build ("current draft"). Every change is committed as a new revision, persisted to
 * the BuildRepository with compare-and-swap on the previous revision, and analysed for cross-tier
 * invalidation against the contract dependency graph.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { BuildSnapshot, CatalogItem, ComponentKind } from '../contracts';
import { buildContext } from '../domain/activation';
import { type BuildDraft, commit, createBuild, createDraft } from '../domain/build';
import { affectedByChange, type InvalidationResult } from '../domain/invalidation';
import { isDataError } from '../data/errors';
import { useData } from './data-context';
import { useCatalog, useGraph } from './queries';

const CURRENT_KEY = 'pyai.currentBuildId';

export interface LastChange extends InvalidationResult {
  revision: number;
  summary: string;
}

type SaveState = (
  { status: 'idle' | 'saving' | 'saved' } | { status: 'error'; message: string }
) & { warning?: string };

interface SaveSession {
  revision: number | null;
  queue: BuildDraft[];
  running: boolean;
  warning?: string;
  conflict: boolean;
  error: Extract<SaveState, { status: 'error' }> | null;
}

interface BuilderApi {
  draft: BuildDraft | null;
  ready: boolean;
  catalogById: ReadonlyMap<string, CatalogItem>;
  lastChange: LastChange | null;
  saveState: SaveState;
  /** Commit a change as a new revision. */
  apply: (
    change: (b: BuildSnapshot) => BuildSnapshot,
    summary: string,
    changedKinds: ComponentKind[],
  ) => void;
  /**
   * Start a new build (optionally from a template build) and make it current.
   *
   * `rebase` is for built-in fixture starters only: they are composed against the fixture catalog,
   * so they must be re-pinned to the snapshot and pricebook this deployment publishes. A user's own
   * build (imported, copied or opened from a share link) must be carried over verbatim — dropping
   * the selections this deployment cannot resolve, or replacing the build's artifact locks, would
   * silently rewrite someone's saved work. The default therefore preserves.
   */
  startNew: (template?: BuildSnapshot, name?: string, options?: { rebase?: boolean }) => void;
  open: (buildId: string) => Promise<void>;
  /** Restore an older revision's content as a new revision. */
  restore: (revision: number) => void;
}

const BuilderContext = createContext<BuilderApi | null>(null);

function readCurrentId(): string | null {
  try {
    return localStorage.getItem(CURRENT_KEY);
  } catch {
    return null;
  }
}
function writeCurrentId(id: string) {
  try {
    localStorage.setItem(CURRENT_KEY, id);
  } catch {
    /* storage unavailable: draft lives in memory only */
  }
}

export function BuilderProvider({ children }: { children: ReactNode }) {
  const { builds, catalog: catalogRepo } = useData();
  const catalog = useCatalog();
  const graph = useGraph();
  const [draft, setDraft] = useState<BuildDraft | null>(null);
  const [ready, setReady] = useState(false);
  const [lastChange, setLastChange] = useState<LastChange | null>(null);
  const [saveState, setSaveState] = useState<SaveState>({ status: 'idle' });
  const draftRef = useRef<BuildDraft | null>(null);
  const saveSession = useRef<SaveSession | null>(null);
  const navigation = useRef(0);
  // Set once the user starts, opens or changes a build, so a slow initial load never overwrites it.
  const touched = useRef(false);
  const catalogById = catalog.byId;
  const snapshotId = catalog.data?.id;
  // A static mirror publishes one pricebook; a new build must lock it rather than a fixture default.
  const defaultPricebookId = catalogRepo.defaultPricebookId;

  const activate = useCallback((next: BuildDraft, revision: number | null) => {
    saveSession.current = { revision, queue: [], running: false, conflict: false, error: null };
    draftRef.current = next;
    setDraft(next);
  }, []);

  // Load the current draft once the catalog is known.
  useEffect(() => {
    if (!snapshotId || ready) return;
    let cancelled = false;
    const id = readCurrentId();
    /*
     * The first visit opens an empty canvas, not a prefilled stack: a preselected demo stack would
     * read as a recommendation, and "unknown is not pass" applies to a build nobody has configured.
     * Templates remain an explicit choice on /templates.
     */
    const fresh = () =>
      createDraft(
        createBuild({
          catalogSnapshotId: snapshotId,
          pricebookId: defaultPricebookId,
        }),
      );
    (id ? builds.get(id) : Promise.reject(new Error('none')))
      .then((stored) => {
        if (cancelled || touched.current) return;
        activate(stored, stored.build.revision);
      })
      .catch(() => {
        if (cancelled || touched.current) return;
        activate(fresh(), null);
      })
      .finally(() => !cancelled && setReady(true));
    return () => {
      cancelled = true;
    };
  }, [activate, builds, snapshotId, ready, defaultPricebookId]);

  const persist = useCallback(
    (next: BuildDraft) => {
      const session = saveSession.current;
      if (!session) return;
      session.queue.push(next);
      if (session.conflict) {
        setSaveState({ ...session.error!, warning: session.warning });
        return;
      }
      setSaveState({ status: 'saving', warning: session.warning });
      if (session.running) return;
      session.running = true;
      session.error = null;
      // Each revision depends on the previous acknowledgement. Keep the queue
      // with the opened draft so late work cannot change another build's state.
      void (async () => {
        try {
          while (session.queue.length) {
            const pending = session.queue[0]!;
            const acknowledged = await builds.save(pending, session.revision);
            session.revision = acknowledged.build.revision;
            session.warning = acknowledged.cacheWarning;
            session.queue.shift();
            if (saveSession.current === session) writeCurrentId(pending.build.id);
          }
        } catch (e) {
          session.conflict = isDataError(e) && e.kind === 'conflict';
          session.error = {
            status: 'error',
            message: isDataError(e) ? e.message : 'Could not save this build.',
          };
        } finally {
          session.running = false;
          if (saveSession.current === session) {
            setSaveState({ ...(session.error ?? { status: 'saved' }), warning: session.warning });
          }
        }
      })();
    },
    [builds],
  );

  const apply = useCallback<BuilderApi['apply']>(
    (change, summary, changedKinds) => {
      const current = draftRef.current;
      if (!current) return;
      touched.current = true;
      const next = commit(current, change, summary, changedKinds);
      if (graph.data) {
        const before = buildContext(current.build, catalogById);
        const after = buildContext(next.build, catalogById);
        setLastChange({
          ...affectedByChange(graph.data, changedKinds, before, after),
          revision: next.build.revision,
          summary,
        });
      }
      // Persist outside a state updater: React may replay updaters in StrictMode.
      draftRef.current = next;
      setDraft(next);
      persist(next);
    },
    [catalogById, graph.data, persist],
  );

  const startNew = useCallback<BuilderApi['startNew']>(
    (template, name, options) => {
      // Claim the draft immediately so a slower initial load cannot replace it.
      touched.current = true;
      const request = ++navigation.current;
      const rebase = options?.rebase === true;
      void (async () => {
        /*
         * Resolve the snapshot first: a starter must only carry items this build will be locked to,
         * and the catalog query may still be loading when the click happens. The build is also
         * created with this deployment's configured pricebook rather than a fixture default.
         */
        const snapshot = catalog.data ?? (await catalogRepo.getSnapshot());
        if (request !== navigation.current) return;
        const catalogSnapshotId = snapshot.id;
        const base = createBuild({
          catalogSnapshotId,
          name,
          pricebookId: catalogRepo.defaultPricebookId,
        });
        /*
         * A starter is composed from the fixture catalog. Spreading it wholesale would also copy its
         * locks and selections, so a static deployment would receive a build pinned to a snapshot
         * and pricebook it does not publish, and no evaluator or estimator could analyse it.
         * Keep this deployment's locks, and keep only selections whose items actually exist here.
         *
         * That is only correct for a built-in starter. A user's own build is already pinned to the
         * snapshot and pricebook it was created against, and carrying it over unchanged is what
         * makes an import, a copy or a shared link reproduce the original: rebasing it would delete
         * the selections this deployment cannot resolve and swap out the build's artifact locks.
         */
        const byItemId = new Map(snapshot.items.map((i) => [i.id, i]));
        /*
         * Re-pin the version as well as the id. A starter selection carries the fixture catalog's
         * item version, so keeping it would leave the selection reading as drifted against the very
         * snapshot it was just rebased onto.
         */
        const selections = (template?.selections ?? []).flatMap((s) => {
          const item = byItemId.get(s.catalog_item_id);
          return item ? [{ ...s, catalog_item_version: item.version }] : [];
        });
        const kept = new Set(selections.map((s) => s.id));
        // Identity is always fresh; content and locks are the caller's choice of rebase or carry.
        const fresh: BuildSnapshot | null = template
          ? {
              ...template,
              id: base.id,
              revision: 1,
              created_at: base.created_at,
              updated_at: base.updated_at,
              lifecycle: 'draft',
              owner_ref: base.owner_ref,
              name: name ?? template.name,
            }
          : null;
        const build: BuildSnapshot = !fresh
          ? base
          : rebase
            ? {
                ...fresh,
                locks: base.locks,
                selections,
                links: (template!.links ?? []).filter(
                  (l) => kept.has(l.from_selection_id) && kept.has(l.to_selection_id),
                ),
              }
            : fresh;
        const next = createDraft(
          build,
          template ? `Created from "${template.name}"` : 'Created build',
        );
        touched.current = true;
        setLastChange(null);
        activate(next, null);
        setReady(true);
        void persist(next);
      })();
    },
    [activate, persist, catalogRepo, catalog.data],
  );

  const open = useCallback<BuilderApi['open']>(
    async (buildId) => {
      const request = ++navigation.current;
      const stored = await builds.get(buildId);
      if (request !== navigation.current) return;
      touched.current = true;
      setLastChange(null);
      activate(stored, stored.build.revision);
      writeCurrentId(buildId);
      setSaveState({ status: 'saved' });
    },
    [activate, builds],
  );

  const restore = useCallback<BuilderApi['restore']>(
    (revision) => {
      const old = draft?.revisions.find((r) => r.revision === revision);
      if (!old) return;
      apply(
        (b) => ({
          ...b,
          name: old.name,
          objectives: old.objectives,
          selections: old.selections,
          links: old.links,
          policy: old.policy,
        }),
        `Restored content of revision ${revision}`,
        [...new Set([...old.selections, ...(draft?.build.selections ?? [])].map((s) => s.kind))],
      );
    },
    [apply, draft],
  );

  const value = useMemo<BuilderApi>(
    () => ({ draft, ready, catalogById, lastChange, saveState, apply, startNew, open, restore }),
    [draft, ready, catalogById, lastChange, saveState, apply, startNew, open, restore],
  );
  return <BuilderContext.Provider value={value}>{children}</BuilderContext.Provider>;
}

export function useBuilder(): BuilderApi {
  const ctx = useContext(BuilderContext);
  if (!ctx) throw new Error('BuilderProvider missing');
  return ctx;
}
