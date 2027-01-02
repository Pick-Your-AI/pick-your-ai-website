/*
 * System builder.
 *
 * Follows the PCPartPicker builder pattern in docs/research/pcpartpicker-ux-notes.md §3: a fixed,
 * ordered row per component slot with a "Choose …" empty state, a toolbar above the table, a status
 * strip carrying the worst outcome plus live estimates, a running total under the table, lettered
 * findings with a severity word, and an explicit "what was not checked" note.
 *
 * Rows are contract component *kinds* grouped by tier, because a tier holds several decisions
 * (T1 has a model and its provider). Only required kinds get an empty row; optional kinds are
 * reachable from their group header, so the table stays as short as the build actually is.
 */
import '../../styles/dense.css';
import { useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Link, useNavigate } from 'react-router';
import type { BuildSnapshot, CatalogItem, ComponentKind, Tier } from '../../contracts';
import { KIND_LABELS, kindDef, kindsInTier, labelInSentence } from '../../contracts';
import type { BuildContext } from '../../domain/activation';
import { KIND_NEED_LABEL, buildContext, coverage, kindNeed } from '../../domain/activation';
import {
  removeSelection,
  rename,
  setEnabled,
  updateObjectives,
  updateSettings,
} from '../../domain/build';
import { canExport, encodeShareFragment, exportBuild, exportFileName } from '../../domain/share';
import { useBuilder } from '../../app/builder-context';
import { useData } from '../../app/data-context';
import {
  useBuildAnalysis,
  useCatalog,
  usePricebook,
  useReportRuleset,
  useRuleset,
} from '../../app/queries';
import { ErrorState, Loading, Modal, useToast } from '../../components/feedback';
import { Icon } from '../../components/icon';
import { Findings, Money, NotEvaluated, PartsHead, StatusStrip } from '../../components/parts';
import {
  flaggedFindings,
  costHeadline,
  coverageGap,
  gapNote,
  nextAction,
  primaryAction,
  waitingOnByRule,
} from './analysis';
import { evidenceLine } from './evidence';
import { incompleteBuild, reEnableKinds } from './incomplete';
import { itemPrice } from '../../lib/item-cost';
import { kindPath, rowSubtitle } from '../../lib/catalog-view';
import { settingsFields } from '../../lib/schema-fields';
import { LAYERS, itemLogo, layerOf } from '../../lib/layers';
import { download } from './BuildToolbar';
import { ObjectivesForm } from './ObjectivesForm';
import { SettingsForm } from './SettingsForm';
import { BuilderLoading, BUILDER_DESCRIPTION } from './BuilderLoading';
import { FirstRunPanel, LayerRail } from './FirstRunPanel';

function GroupRow({
  tier,
  ctx,
  build,
  onAdd,
}: {
  tier: Tier;
  ctx: BuildContext;
  build: BuildSnapshot;
  onAdd: () => void;
}) {
  const layer = layerOf(tier);
  const kinds = kindsInTier(tier).map((k) => k.kind);
  const required = kinds.filter((k) => kindNeed(k, ctx.mode) === 'needed');
  const done = required.filter((k) =>
    build.selections.some((s) => s.enabled && s.kind === k),
  ).length;
  const optional = kinds.filter((k) => kindNeed(k, ctx.mode) !== 'needed');
  const optionalDone = optional.filter((k) =>
    build.selections.some((s) => s.enabled && s.kind === k),
  ).length;
  const status = required.length
    ? `Required ${done}/${required.length}`
    : optional.length
      ? `Optional ${optionalDone}/${optional.length}`
      : KIND_NEED_LABEL.not_needed;
  const anySelected = kinds.some((k) => build.selections.some((s) => s.enabled && s.kind === k));
  return (
    <tr className="pt-group">
      <th colSpan={6} scope="colgroup">
        <div className="pt-group-inner">
          <span className={anySelected ? 'pt-tier on' : 'pt-tier'}>{tier}</span>
          <strong>{layer.name}</strong>
          <span className="grow" />
          <span className="pt-skip">{status}</span>
          <button type="button" className="pbtn" onClick={onAdd}>
            <Icon name="plus" /> Add component
          </button>
        </div>
      </th>
    </tr>
  );
}

