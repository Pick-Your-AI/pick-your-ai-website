/*
 * The optional CRM recognition prompt, the page-view hook and the note slot. See src/lib/crm-tracking.ts.
 */
import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router';
import {
  CONSENT_EVENT,
  NOTE_SLOT,
  hasFragment,
  loadCrm,
  readConsent,
  shouldAsk,
  trackPage,
  writeConsent,
  type CrmConsent,
} from '../lib/crm-tracking';

export function useCrmConsent(): CrmConsent {
  const [consent, setConsent] = useState<CrmConsent>(() => readConsent());
  useEffect(() => {
    // Use the choice the event carries: if storage could not save it, re-reading storage would be stale.
    const onChoice = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      setConsent(detail === 'yes' || detail === 'no' ? detail : readConsent());
    };
    const onStorage = () => setConsent(readConsent());
    window.addEventListener(CONSENT_EVENT, onChoice);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(CONSENT_EVENT, onChoice);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  return consent;
}

/** Asks visitors from our emails once; loads the CRM script and records page views only after "Allow". */
export function CrmRecognition() {
  const consent = useCrmConsent();
  const location = useLocation();
  const [asking, setAsking] = useState(() => shouldAsk(location.search, consent));
  const fragment = hasFragment(location.hash);

  // Stop asking once a choice is recorded anywhere (banner, /legal#crm, or another tab).
  if (asking && consent !== null) {
    setAsking(false);
  }

  useEffect(() => {
    // A share link carries the build in its fragment, and a page view would send the full address.
    if (consent !== 'yes' || fragment) return;
    loadCrm();
    trackPage();
  }, [consent, location.pathname, fragment]);

  if (!asking || consent !== null) return null;
  const choose = (value: 'yes' | 'no') => {
    writeConsent(value);
    setAsking(false);
  };
  return (
    <section className="crm-consent no-print" aria-labelledby="crm-consent-title">
      <div className="container crm-consent-inner">
        <p>
          <strong id="crm-consent-title">You came here from one of our emails.</strong> Allow this
          site to load our CRM&apos;s script, so we can show you notes meant for you? It sets
          cookies and records the pages you visit here.{' '}
          <Link className="text-link" to="/legal#crm">
            Details
          </Link>
        </p>
        <div className="crm-consent-actions">
          <button type="button" className="btn btn-primary btn-small" onClick={() => choose('yes')}>
            Allow
          </button>
          <button type="button" className="btn btn-outline btn-small" onClick={() => choose('no')}>
            No thanks
          </button>
        </div>
      </div>
    </section>
  );
}

/**
 * Where the CRM puts a note for a recognised visitor. It renders nothing without consent, and stays empty
 * (and takes no space) for anyone the CRM has no note for. React never writes inside it; mtc.js does.
 */
export function CrmNoteSlot() {
  const consent = useCrmConsent();
  if (consent !== 'yes') return null;
  return (
    <div className="container">
      <div
        className="crm-note"
        data-slot="dwc"
        data-param-slot-name={NOTE_SLOT}
        aria-live="polite"
      />
    </div>
  );
}

/** For the privacy notice: shows the current choice and lets the visitor change it. */
export function CrmConsentControl() {
  const consent = useCrmConsent();
  return (
    <p className="crm-consent-control">
      <span>
        CRM recognition is <strong>{consent === 'yes' ? 'on' : 'off'}</strong> in this browser.
      </span>{' '}
      {consent === 'yes' ? (
        <button
          type="button"
          className="btn btn-outline btn-small"
          onClick={() => writeConsent('no')}
        >
          Turn off
        </button>
      ) : (
        <button
          type="button"
          className="btn btn-outline btn-small"
          onClick={() => writeConsent('yes')}
        >
          Turn on
        </button>
      )}
    </p>
  );
}
