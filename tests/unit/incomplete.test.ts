import { describe, expect, it } from 'vitest';
import { BASELINE_RULESET } from '../../src/contracts';
import { evaluateBuild } from '../../src/domain/evaluator';
import {
  disabledPresenceKinds,
  incompleteBuild,
  reEnableKinds,
} from '../../src/features/builder/incomplete';
import { primarySelection } from '../../src/domain/activation';
import { setEnabled } from '../../src/domain/build';
import { selectionOutcome } from '../../src/features/builder/analysis';
import { apiChat, buildWith, CATALOG, contradictory } from './scenarios';

const RAG_PICKS: [string, string][] = [
  ['workload', 'document-qa'],
  ['deployment_mode', 'api'],
  ['model_provider', 'aurora'],
  ['model', 'aurora-large'],
  ['context_policy', 'standard-8k'],
  ['data_source', 'file-share'],
  ['knowledge_base', 'policies'],
  ['embedding_model', 'embed-768'],
  ['vector_database', 'vectorstore'],
  ['rag_pipeline', 'dense'],
];

const evaluate = (build: ReturnType<typeof buildWith>) =>
  evaluateBuild({ build, catalog: CATALOG, ruleset: BASELINE_RULESET });

describe('provisional incomplete presentation', () => {
  it.each([0, 1])('flags the unmet presence rule on a build with %i picks', (count) => {
    const build = buildWith(count ? [['workload', 'support-chat']] : []);
    const report = evaluate(build);
    const before = JSON.stringify(report);
    const incomplete = incompleteBuild(build, report, BASELINE_RULESET);
    expect(incomplete?.ruleIds).toEqual(new Set(['rule.required.foundation']));
    expect(
      report.findings.find((f) => f.rule_id === 'rule.required.foundation')?.remediation,
    ).toContain('Choose workload');
    expect(JSON.stringify(report)).toBe(before);
    expect(report.findings.find((f) => f.rule_id === 'rule.required.foundation')?.outcome).toBe(
      'fail',
    );
    if (count) {
      expect(selectionOutcome(report, build.selections[0]!.id)).toBe('fail');
      expect(selectionOutcome(report, build.selections[0]!.id, incomplete?.ruleIds)).toBe(
        'unknown',
      );
    }
  });

  it('does not infer completion for ambiguous duplicate primary selections', () => {
    const build = buildWith([['workload', 'support-chat']]);
    build.selections.push({ ...build.selections[0]!, id: 'selection.duplicate' });
    expect(incompleteBuild(build, evaluate(build), BASELINE_RULESET)).toBeUndefined();
  });

  it('does not count disabled or secondary choices as made', () => {
    // A complete build with one required pick switched off or demoted is incomplete, not complete.
    for (const change of ['disable', 'demote'] as const) {
      const build = apiChat();
      const workload = build.selections.find((s) => s.kind === 'workload')!;
      if (change === 'disable') workload.enabled = false;
      else workload.role = 'secondary';
      expect(incompleteBuild(build, evaluate(build), BASELINE_RULESET)?.ruleIds).toEqual(
        new Set(['rule.required.foundation']),
      );
    }
  });

  it('keeps actual conflicts incompatible even with required slots missing', () => {
    const build = contradictory();
    build.selections = build.selections.filter((s) => s.kind !== 'context_policy');
    expect(incompleteBuild(build, evaluate(build), BASELINE_RULESET)).toBeUndefined();
  });

  it('does not label complete builds incomplete', () => {
    const build = apiChat();
    expect(incompleteBuild(build, evaluate(build), BASELINE_RULESET)).toBeUndefined();
  });

  it('rejects stale reports, other builds, missing rules and mismatched versions', () => {
    const build = buildWith([]);
    const report = evaluate(build);
    expect(
      incompleteBuild(build, { ...report, build_revision: build.revision + 1 }, BASELINE_RULESET),
    ).toBeUndefined();
    expect(
      incompleteBuild(build, { ...report, build_id: 'other.build' }, BASELINE_RULESET),
    ).toBeUndefined();
    expect(incompleteBuild(build, report, undefined)).toBeUndefined();
    expect(
      incompleteBuild(
        build,
        { ...report, dependency_graph_revision: report.dependency_graph_revision + 1 },
        BASELINE_RULESET,
      ),
    ).toBeUndefined();
    expect(
      incompleteBuild(build, { ...report, dependency_graph_id: 'other.graph' }, BASELINE_RULESET),
    ).toBeUndefined();
    expect(
      incompleteBuild(build, report, { ...BASELINE_RULESET, version: '9.0.0' }),
    ).toBeUndefined();
  });

  it('preserves unknown evidence alongside missing required choices', () => {
    const build = buildWith([['model', 'aurora-large']]);
    const report = evaluate(build);
    expect(report.summary.unknown).toBeGreaterThan(0);
    expect(incompleteBuild(build, report, BASELINE_RULESET)).toBeDefined();
    expect(
      selectionOutcome(
        report,
        build.selections[0]!.id,
        incompleteBuild(build, report, BASELINE_RULESET)?.ruleIds,
      ),
    ).toBe('unknown');
  });

  it('does not infer presence from names or affected kinds on arbitrary assertions', () => {
    const build = buildWith([]);
    const ruleset = structuredClone(BASELINE_RULESET);
    ruleset.rules[0]!.assert = { op: 'eq', left: { literal: 1 }, right: { literal: 2 } };
    expect(incompleteBuild(build, evaluate(build), ruleset)).toBeUndefined();
  });

  describe('switched-off parts required by an active presence rule', () => {
    const ragWithKnowledgeBaseOff = () => {
      const base = buildWith(RAG_PICKS);
      return setEnabled(base, primarySelection(base, 'knowledge_base')!.id, false);
    };

    it('names the knowledge base even though coverage never lists it as disabled', () => {
      const build = ragWithKnowledgeBaseOff();
      const report = evaluate(build);
      expect(report.findings.find((f) => f.rule_id === 'rule.rag.knowledge')?.outcome).toBe('fail');
      expect(disabledPresenceKinds(build, report, BASELINE_RULESET)).toEqual(['knowledge_base']);
      expect(reEnableKinds(['workload'], build, report, BASELINE_RULESET)).toEqual([
        'workload',
        'knowledge_base',
      ]);
    });

    it('stays empty when the part is on, absent, or the report is not current', () => {
      const on = buildWith(RAG_PICKS);
      expect(disabledPresenceKinds(on, evaluate(on), BASELINE_RULESET)).toEqual([]);

      const absent = buildWith(RAG_PICKS.filter(([kind]) => kind !== 'knowledge_base'));
      expect(disabledPresenceKinds(absent, evaluate(absent), BASELINE_RULESET)).toEqual([]);

      const off = ragWithKnowledgeBaseOff();
      const stale = { ...evaluate(off), build_revision: off.revision + 1 };
      expect(disabledPresenceKinds(off, stale, BASELINE_RULESET)).toEqual([]);
      expect(disabledPresenceKinds(off, undefined, BASELINE_RULESET)).toEqual([]);
    });
  });
});
