/*
 * Per-candidate compatibility, keyed for catalog UIs.
 *
 * `compatibleOptions(build, kind)` answers "what would happen to the current build if this catalog
 * item were the selection for this kind" — exactly what a component card or catalog row needs.
 * Verdicts are the contract's three-valued `compatible | incompatible | unknown`; unknown is never
 * treated as compatible. The failing rule ids are kept so a card can say *why*, not just that.
 */
import { useQueries } from '@tanstack/react-query';
import { kindDef, type BuildSnapshot, type CatalogItem, type ComponentKind } from '../contracts';
import { nextRole } from '../domain/build';
import type { CompatibleOption } from '../data/types';
import { useData } from '../app/data-context';

export type CompatOption = CompatibleOption;
export type VerdictMap = ReadonlyMap<string, CompatOption>;

// An item ID can survive a catalog update. Its previous verdict cannot.
const verdictKey = (kind: ComponentKind, id: string, version: string) =>
  JSON.stringify([kind, id, version]);

/** Independent kind queries retain successful verdicts while failed kinds can retry. */
export function useCompatByKind(
  build: BuildSnapshot | null | undefined,
  kinds: ComponentKind[],
  options: { role?: string; additional?: boolean } = {},
) {
  const { compatibility } = useData();
  const unique = [...new Set(kinds)];
  const roles = unique.map(
    (kind) =>
      options.role ??
      (build && options.additional && kindDef(kind).cardinality === 'many'
        ? nextRole(build, kind)
        : 'primary'),
  );
  const queries = useQueries({
    queries: unique.map((kind, index) => ({
      queryKey: ['compat-kind', build?.id ?? 'none', build?.revision ?? 0, kind, roles[index]],
      queryFn: () => compatibility.compatibleOptions(build!, kind, roles[index]),
      enabled: Boolean(build),
    })),
  });
  const map = new Map<string, CompatOption>();
  queries.forEach((query, index) => {
    for (const option of query.data ?? []) {
      map.set(
        verdictKey(unique[index]!, option.catalog_item_id, option.catalog_item_version),
        option,
      );
    }
  });
  const failed = queries.filter((query) => query.isError);
  return {
    data: map as VerdictMap,
    isSuccess: queries.length > 0 && queries.every((query) => query.isSuccess),
    isError: failed.length > 0,
    error: failed[0]?.error ?? null,
    refetch: () => Promise.all(failed.map((query) => query.refetch())),
  };
}

const evaluated = (map: VerdictMap | undefined, item: CatalogItem) =>
  map?.get(verdictKey(item.kind, item.id, item.version));

/** Unknown until the displayed version has been evaluated. */
export function verdictFor(map: VerdictMap | undefined, item: CatalogItem) {
  return evaluated(map, item)?.verdict ?? 'unknown';
}

/** The ids of the rules that choosing this version breaks; empty unless it is incompatible. */
export function brokenRules(map: VerdictMap | undefined, item: CatalogItem): readonly string[] {
  const option = evaluated(map, item);
  return option?.verdict === 'incompatible' ? option.rule_ids : [];
}

/** Match a candidate within a single kind's options. */
export function optionFor(options: readonly CompatOption[] | undefined, item: CatalogItem) {
  return options?.find(
    (option) => option.catalog_item_id === item.id && option.catalog_item_version === item.version,
  );
}
