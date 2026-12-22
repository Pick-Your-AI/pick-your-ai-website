import { formatMoney } from '../../lib/item-cost';
export { formatMoney, costShort, type CostShort } from '../../lib/item-cost';
import type {
  BuildSnapshot,
  CatalogItem,
  ComponentKind,
  CostEstimate,
  EvaluationReport,
  Ruleset,
} from '../../contracts';
import { KINDS, KIND_LABELS, labelInSentence, withArticle } from '../../contracts';
import type { Coverage } from '../../domain/activation';
import { buildContext, kindNeed, primarySelection } from '../../domain/activation';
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

/**
 * Kinds this deployment mode needs whose enabled primary pick no applicable rule examined. The
 * published ruleset reads hosting, accelerator and engine picks only in self-hosted mode, so in
 * hybrid and managed mode every rule about them is "not applicable" and a report with no failure
 * says nothing about them. Callers must not present such a report as a pass.
 */
export function uncheckedKinds(
  build: BuildSnapshot,
  catalog: ReadonlyMap<string, CatalogItem>,
  report: EvaluationReport | undefined,
  ruleset: Ruleset | undefined,
): ComponentKind[] {
  if (!report || !ruleset) return [];
  const { mode } = buildContext(build, catalog);
  const applied = new Set(
    report.findings.filter((f) => f.outcome !== 'skipped').map((f) => f.rule_id),
  );
  return KINDS.filter(
    ({ kind, activation }) =>
      (activation === 'self_hosted' || activation === 'non_api') &&
      kindNeed(kind, mode) === 'needed' &&
      primarySelection(build, kind) &&
      !ruleset.rules.some((rule) => applied.has(rule.id) && rule.affected_kinds.includes(kind)),
  ).map(({ kind }) => kind);
}

/** "the hosting platform, accelerator or inference engine", for a sentence about unchecked picks. */
export function uncheckedList(kinds: readonly ComponentKind[]): string {
  return `the ${new Intl.ListFormat('en', { type: 'disjunction' }).format(
    kinds.map((kind) => labelInSentence(KIND_LABELS[kind])),
  )}`;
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
  /** From `uncheckedKinds()`: picks no applicable rule examined in this deployment mode. */
  unchecked: readonly ComponentKind[] = [],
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
  if (unchecked.length)
    return `No published rule checks ${uncheckedList(unchecked)} in this deployment mode, so this revision is not a compatibility pass.`;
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

/** Kinds each evaluator metric reads (src/domain/evaluator.ts). */
const METRIC_KINDS: Record<string, string[]> = {
  'context.total_requested_tokens': ['context_policy'],
  'compute.total_selected_vram_gb': ['accelerator'],
  'compute.min_selected_device_vram_gb': ['accelerator'],
  'tools.mutating_count': ['tool'],
};

/**
 * The kinds a rule's expressions actually read: every `ref.kind`, plus the kinds behind each
 * metric. A rule reading an unmapped (external estimate) metric keeps only those named kinds.
 */
export function operandKinds(rule: {
  affected_kinds: readonly string[];
  applies_when?: unknown;
  assert?: unknown;
}): string[] {
  const out = new Set<string>();
  let fallback = false;
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object') return;
    const n = node as Record<string, unknown>;
    const ref = n.ref as { kind?: unknown } | undefined;
    if (ref && typeof ref.kind === 'string') out.add(ref.kind);
    if (typeof n.metric === 'string') {
      const kinds = METRIC_KINDS[n.metric];
      if (kinds) kinds.forEach((k) => out.add(k));
      else fallback = true;
    }
    Object.values(n).forEach(walk);
  };
  walk(rule.applies_when);
  walk(rule.assert);
  // An unmapped metric is an external estimate no selection can satisfy: keep only the kinds the
  // expressions name, never the broader affected_kinds fallback.
  if (fallback) return [...out];
  if (!out.size) rule.affected_kinds.forEach((k) => out.add(k));
  return [...out];
}

/**
 * Design phase 4: for each rule, the labels of the kinds its expressions read (`operandKinds()`)
 * that have no enabled primary selection yet. An `unknown` finding uses this as its "waiting on" kicker; it is derived from the
 * ruleset and the build, never typed.
 */
export function waitingOnByRule(
  rules:
    | readonly {
        id: string;
        affected_kinds: readonly string[];
        applies_when?: unknown;
        assert?: unknown;
      }[]
    | undefined,
  chosenKinds: ReadonlySet<string>,
  /**
   * Whether a kind is an input this build can still be waiting on; the builder passes "required
   * in the current mode", so optional kinds are never named as the cause.
   */
  isRequired: (kind: string) => boolean = () => true,
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const rule of rules ?? []) {
    const missing = operandKinds(rule).filter((k) => !chosenKinds.has(k) && isRequired(k));
    if (missing.length) out[rule.id] = missing.map((k) => KIND_LABELS[k as ComponentKind] ?? k);
  }
  return out;
}
