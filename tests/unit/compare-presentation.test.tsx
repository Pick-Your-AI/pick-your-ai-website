/*
 * Component comparison presentation (review 5591558191, findings 4, 5 and 6).
 *
 *  - the cost row keeps the pricing qualifiers (a partial estimate is a lower bound, `Included*`
 *    keeps its asterisk) instead of reducing the amount to a bare number;
 *  - selections the catalog's compare tray accepted across tiers are rendered, not silently dropped;
 *  - an explicitly cleared comparison stays empty (`ids=`), rather than being refilled with the
 *    tier's defaults as if it were a first visit.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { assertContract } from '../../src/contracts/validation';
import { DataContext } from '../../src/app/data-context';
import { ToastProvider } from '../../src/components/feedback';
import { createFixtureProviders } from '../../src/data/fixture/providers';
import { createDraft, setEnabled, updateSettings } from '../../src/domain/build';
import ComparePage from '../../src/pages/ComparePage';
import { BY_ID, NOW, apiChat } from './scenarios';

vi.mock('../../src/app/builder-context', () => ({ useBuilder: vi.fn() }));

const { useBuilder } = await import('../../src/app/builder-context');

/** The URL is part of the contract here: `ids=` (cleared) must stay distinct from no `ids`. */
function UrlProbe() {
  const location = useLocation();
  return <output data-testid="url">{location.search}</output>;
}

