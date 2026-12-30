/*
 * Reports page views and events to Google Tag Manager through `public/analytics.js`, which exists only on
 * the production host and drops everything on share-link pages. Event plan: `docs/ANALYTICS.md`.
 * Never pass build names, build IDs, objectives, settings, file names, full link addresses or typed text.
 */
interface AnalyticsParams {
  method?: 'blank' | 'starter' | 'import' | 'copy' | 'catalog' | 'detail' | 'compare' | 'copy_link';
  content_type?: 'build';
  starter_id?: string;
  component_kind?: string;
  component_id?: string;
  file_format?: 'json' | 'markdown';
  search_term?: string;
  link_domain?: string;
}

export type AnalyticsEvent =
  'build_start' | 'component_add' | 'build_export' | 'search' | 'share' | 'outbound_click';

type Entry = Record<string, unknown>;
type AnalyticsWindow = Window & {
  pyaiAnalytics?: { pageView: (entry: Entry) => void; event: (entry: Entry) => void };
};

/** Every push sets every key, because GTM keeps a value until another push replaces it. */
const NO_PARAMS: Record<keyof AnalyticsParams | 'page_title', undefined> = {
  page_title: undefined,
  method: undefined,
  content_type: undefined,
  starter_id: undefined,
  component_kind: undefined,
  component_id: undefined,
  file_format: undefined,
  search_term: undefined,
  link_domain: undefined,
};

export function trackEvent(event: AnalyticsEvent, params: AnalyticsParams = {}): void {
  (window as AnalyticsWindow).pyaiAnalytics?.event({ event, ...NO_PARAMS, ...params });
}

/** The loader adds the cleaned address and referrer. */
export function trackPageView(title: string): void {
  (window as AnalyticsWindow).pyaiAnalytics?.pageView({
    event: 'page_view',
    ...NO_PARAMS,
    page_title: title,
  });
}

/** Reports a followed link to another host by its host name only: Team links are personal profiles. */
export function trackOutboundClick(event: MouseEvent): void {
  // `click` is the main button or the keyboard; `auxclick` also fires for the right button.
  if (event.type === 'auxclick' && event.button !== 1) return;
  const link = event.target instanceof Element ? event.target.closest('a') : null;
  if (!link || !/^https?:$/.test(link.protocol) || link.host === window.location.host) return;
  trackEvent('outbound_click', { link_domain: link.hostname });
}

/**
 * What a catalog search is reported as: the matching words of a public catalog name, completed to whole
 * words ("rora emb" becomes "aurora embed"). The visitor's own text is never reported, because it could be
 * private; text that matches no name becomes "(no match)".
 */
export function catalogSearchTerm(typed: string, names: readonly string[]): string {
  const query = typed.trim().toLowerCase();
  for (const name of query ? names : []) {
    const text = name.toLowerCase();
    const at = text.indexOf(query);
    if (at === -1) continue;
    const start = text.lastIndexOf(' ', at) + 1;
    const end = text.indexOf(' ', at + query.length);
    return text.slice(start, end === -1 ? undefined : end);
  }
  return '(no match)';
}
