import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { buildContext } from '../../src/domain/activation';
import { setEnabled } from '../../src/domain/build';
import { LayerRail } from '../../src/features/builder/FirstRunPanel';
import { BY_ID, apiChat } from './scenarios';

function rail(build: ReturnType<typeof apiChat>) {
  render(
    <MemoryRouter>
      <LayerRail ctx={buildContext(build, BY_ID)} build={build} />
    </MemoryRouter>,
  );
  return screen.getByRole('link', { name: /T1/ });
}

describe('LayerRail', () => {
  it('counts a required kind only with an enabled primary selection', () => {
    expect(rail(apiChat())).toHaveTextContent('3 of 3 required');
  });

  it('does not count a switched-off required primary', () => {
    expect(rail(setEnabled(apiChat(), 'sel_model', false))).toHaveTextContent('2 of 3 required');
  });
});
