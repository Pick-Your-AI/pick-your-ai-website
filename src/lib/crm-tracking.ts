/*
 * Optional CRM recognition. Pick Your AI's CRM (Mautic at crm.pickyour.ai) can show a short note to people
 * we are already in touch with. Its script loads only after the visitor allows it; until then the site makes
 * no request to the CRM and stores nothing for it. The prompt appears only to visitors who arrive from one
 * of our outreach emails (their links carry `utm_source=pickyour-crm&utm_medium=email`; links from the CRM's
 * public pages use another medium and get no prompt), and the choice can be changed on /legal.
 */

export const CRM_ORIGIN = 'https://crm.pickyour.ai';
export const CRM_SOURCE = 'pickyour-crm';
/** The medium Mautic's outreach emails use. The CRM's public pages link here with `landing-page`. */
export const CRM_MEDIUM = 'email';
export const CONSENT_KEY = 'pyai.crm-consent';
export const CONSENT_EVENT = 'pyai:crm-consent';
/** Mautic's slot for the website notes; the CRM picks the note from the visitor's workflow. */
export const NOTE_SLOT = 'ces-note';

export type CrmConsent = 'yes' | 'no' | null;

type MauticCommand = (...args: unknown[]) => void;
type MauticWindow = Window & {
  MauticTrackingObject?: string;
  mt?: MauticCommand & { q?: unknown[][] };
  MauticJS?: { replaceDynamicContent?: () => void };
};

/**
 * The choice made on this page when the browser would not store it. It wins over what storage holds, so a
 * "Turn off" that could not be saved still turns recognition off until the next page load.
 */
let unsavedChoice: CrmConsent = null;

export function readConsent(): CrmConsent {
  if (unsavedChoice) return unsavedChoice;
  try {
    const value = window.localStorage.getItem(CONSENT_KEY);
    return value === 'yes' || value === 'no' ? value : null;
  } catch {
    return null;
  }
}

/** What mtc.js stores on this site, as cookies and in localStorage. */
const CRM_KEYS = ['mtc_id', 'mtc_sid', 'mautic_device_id'];

/**
 * Stores the choice. Turning it off removes what the script stored here; a script already running on this
 * page stops at the next page load.
 */
export function writeConsent(value: 'yes' | 'no'): void {
  try {
    window.localStorage.setItem(CONSENT_KEY, value);
    unsavedChoice = null;
  } catch {
    // Storage denied: the choice lasts for this page only.
    unsavedChoice = value;
  }
  if (value === 'no') {
    try {
      CRM_KEYS.forEach((key) => window.localStorage.removeItem(key));
    } catch {
      // Nothing more can be removed from storage here.
    }
    CRM_KEYS.forEach((key) => {
      document.cookie = `${key}=; Max-Age=0; Path=/`;
    });
  }
  window.dispatchEvent(new CustomEvent(CONSENT_EVENT, { detail: value }));
}

/** True when the visitor came from one of our outreach emails and has not chosen yet. */
export function shouldAsk(search: string, consent: CrmConsent): boolean {
  if (consent !== null) return false;
  const params = new URLSearchParams(search);
  return params.get('utm_source') === CRM_SOURCE && params.get('utm_medium') === CRM_MEDIUM;
}

/**
 * True when the address carries a fragment, as share links do (`/shared#b1.…`). Page views are not
 * recorded for these, so a shared build never leaves the browser (see /legal).
 */
export function hasFragment(hash: string): boolean {
  return hash !== '' && hash !== '#';
}

/** Adds Mautic's script once. Safe to call again. */
export function loadCrm(): void {
  const w = window as MauticWindow;
  if (w.mt) return;
  w.MauticTrackingObject = 'mt';
  const queue: MauticCommand & { q?: unknown[][] } = (...args: unknown[]) => {
    (queue.q = queue.q ?? []).push(args);
  };
  w.mt = queue;
  const script = document.createElement('script');
  script.async = true;
  script.src = `${CRM_ORIGIN}/mtc.js`;
  document.head.appendChild(script);
}

/** Records a page view and refills the note slots. Call after each in-app navigation. */
export function trackPage(): void {
  const w = window as MauticWindow;
  if (!w.mt) return;
  w.mt('send', 'pageview');
  // On the first load mtc.js fills the slots itself; this covers slots added by a later navigation.
  w.MauticJS?.replaceDynamicContent?.();
}
