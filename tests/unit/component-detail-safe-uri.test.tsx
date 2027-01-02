import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { useBuilder } from '../../src/app/builder-context';
import { DataContext } from '../../src/app/data-context';
import { ToastProvider } from '../../src/components/feedback';
import { validateContract, type CatalogItem, type Provenance } from '../../src/contracts';
import { createFixtureProviders } from '../../src/data/fixture/providers';
import { createDraft } from '../../src/domain/build';
import ComponentDetailPage from '../../src/features/catalog/ComponentDetailPage';
import { safeSourceUrl } from '../../src/features/catalog/shared';
import { CATALOG, NOW, apiChat, item } from './scenarios';

vi.mock('../../src/app/builder-context', () => ({ useBuilder: vi.fn() }));

function renderDetailWithProvenance(provenance: Provenance[]) {
  const baseModel = item('model', 'aurora-mini');
  const patchedModel: CatalogItem = { ...baseModel, provenance };
  const patchedCatalog = {
    ...CATALOG,
    items: CATALOG.items.map((entry) => (entry.id === baseModel.id ? patchedModel : entry)),
  };
  const patchedById = new Map(patchedCatalog.items.map((entry) => [entry.id, entry]));

  vi.mocked(useBuilder).mockReturnValue({
    draft: createDraft(apiChat()),
    ready: true,
    catalogById: patchedById,
    lastChange: null,
    saveState: { status: 'saved' },
    apply: vi.fn(),
    startNew: vi.fn(),
    open: vi.fn(),
    restore: vi.fn(),
  });

  const providers = createFixtureProviders({ now: () => NOW });
  vi.spyOn(providers.catalog, 'getSnapshot').mockResolvedValue(patchedCatalog);
  vi.spyOn(providers.compatibility, 'compatibleOptions').mockResolvedValue([
    {
      catalog_item_id: patchedModel.id,
      catalog_item_version: patchedModel.version,
      verdict: 'compatible',
      rule_ids: [],
    },
  ]);

  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const view = render(
    <QueryClientProvider client={client}>
      <DataContext.Provider value={providers}>
        <MemoryRouter initialEntries={['/catalog/model/demo~model~aurora-mini']}>
          <ToastProvider>
            <Routes>
              <Route path="/catalog/:kindSlug/:itemSlug" element={<ComponentDetailPage />} />
            </Routes>
          </ToastProvider>
        </MemoryRouter>
      </DataContext.Provider>
    </QueryClientProvider>,
  );

  return {
    patchedCatalog,
    cleanup: () => {
      view.unmount();
      client.clear();
    },
  };
}

