import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { DataContext } from '../../src/app/data-context';
import { createFixtureProviders } from '../../src/data/fixture/providers';
import LegalPage from '../../src/pages/LegalPage';

function renderLegalPage() {
  return render(
    <DataContext.Provider value={createFixtureProviders()}>
      <MemoryRouter>
        <LegalPage />
      </MemoryRouter>
    </DataContext.Provider>,
  );
}

describe('neutrality and conflict-of-interest policy (#472)', () => {
  it('publishes no-paid-placement, no-model-sales, and team-linked disclosure rules', () => {
    renderLegalPage();
    const region = screen.getByRole('region', {
      name: 'Neutrality and conflict-of-interest policy',
    });

    expect(region).toHaveTextContent(/no paid placement/i);
    expect(region).toHaveTextContent(/does not sell models/i);
    expect(region).toHaveTextContent(/no affiliate links, referral links or affiliate tracking/i);
    expect(region).toHaveTextContent(/same rules and evidence requirements/i);
    expect(region).toHaveTextContent(/recused from decisions/i);
    expect(region).toHaveTextContent(/VerdantBloom/i);
    expect(region).toHaveTextContent(
      /disclosed both on the provider's listing and in this register/i,
    );
    expect(region).toHaveTextContent(/proposed and not yet formally adopted/i);
  });
});
