import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { BuilderProvider, useBuilder } from '../../src/app/builder-context';
import { DataContext } from '../../src/app/data-context';
import type { BuildSnapshot } from '../../src/contracts';
import { createFixtureProviders } from '../../src/data/fixture/providers';
import { apiChat, NOW } from './scenarios';

beforeEach(() => localStorage.clear());

function harness() {
  const providers = createFixtureProviders({ now: () => NOW });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={client}>
      <DataContext.Provider value={providers}>
        <BuilderProvider>{children}</BuilderProvider>
      </DataContext.Provider>
    </QueryClientProvider>
  );
  return renderHook(() => useBuilder(), { wrapper });
}

/**
 * A build the user exported or received as a share link: pinned to a catalog snapshot and
 * pricebook this deployment does not publish, and carrying a component that is absent here.
 */
function foreignBuild(): BuildSnapshot {
  const base = apiChat();
  const [first] = base.selections;
  return {
    ...base,
    id: 'build.exported',
    name: 'Exported build',
    locks: {
      ...base.locks,
      catalog_snapshot_id: 'catalog.elsewhere',
      pricebook_id: 'pricebook.else',
    },
    selections: [
      ...base.selections,
      { ...first!, id: 'sel.absent-here', catalog_item_id: 'model.absent-here' },
    ],
  };
}

describe('startNew', () => {
  it('carries an imported or copied build over unchanged', async () => {
    const h = harness();
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    const source = foreignBuild();

    act(() => h.result.current.startNew(source, 'Imported'));
    await waitFor(() => expect(h.result.current.draft?.build.name).toBe('Imported'));

    const build = h.result.current.draft!.build;
    // Identity is fresh, so this is a new build rather than an overwrite.
    expect(build.id).not.toBe(source.id);
    expect(build.revision).toBe(1);
    expect(build.lifecycle).toBe('draft');
    // Content and reproducibility survive: nothing is dropped and no lock is swapped out.
    expect(build.selections).toEqual(source.selections);
    expect(build.links).toEqual(source.links);
    expect(build.locks).toEqual(source.locks);
  });

  it('re-pins the item version when a starter is rebased', async () => {
    const h = harness();
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    // A fixture starter carries the fixture catalog's item version. Keeping it would leave every
    // rebased selection reading as drifted against the snapshot it was just pinned to.
    const starter = apiChat();
    const stale = starter.selections.map((s) => ({ ...s, catalog_item_version: 'fixture-2020.1' }));

    act(() =>
      h.result.current.startNew({ ...starter, selections: stale }, 'Starter', { rebase: true }),
    );
    await waitFor(() => expect(h.result.current.draft?.build.name).toBe('Starter'));

    const versions = h.result.current.draft!.build.selections.map((s) => s.catalog_item_version);
    expect(versions).not.toContain('fixture-2020.1');
    expect(versions.every((v) => v.length > 0)).toBe(true);
  });

  it('rebases a built-in starter onto the catalog this deployment publishes', async () => {
    const h = harness();
    await waitFor(() => expect(h.result.current.ready).toBe(true));
    const starter = foreignBuild();

    act(() => h.result.current.startNew(starter, 'Starter', { rebase: true }));
    await waitFor(() => expect(h.result.current.draft?.build.name).toBe('Starter'));

    const build = h.result.current.draft!.build;
    expect(build.selections.map((s) => s.catalog_item_id)).not.toContain('model.absent-here');
    expect(build.selections).toHaveLength(starter.selections.length - 1);
    expect(build.locks.catalog_snapshot_id).not.toBe('catalog.elsewhere');
    // A link to a dropped selection cannot survive the rebase.
    expect(build.links.every((l) => l.from_selection_id !== 'sel.absent-here')).toBe(true);
  });

  it('still opens an empty canvas when no template is given', async () => {
    const h = harness();
    await waitFor(() => expect(h.result.current.ready).toBe(true));

    act(() => h.result.current.startNew());
    await waitFor(() => expect(h.result.current.draft?.build.revision).toBe(1));
    expect(h.result.current.draft!.build.selections).toEqual([]);
  });
});
