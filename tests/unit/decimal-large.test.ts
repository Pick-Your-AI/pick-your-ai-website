import { describe, expect, it } from 'vitest';
import { validateContract } from '../../src/contracts';
import { updateSettings } from '../../src/domain/build';
import { estimateCost } from '../../src/domain/cost';
import {
  SCALED_ONE,
  addDecimals,
  decimalString,
  formatScaled,
  multiplyDecimals,
  toScaled,
} from '../../src/domain/decimal';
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

describe('decimal formatting and rounding', () => {
  it('suppresses negative zero when a negative value rounds to zero', () => {
    expect(formatScaled(-1n, 2)).toBe('0.00');
    expect(formatScaled(-1n, 0)).toBe('0');
    expect(formatScaled(-4_999_999_999n, 2)).toBe('0.00');
    expect(formatScaled(-499_999_999_999n, 0)).toBe('0');
    expect(decimalString(-0.001, 2)).toBe('0.00');
    expect(decimalString(-0.0049, 2)).toBe('0.00');
    expect(decimalString(-0.4, 0)).toBe('0');
    expect(decimalString(-0, 2)).toBe('0.00');
    expect(decimalString(-1e-13, 2)).toBe('0.00');
    expect(formatScaled(-1n, 12)).toBe('-0.000000000001');
  });

  it('rounds positive and negative midpoints half away from zero', () => {
    expect(formatScaled(5_000_000_000n, 2)).toBe('0.01');
    expect(formatScaled(-5_000_000_000n, 2)).toBe('-0.01');
    expect(formatScaled(9_995_000_000_000n, 2)).toBe('10.00');
    expect(formatScaled(-9_995_000_000_000n, 2)).toBe('-10.00');
    expect(decimalString(0.005, 2)).toBe('0.01');
    expect(decimalString(-0.005, 2)).toBe('-0.01');
    expect(decimalString(0.5, 0)).toBe('1');
    expect(decimalString(-0.5, 0)).toBe('-1');
    expect(decimalString(-0.0000005, 6)).toBe('-0.000001');
    expect(decimalString(-0.0000004, 6)).toBe('0.000000');
  });

  it('rejects negative decimal strings per the non-negative contract schema', () => {
    expect(toScaled('-0')).toBeNull();
    expect(toScaled('-1')).toBeNull();
    expect(() => multiplyDecimals('-1', '2')).toThrow('Not decimals');
  });

  it('supports places = 0 and places > 12 without throwing', () => {
    expect(formatScaled(SCALED_ONE, 0)).toBe('1');
    expect(formatScaled(SCALED_ONE, 12)).toBe('1.000000000000');
    expect(formatScaled(SCALED_ONE, 13)).toBe('1.0000000000000');
    expect(formatScaled(SCALED_ONE, 18)).toBe('1.000000000000000000');
    expect(formatScaled(-1n, 13)).toBe('-0.0000000000010');
    expect(formatScaled(0n, 18)).toBe('0.000000000000000000');
    expect(decimalString('1.23', 18)).toBe('1.230000000000000000');
    expect(addDecimals(['1.25', '2.75'], 13)).toBe('4.0000000000000');
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'throws RangeError for invalid places (%s)',
    (places) => {
      expect(() => formatScaled(SCALED_ONE, places)).toThrow(RangeError);
      expect(() => formatScaled(SCALED_ONE, places)).toThrow(/non-negative integer/);
      expect(() => decimalString('1', places)).toThrow(RangeError);
      expect(() => multiplyDecimals('1', '1', places)).toThrow(RangeError);
      expect(() => addDecimals(['1'], places)).toThrow(RangeError);
    },
  );

  it('rounds multiplyDecimals half-up from the full product without truncating at 1e-12', () => {
    expect(multiplyDecimals('0.0000005', '0.000001', 12)).toBe('0.000000000001');
    expect(multiplyDecimals('0.000000499999', '0.000001', 12)).toBe('0.000000000000');
    expect(multiplyDecimals('1.000000000001', '0.5', 12)).toBe('0.500000000001');
    expect(multiplyDecimals('0.0000005', '0.000001', 13)).toBe('0.0000000000005');
    expect(multiplyDecimals('0.000000000001', '0.000000000001', 24)).toBe(
      '0.000000000000000000000001',
    );
    expect(multiplyDecimals('0.000000000001', '0.000000000001', 26)).toBe(
      '0.00000000000000000000000100',
    );
    expect(multiplyDecimals('0.000000000005', '0.000000000001', 23)).toBe(
      '0.00000000000000000000001',
    );
    expect(multiplyDecimals('9999999999999999999999.999999999999', '0.5', 12)).toBe(
      '5000000000000000000000.000000000000',
    );
    expect(multiplyDecimals('1.005', '1', 2)).toBe('1.01');
    expect(multiplyDecimals('1.5', '1', 0)).toBe('2');
    expect(multiplyDecimals('0', '1', 2)).toBe('0.00');
  });

  it('rounds the addDecimals total half-up once instead of rounding each value', () => {
    expect(addDecimals(['0.001', '0.004'], 2)).toBe('0.01');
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

  it('leaves overflowing projections unpriced with a warning instead of throwing', () => {
    const base = apiChat();
    const b = {
      ...base,
      objectives: {
        ...base.objectives,
        requests_per_day: 1e308,
        avg_input_tokens: 1_000_000,
        avg_output_tokens: 1_000_000,
      },
    };
    const q = estimateCost(b, BY_ID, DEMO_PRICEBOOK, { now: NOW, periodDays: 30 });
    expect(q.line_items).toEqual([]);
    expect(q.coverage).toBe('unknown');
    expect(q.unpriced_selection_ids).toContain('sel_model');
    expect(q.warnings.some((w) => w.includes('exceeds the supported numeric range'))).toBe(true);
    expect(validateContract('CostEstimate', q).ok).toBe(true);
  });

  it('leaves overflowing request-meter projections unpriced without throwing', () => {
    const base = apiChat();
    const sel = base.selections.find((s) => s.kind === 'model')!;
    const requestRate = {
      ...DEMO_PRICEBOOK.rates[0]!,
      id: 'rate.demo.aurora-large.request',
      catalog_item_id: sel.catalog_item_id,
      catalog_item_version: sel.catalog_item_version,
      meter: 'request' as const,
      unit_price: { amount: '0.01', currency: 'USD' },
    };
    const pricebook = { ...DEMO_PRICEBOOK, rates: [requestRate] };
    const b = {
      ...base,
      objectives: { ...base.objectives, requests_per_day: 1e308 },
    };
    const q = estimateCost(b, BY_ID, pricebook, { now: NOW, periodDays: 30 });
    expect(q.line_items).toEqual([]);
    expect(q.coverage).toBe('unknown');
    expect(q.unpriced_selection_ids).toContain(sel.id);
    expect(q.warnings.some((w) => w.includes('exceeds the supported numeric range'))).toBe(true);
    expect(validateContract('CostEstimate', q).ok).toBe(true);
  });
});