function ComponentRow({
  kind,
  selectionId,
  item,
  price,
  enabled,
  addAnother,
  onConfigure,
  onToggleEnabled,
  onRemove,
  configured,
}: {
  kind: ComponentKind;
  selectionId: string;
  item: CatalogItem | undefined;
  price: ReturnType<typeof itemPrice> | undefined;
  /** A disabled selection is still part of the saved build: it must stay visible and manageable. */
  enabled: boolean;
  /** True on the last row of a `cardinality: many` kind, which may take another selection. */
  addAnother: boolean;
  onConfigure: () => void;
  onToggleEnabled: () => void;
  onRemove: () => void;
  /** Design phase 6: what this selection actually configures, shown instead of the catalog max. */
  configured?: string;
}) {
  const evidence = item ? evidenceLine(item) : undefined;
  const logo = item ? itemLogo(item) : undefined;
  const name = item?.name ?? KIND_LABELS[kind];
  return (
    <tr data-kind={kind} className={enabled ? undefined : 'is-disabled'}>
      <th scope="row" data-label="Component">
        <span className="pt-name">
          <span className="dim" style={{ fontSize: 11 }}>
            {KIND_LABELS[kind]}
          </span>
        </span>
      </th>
      <td data-label="Selection">
        <div className="pt-name">
          {logo ? (
            <span className={`component-logo ${logo.color}`} aria-hidden="true">
              {logo.text}
            </span>
          ) : null}
          {item ? (
            <span>
              <Link to={`${kindPath(kind)}/${item.id.replace(/\./g, '~')}`}>{item.name}</Link>
              {configured ? (
                <span className="pt-sub" data-testid="configured-tokens">
                  {configured}
                </span>
              ) : rowSubtitle(item) ? (
                <span className="pt-sub">{rowSubtitle(item)}</span>
              ) : null}
              {enabled ? null : (
                <span className="pchip pchip-unknown">Disabled — excluded from checks</span>
              )}
              {addAnother ? (
                <Link className="pt-sub" to={`${kindPath(kind)}?add=1`}>
                  <Icon name="plus" /> Add another {labelInSentence(KIND_LABELS[kind])}
                </Link>
              ) : null}
            </span>
          ) : (
            <span className="dim">{selectionId}</span>
          )}
        </div>
      </td>
      <td data-label="Cost basis">
        {item ? (
          <span className={item.billing_class === 'unknown' ? 'pchip pchip-unknown' : 'pchip'}>
            {item.billing_class}
          </span>
        ) : (
          <span className="dim">—</span>
        )}
      </td>
      <td data-label="Evidence">
        {evidence ? (
          <span className="pchip" title={evidence.detail}>
            {evidence.label}
          </span>
        ) : (
          <span className="dim">—</span>
        )}
      </td>
      <td className="num" data-label="Est. cost">
        <CostCell price={price} excluded={!enabled} />
      </td>
      <td data-label="Actions">
        <div className="pt-actions">
          <Link
            className="pbtn pbtn-icon"
            to={`${kindPath(kind)}?replace=${encodeURIComponent(selectionId)}`}
            aria-label={`Change ${KIND_LABELS[kind]}`}
            title="Choose a different component"
          >
            <Icon name="arrow-right" />
          </Link>
          {settingsFields(kind).length ? (
            <button
              type="button"
              className="pbtn pbtn-icon"
              aria-label={`Configure ${name}`}
              onClick={onConfigure}
            >
              <Icon name="wand" />
            </button>
          ) : null}
          <button
            type="button"
            className="pbtn pbtn-icon"
            aria-label={`${enabled ? 'Disable' : 'Enable'} ${name}`}
            title={
              enabled
                ? 'Keep the component but exclude it from checks and cost'
                : 'Include this component in checks and cost again'
            }
            onClick={onToggleEnabled}
          >
            <Icon name={enabled ? 'x-circle' : 'check'} />
          </button>
          <button
            type="button"
            className="pbtn pbtn-icon"
            aria-label={`Remove ${name} from the stack`}
            onClick={onRemove}
          >
            <Icon name="x" />
          </button>
        </div>
      </td>
    </tr>
  );
}

/**
 * Price cell.
 *
 * `Included` is a word, not "$0": a zero would read as a measured charge. An unverified free item
 * that the build policy does not admit is `Unknown`, not `Included`. A component whose meters were
 * only partly priced is marked as a lower bound so a partial charge is never read as the full
 * monthly price.
 */
function CostCell({
  price,
  excluded,
}: {
  price: ReturnType<typeof itemPrice> | undefined;
  excluded: boolean;
}) {
  if (excluded)
    return (
      <span className="dim" title="Disabled selections are excluded from the estimate">
        Excluded
      </span>
    );
  if (!price) return <span className="dim">—</span>;
  if (price.amount === null)
    return (
      <span className="pchip pchip-unknown" title={price.note}>
        Unknown
      </span>
    );
  if (price.included)
    return (
      <span className={price.label.endsWith('*') ? 'pchip' : 'dim'} title={price.note}>
        {price.label}
      </span>
    );
  if (price.partial)
    return (
      <span className="pchip pchip-unknown" title={price.note}>
        <Money amount={price.amount} currency={price.currency} approximate /> partial
      </span>
    );
  return <Money amount={price.amount} currency={price.currency} />;
}

