/*
 * Team page data: approved member profiles, read live from the Pick Your AI Discord bridge.
 *
 * Members publish a profile with the bridge's `/profile` command and an organization owner (or a
 * Marketing lead) approves it in Discord. The bridge then serves every approved profile at
 * `GET <base>/team.json`. Nothing here is bundled into the site: the page fetches the list when it
 * is opened, so approvals appear without a redeploy.
 *
 * The payload is untrusted. Every field is checked, malformed cards are dropped one by one, only
 * http(s) links and https photos are kept, and text is rendered as text (never as HTML). A link is
 * labelled with a site's name only when it points to that site, and the list and its text fields
 * have size limits, so one response cannot fill the page.
 */
import { DataError } from './errors';

export const DEFAULT_TEAM_API_URL = 'https://bridge.pickyour.ai';

export const TEAM_SCHEMA_VERSION = 1;

export const LINK_KEYS = [
  'github',
  'linkedin',
  'instagram',
  'x',
  'bluesky',
  'youtube',
  'tiktok',
  'website',
  'other',
] as const;
export type LinkKey = (typeof LINK_KEYS)[number];

export const LINK_LABELS: Record<LinkKey, string> = {
  github: 'GitHub',
  linkedin: 'LinkedIn',
  instagram: 'Instagram',
  x: 'X',
  bluesky: 'Bluesky',
  youtube: 'YouTube',
  tiktok: 'TikTok',
  website: 'Website',
  other: 'Link',
};

/**
 * The hosts a named link may point to (the host itself or a subdomain). A link under one of these
 * keys that points anywhere else is still shown, but as a plain "Link": the label "GitHub" on a
 * link to another site would vouch for it.
 */
export const LINK_HOSTS: Partial<Record<LinkKey, readonly string[]>> = {
  github: ['github.com'],
  linkedin: ['linkedin.com'],
  instagram: ['instagram.com'],
  x: ['x.com', 'twitter.com'],
  bluesky: ['bsky.app'],
  youtube: ['youtube.com', 'youtu.be'],
  tiktok: ['tiktok.com'],
};

/** Size limits for one response. Longer text is cut with an ellipsis; extra entries are dropped. */
export const TEAM_LIMITS = {
  members: 200,
  id: 64,
  name: 80,
  role: 120,
  bio: 600,
  highlight: 300,
  contributions: 8,
  teams: 12,
  team: 60,
  url: 2048,
} as const;

export interface TeamMember {
  id: string;
  name: string;
  role: string;
  bio: string;
  highlights: { contributions: string[]; outside?: string; funFact?: string };
  teams: string[];
  links: { key: LinkKey; url: string }[];
  /** Absolute https URL of the approved photo, or null (render a placeholder). */
  photo: string | null;
}

export interface TeamList {
  generatedAt: string | null;
  members: TeamMember[];
  /** Cards dropped as malformed or duplicate. */
  skipped: number;
}

const MALFORMED = 'The team list is in a format this page does not understand.';

