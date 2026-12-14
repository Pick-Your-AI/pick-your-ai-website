import type {
  BuildSnapshot,
  ComponentKind,
  EvaluationReport,
  Expression,
  Ruleset,
} from '../../contracts';

/** Provisional presentation inference: only conjunctions of primary selection-presence checks.
 * Never infer from rule names, messages, affected kinds alone, or arbitrary predicates.
 */
function requiredKinds(expression: Expression): ComponentKind[] | undefined {
  if (expression.op === 'all') {
    const parts = expression.args.map(requiredKinds);
    return parts.length && parts.every((part) => part !== undefined)
      ? parts.flatMap((part) => part!)
      : undefined;
  }
  if (expression.op !== 'exists' || !('ref' in expression.value)) return undefined;
  const ref = expression.value.ref;
  return !ref.selection_id &&
    ref.scope === 'selection' &&
    ref.role === 'primary' &&
    ref.pointer === '/id' &&
    ref.kind
    ? [ref.kind]
    : undefined;
}

/** True only when the report was produced for exactly this build revision, graph, catalog and ruleset. */
function reportIsCurrent(
  build: BuildSnapshot | undefined,
  report: EvaluationReport | undefined,
  ruleset: Ruleset | undefined,
): build is BuildSnapshot {
  return Boolean(
    build &&
    report &&
    ruleset &&
    report.build_id === build.id &&
    report.build_revision === build.revision &&
    report.dependency_graph_id === build.locks.dependency_graph_id &&
    report.dependency_graph_revision === build.locks.dependency_graph_revision &&
    report.catalog_snapshot_id === build.locks.catalog_snapshot_id &&
    report.ruleset_id === ruleset.id &&
    report.ruleset_version === ruleset.version &&
    build.locks.ruleset_id === ruleset.id &&
    build.locks.ruleset_version === ruleset.version,
  );
}

/**
 * Kinds that a failing presence rule needs and that the user already picked but switched off.
 * A registry-optional kind such as the knowledge base never enters `coverage().disabled`, yet an
 * active conditional rule (a RAG pipeline needs a knowledge base) can still require it. Choosing
 * the same part again keeps `enabled: false`, so guidance must say to re-enable the existing row.
 */
export function disabledPresenceKinds(
  build: BuildSnapshot | undefined,
  report: EvaluationReport | undefined,
  ruleset: Ruleset | undefined,
): ComponentKind[] {
  if (!reportIsCurrent(build, report, ruleset) || !report || !ruleset) return [];
  const kinds: ComponentKind[] = [];
  for (const finding of report.findings) {
    if (finding.outcome !== 'fail') continue;
    const rule = ruleset.rules.find((candidate) => candidate.id === finding.rule_id);
    for (const kind of (rule && requiredKinds(rule.assert)) ?? []) {
      const enabled = build.selections.some(
        (s) => s.kind === kind && s.role === 'primary' && s.enabled,
      );
      const off = build.selections.some(
        (s) => s.kind === kind && s.role === 'primary' && !s.enabled,
      );
      if (!enabled && off && !kinds.includes(kind)) kinds.push(kind);
    }
  }
  return kinds;
}

/** Required kinds the user must switch back on: the coverage ones first, then presence-rule ones. */
export function reEnableKinds(
  coverageDisabled: readonly ComponentKind[],
  build: BuildSnapshot | undefined,
  report: EvaluationReport | undefined,
  ruleset: Ruleset | undefined,
): ComponentKind[] {
  return [...new Set([...coverageDisabled, ...disabledPresenceKinds(build, report, ruleset)])];
}

export function incompleteBuild(
  build: BuildSnapshot | undefined,
  report: EvaluationReport | undefined,
  ruleset: Ruleset | undefined,
) {
  if (!reportIsCurrent(build, report, ruleset) || !report || !ruleset) return undefined;
  const failures = report.findings.filter((finding) => finding.outcome === 'fail');
  if (!failures.length || failures.length !== report.summary.failed) return undefined;
  const selected = new Set(
    build.selections.filter((s) => s.enabled && s.role === 'primary').map((s) => s.kind),
  );
  for (const finding of failures) {
    const rule = ruleset.rules.find((candidate) => candidate.id === finding.rule_id);
    const kinds = rule && requiredKinds(rule.assert);
    if (
      !rule ||
      !kinds ||
      kinds.some(
        (kind) =>
          build.selections.filter((s) => s.enabled && s.role === 'primary' && s.kind === kind)
            .length > 1,
      ) ||
      !kinds.some((kind) => !selected.has(kind)) ||
      !kinds.every((kind) => rule.affected_kinds.includes(kind))
    )
      return undefined;
  }
  /*
   * Only the rule ids leave this function. The verdict names no count (the "Required" row owns
   * it, from coverage()), so returning a chosen/total pair here would only invite a second,
   * differently-sourced number back onto the page.
   */
  return { ruleIds: new Set(failures.map((finding) => finding.rule_id)) };
}
export type IncompleteBuild = ReturnType<typeof incompleteBuild>;
