import { describe, expect, it } from 'vitest';
import { buildContext, coverage, kindNeed } from '../../src/domain/activation';
import { STARTERS } from '../../src/data/fixture/starters';
import { nextAction } from '../../src/features/builder/analysis';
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
