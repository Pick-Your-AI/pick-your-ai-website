/*
 * TanStack Query hooks. Every key that depends on a build includes (build id, revision), so results
 * for another build or revision are never shown as current. Drafts can retain explicitly stale
 * placeholders. A shared preview starts without any evidence from the previous build.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { BuildSnapshot, CatalogItem, ComponentKind, EvaluationReport } from '../contracts';
import { newBuildId } from '../domain/build';
import { useData } from './data-context';

export function useCatalog() {
  const { catalog } = useData();
  const q = useQuery({
    queryKey: ['catalog', 'snapshot'],
    queryFn: () => catalog.getSnapshot(),
    staleTime: Infinity,
  });
  const byId = useMemo(
    () => new Map<string, CatalogItem>((q.data?.items ?? []).map((i) => [i.id, i])),
    [q.data],
  );
  return { ...q, byId };
}

export function useGraph() {
  const { catalog } = useData();
  return useQuery({
    queryKey: ['catalog', 'graph'],
    queryFn: () => catalog.getDependencyGraph(),
    staleTime: Infinity,
  });
}

export function useRuleset() {
  const { catalog } = useData();
  return useQuery({
    queryKey: ['catalog', 'ruleset'],
    queryFn: () => catalog.getRuleset(),
    staleTime: Infinity,
  });
}

/**
 * The ruleset a report was produced with. In http mode a build can be locked to another version than
 * the one this site is configured with, and the server's report follows the build's lock.
 */
export function useReportRuleset(report: EvaluationReport | undefined) {
  const { catalog } = useData();
  const site = useRuleset();
  const same =
    site.data?.id === report?.ruleset_id && site.data?.version === report?.ruleset_version;
  const named = useQuery({
    queryKey: ['catalog', 'ruleset', report?.ruleset_id, report?.ruleset_version],
    queryFn: () => catalog.getRuleset({ id: report!.ruleset_id, version: report!.ruleset_version }),
    enabled: Boolean(report) && !site.isPending && !same,
    staleTime: Infinity,
  });
  return same ? site : named;
}

export function usePricebook(id?: string) {
  const { pricing } = useData();
  return useQuery({
    queryKey: ['pricebook', id ?? 'default'],
    queryFn: () => pricing.getPricebook(id),
    staleTime: Infinity,
  });
}

const buildKey = (b: BuildSnapshot | null | undefined) =>
  [b?.id ?? 'none', b?.revision ?? 0] as const;

/** Cost → resources → evaluation for the exact build revision. */
export function useBuildAnalysis(
  build: BuildSnapshot | null | undefined,
  source: 'draft' | 'preview' = 'draft',
) {
  const data = useData();
  const enabled = Boolean(build);
  // A file and a link can describe different stacks with the same ID and revision.
  // Give each decoded preview its own cache key without changing the snapshot sent to providers.
  const key = useMemo(
    () => (source === 'preview' ? ['preview', newBuildId(), ...buildKey(build)] : buildKey(build)),
    [build, source],
  );
  const cache = source === 'preview' ? { gcTime: 0 } : { placeholderData: keepPreviousData };
  const cost = useQuery({
    queryKey: ['cost', ...key],
    queryFn: () => data.pricing.estimate(build!),
    enabled,
    ...cache,
    retry: 1,
  });
  const resources = useQuery({
    queryKey: ['resources', ...key],
    queryFn: () => data.resources.estimate(build!),
    enabled,
    ...cache,
    retry: 1,
  });
  const costReady =
    build && cost.data?.build_id === build.id && cost.data.build_revision === build.revision;
  const resourceEstimate =
    build &&
    resources.data?.status === 'available' &&
    resources.data.estimate.build_id === build.id &&
    resources.data.estimate.build_revision === build.revision
      ? resources.data.estimate
      : null;
  const evaluation = useQuery({
    queryKey: [
      'evaluation',
      ...key,
      costReady ? cost.data?.id : null,
      resourceEstimate?.id ?? null,
    ],
    queryFn: () =>
      data.compatibility.evaluate(build!, {
        costEstimate: costReady ? cost.data : null,
        resourceEstimate,
      }),
    enabled: enabled && !cost.isPending,
    ...cache,
    retry: 1,
  });
  const report = evaluation.data;
  const reportIsCurrent = Boolean(
    !evaluation.isPlaceholderData &&
    report &&
    build &&
    report.build_id === build.id &&
    report.build_revision === build.revision,
  );
  const costIsCurrent = Boolean(costReady);
  return {
    report,
    reportIsCurrent,
    evaluation,
    cost: cost.data,
    costIsCurrent,
    costQuery: cost,
    resources:
      build &&
      !resources.isPlaceholderData &&
      (resources.data?.status === 'unavailable' || resourceEstimate)
        ? resources.data
        : undefined,
    resourcesQuery: resources,
  };
}

export function useCompatibleOptions(
  build: BuildSnapshot | null | undefined,
  kind: ComponentKind,
  role = 'primary',
) {
  const { compatibility } = useData();
  return useQuery({
    queryKey: ['options', ...buildKey(build), kind, role],
    queryFn: () => compatibility.compatibleOptions(build!, kind, role),
    enabled: Boolean(build),
    placeholderData: keepPreviousData,
  });
}
