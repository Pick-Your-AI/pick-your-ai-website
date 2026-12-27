/*
 * Imports and share links: structural checks the JSON schema cannot express, and a visible note
 * when a build is locked to a ruleset or dependency graph other than the one this site uses.
 */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { DataContext } from '../../src/app/data-context';
import { useBuilder } from '../../src/app/builder-context';
import {
  BASELINE_GRAPH,
  BASELINE_RULESET,
  type BuildSnapshot,
  type Selection,
} from '../../src/contracts';
import { createFixtureProviders } from '../../src/data/fixture/providers';
import { createDraft } from '../../src/domain/build';
import { buildStaleness } from '../../src/domain/freshness';
import { decodeShareFragment, encodeShareFragment, importBuild } from '../../src/domain/share';
import SharedBuildPage from '../../src/pages/SharedBuildPage';
import { apiChat, BY_ID, CATALOG, contradictory, item, NOW } from './scenarios';

vi.mock('../../src/app/builder-context', () => ({ useBuilder: vi.fn() }));

const sel = (build: BuildSnapshot, kind: string): Selection =>
  build.selections.find((s) => s.kind === kind)!;

function withSecondDeploymentMode(slug: string, enabled = true): BuildSnapshot {
  const build = apiChat();
  const mode = item('deployment_mode', slug);
  return {
    ...build,
    selections: [
      ...build.selections,
      {
        ...sel(build, 'deployment_mode'),
        id: 'sel_dm2',
        role: 'secondary',
        catalog_item_id: mode.id,
        catalog_item_version: mode.version,
        enabled,
      },
    ],
  };
}

describe('import structure checks', () => {
  it('accepts a clean build from a file and from a link', () => {
    const build = apiChat();
    expect(importBuild(JSON.stringify(build), 'fixture')).toMatchObject({ ok: true });
    expect(decodeShareFragment(encodeShareFragment(build, 'fixture'), 'fixture')).toMatchObject({
      ok: true,
    });
  });

  it.each(['api', 'self-hosted'])(
    'rejects a second enabled deployment mode (%s) from a file and from a link',
    (slug) => {
      const build = withSecondDeploymentMode(slug);
      const fromFile = importBuild(JSON.stringify(build), 'fixture');
      expect(fromFile).toEqual({
        ok: false,
        error: 'Build has 2 enabled deployment_mode selections; only one is allowed.',
      });
      expect(decodeShareFragment(encodeShareFragment(build, 'fixture'), 'fixture')).toEqual(
        fromFile,
      );
    },
  );

  it('allows a disabled extra selection of a one-per-build kind', () => {
    const build = withSecondDeploymentMode('self-hosted', false);
    expect(importBuild(JSON.stringify(build), 'fixture')).toMatchObject({ ok: true });
  });

  it('rejects duplicate selection ids', () => {
    const build = apiChat();
    const [first, second, ...rest] = build.selections;
    const dup = { ...build, selections: [first!, { ...second!, id: first!.id }, ...rest] };
    expect(importBuild(JSON.stringify(dup), 'fixture')).toEqual({
      ok: false,
      error: `Build has more than one selection with id "${first!.id}".`,
    });
  });

  it('rejects an ambiguous (kind, role)', () => {
    const build = apiChat();
    const model = sel(build, 'model');
    const dup = { ...build, selections: [...build.selections, { ...model, id: 'sel_model_2' }] };
    expect(importBuild(JSON.stringify(dup), 'fixture')).toEqual({
      ok: false,
      error: 'Build has more than one model selection with role "primary".',
    });
  });
});

