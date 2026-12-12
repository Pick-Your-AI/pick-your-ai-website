import { describe, expect, it } from 'vitest';
import { validateContract } from '../../src/contracts';
import { updateSettings } from '../../src/domain/build';
import { estimateCost } from '../../src/domain/cost';
import { decimalString, multiplyDecimals, toScaled } from '../../src/domain/decimal';
import { DEMO_PRICEBOOK } from '../../src/data/fixture/pricebook';
import { BY_ID, NOW, apiChat, selfHosted } from './scenarios';

describe('numbers written in exponent form', () => {
  it.each([
    [1e21, '1000000000000000000000.00'],
    [7.2e23, '720000000000000000000000.00'],
    [1.5e22, '15000000000000000000000.00'],
    [-2e21, '-2000000000000000000000.00'],
    [1e-7, '0.00'],
  ])('converts %s exactly from its shortest decimal form', (n, expected) => {
    expect(decimalString(n)).toBe(expected);
  });

  it('still rejects non-finite numbers', () => {
    expect(toScaled(Number.POSITIVE_INFINITY)).toBeNull();
    expect(toScaled(Number.NaN)).toBeNull();
  });

  it('multiplies a large projected quantity by a rate', () => {
    expect(multiplyDecimals(decimalString(1e22, 0), '0.02')).toBe('200000000000000000000.00');
  });
});

describe('cost estimate with schema-valid huge settings', () => {
  it('prices 1e21 instances instead of throwing', () => {
    const b = updateSettings(selfHosted(), 'sel_compute_profile', { instances: 1e21 });
    const q = estimateCost(b, BY_ID, DEMO_PRICEBOOK, { now: NOW });
    const gpu = q.line_items.find((l) => l.meter === 'gpu_hour');
    expect(gpu?.quantity).toBe('720000000000000000000000');
    expect(gpu?.amount.amount).toBe('792000000000000000000000.00');
    expect(validateContract('CostEstimate', q).ok).toBe(true);
  });

  it('prices a token volume above 1e21 instead of throwing', () => {
    const base = apiChat();
    const b = {
      ...base,
      objectives: {
        ...base.objectives,
        requests_per_day: 1e21,
        avg_input_tokens: 1_000_000,
        avg_output_tokens: 1,
      },
    };
    const q = estimateCost(b, BY_ID, DEMO_PRICEBOOK, { now: NOW });
    expect(q.line_items.find((l) => l.meter === 'input_tokens_1m')?.quantity).toBe(
      '30000000000000000000000',
    );
    expect(q.line_items.find((l) => l.meter === 'input_tokens_1m')?.amount.amount).toBe(
      '90000000000000000000000.00',
    );
    expect(validateContract('CostEstimate', q).ok).toBe(true);
  });
});
