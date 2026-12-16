/*
 * Per-route document metadata and indexability definitions aligned with `src/app/routes.tsx`.
 * `index.html` holds the root fallback without a shared canonical; `<RouteMeta />` updates
 * `<title>`, description, canonical, Open Graph, Twitter, and robots tags on navigation.
 */
import { KIND_LABELS, isComponentKind, kindFromSlug } from '../contracts';
import type { ComponentKind } from '../contracts';

export const SITE_ORIGIN = 'https://pickyour.ai';
export const SITE_NAME = 'Pick Your AI';

export interface RouteMetaEntry {
  path: string;
  title: string;
  ogTitle?: string;
  description: string;
  ogDescription?: string;
  indexable: boolean;
}

export interface ResolvedRouteMeta {
  title: string;
  ogTitle: string;
  description: string;
  ogDescription: string;
  canonicalUrl: string | null;
  ogUrl: string;
  robots: 'noindex' | null;
}

const HOME_OG_TITLE = `${SITE_NAME} — Build a compatible AI stack`;
const HOME_OG_DESCRIPTION =
  'Pick compatible AI components across seven layers and see what is selected, missing, incompatible or unknown. Preview with synthetic data.';

export const STATIC_ROUTE_META: readonly RouteMetaEntry[] = [
  {
    path: '/',
    title: `${SITE_NAME} — Build an AI stack that fits`,
    ogTitle: HOME_OG_TITLE,
    description:
      'Pick Your AI is a builder for complete AI stacks: pick compatible models, infrastructure, retrieval, agents, training and operations components. Preview with synthetic data.',
    ogDescription: HOME_OG_DESCRIPTION,
    indexable: true,
  },
  {
    path: '/builder',
    title: `Builder — ${SITE_NAME}`,
    description:
      'Build and check an AI stack across seven layers with contract-driven compatibility checks and lower-bound cost estimates. Preview with synthetic data.',
    indexable: true,
  },
  {
    path: '/catalog',
    title: `Catalog — ${SITE_NAME}`,
    description:
      'Browse AI stack components by tier and kind, inspect recorded specifications, and check compatibility against your draft. Preview with synthetic data.',
    indexable: true,
  },
  {
    path: '/compare',
    title: `Compare — ${SITE_NAME}`,
    description:
      'Compare AI stack components, saved builds, and revisions side by side with difference markers and contract findings. Preview with synthetic data.',
    indexable: true,
  },
  {
    path: '/templates',
    title: `Starter templates — ${SITE_NAME}`,
    description:
      'Explore starter AI stack templates across common workloads and open one as an editable draft in the builder. Preview with synthetic data.',
    indexable: true,
  },
  {
    path: '/methodology',
    title: `Methodology — ${SITE_NAME}`,
    description:
      'How Pick Your AI evaluates stack compatibility, unknown checks, cost bounds, and synthetic demo data under the published contract.',
    indexable: true,
  },
  {
    path: '/about',
    title: `About — ${SITE_NAME}`,
    description:
      'About Pick Your AI: goals, open research basis, contract-first design, and how contributors participate.',
    indexable: true,
  },
  {
    path: '/team',
    title: `Team — ${SITE_NAME}`,
    description:
      'Meet the Pick Your AI contributors and maintainers building the research, contracts, and stack planner.',
    indexable: true,
  },
  {
    path: '/legal',
    title: `Privacy and terms — ${SITE_NAME}`,
    description:
      'Plain-language privacy notice and terms for the Pick Your AI preview, local browser storage, and optional contacts notice.',
    indexable: true,
  },
  {
    path: '/builds',
    title: `My Builds — ${SITE_NAME}`,
    description:
      'Saved AI stack drafts stored locally in this browser for editing, exporting, and comparing. Preview with synthetic data.',
    indexable: false,
  },
  {
    path: '/summary',
    title: `Build summary — ${SITE_NAME}`,
    description:
      'Printable compatibility, cost, and component summary for the active local AI stack build. Preview with synthetic data.',
    indexable: false,
  },
  {
    path: '/shared',
    title: `Shared build — ${SITE_NAME}`,
    description:
      'Read-only preview of a shared AI stack link decoded in your browser without server storage. Preview with synthetic data.',
    indexable: false,
  },
  {
    path: '/ascii-study',
    title: `ASCII stack study — ${SITE_NAME}`,
    description: 'Interactive study of the seven-layer AI stack diagram used across Pick Your AI.',
    indexable: false,
  },
];

/**
 * Static routes are prerendered to `dist/<route>/index.html`, which Apache serves at
 * `/<route>/` (a request for `/<route>` gets a `mod_dir` 301 to the slash form). Canonical,
 * `og:url` and sitemap URLs therefore use the trailing-slash form for every route but `/`.
 */
export function canonicalPath(path: string): string {
  return path === '/' ? '/' : `${path}/`;
}

export const INDEXABLE_PATHS: readonly string[] = STATIC_ROUTE_META.filter(
  (entry) => entry.indexable,
).map((entry) => entry.path);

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
    const canonicalUrl = `${SITE_ORIGIN}${canonicalPath(exact.path)}`;
    return {
      title: exact.title,
      ogTitle: exact.ogTitle ?? exact.title,
      description: exact.description,
      ogDescription: exact.ogDescription ?? exact.description,
      canonicalUrl,
      ogUrl: canonicalUrl,
      robots: exact.indexable ? null : 'noindex',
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
