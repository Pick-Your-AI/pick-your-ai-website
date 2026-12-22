import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, waitFor } from '@testing-library/react';
import {
  MemoryRouter,
  Route,
  RouterProvider,
  Routes,
  createMemoryRouter,
  useNavigate,
} from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DataContext } from '../../src/app/data-context';
import {
  INDEXABLE_PATHS,
  SITE_NAME,
  SITE_ORIGIN,
  STATIC_ROUTE_META,
  applyRouteMeta,
  resolveRouteMeta,
} from '../../src/app/route-meta';
import { routes } from '../../src/app/routes';
import { ToastProvider } from '../../src/components/feedback';
import { RouteMeta } from '../../src/components/layout';
import { createFixtureProviders } from '../../src/data/fixture/providers';
import { createDraft } from '../../src/domain/build';
import ComponentDetailPage from '../../src/features/catalog/ComponentDetailPage';
import { RouteError } from '../../src/pages/RouteError';
import { BY_ID, NOW, apiChat } from './scenarios';

vi.mock('../../src/app/builder-context', () => ({ useBuilder: vi.fn() }));

import { useBuilder } from '../../src/app/builder-context';

const ROOT = resolve(import.meta.dirname, '../..');

function resetHeadFromIndexHtml(): string {
  const html = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  document.head.innerHTML = parsed.head.innerHTML;
  return html;
}

function renderCatalogDetail(initialPath: string) {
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
  return render(
    <QueryClientProvider client={client}>
      <DataContext.Provider value={providers}>
        <MemoryRouter initialEntries={[initialPath]}>
          <ToastProvider>
            <RouteMeta />
            <Routes>
              <Route path="/catalog/:kindSlug/:itemSlug" element={<ComponentDetailPage />} />
            </Routes>
          </ToastProvider>
        </MemoryRouter>
      </DataContext.Provider>
    </QueryClientProvider>,
  );
}

