import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { DataContext } from '../../src/app/data-context';
import { createFixtureProviders } from '../../src/data/fixture/providers';
import LegalPage from '../../src/pages/LegalPage';

// The Discord developer portal links to these anchors as the bot's
// Terms of Service and Privacy Policy URLs; renaming them breaks those links.
describe('Discord bot policies', () => {
  it('keeps the anchors the Discord app links to', () => {
    const { container } = render(
      <DataContext.Provider value={createFixtureProviders()}>
        <MemoryRouter>
          <LegalPage />
        </MemoryRouter>
      </DataContext.Provider>,
    );
    expect(container.querySelector('#discord-bot-privacy')).not.toBeNull();
    expect(container.querySelector('#discord-bot-terms')).not.toBeNull();
    expect(container.querySelector('#discord-noise-bot')).not.toBeNull();
    expect(
      screen.getByText(/reads message content only in threads of the\s+#resources channel/i),
    ).toBeTruthy();
    expect(screen.getByText(/Pick Your AI Noise \(voice allowlist bot\)/i)).toBeTruthy();
    expect(screen.getByText(/noise\.pickyour\.ai/i)).toBeTruthy();
    expect(screen.getByText(/90 days/i)).toBeTruthy();
    expect(
      screen.getByText(/message a server moderator or organization maintainer in Discord/i),
    ).toBeTruthy();
  });

  it('states when Noise controls and removal become available', () => {
    render(
      <DataContext.Provider value={createFixtureProviders()}>
        <MemoryRouter>
          <LegalPage />
        </MemoryRouter>
      </DataContext.Provider>,
    );
    const terms = screen.getByText('Pick Your AI Noise', { selector: 'strong' }).closest('li');
    const removal = screen.getByText('Removal and record deletion.').closest('li');
    const introduction = screen.getByText(/noise\.pickyour\.ai/i).closest('p');
    expect(terms).toHaveTextContent(/once the production bot is enabled/i);
    expect(introduction).toHaveTextContent(/once the production bot is enabled/i);
    expect(removal).toHaveTextContent(/once the production bot is enabled/i);
    expect(removal).toHaveTextContent('/noise-admin remove');
  });

  it('explains audit pruning and the recovery window after deletion', () => {
    render(
      <DataContext.Provider value={createFixtureProviders()}>
        <MemoryRouter>
          <LegalPage />
        </MemoryRouter>
      </DataContext.Provider>,
    );
    const retention = screen.getByText('How long records are kept.').closest('li');
    expect(retention).toHaveTextContent(
      /older than 90 days are pruned on the next daily cleanup or sooner on a write/i,
    );
    expect(retention).toHaveTextContent(
      /separate cap limits the audit log to 1,000 entries per server/i,
    );
    expect(retention).toHaveTextContent(/up to 30 days after a row is actually deleted/i);
  });

  it('distinguishes Discord audit entries from bot records', () => {
    render(
      <DataContext.Provider value={createFixtureProviders()}>
        <MemoryRouter>
          <LegalPage />
        </MemoryRouter>
      </DataContext.Provider>,
    );
    const audit = screen.getByText('Logs and audit trail.').closest('li');
    const removal = screen.getByText('Removal and record deletion.').closest('li');
    expect(audit).toHaveTextContent(
      /sends an attribution reason with eligible requests using X-Audit-Log-Reason/i,
    );
    expect(audit).toHaveTextContent(
      /Discord can merge disconnects into one native Server Audit Log entry and keep only the first reason/i,
    );
    expect(audit).toHaveTextContent(/Discord keeps its native audit entries for 45 days/i);
    expect(removal).toHaveTextContent(
      /stored allowlist and audit records in the bot.s D1 database to be deleted/i,
    );
  });
});
