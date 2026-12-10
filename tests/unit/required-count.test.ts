import { describe, expect, it } from 'vitest';
import { buildContext, coverage, kindNeed, primarySelection } from '../../src/domain/activation';
import { setEnabled } from '../../src/domain/build';
import { STARTERS } from '../../src/data/fixture/starters';
import { nextAction, primaryAction } from '../../src/features/builder/analysis';
import { BY_ID, apiChat, buildWith } from './scenarios';

/*
 * Two counts exist and they answer different questions. `coverage()` decides what this deployment
 * mode needs (five kinds in API mode, more in self-hosted, since hosting, compute and engine become
 * required). The frozen presence rule asserts a fixed four, and drives the "Incomplete" verdict.
 *
 * The original defect was pairing one with the other: the strip said "0 of 4" beside "REQUIRED 0/5",
 * so the same box contradicted itself. Each surface now states one source and names it.
 *
 * These tests pin the coverage side: what counts as required, and that a complete starter is never
 * reported as missing required choices.
 */
const covOf = (build = buildWith([])) => coverage(build, buildContext(build, BY_ID));

describe('required-choice count', () => {
  it('requires five kinds for an empty build, including the model provider', () => {
    const cov = covOf();
    expect(cov.needed).toHaveLength(5);
    expect(cov.missing).toHaveLength(5);
    expect(cov.needed).toContain('model_provider');
  });

  it('counts progress one required kind at a time', () => {
    const build = buildWith([['workload', 'support-chat']]);
    const cov = covOf(build);
    expect(cov.missing).toHaveLength(4);
    expect(cov.needed.length - cov.missing.length).toBe(1);
  });

  it('reports a fully chosen required set as zero missing, not as incomplete', () => {
    const cov = covOf(apiChat());
    expect(cov.needed).toHaveLength(5);
    expect(cov.missing).toHaveLength(0);
  });

  it('counts every starter as complete, so no card may claim required choices are missing', () => {
    for (const starter of STARTERS) {
      const cov = covOf(starter.build());
      expect(cov.missing, `${starter.id} should satisfy every required kind`).toHaveLength(0);
    }
  });

  it('treats the five required kinds as needed before a deployment mode is chosen', () => {
    for (const kind of [
      'workload',
      'deployment_mode',
      'model_provider',
      'model',
      'context_policy',
    ]) {
      expect(kindNeed(kind as never, undefined)).toBe('needed');
    }
  });
});

describe('nextAction guidance', () => {
  /*
   * The first branch used to test `build.selections.length`, so a build with only a deployment mode
   * chosen fell through and named whichever kind coverage listed first — which could disagree with
   * the masthead's primary button. It now gates on the workload kind.
   */
  it('names the workload when only a deployment mode is chosen', () => {
    const build = buildWith([['deployment_mode', 'api']]);
    const cov = covOf(build);
    expect(nextAction(cov, undefined, undefined)).toBe('Choose the workload you want to support.');
  });

  it('does not name the workload once it is chosen', () => {
    const build = buildWith([
      ['workload', 'support-chat'],
      ['deployment_mode', 'api'],
    ]);
    expect(nextAction(covOf(build), undefined, undefined)).not.toMatch(/workload/i);
  });
});

describe('a required slot that is switched off', () => {
  /*
   * `primarySelection` filters on `enabled`, so a component the user turned off counts as missing
   * while its row still exists. Routing to the catalog then does not help: `addOrReplace` keeps
   * `enabled: false`. The guidance must ask for a re-enable instead.
   */
  it('is reported as missing, with its row still present', () => {
    const chosen = apiChat();
    const primary = primarySelection(chosen, 'workload');
    expect(primary).toBeDefined();
    const off = setEnabled(chosen, primary!.id, false);
    const cov = covOf(off);
    expect(cov.missing).toContain('workload');
    expect(off.selections.some((s) => s.kind === 'workload' && !s.enabled)).toBe(true);
  });

  it('asks for a re-enable rather than sending the user to the catalog', () => {
    const chosen = apiChat();
    const primary = primarySelection(chosen, 'workload');
    const off = setEnabled(chosen, primary!.id, false);
    expect(nextAction(covOf(off), undefined, undefined, ['workload'])).toMatch(
      /Re-enable .* in the parts table/i,
    );
  });

  it('names the import step on a page with no parts table', () => {
    const chosen = apiChat();
    const primary = primarySelection(chosen, 'workload');
    const off = setEnabled(chosen, primary!.id, false);
    const sentence = nextAction(
      covOf(off),
      undefined,
      undefined,
      ['workload'],
      'after you import this build',
    );
    expect(sentence).toMatch(/Re-enable .* after you import this build/i);
    expect(sentence).not.toMatch(/parts table/i);
  });
});

describe('builder primary action', () => {
  const base = {
    exportProblem: 'Add at least 2 components before exporting.',
    reEnableLabel: undefined,
    firstMissingLabel: undefined,
    firstMissingPath: undefined,
    selectedCount: 0,
  };

  it('is absent once the build can export, so Export takes the primary style', () => {
    expect(
      primaryAction({ ...base, exportProblem: null, reEnableLabel: 'Re-enable workload' }),
    ).toBeNull();
  });

  it('turns a switched-off required part back on before anything else', () => {
    expect(
      primaryAction({
        ...base,
        reEnableLabel: 'Re-enable workload',
        firstMissingLabel: 'Choose AI model',
        firstMissingPath: '/catalog/model',
      }),
    ).toEqual({ kind: 're-enable', label: 'Re-enable workload' });
  });

  it('opens the first missing kind', () => {
    expect(
      primaryAction({
        ...base,
        firstMissingLabel: 'Choose AI model',
        firstMissingPath: '/catalog/model',
        selectedCount: 1,
      }),
    ).toEqual({ kind: 'choose', label: 'Choose AI model', path: '/catalog/model' });
  });

  // Every required kind is chosen, yet the snapshot still cannot export.
  it('opens the bare catalog when no required kind is missing', () => {
    expect(primaryAction({ ...base, selectedCount: 3 })).toEqual({
      kind: 'choose',
      label: 'Choose another part',
      path: '/catalog',
    });
    expect(primaryAction(base)).toEqual({
      kind: 'choose',
      label: 'Choose your first part',
      path: '/catalog',
    });
  });
});
