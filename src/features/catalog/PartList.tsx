/*
 * Dense part list — the catalog's core screen.
 *
 * Follows the PCPartPicker category-selection pattern in docs/research/pcpartpicker-ux-notes.md §4:
 * a compatibility filter that is on by default with **separate** compatible / incompatible / unknown
 * buckets, a mini build summary in the rail, per-category spec columns, sortable headers with
 * `aria-sort`, active-filter chips, checkbox multi-select into a compare tray, and all of that state
 * in the URL so a filtered view is linkable.
 *
 * Two modes: `all` lists every kind grouped by layer (the /catalog index); `kind` lists one
 * component kind with its own spec columns (the /catalog/:kindSlug picker).
 */
import '../../styles/dense.css';
import { useEffect, useMemo, useRef } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import type { CatalogItem, ComponentKind, Tier } from '../../contracts';
import {
  KINDS,
  KIND_LABELS,
  kindDef,
  kindsInTier,
  labelInSentence,
  withArticle,
} from '../../contracts';
import { buildContext, coverage, kindNeed } from '../../domain/activation';
import { addOrReplace, replaceSelection } from '../../domain/build';
import { useBuilder } from '../../app/builder-context';
import {
  useBuildAnalysis,
  useCatalog,
  usePricebook,
  useReportRuleset,
  useRuleset,
} from '../../app/queries';
import { Icon } from '../../components/icon';
import {
  ActiveFilters,
  Box,
  CompatChip,
  CompatFilter,
  CompareTray,
  Facet,
  MiniBuild,
  Money,
  PartsHead,
  SortHeader,
  type ActiveFilter,
  type SortDir,
  type Verdict,
} from '../../components/parts';
import { incompleteBuild, reEnableKinds } from '../builder/incomplete';
import { coverageGap, nextAction } from '../builder/analysis';
import { itemPrice } from '../../lib/item-cost';
import { KEY_FIELDS, itemPath, kindPath, rowSubtitle, specValue } from '../../lib/catalog-view';
import { brokenRules, useCompatByKind, verdictFor } from '../../lib/compat';
import { LAYERS, headlineKind, itemLogo, layerOf } from '../../lib/layers';
import { humanize, formatValue, specFields as schemaSpecFields } from '../../lib/schema-fields';
import { ErrorState, Loading, useToast } from '../../components/feedback';
import { catalogSearchTerm, trackEvent } from '../../lib/analytics';

const MAX_COMPARE = 3;

interface Row {
  item: CatalogItem;
  verdict: Verdict;
  price: ReturnType<typeof itemPrice>;
  tier: Tier;
}

const VERDICT_RANK: Record<Verdict, number> = { compatible: 0, unknown: 1, incompatible: 2 };

