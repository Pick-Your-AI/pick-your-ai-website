import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  prerenderedFileForPath,
  renderPrerenderedHtml,
} from '../../scripts/prerender-heads-plugin';
import { STATIC_ROUTE_META, resolvedStaticHead } from '../../src/app/route-meta-manifest';

const ROOT = resolve(import.meta.dirname, '../..');
const shell = readFileSync(resolve(ROOT, 'index.html'), 'utf8');

function headFor(path: string) {
  const entry = STATIC_ROUTE_META.find((e) => e.path === path);
  if (!entry) throw new Error(`no manifest entry for ${path}`);
  return resolvedStaticHead(entry);
}

describe('prerendered per-route heads (issue #441)', () => {
  it('rewrites title, description, canonical, OG, and Twitter tags for an indexable route', () => {
    const head = headFor('/methodology');
    const html = renderPrerenderedHtml(shell, head);
    const doc = new DOMParser().parseFromString(html, 'text/html');

    expect(doc.title).toBe('Methodology — Pick Your AI');
    expect(doc.head.querySelector('meta[name="description"]')?.getAttribute('content')).toBe(
      head.description,
    );
    expect(doc.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://pickyour.ai/methodology',
    );
    expect(doc.head.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe(
      'https://pickyour.ai/methodology',
    );
    expect(doc.head.querySelector('meta[property="og:title"]')?.getAttribute('content')).toBe(
      'Methodology — Pick Your AI',
    );
    expect(doc.head.querySelector('meta[property="og:description"]')?.getAttribute('content')).toBe(
      head.ogDescription,
    );
    expect(doc.head.querySelector('meta[name="twitter:title"]')?.getAttribute('content')).toBe(
      'Methodology — Pick Your AI',
    );
    expect(doc.head.querySelector('meta[name="robots"]')).toBeNull();
    // Exactly one of each tag: scrapers must not see the homepage values too.
    expect(doc.head.querySelectorAll('title')).toHaveLength(1);
    expect(doc.head.querySelectorAll('meta[property="og:url"]')).toHaveLength(1);
    expect(doc.head.querySelectorAll('link[rel="canonical"]')).toHaveLength(1);
  });

  it('marks non-indexable routes noindex in the prerendered head', () => {
    for (const path of ['/builds', '/summary', '/shared', '/ascii-study']) {
      const html = renderPrerenderedHtml(shell, headFor(path));
      const doc = new DOMParser().parseFromString(html, 'text/html');
      expect(doc.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe(
        'noindex',
      );
      expect(doc.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
        `https://pickyour.ai${path}`,
      );
    }
  });

  it('gives every non-root static route a distinct prerendered title and file', () => {
    const titles = new Set<string>();
    const files = new Set<string>();
    for (const entry of STATIC_ROUTE_META.filter((e) => e.path !== '/')) {
      const html = renderPrerenderedHtml(shell, resolvedStaticHead(entry));
      const doc = new DOMParser().parseFromString(html, 'text/html');
      expect(doc.title).toBe(entry.title);
      titles.add(doc.title);
      files.add(prerenderedFileForPath(entry.path));
    }
    expect(titles.size).toBe(STATIC_ROUTE_META.length - 1);
    expect(files.size).toBe(STATIC_ROUTE_META.length - 1);
    expect(prerenderedFileForPath('/about')).toBe('about/index.html');
    expect(prerenderedFileForPath('/')).toBe('index.html');
  });

  it('is idempotent: re-rendering a prerendered shell replaces, never duplicates', () => {
    const once = renderPrerenderedHtml(shell, headFor('/builds'));
    const twice = renderPrerenderedHtml(once, headFor('/about'));
    const doc = new DOMParser().parseFromString(twice, 'text/html');
    expect(doc.title).toBe('About — Pick Your AI');
    expect(doc.head.querySelectorAll('link[rel="canonical"]')).toHaveLength(1);
    expect(doc.head.querySelector('meta[name="robots"]')).toBeNull();
  });

  it('does not expand dollar patterns in manifest text', () => {
    const head = {
      ...headFor('/about'),
      title: "Costs $& and $' explained",
      description: 'Pay $` now',
    };
    const html = renderPrerenderedHtml(shell, head);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.title).toBe("Costs $& and $' explained");
    expect(doc.head.querySelector('meta[name="description"]')?.getAttribute('content')).toBe(
      'Pay $` now',
    );
  });

  it('escapes robots content as an attribute value', () => {
    const robots = 'noindex" data-x="1 & <2>';
    const head = { ...headFor('/builds'), robots: robots as 'noindex' };
    const html = renderPrerenderedHtml(shell, head);
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const meta = doc.head.querySelector('meta[name="robots"]');
    expect(meta?.getAttribute('content')).toBe(robots);
    expect(meta?.hasAttribute('data-x')).toBe(false);
  });

  it('fails the build loudly when the shell loses a required head tag', () => {
    const head = headFor('/about');
    expect(() => renderPrerenderedHtml(shell.replace(/<title>[^<]*<\/title>/, ''), head)).toThrow(
      /no <title>/,
    );
    expect(() =>
      renderPrerenderedHtml(shell.replace(/<meta\s+property="og:url"[^>]*>/, ''), head),
    ).toThrow(/og:url/);
  });
});
