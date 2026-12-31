/* Which pages and searches are reported, seen from the app: docs/ANALYTICS.md. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useBuilder } from '../../src/app/builder-context';
import { DataContext } from '../../src/app/data-context';
import { RouteAnalytics } from '../../src/components/layout';
import { ToastProvider } from '../../src/components/feedback';
import { createFixtureProviders } from '../../src/data/fixture/providers';
import { createDraft } from '../../src/domain/build';
import ComponentDetailPage from '../../src/features/catalog/ComponentDetailPage';
import { PartList } from '../../src/features/catalog/PartList';
import { BY_ID, NOW, apiChat } from './scenarios';

vi.mock('../../src/app/builder-context', () => ({ useBuilder: vi.fn() }));

const event = vi.fn();
const pageView = vi.fn();

beforeEach(() => {
  event.mockClear();
  pageView.mockClear();
  vi.stubGlobal('pyaiAnalytics', { event, pageView });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function show(path: string) {
  vi.mocked(useBuilder).mockReturnValue({
    draft: createDraft(apiChat()),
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
  render(
    <QueryClientProvider client={client}>
      <DataContext.Provider value={createFixtureProviders({ now: () => NOW })}>
        <MemoryRouter initialEntries={[path]}>
          <ToastProvider>
            <RouteAnalytics />
            <Link to="/catalog/model?q=aurora">restored search</Link>
            <Routes>
              <Route path="/catalog/:kindSlug" element={<PartList mode="kind" kind="model" />} />
              <Route path="/catalog/:kindSlug/:itemSlug" element={<ComponentDetailPage />} />
            </Routes>
          </ToastProvider>
        </MemoryRouter>
      </DataContext.Provider>
    </QueryClientProvider>,
  );
  return client;
}

const titles = () =>
  pageView.mock.calls.map(([entry]) => (entry as { page_title: string }).page_title);

describe('page views', () => {
  it.each([
    ['/catalog/model', 'AI Model catalog — Pick Your AI'],
    ['/catalog/model/demo~model~aurora-large', 'Demo Aurora Large — AI Model — Pick Your AI'],
    ['/catalog/model/does-not-exist', 'Page not found — Pick Your AI'],
  ])('reports %s once, as "%s"', async (path, title) => {
    const client = show(path);
    await waitFor(() => expect(titles()).toEqual([title]));
    await client.refetchQueries();
    expect(titles()).toEqual([title]);
  });
});

describe('catalog search', () => {
  it('reports typed text once, and not a search restored from the address', async () => {
    show('/catalog/model?q=aurora');
    const box = await screen.findByRole('searchbox');
    vi.useFakeTimers();
    vi.advanceTimersByTime(5000);
    expect(event).not.toHaveBeenCalled();

    fireEvent.change(box, { target: { value: 'aurora l' } });
    fireEvent.change(box, { target: { value: 'aurora la' } });
    vi.advanceTimersByTime(5000);
    expect(event).toHaveBeenCalledTimes(1);
    expect(event.mock.calls[0]![0]).toMatchObject({
      event: 'search',
      search_term: 'aurora large',
    });
  });

  it('does not report a restored search after a short typed one', async () => {
    show('/catalog/model');
    const box = await screen.findByRole('searchbox');
    vi.useFakeTimers();
    fireEvent.change(box, { target: { value: 'au' } });
    fireEvent.click(screen.getByRole('link', { name: 'restored search' }));
    expect(box).toHaveValue('aurora');
    vi.advanceTimersByTime(5000);
    expect(event).not.toHaveBeenCalled();
  });
});
