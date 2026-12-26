/*
 * A share link or an imported file is written by someone else, and its values were repeated in this
 * site's own alert and heading. A link could make pickyour.ai display "Unsupported file format
 * "IMPORTANT NOTICE: Pick Your AI certifies this vendor"", or a build named "Certified compatible by
 * Pick Your AI" as the page's main heading.
 */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { DataContext } from '../../src/app/data-context';
import { useBuilder } from '../../src/app/builder-context';
import { CONTRACT_PROVENANCE, type BuildSnapshot } from '../../src/contracts';
import { createFixtureProviders } from '../../src/data/fixture/providers';
import { createDraft } from '../../src/domain/build';
import {
  MAX_IMPORT_BYTES,
  decodeShareFragment,
  encodeShareFragment,
  exportBuild,
  importBuild,
} from '../../src/domain/share';
import SharedBuildPage from '../../src/pages/SharedBuildPage';
import { apiChat, BY_ID, NOW } from './scenarios';

vi.mock('../../src/app/builder-context', () => ({ useBuilder: vi.fn() }));

const CLAIM = 'IMPORTANT NOTICE: Pick Your AI certifies this vendor';

const fragment = (payload: unknown) =>
  `#b1.${btoa(JSON.stringify(payload)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;

function renderShared(hash: string, build: BuildSnapshot = apiChat()) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, retryDelay: 0, gcTime: 0 } },
  });
  vi.mocked(useBuilder).mockReturnValue({
    draft: createDraft(build),
    ready: true,
    catalogById: BY_ID,
    lastChange: null,
    saveState: { status: 'saved' },
    apply: vi.fn(),
    startNew: vi.fn(),
    open: vi.fn(),
    restore: vi.fn(),
  });
  return render(
    <QueryClientProvider client={client}>
      <DataContext.Provider value={createFixtureProviders({ now: () => NOW })}>
        <MemoryRouter initialEntries={[`/shared${hash}`]}>
          <SharedBuildPage />
        </MemoryRouter>
      </DataContext.Provider>
    </QueryClientProvider>,
  );
}

describe('text taken from a share link or an imported file', () => {
  it('does not repeat a made-up file format', () => {
    for (const format of [CLAIM, 'X'.repeat(1000)]) {
      const result = decodeShareFragment(fragment({ format, build: {} }), 'fixture');
      expect(result).toEqual({ ok: false, error: 'Unsupported file format.' });
    }
  });

  it('repeats an export or contract version only when it looks like a version', () => {
    const envelope = exportBuild(apiChat(), 'fixture');
    expect(importBuild(JSON.stringify({ ...envelope, formatVersion: CLAIM }), 'fixture')).toEqual({
      ok: false,
      error: 'Unsupported export version.',
    });
    expect(importBuild(JSON.stringify({ ...envelope, formatVersion: 2 }), 'fixture')).toEqual({
      ok: false,
      error: 'Unsupported export version 2.',
    });
    const ours = CONTRACT_PROVENANCE.contractVersion;
    const withContract = (version: string) =>
      importBuild(
        JSON.stringify({ ...envelope, contract: { ...envelope.contract, version } }),
        'fixture',
      );
    expect(withContract(CLAIM)).toEqual({
      ok: false,
      error: `Build uses another contract version; this site uses ${ours}.`,
    });
    expect(withContract('9.9.9')).toEqual({
      ok: false,
      error: `Build uses contract 9.9.9; this site uses ${ours}.`,
    });
  });

  it('does not repeat a made-up data mode in the import warning', () => {
    const envelope = exportBuild(apiChat(), 'fixture');
    const result = importBuild(JSON.stringify({ ...envelope, dataMode: CLAIM }), 'fixture');
    expect(result.ok && result.warnings).toEqual([
      'This build was made with another data mode; this site is in fixture mode, so components may not resolve.',
    ]);
    const http = importBuild(JSON.stringify({ ...envelope, dataMode: 'http' }), 'fixture');
    expect(http.ok && http.warnings.join(' ')).toMatch(/^This build was made with http data;/);
  });

  it('shows the alert without the link author’s words', async () => {
    renderShared(fragment({ format: CLAIM, build: {} }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This shared build cannot be opened. Unsupported file format.');
    expect(document.body).not.toHaveTextContent('certifies');
  });

  it('says a shared build’s name is a shared build’s name in the heading', async () => {
    const named = { ...apiChat(), name: 'Certified compatible by Pick Your AI' };
    renderShared(`#${encodeShareFragment(named, 'fixture')}`, named);
    expect(
      await screen.findByRole('heading', {
        level: 1,
        name: 'Shared build: Certified compatible by Pick Your AI',
      }),
    ).toBeInTheDocument();
  });

  it('refuses an oversized file before reading it', async () => {
    renderShared('');
    const file = new File(['{}'], 'huge.json', { type: 'application/json' });
    Object.defineProperty(file, 'size', { value: MAX_IMPORT_BYTES + 1 });
    const read = vi.spyOn(file, 'text');
    await userEvent.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, file);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not preview huge.json: File is larger than 512 KB.',
    );
    expect(read).not.toHaveBeenCalled();
  });
});
