/*
 * A refused form used to leave focus on its button: the messages appeared, but a keyboard or
 * screen-reader user was told nothing and had to hunt for the field. Focus now moves to the first
 * field that was refused, which is announced with its message.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ObjectivesForm } from '../../src/features/builder/ObjectivesForm';
import { SettingsForm } from '../../src/features/builder/SettingsForm';
import { apiChat } from './scenarios';

it('moves focus to the first refused objectives field', () => {
  const onApply = vi.fn();
  render(<ObjectivesForm build={apiChat()} onApply={onApply} />);
  const region = screen.getByLabelText(/Region/);
  fireEvent.change(region, { target: { value: '' } });
  fireEvent.change(screen.getByLabelText('Requests per day'), { target: { value: '1.5' } });
  const apply = screen.getByRole('button', { name: 'Apply objectives' });
  apply.focus();
  fireEvent.click(apply);
  expect(onApply).not.toHaveBeenCalled();
  expect(region).toHaveFocus();
  expect(region).toHaveAccessibleDescription('Region is required.');
});

it('moves focus to the first refused settings field', () => {
  const onApply = vi.fn();
  render(<SettingsForm kind="workload" values={{}} onApply={onApply} onCancel={() => {}} />);
  const requests = screen.getByLabelText(/requests per day/i);
  fireEvent.change(requests, { target: { value: '2,000' } });
  fireEvent.change(screen.getByLabelText(/latency budget/i), { target: { value: '1.5' } });
  const apply = screen.getByRole('button', { name: 'Apply settings' });
  apply.focus();
  fireEvent.click(apply);
  expect(onApply).not.toHaveBeenCalled();
  expect(requests).toHaveFocus();
  expect(requests).toHaveAccessibleDescription(/\S/);
});
