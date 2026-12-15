import { render, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { DataContext } from '../../src/app/data-context';
import { useBuilder } from '../../src/app/builder-context';
import { Layout } from '../../src/components/layout';
import { createFixtureProviders } from '../../src/data/fixture/providers';

vi.mock('../../src/app/builder-context', () => ({ useBuilder: vi.fn() }));

describe('footer Learn column navigation', () => {
  it('renders a Team link to /team in the Learn column without altering header nav', () => {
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

    const footer = screen.getByRole('contentinfo');
    const learnHeading = within(footer).getByRole('heading', { level: 2, name: 'Learn' });
    const learnColumn = learnHeading.closest('.footer-column');
    expect(learnColumn).not.toBeNull();

    const teamLink = within(learnColumn as HTMLElement).getByRole('link', { name: 'Team' });
    expect(teamLink).toHaveAttribute('href', '/team');

    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    expect(within(nav).queryByRole('link', { name: 'Team' })).not.toBeInTheDocument();
  });
});
