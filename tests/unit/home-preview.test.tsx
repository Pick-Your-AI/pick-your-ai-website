import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { DataContext } from '../../src/app/data-context';
import { useBuilder } from '../../src/app/builder-context';
import { ToastProvider } from '../../src/components/feedback';
import { createFixtureProviders } from '../../src/data/fixture/providers';
import HomePage from '../../src/pages/HomePage';
import TemplatesPage from '../../src/pages/TemplatesPage';
import { NOW } from './scenarios';

vi.mock('../../src/app/builder-context', () => ({ useBuilder: vi.fn() }));
// The home page's story reads media queries; its carving section observes visibility and size.
vi.stubGlobal('matchMedia', (query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
}));
vi.stubGlobal(
  'IntersectionObserver',
  class {
    observe() {}
    disconnect() {}
  },
);
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    disconnect() {}
  },
);

function setup(page = <HomePage />, mode: 'fixture' | 'http' = 'fixture') {
  const providers = createFixtureProviders({ now: () => NOW });
  providers.mode = mode;
  vi.mocked(useBuilder).mockReturnValue({ startNew: vi.fn() } as unknown as ReturnType<
    typeof useBuilder
  >);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, retryDelay: 0, gcTime: 0 } },
  });
  const mount = () =>
    render(
      <QueryClientProvider client={client}>
        <DataContext.Provider value={providers}>
          <MemoryRouter>
            <ToastProvider>{page}</ToastProvider>
          </MemoryRouter>
        </DataContext.Provider>
      </QueryClientProvider>,
    );
  return { providers, mount };
}

describe('HTTP catalog starter isolation', () => {
  it.each(['home', 'templates'])(
    'does not offer or analyze fixture starters on %s',
    async (page) => {
      const { providers, mount } = setup(
        page === 'home' ? <HomePage /> : <TemplatesPage />,
        'http',
      );
      const estimate = vi.spyOn(providers.pricing, 'estimate');
      const resources = vi.spyOn(providers.resources, 'estimate');
      const evaluate = vi.spyOn(providers.compatibility, 'evaluate');
      mount();
      await waitFor(() =>
        expect(screen.queryByText('Loading starter builds…')).not.toBeInTheDocument(),
      );
      expect(document.querySelector('.template-card, .template-showcase')).toBeNull();
      expect(estimate).not.toHaveBeenCalled();
      expect(resources).not.toHaveBeenCalled();
      expect(evaluate).not.toHaveBeenCalled();
      if (page === 'templates')
        expect(
          screen.getByText('No starter builds are available for this catalog.'),
        ).toBeInTheDocument();
    },
  );
});
