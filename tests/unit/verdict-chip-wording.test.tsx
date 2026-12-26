/*
 * docs/PRODUCT.md and GLOSSARY.md: "Compatible" is never shown unqualified. The option verdict
 * `compatible` counts only the failures a pick adds. A failure the build already has can remain, and
 * a rule that is Unknown for every option of a kind does not count against any of them, so the words
 * are "No new rule failures" wherever the verdict is shown.
 */
import { render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';
import { DataContext } from '../../src/app/data-context';
import { useBuilder } from '../../src/app/builder-context';
import { ToastProvider } from '../../src/components/feedback';
import { CompatChip, CompatFilter } from '../../src/components/parts';
import { VerdictBadge } from '../../src/components/status';
import { BASELINE_RULESET } from '../../src/contracts';
import { createFixtureProviders } from '../../src/data/fixture/providers';
import { addOrReplace, createDraft, removeSelection } from '../../src/domain/build';
import { evaluateBuild } from '../../src/domain/evaluator';
import { PartList } from '../../src/features/catalog/PartList';
import { apiChat, BY_ID, CATALOG, item, NOW } from './scenarios';

vi.mock('../../src/app/builder-context', () => ({ useBuilder: vi.fn() }));

it('words the compatible verdict the same way on the chip, the filter and the badge', () => {
  const { container } = render(
    <>
      <div data-testid="chip">
        <CompatChip verdict="compatible" />
      </div>
      <div data-testid="badge">
        <VerdictBadge verdict="compatible" />
      </div>
    </>,
  );
  expect(screen.getByTestId('chip')).toHaveTextContent(/^No new rule failures$/);
  expect(screen.getByTestId('badge')).toHaveTextContent(/^No new rule failures$/);
  expect(container).not.toHaveTextContent(/\bCompatible\b/);
});

it('keeps the other two verdict words', () => {
  render(
    <>
      <CompatChip verdict="incompatible" />
      <CompatChip verdict="unknown" />
    </>,
  );
  expect(screen.getByText('Incompatible')).toBeInTheDocument();
  expect(screen.getByText('Unknown')).toBeInTheDocument();
});

it('names the filter option the same way', () => {
  render(
    <CompatFilter
      buckets={[
        { key: 'compatible', count: 3 },
        { key: 'unknown', count: 1 },
        { key: 'incompatible', count: 2 },
      ]}
      value={['compatible', 'unknown']}
      onChange={() => {}}
      total={6}
    />,
  );
  expect(screen.getByRole('checkbox', { name: /^No new rule failures/ })).toBeChecked();
  expect(screen.queryByRole('checkbox', { name: /^Compatible/ })).toBeNull();
});

it('claims no more than that when a failure the build already has outlasts the pick', async () => {
  // No workload is chosen, so rule.required.foundation fails with or without this model.
  const build = removeSelection(apiChat(), 'sel_workload');
  const model = item('model', 'aurora-large');
  const report = evaluateBuild({
    build: addOrReplace(build, model, BY_ID),
    catalog: CATALOG,
    ruleset: BASELINE_RULESET,
    resourceEstimate: null,
    costEstimate: null,
  });
  expect(report.findings.filter((f) => f.outcome === 'fail').map((f) => f.rule_id)).toEqual([
    'rule.required.foundation',
  ]);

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
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}
    >
      <DataContext.Provider value={createFixtureProviders({ now: () => NOW })}>
        <MemoryRouter initialEntries={['/catalog/model?show=compatible']}>
          <ToastProvider>
            <PartList mode="kind" kind="model" />
          </ToastProvider>
        </MemoryRouter>
      </DataContext.Provider>
    </QueryClientProvider>,
  );
  const row = (await screen.findByRole('link', { name: model.name })).closest('tr')!;
  expect(within(row).getByText('No new rule failures')).toBeInTheDocument();
  expect(screen.getByText(/ products · /)).toHaveTextContent(/with no new rule failures/);
  // The removable filter uses the checkbox's words, not the URL value.
  expect(
    screen.getByRole('button', { name: 'Remove filter Outcome: No new rule failures' }),
  ).toBeInTheDocument();
});
