/*
 * Quantity-less meters and pricebook-scoped caveats.
 *
 * P1 (PR #343 review): `project()` returned a fabricated quantity '1' for `license_month` and
 * `one_time`, so `estimateCost` emitted a priced line, added 1 × unit_price to the total, left
 * the selection out of `unpriced_selection_ids`, and reported coverage 'complete' — which the
 * evaluator then treated as an authoritative monthly total for budget rules. These meters have
 * no quantity basis in contracts/v1, so they must stay unpriced (rate still named in a warning)
 * and must never yield 'complete' coverage or a fabricated total.
 */
import { describe, expect, it } from 'vitest';
import type { Pricebook } from '../../src/contracts';
import { assertContract } from '../../src/contracts';
import { DEMO_PRICEBOOK } from '../../src/data/fixture/pricebook';
import { estimateCost } from '../../src/domain/cost';
import { BY_ID, NOW, selfHosted } from './scenarios';

const baseRate = DEMO_PRICEBOOK.rates[0]!;

function pricebookWith(
  id: string,
  meter: Pricebook['rates'][number]['meter'],
  amount?: string,
): Pricebook {
  return assertContract('Pricebook', {
    ...DEMO_PRICEBOOK,
    id,
    rates: [
      {
        ...baseRate,
        meter,
        ...(amount === undefined ? {} : { unit_price: { amount, currency: 'USD' } }),
      },
    ],
  });
}

/** A selection on the metered item the rate targets, so the meter path is reachable. */
function meteredBuild() {
  const build = selfHosted();
  build.selections = build.selections.map((s) =>
    s.kind === 'compute_profile' ? { ...s, catalog_item_id: baseRate.catalog_item_id } : s,
  );
  return build;
}

describe('meters with no contract quantity basis do not fake a period total', () => {
  /*
   * contracts/v1/pricebook.schema.json lists license_month and one_time in the meter enum and
   * defines no unit, proration rule or period semantics for either. Regression for the PR #343
   * P1: a $50.00 `license_month`/`one_time` rate on a metered selection must not become a
   * quantity-1 line item, must not enter the total, and must not yield 'complete' coverage.
   * The recorded rate stays visible in a warning; coverage is 'unknown' when nothing else is
   * priced and 'partial' in a mixed build (see below).
   */
  it.each(['license_month', 'one_time'] as const)(
    'leaves a $50.00 %s selection unpriced at 30 and 365 days (no quantity-1 line)',
    (meter) => {
      const book = pricebookWith('prices.configured.1', meter, '50.00');
      for (const periodDays of [30, 365]) {
        const estimate = estimateCost(meteredBuild(), BY_ID, book, { periodDays, now: NOW });
        const selId = meteredBuild().selections.find(
          (s) => s.catalog_item_id === baseRate.catalog_item_id,
        )!.id;
        expect(estimate.line_items.some((l) => l.meter === meter)).toBe(false);
        expect(estimate.unpriced_selection_ids).toContain(selId);
        expect(estimate.coverage).toBe('unknown');
        expect(estimate.coverage).not.toBe('complete');
        expect(estimate.total.amount).toBe('0.00');
        expect(estimate.total.amount).not.toBe('50.00');
        assertContract('CostEstimate', estimate);
      }
    },
  );

  it('keeps the recorded license rate visible in the warning without pricing it', () => {
    const book = pricebookWith('prices.configured.1', 'license_month', '50.00');
    const estimate = estimateCost(meteredBuild(), BY_ID, book, { periodDays: 30, now: NOW });
    const text = estimate.warnings.join(' ');
    expect(text).toMatch(/no quantity basis/i);
    expect(text).toContain(`Recorded rate ${baseRate.id}`);
    expect(text).toMatch(/license_month.*50\.00 USD/);
    expect(text).toMatch(/no period amount is included in the total/);
  });

  it('treats a zero-priced license_month rate as unknown cost, never complete $0.00', () => {
    // The committed pilot pricebook records a 0.00 license fee. Even at zero, coverage must not
    // become 'complete': a quantity-less rate establishes no period total (P1).
    const book = pricebookWith('prices.configured.1', 'license_month', '0.00');
    const estimate = estimateCost(meteredBuild(), BY_ID, book, { periodDays: 30, now: NOW });
    expect(estimate.line_items).toEqual([]);
    expect(estimate.coverage).toBe('unknown');
    expect(estimate.unpriced_selection_ids.length).toBeGreaterThan(0);
  });

  it('mixed priced + unpriced build is partial and the total excludes the license rate', () => {
    // selfHosted(): compute profile (nimbus-1x-c24) gets a projectable gpu_hour rate; storage
    // (object, 50 GB default) gets a projectable storage_gb_month rate. The license_month rate
    // targets the same compute selection, so that selection is unpriced but the storage line
    // still prices: coverage 'partial', total = storage line only.
    const gpuRate = DEMO_PRICEBOOK.rates.find((r) => r.id === 'rate.demo.nimbus-1x-c24.gpu')!;
    const storageRate = DEMO_PRICEBOOK.rates.find((r) => r.id === 'rate.demo.storage-object')!;
    const licenseRate = {
      ...gpuRate,
      id: 'rate.regression.license',
      meter: 'license_month' as const,
      unit_price: { amount: '50.00', currency: 'USD' },
    };
    const book = assertContract('Pricebook', {
      ...DEMO_PRICEBOOK,
      id: 'prices.configured.1',
      rates: [licenseRate, storageRate],
    });
    // Add a storage selection so the storage rate has a priced line to anchor 'partial'.
    const withStorage = selfHosted();
    const storageItem = BY_ID.get(storageRate.catalog_item_id)!;
    const augmented = {
      ...withStorage,
      selections: [
        ...withStorage.selections,
        {
          id: 'sel_storage_regression',
          kind: storageItem.kind,
          catalog_item_id: storageItem.id,
          catalog_item_version: storageItem.version,
          role: 'primary',
          enabled: true,
          settings: { provisioned_gb: 50 },
        } satisfies (typeof withStorage.selections)[number],
      ],
    };
    assertContract('BuildSnapshot', augmented);
    const estimate = estimateCost(augmented, BY_ID, book, { periodDays: 30, now: NOW });
    expect(estimate.line_items.some((l) => l.meter === 'license_month')).toBe(false);
    expect(estimate.line_items.some((l) => l.meter === 'storage_gb_month')).toBe(true);
    expect(estimate.coverage).toBe('partial');
    // 50 GB × $0.02 × (30/30) = $1.00; the $50.00 license rate is excluded.
    expect(estimate.total.amount).toBe('1.00');
    const licenseSel = augmented.selections.find(
      (s) => s.catalog_item_id === gpuRate.catalog_item_id,
    )!.id;
    expect(estimate.unpriced_selection_ids).toContain(licenseSel);
    assertContract('CostEstimate', estimate);
  });

  it('zero priced items in the build stays unknown (baseline, unaffected by the fix)', () => {
    // A pricebook must carry >= 1 rate (schema), so use a storage rate that prices nothing in
    // this storage-less build: zero priced items, coverage 'unknown', never 'complete'.
    const storageRate = DEMO_PRICEBOOK.rates.find((r) => r.id === 'rate.demo.storage-object')!;
    const unrelatedBook = assertContract('Pricebook', {
      ...DEMO_PRICEBOOK,
      id: 'prices.configured.1',
      rates: [storageRate],
    });
    const estimate = estimateCost(selfHosted(), BY_ID, unrelatedBook, { periodDays: 30, now: NOW });
    expect(estimate.line_items).toEqual([]);
    expect(estimate.coverage).toBe('unknown');
    expect(estimate.total.amount).toBe('0.00');
    assertContract('CostEstimate', estimate);
  });
});

