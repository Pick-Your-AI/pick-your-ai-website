/*
 * Runtime per-route document metadata. Static entries live in
 * route-meta-manifest.ts (shared with the build-time prerender plugin so
 * non-JS link previews and the running app agree); this module resolves
 * dynamic catalog paths and applies the result to document.head on
 * navigation. `index.html` holds the root fallback without a shared
 * canonical, so unknown/dynamic SPA responses do not alias to `/`.
 */
import { KIND_LABELS, isComponentKind, kindFromSlug } from '../contracts';
import type { ComponentKind } from '../contracts';
import {
  SITE_NAME,
  SITE_ORIGIN,
  STATIC_ROUTE_META,
  resolvedStaticHead,
} from './route-meta-manifest';
import type { RouteMetaEntry } from './route-meta-manifest';

export { INDEXABLE_PATHS, SITE_NAME, SITE_ORIGIN, STATIC_ROUTE_META } from './route-meta-manifest';
export type { RouteMetaEntry, StaticRouteHead } from './route-meta-manifest';

export interface ResolvedRouteMeta {
  title: string;
  ogTitle: string;
  description: string;
  ogDescription: string;
  canonicalUrl: string | null;
  ogUrl: string;
  robots: 'noindex' | null;
}
const STATIC_BY_PATH = new Map<string, RouteMetaEntry>(
  STATIC_ROUTE_META.map((entry) => [entry.path.toLowerCase(), entry]),
);

