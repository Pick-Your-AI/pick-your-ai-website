import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BuilderProvider, useBuilder } from '../../src/app/builder-context';
import { DataContext } from '../../src/app/data-context';
import { ToastProvider } from '../../src/components/feedback';
import type { BuildSnapshot } from '../../src/contracts';
import { createFixtureProviders } from '../../src/data/fixture/providers';
import { ContractHttpClient, type FetchLike } from '../../src/data/http/client';
import { HttpBuildRepository } from '../../src/data/http/providers';
import { LocalBuildRepository, type KeyValueStorage } from '../../src/data/local-builds';
import type { BuildRepository } from '../../src/data/types';
import { createDraft } from '../../src/domain/build';
import BuilderPage from '../../src/features/builder/BuilderPage';
import * as downloads from '../../src/features/builder/BuildToolbar';
import MyBuildsPage from '../../src/pages/MyBuildsPage';
import * as analytics from '../../src/lib/analytics';
import { apiChat, NOW } from './scenarios';

const baseUrl = 'https://synthetic.invalid/v1';
const firstId = 'build.synthetic-cache';
const secondId = 'build.synthetic-other';
const indexKey = 'pyai.builds.index';
const bodyKey = (id: string) => `pyai.build.${id}`;
const snapshot = (revision: number, id = firstId): BuildSnapshot => ({
  ...apiChat(),
  id,
  revision,
  name: `Synthetic cache test ${revision}`,
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** All faults and HTTP responses are synthetic: no server, network or credentials. */
function faultStorage() {
  const rows = new Map<string, string>();
  let fault: { operation: 'get' | 'set'; key: string } | undefined;
  const check = (operation: 'get' | 'set', key: string) => {
    if (fault?.operation === operation && fault.key === key) {
      fault = undefined;
      throw new Error('Synthetic browser storage failure');
    }
  };
  const storage: KeyValueStorage = {
    getItem: (key) => {
      check('get', key);
      return rows.get(key) ?? null;
    },
    setItem: (key, value) => {
      check('set', key);
      rows.set(key, value);
    },
    removeItem: (key) => {
      rows.delete(key);
    },
  };
  return {
    storage,
    failOnce: (operation: 'get' | 'set', key: string) => {
      fault = { operation, key };
    },
  };
}

async function service(initialRevision: number | null = 1) {
  const faults = faultStorage();
  const local = new LocalBuildRepository(faults.storage);
  const heads = new Map<string, BuildSnapshot>([[secondId, snapshot(7, secondId)]]);
  if (initialRevision !== null) {
    heads.set(firstId, snapshot(initialRevision));
    await local.save(createDraft(snapshot(initialRevision)), null);
  }
  await local.save(createDraft(snapshot(7, secondId)), null);
  const requests: { id: string; method: string; revision: number; ifMatch: string | null }[] = [];
  const controls: { afterAccept?: (build: BuildSnapshot) => Promise<void> } = {};
  const fetch: FetchLike = async (url, init) => {
    if (init?.method === 'GET') {
      const id = decodeURIComponent(url.slice(`${baseUrl}/builds/`.length));
      return heads.has(id) ? json(heads.get(id)) : json({}, 404);
    }
    const candidate = JSON.parse(String(init?.body)) as BuildSnapshot;
    const method = init?.method ?? '';
    const ifMatch = new Headers(init?.headers).get('If-Match');
    requests.push({ id: candidate.id, method, revision: candidate.revision, ifMatch });
    expect(url).toBe(method === 'POST' ? `${baseUrl}/builds` : `${baseUrl}/builds/${candidate.id}`);
    const current = heads.get(candidate.id);
    if (method === 'POST' ? current !== undefined : ifMatch !== `"${current?.revision}"`) {
      return json({ message: 'Synthetic CAS conflict' }, 409);
    }
    expect(candidate.revision).toBe((current?.revision ?? 0) + 1);
    heads.set(candidate.id, candidate);
    await controls.afterAccept?.(candidate);
    return json(candidate, method === 'POST' ? 201 : 200);
  };
  const repo: BuildRepository = new HttpBuildRepository(
    new ContractHttpClient({ baseUrl, fetch }),
    local,
  );
  return { ...faults, local, repo, heads, requests, controls };
}

async function show(repo: BuildRepository, page: boolean | 'builds' | 'builds-route' = false) {
  const providers = createFixtureProviders({ now: () => NOW });
  providers.builds = repo;
  localStorage.setItem('pyai.currentBuildId', firstId);
  let api!: ReturnType<typeof useBuilder>;
  function Probe() {
    api = useBuilder();
    return page === 'builds-route' ? (
      <Routes>
        <Route path="/" element={<MyBuildsPage />} />
        <Route path="/builder" element={<BuilderPage />} />
      </Routes>
    ) : page === 'builds' ? (
      <MyBuildsPage />
    ) : page ? (
      <BuilderPage />
    ) : null;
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
  await waitFor(() => expect(api.ready).toBe(true));
  const edit = (name: string) =>
    act(() => api.apply((build) => ({ ...build, name }), 'Synthetic rename', []));
  return { ...view, current: () => api, edit };
}

beforeEach(() => localStorage.clear());

describe('remote acknowledgements survive browser cache failures', () => {
  it.each([
    ['get', 'body'],
    ['set', 'body'],
    ['get', 'index'],
    ['set', 'index'],
  ] as const)(
    'reports %s %s failure without rejecting matching POST or PUT acknowledgements',
    async (operation, target) => {
      for (const initial of [null, 1]) {
        const h = await service(initial);
        const revision = (initial ?? 0) + 1;
        h.failOnce(operation, target === 'body' ? bodyKey(firstId) : indexKey);
        const saved = await h.repo.save(createDraft(snapshot(revision)), initial);
        expect(saved.build).toEqual(h.heads.get(firstId));
        expect(saved.cacheWarning).toEqual(expect.any(String));
        expect(saved.cacheWarning).toMatch(/browser|local|cache/i);
        expect(saved.cacheWarning?.trim().length).toBeGreaterThan(0);
        const recovered = await h.repo.save(createDraft(snapshot(revision + 1)), revision);
        expect(recovered.cacheWarning).toBeUndefined();
        expect((await h.local.get(firstId)).build.revision).toBe(revision + 1);
        expect(await h.repo.list()).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id: firstId, revision: revision + 1 }),
            expect.objectContaining({ id: secondId, revision: 7 }),
          ]),
        );
        expect(h.requests.map(({ method, ifMatch }) => [method, ifMatch])).toEqual([
          [initial === null ? 'POST' : 'PUT', initial === null ? null : '"1"'],
          ['PUT', `"${revision}"`],
        ]);
      }
    },
  );

  it.each(['{synthetic-invalid-json', '{"synthetic":"not-an-array"}'])(
    'preserves unreadable index bytes and rejects local mutations for %s',
    async (unreadable) => {
      const h = await service();
      h.storage.setItem(indexKey, unreadable);
      const saved = await h.repo.save(createDraft(snapshot(2)), 1);
      expect(saved.build).toEqual(h.heads.get(firstId));
      expect(saved.cacheWarning).toEqual(expect.any(String));
      expect(h.storage.getItem(indexKey)).toBe(unreadable);
      // Local-only operations have no remote acknowledgement to preserve. They must
      // reject before either the body or the unreadable index can be overwritten.
      const before = h.storage.getItem(bodyKey(firstId));
      const revision = (await h.local.get(firstId)).build.revision;
      await expect(h.local.save(createDraft(snapshot(revision + 1)), revision)).rejects.toThrow();
      expect(h.storage.getItem(bodyKey(firstId))).toBe(before);
      expect(h.storage.getItem(indexKey)).toBe(unreadable);
      await expect(h.local.remove(firstId)).rejects.toThrow();
      expect(h.storage.getItem(bodyKey(firstId))).toBe(before);
      expect(h.storage.getItem(indexKey)).toBe(unreadable);
    },
  );

  it('advances a queued PUT after a cache failure, then exposes and clears an accessible saved warning', async () => {
    const h = await service();
    const accepted = deferred();
    const release = deferred();
    h.controls.afterAccept = async (build) => {
      if (build.revision === 2) {
        accepted.resolve();
        await release.promise;
      }
      h.failOnce('set', indexKey);
    };
    const ui = await show(h.repo, true);
    ui.edit('Synthetic revision two');
    await accepted.promise;
    ui.edit('Synthetic queued revision three');
    await act(async () => release.resolve());
    await waitFor(() => expect(ui.current().saveState.status).toBe('saved'));
    expect(h.requests.map(({ method, revision, ifMatch }) => [method, revision, ifMatch])).toEqual([
      ['PUT', 2, '"1"'],
      ['PUT', 3, '"2"'],
    ]);
    expect(ui.current().saveState).toEqual({ status: 'saved', warning: expect.any(String) });
    const warning = (ui.current().saveState as { warning?: string }).warning!;
    expect(warning).toMatch(/browser|local|cache/i);
    const status = screen
      .getAllByRole('status')
      .find((node) => node.textContent?.includes(warning));
    expect(status).toBeDefined();
    expect(status).toBeVisible();
    expect(status).toHaveAttribute('aria-live', 'polite');
    expect(status).not.toHaveTextContent(/not saved/i);
    h.controls.afterAccept = undefined;
    ui.edit('Synthetic recovered revision four');
    await waitFor(() => expect(ui.current().saveState).toEqual({ status: 'saved' }));
    expect(screen.queryByText(warning, { exact: false })).not.toBeInTheDocument();
    expect(h.requests.at(-1)).toMatchObject({ method: 'PUT', revision: 4, ifMatch: '"3"' });
    expect((await h.local.get(firstId)).build.revision).toBe(4);
  });

  it('uses PUT with the created revision after POST is acknowledged but its browser index fails', async () => {
    const h = await service();
    const ui = await show(h.repo);
    h.controls.afterAccept = async () => {
      h.failOnce('set', indexKey);
    };
    act(() => ui.current().startNew(snapshot(1), 'Synthetic new build'));
    await waitFor(() => expect(h.requests).toHaveLength(1));
    await waitFor(() => expect(ui.current().saveState.status).not.toBe('saving'));
    ui.edit('Synthetic edit after accepted creation');
    await waitFor(() => expect(h.requests).toHaveLength(2));
    expect(h.requests.map(({ method, revision, ifMatch }) => [method, revision, ifMatch])).toEqual([
      ['POST', 1, null],
      ['PUT', 2, '"1"'],
    ]);
    await waitFor(() => expect(ui.current().saveState.status).toBe('saved'));
  });

  it('keeps a late cache warning scoped to the build that was saved before navigation', async () => {
    const h = await service();
    const accepted = deferred();
    const release = deferred();
    h.controls.afterAccept = async (build) => {
      if (build.id === firstId) {
        accepted.resolve();
        await release.promise;
        h.failOnce('set', indexKey);
      }
    };
    const ui = await show(h.repo);
    ui.edit('Synthetic pending first build');
    await accepted.promise;
    await act(async () => ui.current().open(secondId));
    await act(async () => release.resolve());
    expect(ui.current().saveState).toEqual({ status: 'saved' });
    expect(localStorage.getItem('pyai.currentBuildId')).toBe(secondId);
    ui.edit('Synthetic second build edit');
    await waitFor(() => expect(h.requests).toHaveLength(2));
    await waitFor(() => expect(ui.current().saveState).toEqual({ status: 'saved' }));
    expect(h.requests[1]).toMatchObject({
      id: secondId,
      method: 'PUT',
      revision: 8,
      ifMatch: '"7"',
    });
    expect(ui.current().draft?.build.id).toBe(secondId);
  });

  it('retains an export path and explicit warning for an accepted duplicate missing from the browser index', async () => {
    const h = await service();
    const download = vi.spyOn(downloads, 'download').mockImplementation(() => {});
    const trackEvent = vi.spyOn(analytics, 'trackEvent');
    await show(h.repo, 'builds');
    const duplicate = await screen.findByRole('button', { name: `Duplicate ${snapshot(1).name}` });
    h.controls.afterAccept = async () => {
      h.failOnce('set', indexKey);
    };
    fireEvent.click(duplicate);
    await waitFor(() => expect(h.requests).toHaveLength(1));
    const acknowledged = h.heads.get(h.requests[0]!.id)!;
    expect(acknowledged.id).not.toBe(firstId);
    expect(acknowledged.revision).toBe(1);
    await waitFor(() => {
      const notices = [...screen.queryAllByRole('status'), ...screen.queryAllByRole('alert')];
      expect(
        notices.some(
          (node) =>
            /browser|local|cache/i.test(node.textContent ?? '') &&
            /saved|succeed|remote|API/i.test(node.textContent ?? ''),
        ),
      ).toBe(true);
    });
    expect(trackEvent.mock.calls).toEqual([['build_start', { method: 'copy' }]]);
    // Exercise the available export controls without prescribing a recovery card or exact copy.
    // A source-only export cannot satisfy the acknowledged-copy identity assertion below.
    for (const button of screen.getAllByRole('button', { name: /export/i })) {
      if (!button.hasAttribute('disabled')) await act(async () => fireEvent.click(button));
    }
    await waitFor(() =>
      expect(
        download.mock.calls.some(
          ([, contents]) =>
            contents.includes(acknowledged.id) && contents.includes(acknowledged.name),
        ),
      ).toBe(true),
    );
    const exported = trackEvent.mock.calls.filter(([name]) => name === 'build_export');
    expect(exported).toHaveLength(download.mock.calls.length);
    expect(h.requests).toEqual([
      { id: acknowledged.id, method: 'POST', revision: 1, ifMatch: null },
    ]);
  });

  it('still reports an ordinary local storage write failure as a save error', async () => {
    const h = await service();
    const ui = await show(h.local);
    h.failOnce('set', bodyKey(firstId));
    ui.edit('Synthetic unsaved local edit');
    await waitFor(() => expect(ui.current().saveState.status).toBe('error'));
    expect((await h.local.get(firstId)).build.revision).toBe(1);
  });

  it.each(['conflict', 'network', 'malformed', 'foreign'] as const)(
    'keeps an actual %s HTTP failure as an error and does not acknowledge its revision',
    async (failure) => {
      const storage = faultStorage();
      const local = new LocalBuildRepository(storage.storage);
      await local.save(createDraft(snapshot(1)), null);
      const writes: (string | null)[] = [];
      const fetch: FetchLike = async (_url, init) => {
        if (init?.method === 'GET') return json(snapshot(1));
        writes.push(new Headers(init?.headers).get('If-Match'));
        if (failure === 'network') throw new Error('Synthetic transport failure');
        if (failure === 'conflict') return json({ message: 'Synthetic conflict' }, 409);
        if (failure === 'malformed') return json({ id: firstId, revision: 2 });
        return json(snapshot(2, 'build.synthetic-foreign'));
      };
      const repo = new HttpBuildRepository(new ContractHttpClient({ baseUrl, fetch }), local);
      const ui = await show(repo);
      ui.edit('Synthetic rejected edit');
      await waitFor(() => expect(ui.current().saveState.status).toBe('error'));
      ui.edit('Synthetic later dependent edit');
      await waitFor(() => expect(ui.current().saveState.status).toBe('error'));
      expect(writes).toEqual(failure === 'conflict' ? ['"1"'] : ['"1"', '"1"']);
      expect((await local.get(firstId)).build.revision).toBe(1);
    },
  );
});

