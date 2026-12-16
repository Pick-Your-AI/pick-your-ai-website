import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { STATIC_ROUTE_META, resolveRouteMeta, type ResolvedRouteMeta } from '../src/app/route-meta';

const escapeAttr = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeText = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function setMeta(html: string, attr: 'name' | 'property', key: string, content: string): string {
  const re = new RegExp(`<meta\\s+${attr}="${key}"\\s+content="[^"]*"\\s*/?>`);
  const tag = `<meta ${attr}="${key}" content="${escapeAttr(content)}" />`;
  if (!re.test(html)) throw new Error(`prerender-heads: index.html has no ${attr}="${key}" tag`);
  return html.replace(re, () => tag);
}

/** Rewrites the static `index.html` head for one route. Exported for unit tests. */
export function renderHead(indexHtml: string, meta: ResolvedRouteMeta): string {
  // Collapse multi-line tags emitted by the source formatting so attribute matching is stable.
  let html = indexHtml.replace(
    /<meta\s+([^>]*?)\s*\/?>/g,
    (_m, attrs: string) => `<meta ${attrs.replace(/\s+/g, ' ').trim()} />`,
  );
  if (!/<title>[^<]*<\/title>/.test(html))
    throw new Error('prerender-heads: index.html has no <title>');
  const title = `<title>${escapeText(meta.title)}</title>`;
  html = html.replace(/<title>[^<]*<\/title>/, () => title);
  html = setMeta(html, 'name', 'description', meta.description);
  html = setMeta(html, 'property', 'og:title', meta.ogTitle);
  html = setMeta(html, 'property', 'og:description', meta.ogDescription);
  html = setMeta(html, 'property', 'og:url', meta.ogUrl);
  html = setMeta(html, 'name', 'twitter:title', meta.ogTitle);
  html = setMeta(html, 'name', 'twitter:description', meta.ogDescription);
  const extra = [
    meta.canonicalUrl ? `<link rel="canonical" href="${escapeAttr(meta.canonicalUrl)}" />` : '',
    meta.robots ? `<meta name="robots" content="${escapeAttr(meta.robots)}" />` : '',
  ]
    .filter(Boolean)
    .join('\n    ');
  return extra ? html.replace('</head>', () => `  ${extra}\n  </head>`) : html;
}

/** Writes `dist/<route>/index.html` with each static route's head, so non-JS scrapers see it. */
export function prerenderHeadsPlugin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'pyai-prerender-heads',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const indexHtml = readFileSync(join(outDir, 'index.html'), 'utf8');
      for (const entry of STATIC_ROUTE_META) {
        if (entry.path === '/') continue;
        const dir = join(outDir, entry.path.slice(1));
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'index.html'), renderHead(indexHtml, resolveRouteMeta(entry.path)));
      }
    },
  };
}
