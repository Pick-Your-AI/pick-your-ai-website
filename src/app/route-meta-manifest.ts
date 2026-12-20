/*
 * Static route metadata manifest: the single source for per-route title,
 * description, canonical URL, and indexability. Kept dependency-free so the
 * build (scripts/prerender-heads-plugin.ts) and the runtime head manager
 * (src/app/route-meta.ts) read exactly the same entries; paths must stay in
 * step with the static routes in src/app/routes.tsx (unit-tested).
 */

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

/** Fully resolved head values for one static route, ready to render or apply. */
export interface StaticRouteHead {
  path: string;
  title: string;
  ogTitle: string;
  description: string;
  ogDescription: string;
  canonicalUrl: string;
  ogUrl: string;
  robots: 'noindex' | null;
  indexable: boolean;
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

export const INDEXABLE_PATHS: readonly string[] = STATIC_ROUTE_META.filter(
  (entry) => entry.indexable,
).map((entry) => entry.path);

/** Resolves one manifest entry to the exact head values both renderers must emit. */
export function resolvedStaticHead(entry: RouteMetaEntry): StaticRouteHead {
  const canonicalUrl = `${SITE_ORIGIN}${entry.path}`;
  return {
    path: entry.path,
    title: entry.title,
    ogTitle: entry.ogTitle ?? entry.title,
    description: entry.description,
    ogDescription: entry.ogDescription ?? entry.description,
    canonicalUrl,
    ogUrl: canonicalUrl,
    robots: entry.indexable ? null : 'noindex',
    indexable: entry.indexable,
  };
}
