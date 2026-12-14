import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CrmConsentControl, CrmNoteSlot, CrmRecognition } from '../../src/components/crm';
import { CONSENT_KEY, CRM_ORIGIN, shouldAsk, writeConsent } from '../../src/lib/crm-tracking';

const crmScripts = () =>
  Array.from(document.querySelectorAll<HTMLScriptElement>('script')).filter((s) =>
    s.src.startsWith(CRM_ORIGIN),
  );

function show(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <CrmRecognition />
      <CrmNoteSlot />
    </MemoryRouter>,
  );
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  crmScripts().forEach((s) => s.remove());
  delete (window as { mt?: unknown }).mt;
});

describe('CRM recognition consent', () => {
  it('asks only visitors who came from our emails and have not chosen', () => {
    expect(shouldAsk('?utm_source=pickyour-crm', null)).toBe(true);
    expect(shouldAsk('?utm_source=newsletter', null)).toBe(false);
    expect(shouldAsk('', null)).toBe(false);
    expect(shouldAsk('?utm_source=pickyour-crm', 'no')).toBe(false);
  });

  it('loads nothing from the CRM for an ordinary visit', () => {
    show('/');
    expect(screen.queryByRole('region', { name: /one of our emails/i })).toBeNull();
    expect(crmScripts()).toHaveLength(0);
    expect(document.querySelector('[data-slot="dwc"]')).toBeNull();
  });

  it('loads nothing until the visitor allows it, then adds the script and the note slot', () => {
    show('/?utm_source=pickyour-crm');
    expect(screen.getByRole('region', { name: /one of our emails/i })).toBeInTheDocument();
    expect(crmScripts()).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    expect(localStorage.getItem(CONSENT_KEY)).toBe('yes');
    expect(crmScripts()).toHaveLength(1);
    expect(
      document.querySelector('[data-slot="dwc"][data-param-slot-name="ces-note"]'),
    ).not.toBeNull();
    expect(screen.queryByRole('region', { name: /one of our emails/i })).toBeNull();
  });

  it('"No thanks" stores the refusal and loads nothing', () => {
    show('/?utm_source=pickyour-crm');
    fireEvent.click(screen.getByRole('button', { name: 'No thanks' }));
    expect(localStorage.getItem(CONSENT_KEY)).toBe('no');
    expect(crmScripts()).toHaveLength(0);
  });

  it('turning it off removes what the CRM script stored', () => {
    localStorage.setItem(CONSENT_KEY, 'yes');
    localStorage.setItem('mtc_id', '123');
    render(<CrmConsentControl />);
    expect(screen.getByText('on')).toBeInTheDocument();
    act(() => writeConsent('no'));
    expect(screen.getByText('off')).toBeInTheDocument();
    expect(localStorage.getItem('mtc_id')).toBeNull();
  });
});
