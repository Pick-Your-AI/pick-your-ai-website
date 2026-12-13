import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { DataContext } from '../../src/app/data-context';
import { useBuilder } from '../../src/app/builder-context';
import { Layout } from '../../src/components/layout';
import { createFixtureProviders } from '../../src/data/fixture/providers';

vi.mock('../../src/app/builder-context', () => ({ useBuilder: vi.fn() }));

describe('leaderboard navigation and legacy /contributors redirect', () => {
  it('renders Leaderboard in #mainNav and Contributor leaderboard in the footer', () => {
    vi.mocked(useBuilder).mockReturnValue({ draft: null } as unknown as ReturnType<
      typeof useBuilder
    >);
    const router = createMemoryRouter(
      [
        {
          path: '/',
          element: <Layout />,
          children: [{ index: true, element: <h1>Home</h1> }],
        },
      ],
      { initialEntries: ['/'] },
    );

    render(
      <DataContext.Provider value={createFixtureProviders()}>
        <RouterProvider router={router} />
      </DataContext.Provider>,
    );

    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    expect(nav.id).toBe('mainNav');
    for (const label of [
      'Discover',
      'Builder',
      'Catalog',
      'Compare',
      'My Builds',
      'Methodology',
      'About',
      'Leaderboard',
    ]) {
      expect(within(nav).getByRole('link', { name: label })).toBeInTheDocument();
    }

    const navLeaderboard = within(nav).getByRole('link', { name: 'Leaderboard' });
    expect(navLeaderboard).toHaveAttribute('href', 'https://leaderboard.pickyour.ai');
    expect(navLeaderboard).toHaveClass('nav-link');

    const footer = screen.getByRole('contentinfo');
    const footerLeaderboard = within(footer).getByRole('link', { name: 'Contributor leaderboard' });
    expect(footerLeaderboard).toHaveAttribute('href', 'https://leaderboard.pickyour.ai');
  });

  it('redirects /contributors and /contributors/ to https://leaderboard.pickyour.ai/ before the SPA fallback', () => {
    const activeLines = readFileSync(resolve(process.cwd(), 'public/.htaccess'), 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('#'));

    const httpsIdx = activeLines.findIndex((line) =>
      /^RewriteRule\s+\^\s+https:\/\/%\{HTTP_HOST\}%\{REQUEST_URI\}\s+\[R=301,L,NE\]$/.test(line),
    );
    const redirectIdx = activeLines.findIndex(
      (line) =>
        line === 'RewriteRule ^contributors/?$ https://leaderboard.pickyour.ai/ [R=301,L,NC,NE]',
    );
    const spaIdx = activeLines.findIndex((line) => line === 'RewriteRule ^ index.html [L]');

    expect(httpsIdx).toBeGreaterThan(-1);
    expect(redirectIdx).toBeGreaterThan(httpsIdx);
    expect(spaIdx).toBeGreaterThan(redirectIdx);
    // Ensure no stray RewriteCond accidentally guards the /contributors redirect.
    expect(activeLines[redirectIdx - 1]).not.toMatch(/^RewriteCond\b/);
  });
});
