/* Candidate ranking must attribute only the findings a candidate introduces. */
import { describe, expect, it } from 'vitest';
import { BASELINE_RULESET } from '../../src/contracts';
import { addOrReplace, createBuild, replaceSelection } from '../../src/domain/build';
import { evaluateBuild } from '../../src/domain/evaluator';
import { compatibleOptionsLocal } from '../../src/data/shared';
import { STARTERS } from '../../src/data/fixture/starters';
import { BY_ID, CATALOG, NOW, buildWith, contradictory, item } from './scenarios';

const options = (build: Parameters<typeof compatibleOptionsLocal>[0], kind: string) =>
  compatibleOptionsLocal(build, CATALOG, BASELINE_RULESET, kind as never, 'primary');

describe('compatible options', () => {
  it('does not mark every workload incompatible on an empty build', () => {
    const empty = createBuild({ id: 'build.test.empty', catalogSnapshotId: CATALOG.id, now: NOW });
    const opts = options(empty, 'workload');
    expect(opts.length).toBeGreaterThan(0);
    // Only the restricted-data workload introduces its own failing rule (redaction monitoring).
    const incompatible = opts.filter((o) => o.verdict === 'incompatible');
    expect(incompatible.map((o) => o.catalog_item_id)).toEqual([
      item('workload', 'restricted-assistant').id,
    ]);
    expect(opts.flatMap((o) => o.rule_ids)).not.toContain('rule.required.foundation');
  });

  it('does not blame candidates for a foundation rule that fails either way', () => {
    const partial = buildWith([['workload', 'support-chat']]);
    for (const o of options(partial, 'deployment_mode'))
      expect(o.rule_ids).not.toContain('rule.required.foundation');
  });

  it('keeps Provider API unknown on an empty build, because no model is chosen to check', () => {
    const empty = createBuild({ id: 'build.test.empty', catalogSnapshotId: CATALOG.id, now: NOW });
    const modes = new Map(options(empty, 'deployment_mode').map((o) => [o.catalog_item_id, o]));
    const api = modes.get(item('deployment_mode', 'api').id)!;
    expect(api.verdict).toBe('unknown');
    expect(api.rule_ids).toContain('rule.api.model.access');
    expect(modes.get(item('deployment_mode', 'hybrid').id)!.verdict).toBe('compatible');
    expect(modes.get(item('deployment_mode', 'managed').id)!.verdict).toBe('compatible');
  });

  it('still reports a contradiction the candidate introduces', () => {
    const verdicts = new Map(options(contradictory(), 'model').map((o) => [o.catalog_item_id, o]));
    const weightsOnly = verdicts.get(item('model', 'open-8b').id)!;
    expect(weightsOnly.verdict).toBe('incompatible');
    expect(weightsOnly.rule_ids.length).toBeGreaterThan(0);
    expect(verdicts.get(item('model', 'aurora-large').id)!.verdict).not.toBe('incompatible');
  });

  it('marks a pick incompatible when choosing it breaks a rule another option satisfies', () => {
    const triage = STARTERS.find((s) => s.id === 'ticket-triage-agent')!.build();
    const guardrails = new Map(options(triage, 'guardrail').map((o) => [o.catalog_item_id, o]));
    const piiFilter = guardrails.get(item('guardrail', 'pii-filter').id)!;
    expect(piiFilter.verdict).toBe('incompatible');
    expect(piiFilter.rule_ids).toContain('rule.tool.mutation.guardrails');
    expect(guardrails.get(item('guardrail', 'shield').id)!.verdict).toBe('compatible');

    const frameworks = new Map(
      options(triage, 'agent_framework').map((o) => [o.catalog_item_id, o]),
    );
    const flowTs = frameworks.get(item('agent_framework', 'flow-ts').id)!;
    expect(flowTs.verdict).toBe('incompatible');
    expect(flowTs.rule_ids).toContain('rule.agent.mcp.framework');
    expect(frameworks.get(item('agent_framework', 'agentkit-py').id)!.verdict).toBe('compatible');
  });

  it('counts a rule that depends on the pick without listing its kind', () => {
    // The memory-fit rules apply only in self-hosted mode, but do not list the deployment mode.
    const oneGpu = STARTERS.find((s) => s.id === 'self-hosted-one-gpu')!.build();
    const modes = new Map(options(oneGpu, 'deployment_mode').map((o) => [o.catalog_item_id, o]));
    const selfHosted = modes.get(item('deployment_mode', 'self-hosted').id)!;
    expect(selfHosted.verdict).toBe('unknown');
    expect(selfHosted.rule_ids).toEqual(['rule.vram.estimate.fit', 'rule.vram.per.device.fit']);
    expect(modes.get(item('deployment_mode', 'hybrid').id)!.verdict).toBe('compatible');
  });

  it('never calls a pick compatible when it leaves a rule worse off than another option', () => {
    const rank: Record<string, number> = { pass: 0, skipped: 0, unknown: 1, fail: 2 };
    const offenders: string[] = [];
    for (const starter of STARTERS) {
      const build = starter.build();
      for (const kind of new Set(CATALOG.items.map((i) => i.kind))) {
        const existing = build.selections.find((s) => s.kind === kind && s.role === 'primary');
        const outcomes = new Map<string, Map<string, number>>();
        for (const candidate of CATALOG.items.filter((i) => i.kind === kind)) {
          const hypothetical = existing
            ? replaceSelection(build, existing.id, candidate, BY_ID)
            : addOrReplace(build, candidate, BY_ID, { additional: true });
          const worst = new Map<string, number>();
          const report = evaluateBuild({
            build: hypothetical,
            catalog: CATALOG,
            ruleset: BASELINE_RULESET,
            resourceEstimate: null,
            costEstimate: null,
          });
          for (const f of report.findings)
            worst.set(f.rule_id, Math.max(worst.get(f.rule_id) ?? 0, rank[f.outcome] ?? 0));
          outcomes.set(candidate.id, worst);
        }
        for (const option of options(build, kind)) {
          if (option.verdict !== 'compatible') continue;
          for (const [ruleId, r] of outcomes.get(option.catalog_item_id)!) {
            const best = Math.min(...[...outcomes.values()].map((m) => m.get(ruleId) ?? 0));
            if (r > best) offenders.push(`${starter.id} ${option.catalog_item_id} ${ruleId}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
