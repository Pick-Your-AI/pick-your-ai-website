import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BuilderProvider, useBuilder } from '../../src/app/builder-context';
import { DataContext } from '../../src/app/data-context';
import { ToastProvider } from '../../src/components/feedback';
import { createFixtureProviders } from '../../src/data/fixture/providers';
import { LocalBuildRepository, type KeyValueStorage } from '../../src/data/local-builds';
import { addOrReplace } from '../../src/domain/build';
import MyBuildsPage from '../../src/pages/MyBuildsPage';
import { BY_ID, NOW, item } from './scenarios';

function controlledStorage(failWrites: boolean): KeyValueStorage {
  const rows = new Map<string, string>();
  return {
    getItem: (key) => rows.get(key) ?? null,
    setItem: (key, value) => {
      if (failWrites) throw new DOMException('Synthetic quota exceeded', 'QuotaExceededError');
      rows.set(key, value);
    },
    removeItem: (key) => {
      rows.delete(key);
    },
  };
}

function renderMyBuilds(failWrites: boolean) {
  const providers = createFixtureProviders({ now: () => NOW });
  providers.builds = new LocalBuildRepository(controlledStorage(failWrites));
  let api!: ReturnType<typeof useBuilder>;
  function Probe() {
    api = useBuilder();
    return <MyBuildsPage />;
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const view = render(
    <QueryClientProvider client={client}>
      <DataContext.Provider value={providers}>
        <MemoryRouter>
          <ToastProvider>
            <BuilderProvider>
              <Probe />
            </BuilderProvider>
          </ToastProvider>
        </MemoryRouter>
      </DataContext.Provider>
    </QueryClientProvider>,
  );
  return { ...view, current: () => api };
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('My Builds autosave status', () => {
  it('describes autosave as usual behavior without an error in the clean empty state', async () => {
    const ui = renderMyBuilds(false);
    await waitFor(() => expect(ui.current().ready).toBe(true));

    await expect(
      screen.findByText(/usually saves here automatically when you make a change/i),
    ).resolves.toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows the builder save error above the empty library when the first autosave fails', async () => {
    const ui = renderMyBuilds(true);
    await waitFor(() => expect(ui.current().ready).toBe(true));

    const workload = item('workload', 'support-chat');
    act(() => {
      ui.current().apply(
        (build) => addOrReplace(build, workload, BY_ID),
        `Added ${workload.name}`,
        ['workload'],
      );
    });

    await waitFor(() => expect(ui.current().saveState.status).toBe('error'));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Not saved: Browser storage is full or unavailable.');
    expect(screen.getByText(/1 of 7 layers selected/)).toBeVisible();
    expect(screen.getByRole('heading', { name: 'No saved configurations yet' })).toBeVisible();
    expect(
      screen.getByText(/usually saves here automatically when you make a change/i),
    ).toBeVisible();
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
  });

  it('shows a cache warning above the empty library when the save succeeded without updating browser storage', async () => {
    const providers = createFixtureProviders({ now: () => NOW });
    const local = new LocalBuildRepository(controlledStorage(false));
    const warning =
      'Revision 2 was saved to the API, but this browser could not update its local copy or list.';
    providers.builds = {
      list: () => local.list(),
      get: (id) => local.get(id),
      remove: (id) => local.remove(id),
      save: async (stored) => ({ ...stored, cacheWarning: warning }),
    };
    let api!: ReturnType<typeof useBuilder>;
    function Probe() {
      api = useBuilder();
      return <MyBuildsPage />;
    }
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    render(
      <QueryClientProvider client={client}>
        <DataContext.Provider value={providers}>
          <MemoryRouter>
            <ToastProvider>
              <BuilderProvider>
                <Probe />
              </BuilderProvider>
            </ToastProvider>
          </MemoryRouter>
        </DataContext.Provider>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(api.ready).toBe(true));

    const workload = item('workload', 'support-chat');
    act(() => {
      api.apply((build) => addOrReplace(build, workload, BY_ID), `Added ${workload.name}`, [
        'workload',
      ]);
    });

    await waitFor(() => expect(api.saveState).toEqual({ status: 'saved', warning }));
    const notice = screen
      .getAllByRole('status')
      .find((node) => node.textContent?.includes(warning));
    expect(notice).toBeVisible();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'No saved configurations yet' })).toBeVisible();
  });
});
