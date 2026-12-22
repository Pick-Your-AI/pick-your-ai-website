/*
 * The published ruleset reads hosting, accelerator and engine picks only in self-hosted mode. In
 * hybrid and managed mode a report with no failure says nothing about them, so no page may present
 * it as a compatibility pass.
 */
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { DataContext } from '../../src/app/data-context';
import { BASELINE_RULESET } from '../../src/contracts';
import { STARTERS } from '../../src/data/fixture/starters';
import { createFixtureProviders } from '../../src/data/fixture/providers';
import { createDraft } from '../../src/domain/build';
import { evaluateBuild } from '../../src/domain/evaluator';
import { uncheckedKinds } from '../../src/features/builder/analysis';
import BuilderPage from '../../src/features/builder/BuilderPage';
import BuildSummaryPage from '../../src/pages/BuildSummaryPage';
import { buildWith, BY_ID, CATALOG, NOW, selfHosted } from './scenarios';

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

const evaluate = (build: ReturnType<typeof buildWith>) =>
  evaluateBuild({
    build,
    catalog: CATALOG,
    ruleset: BASELINE_RULESET,
    resourceEstimate: null,
    costEstimate: null,
  });

const unchecked = (build: ReturnType<typeof buildWith>) =>
  uncheckedKinds(build, BY_ID, evaluate(build), BASELINE_RULESET);

function show(build: ReturnType<typeof buildWith>, page: React.ReactNode) {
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
      <DataContext.Provider value={createFixtureProviders({ now: () => NOW })}>
        <MemoryRouter>{page}</MemoryRouter>
      </DataContext.Provider>
    </QueryClientProvider>,
  );
}

describe('infrastructure picks no rule examined', () => {
  it.each([
    ['hybrid', ['hosting_platform', 'accelerator', 'inference_engine']],
    ['managed', ['hosting_platform']],
  ] as const)('are named in %s mode, where no rule fails', (mode, kinds) => {
    const build = firstRows(mode);
    // The gap itself: the same picks fail three rules in self-hosted mode.
    expect(evaluate(build).summary).toMatchObject({ failed: 0, unknown: 0 });
    expect(evaluate(firstRows('self-hosted')).summary.failed).toBeGreaterThan(0);
    expect(unchecked(build)).toEqual(kinds);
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

  it('leave a self-hosted or API verdict as it was', async () => {
    show(STARTERS[0]!.build(), <BuilderPage />);
    const status = await screen.findByTestId('overall-status');
    await waitFor(() => expect(status).toHaveTextContent('Compatible (rules pass)'));
  });
});
