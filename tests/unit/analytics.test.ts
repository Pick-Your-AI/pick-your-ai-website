import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  catalogSearchTerm,
  trackEvent,
  trackOutboundClick,
  trackPageView,
} from '../../src/lib/analytics';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const loader = read('public/analytics.js');

type Entry = Record<string, unknown>;
interface Page {
  dataLayer?: (Entry | ArrayLike<unknown>)[];
  pyaiAnalytics?: { pageView: (entry: Entry) => void; event: (entry: Entry) => void };
}

/** Runs the real loader against a stand-in page. */
function open(href: string, referrer = '') {
  const scripts: string[] = [];
  const location = new URL(href);
  const window: Page = {};
  runInNewContext(loader, {
    window,
    location,
    URL,
    URLSearchParams,
    document: {
      referrer,
      createElement: () => ({}),
      head: { appendChild: (s: { src: string }) => scripts.push(s.src) },
    },
  });
  return { window, location, scripts, layer: () => (window.dataLayer ?? []) as Entry[] };
}

afterEach(() => vi.unstubAllGlobals());

describe('Google Tag Manager loader', () => {
  it('is referenced once by the document', () => {
    expect(read('index.html').match(/src="\/analytics\.js"/g)).toHaveLength(1);
  });

  it('does nothing outside the production host', () => {
    const page = open('http://localhost:4317/');
    expect(page.window).toEqual({});
    expect(page.scripts).toEqual([]);
  });

  it('sets consent defaults before loading the container once', () => {
    const page = open('https://pickyour.ai/');
    page.window.pyaiAnalytics!.pageView({ event: 'page_view', page_title: 'Home' });
    expect(page.scripts).toHaveLength(1);
    const layer = page.layer();
    expect(layer[0]).toMatchObject({ 0: 'consent', 1: 'default' });
    expect(layer[0]![2]).toMatchObject({
      analytics_storage: 'denied',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
    });
    // The 27 EU states, IS, LI, NO, GB and CH.
    const regions =
      'AT BE BG CH CY CZ DE DK EE ES FI FR GB GR HR HU IE IS IT LI LT LU LV MT NL NO PL PT RO SE SI SK';
    expect([...(layer[0]![2] as { region: string[] }).region].sort().join(' ')).toBe(regions);
    expect(layer[1]![2]).toMatchObject({
      analytics_storage: 'granted',
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
    });
    expect(layer[1]![2]).not.toHaveProperty('region');
    expect(layer[2]).toMatchObject({ 0: 'set' });
    expect(layer[3]).toEqual({ page_location: 'https://pickyour.ai/', page_referrer: '' });
    expect(layer[4]).toMatchObject({ event: 'gtm.js' });
    expect(page.scripts[0]).toBe('https://www.googletagmanager.com/gtm.js?id=GTM-KCX6VT9Q');
  });

  it('reports only the origin of another site, and the previous route without its query', () => {
    const page = open(
      'https://pickyour.ai/?utm_source=news',
      'https://mail.example/inbox/42?u=jane',
    );
    page.window.pyaiAnalytics!.pageView({ event: 'page_view' });
    expect(page.layer().at(-1)!.page_referrer).toBe('https://mail.example');
    page.location.href = 'https://pickyour.ai/catalog?q=private';
    page.window.pyaiAnalytics!.pageView({ event: 'page_view' });
    expect(page.layer().at(-1)).toMatchObject({
      page_location: 'https://pickyour.ai/catalog',
      page_referrer: 'https://pickyour.ai/',
    });
  });

  it('keeps private query values out of the page address', () => {
    const page = open(
      'https://pickyour.ai/catalog?q=jane%40example.com&layer=T1&ct=abc&utm_source=pickyour-crm#x',
      'https://pickyour.ai/compare?builds=build.a,build.b',
    );
    page.window.pyaiAnalytics!.pageView({ event: 'page_view', page_title: 'Catalog' });
    expect(page.layer().at(-1)).toEqual({
      event: 'page_view',
      page_location: 'https://pickyour.ai/catalog?utm_source=pickyour-crm',
      page_referrer: 'https://pickyour.ai/compare',
      page_title: 'Catalog',
    });
  });

  it('credits the page after a share link to the referrer the visitor arrived with', () => {
    const page = open('https://pickyour.ai/shared#b1.private', 'https://mail.example/in?u=j');
    page.window.pyaiAnalytics!.pageView({ event: 'page_view' });
    expect(page.layer()).toEqual([]);
    page.location.href = 'https://pickyour.ai/builder';
    page.window.pyaiAnalytics!.pageView({ event: 'page_view' });
    expect(page.layer().at(-1)).toMatchObject({
      page_location: 'https://pickyour.ai/builder',
      page_referrer: 'https://mail.example',
    });
    expect(JSON.stringify(page.layer())).not.toMatch(/private|u=j/);
  });

  it('gives the GA4 script clean defaults before it loads and again on each route', () => {
    const page = open(
      'https://pickyour.ai/catalog?q=private&ct=abc',
      'https://mail.example/in?u=j',
    );
    const sets = () => page.layer().filter((entry) => entry[0] === 'set');
    expect(sets().map((entry) => entry[1])).toEqual([
      {
        page_location: 'https://pickyour.ai/catalog',
        page_referrer: 'https://mail.example',
        send_page_view: false,
      },
    ]);
    page.window.pyaiAnalytics!.pageView({ event: 'page_view' });
    page.location.href = 'https://pickyour.ai/compare?builds=build.a';
    page.window.pyaiAnalytics!.pageView({ event: 'page_view' });
    expect(sets().at(-1)![1]).toEqual({
      page_location: 'https://pickyour.ai/compare',
      page_referrer: 'https://pickyour.ai/catalog',
      send_page_view: false,
    });
    expect(JSON.stringify(page.layer())).not.toMatch(/private|abc|u=j|build\.a/);
  });

  it('loads and records nothing on a share link until the visitor moves on', () => {
    const page = open('https://pickyour.ai/shared#b1.secret');
    page.window.pyaiAnalytics!.pageView({ event: 'page_view', page_title: 'Shared build' });
    page.window.pyaiAnalytics!.event({ event: 'build_start' });
    expect(page.scripts).toEqual([]);
    expect(page.window.dataLayer).toBeUndefined();
    page.location.href = 'https://pickyour.ai/builder';
    page.window.pyaiAnalytics!.pageView({ event: 'page_view', page_title: 'Builder' });
    expect(page.scripts).toHaveLength(1);
    expect(JSON.stringify(page.layer())).not.toContain('secret');
    expect(page.layer()[3]).toMatchObject({ page_location: 'https://pickyour.ai/builder' });
  });
});