describe('shared build previews', () => {
  const site = { ruleset: BASELINE_RULESET, graph: BASELINE_GRAPH };

  it('reports nothing when the build is locked to the site ruleset and graph', () => {
    expect(buildStaleness(apiChat(), CATALOG, site).lockMismatches).toEqual([]);
  });

  it('names a different ruleset version and dependency graph revision', () => {
    const build = apiChat();
    const locked = {
      ...build,
      locks: { ...build.locks, ruleset_version: '9.9.9', dependency_graph_revision: 99 },
    };
    expect(buildStaleness(locked, CATALOG, site).lockMismatches).toEqual([
      `ruleset ${BASELINE_RULESET.id}@9.9.9 (this site uses ${BASELINE_RULESET.id}@${BASELINE_RULESET.version})`,
      `dependency graph ${BASELINE_GRAPH.id} r99 (this site uses ${BASELINE_GRAPH.id} r${BASELINE_GRAPH.revision})`,
    ]);
  });

  function lockedToOther() {
    const build = apiChat();
    return {
      ...build,
      locks: { ...build.locks, ruleset_id: 'rules.other.7', ruleset_version: '9.9.9' },
    };
  }

  function renderShared(
    locked: BuildSnapshot,
    mutate?: (p: ReturnType<typeof createFixtureProviders>) => void,
  ) {
    const providers = createFixtureProviders({ now: () => NOW });
    mutate?.(providers);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, retryDelay: 0, gcTime: 0 } },
    });
    vi.mocked(useBuilder).mockReturnValue({
      draft: createDraft(locked),
      ready: true,
      catalogById: BY_ID,
      lastChange: null,
      saveState: { status: 'saved' },
      apply: vi.fn(),
      startNew: vi.fn(),
      open: vi.fn(),
      restore: vi.fn(),
    });
    const view = render(
      <QueryClientProvider client={client}>
        <DataContext.Provider value={providers}>
          <MemoryRouter initialEntries={[`/shared#${encodeShareFragment(locked, 'fixture')}`]}>
            <SharedBuildPage />
          </MemoryRouter>
        </DataContext.Provider>
      </QueryClientProvider>,
    );
    return () => {
      view.unmount();
      client.clear();
    };
  }

  it('checks the selected file even when its ID and revision match the link', async () => {
    const original = apiChat();
    const revised = contradictory();
    expect(revised).toMatchObject({ id: original.id, revision: original.revision });
    const done = renderShared(original);
    const cost = () => screen.getByRole('region', { name: 'Estimated cost' });
    await screen.findByText('No failing or unknown checks in this revision.');
    const originalCost = cost().textContent;

    const file = new File([JSON.stringify(revised)], 'revised.json', { type: 'application/json' });
    await userEvent.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, file);
    await screen.findByText('2 failing checks');
    expect(cost()).toHaveTextContent('No metered costs');

    await userEvent.click(screen.getByRole('button', { name: 'Close file preview' }));
    await screen.findByText('No failing or unknown checks in this revision.');
    expect(cost().textContent).toBe(originalCost);
    done();
  });

  it('warns on the shared page when the link is locked to another ruleset', async () => {
    const done = renderShared(lockedToOther());
    const note = await screen.findByText(/Checked with different rules/);
    const box = () => note.closest('[role]') ?? note.parentElement!;
    await waitFor(() =>
      expect(box()).toHaveTextContent(
        `This build is locked to ruleset rules.other.7@9.9.9 (this site uses ${BASELINE_RULESET.id}@${BASELINE_RULESET.version}).`,
      ),
    );
    expect(box()).toHaveTextContent(/Results below use this site's rules/);
    done();
  });

  it('says the rules could not be checked when the ruleset fails to load', async () => {
    const done = renderShared(lockedToOther(), (p) => {
      p.catalog.getRuleset = () => Promise.reject(new Error('down'));
    });
    await screen.findByText(/Could not check the rules/);
    expect(screen.queryByText(/Checked with different rules/)).toBeNull();
    done();
  });

  it('shows a checking state, not silence, while the ruleset is pending', async () => {
    const done = renderShared(lockedToOther(), (p) => {
      p.catalog.getRuleset = () => new Promise(() => {});
    });
    await screen.findByText(/Checking the rules this build was locked to/);
    expect(screen.queryByText(/Checked with different rules/)).toBeNull();
    done();
  });

  it('does not compare against site rules in http mode', async () => {
    const done = renderShared(lockedToOther(), (p) => {
      (p as { mode: string }).mode = 'http';
    });
    await screen.findByTestId('overall-status');
    expect(screen.queryByText(/Checked with different rules/)).toBeNull();
    expect(screen.queryByText(/Checking the rules/)).toBeNull();
    done();
  });
});
