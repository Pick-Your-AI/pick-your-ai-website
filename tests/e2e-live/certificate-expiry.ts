export const MIN_DAYS_LEFT = 14;
export const DAY_MS = 24 * 60 * 60 * 1000;

export interface CertificateExpiryAssessment {
  validTo: Date;
  daysLeft: number;
  remainingMs: number;
  ok: boolean;
}

/**
 * Evaluate certificate validity window against the cutoff.
 * Passes when at least `minDaysLeft` full days remain; fails when strictly fewer remain.
 */
export function assessCertificateExpiry(
  validToRaw: string,
  nowMs: number = Date.now(),
  minDaysLeft: number = MIN_DAYS_LEFT,
): CertificateExpiryAssessment {
  const validTo = new Date(validToRaw);
  const timeMs = validTo.getTime();
  if (Number.isNaN(timeMs)) {
    throw new Error(`unreadable valid_to: ${validToRaw}`);
  }
  const remainingMs = timeMs - nowMs;
  const daysLeft = Math.floor(remainingMs / DAY_MS);
  return {
    validTo,
    daysLeft,
    remainingMs,
    ok: remainingMs >= minDaysLeft * DAY_MS,
  };
}
