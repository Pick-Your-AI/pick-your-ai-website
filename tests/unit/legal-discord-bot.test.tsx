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
});
