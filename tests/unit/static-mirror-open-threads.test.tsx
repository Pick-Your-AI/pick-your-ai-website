/*
 * Regressions for the review threads still open on PR #343:
 *  - a failed snapshot fetch was reported as "this deployment does not publish it";
 *  - one synthetic record anywhere in the catalog labelled every list, and every cost, synthetic.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { useBuilder } from '../../src/app/builder-context';
import { DataContext } from '../../src/app/data-context';
import { ToastProvider } from '../../src/components/feedback';
import type { CatalogItem } from '../../src/contracts';
import { DEMO_CATALOG } from '../../src/data/fixture/catalog';
import { DEMO_PRICEBOOK } from '../../src/data/fixture/pricebook';
import { createFixtureProviders } from '../../src/data/fixture/providers';
import { createHttpProviders } from '../../src/data/http/providers';
import { createBuild, createDraft } from '../../src/domain/build';
import { PartList } from '../../src/features/catalog/PartList';
import { costShort } from '../../src/lib/item-cost';
import { NOW } from './scenarios';

vi.mock('../../src/app/builder-context', () => ({ useBuilder: vi.fn() }));

const SNAPSHOT = 'catalog.pilot.open-1';
const PRICEBOOK = 'prices.pilot.1';

describe('a failed snapshot fetch is not reported as an unpublished snapshot', () => {
  const providers = (snapshotResponse: () => Promise<Response>) =>
    createHttpProviders({
      baseUrl: '/v1',
      catalogSnapshotId: SNAPSHOT,
      pricebookId: PRICEBOOK,
      staticMirror: true,
      fetch: (input: RequestInfo | URL) => {
        const path = String(input).split('?')[0]!;
        if (path.includes('/catalog/snapshots/')) return snapshotResponse();
        return Promise.resolve(new Response(readFileSync(join(process.cwd(), 'public', path))));
      },
    });
  const build = createBuild({ catalogSnapshotId: SNAPSHOT, pricebookId: PRICEBOOK });

  it.each([
    ['network', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['http', () => Promise.resolve(new Response('{}', { status: 503 }))],
    ['malformed', () => Promise.resolve(new Response('not json'))],
    ['unsupported', () => Promise.resolve(new Response('{}', { status: 404 }))],
  ] as const)('surfaces a %s error from evaluation, options and pricing', async (kind, respond) => {
    const p = providers(respond);
    await expect(p.compatibility.evaluate(build)).rejects.toMatchObject({ kind });
    await expect(p.compatibility.compatibleOptions(build, 'model')).rejects.toMatchObject({ kind });
    await expect(p.pricing.estimate(build)).rejects.toMatchObject({ kind });
  });
});

describe('synthetic labels describe the records and prices on screen', () => {
  const sourced = (item: CatalogItem): CatalogItem => ({
    ...item,
    tags: (item.tags ?? []).filter((tag) => tag !== 'synthetic'),
  });
  async function renderModels(
    isSourced: (item: CatalogItem, index: number) => boolean,
    pricebookId: string,
  ) {
    let models = 0;
    const items = DEMO_CATALOG.items.map((item) =>
      item.kind === 'model' && isSourced(item, models++) ? sourced(item) : item,
    );
    const catalog = { ...DEMO_CATALOG, items };
    const build = createBuild({ catalogSnapshotId: catalog.id, pricebookId });
    vi.mocked(useBuilder).mockReturnValue({
      draft: createDraft(build),
      ready: true,
      catalogById: new Map(items.map((item) => [item.id, item])),
      lastChange: null,
      saveState: { status: 'saved' },
      apply: vi.fn(),
      startNew: vi.fn(),
      open: vi.fn(),
      restore: vi.fn(),
    });
    const providers = createFixtureProviders({ now: () => NOW });
    vi.spyOn(providers.catalog, 'getSnapshot').mockResolvedValue(catalog);
    vi.spyOn(providers.pricing, 'getPricebook').mockResolvedValue({
      ...DEMO_PRICEBOOK,
      id: pricebookId,
    });
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}
      >
        <DataContext.Provider value={providers}>
          <MemoryRouter initialEntries={['/catalog/model?show=all']}>
            <ToastProvider>
              <PartList mode="kind" kind="model" />
            </ToastProvider>
          </MemoryRouter>
        </DataContext.Provider>
      </QueryClientProvider>,
    );
    return (await screen.findByRole('table')).querySelector('caption')!.textContent;
  }

  it('does not call sourced rows synthetic because another kind has fixtures', async () => {
    expect(await renderModels(() => true, PRICEBOOK)).toContain('configured catalog');
    expect(screen.getByText(/Estimates from the configured pricebook/)).toBeInTheDocument();
    expect(screen.queryByText(/Synthetic demo estimates/)).not.toBeInTheDocument();
  });

  it('says so when the listed rows mix sourced and synthetic records', async () => {
    expect(await renderModels((_, index) => index === 0, PRICEBOOK)).toContain(
      'includes synthetic demo records',
    );
  });

  it('keeps the synthetic labels for the bundled demo data', async () => {
    expect(await renderModels(() => false, DEMO_PRICEBOOK.id)).toContain('synthetic demo catalog');
    expect(screen.getByText(/Synthetic demo estimates/)).toBeInTheDocument();
  });

  it('calls a complete total synthetic only when the demo pricebook priced it', () => {
    const cost = (pricebook_id: string) =>
      costShort({
        coverage: 'complete',
        currency: 'USD',
        line_items: [{}],
        period_days: 30,
        pricebook_id,
        total: { amount: '5.00', currency: 'USD' },
        unpriced_selection_ids: [],
      } as unknown as Parameters<typeof costShort>[0]).note;
    expect(cost(DEMO_PRICEBOOK.id)).toContain('synthetic estimate');
    expect(cost(PRICEBOOK)).not.toContain('synthetic');
  });
});
