/*
 * Review findings on #343: FirstRunPanel starter cards must rebase onto this deployment's locks
 * (as the Home/Templates starter paths do), and the cost footer must name the pricebook actually
 * loaded instead of always claiming the synthetic demo pricebook.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { useBuilder } from '../../src/app/builder-context';
import { DataContext } from '../../src/app/data-context';
import type { BuildSnapshot } from '../../src/contracts';
import { ToastProvider } from '../../src/components/feedback';
import { DEMO_PRICEBOOK } from '../../src/data/fixture/pricebook';
import { createFixtureProviders } from '../../src/data/fixture/providers';
import { createBuild, createDraft } from '../../src/domain/build';
import BuilderPage from '../../src/features/builder/BuilderPage';
import { pricebookLabel } from '../../src/lib/catalog-view';
import { BY_ID, NOW, apiChat } from './scenarios';

vi.mock('../../src/app/builder-context', () => ({ useBuilder: vi.fn() }));

function show(build: BuildSnapshot, providers = createFixtureProviders({ now: () => NOW })) {
  const startNew = vi.fn();
  vi.mocked(useBuilder).mockReturnValue({
    draft: createDraft(build),
    ready: true,
    catalogById: BY_ID,
    lastChange: null,
    saveState: { status: 'saved' },
    apply: vi.fn(),
    startNew,
    open: vi.fn(),
    restore: vi.fn(),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <DataContext.Provider value={providers}>
        <MemoryRouter>
          <ToastProvider>
            <BuilderPage />
          </ToastProvider>
        </MemoryRouter>
      </DataContext.Provider>
    </QueryClientProvider>,
  );
  return { startNew };
}

describe('FirstRunPanel starter cards', () => {
  it('rebase the starter onto this deployment like the other static-mirror start paths', async () => {
    const { startNew } = show(
      createBuild({ id: 'build.empty', catalogSnapshotId: 'catalog.demo.1' }),
    );
    const card = await screen.findByRole('button', { name: /Customer support chat/ });
    await userEvent.click(card);
    expect(startNew).toHaveBeenCalledTimes(1);
    expect(startNew.mock.calls[0]![2]).toEqual({ rebase: true });
  });
});

describe('builder pricebook footer', () => {
  it('labels the bundled demo pricebook as synthetic', async () => {
    show(apiChat());
    expect(await screen.findByText(/Not a quote · synthetic demo pricebook/)).toBeInTheDocument();
  });

  it('names a sourced pricebook instead of calling it synthetic', async () => {
    const providers = createFixtureProviders({ now: () => NOW });
    vi.spyOn(providers.pricing, 'getPricebook').mockResolvedValue({
      ...DEMO_PRICEBOOK,
      id: 'prices.pilot.1',
    });
    const base = apiChat();
    show({ ...base, locks: { ...base.locks, pricebook_id: 'prices.pilot.1' } }, providers);
    expect(await screen.findByText(/Not a quote · pricebook prices\.pilot\.1/)).toBeInTheDocument();
    expect(screen.queryByText(/synthetic demo pricebook/)).not.toBeInTheDocument();
  });

  it('pricebookLabel is source-aware', () => {
    expect(pricebookLabel(DEMO_PRICEBOOK)).toBe('synthetic demo pricebook');
    expect(pricebookLabel({ id: 'prices.pilot.1' })).toBe('pricebook prices.pilot.1');
    expect(pricebookLabel(undefined)).toBe('pricebook not loaded');
  });
});
