import { formatMoney } from '../../lib/item-cost';
export { formatMoney, costShort, type CostShort } from '../../lib/item-cost';
import type { ComponentKind, CostEstimate, EvaluationReport } from '../../contracts';
import { KIND_LABELS, withArticle } from '../../contracts';
import type { Coverage } from '../../domain/activation';
import type { Outcome } from '../../components/status';
import { worstOutcome } from '../../components/status';

export type Finding = EvaluationReport['findings'][number];

/** Findings that need attention (fail or unknown), lettered A, B, C… in report order. */
export function flaggedFindings(
  report: EvaluationReport | undefined,
): (Finding & { letter: string })[] {
  if (!report) return [];
  return report.findings
    .filter((f) => f.outcome === 'fail' || f.outcome === 'unknown')
    .sort((a, b) => (a.outcome === b.outcome ? 0 : a.outcome === 'fail' ? -1 : 1))
    .map((f, i) => ({ ...f, letter: letterFor(i) }));
}

function letterFor(i: number): string {
  let s = '';
  let n = i;
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}

export function findingsForSelection(
  report: EvaluationReport | undefined,
  selectionId: string,
): Finding[] {
  return report?.findings.filter((f) => f.selection_ids.includes(selectionId)) ?? [];
}

export function selectionOutcome(
  report: EvaluationReport | undefined,
  selectionId: string,
  presenceRuleIds?: ReadonlySet<string>,
): Outcome | null {
  const applicable = findingsForSelection(report, selectionId).filter(
    (f) => f.outcome !== 'skipped' && !presenceRuleIds?.has(f.rule_id),
  );
  const outcome = worstOutcome(applicable.map((f) => f.outcome));
  return presenceRuleIds?.size && outcome !== 'fail' ? 'unknown' : outcome;
}

export function overall(report: EvaluationReport | undefined): Outcome | null {
  if (!report) return null;
  if (report.summary.failed) return 'fail';
  if (report.summary.unknown) return 'unknown';
  if (report.summary.passed) return 'pass';
  return 'skipped';
}

export function costHeadline(cost: CostEstimate | undefined): { text: string; detail: string } {
  if (!cost) return { text: 'Unknown', detail: 'No estimate yet.' };
  const total = formatMoney(cost.total.amount, cost.currency);
  if (cost.coverage === 'complete' && cost.line_items.length === 0) {
    return {
      text: 'No metered costs',
      detail: 'No selected component has a usage-priced rate yet.',
    };
  }
  if (cost.coverage === 'complete') {
    return {
      text: `${total} / ${cost.period_days} days`,
      detail: 'Synthetic estimate with complete coverage — not a quote.',
    };
  }
  if (cost.coverage === 'partial') {
    return {
      text: `≥ ${total} + unpriced`,
      detail: `${cost.unpriced_selection_ids.length} component(s) could not be priced, so the total is a lower bound.`,
    };
  }
  return { text: 'Unknown', detail: 'Nothing billable could be priced.' };
}

export function nextAction(
  coverage: Coverage,
  report: EvaluationReport | undefined,
  cost: CostEstimate | undefined,
  /**
   * Required kinds whose primary selection exists but is switched off. They appear in
   * `coverage.missing`, yet the catalog cannot fix them, so they are handled before it.
   */
  disabledKinds: ComponentKind[] = [],
  /**
   * Where the switched-off row's toggle is. Only the builder sits next to the parts table; the
   * catalog rail and read-only views such as summary and `/shared` have no row toggle, so they
   * name the builder or the import step instead.
   */
  reEnableWhere = 'in the parts table',
): string {
  const missing = coverage.missing[0];
  /*
   * Two things this order must get right, in this order.
   *
   * A switched-off kind comes first. `primarySelection` filters on `enabled`, so a component the
   * user turned off reads as missing while its row still exists; a catalog visit cannot fix it,
   * because reselecting runs through `addOrReplace` and keeps `enabled: false`. Name the row's own
   * toggle, which is the control that exists.
   *
   * Then the workload, by kind rather than by selection count: a build with only a deployment mode
   * chosen has selections but no workload, and used to fall through and name a different kind than
   * the masthead's primary button. Say the action, not the tier code: "T0" identifies a contract
   * layer, not something to do.
   */
  if (disabledKinds.length)
    return `Re-enable ${withArticle(KIND_LABELS[disabledKinds[0] as ComponentKind])} ${reEnableWhere} — it is turned off, so this build does not count it.`;
  if (coverage.missing.includes('workload')) return 'Choose the workload you want to support.';
  if (missing)
    return `Choose ${withArticle(KIND_LABELS[missing as ComponentKind])} — it is needed for this deployment mode.`;
  if (coverage.dependsOnMode.length)
    return 'Choose a deployment mode so the builder knows which infrastructure is needed.';
  if (!report) return 'Compatibility results for this build are not available yet.';
  const fail = report?.findings.find((f) => f.outcome === 'fail');
  if (fail) return `Resolve the failing check: ${fail.message} ${fail.remediation}`.trim();
  const unknown = report?.findings.find((f) => f.outcome === 'unknown');
  if (unknown) return `Review what is unknown: ${unknown.message}`;
  if (cost && cost.coverage !== 'complete')
    return 'Pricing is incomplete — review unpriced components in the cost breakdown.';
  return 'All configured checks pass for this revision. Review the summary, then save or share it.';
}

export type PrimaryAction =
  { kind: 're-enable'; label: string } | { kind: 'choose'; label: string; path: string };

/**
 * The builder masthead's one filled button, or none once the build can export (Export then takes
 * the primary style). Same order as `nextAction()`: a switched-off required part first, then the
 * first missing kind. With neither, the export problem is something else (the contract's
 * two-selection floor, or a snapshot that fails validation), so the button opens the bare catalog.
 */
export function primaryAction({
  exportProblem,
  reEnableLabel,
  firstMissingLabel,
  firstMissingPath,
  selectedCount,
}: {
  exportProblem: string | null;
  reEnableLabel: string | undefined;
  firstMissingLabel: string | undefined;
  firstMissingPath: string | undefined;
  selectedCount: number;
}): PrimaryAction | null {
  if (!exportProblem) return null;
  if (reEnableLabel) return { kind: 're-enable', label: reEnableLabel };
  return {
    kind: 'choose',
    label: firstMissingLabel ?? (selectedCount ? 'Choose another part' : 'Choose your first part'),
    path: firstMissingPath ?? '/catalog',
  };
}
