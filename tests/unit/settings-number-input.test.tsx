/*
 * Settings form number parsing. A typed value is used only when the whole entry is a number.
 * Before this fix, "2,000" in an integer field was saved as 2 and "1.5" as 1, with no message.
 */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SettingsForm } from '../../src/features/builder/SettingsForm';

async function submit(kind: 'workload' | 'storage', label: RegExp, typed: string) {
  const onApply = vi.fn();
  render(<SettingsForm kind={kind} values={{}} onApply={onApply} onCancel={() => {}} />);
  await userEvent.type(screen.getByLabelText(label), typed);
  await userEvent.click(screen.getByRole('button', { name: 'Apply settings' }));
  return onApply;
}

describe('SettingsForm number fields', () => {
  it.each(['2,000', '1.5', '12abc', '1.0000000000000001', '1e-1', '1.0000000000000001e15'])(
    'rejects the integer entry "%s" instead of saving a truncated or rounded value',
    async (typed) => {
      const onApply = await submit('workload', /requests per day/i, typed);
      expect(onApply).not.toHaveBeenCalled();
      expect(screen.getByLabelText(/requests per day/i)).toHaveAttribute('aria-invalid', 'true');
    },
  );

  it.each(['9007199254740993', '1e16', '-9007199254740992'])(
    'rejects the unsafe integer entry "%s" instead of saving a rounded value',
    async (typed) => {
      const onApply = await submit('workload', /requests per day/i, typed);
      expect(onApply).not.toHaveBeenCalled();
      expect(screen.getByLabelText(/requests per day/i)).toHaveAttribute('aria-invalid', 'true');
      expect(
        screen.getByText('Enter a whole number between -9007199254740991 and 9007199254740991.'),
      ).toBeInTheDocument();
    },
  );

  it.each(['Infinity', '1e400'])('rejects the non-finite number entry "%s"', async (typed) => {
    const onApply = await submit('storage', /provisioned/i, typed);
    expect(onApply).not.toHaveBeenCalled();
  });

  it.each(['0x10', '0XFF', '0b101', '0o77', '-0x10'])(
    'rejects pasted non-decimal literal "%s" instead of converting it',
    async (pasted) => {
      const user = userEvent.setup();
      const onApply = vi.fn();
      render(<SettingsForm kind="workload" values={{}} onApply={onApply} onCancel={() => {}} />);
      const input = screen.getByLabelText(/requests per day/i);
      await user.click(input);
      await user.paste(pasted);
      await user.click(screen.getByRole('button', { name: 'Apply settings' }));
      expect(onApply).not.toHaveBeenCalled();
      expect(input).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByText('Enter a number.')).toBeInTheDocument();
    },
  );

  it('rejects pasted hex literals in decimal number fields too', async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    render(<SettingsForm kind="storage" values={{}} onApply={onApply} onCancel={() => {}} />);
    const input = screen.getByLabelText(/provisioned/i);
    await user.click(input);
    await user.paste('0x1a');
    await user.click(screen.getByRole('button', { name: 'Apply settings' }));
    expect(onApply).not.toHaveBeenCalled();
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });

  it('still accepts valid entries', async () => {
    const onApply = await submit('workload', /requests per day/i, ' 2000 ');
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ requests_per_day: 2000 }));
  });

  it.each([
    ['1e3', 1000],
    ['1.5e1', 15],
    ['100e-2', 1],
    ['0e-3', 0],
    ['9007199254740991', 9007199254740991],
  ])('reads exact integer exponent notation "%s" as %i', async (typed, expected) => {
    const onApply = await submit('workload', /requests per day/i, typed);
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ requests_per_day: expected }));
  });

  it('still accepts a decimal in a number field', async () => {
    const onApply = await submit('storage', /provisioned/i, '12.5');
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ provisioned_gb: 12.5 }));
  });
});
