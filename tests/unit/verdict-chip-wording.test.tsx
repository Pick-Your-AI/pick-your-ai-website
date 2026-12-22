/*
 * docs/PRODUCT.md and GLOSSARY.md: "Compatible" is never shown unqualified. The option verdict
 * `compatible` means no rule fails with that pick, which is not the same as the pick being shown to
 * work: a rule that is Unknown for every option of a kind does not count against any of them. The
 * catalog chip and its filter said "Compatible"; VerdictBadge already said "No rule failures".
 */
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { CompatChip, CompatFilter } from '../../src/components/parts';
import { VerdictBadge } from '../../src/components/status';

it('words the compatible verdict the same way on the chip, the filter and the badge', () => {
  const { container } = render(
    <>
      <div data-testid="chip">
        <CompatChip verdict="compatible" />
      </div>
      <div data-testid="badge">
        <VerdictBadge verdict="compatible" />
      </div>
    </>,
  );
  expect(screen.getByTestId('chip')).toHaveTextContent(/^No rule failures$/);
  expect(screen.getByTestId('badge')).toHaveTextContent(/^No rule failures$/);
  expect(container).not.toHaveTextContent(/\bCompatible\b/);
});

it('keeps the other two verdict words', () => {
  render(
    <>
      <CompatChip verdict="incompatible" />
      <CompatChip verdict="unknown" />
    </>,
  );
  expect(screen.getByText('Incompatible')).toBeInTheDocument();
  expect(screen.getByText('Unknown')).toBeInTheDocument();
});

it('names the filter option the same way', () => {
  render(
    <CompatFilter
      buckets={[
        { key: 'compatible', count: 3 },
        { key: 'unknown', count: 1 },
        { key: 'incompatible', count: 2 },
      ]}
      value={['compatible', 'unknown']}
      onChange={() => {}}
      total={6}
    />,
  );
  expect(screen.getByRole('checkbox', { name: /^No rule failures/ })).toBeChecked();
  expect(screen.queryByRole('checkbox', { name: /^Compatible/ })).toBeNull();
});