describe('the preview caveat describes the pricebook actually priced', () => {
  it('calls the fixture demo pricebook synthetic', () => {
    const estimate = estimateCost(selfHosted(), new Map(), DEMO_PRICEBOOK, { now: NOW });
    expect(estimate.warnings.join(' ')).toMatch(/synthetic demo prices/);
  });

  it('does not call a configured pricebook synthetic, and keeps the quote cautions', () => {
    const book = pricebookWith('prices.configured.1', 'gpu_hour');
    const estimate = estimateCost(selfHosted(), new Map(), book, { now: NOW });
    const text = estimate.warnings.join(' ');
    expect(text).not.toMatch(/synthetic demo prices/);
    expect(text).toMatch(/configured pricebook prices\.configured\.1/);
    expect(text).toMatch(/Preview estimator/);
    expect(text).toMatch(/unverified estimates, not vendor quotes/);
    // Simplified-usage and not-a-quote cautions are retained.
    expect(text).toMatch(/simplified usage model/);
    expect(text).toMatch(/not modelled/);
  });
});

describe('every published citation points at an immutable revision', () => {
  /*
   * A `/blob/main/` citation is a mutable alias: the licence text can change under a URL that
   * supposedly documents a pinned catalog_item_version. The pilot pricebook claimed full pinning
   * while its licence link still tracked main.
   */
  const loadRates = async () => {
    const { readFile } = await import('node:fs/promises');
    const raw = await readFile('public/v1/pricebooks/prices.pilot.1', 'utf8');
    const book = JSON.parse(raw) as {
      rates: {
        id: string;
        catalog_item_version: string;
        provenance: { source_uri: string };
      }[];
    };
    return book.rates;
  };

  it('has no branch-tracking source URLs', async () => {
    const mutable = (await loadRates())
      .filter((r) => /\/blob\/(main|master)\//.test(r.provenance.source_uri))
      .map((r) => `${r.id}: ${r.provenance.source_uri}`);
    expect(mutable).toEqual([]);
  });

  it('pins each citation to the revision its rate declares', async () => {
    const mismatched = (await loadRates())
      .filter((r) => !r.provenance.source_uri.includes(r.catalog_item_version))
      .map((r) => `${r.id}: ${r.provenance.source_uri}`);
    expect(mismatched).toEqual([]);
  });
});
