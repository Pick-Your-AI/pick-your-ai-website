import { describe, expect, it } from 'vitest';
import { waitingOnByRule } from '../../src/features/builder/analysis';

describe('waitingOnByRule', () => {
  const rules = [
    {
      id: 'rule.model.context.fit',
      affected_kinds: ['model', 'context_policy', 'compute_profile'],
    },
  ];

  it('names only unchosen kinds the current mode requires', () => {
    const out = waitingOnByRule(rules, new Set(['model']), (k) => k !== 'compute_profile');
    expect(out['rule.model.context.fit']).toEqual(['Context Policy']);
  });

  it('omits a rule when nothing required is missing', () => {
    const out = waitingOnByRule(
      rules,
      new Set(['model', 'context_policy']),
      (k) => k !== 'compute_profile',
    );
    expect(out['rule.model.context.fit']).toBeUndefined();
  });

  it('derives hints from the rule operands, not affected_kinds (self-hosted case)', () => {
    const fit = {
      id: 'rule.model.context.fit',
      affected_kinds: ['model', 'context_policy', 'compute_profile'],
      assert: {
        op: 'gte',
        left: { ref: { scope: 'catalog', kind: 'model', role: 'primary' } },
        right: { metric: 'context.total_requested_tokens' },
      },
    };
    const out = waitingOnByRule([fit], new Set(['model']), () => true);
    expect(out['rule.model.context.fit']).toEqual(['Context Policy']);
  });

  it('names nothing when the rule reads an external estimate metric', () => {
    const vram = {
      id: 'rule.vram.estimate.fit',
      affected_kinds: ['accelerator', 'inference_engine', 'compute_profile'],
      assert: {
        op: 'gte',
        left: { metric: 'compute.total_selected_vram_gb' },
        right: { metric: 'inference.estimated_required_vram_gb' },
      },
    };
    expect(waitingOnByRule([vram], new Set(['accelerator']), () => true)).toEqual({});
  });

  it('keeps named kinds for an external-estimate rule (VRAM fit)', () => {
    const vram = {
      id: 'rule.vram.estimate.fit',
      affected_kinds: ['accelerator', 'inference_engine', 'compute_profile'],
      applies_when: {
        op: 'and',
        args: [
          { op: 'exists', value: { ref: { scope: 'selection', kind: 'deployment_mode' } } },
          { op: 'exists', value: { ref: { scope: 'selection', kind: 'accelerator' } } },
        ],
      },
      assert: { op: 'gte', left: 1, right: { metric: 'inference.estimated_required_vram_gb' } },
    };
    expect(waitingOnByRule([vram], new Set(['accelerator']), () => true)).toEqual({
      'rule.vram.estimate.fit': ['Deployment Mode'],
    });
  });
});
