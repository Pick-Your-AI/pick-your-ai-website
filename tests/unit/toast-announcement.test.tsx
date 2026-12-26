/*
 * The toast is a live region: a screen reader reads it when its text changes. A second identical
 * message used to change nothing, so it was silent, and every message left after 3.1 s although some
 * refusals ("Add at least 2 components before exporting.") are shown nowhere else.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ToastProvider, useToast } from '../../src/components/feedback';

const REFUSAL = 'Add at least 2 components before exporting.';

function Trigger({ message = REFUSAL }: { message?: string }) {
  const toast = useToast();
  return (
    <button type="button" onClick={() => toast(message)}>
      Export
    </button>
  );
}

const nextFrame = () => act(() => void vi.advanceTimersToNextFrame());

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('changes the live region when the same message is shown again', async () => {
  render(
    <ToastProvider>
      <Trigger />
    </ToastProvider>,
  );
  const status = screen.getByRole('status');
  fireEvent.click(screen.getByRole('button', { name: 'Export' }));
  await nextFrame();
  expect(status).toHaveTextContent(REFUSAL);

  fireEvent.click(screen.getByRole('button', { name: 'Export' }));
  expect(status).toBeEmptyDOMElement();
  await nextFrame();
  expect(status).toHaveTextContent(REFUSAL);
});

it('keeps a message on screen long enough to read', async () => {
  render(
    <ToastProvider>
      <Trigger />
    </ToastProvider>,
  );
  const status = screen.getByRole('status');
  fireEvent.click(screen.getByRole('button', { name: 'Export' }));
  await nextFrame();
  expect(status).toHaveClass('visible');
  act(() => void vi.advanceTimersByTime(5900));
  expect(status).toHaveClass('visible');
  act(() => void vi.advanceTimersByTime(200));
  expect(status).not.toHaveClass('visible');
});

it('keeps a long message on screen for longer', async () => {
  render(
    <ToastProvider>
      <Trigger message={'x'.repeat(100)} />
    </ToastProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Export' }));
  await nextFrame();
  act(() => void vi.advanceTimersByTime(7900));
  expect(screen.getByRole('status')).toHaveClass('visible');
});
