import { describe, expect, it } from 'vitest';
import { buildContext, coverage, kindNeed } from '../../src/domain/activation';
import { STARTERS } from '../../src/data/fixture/starters';
import { BY_ID, apiChat, buildWith } from './scenarios';

/*
 * The builder, the catalog rail and the summary page all state "n of m required choices made".
 * They used to disagree: the frozen presence rule asserts four kinds, while the registry marks five
 * as `activation: always` (it also requires the model provider). One screen could show "0 of 4" next
 * to "REQUIRED 0/5", which reads as a bug and undermines every number below it.
 *
 * These tests pin the invariant: the count comes from coverage only.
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