// Adapted from the independent #387 review's current-copy characterization.
it('routes Save a copy to its visible acknowledgement warning and working export', async () => {
  const h = await service();
  const download = vi.spyOn(downloads, 'download').mockImplementation(() => {});
  const ui = await show(h.repo, 'builds-route');
  await screen.findByRole('button', { name: `Duplicate ${snapshot(1).name}` });
  h.controls.afterAccept = async () => {
    h.failOnce('set', indexKey);
  };
  fireEvent.click(screen.getByRole('button', { name: /^Save a copy$/ }));
  await waitFor(() => expect(ui.current().saveState.status).toBe('saved'));
  expect(h.requests).toHaveLength(1);
  expect(ui.current().saveState.warning).toEqual(expect.any(String));
  expect(
    screen
      .getAllByRole('status')
      .some((node) => node.textContent?.includes(ui.current().saveState.warning ?? 'missing')),
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /^Export$/ }));
  await waitFor(() => expect(download).toHaveBeenCalled());
  expect(
    download.mock.calls.some(([, contents]) =>
      contents.includes(ui.current().draft?.build.id ?? 'missing'),
    ),
  ).toBe(true);
  expect(await h.repo.list()).not.toEqual(
    expect.arrayContaining([expect.objectContaining({ id: ui.current().draft?.build.id })]),
  );
});

it('routes a local Save a copy failure to an explicit unsaved error without a success toast', async () => {
  const h = await service();
  const ui = await show(h.local, 'builds-route');
  h.failOnce('set', indexKey);
  fireEvent.click(screen.getByRole('button', { name: /^Save a copy$/ }));
  await waitFor(() => expect(ui.current().saveState.status).toBe('error'));
  expect(
    screen.getAllByRole('status').some((node) => node.textContent?.includes('Not saved:')),
  ).toBe(true);
  expect(screen.queryByText('Saved a copy of your current build.')).not.toBeInTheDocument();
});
