// Measured overlay: the measured decode speed beside an estimate, where a public measurement of
// the same build (or a near one) exists. Rows come from measured.json (measured-import.mjs), each
// with its source's credit and its own link; rights rules in DATA_SOURCES.md §5b.
import data from './measured.json' with { type: 'json' };
import catalog from './catalog.json' with { type: 'json' };

/** KV tokens read per decode step, by bucket (the calibration's depth buckets). */
export const BUCKETS = ['0–2K', '2–8K', '8–32K', '32–128K', '>128K'];
const EDGES = [2048, 8192, 32768, 131072];
export const bucketOf = (tokens) => {
  const i = EDGES.findIndex((e) => tokens <= e);
  return i < 0 ? EDGES.length : i;
};
/** Quant names compared case-insensitively, without a "-GGUF" suffix; "UD-Q4_K_M" (Unsloth
 * dynamic) and "Q4_K_M" are different files, so they match only as a near version. */
export const normQuant = (q) =>
  String(q ?? '')
    .toUpperCase()
    .replace(/-GGUF$/, '')
    .trim();

/** CC BY datasets whose rows may be shown with credit (DATA_SOURCES.md §5b). */
const SHOWN_DATASETS = new Set([
  'llm-speed',
  'spheron',
  'rigbase',
  'hf:tristanbes/m5-ultra-llm-bench',
]);
/** Repository licences that allow showing the numbers with attribution. */
const REPO_LICENCES = new Set(['MIT', 'Apache-2.0', 'CC-BY-4.0', 'CC BY 4.0']);
/** GitHub posts: numbers shown as facts with their link. */
const FACTS_ONLY = new Set(['llama.cpp-github', 'mlx-github']);

/**
 * May this store record be shown (with its credit and link)? LocalScore stays out until its
 * terms are confirmed, llama.cpp thread #23313 forbids commercial use, repositories need a
 * licence, RigBase rows that relay a Reddit post and llm-speed runs outside its CC BY release
 * are marked so by the store (`public_display`) and stay out.
 */
export function publicRecord(r) {
  if (r.source === 'localscore') return false;
  if (/\/23313\b/.test(r.source_url ?? '')) return false;
  const shown = String(r.public_display ?? '');
  if (FACTS_ONLY.has(r.source)) return shown === 'facts+link';
  if (String(r.source).startsWith('repo:'))
    return REPO_LICENCES.has(r.licence) && shown.startsWith('yes');
  return SHOWN_DATASETS.has(r.source) && shown.startsWith('yes');
}

export const MEASURED = data;
const HW = new Map(catalog.hardware.map((h) => [h.id, h]));
const ENGINES = new Map(catalog.engines.map((e) => [e.id, e]));

/**
 * The measured row that best matches a build, or null. Same machine (and GPU count), model,
 * file format and parallel sessions, with the default KV cache, are required. `match: 'exact'`
 * when the version's quant name, the engine (when one is chosen) and the cache-depth bucket are
 * the same too; 'near' when the version has the same bits under another name, another engine runs
 * the same file format, the depth is one bucket away, or the row's own machine is a sibling of
 * the catalog's (`rig`: the measured configuration, e.g. more GPU cores and memory) (`differs`
 * names what differs: version, engine, depth, machine). Among candidates the closest wins
 * (quant, then engine, then depth), then the newest. `dated`: the source gives a date.
 */
export function measuredFor({
  hwId,
  gpus = 1,
  modelId,
  artifact,
  engineId = null,
  kvTokens = catalog.assumptions.shortContextTokens,
  sessions = 1,
}) {
  if (!hwId || !modelId || !artifact) return null;
  const format = artifact.format ?? 'gguf';
  const bucket = bucketOf(kvTokens);
  let best = null;
  for (const r of data.rows) {
    if (r.h !== hwId || r.m !== modelId || r.f !== format || r.g !== gpus || r.s !== sessions)
      continue;
    if (r.kv) continue;
    const sameQuant = r.q === artifact.q && r.qm === 'exact';
    const nearQuant =
      r.q === artifact.q || Math.abs(artifactBits(modelId, r.q, format) - artifact.bits) < 1;
    if (!nearQuant) continue;
    const sameEngine = !engineId || r.e === engineId;
    const depth = Math.abs(r.b - bucket);
    if (depth > 1) continue;
    const score = (sameQuant ? 0 : 4) + (sameEngine ? 0 : 2) + depth;
    if (!best || score < best.score || (score === best.score && String(r.d) > String(best.row.d)))
      best = { row: r, score, sameQuant, sameEngine, depth };
  }
  if (!best) return null;
  const { row: r } = best;
  const differs = [
    ...(best.sameQuant ? [] : ['version']),
    ...(best.sameEngine ? [] : ['engine']),
    ...(best.depth ? ['depth'] : []),
    ...(r.rig ? ['machine'] : []),
  ];
  const source = data.sources[r.src];
  const hw = HW.get(r.h);
  return {
    tps: r.tps,
    aggregateTps: r.agg ?? null,
    // Time to first token where the source measured it (on-device rows: `tt` seconds for a
    // `tp`-token prompt); null elsewhere.
    ttftSeconds: r.tt ?? null,
    ttftPromptTokens: r.tt != null ? (r.tp ?? null) : null,
    match: differs.length ? 'near' : 'exact',
    differs,
    quant: r.rq ?? r.q,
    engineId: r.e ?? null,
    engineName: (r.e && ENGINES.get(r.e)?.name) || r.el || null,
    engineLabel: r.el ?? null,
    kvTokens: r.t,
    date: r.d ?? null,
    dated: r.d != null,
    sourceId: r.src,
    sourceName: source?.name ?? r.src,
    licence: source?.licence ?? null,
    by: r.by ?? null,
    url: r.u,
    hwShort: hw?.short ?? r.h,
    // The machine measured: the catalog's, or its sibling configuration (`rig`) when it differs.
    machineLabel: r.rig ?? null,
    hwSpoken: r.rig ? `a ${hw?.short ?? r.h} (${r.rig})` : (hw?.spoken ?? hw?.short ?? r.h),
    hwLabel: hw?.label ?? r.h,
  };
}

const BITS = new Map();
function artifactBits(modelId, q, format) {
  const key = `${modelId}|${q}|${format}`;
  if (!BITS.has(key)) {
    const m = catalog.models.find((x) => x.id === modelId);
    const a = m?.artifacts.find((x) => x.q === q && (x.format ?? 'gguf') === format);
    BITS.set(key, a?.bits ?? NaN);
  }
  return BITS.get(key);
}
