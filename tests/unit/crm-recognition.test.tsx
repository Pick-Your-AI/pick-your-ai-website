import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CrmConsentControl, CrmNoteSlot, CrmRecognition } from '../../src/components/crm';
import {
  CONSENT_KEY,
  CRM_ORIGIN,
  readConsent,
  shouldAsk,
  writeConsent,
} from '../../src/lib/crm-tracking';
import LegalPage from '../../src/pages/LegalPage';

const EMAIL = '?utm_source=pickyour-crm&utm_medium=email';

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

function showWithLegal(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <CrmRecognition />
      <Routes>
        <Route path="/" element={<CrmNoteSlot />} />
        <Route path="/legal" element={<LegalPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  crmScripts().forEach((s) => s.remove());
  delete (window as { mt?: unknown }).mt;
});

describe('CRM recognition consent', () => {
  it('asks only visitors who came from our outreach emails and have not chosen', () => {
    expect(shouldAsk(EMAIL, null)).toBe(true);
    expect(shouldAsk('?utm_source=pickyour-crm&utm_medium=landing-page', null)).toBe(false);
    expect(shouldAsk('?utm_source=pickyour-crm', null)).toBe(false);
    expect(shouldAsk('?utm_source=newsletter&utm_medium=email', null)).toBe(false);
    expect(shouldAsk('', null)).toBe(false);
    expect(shouldAsk(EMAIL, 'no')).toBe(false);
  });

  it('offers the prompt on a first visit from an outreach email', () => {
    show(`/${EMAIL}`);
    expect(screen.getByRole('region', { name: /one of our emails/i })).toBeInTheDocument();
    expect(crmScripts()).toHaveLength(0);
  });

  it('stays quiet on a first visit from a public CRM page', () => {
    show('/?utm_source=pickyour-crm&utm_medium=landing-page');
    expect(screen.queryByRole('region', { name: /one of our emails/i })).toBeNull();
    expect(crmScripts()).toHaveLength(0);
    expect((window as { mt?: unknown }).mt).toBeUndefined();
  });

  it('stays quiet on a first visit with the CRM source but no medium', () => {
    show('/?utm_source=pickyour-crm');
    expect(screen.queryByRole('region', { name: /one of our emails/i })).toBeNull();
    expect(crmScripts()).toHaveLength(0);
    expect((window as { mt?: unknown }).mt).toBeUndefined();
  });

  it('loads nothing from the CRM for an ordinary visit', () => {
    show('/');
    expect(screen.queryByRole('region', { name: /one of our emails/i })).toBeNull();
    expect(crmScripts()).toHaveLength(0);
    expect(document.querySelector('[data-slot="dwc"]')).toBeNull();
  });

  it('loads nothing until the visitor allows it, then adds the script and the note slot', () => {
    show(`/${EMAIL}`);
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
    show(`/${EMAIL}`);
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

  it('turns off even when the browser will not save the choice', () => {
    localStorage.setItem(CONSENT_KEY, 'yes');
    render(<CrmConsentControl />);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(screen.getByText('off')).toBeInTheDocument();
    expect(localStorage.getItem(CONSENT_KEY)).toBe('yes');
    expect(readConsent()).toBe('no');
    vi.restoreAllMocks();
    act(() => writeConsent('no'));
    expect(readConsent()).toBe('no');
  });

  it('records a page view for an ordinary page once allowed', () => {
    localStorage.setItem(CONSENT_KEY, 'yes');
    show('/');
    expect(crmScripts()).toHaveLength(1);
    const mt = (window as { mt?: { q?: unknown[][] } }).mt;
    expect(mt?.q).toContainEqual(['send', 'pageview']);
  });

  it('records nothing for a share link, so the build stays in the browser', () => {
    localStorage.setItem(CONSENT_KEY, 'yes');
    show('/shared#b1.abc');
    expect(crmScripts()).toHaveLength(0);
    expect((window as { mt?: unknown }).mt).toBeUndefined();
  });

  it('hides the prompt after deciding on /legal#crm and keeps it hidden when toggled off', () => {
    showWithLegal(`/${EMAIL}`);
    expect(screen.getByRole('region', { name: /one of our emails/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('link', { name: 'Details' }));
    expect(screen.getByRole('heading', { name: 'Privacy and terms' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: /one of our emails/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(localStorage.getItem(CONSENT_KEY)).toBe('yes');
    expect(screen.queryByRole('region', { name: /one of our emails/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(localStorage.getItem(CONSENT_KEY)).toBe('no');
    expect(screen.queryByRole('region', { name: /one of our emails/i })).toBeNull();
  });

  it('hides the prompt when another tab records a choice', () => {
    show(`/${EMAIL}`);
    expect(screen.getByRole('region', { name: /one of our emails/i })).toBeInTheDocument();

    act(() => {
      localStorage.setItem(CONSENT_KEY, 'no');
      window.dispatchEvent(new StorageEvent('storage', { key: CONSENT_KEY, newValue: 'no' }));
    });
    expect(screen.queryByRole('region', { name: /one of our emails/i })).toBeNull();
    expect(crmScripts()).toHaveLength(0);
  });

  it('hides the prompt and loads the script when another tab allows recognition', () => {
    show(`/${EMAIL}`);
    expect(screen.getByRole('region', { name: /one of our emails/i })).toBeInTheDocument();

    act(() => {
      localStorage.setItem(CONSENT_KEY, 'yes');
      window.dispatchEvent(new StorageEvent('storage', { key: CONSENT_KEY, newValue: 'yes' }));
    });
    expect(screen.queryByRole('region', { name: /one of our emails/i })).toBeNull();
    expect(crmScripts()).toHaveLength(1);
  });

  it('hides the prompt on /legal#crm even when browser storage rejects writes', () => {
    showWithLegal(`/${EMAIL}`);
    fireEvent.click(screen.getByRole('link', { name: 'Details' }));
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });

    try {
      fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
      expect(readConsent()).toBe('yes');
      expect(screen.queryByRole('region', { name: /one of our emails/i })).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
      expect(readConsent()).toBe('no');
      expect(screen.queryByRole('region', { name: /one of our emails/i })).toBeNull();
    } finally {
      vi.restoreAllMocks();
      act(() => writeConsent('no'));
    }
    expect(readConsent()).toBe('no');
  });

  it('does not reopen the prompt if consent storage is cleared after deciding on /legal#crm', () => {
    showWithLegal(`/${EMAIL}`);
    fireEvent.click(screen.getByRole('link', { name: 'Details' }));
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(screen.queryByRole('region', { name: /one of our emails/i })).toBeNull();

    act(() => {
      localStorage.removeItem(CONSENT_KEY);
      window.dispatchEvent(new StorageEvent('storage', { key: CONSENT_KEY, newValue: null }));
    });
    expect(readConsent()).toBeNull();
    expect(screen.queryByRole('region', { name: /one of our emails/i })).toBeNull();
  });
});
