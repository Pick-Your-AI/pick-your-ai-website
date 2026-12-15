import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router';
import { act } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  INDEXABLE_PATHS,
  SITE_ORIGIN,
  STATIC_ROUTE_META,
  applyRouteMeta,
  resolveRouteMeta,
} from '../../src/app/route-meta';
import { routes } from '../../src/app/routes';
import { RouteMeta } from '../../src/components/layout';

const ROOT = resolve(import.meta.dirname, '../..');

function resetHeadFromIndexHtml(): void {
  const html = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  document.head.innerHTML = parsed.head.innerHTML;
}

describe('route metadata, sitemap, and robots consistency', () => {
  beforeEach(() => {
    resetHeadFromIndexHtml();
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

  it('uses "Pick Your AI" consistently without brand drift and preserves home head alignment', () => {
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

  it('resolves catalog kind/item routes, trailing slashes, and malformed slugs safely', () => {
    expect(resolveRouteMeta('/methodology/').canonicalUrl).toBe('https://pickyour.ai/methodology');

    const kindMeta = resolveRouteMeta('/catalog/model');
    expect(kindMeta.title).toBe('AI Model catalog — Pick Your AI');
    expect(kindMeta.canonicalUrl).toBe('https://pickyour.ai/catalog/model');
    expect(kindMeta.robots).toBeNull();

    const itemMeta = resolveRouteMeta('/catalog/model/demo~model~aurora-large');
    expect(itemMeta.title).toBe('AI Model component — Pick Your AI');
    expect(itemMeta.canonicalUrl).toBe('https://pickyour.ai/catalog/model/demo~model~aurora-large');
    expect(itemMeta.robots).toBeNull();

    const malformed = resolveRouteMeta('/catalog/model/%E0%A4%A');
    expect(malformed.title).toBe('Page not found — Pick Your AI');
    expect(malformed.canonicalUrl).toBeNull();
    expect(malformed.robots).toBe('noindex');

    const unknownKind = resolveRouteMeta('/catalog/not-a-kind');
    expect(unknownKind.title).toBe('Page not found — Pick Your AI');
    expect(unknownKind.robots).toBe('noindex');
  });
});
