// Electricity price for the running costs in the comparison strip (compare.js): the household
// (residential) price per kWh of a region, from electricity.json, where every price carries its
// official source and period. The region comes from the browser's time zone, with the language's
// region only breaking ties; no geo-IP service is asked (that would send the visitor's address to a
// third party, and a local demo has no public address to look up). A zone that names no priced
// region gives "unknown", never a guess; the visitor can pick a region or type their own price.
import table from './electricity.json' with { type: 'json' };

/** Every priced entry with its source's facts; a region may have several periods (Ofgem). */
const ENTRIES = table.sources.flatMap((s) =>
  s.entries.map((e) => ({
    id: e.id,
    label: e.label,
    source: s.id,
    price: e.price,
    currency: s.currency,
    unit: s.unit,
    perKwh: e.price * s.scale,
    from: e.from ?? null,
    to: e.to ?? null,
    period: e.period ?? s.period,
    periodShort: e.periodShort ?? s.periodShort,
    sector: s.sector,
    flag: e.flag ?? null,
    sourceName: s.name,
    sourceTitle: s.title,
    url: s.url,
  })),
);

export const DEFAULT_REGION = table.default;

const isoDay = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * A region's price in force on `today` (YYYY-MM-DD): the period that covers it, else the latest
 * period that has started, else the first. null for a region without a sourced price.
 */
export function regionPrice(id, today = isoDay()) {
  const all = ENTRIES.filter((r) => r.id === id);
  return (
    all.find((r) => (!r.from || r.from <= today) && (!r.to || today <= r.to)) ??
    all.filter((r) => !r.from || r.from <= today).at(-1) ??
    all[0] ??
    null
  );
}

/** The picker's choices: one option per region, grouped by source. */
export function regionGroups(today = isoDay()) {
  const average = (r) => /average/i.test(r.label);
  return table.sources.map((s) => {
    const ids = [...new Set(s.entries.map((e) => e.id))];
    const regions = ids.map((id) => regionPrice(id, today));
    return {
      id: s.id,
      label: `${s.name}, ${regions[0].periodShort}`,
      // Averages first, then by name.
      regions: regions.sort((a, b) => average(b) - average(a) || a.label.localeCompare(b.label)),
    };
  });
}

/** The priced region a time zone points at, or null; the language's region breaks ties. */
export function regionFromLocale(timeZone, language = '') {
  const candidates = table.zones[timeZone] ?? [];
  let region = null;
  try {
    region = language ? new Intl.Locale(language).region : null;
  } catch {
    region = null;
  }
  return candidates.find((c) => c === region) ?? candidates[0] ?? null;
}

/**
 * The price to use. `saved`: { region } picked by the visitor, { custom, currency } typed by them,
 * or null for the time zone's region. Returns the region entry plus `kind` ('auto', 'picked',
 * 'custom' or 'unknown' with `perKwh` null) and the `zone` that was read.
 */
export function resolvePrice(saved, { timeZone = '', language = '' } = {}, today = isoDay()) {
  if (saved?.custom > 0 && saved.currency)
    return {
      kind: 'custom',
      perKwh: Number(saved.custom),
      currency: saved.currency,
      zone: timeZone,
    };
  const picked = saved?.region ? regionPrice(saved.region, today) : null;
  if (picked) return { kind: 'picked', zone: timeZone, ...picked };
  const id = regionFromLocale(timeZone, language);
  const auto = id ? regionPrice(id, today) : null;
  return auto
    ? { kind: 'auto', zone: timeZone, ...auto }
    : { kind: 'unknown', zone: timeZone, perKwh: null, currency: null };
}

const round = (x, digits) => Number(x.toFixed(digits)).toLocaleString('en-US');

/** "18.2¢/kWh", "26.3p/kWh", "€0.362/kWh". */
export function formatRate(perKwh, currency) {
  if (perKwh == null) return 'unknown';
  if (currency === 'USD') return `${round(perKwh * 100, 1)}¢/kWh`;
  if (currency === 'GBP') return `${round(perKwh * 100, 1)}p/kWh`;
  return `${new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  }).format(perKwh)}/kWh`;
}

/** Money in a currency: cents under 10, whole units from there. */
export function formatMoney(x, currency) {
  if (x == null) return 'unknown';
  const digits = Math.abs(x) < 10 ? 2 : 0;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(x);
}

/** Currencies a typed price can be in. */
export const CURRENCIES = ['USD', 'EUR', 'GBP'];
