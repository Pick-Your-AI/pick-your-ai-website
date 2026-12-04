// Concepts the assistant explains (knowledge.json) and the numbers of the current build that are
// said with them. Like providers.js, this computes numbers only and produces no text: the words
// are phrasebook.json `explain.*`, composed by domain.js (explainView, explainSay).
import knowledge from './knowledge.json' with { type: 'json' };
import { capacityOf } from './capacity.js';
import { CATALOG, gpuChoiceOf } from './providers.js';

export const ENTRIES = knowledge.entries;
export const CATEGORIES = knowledge.categories;
const BY_ID = new Map(ENTRIES.map((e) => [e.id, e]));

export const entryOf = (id) => BY_ID.get(id) ?? null;

/**
 * The Jev criteria of the explain question: each concept's id with its aliases. Titles, texts and
 * sources stay out of the request (they would add thousands of tokens and say nothing new).
 */
export const explainCriteria = () =>
  Object.fromEntries(ENTRIES.map((e) => [e.id, e.aliases.join(', ')]));

/** The concept behind a step's ⓘ: the first entry that names the step and opens no comparison. */
export const STEP_TOPICS = Object.fromEntries(
  [...ENTRIES]
    .reverse()
    .filter((e) => e.step && !e.compare)
    .map((e) => [e.step, e.id]),
);

// capacityOf is the estimator's full result for one build; the context is derived many times per
// turn, so results are kept per input.
const runs = new Map();
function capacity(c) {
  const v = c.values ?? {};
  if (!c.model || !c.hw || !c.chosen) return null;
  const input = {
    modelId: c.model.id,
    recipe: c.chosen.key,
    hwId: v.hw,
    ram: v.ram ?? null,
    count: Number(v.count ?? 1),
    engineId: c.engine?.id ?? null,
    reserve: Boolean(v.reserve),
    kvCache: v.kv ?? null,
    ...gpuChoiceOf(v),
    contextTokens: c.opts.contextTokens,
    concurrency: c.concurrency ?? 1,
  };
  const key = JSON.stringify(input);
  if (!runs.has(key)) {
    if (runs.size > 200) runs.clear();
    runs.set(key, capacityOf(input));
  }
  return runs.get(key);
}

const A = CATALOG.assumptions;
const NOTE = /^\[assumption\]\s*/;

/**
 * Numbers of the build in view that explanations quote, each null where the build does not say:
 * speed at a conversation's start and with its window full (est.), the binding limit, the memory
 * split, the engine's 8-bit cache suggestion, speculative decoding, and the assumptions behind
 * the estimate. Null as a whole until a model, a machine and a version are known.
 */
export function buildFacts(c) {
  const r = capacity(c);
  if (!r) return null;
  const speed = r.speed ?? null;
  const memory = r.memory ?? null;
  const kv = r.kvSuggestion;
  const spec = r.speculative;
  const efficiency = c.engine?.decodeEfficiency ?? A.decodeEfficiency;
  return {
    fits: r.fits,
    ctxK: Math.round(c.opts.contextTokens / 1024),
    sessions: r.concurrency ?? 1,
    tps: speed?.short ?? r.perStreamTps ?? null,
    tpsHalf: speed?.half ?? null,
    tpsFull: speed?.full ?? null,
    totalTps: r.aggregateTps ?? null,
    bound: r.bound ?? null,
    boundFull: speed?.boundFull ?? null,
    limitedBy: r.limitedBy ?? null,
    usedGb: memory?.usedGb ?? null,
    weightsGb: memory?.weightsGb ?? null,
    kvGb: memory?.kvGb ?? null,
    kvPerSessionGb: memory?.kvPerSessionGb ?? null,
    poolGb: memory?.poolGb ?? null,
    capacityGb: memory?.capacityGb ?? null,
    ramGb: memory?.offloadedGb || null,
    efficiencyPct: efficiency != null ? Math.round(efficiency * 100) : null,
    kvTip: kv
      ? {
          setting: kv.setting,
          was: kv.fullTps?.[0] ?? null,
          full: kv.fullTps?.[1] ?? null,
          gb: kv.kvPerSessionGb?.[1] ?? null,
          wasGb: kv.kvPerSessionGb?.[0] ?? null,
        }
      : null,
    speculative: spec
      ? {
          mtpLayers: spec.mtpLayers,
          drafts: spec.drafts.length,
          supported: spec.engineSupports,
          setting: spec.engineSetting,
          speedup: spec.measured?.speedup ?? null,
          measuredOn: spec.measured?.hardware ?? null,
        }
      : null,
    // What the estimate leans on: the catalog's assumption notes for the keys this result used.
    assumptions: (r.assumptions ?? [])
      .map((k) => A[`${k}Note`])
      .filter((n) => typeof n === 'string')
      .map((n) => n.replace(NOTE, '')),
  };
}
