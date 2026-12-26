import { describe, expect, it } from 'vitest';
import { BASELINE_GRAPH, BASELINE_RULESET, type CatalogItem } from '../../src/contracts';
import { buildContext, coverage, edgeActive } from '../../src/domain/activation';
import { evaluateBuild } from '../../src/domain/evaluator';
import { buildStaleness } from '../../src/domain/freshness';
import { affectedByChange } from '../../src/domain/invalidation';
import { BY_ID, CATALOG, NOW, apiChat, selfHosted } from './scenarios';

function catalogWithOverride(id: string, patch: Partial<CatalogItem>) {
  const items = CATALOG.items.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry));
  return {
    snapshot: { ...CATALOG, id: 'catalog.demo.drifted', revision: 2, items },
    byId: new Map(items.map((entry) => [entry.id, entry])),
  };
}

describe('activation version pinning for deployment_mode', () => {
  it('ignores a drifted catalog version instead of adopting its mode in coverage() and edgeActive()', () => {
    const build = apiChat();
    const { snapshot, byId } = catalogWithOverride('demo.deployment_mode.api', {
      version: '9.9.9',
      spec: { mode: 'self_hosted' },
    });

    const ctx = buildContext(build, byId);
    expect(ctx.mode).toBeUndefined();

    const cov = coverage(build, ctx);
    expect(cov.missing).toEqual([]);
    expect(cov.dependsOnMode).toEqual([
      'hosting_platform',
      'accelerator',
      'compute_profile',
      'inference_engine',
    ]);

    expect(edgeActive('self_hosted', ctx, ['accelerator', 'model'])).toBeUndefined();
    expect(edgeActive('non_api', ctx, ['hosting_platform', 'deployment_mode'])).toBeUndefined();

    // Matches freshness.ts and evaluator.ts, which refuse to read facts across a version mismatch.
    expect(buildStaleness(build, snapshot).driftedSelectionIds).toEqual(['sel_deployment_mode']);
    const report = evaluateBuild({
      build,
      catalog: snapshot,
      ruleset: BASELINE_RULESET,
      evaluatedAt: NOW,
    });
    expect(
      report.findings.find((f) => f.rule_id === 'rule.selfhost.requires.infrastructure')?.outcome,
    ).toBe('unknown');
  });

  it('conservatively invalidates mode-dependent edges in affectedByChange() when a self-hosted mode drifts to api', () => {
    const build = selfHosted();
    const { byId } = catalogWithOverride('demo.deployment_mode.self-hosted', {
      version: '9.9.9',
      spec: { mode: 'api' },
    });

    const ctx = buildContext(build, byId);
    expect(ctx.mode).toBeUndefined();
    expect(edgeActive('self_hosted', ctx, ['accelerator', 'model'])).toBeUndefined();
    expect(edgeActive('non_api', ctx, ['hosting_platform', 'deployment_mode'])).toBeUndefined();

    const cov = coverage(build, ctx);
    expect(cov.dependsOnMode).toEqual([
      'hosting_platform',
      'accelerator',
      'compute_profile',
      'inference_engine',
    ]);

    const onModelChange = affectedByChange(BASELINE_GRAPH, ['model'], ctx, ctx);
    expect(onModelChange.affectedKinds).toEqual(
      expect.arrayContaining(['accelerator', 'compute_profile', 'inference_engine']),
    );
    expect(onModelChange.via.some((edge) => edge.activation === 'self_hosted')).toBe(true);

    const onModeChange = affectedByChange(BASELINE_GRAPH, ['deployment_mode'], ctx, ctx);
    expect(onModeChange.affectedKinds).toContain('hosting_platform');
    expect(onModeChange.via.some((edge) => edge.activation === 'non_api')).toBe(true);
  });

  it('treats mode as unknown on version drift even when the newer item keeps the same spec.mode', () => {
    const build = apiChat();
    const { byId } = catalogWithOverride('demo.deployment_mode.api', {
      version: '9.9.9',
      spec: { mode: 'api' },
    });

    const ctx = buildContext(build, byId);
    expect(ctx.mode).toBeUndefined();

    // Unknown mode conservatively activates self_hosted edges instead of skipping them.
    const res = affectedByChange(BASELINE_GRAPH, ['context_policy'], ctx, ctx);
    expect(res.affectedKinds).toContain('accelerator');
    expect(res.via.some((edge) => edge.id === 'dep.accelerator.context_policy')).toBe(true);
  });

  it('treats a missing deployment_mode catalog item the same as a drifted version', () => {
    const build = apiChat();
    const withoutMode = new Map(BY_ID);
    withoutMode.delete('demo.deployment_mode.api');

    const ctx = buildContext(build, withoutMode);
    expect(ctx.mode).toBeUndefined();
    const cov = coverage(build, ctx);
    expect(cov.missing).toEqual([]);
    expect(cov.dependsOnMode).toEqual([
      'hosting_platform',
      'accelerator',
      'compute_profile',
      'inference_engine',
    ]);
  });

  it('resolves mode normally when catalog item version matches the pinned selection version', () => {
    const api = apiChat();
    const apiCtx = buildContext(api, BY_ID);
    expect(apiCtx.mode).toBe('api');
    const apiCov = coverage(api, apiCtx);
    expect(apiCov.missing).toEqual([]);
    expect(apiCov.dependsOnMode).toEqual([]);
    expect(edgeActive('self_hosted', apiCtx, ['accelerator', 'model'])).toBe(false);
    expect(edgeActive('non_api', apiCtx, ['hosting_platform', 'deployment_mode'])).toBe(false);
    const apiInvalidation = affectedByChange(BASELINE_GRAPH, ['context_policy'], apiCtx, apiCtx);
    expect(apiInvalidation.via.every((edge) => edge.activation !== 'self_hosted')).toBe(true);

    const self = selfHosted();
    const selfCtx = buildContext(self, BY_ID);
    expect(selfCtx.mode).toBe('self_hosted');
    const selfCov = coverage(self, selfCtx);
    expect(selfCov.missing).toEqual([]);
    expect(selfCov.dependsOnMode).toEqual([]);
    expect(selfCov.needed).toEqual(
      expect.arrayContaining([
        'hosting_platform',
        'accelerator',
        'compute_profile',
        'inference_engine',
      ]),
    );
    expect(edgeActive('self_hosted', selfCtx, ['accelerator', 'model'])).toBe(true);
    expect(edgeActive('non_api', selfCtx, ['hosting_platform', 'deployment_mode'])).toBe(true);
    const selfInvalidation = affectedByChange(BASELINE_GRAPH, ['model'], selfCtx, selfCtx);
    expect(selfInvalidation.affectedKinds).toEqual(
      expect.arrayContaining(['accelerator', 'compute_profile', 'inference_engine']),
    );
  });
});
