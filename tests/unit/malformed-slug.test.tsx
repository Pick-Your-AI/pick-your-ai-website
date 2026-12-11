/*
 * A catalog link with a stray "%" (for example a mistyped or cut URL) must not crash the page.
 * Before this fix, slugToId called decodeURIComponent on the router's already-decoded value and
 * threw "URI malformed", so the visitor saw the error screen instead of a 404 or an empty slot.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { useBuilder } from '../../src/app/builder-context';
import { DataContext } from '../../src/app/data-context';
import { ToastProvider } from '../../src/components/feedback';
import { createFixtureProviders } from '../../src/data/fixture/providers';
import { createDraft } from '../../src/domain/build';
import ComponentDetailPage from '../../src/features/catalog/ComponentDetailPage';
import { slugToId } from '../../src/lib/catalog-view';
import { BY_ID, NOW, apiChat } from './scenarios';

vi.mock('../../src/app/builder-context', () => ({ useBuilder: vi.fn() }));

describe('slugToId', () => {
  it('maps a slug back to its catalog id', () => {
    expect(slugToId('demo~model~aurora-mini')).toBe('demo.model.aurora-mini');
  });

  it.each(['100%', '%E0%A4%A', 'demo~model~50%off'])('does not throw for "%s"', (slug) => {
    expect(() => slugToId(slug)).not.toThrow();
  });
});

describe('component detail with a malformed item slug', () => {
  it.each(['/catalog/model/100%25', '/catalog/model/%E0%A4%A'])(
    'shows the 404 page for %s',
    async (path) => {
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
      const providers = createFixtureProviders({ now: () => NOW });
      const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
      render(
        <QueryClientProvider client={client}>
          <DataContext.Provider value={providers}>
            <MemoryRouter initialEntries={[path]}>
              <ToastProvider>
                <Routes>
                  <Route path="/catalog/:kindSlug/:itemSlug" element={<ComponentDetailPage />} />
                </Routes>
              </ToastProvider>
            </MemoryRouter>
          </DataContext.Provider>
        </QueryClientProvider>,
      );
      expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    },
  );
});