/** Base URL from `VITE_TEAM_API_URL`, falling back to the bridge's address (bridge.pickyour.ai). */
export function teamApiUrl(env: { VITE_TEAM_API_URL?: string } = import.meta.env): string {
  const raw = env.VITE_TEAM_API_URL?.trim() || DEFAULT_TEAM_API_URL;
  return raw.replace(/\/+$/, '');
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const text = (v: unknown): string | null => (typeof v === 'string' ? v.trim() : null);

/** Trimmed text cut to `max` characters, with an ellipsis when something was cut. */
const clipped = (v: unknown, max: number): string | null => {
  const value = text(v);
  return value && value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
};

/** The label key a link may carry: its own when the host belongs to that site, otherwise `other`. */
export function linkKeyFor(key: LinkKey, url: string): LinkKey {
  const hosts = LINK_HOSTS[key];
  if (!hosts) return key;
  const host = new URL(url).hostname.toLowerCase();
  return hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`)) ? key : 'other';
}

/** Returns the URL when it parses as http(s), otherwise null. */
export function safeHttpUrl(v: unknown, { httpsOnly = false } = {}): string | null {
  if (typeof v !== 'string' || v.length > TEAM_LIMITS.url) return null;
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    return null;
  }
  if (url.protocol === 'https:') return url.href;
  if (url.protocol === 'http:' && !httpsOnly) return url.href;
  return null;
}

/**
 * One card from the payload, or null when a required field is missing or the wrong type.
 * With `photoOrigin`, a photo is kept only when it is served from that origin (the bridge), the
 * only image host the CSP allows; any other host falls back to initials.
 */
export function parseMember(
  raw: unknown,
  { photoOrigin }: { photoOrigin?: string } = {},
): TeamMember | null {
  if (!isRecord(raw)) return null;
  if (raw.schemaVersion !== undefined && raw.schemaVersion !== TEAM_SCHEMA_VERSION) return null;
  const id = text(raw.id);
  const name = clipped(raw.name, TEAM_LIMITS.name);
  if (!id || id.length > TEAM_LIMITS.id || !name) return null;
  const role = clipped(raw.role, TEAM_LIMITS.role) ?? '';
  const bio = clipped(raw.bio, TEAM_LIMITS.bio) ?? '';

  const h = isRecord(raw.highlights) ? raw.highlights : {};
  const contributions = Array.isArray(h.contributions)
    ? h.contributions
        .map((c) => clipped(c, TEAM_LIMITS.highlight))
        .filter((c): c is string => Boolean(c))
        .slice(0, TEAM_LIMITS.contributions)
    : [];
  const outside = clipped(h.outside, TEAM_LIMITS.highlight) || undefined;
  const funFact = clipped(h.funFact, TEAM_LIMITS.highlight) || undefined;

  const teams = Array.isArray(raw.teams)
    ? raw.teams
        .map((t) => clipped(t, TEAM_LIMITS.team))
        .filter((t): t is string => Boolean(t))
        .slice(0, TEAM_LIMITS.teams)
    : [];

  const links: TeamMember['links'] = [];
  if (isRecord(raw.links)) {
    for (const key of LINK_KEYS) {
      const url = safeHttpUrl(raw.links[key]);
      if (!url) continue;
      const label = linkKeyFor(key, url);
      // The same address twice is listed once, under the name that belongs to it if one does.
      const listed = links.find((l) => l.url === url);
      if (!listed) links.push({ key: label, url });
      else if (listed.key === 'other') listed.key = label;
    }
  }

  let photo = raw.photo == null ? null : safeHttpUrl(raw.photo, { httpsOnly: true });
  if (photo && photoOrigin && new URL(photo).origin !== photoOrigin) photo = null;

  return {
    id,
    name,
    role,
    bio,
    highlights: { contributions, ...(outside ? { outside } : {}), ...(funFact ? { funFact } : {}) },
    teams,
    links,
    photo,
  };
}

/**
 * Validates the whole list. An unknown schema version is an error; bad cards are skipped. If every
 * card was dropped, that is a format problem (bridge schema drift), not an empty team.
 */
export function parseTeamList(data: unknown, opts: { photoOrigin?: string } = {}): TeamList {
  if (!isRecord(data) || data.schemaVersion !== TEAM_SCHEMA_VERSION || !Array.isArray(data.members))
    throw new DataError('malformed', MALFORMED);
  const seen = new Set<string>();
  const members: TeamMember[] = [];
  let skipped = 0;
  for (const raw of data.members) {
    const m = members.length < TEAM_LIMITS.members ? parseMember(raw, opts) : null;
    if (!m || seen.has(m.id)) {
      skipped++;
      continue;
    }
    seen.add(m.id);
    members.push(m);
  }
  if (members.length === 0 && skipped > 0) throw new DataError('malformed', MALFORMED);
  return { generatedAt: text(data.generatedAt), members, skipped };
}

/** Network and server failures can succeed later; a format mismatch will not. */
export const isRetryableTeamError = (e: unknown) =>
  !(e instanceof DataError) || e.kind !== 'malformed';

export async function fetchTeam(
  baseUrl: string = teamApiUrl(),
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  timeoutMs = 15_000,
): Promise<TeamList> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}/team.json`, {
        headers: { Accept: 'application/json' },
        credentials: 'omit',
        signal: controller.signal,
      });
    } catch (cause) {
      throw new DataError('network', 'The team list could not be reached.', { cause });
    }
    if (!response.ok)
      throw new DataError(
        response.status === 404 ? 'not_found' : 'http',
        `The team list is unavailable right now (HTTP ${response.status}).`,
        { status: response.status },
      );
    let data: unknown;
    try {
      data = await response.json();
    } catch (cause) {
      // A body that stalls past the deadline is a connection problem, not a format mismatch.
      if (controller.signal.aborted)
        throw new DataError('network', 'The team list could not be reached.', { cause });
      throw new DataError('malformed', MALFORMED, { cause });
    }
    return parseTeamList(data, { photoOrigin: new URL(baseUrl).origin });
  } finally {
    clearTimeout(timer);
  }
}

/** Up to two initials for the placeholder avatar, from words that contain a letter or digit. */
export function initials(name: string): string {
  const firsts = name
    .trim()
    .split(/\s+/)
    .map((w) => w.match(/[\p{L}\p{N}]/u)?.[0])
    .filter((c): c is string => Boolean(c));
  const letters = firsts.length > 1 ? [firsts[0], firsts[firsts.length - 1]] : firsts;
  return letters.join('').toUpperCase();
}
