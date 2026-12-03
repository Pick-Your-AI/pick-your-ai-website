// Rebuilds the no-account price snapshots from their keyless sources:
//   offers/rentals.json  United Compute GPU offers (CC BY 4.0), merged with the hand-checked rows
//                        United Compute does not cover (see mergeRentals in offers/sources.js)
//   offers/colo.json     Watt & Rack retail rate cards + Coloprice wholesale index (both CC BY 4.0)
// Run: npm run demo:voice:prices            (writes the files that changed, prints a diff summary)
//      npm run demo:voice:prices -- --dry-run  (prints the summary, writes nothing)
// Idempotent: the same source data gives byte-identical files (Prettier-formatted). A failed or
// stale source leaves its file untouched and the exit code non-zero.
// EIA electricity prices need a key: set EIA_KEY_ENV (offers/sources.js) once one exists; this
// script does not read it yet.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as prettier from 'prettier';
import {
  COLOPRICE,
  UC,
  UC_GPU,
  WATT_RACK,
  coloFromSources,
  mergeRentals,
  ucQueryUrl,
  ucRows,
} from './sources.js';

const here = dirname(fileURLToPath(import.meta.url));
const dryRun = process.argv.includes('--dry-run');
const HEADERS = { accept: 'application/json', 'user-agent': 'PickYourAI-voice-demo-refresh' };
const LIMIT = 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url) {
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

const readJson = (name) => {
  try {
    return JSON.parse(readFileSync(join(here, name), 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
};

async function format(name, body) {
  const file = join(here, name);
  const options = (await prettier.resolveConfig(file)) ?? {};
  return prettier.format(JSON.stringify(body), { ...options, filepath: file });
}

/** Every United Compute offer for the mapped GPU ids, split by size and pricing if a page fills. */
async function fetchUcOffers() {
  const offers = [];
  let updatedAt = null;
  const take = async (url) => {
    const page = await getJson(url);
    if (page.stale) throw new Error(`${url}: United Compute reports its data as stale`);
    if (!updatedAt || page.updated_at > updatedAt) updatedAt = page.updated_at;
    await sleep(200);
    return page;
  };
  for (const id of Object.keys(UC_GPU)) {
    const page = await take(ucQueryUrl(id));
    if (page.offers.length < LIMIT) {
      offers.push(...page.offers);
      continue;
    }
    for (const gpu_count of ['1', '2', '4', '8'])
      for (const pricing of ['on_demand', 'spot']) {
        const part = await take(ucQueryUrl(id, { gpu_count, pricing }));
        if (part.offers.length >= LIMIT)
          throw new Error(`${id} ${gpu_count}× ${pricing}: ${LIMIT} offers, the page may be cut`);
        offers.push(...part.offers);
      }
  }
  return { offers, updatedAt };
}

const usd = (v) => `$${v.toFixed(2)}`;

function rentalDiff(before, after) {
  const old = new Map((before?.rentals ?? []).map((r) => [r.id, r]));
  const now = new Map(after.rentals.map((r) => [r.id, r]));
  const added = [...now.keys()].filter((id) => !old.has(id));
  const removed = [...old.keys()].filter((id) => !now.has(id));
  const changed = [...now.values()]
    .filter((r) => old.has(r.id) && old.get(r.id).perGpuHour !== r.perGpuHour)
    .map((r) => ({ id: r.id, from: old.get(r.id).perGpuHour, to: r.perGpuHour }))
    .sort((a, b) => Math.abs(b.to - b.from) - Math.abs(a.to - a.from));
  const rechecked = [...now.values()].filter(
    (r) => old.has(r.id) && old.get(r.id).checkedAt !== r.checkedAt,
  ).length;
  const lines = [
    `rentals.json: ${after.rentals.length} rows (${after.rentals.filter((r) => r.via === 'unitedcompute').length} United Compute, ${after.rentals.filter((r) => r.via !== 'unitedcompute').length} hand-checked); ${added.length} added, ${removed.length} removed, ${changed.length} price changes, ${rechecked} re-checked`,
    ...changed
      .slice(0, 10)
      .map(
        (c) =>
          `  ${c.id}: ${c.from == null ? '?' : usd(c.from)} → ${c.to == null ? '?' : usd(c.to)}/GPU-h`,
      ),
  ];
  if (changed.length > 10) lines.push(`  … ${changed.length - 10} more price changes`);
  return lines;
}

function coloDiff(before, after) {
  const key = (r) => `${r.operator}|${r.product}`;
  const old = new Map((before?.retail ?? []).map((r) => [key(r), r]));
  const now = new Map(after.retail.map((r) => [key(r), r]));
  const oldW = new Map((before?.wholesale ?? []).map((w) => [w.market, w]));
  const changedRetail = [...now].filter(([k, r]) => old.has(k) && old.get(k).perKw !== r.perKw);
  const changedWholesale = after.wholesale.filter(
    (w) => oldW.has(w.market) && ['low', 'mid', 'high'].some((f) => oldW.get(w.market)[f] !== w[f]),
  );
  return [
    `colo.json: ${after.retail.length} US retail rate cards with kW, ${after.wholesale.length} US wholesale benchmarks; retail ${[...now.keys()].filter((k) => !old.has(k)).length} added, ${[...old.keys()].filter((k) => !now.has(k)).length} removed, ${changedRetail.length} changed; wholesale ${changedWholesale.length} changed`,
    ...changedRetail.map(([k, r]) => `  ${k}: ${usd(old.get(k).perKw)} → ${usd(r.perKw)}/kW-month`),
    ...changedWholesale.map(
      (w) => `  ${w.market}: ${oldW.get(w.market).mid} → ${w.mid} USD/kW-month`,
    ),
    after.excluded.unmappedUsMarkets.length
      ? `  US markets without a state (national range only): ${after.excluded.unmappedUsMarkets.join(', ')}`
      : null,
  ].filter(Boolean);
}

async function write(name, body, before) {
  const text = await format(name, body);
  const prev = before == null ? null : readFileSync(join(here, name), 'utf8');
  if (prev === text) return 'unchanged';
  if (!dryRun) writeFileSync(join(here, name), text);
  return dryRun ? 'would change (dry run)' : 'written';
}

let failed = 0;

// ---------------------------------------------------------------- rentals
const rentalsBefore = readJson('rentals.json');
try {
  const [{ offers, updatedAt }, tracked] = await Promise.all([
    fetchUcOffers(),
    getJson(UC.providersApi),
  ]);
  const uc = ucRows(offers, { now: updatedAt });
  const rentals = mergeRentals(rentalsBefore, {
    rows: uc.rows,
    providers: uc.providers,
    meta: {
      updatedAt,
      dropped: uc.dropped,
      providersTracked: (tracked.providers ?? []).map((p) => p.id),
    },
  });
  const status = await write('rentals.json', rentals, rentalsBefore);
  console.log(
    `United Compute: ${offers.length} offers read (updated ${updatedAt}); dropped ${Object.entries(
      uc.dropped,
    )
      .map(([k, v]) => `${v} ${k}`)
      .join(', ')}`,
  );
  for (const line of rentalDiff(rentalsBefore, rentals)) console.log(line);
  console.log(`  → ${status}`);
} catch (err) {
  failed += 1;
  console.error(`rentals.json not refreshed: ${err.message}`);
}

// ---------------------------------------------------------------- colocation
const coloBefore = readJson('colo.json');
try {
  const [wr, cp] = await Promise.all([getJson(WATT_RACK.data), getJson(COLOPRICE.data)]);
  const body = coloFromSources(wr, cp);
  const colo = {
    snapshot: [body.sources.wattandrack.updated, body.sources.coloprice.updated]
      .filter(Boolean)
      .sort()
      .at(-1),
    market: 'US',
    currency: 'USD',
    rights:
      'Watt & Rack’s compilation and derived figures (price per kW) and Coloprice’s index are CC BY 4.0; credit: Watt & Rack (wattandrack.com) and Source: Coloprice — https://coloprice.com. Operator rate cards remain the operators’ and CBRE reports remain CBRE’s: each row cites its own source URL. Retail rates are list prices for small racks; wholesale figures are broker benchmarks for 250–500 kW, not offers.',
    credit: [WATT_RACK.credit, COLOPRICE.credit],
    ...body,
  };
  const status = await write('colo.json', colo, coloBefore);
  for (const line of coloDiff(coloBefore, colo)) console.log(line);
  console.log(`  → ${status}`);
} catch (err) {
  failed += 1;
  console.error(`colo.json not refreshed: ${err.message}`);
}

if (failed) process.exitCode = 1;
