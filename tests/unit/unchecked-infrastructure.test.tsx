/*
 * The published ruleset reads the infrastructure picks almost only in self-hosted mode. In hybrid
 * and managed mode a report with no failure can say nothing about them, so no page may present it as
 * a compatibility pass.
 */
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { DataContext } from '../../src/app/data-context';
import { BASELINE_RULESET, type BuildSnapshot, type Ruleset } from '../../src/contracts';
import { STARTERS } from '../../src/data/fixture/starters';
import { createFixtureProviders } from '../../src/data/fixture/providers';
import { addOrReplace, createDraft } from '../../src/domain/build';
import { evaluateBuild } from '../../src/domain/evaluator';
import { encodeShareFragment } from '../../src/domain/share';
import { uncheckedKinds } from '../../src/features/builder/analysis';
import BuilderPage from '../../src/features/builder/BuilderPage';
import { CatalogList } from '../../src/features/catalog/PartList';
import BuildSummaryPage from '../../src/pages/BuildSummaryPage';
import SharedBuildPage from '../../src/pages/SharedBuildPage';
import { buildWith, BY_ID, CATALOG, item, NOW, selfHosted } from './scenarios';

vi.mock('../../src/app/builder-context', () => ({ useBuilder: vi.fn() }));

const { useBuilder } = await import('../../src/app/builder-context');

/** The first row of each picker under the default sort, in the given deployment mode. */
const firstRows = (mode: string) =>
  buildWith([
    ['workload', 'support-chat'],
    ['deployment_mode', mode],
    ['model_provider', 'openlab'],
    ['model', 'open-70b'],
    ['context_policy', 'long-128k'],
    ['hosting_platform', 'managed-host'],
    ['accelerator', 'c24'],
    ['compute_profile', 'nimbus-1x-c24'],
    ['inference_engine', 'lite'],
  ]);

const plus = (build: BuildSnapshot, kind: string, slug: string) =>
  addOrReplace(build, item(kind, slug), BY_ID);

/** Hybrid picks with a hard cap and no budget: the one unknown finding is about the budget. */
const cappedHybrid = () => plus(firstRows('hybrid'), 'cost_policy', 'hard-cap');

const evaluate = (build: BuildSnapshot, ruleset: Ruleset = BASELINE_RULESET) =>
  evaluateBuild({
    build,
    catalog: CATALOG,
    ruleset,
    resourceEstimate: null,
    costEstimate: null,
  });

const unchecked = (build: BuildSnapshot) =>
  uncheckedKinds(build, BY_ID, evaluate(build), BASELINE_RULESET);

type Providers = ReturnType<typeof createFixtureProviders>;

function show(build: BuildSnapshot, page: React.ReactNode, change?: (p: Providers) => void) {
  const providers = createFixtureProviders({ now: () => NOW });
  change?.(providers);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.mocked(useBuilder).mockReturnValue({
    draft: createDraft(build),
    ready: true,
    catalogById: BY_ID,
    lastChange: null,
    saveState: { status: 'saved' },
    apply: vi.fn(),
    startNew: vi.fn(),
    open: vi.fn(),
    restore: vi.fn(),
  });
  return render(
    <QueryClientProvider client={client}>
      <DataContext.Provider value={providers}>
        <MemoryRouter initialEntries={[`/shared#${encodeShareFragment(build, 'fixture')}`]}>
          {page}
        </MemoryRouter>
      </DataContext.Provider>
    </QueryClientProvider>,
  );
}

