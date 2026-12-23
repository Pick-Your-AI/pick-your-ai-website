import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ObjectivesForm } from '../../src/features/builder/ObjectivesForm';
import { apiChat } from './scenarios';

function submit(label: string, value: string) {
  const onApply = vi.fn();
  render(<ObjectivesForm build={apiChat()} onApply={onApply} />);
  const input = screen.getByLabelText(label);
  fireEvent.change(input, { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Apply objectives' }));
  return { onApply, input };
}

describe('Build objective quantities', () => {
  it.each([
    ['Requests per day', '0x10'],
    ['Average input tokens', '1.0000000000000001'],
    ['Average output tokens', '1e-400'],
    ['Max concurrency', '9007199254740993'],
    ['Max latency (ms)', '0'],
  ])('rejects %s = %s rather than applying a different quantity', (label, value) => {
    const { onApply, input } = submit(label, value);
    expect(onApply).not.toHaveBeenCalled();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(/whole number/i);
  });

  it.each([
    ['   ', undefined],
    ['0', 0],
    [' 1.5e3 ', 1500],
    ['9007199254740991', Number.MAX_SAFE_INTEGER],
  ])('keeps blank, zero and exact request counts distinct for "%s"', (raw, expected) => {
    const { onApply } = submit('Requests per day', raw);
    expect(onApply).toHaveBeenCalledWith(
      expect.objectContaining({ requests_per_day: expected }),
      expect.anything(),
    );
  });
});