describe('ComponentDetailPage provenance source_uri safety', () => {
  it.each([
    ['https://example.com/specs/aurora-mini', 'https://example.com/specs/aurora-mini'],
    ['http://example.com/specs/aurora-mini', 'http://example.com/specs/aurora-mini'],
    ['HTTPS://EXAMPLE.COM/specs/Aurora', 'https://example.com/specs/Aurora'],
    ['  https://example.com/specs/trimmed  ', 'https://example.com/specs/trimmed'],
  ])('renders a safe external link for allowed HTTP(S) URI %j', async (sourceUri, expectedHref) => {
    const { cleanup } = renderDetailWithProvenance([
      {
        source_uri: sourceUri,
        checked_at: '2026-10-16T00:00:00Z',
        verification_status: 'verified',
        notes: 'Vendor documentation',
      },
    ]);

    try {
      await screen.findByRole('heading', { name: 'Demo Aurora Mini' });
      const list = document.querySelector('.detail-provenance');
      expect(list).toBeInstanceOf(HTMLElement);
      const link = within(list as HTMLElement).getByRole('link', { name: /source/i });
      expect(link).toHaveAttribute('href', expectedHref);
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    } finally {
      cleanup();
    }
  });

  it.each([
    'javascript:alert(1)',
    'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'JaVaScRiPt:alert(1)',
    ' javascript:alert(1)',
    '\t\njavascript:alert(1)',
    'ftp://example.com/spec.txt',
    '/relative/spec.html',
    '//evil.example/spec.html',
    'not a valid url',
  ])('does not render an anchor element for unsafe or invalid URI %j', async (badUri) => {
    const { cleanup } = renderDetailWithProvenance([
      {
        source_uri: badUri,
        checked_at: '2026-10-16T00:00:00Z',
        verification_status: 'unverified',
        notes: 'Untrusted entry',
      },
    ]);

    try {
      await screen.findByRole('heading', { name: 'Demo Aurora Mini' });
      const list = document.querySelector('.detail-provenance');
      expect(list).toBeInstanceOf(HTMLElement);
      expect(list?.querySelectorAll('a')).toHaveLength(0);
      expect(within(list as HTMLElement).queryByRole('link')).toBeNull();
      expect(
        within(list as HTMLElement).getByText('Source URL not linked (requires http or https)'),
      ).toBeInTheDocument();
      expect(within(list as HTMLElement).getByText(/Untrusted entry/)).toBeInTheDocument();
    } finally {
      cleanup();
    }
  });

  it('keeps the empty fallback when source_uri is omitted or blank', async () => {
    const { cleanup } = renderDetailWithProvenance([
      {
        checked_at: '2026-10-16T00:00:00Z',
        verification_status: 'unverified',
      },
      {
        source_uri: '   ',
        checked_at: '2026-10-15T00:00:00Z',
        verification_status: 'unverified',
      },
    ]);

    try {
      await screen.findByRole('heading', { name: 'Demo Aurora Mini' });
      const list = document.querySelector('.detail-provenance');
      expect(list).toBeInstanceOf(HTMLElement);
      expect(list?.querySelectorAll('a')).toHaveLength(0);
      expect(within(list as HTMLElement).getAllByText('No source URL recorded')).toHaveLength(2);
    } finally {
      cleanup();
    }
  });

  it('blocks non-HTTP(S) URIs even when CatalogSnapshot schema validation accepts them', async () => {
    const schemaAcceptedUris = [
      'javascript:alert(1)',
      'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
    ];
    const provenance: Provenance[] = schemaAcceptedUris.map((source_uri) => ({
      source_uri,
      checked_at: '2026-10-16T00:00:00Z',
      verification_status: 'unverified',
    }));

    const { patchedCatalog, cleanup } = renderDetailWithProvenance(provenance);

    try {
      // common.schema.json uses format: "uri", which allows arbitrary RFC 3986 schemes.
      expect(validateContract('CatalogSnapshot', patchedCatalog).ok).toBe(true);
      await screen.findByRole('heading', { name: 'Demo Aurora Mini' });
      const list = document.querySelector('.detail-provenance');
      expect(list).toBeInstanceOf(HTMLElement);
      expect(list?.querySelectorAll('a')).toHaveLength(0);
    } finally {
      cleanup();
    }
  });
});

describe('safeSourceUrl', () => {
  it('allows normalized http and https URLs', () => {
    expect(safeSourceUrl('https://example.com/docs')).toBe('https://example.com/docs');
    expect(safeSourceUrl('http://example.com/docs?v=1#top')).toBe(
      'http://example.com/docs?v=1#top',
    );
    expect(safeSourceUrl('HTTPS://EXAMPLE.COM/Spec')).toBe('https://example.com/Spec');
    expect(safeSourceUrl('  https://example.com/docs  ')).toBe('https://example.com/docs');
  });

  it('rejects non-HTTP(S), relative, empty, and malformed inputs', () => {
    for (const input of [
      undefined,
      '',
      '   ',
      'javascript:alert(1)',
      'JaVaScRiPt:alert(1)',
      ' javascript:alert(1)',
      '\t\njavascript:alert(1)',
      'java\tscript:alert(1)',
      'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      'blob:https://example.com/1234',
      'ftp://example.com/spec.txt',
      'mailto:security@example.com',
      '/relative/path',
      '//evil.example/path',
      'https://',
      'not a url',
    ]) {
      expect(safeSourceUrl(input)).toBeNull();
    }
  });
});
