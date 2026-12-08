import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BuilderProvider, useBuilder } from '../../src/app/builder-context';
import { DataContext } from '../../src/app/data-context';
import { ToastProvider } from '../../src/components/feedback';
import type { BuildSnapshot } from '../../src/contracts';
import { createFixtureProviders } from '../../src/data/fixture/providers';
import { ContractHttpClient, type FetchLike } from '../../src/data/http/client';
import { HttpBuildRepository } from '../../src/data/http/providers';
import { LocalBuildRepository, type KeyValueStorage } from '../../src/data/local-builds';
import { createDraft } from '../../src/domain/build';
import BuilderPage from '../../src/features/builder/BuilderPage';
import * as downloads from '../../src/features/builder/BuildToolbar';
import { apiChat, NOW } from './scenarios';

const baseUrl = 'https://synthetic.invalid/v1';
const id = 'build.synthetic-default-storage';
const indexKey = 'pyai.builds.index';
const bodyKey = `pyai.build.${id}`;
const detail = 'Synthetic storage exception detail that must not reach the UI';
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!;
type Fault = 'getter' | 'read' | 'quota' | 'missing';
const snapshot = (revision: number): BuildSnapshot => ({ ...apiChat(), id, revision });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** Only a synthetic browser property and in-memory rows; never actual browser storage. */
function browser(fault?: Fault) {
  const rows = new Map<string, string>();
  let denied = fault;
  const storage: KeyValueStorage = {
    getItem: (key) => {
      if (denied === 'read') throw new Error(detail);
      return rows.get(key) ?? null;
    },
    setItem: vi.fn((key, value) => {
      if (denied === 'quota') throw new DOMException(detail, 'QuotaExceededError');
      rows.set(key, value);
    }),
    removeItem: vi.fn((key) => {
      rows.delete(key);
    }),
  };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get: () => {
      if (denied === 'getter') throw new DOMException(detail, 'SecurityError');
      return denied === 'missing' ? undefined : storage;
    },
  });
  return {
    rows,
    storage,
    recover: () => {
      denied = undefined;
    },
  };
}

function service(failure?: 'conflict' | 'network' | 'malformed') {
  const requests: { method: string; revision: number; ifMatch: string | null }[] = [];
  const heads = new Map<string, BuildSnapshot>();
  const fetch: FetchLike = async (_url, init) => {
    const candidate = JSON.parse(String(init?.body)) as BuildSnapshot;
    const method = init?.method ?? '';
    const ifMatch = new Headers(init?.headers).get('If-Match');
    requests.push({ method, revision: candidate.revision, ifMatch });
    if (failure === 'network') throw new Error('Synthetic offline transport');
    if (failure === 'malformed') return json({ id: candidate.id });
    const prior = heads.get(candidate.id);
    if (
      failure === 'conflict' ||
      (method === 'POST' ? !!prior : ifMatch !== `"${prior?.revision}"`)
    ) {
      return json({ message: 'Synthetic conflict' }, 409);
    }
    expect(candidate.revision).toBe((prior?.revision ?? 0) + 1);
    heads.set(candidate.id, candidate);
    return json(candidate, method === 'POST' ? 201 : 200);
  };
  const client = new ContractHttpClient({ baseUrl, fetch });
  return { client, requests, heads, repo: new HttpBuildRepository(client) };
}

function warning(value: string | undefined) {
  expect(value).toEqual(expect.any(String));
  expect(value).toMatch(/browser|local|cache/i);
  expect(value).toMatch(/API|saved/i);
  expect(value).not.toContain(detail);
}

afterEach(() => {
  cleanup();
  Object.defineProperty(globalThis, 'localStorage', originalStorage);
  vi.restoreAllMocks();
});