/** Context policy settings as the tokens they configure ("4,096 context · 512 reserved"). */
function configuredTokens(settings: unknown): string | undefined {
  const st = (settings ?? {}) as Record<string, unknown>;
  const ctx = st.requested_context_tokens;
  if (typeof ctx !== 'number') return undefined;
  const out = st.reserved_output_tokens;
  return `${ctx.toLocaleString('en-US')} context tokens${
    typeof out === 'number' ? ` · ${out.toLocaleString('en-US')} reserved for output` : ''
  }`;
}

function EmptyRow({ kind, onChoose }: { kind: ComponentKind; onChoose: () => void }) {
  return (
    <tr data-kind={kind}>
      <th scope="row" data-label="Component">
        <span className="dim" style={{ fontSize: 11 }}>
          {KIND_LABELS[kind]}
        </span>
      </th>
      {/*
        The table has six columns: the row header, then selection, cost basis, evidence, estimated
        cost and actions. An unchosen row has nothing to say in the middle four, so this cell spans
        them (colSpan 4) and the Actions cell follows with the Required marker.
      */}
      <td colSpan={4} data-label="Selection">
        <button type="button" className="pt-choose" onClick={onChoose}>
          <Icon name="plus" /> Choose {labelInSentence(KIND_LABELS[kind])}
        </button>
      </td>
      <td data-label="Actions">
        <span className="pt-skip">Required</span>
      </td>
    </tr>
  );
}