function show(
  path: string,
  { omitFirstDescription = false, customLicenseComparison = false, secondBuild = apiChat() } = {},
) {
  const first = { ...apiChat(), revision: 1 };
  const second = { ...secondBuild, revision: 2 };
  const draft = { ...createDraft(second), revisions: [first, second] };
  const providers = createFixtureProviders({ now: () => NOW });
  if (omitFirstDescription) {
    const snapshot = providers.catalog.getSnapshot.bind(providers.catalog);
    vi.spyOn(providers.catalog, 'getSnapshot').mockImplementation(async () => {
      const catalog = await snapshot();
      return {
        ...catalog,
        items: catalog.items.map((item) => {
          if (item.id !== 'demo.workload.support-chat') return item;
          const copy = { ...item };
          delete copy.description;
          return copy;
        }),
      };
    });
  }
  if (customLicenseComparison) {
    const snapshot = providers.catalog.getSnapshot.bind(providers.catalog);
    vi.spyOn(providers.catalog, 'getSnapshot').mockImplementation(async () => {
      const catalog = await snapshot();
      return assertContract('CatalogSnapshot', {
        ...catalog,
        items: catalog.items.map((item) =>
          ['demo.workload.support-chat', 'demo.workload.document-qa'].includes(item.id)
            ? {
                ...item,
                billing_class: 'free',
                license: {
                  spdx_id: item.id === 'demo.workload.support-chat' ? 'MIT' : 'LicenseRef-MIT',
                },
              }
            : item,
        ),
      });
    });
  }
  vi.spyOn(providers.builds, 'get').mockImplementation(async (id) =>
    createDraft({ ...(id === 'build.test.a' ? first : second), id }),
  );
  vi.mocked(useBuilder).mockReturnValue({
    draft,
    ready: true,
    catalogById: BY_ID,
    lastChange: null,
    saveState: { status: 'saved' },
    apply: vi.fn(),
    startNew: vi.fn(),
    open: vi.fn(),
    restore: vi.fn(),
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <DataContext.Provider value={providers}>
        <MemoryRouter initialEntries={[path]}>
          <ToastProvider>
            <ComparePage />
            <UrlProbe />
          </ToastProvider>
        </MemoryRouter>
      </DataContext.Provider>
    </QueryClientProvider>,
  );
}

const costRow = async () => {
  const table = await screen.findByRole('table');
  return within(table).getByRole('row', { name: /Est\. cost/ });
};

describe('component comparison', () => {
  it.each([
    'demo~workload~support-chat,demo~workload~document-qa',
    'demo~workload~document-qa,demo~workload~support-chat',
  ])('marks absent and present descriptions as different in either order: %s', async (ids) => {
    show(`/compare?ids=${ids}`, { omitFirstDescription: true });
    const table = await screen.findByRole('table');
    const row = within(table).getByRole('row', { name: /What it is/ });
    expect(row).toHaveTextContent('No description recorded');
    expect(row.querySelector('.diffmark')).not.toBeNull();
    for (const cell of within(row).getAllByRole('cell').slice(0, 2)) {
      expect(cell).toHaveClass('is-diff');
    }
  });

  it('distinguishes a custom license reference from the matching standard identifier', async () => {
    show('/compare?ids=demo~workload~support-chat,demo~workload~document-qa', {
      customLicenseComparison: true,
    });
    const table = await screen.findByRole('table');
    const row = within(table).getByRole('row', { name: /Licence/ });
    expect(within(row).getByText('MIT', { exact: true })).toBeInTheDocument();
    expect(within(row).getByText('LicenseRef-MIT', { exact: true })).toBeInTheDocument();
    expect(row.querySelector('.diffmark')).not.toBeNull();
  });

  it('keeps the lower-bound marker and the unpriced caveat', async () => {
    // Aurora Mini's output-token rate is expired, so its support-chat price is a lower bound.
    show('/compare?ids=demo~model~aurora-mini,demo~model~aurora-large');
    const row = await costRow();
    expect(row).toHaveTextContent('≥ $14.40');
    expect(row).toHaveTextContent('partial');
    expect(row).toHaveTextContent('$324');
    // The explanation behind the marker is reachable, not lost.
    expect(
      within(row)
        .getByText(/≥\s*\$14\.40/)
        .closest('[title]')
        ?.getAttribute('title'),
    ).toMatch(/Lower bound/);
  });

  it('keeps the Included* qualifier instead of flattening it to a bare amount', async () => {
    show('/compare?ids=demo~guardrail~shield,demo~guardrail~pii-filter');
    const row = await costRow();
    expect(within(row).getAllByText('Included*')).toHaveLength(2);
    expect(row).not.toHaveTextContent(/^\$0/);
  });

  it('renders comparison selections from different tiers', async () => {
    // Both ids are accepted by the catalog's compare tray, which is not tier-scoped.
    show('/compare?ids=demo~model~aurora-mini,demo~accelerator~c24');
    expect(await screen.findByRole('link', { name: 'Demo Aurora Mini' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Demo C24 GPU' })).toBeInTheDocument();
    expect(screen.queryAllByText('Empty slot')).toHaveLength(1);
    // The out-of-layer product is labelled with its own layer in the slot picker.
    expect(
      screen.getAllByRole('option', { name: /Demo C24 GPU — .*\(T2 / }).length,
    ).toBeGreaterThan(0);
  });

  it('resolves every accelerator reference in hosting comparisons', async () => {
    show('/compare?ids=demo~hosting_platform~nimbus-cloud,demo~hosting_platform~onprem-rack');
    const table = await screen.findByRole('table');
    const row = within(table).getByRole('row', { name: /Accelerator/ });
    expect(row).toHaveTextContent('Demo C24 GPU');
    expect(row).toHaveTextContent('Demo C80 GPU');
    expect(row).toHaveTextContent('Demo R48 Accelerator');
    expect(row).not.toHaveTextContent('demo.accelerator.');
    expect(row.querySelector('.is-diff')).not.toBeNull();
  });

  it('links each compared component to its catalog address, not an underscore copy of it', async () => {
    show('/compare?ids=demo~hosting_platform~nimbus-cloud,demo~hosting_platform~onprem-rack');
    const table = await screen.findByRole('table');
    const hrefs = within(table)
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'))
      .filter((href) => href?.startsWith('/catalog/'));
    expect(hrefs).toContain('/catalog/hosting-platform/demo~hosting_platform~nimbus-cloud');
    expect(hrefs.filter((href) => href?.startsWith('/catalog/hosting_platform'))).toEqual([]);
  });

  it('resolves data-source reference arrays in knowledge-base comparisons', async () => {
    show('/compare?ids=demo~knowledge_base~policies,demo~knowledge_base~customers');
    const table = await screen.findByRole('table');
    const row = within(table).getByRole('row', { name: /Data source/ });
    expect(row).toHaveTextContent('Demo Policy File Share');
    expect(row).toHaveTextContent('Demo CRM Connector');
    expect(row).not.toHaveTextContent('demo.data_source.');
  });

  it('keeps an explicitly cleared comparison empty', async () => {
    // `ids=` is the explicit "cleared" form; a missing `ids` means "first visit" and seeds defaults.
    show('/compare?layer=T1&ids=');
    expect(await screen.findAllByText('Empty slot')).toHaveLength(3);
    expect(screen.queryByRole('link', { name: /Demo Aurora Large/ })).toBeNull();
    for (const select of screen.getAllByRole('combobox')) {
      expect(select).toHaveValue('');
    }
  });

  it('does not refill the slots after the last one is cleared', async () => {
    show('/compare?ids=demo~model~aurora-large');
    expect(await screen.findByRole('link', { name: 'Demo Aurora Large' })).toBeInTheDocument();

    // "Choose a component…" is the empty option: clearing the last populated slot must persist.
    const selects = screen.getAllByRole('combobox');
    await userEvent.selectOptions(selects[0]!, '');

    expect(screen.getByTestId('url')).toHaveTextContent('ids=');
    expect(screen.getAllByText('Empty slot')).toHaveLength(3);
    // The old behaviour deleted `ids`, so the defaults were seeded again after the clear.
    expect(screen.queryByRole('link', { name: 'Demo Aurora Large' })).toBeNull();
  });
});

describe('evaluation coverage and build comparison structure', () => {
  it.each(['/compare?revisions=1,2', '/compare?builds=build.test.a,build.test.b'])(
    'treats a cleared and restored setting as unchanged on %s',
    async (path) => {
      const cleared = updateSettings(apiChat(), 'sel_workload', { requests_per_day: '' });
      const restored = updateSettings(cleared, 'sel_workload', { requests_per_day: 2000 });
      show(path, { secondBuild: restored });
      expect(await screen.findByText('The selections are identical.')).toBeInTheDocument();
    },
  );

  it('names the setting that changed when the selected component stayed the same', async () => {
    const secondBuild = updateSettings(apiChat(), 'sel_workload', { requests_per_day: 0 });
    show('/compare?revisions=1,2', { secondBuild });
    const table = await screen.findByRole('table', { name: 'Selections compared between A and B' });
    const row = within(table).getByRole('row', { name: /Settings changed/ });
    expect(row).toHaveTextContent('Requests per day');
    expect(row).not.toHaveTextContent('Concurrency');
  });

  it('reports a removed field and an enabled state change together', async () => {
    const cleared = updateSettings(apiChat(), 'sel_workload', { requests_per_day: '' });
    show('/compare?revisions=1,2', { secondBuild: setEnabled(cleared, 'sel_workload', false) });
    const row = await screen.findByRole('row', { name: /Settings changed/ });
    expect(row).toHaveTextContent('Enabled, Requests per day');
  });

  it('shows offline and online evaluation coverage in the comparison', async () => {
    show('/compare?ids=demo~evaluation_suite~quality-gate');
    const table = await screen.findByRole('table');
    expect(within(table).getByRole('row', { name: /^Mode / })).toHaveTextContent('Both');
    expect(table).not.toHaveTextContent('API or local');
  });

  it.each([
    '/compare?revisions=1,2',
    '/compare?builds=build.test.a,build.test.b',
    '/compare?revisions=1',
    '/compare?builds=build.test.a',
  ])('keeps one page heading and wrapper for %s', async (path) => {
    const { container } = show(path);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'Compare builds' })).toBeInTheDocument();
    expect(container.querySelector('.app-page.parts-page > .container')).not.toBeNull();
    if (path.includes(',2') || path.includes(',build.')) {
      await screen.findByRole('heading', { name: 'Estimated cost' });
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    }
  });
});
