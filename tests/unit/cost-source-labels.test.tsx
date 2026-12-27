/*
 * Cost wording outside the catalog and builder must also follow the pricebook that priced it
 * (review of 1e3a520 on PR #343): a sourced pricebook is not "synthetic demo" data.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { useBuilder } from '../../src/app/builder-context';
import { DataContext } from '../../src/app/data-context';
import { validatorsReady } from '../../src/contracts';
import { DEMO_PRICEBOOK } from '../../src/data/fixture/pricebook';
import { createFixtureProviders } from '../../src/data/fixture/providers';
import { createDraft } from '../../src/domain/build';
import { encodeShareFragment } from '../../src/domain/share';
import { costHeadline } from '../../src/features/builder/analysis';
import BuildSummaryPage from '../../src/pages/BuildSummaryPage';
import SharedBuildPage from '../../src/pages/SharedBuildPage';
import { apiChat, BY_ID, NOW } from './scenarios';

vi.mock('../../src/app/builder-context', () => ({ useBuilder: vi.fn() }));

const SOURCED = 'prices.pilot.1';

describe.each(['summary', 'shared'] as const)('%s cost labels', (page) => {
  it.each([
    [DEMO_PRICEBOOK.id, true, true],
    [SOURCED, false, true],
    // The lock is optional; the estimate still names the pricebook that priced it.
    [SOURCED, false, false],
  ])('follow pricebook %s (synthetic: %s, locked: %s)', async (pricebookId, synthetic, locked) => {
    await validatorsReady;
    const original = apiChat();
    const build = { ...original, locks: { ...original.locks, pricebook_id: pricebookId } };
    if (!locked) delete (build.locks as { pricebook_id?: string }).pricebook_id;
    const providers = createFixtureProviders({ now: () => NOW });
    const estimate = await providers.pricing.estimate(original);
    vi.spyOn(providers.pricing, 'estimate').mockResolvedValue({
      ...estimate,
      pricebook_id: pricebookId,
    });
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
        <DataContext.Provider value={providers}>
          <MemoryRouter initialEntries={[`/shared#${encodeShareFragment(build, 'fixture')}`]}>
            {page === 'summary' ? <BuildSummaryPage /> : <SharedBuildPage />}
          </MemoryRouter>
        </DataContext.Provider>
      </QueryClientProvider>,
    );
    const stack = await screen.findByTestId('stack-status');
    if (synthetic) {
      expect(stack).toHaveTextContent('Estimates are synthetic demo data');
      expect(await screen.findByText(/Synthetic demo prices/)).toBeInTheDocument();
    } else {
      await waitFor(() =>
        expect(stack).toHaveTextContent('Estimates use the configured pricebook'),
      );
      if (page === 'summary')
        expect(await screen.findByText(/Prices from pricebook prices\.pilot\.1/)).toBeVisible();
      expect(screen.queryByText(/Synthetic demo prices/)).not.toBeInTheDocument();
    }
  });
});

it('names a complete estimate synthetic only for the demo pricebook', async () => {
  const cost = await createFixtureProviders({ now: () => NOW }).pricing.estimate(apiChat());
  const complete = { ...cost, coverage: 'complete' as const };
  expect(costHeadline(complete).detail).toContain('Synthetic estimate');
  expect(costHeadline({ ...complete, pricebook_id: SOURCED }).detail).not.toMatch(/synthetic/i);
});