export default function BuilderPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { draft, ready, apply, startNew, restore, saveState, lastChange } = useBuilder();
  const { mode } = useData();
  const catalog = useCatalog();
  const pricebook = usePricebook(draft?.build.locks.pricebook_id);
  const ruleset = useRuleset();
  const build = draft?.build;
  const analysis = useBuildAnalysis(build);
  const reportRuleset = useReportRuleset(analysis.reportIsCurrent ? analysis.report : undefined);

  const [name, setName] = useState<string | null>(null);
  const [configure, setConfigure] = useState<string | null>(null);
  const [jsonOpen, setJsonOpen] = useState(false);
  const [objectivesMounted, setObjectivesMounted] = useState(false);
  const registerRef = useRef<HTMLDetailsElement>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const objectivesRef = useRef<HTMLDivElement>(null);

  const byId = catalog.byId;
  const ctx = useMemo(() => (build ? buildContext(build, byId) : undefined), [build, byId]);
  const cov = useMemo(() => (build && ctx ? coverage(build, ctx) : undefined), [build, ctx]);

  const jsonPreview = useMemo(() => {
    if (!jsonOpen || !build) return '';
    try {
      return JSON.stringify(exportBuild(build, mode), null, 2);
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }, [jsonOpen, build, mode]);

  if (catalog.isError)
    return (
      <div className="app-page parts-page">
        <div className="container">
          <ErrorState error={catalog.error} onRetry={() => void catalog.refetch()} />
        </div>
      </div>
    );
  if (!ready || !build || !catalog.data || !ctx || !cov) return <BuilderLoading />;

  const report = analysis.reportIsCurrent ? analysis.report : undefined;
  const failed = report?.summary.failed ?? 0;
  const unknown = report?.summary.unknown ?? 0;
  const flagged = flaggedFindings(report);
  const total = analysis.costIsCurrent ? analysis.cost : undefined;
  const headline = costHeadline(total);
  const selectedCount = build.selections.filter((s) => s.enabled).length;
  const requiredDone = cov.needed.length - cov.missing.length;
  /*
   * Why the export is unavailable, if it is. `canExport` is the single source of truth: it encodes
   * the contract's two-selection floor, so the masthead and the button handler cannot disagree.
   */
  const canExportProblem = canExport(build);
  /* The first required kind still unchosen, in tier order — what the primary button should open. */
  // A kind that is switched off counts as missing, but no catalog visit fixes it — see `Coverage`.
  const firstMissing = cov.missing.find((kind) => !cov.disabled.includes(kind));
  const firstMissingPath = firstMissing ? kindPath(firstMissing) : undefined;
  const firstMissingLabel = firstMissing
    ? `Choose ${labelInSentence(KIND_LABELS[firstMissing])}`
    : undefined;
  /*
   * A required kind that is switched off cannot be fixed from the catalog (see `Coverage`), and
   * `nextAction()` names it first. The primary action and the NEXT row's button follow the same
   * order and turn that selection back on, so the sentence and the buttons never point at
   * different things, and a disabled-only build is not sent to a bare picker.
   */
  const offKinds = reEnableKinds(cov.disabled, build, report, ruleset.data);
  const firstDisabledKind = offKinds[0];
  const firstDisabled = firstDisabledKind
    ? build.selections.find(
        (s) => s.kind === firstDisabledKind && s.role === 'primary' && !s.enabled,
      )
    : undefined;
  const reEnableLabel = firstDisabledKind
    ? `Re-enable ${labelInSentence(KIND_LABELS[firstDisabledKind])}`
    : undefined;
  const primary = primaryAction({
    exportProblem: canExportProblem,
    reEnableLabel,
    firstMissingLabel,
    firstMissingPath,
    selectedCount,
  });
  const reEnable = () => {
    if (!firstDisabled || !firstDisabledKind) return;
    const name = byId.get(firstDisabled.catalog_item_id)?.name ?? firstDisabled.catalog_item_id;
    apply(
      (b) => setEnabled(b, firstDisabled.id, true),
      `Enabled ${KIND_LABELS[firstDisabledKind]}: ${name}`,
      [firstDisabledKind],
    );
    toast(`${name} is included in checks again.`);
  };
  const gap = coverageGap(build, byId, report, reportRuleset);
  const nextStep = nextAction(cov, report, total, offKinds, undefined, gap);
  /*
   * The entry state (design phase 3): a build with no selections at all — not even disabled ones —
   * opens on the first-run panel, with the register behind a disclosure. The first pick ends it.
   */
  const firstRun = build.selections.length === 0;
  /*
   * A build that is merely missing a required pick is *incomplete*, not incompatible: the frozen
   * presence rule legitimately fails its existence assertion, so the raw finding is preserved and
   * the incompleteness is a presentation distinction (#294).
   */
  const incomplete = incompleteBuild(build, report, ruleset.data);
  const outcome: 'pass' | 'fail' | 'unknown' | 'none' = incomplete
    ? 'unknown'
    : failed
      ? 'fail'
      : unknown
        ? 'unknown'
        : report
          ? cov.missing.length || gap
            ? 'unknown'
            : 'pass'
          : 'none';
  const announcement = report
    ? `Revision ${report.build_revision} evaluated: ${failed} failing, ${unknown} unknown.`
    : '';
  const affected =
    lastChange && lastChange.revision === build.revision
      ? [...new Set([...lastChange.affectedKinds, ...lastChange.changedKinds])]
      : [];

  const commitName = () => {
    const next = (name ?? build.name).trim();
    setName(null);
    if (next && next !== build.name)
      apply((b) => rename(b, next), `Renamed build to "${next}"`, []);
  };

  const remove = (selectionId: string, kind: ComponentKind, itemName: string) => {
    // The row and its Remove button are gone after this. Rendered first, so focus can move to what
    // took the row's place (its "Choose …" button, or the kind's remaining row) and not to <body>.
    flushSync(() =>
      apply((b) => removeSelection(b, selectionId), `Removed ${KIND_LABELS[kind]}: ${itemName}`, [
        kind,
      ]),
    );
    // Removing the last component closes the register, and nothing inside a closed disclosure can take
    // focus. Its summary can: it stands where the table was and says that nothing is chosen.
    const register = registerRef.current;
    (register?.open
      ? (tableRef.current?.querySelector<HTMLElement>(`tr[data-kind="${kind}"] button`) ??
        tableRef.current)
      : register?.querySelector('summary')
    )?.focus();
    toast(`${itemName} removed from your stack.`);
  };

  const exportJson = () => {
    const problem = canExport(build);
    if (problem) {
      toast(problem);
      return;
    }
    download(exportFileName(build), JSON.stringify(exportBuild(build, mode), null, 2) + '\n');
    toast('Configuration exported as JSON.');
  };

  const share = async () => {
    // Encoding a draft the contract rejects throws, so validate first and say why.
    const problem = canExport(build);
    if (problem) {
      toast(problem);
      return;
    }
    let url: string;
    try {
      url = `${location.origin}/shared#${encodeShareFragment(build, mode)}`;
    } catch (e) {
      toast(e instanceof Error ? e.message : 'This build cannot be encoded into a link.');
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      toast('Share link copied. The build travels in the link itself (after #).');
    } catch {
      toast('Could not copy the link. Use Export instead.');
    }
  };

  const configureSelection = configure
    ? build.selections.find((s) => s.id === configure)
    : undefined;
  const configureItem = configureSelection
    ? byId.get(configureSelection.catalog_item_id)
    : undefined;

  /**
   * Rows for one tier: every selected component — enabled *or* disabled, because a disabled
   * selection is still part of the saved build and its configure, enable and remove controls must
   * stay reachable — plus an empty row for each required gap.
   */
  const rowsFor = (tier: Tier) => {
    const kinds = kindsInTier(tier).map((k) => k.kind);
    const rows: React.ReactNode[] = [];
    for (const kind of kinds) {
      const selections = build.selections.filter((s) => s.kind === kind);
      if (selections.length === 0) {
        if (kindNeed(kind, ctx.mode) === 'needed')
          rows.push(
            <EmptyRow key={kind} kind={kind} onChoose={() => void navigate(kindPath(kind))} />,
          );
        continue;
      }
      const many = kindDef(kind).cardinality === 'many';
      selections.forEach((selection, index) => {
        const item = byId.get(selection.catalog_item_id);
        const name = item?.name ?? selection.catalog_item_id;
        rows.push(
          <ComponentRow
            key={selection.id}
            kind={kind}
            selectionId={selection.id}
            item={item}
            price={
              item && selection.enabled
                ? itemPrice(item, build, byId, pricebook.data, selection)
                : undefined
            }
            enabled={selection.enabled}
            configured={configuredTokens(selection.settings)}
            addAnother={many && index === selections.length - 1}
            onConfigure={() => setConfigure(selection.id)}
            onToggleEnabled={() => {
              const next = !selection.enabled;
              apply(
                (b) => setEnabled(b, selection.id, next),
                `${next ? 'Enabled' : 'Disabled'} ${KIND_LABELS[kind]}: ${name}`,
                [kind],
              );
              toast(
                next
                  ? `${name} is included in checks again.`
                  : `${name} is kept but excluded from checks and cost.`,
              );
            }}
            onRemove={() => remove(selection.id, kind, name)}
          />,
        );
      });
    }
    return rows;
  };

  return (
    <div className="app-page parts-page">
      <div className="container">
        <PartsHead
          crumbs={
            <>
              <Link to="/">Pick Your AI</Link> <span>/</span> Builder
            </>
          }
          title="Build your stack"
          description={BUILDER_DESCRIPTION}
          actions={
            firstRun ? (
              /*
               * Entry state: nothing can be exported or shared yet, so those controls return with
               * the first pick (design: "What moves where").
               */
              <Link className="pbtn" to="/templates">
                Templates
              </Link>
            ) : (
              /*
               * One primary action, and only one that works. On a build that cannot export yet, the
               * filled button is the first pick; View JSON / Copy share link / Export stay available
               * but stop competing for the first click, and return to full strength the moment the
               * contract will accept a snapshot.
               */
              <>
                {primary?.kind === 're-enable' ? (
                  <button type="button" className="pbtn pbtn-primary" onClick={reEnable}>
                    <Icon name="check" /> {primary.label}
                  </button>
                ) : primary?.kind === 'choose' ? (
                  <button
                    type="button"
                    className="pbtn pbtn-primary"
                    onClick={() => void navigate(primary.path)}
                  >
                    <Icon name="plus" /> {primary.label}
                  </button>
                ) : null}
                <button type="button" className="pbtn" onClick={() => setJsonOpen(true)}>
                  <Icon name="code" /> View JSON
                </button>
                {/*
                Kept reachable while the build cannot be exported, because trying and being told why
                is more useful than a missing control — but never the filled button, which is what
                made an empty build feel like a dead end.
              */}
                <button type="button" className="pbtn" onClick={() => void share()}>
                  <Icon name="copy" /> Copy share link
                </button>
                <button
                  type="button"
                  className={canExportProblem ? 'pbtn' : 'pbtn pbtn-primary'}
                  onClick={exportJson}
                >
                  <Icon name="download" /> Export
                </button>
              </>
            )
          }
        />

        {/* Toolbar: name, state, local-first actions (research §3.9). */}
        <div className="pbar">
          <div className="pbar-field">
            <Icon name="layers" />
            <input
              aria-label="Build name"
              className="pbar-input"
              maxLength={160}
              type="text"
              value={name ?? build.name}
              onChange={(e) => setName(e.target.value)}
              onBlur={commitName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitName();
              }}
            />
            <span className="pbar-meta">
              {saveState?.status === 'error' ? 'Not saved' : 'Draft'} · rev {build.revision}
            </span>
          </div>
          <div className="pbar-actions">
            <button
              type="button"
              className="pbtn"
              onClick={() => {
                startNew();
                toast('New blank build created.');
              }}
            >
              <Icon name="plus" /> New
            </button>
            <Link className="pbtn" to="/builds">
              <Icon name="download" /> Save / history
            </Link>
            <Link className="pbtn" to="/summary">
              <Icon name="list" /> Summary
            </Link>
          </div>
        </div>

        <StatusStrip
          outcome={outcome}
          headline={
            /*
             * No count under a presence-rule verdict. Coverage can read 5/5 while an applicable
             * rule is still unmet — a RAG pipeline with no knowledge base — and "Incomplete —
             * 5 of 5 required choices made" contradicts itself in one line. The REQUIRED stat
             * beside it carries the coverage figure; this carries the verdict.
             */
            incomplete
              ? 'Incomplete — required choices are still open'
              : failed
                ? `Incompatible — ${failed} compatibility error${failed === 1 ? '' : 's'}`
                : unknown
                  ? `Unknowns — ${unknown} check${unknown === 1 ? '' : 's'} unknown`
                  : cov.missing.length
                    ? `${cov.missing.length} required component${cov.missing.length === 1 ? '' : 's'} missing`
                    : report
                      ? gap
                        ? `Not fully checked — ${gap}`
                        : 'Compatible (rules pass) — no compatibility errors'
                      : 'Not evaluated yet'
          }
          detail={
            incomplete
              ? 'Provisional inference from presence rules; the contract finding below is unchanged.'
              : failed
                ? `See the compatibility notes below.${gapNote(gap)}`
                : unknown
                  ? `Unknown is not a pass.${gapNote(gap)}`
                  : cov.missing.length
                    ? 'The rows marked Required are still empty.'
                    : gap
                      ? 'No rule failed, but unchecked is not a pass.'
                      : undefined
          }
          stats={[
            { label: 'Required', value: `${requiredDone}/${cov.needed.length}` },
            { label: 'Selected', value: String(selectedCount) },
            {
              label: 'Est. monthly',
              value: total ? headline.text.split(' /')[0]! : '—',
              unknown: !total || total.coverage !== 'complete',
            },
            { label: 'Unknown checks', value: String(unknown), unknown: unknown > 0 },
          ]}
        />

        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className={
            saveState?.status === 'error'
              ? 'pnotice pbox-save-error'
              : saveState?.warning
                ? 'pnotice'
                : undefined
          }
        >
          {saveState?.status === 'error' ? `Not saved: ${saveState.message} ` : ''}
          {saveState?.warning}
        </div>

        <p className="sr-only" aria-live="polite" role="status">
          {announcement}
        </p>

        {!analysis.reportIsCurrent && analysis.report ? (
          <p className="pbox-note" role="status">
            Previous evaluation: revision {analysis.report.build_revision}
            {analysis.report.build_id !== build.id ? ' of another build' : ''}. These results are
            not current, so they are withheld below until this revision is evaluated.
          </p>
        ) : null}

        {affected.length ? (
          <div className="pnotice" style={{ marginTop: 10 }}>
            <Icon name="workflow" />
            <span>
              <strong>{lastChange?.summary}.</strong> Through the dependency graph this re-checks:{' '}
              {affected.map((k) => KIND_LABELS[k]).join(', ')}. Earlier evaluations, estimates and
              quotes for this build are now stale.
            </span>
          </div>
        ) : null}

        {analysis.costQuery.isError ? (
          <div style={{ marginTop: 10 }}>
            <ErrorState
              title="Pricing unavailable"
              error={analysis.costQuery.error}
              onRetry={() => void analysis.costQuery.refetch()}
            />
          </div>
        ) : null}

        {analysis.evaluation.isError ? (
          <div style={{ marginTop: 10 }}>
            <ErrorState
              error={analysis.evaluation.error}
              onRetry={() => void analysis.evaluation.refetch()}
            />
          </div>
        ) : null}

        {/*
          One next step, in a row of its own so it cannot compete with the status stats for space.
          `nextAction()` already composed this sentence and was called from nowhere; this is the
          only place the page tells the user what to do next.
        */}
        <LayerRail ctx={ctx} build={build} />

        {firstRun ? (
          <FirstRunPanel
            browseCount={catalog.data.items.length}
            onStarter={(template, starterName) => {
              startNew(template, starterName);
              toast(`${starterName} opened. Change anything you like.`);
            }}
            onBlank={() => void navigate(firstMissingPath ?? '/catalog')}
          />
        ) : null}

        <p className="pnext" data-testid="next-step">
          <span className="pnext-label">Next</span>
          <span className="pnext-value">{nextStep}</span>
          {/*
            Go performs the action the sentence names. `nextAction()` puts a switched-off required
            kind first ("Re-enable …"), and a catalog visit cannot fix that because reselecting
            keeps `enabled: false` — so Go re-enables that kind's selection in place.
          */}
          {reEnableLabel ? (
            <button type="button" className="pbtn pnext-go" onClick={reEnable}>
              <Icon name="check" /> {reEnableLabel}
            </button>
          ) : firstMissingPath ? (
            <button
              type="button"
              className="pbtn pnext-go"
              onClick={() => void navigate(firstMissingPath)}
            >
              <Icon name="arrow-right" /> Go
            </button>
          ) : null}
        </p>

        {/*
          The register behind a disclosure at zero selections; open from the first pick on. `key`
          remounts it so a build that gains its first selection opens the table automatically.
        */}
        <details
          ref={registerRef}
          className="pregister"
          open={!firstRun}
          key={firstRun ? 'closed' : 'open'}
        >
          <summary>
            Your stack — {requiredDone} of {cov.needed.length} required chosen · show all{' '}
            {LAYERS.length} layers
          </summary>
          <div className="pt-wrap">
            <div
              ref={tableRef}
              className="pt-scroll"
              tabIndex={0}
              role="region"
              aria-label="Scrollable parts table"
            >
              <table className="pt">
                <caption>Stack components by layer · T0 to T6 · {selectedCount} selected</caption>
                <thead>
                  <tr>
                    <th scope="col">
                      <span>Component</span>
                    </th>
                    <th scope="col">
                      <span>Selection</span>
                    </th>
                    <th scope="col">
                      <span>Cost basis</span>
                    </th>
                    <th scope="col">
                      <span>Evidence</span>
                    </th>
                    <th scope="col" className="num">
                      <span>Est. cost</span>
                    </th>
                    <th scope="col" className="num">
                      <span>Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {LAYERS.map((layer) => {
                    return [
                      <GroupRow
                        key={`${layer.tier}-group`}
                        tier={layer.tier}
                        ctx={ctx}
                        build={build}
                        onAdd={() => void navigate(`/catalog?layer=${layer.tier}`)}
                      />,
                      ...rowsFor(layer.tier),
                    ];
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="pt-foot">
            <div className="total">
              <span>Estimated total</span>
              <strong>{total ? headline.text.split(' /')[0] : '—'}</strong>
              <small>
                {total
                  ? total.coverage === 'complete'
                    ? `/${total.period_days} days · synthetic estimate`
                    : `/${total.period_days} days · lower bound, ${total.unpriced_selection_ids.length} unpriced`
                  : 'nothing priced yet'}
              </small>
            </div>
            <span className="pbar-meta">Not a quote · synthetic demo pricebook</span>
          </div>
        </details>

        <div className="parts-sections">
          <section aria-labelledby="notes-heading">
            <h2 id="notes-heading" className="parts-h2">
              Compatibility notes
            </h2>
            {firstRun ? (
              <p className="pnotice" data-testid="checks-empty">
                Checks — nothing to check yet. They run automatically as you pick.
              </p>
            ) : !report && build.selections.length && !analysis.evaluation.isError ? (
              <Loading label={`Evaluating revision ${build.revision}…`} />
            ) : (
              <Findings
                report={report}
                lettered={flagged.map((f) => ({ rule_id: f.rule_id, letter: f.letter }))}
                waitingOn={waitingOnByRule(
                  ruleset.data?.rules,
                  // Rules read the primary selection, so a kind counts only with an enabled primary.
                  new Set(
                    build.selections
                      .filter((s) => s.enabled && s.role === 'primary')
                      .map((s) => s.kind),
                  ),
                  (k) => kindNeed(k as ComponentKind, ctx.mode) === 'needed',
                )}
              />
            )}
            <div style={{ marginTop: 8 }}>
              <NotEvaluated report={report} />
            </div>
          </section>

          <details className="pdetails">
            <summary>
              <Icon name="chart" /> Cost breakdown ({total?.line_items.length ?? 0} line items)
            </summary>
            <div className="pdetails-body">
              {total ? (
                <>
                  <div className="pt-scroll" tabIndex={0} role="region" aria-label="Cost lines">
                    <table className="pt">
                      <thead>
                        <tr>
                          <th scope="col">
                            <span>Selection</span>
                          </th>
                          <th scope="col">
                            <span>Meter</span>
                          </th>
                          <th scope="col" className="num">
                            <span>Qty</span>
                          </th>
                          <th scope="col" className="num">
                            <span>Unit</span>
                          </th>
                          <th scope="col" className="num">
                            <span>Amount</span>
                          </th>
                          <th scope="col">
                            <span>Confidence</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {total.line_items.map((li) => {
                          const sel = build.selections.find((s) => s.id === li.selection_id);
                          const item = sel ? byId.get(sel.catalog_item_id) : undefined;
                          return (
                            <tr key={li.id}>
                              <th scope="row">{item?.name ?? li.selection_id}</th>
                              <td>{li.meter.replace(/_/g, ' ')}</td>
                              <td className="num">{li.quantity}</td>
                              <td className="num">
                                <Money
                                  amount={li.unit_price.amount}
                                  currency={li.unit_price.currency}
                                />
                              </td>
                              <td className="num">
                                <Money amount={li.amount.amount} currency={li.amount.currency} />
                              </td>
                              <td>{li.confidence}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <p className="pbox-note" style={{ padding: '8px 0 0' }}>
                    {headline.detail} Unpriced components are never counted as zero.
                  </p>
                </>
              ) : (
                <p className="pbox-note">Nothing has been priced for this revision yet.</p>
              )}
            </div>
          </details>

          <details
            className="pdetails"
            onToggle={(event) => {
              if (event.currentTarget.open) setObjectivesMounted(true);
            }}
          >
            <summary>
              <Icon name="list" /> Objectives and policy
            </summary>
            <div ref={objectivesRef} className="pdetails-body">
              {objectivesMounted ? (
                <ObjectivesForm
                  key={`${build.id}-${build.revision}`}
                  build={build}
                  onApply={(objectives, policy) => {
                    // The form is rebuilt for the new revision; focus returns to its Apply button.
                    flushSync(() =>
                      apply(
                        (b) => ({ ...updateObjectives(b, objectives), policy }),
                        'Updated build objectives',
                        ['workload', 'cost_policy', 'hosting_platform', 'deployment_target'],
                      ),
                    );
                    objectivesRef.current
                      ?.querySelector<HTMLElement>('button[type="submit"]')
                      ?.focus();
                  }}
                />
              ) : null}
            </div>
          </details>

          <details className="pdetails">
            <summary>
              <Icon name="workflow" /> Revision history ({draft.changes.length})
            </summary>
            <div className="pdetails-body">
              <ol className="summary-history">
                {[...draft.changes].reverse().map((c) => (
                  <li key={c.revision}>
                    <span className="mono">r{c.revision}</span>
                    <span>{c.summary}</span>
                    <time className="dim" dateTime={c.at}>
                      {new Date(c.at).toLocaleString()}
                    </time>
                    {c.revision !== build.revision &&
                    draft.revisions.some((r) => r.revision === c.revision) ? (
                      <button
                        type="button"
                        className="pbtn"
                        aria-label={`Restore revision ${c.revision} as new revision`}
                        onClick={() => restore(c.revision)}
                      >
                        Restore as new revision
                      </button>
                    ) : null}
                  </li>
                ))}
              </ol>
            </div>
          </details>
        </div>
      </div>

      <Modal
        open={jsonOpen}
        title="Your build configuration"
        subtitle="Portable JSON manifest · contract BuildSnapshot"
        onClose={() => setJsonOpen(false)}
        primaryLabel="Copy JSON"
        onPrimary={() => {
          void navigator.clipboard
            .writeText(jsonPreview)
            .then(() => toast('Configuration JSON copied'))
            .catch(() => toast('Copy was blocked by this browser.'));
        }}
      >
        <pre id="jsonPreview" tabIndex={0} role="region" aria-label="Build JSON">
          {jsonPreview}
        </pre>
      </Modal>

      <Modal
        open={Boolean(configureSelection && configureItem)}
        title={configureItem ? `Configure ${configureItem.name}` : 'Configure component'}
        subtitle="Contract settings for this selection"
        onClose={() => setConfigure(null)}
      >
        {configureSelection && configureItem ? (
          <SettingsForm
            kind={configureSelection.kind as ComponentKind}
            values={configureSelection.settings as Record<string, unknown>}
            onCancel={() => setConfigure(null)}
            onApply={(patch) => {
              apply(
                (b) => updateSettings(b, configureSelection.id, patch),
                `Changed ${KIND_LABELS[configureSelection.kind]} settings`,
                [configureSelection.kind],
              );
              setConfigure(null);
              toast('Settings updated. Rules were re-evaluated.');
            }}
          />
        ) : null}
      </Modal>
    </div>
  );
}