describe('infrastructure picks no rule examined', () => {
  it.each([
    ['hybrid', ['hosting_platform', 'accelerator', 'compute_profile', 'inference_engine']],
    ['managed', ['hosting_platform']],
  ] as const)('are named in %s mode, where no rule fails', (mode, kinds) => {
    const build = firstRows(mode);
    // The gap itself: the same picks fail three rules in self-hosted mode.
    expect(evaluate(build).summary).toMatchObject({ failed: 0, unknown: 0 });
    expect(evaluate(firstRows('self-hosted')).summary.failed).toBeGreaterThan(0);
    expect(unchecked(build)).toEqual(kinds);
  });

  it('are named when a rule that lists them reads only other picks', () => {
    // rule.deployment.target.region lists the hosting platform; rule.model.context.fit lists the
    // compute profile. Neither expression reads it.
    const staged = plus(firstRows('managed'), 'deployment_target', 'api-endpoint');
    const outcome = (build: BuildSnapshot, id: string) =>
      evaluate(build).findings.find((f) => f.rule_id === id)?.outcome;
    expect(outcome(staged, 'rule.deployment.target.region')).toBe('pass');
    expect(unchecked(staged)).toEqual(['hosting_platform']);
    expect(outcome(firstRows('hybrid'), 'rule.model.context.fit')).toBe('pass');
    expect(unchecked(firstRows('hybrid'))).toContain('compute_profile');
  });

  it('are not reported where the rules do run or the picks are absent', () => {
    expect(unchecked(firstRows('self-hosted'))).toEqual([]);
    expect(unchecked(selfHosted())).toEqual([]);
    for (const starter of STARTERS) expect(unchecked(starter.build())).toEqual([]);
  });

  it('keep the builder from announcing a pass', async () => {
    show(firstRows('hybrid'), <BuilderPage />);
    const status = await screen.findByTestId('overall-status');
    await waitFor(() => expect(status).toHaveTextContent('Not fully checked'));
    expect(status).toHaveTextContent('hosting platform');
    expect(status).not.toHaveTextContent('Compatible');
    expect(screen.queryByText(/All configured checks pass/)).toBeNull();
  });

  it('keep the summary from announcing a pass', async () => {
    show(firstRows('hybrid'), <BuildSummaryPage />);
    const status = await screen.findByTestId('overall-status');
    await waitFor(() => expect(status).toHaveTextContent('Not fully checked'));
    expect(status).not.toHaveTextContent('Compatible');
    expect(await screen.findByTestId('stack-status')).not.toHaveTextContent(
      'No published rule fails for this revision',
    );
  });

  it.each([
    ['builder', () => <BuilderPage />, 'overall-status'],
    ['summary', () => <BuildSummaryPage />, 'overall-status'],
    ['summary stack box', () => <BuildSummaryPage />, 'stack-status'],
    ['shared preview', () => <SharedBuildPage />, 'overall-status'],
    ['shared preview stack box', () => <SharedBuildPage />, 'stack-status'],
    ['catalog stack box', () => <CatalogList />, 'overall-status'],
  ])('stay named on the %s when a budget rule is unknown', async (_name, page, testId) => {
    expect(evaluate(cappedHybrid()).summary).toMatchObject({ failed: 0, unknown: 1 });
    show(cappedHybrid(), page());
    const status = await screen.findByTestId(testId);
    await waitFor(() => expect(status).toHaveTextContent('Not fully checked'));
    expect(status).toHaveTextContent(
      'the hosting platform, accelerator, compute profile, or inference engine',
    );
  });

  it('stay named in the builder’s next step, after the budget guidance', async () => {
    show(cappedHybrid(), <BuilderPage />);
    const step = await screen.findByText(/^Review what is unknown: Estimated cost exceeds/);
    expect(step).toHaveTextContent('No rule covers the hosting platform, accelerator');
  });

  it('carry the label, icon and unknown style in the stack box', async () => {
    show(firstRows('managed'), <CatalogList />);
    const label = await screen.findByText('Not fully checked');
    expect(label).toHaveClass('pchip-unknown');
    expect(label.querySelector('use')).toHaveAttribute('href', '#i-alert');
  });

  it('leave a self-hosted or API verdict as it was', async () => {
    show(STARTERS[0]!.build(), <BuilderPage />);
    const status = await screen.findByTestId('overall-status');
    await waitFor(() => expect(status).toHaveTextContent('Compatible (rules pass)'));
  });
});

describe('a report made with another version of the rules', () => {
  /** A later ruleset with one more rule: a region check that applies to any chosen host. */
  const region = BASELINE_RULESET.rules.find((rule) => rule.id === 'rule.host.region')!;
  const later: Ruleset = {
    ...BASELINE_RULESET,
    version: '1.1.0',
    rules: [
      ...BASELINE_RULESET.rules,
      {
        ...region,
        id: 'rule.host.region.any',
        applies_when: {
          op: 'exists',
          value: {
            ref: {
              scope: 'selection',
              kind: 'hosting_platform',
              role: 'primary',
              pointer: '/id',
            },
          },
        },
      },
    ],
  };
  const managed = firstRows('managed');
  const build = { ...managed, locks: { ...managed.locks, ruleset_version: later.version } };

  const serve = (getRuleset: Providers['catalog']['getRuleset']) => (p: Providers) => {
    (p as { mode: string }).mode = 'http';
    p.compatibility.evaluate = async () => evaluate(build, later);
    p.catalog.getRuleset = getRuleset;
  };

  it('judges coverage with the ruleset the report names', async () => {
    expect(
      evaluate(build, later).findings.find((f) => f.rule_id === 'rule.host.region.any')?.outcome,
    ).toBe('pass');
    show(
      build,
      <SharedBuildPage />,
      serve(async (ref) => (ref?.version === later.version ? later : BASELINE_RULESET)),
    );
    const status = await screen.findByTestId('overall-status');
    await waitFor(() => expect(status).toHaveTextContent(/checks pass/));
    expect(document.body).not.toHaveTextContent('Not fully checked');
  });

  it('says coverage is unavailable when that ruleset cannot be loaded', async () => {
    show(
      build,
      <SharedBuildPage />,
      serve((ref) => (ref ? Promise.reject(new Error('gone')) : Promise.resolve(BASELINE_RULESET))),
    );
    const status = await screen.findByTestId('overall-status');
    await waitFor(() =>
      expect(status).toHaveTextContent(
        'Not fully checked — rule coverage is unavailable because ruleset rules.core.1 1.1.0 could not be loaded',
      ),
    );
    expect(status).not.toHaveTextContent('no rule covers');
  });
});
