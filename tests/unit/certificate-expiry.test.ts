import { describe, expect, it } from 'vitest';
import { assessCertificateExpiry, DAY_MS, MIN_DAYS_LEFT } from '../e2e-live/certificate-expiry.ts';

describe('assessCertificateExpiry', () => {
  const nowMs = Date.UTC(2027, 0, 1, 0, 0, 0);

  it('passes when exactly 14 days remain', () => {
    const validTo = new Date(nowMs + MIN_DAYS_LEFT * DAY_MS).toUTCString();
    const result = assessCertificateExpiry(validTo, nowMs);
    expect(result.daysLeft).toBe(14);
    expect(result.ok).toBe(true);
  });

  it('fails when 14 days minus one second remain', () => {
    const validTo = new Date(nowMs + MIN_DAYS_LEFT * DAY_MS - 1000).toUTCString();
    const result = assessCertificateExpiry(validTo, nowMs);
    expect(result.daysLeft).toBe(13);
    expect(result.ok).toBe(false);
  });

  it('throws on an unreadable valid_to timestamp', () => {
    expect(() => assessCertificateExpiry('not-a-date', nowMs)).toThrow(/unreadable valid_to/);
  });
});
