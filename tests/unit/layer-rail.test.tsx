import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { buildContext } from '../../src/domain/activation';
import { addOrReplace, createBuild, setEnabled } from '../../src/domain/build';
import { LayerRail } from '../../src/features/builder/FirstRunPanel';
import { BY_ID, apiChat, item } from './scenarios';

function rail(build: ReturnType<typeof apiChat>, tier = /T1/) {
  render(
    <MemoryRouter>
      <LayerRail ctx={buildContext(build, BY_ID)} build={build} />
    </MemoryRouter>,
  );
  return screen.getByRole('link', { name: tier });
}

describe('LayerRail', () => {
  it('counts a required kind only with an enabled primary selection', () => {
    expect(rail(apiChat())).toHaveTextContent('3 of 3 required');
  });

  it('does not count a switched-off required primary', () => {
    expect(rail(setEnabled(apiChat(), 'sel_model', false))).toHaveTextContent('2 of 3 required');
  });

  it('marks a mode-dependent tier as unknown, not optional, before a mode is chosen', () => {
    const empty = createBuild({ id: 'build.test.empty', catalogSnapshotId: 'catalog.demo.1' });
    const t2 = rail(empty, /T2/);
    expect(t2).toHaveTextContent('needs a mode');
    expect(t2).not.toHaveTextContent('optional');
  });

  it('ignores an enabled secondary beside a switched-off primary', () => {
    const build = addOrReplace(
      setEnabled(apiChat(), 'sel_model', false),
      item('model', 'open-8b'),
      BY_ID,
      { additional: true },
    );
    expect(rail(build)).toHaveTextContent('2 of 3 required');
  });

  it('keeps a mode-dependent tier unresolved after a partial pick', () => {
    const build = addOrReplace(
      createBuild({ id: 'build.test.partial', catalogSnapshotId: 'catalog.demo.1' }),
      item('storage', 'object'),
      BY_ID,
    );
    expect(rail(build, /T2/)).toHaveTextContent('needs a mode');
  });
});