describe('route metadata, sitemap, and robots consistency', () => {
  let indexHtml = '';

  beforeEach(() => {
    indexHtml = resetHeadFromIndexHtml();
  });

  it('omits a static canonical in index.html so non-root SPA responses do not alias to /', () => {
    expect(indexHtml).not.toMatch(/<link\b[^>]*rel=["']canonical["']/i);
    expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();
  });

  it('covers every static route defined in src/app/routes.tsx without drift', () => {
    const childRoutes = routes[0]?.children ?? [];
    const staticRouterPaths = childRoutes
      .filter((r) => !r.path?.includes(':') && r.path !== '*')
      .map((r) => (r.index ? '/' : `/${r.path}`))
      .sort();

    const metaPaths = STATIC_ROUTE_META.map((entry) => entry.path).sort();
    expect(metaPaths).toEqual(staticRouterPaths);
  });

  it('lists every indexable route and excludes noindex routes in public/sitemap.xml', () => {
    const sitemap = readFileSync(resolve(ROOT, 'public/sitemap.xml'), 'utf8');
    const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual(INDEXABLE_PATHS.map((path) => `${SITE_ORIGIN}${path}`));

    for (const entry of STATIC_ROUTE_META.filter((e) => !e.indexable)) {
      expect(locs).not.toContain(`${SITE_ORIGIN}${entry.path}`);
    }
  });

  it('advertises the sitemap from public/robots.txt', () => {
    const robots = readFileSync(resolve(ROOT, 'public/robots.txt'), 'utf8');
    expect(robots).toMatch(/^User-agent:\s*\*/m);
    expect(robots).toMatch(/^Allow:\s*\//m);
    expect(robots).toMatch(/^Sitemap:\s*https:\/\/pickyour\.ai\/sitemap\.xml$/m);
  });

  it('uses "Pick Your AI" consistently without brand drift and aligns home head metadata', () => {
    const home = STATIC_ROUTE_META.find((entry) => entry.path === '/')!;
    applyRouteMeta('/');
    expect(document.title).toBe(home.title);
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      `${SITE_ORIGIN}/`,
    );
    for (const entry of STATIC_ROUTE_META) {
      for (const value of [entry.title, entry.ogTitle, entry.description, entry.ogDescription]) {
        if (!value) continue;
        expect(value).not.toMatch(/PickYour\.AI|PickYourAI/);
      }
    }
  });

  it('updates title, description, canonical, OG/Twitter, and robots tags across navigation without duplicating tags', () => {
    let navigateFn!: (to: string) => void;
    function Navigator() {
      navigateFn = useNavigate();
      return null;
    }

    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route
            path="*"
            element={
              <>
                <Navigator />
                <RouteMeta />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(document.title).toBe('Pick Your AI — Build an AI stack that fits');
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://pickyour.ai/',
    );

    act(() => navigateFn('/methodology'));
    expect(document.title).toBe('Methodology — Pick Your AI');
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://pickyour.ai/methodology',
    );
    expect(document.head.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe(
      'https://pickyour.ai/methodology',
    );
    expect(document.head.querySelector('meta[property="og:title"]')?.getAttribute('content')).toBe(
      'Methodology — Pick Your AI',
    );
    expect(document.head.querySelector('meta[name="twitter:title"]')?.getAttribute('content')).toBe(
      'Methodology — Pick Your AI',
    );
    expect(document.head.querySelectorAll('meta[name="description"]')).toHaveLength(1);
    expect(document.head.querySelectorAll('link[rel="canonical"]')).toHaveLength(1);
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();

    act(() => navigateFn('/builds'));
    expect(document.title).toBe('My Builds — Pick Your AI');
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe(
      'noindex',
    );
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://pickyour.ai/builds',
    );

    act(() => navigateFn('/does-not-exist'));
    expect(document.title).toBe('Page not found — Pick Your AI');
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe(
      'noindex',
    );
    expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();

    act(() => navigateFn('/about'));
    expect(document.title).toBe('About — Pick Your AI');
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://pickyour.ai/about',
    );
  });

  it('resolves static routes case-insensitively and preserves kind slug casing rules', () => {
    expect(resolveRouteMeta('/methodology/').canonicalUrl).toBe('https://pickyour.ai/methodology');

    const aboutUpper = resolveRouteMeta('/About');
    expect(aboutUpper.title).toBe('About — Pick Your AI');
    expect(aboutUpper.canonicalUrl).toBe('https://pickyour.ai/about');
    expect(aboutUpper.ogUrl).toBe('https://pickyour.ai/about');
    expect(aboutUpper.robots).toBeNull();

    const builderUpper = resolveRouteMeta('/Builder/');
    expect(builderUpper.title).toBe('Builder — Pick Your AI');
    expect(builderUpper.canonicalUrl).toBe('https://pickyour.ai/builder');
    expect(builderUpper.robots).toBeNull();

    const catalogKindUpper = resolveRouteMeta('/Catalog/model');
    expect(catalogKindUpper.title).toBe('AI Model catalog — Pick Your AI');
    expect(catalogKindUpper.canonicalUrl).toBe('https://pickyour.ai/catalog/model');
    expect(catalogKindUpper.robots).toBeNull();

    const unknownKindCase = resolveRouteMeta('/catalog/Model');
    expect(unknownKindCase.title).toBe('Page not found — Pick Your AI');
    expect(unknownKindCase.canonicalUrl).toBeNull();
    expect(unknownKindCase.robots).toBe('noindex');

    const provisionalItem = resolveRouteMeta('/catalog/model/demo~model~aurora-mini');
    expect(provisionalItem.canonicalUrl).toBeNull();
    expect(provisionalItem.robots).toBe('noindex');

    const malformed = resolveRouteMeta('/catalog/model/%E0%A4%A');
    expect(malformed.title).toBe('Page not found — Pick Your AI');
    expect(malformed.canonicalUrl).toBeNull();
    expect(malformed.robots).toBe('noindex');
  });

  it('sets verified item title and canonical when ComponentDetailPage finds an item', async () => {
    renderCatalogDetail('/catalog/model/demo~model~aurora-mini');
    await waitFor(() => expect(document.title).toBe('Demo Aurora Mini — AI Model — Pick Your AI'));
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://pickyour.ai/catalog/model/demo~model~aurora-mini',
    );
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
    expect(document.head.querySelector('meta[property="og:title"]')?.getAttribute('content')).toBe(
      'Demo Aurora Mini — AI Model — Pick Your AI',
    );
  });

  it('gives the underscore spelling of a kind the same canonical address as the hyphen one', async () => {
    for (const path of ['/catalog/vector-database', '/catalog/vector_database']) {
      const meta = resolveRouteMeta(path);
      expect(meta.canonicalUrl).toBe('https://pickyour.ai/catalog/vector-database');
      expect(meta.ogUrl).toBe('https://pickyour.ai/catalog/vector-database');
    }

    renderCatalogDetail('/catalog/vector_database/demo~vector_database~vectorstore');
    await waitFor(() => expect(document.title).toMatch(/^Demo VectorStore — /));
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://pickyour.ai/catalog/vector-database/demo~vector_database~vectorstore',
    );
    expect(document.head.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe(
      'https://pickyour.ai/catalog/vector-database/demo~vector_database~vectorstore',
    );
  });

  it('describes the sharing image to link previews', () => {
    const content = (selector: string) =>
      document.head.querySelector(selector)?.getAttribute('content');
    const jpeg = readFileSync(resolve(ROOT, 'public/og-card.jpg'));
    const frame = jpeg.indexOf(Buffer.from([0xff, 0xc0]));
    expect(content('meta[property="og:image:width"]')).toBe(String(jpeg.readUInt16BE(frame + 7)));
    expect(content('meta[property="og:image:height"]')).toBe(String(jpeg.readUInt16BE(frame + 5)));
    expect(content('meta[property="og:site_name"]')).toBe(SITE_NAME);
    expect(content('meta[name="twitter:image"]')).toBe(content('meta[property="og:image"]'));
    expect(content('meta[name="twitter:image:alt"]')).toBe(
      content('meta[property="og:image:alt"]'),
    );
  });

  it('marks missing or mismatched catalog items noindex without canonical', async () => {
    renderCatalogDetail('/catalog/model/nonexistent');
    await waitFor(() => expect(document.title).toBe('Page not found — Pick Your AI'));
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe(
      'noindex',
    );
    expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();

    renderCatalogDetail('/catalog/accelerator/demo~model~aurora-mini');
    await waitFor(() => expect(document.title).toBe('Page not found — Pick Your AI'));
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe(
      'noindex',
    );
    expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();
  });

  it('updates metadata to noindex on RouteError outside Layout', async () => {
    applyRouteMeta('/about');
    const router = createMemoryRouter(
      [
        {
          path: '/broken',
          loader: () => {
            throw new Error('Unavailable');
          },
          errorElement: <RouteError />,
        },
      ],
      { initialEntries: ['/broken'] },
    );
    render(<RouterProvider router={router} />);
    await waitFor(() => expect(document.title).toBe('Something went wrong — Pick Your AI'));
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe(
      'noindex',
    );
    expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();
  });
});