function normalizePathname(pathname: string): string {
  const withoutQuery = pathname.split(/[?#]/, 1)[0] || '/';
  if (withoutQuery.length > 1 && withoutQuery.endsWith('/')) {
    return withoutQuery.slice(0, -1);
  }
  return withoutQuery || '/';
}

function resolveKindSlug(slug: string): ComponentKind | null {
  const candidate = kindFromSlug(slug);
  return isComponentKind(candidate) ? candidate : null;
}

function safeDecodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

export function buildNotFoundMeta(pathname: string): ResolvedRouteMeta {
  const normalized = normalizePathname(pathname);
  const notFoundTitle = `Page not found — ${SITE_NAME}`;
  const notFoundDescription = `There is no page at this path on ${SITE_NAME}.`;
  return {
    title: notFoundTitle,
    ogTitle: notFoundTitle,
    description: notFoundDescription,
    ogDescription: notFoundDescription,
    canonicalUrl: null,
    ogUrl: `${SITE_ORIGIN}${normalized}`,
    robots: 'noindex',
  };
}

export function buildCatalogItemMeta(
  kindSlug: string,
  itemSlug: string,
  item: { name: string; kind: ComponentKind },
): ResolvedRouteMeta {
  const label = KIND_LABELS[item.kind];
  const canonicalUrl = `${SITE_ORIGIN}/catalog/${kindSlug}/${itemSlug}`;
  const title = `${item.name} — ${label} — ${SITE_NAME}`;
  const description = `Inspect specifications, compatibility checks, and pricing details for ${item.name} (${label}). Preview with synthetic data.`;
  return {
    title,
    ogTitle: title,
    description,
    ogDescription: description,
    canonicalUrl,
    ogUrl: canonicalUrl,
    robots: null,
  };
}

export function resolveRouteMeta(pathname: string): ResolvedRouteMeta {
  const normalized = normalizePathname(pathname);
  // React Router matches static route segments case-insensitively by default.
  const exact = STATIC_BY_PATH.get(normalized.toLowerCase());
  if (exact) {
    const head = resolvedStaticHead(exact);
    return {
      title: head.title,
      ogTitle: head.ogTitle,
      description: head.description,
      ogDescription: head.ogDescription,
      canonicalUrl: head.canonicalUrl,
      ogUrl: head.ogUrl,
      robots: head.robots,
    };
  }

  const segments = normalized.split('/').filter(Boolean);
  if (
    (segments[0] ?? '').toLowerCase() === 'catalog' &&
    segments.length >= 2 &&
    segments.length <= 3
  ) {
    const kind = resolveKindSlug(segments[1] ?? '');
    if (kind) {
      const label = KIND_LABELS[kind];
      if (segments.length === 2) {
        const canonicalUrl = `${SITE_ORIGIN}/catalog/${segments[1]}`;
        const title = `${label} catalog — ${SITE_NAME}`;
        const description = `Compare ${label} components, compatibility buckets, and estimated cost lines for your AI stack. Preview with synthetic data.`;
        return {
          title,
          ogTitle: title,
          description,
          ogDescription: description,
          canonicalUrl,
          ogUrl: canonicalUrl,
          robots: null,
        };
      }
      const decodedItem = safeDecodeSegment(segments[2] ?? '');
      if (decodedItem) {
        // Stay noindex without a canonical until ComponentDetailPage verifies item existence.
        const title = `${label} component — ${SITE_NAME}`;
        const description = `Inspect specifications, compatibility checks, and pricing details for this ${label} component. Preview with synthetic data.`;
        return {
          title,
          ogTitle: title,
          description,
          ogDescription: description,
          canonicalUrl: null,
          ogUrl: `${SITE_ORIGIN}/catalog/${segments[1]}/${segments[2]}`,
          robots: 'noindex',
        };
      }
    }
  }

  return buildNotFoundMeta(normalized);
}

function upsertMeta(doc: Document, attr: 'name' | 'property', key: string, content: string): void {
  let el = doc.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = doc.createElement('meta');
    el.setAttribute(attr, key);
    doc.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function removeMeta(doc: Document, attr: 'name' | 'property', key: string): void {
  doc.head.querySelector(`meta[${attr}="${key}"]`)?.remove();
}

function upsertCanonical(doc: Document, href: string | null): void {
  const existing = doc.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!href) {
    existing?.remove();
    return;
  }
  if (existing) {
    existing.setAttribute('href', href);
    return;
  }
  const link = doc.createElement('link');
  link.setAttribute('rel', 'canonical');
  link.setAttribute('href', href);
  doc.head.appendChild(link);
}

function writeHeadMeta(meta: ResolvedRouteMeta, doc: Document): ResolvedRouteMeta {
  doc.title = meta.title;
  upsertMeta(doc, 'name', 'description', meta.description);
  upsertMeta(doc, 'property', 'og:title', meta.ogTitle);
  upsertMeta(doc, 'property', 'og:description', meta.ogDescription);
  upsertMeta(doc, 'property', 'og:url', meta.ogUrl);
  upsertMeta(doc, 'name', 'twitter:title', meta.ogTitle);
  upsertMeta(doc, 'name', 'twitter:description', meta.ogDescription);
  upsertCanonical(doc, meta.canonicalUrl);
  if (meta.robots) {
    upsertMeta(doc, 'name', 'robots', meta.robots);
  } else {
    removeMeta(doc, 'name', 'robots');
  }
  return meta;
}

/** Applies the resolved route metadata onto `document.head` without duplicating static tags. */
export function applyRouteMeta(pathname: string, doc: Document = document): ResolvedRouteMeta {
  return writeHeadMeta(resolveRouteMeta(pathname), doc);
}

/** Applies verified component metadata once `ComponentDetailPage` resolves a valid catalog item. */
export function applyCatalogItemMeta(
  kindSlug: string,
  itemSlug: string,
  item: { name: string; kind: ComponentKind },
  doc: Document = document,
): ResolvedRouteMeta {
  return writeHeadMeta(buildCatalogItemMeta(kindSlug, itemSlug, item), doc);
}

/** Applies 404 `noindex` metadata when a dynamic lookup resolves to no matching record. */
export function applyNotFoundMeta(pathname: string, doc: Document = document): ResolvedRouteMeta {
  return writeHeadMeta(buildNotFoundMeta(pathname), doc);
}

/** Applies `noindex` metadata when the router error boundary renders outside `Layout`. */
export function applyErrorMeta(pathname: string, doc: Document = document): ResolvedRouteMeta {
  const normalized = normalizePathname(pathname);
  const title = `Something went wrong — ${SITE_NAME}`;
  const description = `An error occurred while loading this page on ${SITE_NAME}.`;
  return writeHeadMeta(
    {
      title,
      ogTitle: title,
      description,
      ogDescription: description,
      canonicalUrl: null,
      ogUrl: `${SITE_ORIGIN}${normalized}`,
      robots: 'noindex',
    },
    doc,
  );
}