describe('trackEvent', () => {
  it('clears parameters left by an earlier event', () => {
    const event = vi.fn();
    vi.stubGlobal('pyaiAnalytics', { event });
    trackEvent('build_start', { method: 'starter', starter_id: 'document-qa-rag' });
    trackEvent('build_export', { file_format: 'json' });
    const last = event.mock.calls[1]![0] as Entry;
    expect(last).toMatchObject({ event: 'build_export', file_format: 'json' });
    expect(Object.keys(last)).toContain('starter_id');
    expect(last.starter_id).toBeUndefined();
  });

  it('sets the same keys on a page view', () => {
    const event = vi.fn();
    const pageView = vi.fn();
    vi.stubGlobal('pyaiAnalytics', { event, pageView });
    trackEvent('share', { method: 'copy_link', content_type: 'build' });
    trackPageView('Home');
    const view = pageView.mock.calls[0]![0] as Entry;
    expect(Object.keys(view)).toEqual(Object.keys(event.mock.calls[0]![0] as Entry));
    expect(view).toMatchObject({ event: 'page_view', page_title: 'Home', method: undefined });
  });

  it('is silent when the loader is absent', () => {
    expect(() => trackEvent('share')).not.toThrow();
  });
});

describe('trackOutboundClick', () => {
  const press = (href: string, type = 'click', button = 0) => {
    const event = vi.fn();
    vi.stubGlobal('pyaiAnalytics', { event });
    document.body.innerHTML = `<a href="${href}"><span>link</span></a>`;
    document.addEventListener(type, trackOutboundClick as EventListener, { once: true });
    const span = document.querySelector('span')!;
    span.dispatchEvent(new MouseEvent(type, { bubbles: true, button }));
    document.body.innerHTML = '';
    return event.mock.calls.map(([entry]) => entry as Entry);
  };

  it('sends the host name and never the full address', () => {
    const [entry] = press('https://github.com/jane-doe?tab=stars');
    expect(entry).toMatchObject({ event: 'outbound_click', link_domain: 'github.com' });
    expect(JSON.stringify(entry)).not.toContain('jane');
    expect(press('https://github.com/x', 'auxclick', 1)).toHaveLength(1);
  });

  it('ignores internal links, other schemes and the right button', () => {
    expect(press('/builder')).toEqual([]);
    expect(press('mailto:jane@example.com')).toEqual([]);
    expect(press('https://github.com/x', 'auxclick', 2)).toEqual([]);
  });
});

describe('catalogSearchTerm', () => {
  const names = ['Aurora Embed Small', 'Harbor Vector Store'];

  it('reports whole words from the catalog, not the typed text', () => {
    expect(catalogSearchTerm(' RORA emb', names)).toBe('aurora embed');
    expect(catalogSearchTerm('store', names)).toBe('store');
  });

  it('hides text that matches nothing', () => {
    expect(catalogSearchTerm('jane doe', names)).toBe('(no match)');
    expect(catalogSearchTerm('', names)).toBe('(no match)');
  });
});
