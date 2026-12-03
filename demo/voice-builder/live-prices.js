// Live prices in the browser, from the keyless CORS sources only (offers/sources.js): United
// Compute offers for the rented GPUs in view, and the colocation rate cards and index (Watt &
// Rack, Coloprice) for the colocation line. Fetched only when online, with a timeout and a
// 15-minute cache (memory and localStorage). Never blocks rendering: `decorate` and `facility`
// answer at once from the cache or the committed snapshot, start a fetch when the cache is cold,
// and call `onUpdate` when it lands. A failed fetch keeps the snapshot and retries after 2 minutes.
// Costs and rankings stay on the snapshot; the live value is shown beside it, labelled.
import { coloLine } from './offers.js';
import {
  COLOPRICE,
  UC,
  WATT_RACK,
  coloFromSources,
  freshnessLabel,
  rentalFreshness,
  ucIdsFor,
  ucQueryUrl,
  ucRows,
} from './offers/sources.js';

export const LIVE_TTL_MS = 15 * 60 * 1000;
const RETRY_MS = 2 * 60 * 1000;
const TIMEOUT_MS = 8000;
const STORE = 'pickyourai.live-prices.v1:';

const storageOf = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // storage blocked (privacy settings): memory only
  }
};

/**
 * onUpdate(): called after a fetch lands (success or failure), to re-render.
 * The other options exist for tests: fetchImpl, storage, now(), online().
 */
export function createLivePrices({
  onUpdate = () => {},
  fetchImpl = globalThis.fetch?.bind(globalThis),
  storage = storageOf(),
  now = () => Date.now(),
  online = () => globalThis.navigator?.onLine !== false,
} = {}) {
  const memory = new Map();
  const inflight = new Set();

  const entry = (key) => {
    if (memory.has(key)) return memory.get(key);
    try {
      const saved = JSON.parse(storage?.getItem(STORE + key) ?? 'null');
      if (saved) memory.set(key, saved);
      return saved;
    } catch {
      return null;
    }
  };
  const put = (key, value) => {
    memory.set(key, value);
    try {
      storage?.setItem(STORE + key, JSON.stringify(value));
    } catch {
      // quota or privacy mode: the memory copy still serves this page
    }
  };

  async function getJson(url) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const res = await fetchImpl(url, {
        signal: ctrl.signal,
        headers: { accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  /** The cached data for `key` (fresh or not); starts `load` when the cache is cold. */
  function want(key, load) {
    const e = entry(key);
    const age = now() - (e?.at ?? -Infinity);
    const cold = !e || age >= (e.failed ? RETRY_MS : LIVE_TTL_MS);
    if (cold && !inflight.has(key) && fetchImpl && online()) {
      inflight.add(key);
      load()
        .then(
          (data) => put(key, { at: now(), data }),
          () => put(key, { at: now(), failed: true, data: e?.data ?? null }),
        )
        .finally(() => {
          inflight.delete(key);
          onUpdate();
        });
    }
    // Live data older than the cache life is no longer live: fall back to the snapshot.
    return e?.data && !e.failed && age < LIVE_TTL_MS ? e.data : null;
  }

  /** Live offers for one demo GPU: { updatedAt, rows: { [row id]: { perGpuHour, checkedAt } } }. */
  const gpuLive = (gpu) =>
    want(`gpu:${gpu}`, async () => {
      const pages = await Promise.all(ucIdsFor(gpu).map((id) => getJson(ucQueryUrl(id))));
      if (pages.some((p) => p.stale)) throw new Error('United Compute reports stale data');
      const updatedAt = pages
        .map((p) => p.updated_at)
        .sort()
        .at(-1);
      const { rows } = ucRows(
        pages.flatMap((p) => p.offers ?? []),
        { now: updatedAt, perGroup: Infinity },
      );
      return {
        updatedAt,
        rows: Object.fromEntries(
          rows.map((r) => [r.id, { perGpuHour: r.perGpuHour, checkedAt: r.checkedAt }]),
        ),
      };
    });

  /** Colocation data in the offers/colo.json shape, fetched live. */
  const coloLive = () =>
    want('colo', async () => {
      const [wr, cp] = await Promise.all([getJson(WATT_RACK.data), getJson(COLOPRICE.data)]);
      const body = coloFromSources(wr, cp);
      return {
        ...body,
        snapshot: [body.sources.wattandrack.updated, body.sources.coloprice.updated]
          .filter(Boolean)
          .sort()
          .at(-1),
        credit: [WATT_RACK.credit, COLOPRICE.credit],
      };
    });

  return {
    /**
     * Rental candidates with a freshness subtitle ("snapshot · 3 Dec 2026" or "live · checked
     * 14:05…") for the rows read through United Compute; other candidates unchanged.
     */
    decorate(cands) {
      return (cands ?? []).map((c) => {
        if (c?.kind !== 'rental' || !String(c.id ?? '').startsWith('uc:')) return c;
        const gpu = String(c.id).slice(3).split('|')[0];
        const price = c.facts?.find((f) => f.key === 'perGpuHour');
        const live = gpuLive(gpu);
        const f = rentalFreshness(
          { perGpuHour: price?.value ?? null, checked: price?.checked ?? null },
          live ? { updatedAt: live.updatedAt, row: live.rows[c.id] ?? null } : null,
        );
        // The CC BY credit travels with every price read through United Compute.
        return { ...c, subtitle: [c.vendor, f.text, UC.credit].filter(Boolean).join(' · ') };
      });
    },
    /** The facility with its colocation line from live data when fetched, labelled either way. */
    facility(f) {
      if (!f?.colo) return f;
      const colo = coloLive();
      return {
        ...f,
        lines: (f.lines ?? []).map((l) => {
          if (l.key !== 'colo') return l;
          if (!colo) return { ...l, freshness: freshnessLabel({ checkedAt: l.snapshot }) };
          return {
            ...coloLine({ state: f.state, itKw: f.itKw ?? undefined }, colo),
            freshness: freshnessLabel({ live: true, checkedAt: colo.snapshot }),
          };
        }),
      };
    },
  };
}
