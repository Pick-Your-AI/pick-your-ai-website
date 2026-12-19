import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { STATIC_ROUTE_META, resolvedStaticHead } from '../src/app/route-meta-manifest.ts';
import type { StaticRouteHead } from '../src/app/route-meta-manifest.ts';

/*
 * Prerendered per-route heads (issue #441).
 *
 * The host is a static SPA and social/link-preview scrapers do not execute
 * JavaScript, so the runtime head manager alone leaves every shared sub-page
 * previewing as the homepage. At build time this plugin copies the built
 * index.html to dist/<route>/index.html for each non-root static route with
 * that route's title, description, canonical, Open Graph, Twitter, and
 * robots tags already in the HTML. Asset URLs stay absolute.
 *
 * Serving dependency (operations-owned, not changed here): a real
 * dist/<route>/ directory makes Apache mod_dir answer GET /<route> with
 * 301 -> /<route>/ (DirectorySlash) unless the operations change lands
 * first (DirectorySlash Off plus an internal rewrite of an existing
 * directory request to <dir>/index.html, ahead of the SPA fallback).
 * That keeps the no-slash canonical/og:url/sitemap form this manifest
 * emits; without it, scripts/deploy/verify-live.sh step 4 (no redirect
 * following, requires 200) fails and the deploy rolls back. This PR
 * must not ship to production before that operations change.
 *
 * The root dist/index.html is deliberately left untouched: it is the
 * fallback for unknown and dynamic paths (e.g. /catalog/:kind/:item) and
 * must not carry a canonical that aliases those responses to `/`. The
 * homepage head already in index.html is correct for `/` itself.
 *
 * dist/route-heads.json records what was emitted so scripts/check-dist.mjs
 * can verify every prerendered file and the sitemap against the manifest
 * without duplicating the route list.
 */

function escapeAttribute(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function escapeText(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function setMetaContent(
  html: string,
  attr: 'name' | 'property',
  key: string,
  content: string,
): string {
  const tagPattern = new RegExp(`<meta\\b[^>]*\\b${attr}="${key}"[^>]*>`, 'i');
  const match = html.match(tagPattern);
  if (!match) {
    throw new Error(`prerender-heads: index.html has no <meta ${attr}="${key}"> to update`);
  }
  const tag = match[0];
  // Replacer functions throughout: manifest text may contain $&, $' or
  // $` sequences, which String.replace would otherwise expand.
  const updated = /\bcontent="[^"]*"/i.test(tag)
    ? tag.replace(/\bcontent="[^"]*"/i, () => `content="${escapeAttribute(content)}"`)
    : tag.replace(/\s*\/?>$/, () => ` content="${escapeAttribute(content)}" />`);
  return html.replace(tag, () => updated);
}

/** Returns `html` with its head rewritten for one static route. Throws if a required tag is absent. */
export function renderPrerenderedHtml(html: string, head: StaticRouteHead): string {
  if (!/<title>[^<]*<\/title>/i.test(html)) {
    throw new Error('prerender-heads: index.html has no <title> to update');
  }
  let out = html.replace(
    /<title>[^<]*<\/title>/i,
    () => `<title>${escapeText(head.title)}</title>`,
  );
  out = setMetaContent(out, 'name', 'description', head.description);
  out = setMetaContent(out, 'property', 'og:title', head.ogTitle);
  out = setMetaContent(out, 'property', 'og:description', head.ogDescription);
  out = setMetaContent(out, 'property', 'og:url', head.ogUrl);
  out = setMetaContent(out, 'name', 'twitter:title', head.ogTitle);
  out = setMetaContent(out, 'name', 'twitter:description', head.ogDescription);

  // Canonical and robots are inserted (or replaced) rather than required in
  // the source shell, which intentionally omits both.
  out = out.replace(/\s*<link\b[^>]*\brel="canonical"[^>]*>/gi, '');
  out = out.replace(/\s*<meta\b[^>]*\bname="robots"[^>]*>/gi, '');
  const extra = [
    `    <link rel="canonical" href="${escapeAttribute(head.canonicalUrl)}" />`,
    ...(head.robots
      ? [`    <meta name="robots" content="${escapeAttribute(head.robots)}" />`]
      : []),
  ].join('\n');
  if (!out.includes('</head>')) {
    throw new Error('prerender-heads: index.html has no </head>');
  }
  return out.replace('</head>', () => `${extra}\n  </head>`);
}

/** Output file (relative to dist/) serving one static route path. */
export function prerenderedFileForPath(path: string): string {
  return path === '/' ? 'index.html' : `${path.replace(/^\//, '')}/index.html`;
}

export function prerenderHeadsPlugin(): Plugin {
  let outDir = '';
  return {
    name: 'pyai-prerender-heads',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    // Runs after the bundle (including dist/index.html) is written; the HTML
    // entry is not part of the Rollup bundle in Vite 8, so read it from disk.
    closeBundle() {
      const shellHtml = readFileSync(resolve(outDir, 'index.html'), 'utf8');
      const emitted = STATIC_ROUTE_META.filter((entry) => entry.path !== '/').map((entry) => {
        const head = resolvedStaticHead(entry);
        const fileName = prerenderedFileForPath(entry.path);
        const target = resolve(outDir, fileName);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, renderPrerenderedHtml(shellHtml, head), 'utf8');
        return {
          path: head.path,
          file: fileName,
          title: head.title,
          canonicalUrl: head.canonicalUrl,
          robots: head.robots,
          indexable: head.indexable,
        };
      });
      writeFileSync(
        resolve(outDir, 'route-heads.json'),
        JSON.stringify({ routes: emitted }, null, 2) + '\n',
        'utf8',
      );
    },
  };
}