export function PartList({
  mode,
  kind,
  layer,
}: {
  mode: 'all' | 'kind';
  kind?: ComponentKind;
  layer?: Tier;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const { draft, apply } = useBuilder();
  const catalog = useCatalog();
  const pricebook = usePricebook(draft?.build.locks.pricebook_id);
  const analysis = useBuildAnalysis(draft?.build);
  const ruleset = useRuleset();

  const build = draft?.build;
  /*
   * `useBuildAnalysis` retains the previous report as placeholder data while a changed revision is
   * evaluated. Consuming it unchecked would announce the old verdict, conflict count and unknown
   * count for a stack that no longer exists, so the summary reads it only while it is current — the
   * same gate the builder uses (docs/ARCHITECTURE.md).
   */
  const report = analysis.reportIsCurrent ? analysis.report : undefined;

  // ---- URL state (research §4.8) ----------------------------------------------------------
  const q = params.get('q') ?? '';
  const sort = params.get('sort') ?? 'recommended';
  const dir: SortDir = params.get('dir') === 'desc' ? 'desc' : 'asc';
  const bucketParam = params.get('show');
  // `show=all` is the explicit "no bucket filter" form (deep links and the empty-state CTA use it);
  // otherwise `show` is a comma list of verdicts. The default keeps the filter on (research §4.1).
  const buckets: Verdict[] =
    bucketParam === 'all'
      ? ['compatible', 'unknown', 'incompatible']
      : bucketParam
        ? (bucketParam.split(',').filter(Boolean) as Verdict[])
        : ['compatible', 'unknown'];
  const ossOnly = params.get('oss') === '1';
  // Deep links from the builder's "Change" action: replace an existing selection, then return.
  const replaceId = params.get('replace');
  // Deep links from the builder's "Add another" action for `cardinality: many` kinds: add a second
  // selection of the kind instead of replacing the primary one (the chooser option is `?add=1`).
  const adding = params.get('add') === '1';
  const selectedIds = (params.get('ids') ?? '').split(',').filter(Boolean).slice(0, MAX_COMPARE);
  const compareHref = selectedIds.length
    ? `/compare?ids=${selectedIds.map(encodeURIComponent).join(',')}`
    : '/compare';

  /*
   * Reported once typing stops, as words from the public catalog and never as the typed text. The text
   * is also in the URL, so a search restored by Back, a reload or a link is not a new one.
   */
  const typed = useRef<string | null>(null);
  const searched = q.trim();
  const catalogItems = catalog.data?.items;
  useEffect(() => {
    if (typed.current?.trim() !== searched || searched.length < 3 || !catalogItems) return;
    const timer = setTimeout(() => {
      typed.current = null;
      const names = catalogItems.map((i) => i.name);
      trackEvent('search', { search_term: catalogSearchTerm(searched, names) });
    }, 1500);
    return () => clearTimeout(timer);
  }, [searched, catalogItems]);

  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === '') next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: true, preventScrollReset: true });
  };

  // Every kind in scope: one kind on a picker page, a tier's kinds for a layer, all kinds otherwise.
  const kinds = useMemo<ComponentKind[]>(
    () =>
      mode === 'kind' && kind
        ? [kind]
        : layer
          ? kindsInTier(layer).map((k) => k.kind)
          : KINDS.map((k) => k.kind),
    [mode, kind, layer],
  );

  const replaceTarget = replaceId ? build?.selections.find((s) => s.id === replaceId) : undefined;
  const compat = useCompatByKind(build, kinds, {
    role: replaceTarget?.role,
    additional: !replaceId && adding,
  });
  const byId = catalog.byId;

  const ctx = useMemo(() => (build ? buildContext(build, byId) : undefined), [build, byId]);
  const cov = useMemo(() => (build && ctx ? coverage(build, ctx) : undefined), [build, ctx]);
  const reportRuleset = useReportRuleset(report);
  const gap = build ? coverageGap(build, byId, report, reportRuleset) : null;

  /*
   * Paint the page identity before the catalog resolves. The parts table needs data, but the
   * heading, breadcrumb and actions do not — and holding all of it back delayed first paint by the
   * whole fixture latency plus the validators chunk.
   */
  const singleKind = mode === 'kind' && kind ? kind : undefined;
  const pageHeading = singleKind
    ? `Choose ${withArticle(KIND_LABELS[singleKind])}`
    : layer
      ? `Choose ${labelInSentence(layerOf(layer).name)}`
      : 'All components';

  const head = (
    <PartsHead
      crumbs={
        <>
          <Link to="/">Pick Your AI</Link> <span>/</span>
          <Link to="/catalog">Component catalog</Link>
          {singleKind ? (
            <>
              <span>/</span> {KIND_LABELS[singleKind]}
            </>
          ) : layer ? (
            <>
              <span>/</span> {layerOf(layer).name}
            </>
          ) : null}
        </>
      }
      title={pageHeading}
      description={
        singleKind
          ? `Part of ${layerOf(kindDef(singleKind).tier).name}. Columns are contract spec fields; a value the catalog does not record shows as "—", never as zero.`
          : 'Every component kind, grouped by layer. The compatibility filter is on by default, and unknown is its own bucket.'
      }
      actions={
        <>
          <Link className="pbtn" to="/builder">
            <Icon name="layers" /> Back to builder
          </Link>
          <Link className="pbtn pbtn-primary" to={compareHref}>
            <Icon name="compare" /> Compare
          </Link>
        </>
      }
    />
  );

  if (catalog.isError)
    return (
      <>
        {head}
        <ErrorState error={catalog.error} onRetry={() => void catalog.refetch()} />
      </>
    );

  if (!catalog.data || !build || !ctx || !cov)
    return (
      <>
        {head}
        <Loading label="Loading the parts register…" />
      </>
    );

  // ---- rows --------------------------------------------------------------------------------
  const pool = catalog.data.items.filter((i) =>
    mode === 'kind' && kind ? i.kind === kind : layer ? kindDef(i.kind).tier === layer : true,
  );

  const rows: Row[] = pool.map((item) => ({
    item,
    verdict: verdictFor(compat.data, item),
    price: itemPrice(
      item,
      build,
      byId,
      pricebook.data,
      replaceTarget
        ? replaceTarget.catalog_item_id === item.id
          ? replaceTarget
          : null
        : adding && kindDef(item.kind).cardinality === 'many'
          ? null
          : undefined,
    ),
    tier: kindDef(item.kind).tier,
  }));

  const bucketCount = {
    compatible: rows.filter((r) => r.verdict === 'compatible').length,
    incompatible: rows.filter((r) => r.verdict === 'incompatible').length,
    unknown: rows.filter((r) => r.verdict === 'unknown').length,
  };

  const query = q.trim().toLowerCase();
  const specFields = mode === 'kind' && kind ? KEY_FIELDS[kind].slice(0, 4) : [];

  const filtered = rows.filter(({ item, verdict }) => {
    if (!buckets.includes(verdict)) return false;
    // A declared SPDX id is a licence declaration, not proof of open-source distribution.
    if (ossOnly && !item.license?.spdx_id) return false;
    if (!query) return true;
    return [item.name, item.description, KIND_LABELS[item.kind], ...(item.tags ?? [])]
      .join(' ')
      .toLowerCase()
      .includes(query);
  });

  const value = (r: Row, key: string): string | number | null => {
    if (key === 'name') return r.item.name.toLowerCase();
    if (key === 'cost') return r.price.amount === null ? null : Number(r.price.amount);
    if (key === 'outcome') return VERDICT_RANK[r.verdict];
    if (key === 'kind') return KIND_LABELS[r.item.kind];
    if (key.startsWith('spec:')) {
      const v = specValue(r.item, key.slice(5));
      if (v === undefined || v === null) return null;
      if (Array.isArray(v)) return v.length;
      if (typeof v === 'boolean') return v ? 1 : 0;
      if (typeof v === 'number') return v;
      return String(v).toLowerCase();
    }
    return 0;
  };

  const sorted = [...filtered].sort((a, b) => {
    let cmp = 0;
    if (sort === 'recommended') {
      cmp =
        VERDICT_RANK[a.verdict] - VERDICT_RANK[b.verdict] || a.item.name.localeCompare(b.item.name);
    } else {
      const av = value(a, sort);
      const bv = value(b, sort);
      // Missing prices and specs stay last in both directions.
      if (av === null || bv === null) {
        if (av !== bv) return av === null ? 1 : -1;
      } else {
        cmp = av < bv ? -1 : av > bv ? 1 : 0;
      }
      if (cmp === 0) cmp = a.item.name.localeCompare(b.item.name);
      if (dir === 'desc') cmp = -cmp;
    }
    return cmp;
  });

  const onSort = (key: string) => {
    if (sort === key) update({ sort: key, dir: dir === 'asc' ? 'desc' : 'asc' });
    else update({ sort: key, dir: 'asc' });
  };

  const inStack = (item: CatalogItem) =>
    build.selections.some((s) => s.catalog_item_id === item.id);
  /*
   * Except when explicitly adding another many-kind selection, Add must be a no-op for an already selected component: `addOrReplace` runs
   * `replaceSelection` over the existing selection, which resets every setting the user configured
   * (a model's temperature, an instance count) while the toast claims nothing happened.
   */
  const addIsNoop = (item: CatalogItem) =>
    replaceTarget
      ? replaceTarget.catalog_item_id === item.id
      : !(adding && kindDef(item.kind).cardinality === 'many') && inStack(item);

  const add = (item: CatalogItem) => {
    if (replaceId) {
      if (!replaceTarget) {
        toast('That selection no longer exists. Choose a component instead.');
        return;
      }
      if (addIsNoop(item)) {
        toast(`${item.name} is already in that slot, so nothing changed.`);
        void navigate('/builder');
        return;
      }
      apply(
        (b) => replaceSelection(b, replaceId, item, byId),
        `Replaced ${KIND_LABELS[item.kind]} with ${item.name}`,
        [item.kind],
      );
      trackEvent('component_add', {
        method: 'catalog',
        component_kind: item.kind,
        component_id: item.id,
      });
      toast(`${item.name} replaced ${KIND_LABELS[item.kind]}.`);
      void navigate('/builder');
      return;
    }
    if (addIsNoop(item)) {
      toast(`${item.name} is already in your stack. Change or remove it in the builder.`);
      return;
    }
    apply(
      (b) => addOrReplace(b, item, byId, { additional: adding }),
      `${adding ? 'Added an additional' : 'Selected'} ${KIND_LABELS[item.kind]}: ${item.name}`,
      [item.kind],
    );
    trackEvent('component_add', {
      method: 'catalog',
      component_kind: item.kind,
      component_id: item.id,
    });
    toast(
      adding
        ? `${item.name} added as an additional ${KIND_LABELS[item.kind].toLowerCase()}.`
        : `${item.name} added to your stack.`,
    );
  };

  const toggleCompare = (id: string) => {
    if (selectedIds.includes(id)) update({ ids: selectedIds.filter((x) => x !== id).join(',') });
    else if (selectedIds.length >= MAX_COMPARE) toast(`Compare up to ${MAX_COMPARE} components.`);
    else update({ ids: [...selectedIds, id].join(',') });
  };

  const activeFilters: ActiveFilter[] = [];
  if (query) activeFilters.push({ key: 'q', label: 'Search', value: q });
  if (ossOnly) activeFilters.push({ key: 'oss', label: 'Licence', value: 'Declared licence only' });
  if (bucketParam === 'all')
    activeFilters.push({ key: 'show', label: 'Outcome', value: 'All outcomes' });
  else if (bucketParam)
    activeFilters.push({
      key: 'show',
      label: 'Outcome',
      value: buckets.map((b) => b[0]!.toUpperCase() + b.slice(1)).join(', '),
    });

  const layerOfRow = (tier: Tier) => layerOf(tier);
  const single = singleKind;
  // The same sort fields power the table headers and the mobile card list (§4.9).
  const sortColumns = [
    { key: 'name', label: 'Component', asc: 'A to Z', desc: 'Z to A' },
    ...(single ? [] : [{ key: 'kind', label: 'Kind', asc: 'A to Z', desc: 'Z to A' }]),
    ...specFields.map((field) => ({
      key: `spec:${field}`,
      label: humanize(field),
      asc: 'ascending',
      desc: 'descending',
    })),
    { key: 'outcome', label: 'Compatibility', asc: 'best first', desc: 'worst first' },
    { key: 'cost', label: 'Est. cost', asc: 'low to high', desc: 'high to low' },
  ];

  const requiredFor = (k: ComponentKind) => kindNeed(k, ctx.mode) === 'needed';

  return (
    <>
      {head}

      <p className="pbox-note" style={{ marginBottom: 12 }}>
        Snapshot <code className="mono">{catalog.data.id}</code> r{catalog.data.revision} ·{' '}
        {catalog.data.items.length} records · captured{' '}
        <time dateTime={catalog.data.captured_at}>{catalog.data.captured_at.slice(0, 10)}</time>.
        Capture date does not establish currentness or independent verification.
      </p>

      {replaceId ? (
        <div className="pnotice" style={{ marginBottom: 12 }}>
          <Icon name="arrow-right" />
          <span>
            <strong>Replacing a component.</strong> Choosing a product here swaps it into your stack
            and returns to the builder. <Link to="/builder">Cancel</Link>
          </span>
        </div>
      ) : null}

      {adding ? (
        <div className="pnotice" style={{ marginBottom: 12 }}>
          <Icon name="plus" />
          <span>
            <strong>Adding an additional component.</strong> The product you choose is added next to
            the ones you already have, so nothing is replaced. <Link to="/builder">Cancel</Link>
          </span>
        </div>
      ) : null}

      <div className="parts-cols">
        <aside className="prail" aria-label="Build context and filters">
          <MiniBuild
            selected={build.selections.filter((s) => s.enabled).length}
            required={{
              done: cov.needed.length - cov.missing.length,
              total: cov.needed.length,
            }}
            outcome={
              report?.summary.failed
                ? 'fail'
                : report?.summary.unknown
                  ? 'unknown'
                  : report
                    ? 'pass'
                    : 'none'
            }
            cost={analysis.costIsCurrent ? analysis.cost : undefined}
            conflicts={report?.summary.failed ?? 0}
            unknown={report?.summary.unknown ?? 0}
            incomplete={incompleteBuild(build, report, ruleset.data) ?? undefined}
            gap={gap}
            nextStep={nextAction(
              cov,
              report,
              analysis.costIsCurrent ? analysis.cost : undefined,
              reEnableKinds(cov.disabled, build, report, ruleset.data),
              'in the builder',
            )}
          />

          <CompatFilter
            buckets={[
              { key: 'compatible', count: bucketCount.compatible },
              { key: 'unknown', count: bucketCount.unknown },
              { key: 'incompatible', count: bucketCount.incompatible },
            ]}
            value={buckets}
            onChange={(next) => update({ show: next.join(',') })}
            total={rows.length}
          />

          <Box title="Filters" tight>
            <div className="pfacet">
              <div className="pfacet-body" style={{ paddingTop: 8 }}>
                <label className="popt">
                  <input
                    type="checkbox"
                    checked={ossOnly}
                    onChange={(e) => update({ oss: e.target.checked ? '1' : null })}
                  />
                  Declared licence only
                </label>
              </div>
            </div>
            {mode === 'all' ? (
              <Facet title="Layer">
                <Link
                  preventScrollReset
                  className={layer ? 'popt' : 'popt'}
                  to="/catalog"
                  style={{ fontWeight: layer ? 400 : 600 }}
                >
                  All layers
                </Link>
                {LAYERS.map((l) => (
                  <Link
                    preventScrollReset
                    key={l.tier}
                    className="popt"
                    to={`/catalog?layer=${l.tier}`}
                    style={{ fontWeight: layer === l.tier ? 600 : 400 }}
                  >
                    {l.tier} · {l.name}
                  </Link>
                ))}
              </Facet>
            ) : null}
            {mode === 'all' && layer
              ? kindsInTier(layer).map((k) => (
                  <div className="popt" key={k.kind}>
                    <Link to={kindPath(k.kind)}>{KIND_LABELS[k.kind]}</Link>
                    <span className="popt-count">
                      {catalog.data.items.filter((i) => i.kind === k.kind).length}
                    </span>
                  </div>
                ))
              : null}
          </Box>
        </aside>

        <div>
          {compat.isError ? (
            <ErrorState error={compat.error} onRetry={() => void compat.refetch()} />
          ) : null}
          <div className="plist-head">
            <h2>{pageHeading}</h2>
            <span className="count" aria-live="polite">
              {sorted.length} of {rows.length} products · {bucketCount.compatible} compatible ·{' '}
              {bucketCount.unknown} unknown · {bucketCount.incompatible} incompatible
            </span>
          </div>

          <div className="pbar">
            <div className="pbar-field">
              <Icon name="search" />
              <input
                aria-label="Search these components"
                className="pbar-input"
                placeholder="Search by name, kind or tag…"
                type="search"
                value={q}
                onChange={(e) => {
                  typed.current = e.target.value;
                  update({ q: e.target.value || null });
                }}
                style={{ fontWeight: 400 }}
              />
            </div>
            <label className="pt-card-sort">
              Sort by
              <select
                className="form-select"
                value={sort === 'recommended' ? '' : `${dir}:${sort}`}
                onChange={(event) => {
                  const [direction, ...field] = event.target.value.split(':');
                  update({ sort: field.join(':'), dir: direction || null });
                }}
              >
                <option value="">Recommended</option>
                {sortColumns.flatMap(({ key, label, asc, desc }) => [
                  <option key={`asc:${key}`} value={`asc:${key}`}>
                    {label}, {asc}
                  </option>,
                  <option key={`desc:${key}`} value={`desc:${key}`}>
                    {label}, {desc}
                  </option>,
                ])}
              </select>
            </label>
            <div className="pbar-actions">
              <button
                type="button"
                className="pbtn pbtn-ghost"
                onClick={() =>
                  update({
                    show: buckets.includes('incompatible')
                      ? 'compatible,unknown'
                      : 'compatible,unknown,incompatible',
                  })
                }
              >
                {buckets.includes('incompatible')
                  ? `Hide ${bucketCount.incompatible} incompatible`
                  : `Show ${bucketCount.incompatible} incompatible`}
              </button>
              {selectedIds.length ? (
                <button
                  type="button"
                  className="pbtn pbtn-ghost"
                  onClick={() => update({ ids: null })}
                >
                  Clear selection
                </button>
              ) : null}
            </div>
          </div>

          <ActiveFilters
            filters={activeFilters}
            onRemove={(key) => update({ [key]: null })}
            onClear={() => update({ q: null, oss: null, show: null, sort: null, dir: null })}
          />

          <div className="pt-wrap">
            <div className="pt-scroll" tabIndex={0} role="region" aria-label="Scrollable part list">
              <table className="pt">
                <caption>
                  {sorted.length} component{sorted.length === 1 ? '' : 's'}
                  {single ? ` · ${KIND_LABELS[single]}` : ''} · synthetic demo catalog
                </caption>
                <thead>
                  <tr>
                    <th scope="col" style={{ width: 34 }}>
                      <span className="sr-only">Compare</span>
                    </th>
                    {sortColumns.map(({ key, label }) => (
                      <SortHeader
                        key={key}
                        label={label}
                        sortKey={key}
                        sort={sort}
                        dir={dir}
                        onSort={onSort}
                        numeric={key === 'cost'}
                      />
                    ))}
                    <th scope="col" className="num">
                      <span>Add</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {sorted.length === 0 ? (
                    <tr>
                      <td colSpan={6 + specFields.length}>
                        <div className="pnotice" style={{ margin: 8 }}>
                          <Icon name="search" />
                          <span>
                            <strong>No components match.</strong> Adjust your search, the outcome
                            filters or “Declared licence only”.
                          </span>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    sorted.map(({ item, verdict, price }) => {
                      const logo = itemLogo(item);
                      const picked = inStack(item);
                      const comparing = selectedIds.includes(item.id);
                      /*
                       * A picked row is only "settled" when re-adding it would be a no-op. In
                       * add-another mode a repeat is deliberate, so the button must say what it
                       * does — an enabled action labelled "In stack" contradicts itself.
                       */
                      const settled = addIsNoop(item);
                      return (
                        <tr
                          key={item.id}
                          className={
                            picked
                              ? 'is-selected'
                              : verdict === 'incompatible'
                                ? 'is-blocked'
                                : undefined
                          }
                        >
                          <td data-label="Compare">
                            <input
                              type="checkbox"
                              aria-label={`Compare ${item.name}`}
                              checked={comparing}
                              onChange={() => toggleCompare(item.id)}
                              style={{ accentColor: 'var(--accent)' }}
                            />
                          </td>
                          <th scope="row" data-label="Component">
                            <div className="pt-name">
                              <span className={`component-logo ${logo.color}`} aria-hidden="true">
                                {logo.text}
                              </span>
                              <span style={{ minWidth: 0 }}>
                                <Link to={itemPath(item)}>{item.name}</Link>
                                <span className="pt-sub">
                                  {rowSubtitle(item)}
                                  {picked ? ' · in your stack' : ''}
                                </span>
                              </span>
                            </div>
                          </th>
                          {single ? null : (
                            <td data-label="Kind">
                              {KIND_LABELS[item.kind]}
                              <span className="pt-sub">
                                {layerOfRow(kindDef(item.kind).tier).short}
                                {requiredFor(item.kind) ? ' · required' : ''}
                              </span>
                            </td>
                          )}
                          {specFields.map((f) => {
                            const v = specValue(item, f);
                            return (
                              <td key={f} data-label={humanize(f)}>
                                {v === undefined || v === null ? (
                                  <span className="dim" title="Not recorded in the catalog">
                                    —
                                  </span>
                                ) : (
                                  formatValue(
                                    v,
                                    schemaSpecFields(item.kind).find((field) => field.key === f),
                                  )
                                )}
                              </td>
                            );
                          })}
                          <td data-label="Compatibility">
                            {/* One box, so the phone card keeps the reason under the badge. */}
                            <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                              <CompatChip verdict={verdict} />
                              {brokenRules(compat.data, item).map((id) => (
                                <span className="pchip-cause" key={id}>
                                  Breaks <span className="mono">{id}</span>
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="num" data-label="Est. cost">
                            {price.amount === null ? (
                              /* Design phase 6: an Unknown states its cause, not just the word. */
                              <>
                                <span className="pchip pchip-unknown" title={price.note}>
                                  Unknown
                                </span>
                                {price.note ? (
                                  <span className="pchip-cause">{price.note}</span>
                                ) : null}
                              </>
                            ) : price.included ? (
                              <span
                                className={price.label.endsWith('*') ? 'pchip' : 'dim'}
                                title={price.note}
                              >
                                {price.label}
                              </span>
                            ) : price.partial ? (
                              <span className="pchip pchip-unknown" title={price.note}>
                                <Money
                                  amount={price.amount}
                                  currency={price.currency}
                                  approximate
                                />{' '}
                                partial
                              </span>
                            ) : (
                              <Money amount={price.amount} currency={price.currency} />
                            )}
                          </td>
                          <td data-label="Add">
                            <div className="pt-actions">
                              <button
                                type="button"
                                className={
                                  settled
                                    ? 'pbtn pbtn-selected'
                                    : verdict === 'incompatible'
                                      ? 'pbtn pbtn-blocked'
                                      : 'pbtn pbtn-add'
                                }
                                disabled={addIsNoop(item)}
                                title={
                                  addIsNoop(item)
                                    ? `${item.name} is already selected; change its settings in the builder`
                                    : settled
                                      ? undefined
                                      : replaceTarget
                                        ? `${item.name} replaces the chosen slot with default settings`
                                        : picked
                                          ? `${item.name} is already in your stack; this adds a second, separately configured selection`
                                          : undefined
                                }
                                onClick={() => add(item)}
                              >
                                <Icon
                                  name={
                                    settled
                                      ? 'check'
                                      : verdict === 'incompatible'
                                        ? 'x-circle'
                                        : 'plus'
                                  }
                                />
                                {settled ? 'In stack' : 'Add'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="pt-foot">
            {/*
              Kept to one short line: this block only paints with the table, so a long footnote
              becomes the largest-contentful element and pushes LCP out to whenever the rows land.
              The legend detail lives in the column headers' titles instead.
            */}
            <span className="pbar-meta">
              Synthetic demo estimates · not a quote ·{' '}
              <abbr title="Free or included billing on an unverified record that the build policy admits">
                Included*
              </abbr>{' '}
              · <abbr title="A component with at least one unpriced meter">≥</abbr> = partial
            </span>
            <button
              type="button"
              className="pbtn"
              onClick={() => void navigate('/builder')}
              disabled={!build.selections.length}
            >
              Go to builder <Icon name="arrow-right" />
            </button>
          </div>
        </div>
      </div>

      <CompareTray
        count={selectedIds.length}
        max={MAX_COMPARE}
        onClear={() => update({ ids: null })}
        onCompare={() => void navigate(compareHref)}
      />
    </>
  );
}

/** Convenience wrapper for the /catalog index (all kinds, optional layer filter). */
export function CatalogList({ layer }: { layer?: Tier }) {
  return <PartList mode="all" layer={layer} />;
}

export function KindList({ kind }: { kind: ComponentKind }) {
  return <PartList mode="kind" kind={kind} />;
}

export { headlineKind };