describe('default browser storage denial (synthetic)', () => {
  it('constructs local and HTTP repositories without changing any browser data', () => {
    const h = browser();
    h.rows.set('pyai.probe', 'Synthetic preexisting value');
    h.rows.set(indexKey, JSON.stringify([id]));
    h.rows.set(bodyKey, JSON.stringify(createDraft(snapshot(1))));
    const before = [...h.rows];
    new LocalBuildRepository();
    service();
    expect([...h.rows]).toEqual(before);
    expect(h.storage.setItem).not.toHaveBeenCalled();
    expect(h.storage.removeItem).not.toHaveBeenCalled();
  });

  it.each(['getter', 'read', 'quota', 'missing'] as const)(
    'reports local-only save failure when browser %s is denied',
    async (fault) => {
      browser(fault);
      await expect(
        new LocalBuildRepository().save(createDraft(snapshot(1)), null),
      ).rejects.toThrow();
    },
  );

  it.each(['getter', 'read', 'quota', 'missing'] as const)(
    'keeps HTTP acknowledgements explicit and advances revisions despite browser %s denial',
    async (fault) => {
      browser(fault);
      const h = service();
      const first = await h.repo.save(createDraft(snapshot(1)), null);
      expect(first.build).toEqual(h.heads.get(id));
      warning(first.cacheWarning);
      const second = await h.repo.save(createDraft(snapshot(2)), first.build.revision);
      expect(second.build).toEqual(h.heads.get(id));
      warning(second.cacheWarning);
      expect(h.requests).toEqual([
        { method: 'POST', revision: 1, ifMatch: null },
        { method: 'PUT', revision: 2, ifMatch: '"1"' },
      ]);
    },
  );

  it('retains readable saved records when browser writes are denied', async () => {
    const b = browser('quota');
    b.rows.set(indexKey, JSON.stringify([id]));
    b.rows.set(bodyKey, JSON.stringify(createDraft(snapshot(1))));
    const before = [...b.rows];
    const local = new LocalBuildRepository();
    const remote = service().repo;
    expect(await local.get(id)).toEqual(createDraft(snapshot(1)));
    expect(await remote.list()).toEqual([expect.objectContaining({ id, revision: 1 })]);
    await expect(local.save(createDraft(snapshot(2)), 1)).rejects.toThrow();
    expect([...b.rows]).toEqual(before);
  });

  it.each(['getter', 'quota', 'missing'] as const)(
    'recovers the same HTTP repository after browser %s capability returns',
    async (fault) => {
      const b = browser(fault);
      const h = service();
      const first = await h.repo.save(createDraft(snapshot(1)), null);
      b.recover();
      const recovered = await h.repo.save(createDraft(snapshot(2)), first.build.revision);
      expect(recovered.cacheWarning).toBeUndefined();
      expect((await new LocalBuildRepository().get(id)).build).toEqual(snapshot(2));
      expect(await new HttpBuildRepository(h.client).list()).toEqual([
        expect.objectContaining({ id, revision: 2 }),
      ]);
      expect(h.requests.map(({ method, ifMatch }) => [method, ifMatch])).toEqual([
        ['POST', null],
        ['PUT', '"1"'],
      ]);
    },
  );

  it.each(['conflict', 'network', 'malformed'] as const)(
    'keeps an actual HTTP %s failure as an error during browser denial',
    async (failure) => {
      browser('quota');
      const h = service(failure);
      await expect(h.repo.save(createDraft(snapshot(1)), null)).rejects.toMatchObject({
        kind: failure,
      });
      expect(h.heads.size).toBe(0);
      expect(h.requests).toHaveLength(1);
    },
  );

  it('supports intentional caller-supplied storage despite denied browser access', async () => {
    const b = browser('getter');
    const h = service();
    const local = new LocalBuildRepository(b.storage);
    const repo = new HttpBuildRepository(h.client, local);
    const saved = await repo.save(createDraft(snapshot(1)), null);
    expect(saved.cacheWarning).toBeUndefined();
    expect((await new LocalBuildRepository(b.storage).get(id)).build).toEqual(snapshot(1));
  });

  it('shows and exports the acknowledged builder draft, advances PUT, and clears the warning after recovery', async () => {
    const b = browser('quota');
    const h = service();
    const download = vi.spyOn(downloads, 'download').mockImplementation(() => {});
    const providers = createFixtureProviders({ now: () => NOW });
    providers.builds = h.repo;
    let api!: ReturnType<typeof useBuilder>;
    function Probe() {
      api = useBuilder();
      return <BuilderPage />;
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
    act(() => api.startNew(snapshot(1), 'Synthetic acknowledged draft'));
    await waitFor(() => expect(api.saveState.status).toBe('saved'));
    warning(api.saveState.warning);
    const notice = screen
      .getAllByRole('status')
      .find((node) => node.textContent?.includes(api.saveState.warning!));
    expect(notice).toBeVisible();
    expect(notice).toHaveAttribute('aria-live', 'polite');
    fireEvent.click(screen.getByRole('button', { name: /^Export$/ }));
    const accepted = h.heads.get(api.draft!.build.id)!;
    expect(download).toHaveBeenCalled();
    expect(download.mock.calls[0]![1]).toContain(accepted.id);
    expect(download.mock.calls[0]![1]).not.toContain('cacheWarning');
    act(() => api.apply((build) => ({ ...build, name: 'Synthetic next edit' }), 'Rename', []));
    await waitFor(() => expect(api.saveState.status).toBe('saved'));
    warning(api.saveState.warning);
    b.recover();
    act(() => api.apply((build) => ({ ...build, name: 'Synthetic recovered edit' }), 'Rename', []));
    await waitFor(() => expect(api.saveState).toEqual({ status: 'saved' }));
    expect(h.requests).toEqual([
      { method: 'POST', revision: 1, ifMatch: null },
      { method: 'PUT', revision: 2, ifMatch: '"1"' },
      { method: 'PUT', revision: 3, ifMatch: '"2"' },
    ]);
    expect((await new LocalBuildRepository().get(accepted.id)).build.revision).toBe(3);
  });
});
