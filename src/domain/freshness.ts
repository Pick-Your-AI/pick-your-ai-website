/* Evidence dates are descriptive, never an expiry policy. Research #41 adopts no TTL:
 * version-pinned facts do not expire; current-state facts retain their access dates.
 */
import type {
  BuildSnapshot,
  CatalogItem,
  CatalogSnapshot,
  DependencyGraph,
  Ruleset,
} from '../contracts';
import { compareDateTimes } from './date-time';

export type EvidenceDate = { checkedAt: string; basis: 'source_check' | 'item_update' | 'capture' };

export function freshness(timestamp: string): EvidenceDate {
  return { checkedAt: timestamp, basis: 'capture' };
}

export function itemFreshness(item: CatalogItem): EvidenceDate {
  const latest = item.provenance
    .map((p) => p.checked_at)
    .sort(compareDateTimes)
    .at(-1);
  return { checkedAt: latest ?? item.updated_at, basis: latest ? 'source_check' : 'item_update' };
}

export function evidenceDateLabel(date: EvidenceDate): string {
  const label =
    date.basis === 'source_check'
      ? 'Latest recorded source check'
      : date.basis === 'item_update'
        ? 'Item updated'
        : 'Catalog captured';
  return `${label}: ${date.checkedAt.slice(0, 10)}`;
}

export interface BuildStaleness {
  snapshotMismatch: boolean;
  /** Selections whose pinned catalog item is missing or has a different version. */
  driftedSelectionIds: string[];
  missingSelectionIds: string[];
  /** Locked ruleset/graph that differ from the ones this site evaluates with, as readable notes. */
  lockMismatches: string[];
  catalog: EvidenceDate;
}

export interface SiteArtifacts {
  ruleset?: Pick<Ruleset, 'id' | 'version'>;
  graph?: Pick<DependencyGraph, 'id' | 'revision'>;
}

export function buildStaleness(
  build: BuildSnapshot,
  snapshot: CatalogSnapshot,
  site: SiteArtifacts = {},
): BuildStaleness {
  const byId = new Map(snapshot.items.map((i) => [i.id, i]));
  const drifted: string[] = [];
  const missing: string[] = [];
  for (const s of build.selections) {
    const item = byId.get(s.catalog_item_id);
    if (!item) missing.push(s.id);
    else if (item.version !== s.catalog_item_version) drifted.push(s.id);
  }
  const { locks } = build;
  const lockMismatches: string[] = [];
  if (
    site.ruleset &&
    (locks.ruleset_id !== site.ruleset.id || locks.ruleset_version !== site.ruleset.version)
  ) {
    lockMismatches.push(
      `ruleset ${locks.ruleset_id}@${locks.ruleset_version} (this site uses ${site.ruleset.id}@${site.ruleset.version})`,
    );
  }
  if (
    site.graph &&
    (locks.dependency_graph_id !== site.graph.id ||
      locks.dependency_graph_revision !== site.graph.revision)
  ) {
    lockMismatches.push(
      `dependency graph ${locks.dependency_graph_id} r${locks.dependency_graph_revision} (this site uses ${site.graph.id} r${site.graph.revision})`,
    );
  }
  return {
    snapshotMismatch: build.locks.catalog_snapshot_id !== snapshot.id,
    driftedSelectionIds: drifted,
    missingSelectionIds: missing,
    lockMismatches,
    catalog: freshness(snapshot.captured_at),
  };
}
