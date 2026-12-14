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
});
