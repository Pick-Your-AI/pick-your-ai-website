export const DECIMAL_INPUT = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const DECIMAL_PARTS = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/;
const MIN_SAFE_BIG = BigInt(Number.MIN_SAFE_INTEGER);
const MAX_SAFE_BIG = BigInt(Number.MAX_SAFE_INTEGER);
const MAX_SAFE_DIGITS = 16;

export function parseExactSafeInteger(raw: string): bigint | 'not-integer' | 'unsafe' {
  const v = raw.trim();
  if (!DECIMAL_INPUT.test(v)) return 'not-integer';
  const match = DECIMAL_PARTS.exec(v);
  if (!match) return 'not-integer';
  const sign = match[1] === '-' ? '-' : '';
  const intRaw = match[2] ?? '';
  const fracRaw = match[3] ?? '';
  const exp = match[4] ? Number(match[4]) : 0;
  const digits = (intRaw + fracRaw).replace(/^0+/, '');
  if (digits === '') return 0n;
  if (!Number.isSafeInteger(exp)) return exp < 0 ? 'not-integer' : 'unsafe';
  const trimmed = digits.replace(/0+$/, '');
  const netExp = exp - fracRaw.length + (digits.length - trimmed.length);
  if (netExp < 0) return 'not-integer';
  if (trimmed.length + netExp > MAX_SAFE_DIGITS) return 'unsafe';
  const exact = BigInt(`${sign}${trimmed}${'0'.repeat(netExp)}`);
  if (exact < MIN_SAFE_BIG || exact > MAX_SAFE_BIG) return 'unsafe';
  return exact;
}
