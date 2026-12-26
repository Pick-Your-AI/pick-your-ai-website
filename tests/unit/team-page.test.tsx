import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_TEAM_API_URL,
  fetchTeam,
  initials,
  parseMember,
  parseTeamList,
  safeHttpUrl,
  teamApiUrl,
  TEAM_LIMITS,
  type TeamList,
} from '../../src/data/team';
import { DataError } from '../../src/data/errors';
import TeamPage from '../../src/pages/TeamPage';

/** Synthetic profiles for tests only; not real people. */
const SAM = {
  schemaVersion: 1,
  id: 'octodev',
  name: 'Sam Rivera',
  role: 'Research lead',
  bio: 'Builds the compatibility rules engine.',
  highlights: {
    contributions: ['Designed the stack builder flow'],
    outside: 'Ran the city marathon',
    funFact: 'Got into AI through chess engines',
  },
  teams: ['Research'],
  links: {
    github: 'https://github.com/octodev',
    website: 'javascript:alert(1)',
    x: 'not a url',
    other: 'http://example.test/sam',
  },
  photo: 'https://bridge.test/team/photo/octodev.jpg',
};
const ALEX = {
  schemaVersion: 1,
  id: 'alex',
  name: 'Alex',
  role: '',
  bio: '',
  highlights: { contributions: [] },
  teams: [],
  links: {},
  photo: null,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function renderPage(load: () => Promise<TeamList>) {
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TeamPage load={load} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('team data', () => {
  it('uses the configured base URL, or the bridge default, without a trailing slash', () => {
    expect(teamApiUrl({})).toBe(DEFAULT_TEAM_API_URL);
    expect(teamApiUrl({ VITE_TEAM_API_URL: ' https://team.test/ ' })).toBe('https://team.test');
  });

  it('keeps only http(s) links and https photos', () => {
    expect(safeHttpUrl('https://a.test/x')).toBe('https://a.test/x');
    expect(safeHttpUrl('http://a.test/x')).toBe('http://a.test/x');
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('data:text/html,hi')).toBeNull();
    expect(safeHttpUrl('/relative')).toBeNull();
    expect(safeHttpUrl('http://a.test/p.jpg', { httpsOnly: true })).toBeNull();
    const m = parseMember(SAM)!;
    expect(m.links).toEqual([
      { key: 'github', url: 'https://github.com/octodev' },
      { key: 'other', url: 'http://example.test/sam' },
    ]);
    expect(parseMember({ ...SAM, photo: 'http://bridge.test/p.jpg' })!.photo).toBeNull();
  });

  it('labels a link with a site name only when it points to that site', () => {
    const links = (given: Record<string, string>) => parseMember({ ...SAM, links: given })!.links;
    expect(
      links({
        github: 'https://gist.github.com/octodev',
        x: 'https://twitter.com/octodev',
        youtube: 'https://youtu.be/abc',
      }),
    ).toEqual([
      { key: 'github', url: 'https://gist.github.com/octodev' },
      { key: 'x', url: 'https://twitter.com/octodev' },
      { key: 'youtube', url: 'https://youtu.be/abc' },
    ]);
    // A look-alike host, or any other site, is shown as a plain link.
    expect(
      links({
        github: 'https://github.com.example.test/octodev',
        linkedin: 'https://example.test/in/octodev',
        website: 'https://example.test/',
      }),
    ).toEqual([
      { key: 'other', url: 'https://github.com.example.test/octodev' },
      { key: 'other', url: 'https://example.test/in/octodev' },
      { key: 'website', url: 'https://example.test/' },
    ]);
    // The same address is listed once.
    expect(
      links({ github: 'https://example.test/sam', other: 'https://example.test/sam' }),
    ).toEqual([{ key: 'other', url: 'https://example.test/sam' }]);
    // Under the name that belongs to it, whichever key came first.
    const profile = 'https://www.linkedin.com/in/octodev';
    expect(links({ github: profile, linkedin: profile })).toEqual([
      { key: 'linkedin', url: profile },
    ]);
  });

  it('limits how much one response can put on the page', () => {
    const long = 'word '.repeat(2000);
    const m = parseMember({
      ...SAM,
      name: long,
      bio: long,
      highlights: { contributions: Array.from({ length: 50 }, (_, i) => `Item ${i}`) },
      teams: Array.from({ length: 50 }, (_, i) => `Team ${i}`),
      links: { website: `https://example.test/${'a'.repeat(TEAM_LIMITS.url)}` },
    })!;
    expect(m.name.length).toBeLessThanOrEqual(TEAM_LIMITS.name);
    expect(m.name.endsWith('…')).toBe(true);
    expect(m.bio.length).toBeLessThanOrEqual(TEAM_LIMITS.bio);
    expect(m.highlights.contributions).toHaveLength(TEAM_LIMITS.contributions);
    expect(m.teams).toHaveLength(TEAM_LIMITS.teams);
    expect(m.links).toEqual([]);
    expect(parseMember({ ...SAM, id: 'x'.repeat(TEAM_LIMITS.id + 1) })).toBeNull();

    const many = Array.from({ length: TEAM_LIMITS.members + 25 }, (_, i) => ({
      ...SAM,
      id: `member-${i}`,
    }));
    const list = parseTeamList({ schemaVersion: 1, members: many });
    expect(list.members).toHaveLength(TEAM_LIMITS.members);
    expect(list.skipped).toBe(25);
  });

  it('keeps photos only from the bridge origin the CSP allows', () => {
    const at = { photoOrigin: 'https://bridge.test' };
    expect(parseMember(SAM, at)!.photo).toBe(SAM.photo);
    expect(
      parseMember({ ...SAM, photo: 'https://cdn.discordapp.com/a.png' }, at)!.photo,
    ).toBeNull();
    expect(
      parseMember({ ...SAM, photo: 'https://bridge.test.evil.example/p.jpg' }, at)!.photo,
    ).toBeNull();
    expect(
      parseTeamList(
        { schemaVersion: 1, members: [{ ...SAM, photo: 'https://other.test/p.jpg' }] },
        at,
      ).members[0]?.photo,
    ).toBeNull();
  });

  it('drops malformed and duplicate cards but keeps the rest', () => {
    const list = parseTeamList({
      schemaVersion: 1,
      generatedAt: '2026-12-10T12:00:00Z',
      members: [
        SAM,
        null,
        'x',
        { id: 'noname' },
        { ...SAM, name: 42 },
        { ...ALEX, schemaVersion: 2 },
        SAM,
        ALEX,
      ],
    });
    expect(list.members.map((m) => m.id)).toEqual(['octodev', 'alex']);
    expect(list.generatedAt).toBe('2026-12-10T12:00:00Z');
  });

  it('counts dropped cards, and treats a list where every card was dropped as malformed', () => {
    expect(parseTeamList({ schemaVersion: 1, members: [SAM, { id: 'x' }] }).skipped).toBe(1);
    expect(parseTeamList({ schemaVersion: 1, members: [] })).toMatchObject({
      members: [],
      skipped: 0,
    });
    expect(() => parseTeamList({ schemaVersion: 1, members: [{ id: 'x' }, null] })).toThrow(
      expect.objectContaining({ kind: 'malformed' }),
    );
  });

  it('rejects an unknown schema version or a list without members', () => {
    expect(() => parseTeamList({ schemaVersion: 2, members: [] })).toThrow(DataError);
    expect(() => parseTeamList({ schemaVersion: 1 })).toThrow(DataError);
    expect(() => parseTeamList([])).toThrow(DataError);
  });

  it('fetches /team.json without credentials and maps failures to friendly errors', async () => {
    const ok = vi.fn(async () => json({ schemaVersion: 1, members: [SAM] }));
    const list = await fetchTeam('https://bridge.test', ok as unknown as typeof fetch);
    expect(list.members).toHaveLength(1);
    expect(ok).toHaveBeenCalledWith(
      'https://bridge.test/team.json',
      expect.objectContaining({ credentials: 'omit' }),
    );

    const notFound = vi.fn(async () => json({}, 404)) as unknown as typeof fetch;
    await expect(fetchTeam('https://bridge.test', notFound)).rejects.toMatchObject({
      kind: 'not_found',
      status: 404,
    });
    const offline = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    await expect(fetchTeam('https://bridge.test', offline)).rejects.toMatchObject({
      kind: 'network',
    });
    const html = vi.fn(
      async () => new Response('<html>', { status: 200 }),
    ) as unknown as typeof fetch;
    await expect(fetchTeam('https://bridge.test', html)).rejects.toMatchObject({
      kind: 'malformed',
    });
  });

  it('makes initials from the first and last name', () => {
    expect(initials('Sam Rivera')).toBe('SR');
    expect(initials('alex')).toBe('A');
    expect(initials('Ana María de la Cruz')).toBe('AC');
    expect(initials('Sam Rivera —')).toBe('SR');
    expect(initials('Élodie 🙂')).toBe('É');
    expect(initials('  ')).toBe('');
  });
});

describe('TeamPage', () => {
  it('renders cards with photo or initials, teams, highlights and safe links', async () => {
    renderPage(async () => parseTeamList({ schemaVersion: 1, members: [SAM, ALEX] }));
    expect(screen.getByRole('heading', { level: 1, name: 'Meet the team' })).toBeInTheDocument();

    const sam = await screen.findByRole('article', { name: 'Sam Rivera' });
    expect(within(sam).getByText('Research lead')).toBeInTheDocument();
    expect(within(sam).getByRole('list', { name: 'Teams' })).toHaveTextContent('Research');
    expect(within(sam).getByText('Ran the city marathon')).toBeInTheDocument();
    expect(sam.querySelector('img')).toHaveAttribute('src', SAM.photo);
    const links = within(sam).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      'https://github.com/octodev',
      'http://example.test/sam',
    ]);
    for (const a of links) {
      expect(a).toHaveAttribute('target', '_blank');
      expect(a).toHaveAttribute('rel', 'noopener noreferrer');
    }

    const alex = screen.getByRole('article', { name: 'Alex' });
    expect(alex.querySelector('img')).toBeNull();
    expect(within(alex).getByText('A')).toHaveClass('team-placeholder');
  });

  it('renders member text as text, never as HTML', async () => {
    renderPage(async () =>
      parseTeamList({
        schemaVersion: 1,
        members: [{ ...ALEX, bio: '<img src=x onerror=alert(1)>' }],
      }),
    );
    const card = await screen.findByRole('article', { name: 'Alex' });
    expect(within(card).getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument();
    expect(card.querySelector('img')).toBeNull();
  });

  it('shows an empty state when nobody is published yet', async () => {
    renderPage(async () => ({ generatedAt: null, members: [], skipped: 0 }));
    expect(await screen.findByText('No profiles yet')).toBeInTheDocument();
  });

  it('shows a friendly error with a working retry', async () => {
    let fail = true;
    const load = vi.fn(async () => {
      if (fail) throw new DataError('http', 'The team list is unavailable right now (HTTP 503).');
      return parseTeamList({ schemaVersion: 1, members: [ALEX] });
    });
    renderPage(load);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("The team list didn't load");
    expect(alert).toHaveTextContent('HTTP 503');
    fail = false;
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('article', { name: 'Alex' })).toBeInTheDocument();
  });

  it('offers no retry for a format mismatch, which would fail the same way again', async () => {
    const load = vi.fn(async () => parseTeamList({ schemaVersion: 2, members: [] }));
    renderPage(load);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("The team list didn't load");
    expect(alert).toHaveTextContent('format this page does not understand');
    expect(within(alert).queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('falls back to initials when a photo fails to load', async () => {
    renderPage(async () => parseTeamList({ schemaVersion: 1, members: [SAM] }));
    const card = await screen.findByRole('article', { name: 'Sam Rivera' });
    fireEvent.error(card.querySelector('img')!);
    expect(card.querySelector('img')).toBeNull();
    expect(within(card).getByText('SR')).toHaveClass('team-placeholder');
  });

  it('classes a response body that times out as a retryable network error', async () => {
    const stalled = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener('abort', () =>
            controller.error(new DOMException('aborted', 'AbortError')),
          );
        },
      });
      return new Response(body, { status: 200 });
    }) as unknown as typeof fetch;
    await expect(fetchTeam('https://bridge.test', stalled, 20)).rejects.toMatchObject({
      kind: 'network',
    });
  });
});
