// Derived context and computed collections for schema.json. This is the only code that knows the
// catalog's shape; it computes numbers (estimates) and never produces user-facing text.
import catalog from './catalog.json' with { type: 'json' };
import {
  capacityGb,
  modelFit,
  placeArtifact,
  recipeTags,
  totalMemoryGb,
  waysOut,
} from './estimator.js';

export const CATALOG = catalog;
const A = catalog.assumptions;

/** Placement enriched with the fractions the view draws. */
function placed(p, hw) {
  const cap = capacityGb(hw);
  return {
    q: p.artifact.q,
    bits: p.artifact.bits,
    gb: p.artifact.gb,
    repo: p.artifact.repo,
    full: p.artifact.bits >= A.fullPrecisionBits,
    fit: p.fit,
    fits: p.fit !== 'none',
    totalGb: p.totalGb,
    gpuGb: p.gpuGb,
    ramGb: p.ramGb,
    kvGb: p.kvGb,
    poolGb: p.poolGb,
    capacityGb: cap,
    offloaded: p.ramGb > 0,
    memFrac: p.gpuGb / cap,
    poolFrac: p.poolGb / cap,
    ramFrac: hw.ramGb ? p.ramGb / hw.ramGb : 0,
  };
}

function modelStatus(model, hw, opts) {
  if (!hw) return null;
  const fit = modelFit(model, hw, opts);
  if (fit !== 'none' || !hw.ramConfigurable || hw.ramGb != null) return fit;
  const maxRam = Math.max(...catalog.ram.map((r) => r.gb));
  return modelFit(model, { ...hw, ramGb: maxRam }, opts) !== 'none' ? 'depends_ram' : 'none';
}

const withNames = (m) => ({
  ...m,
  name: `${m.l1} ${m.l2}`,
  short: m.repo.split('/')[1],
  smallestGb: Math.min(...m.artifacts.map((a) => a.gb)),
});

/** Everything templates and conditions can refer to, derived from the decided values. */
export function deriveContext(values, detail = 2) {
  const base = catalog.hardware.find((h) => h.id === values.hw);
  const hw = base
    ? {
        ...base,
        ramGb: base.ramConfigurable && values.ram != null ? Number(values.ram) : null,
        capacityGb: capacityGb(base),
      }
    : null;
  if (hw) hw.totalGb = totalMemoryGb(hw);
  const entry = catalog.models.find((m) => m.id === values.model);
  const model = entry ? withNames(entry) : null;
  const opts = {
    reserve: Boolean(values.reserve),
    contextTokens: values.ctx != null ? Number(values.ctx) : A.defaultContextTokens,
  };
  const ready = Boolean(model && hw && (!hw.ramConfigurable || hw.ramGb != null));
  const fit = ready ? modelFit(model, hw, opts) : null;
  const artifact = model?.artifacts.find((a) => a.q === values.recipe);
  const chosen = ready && artifact ? placed(placeArtifact(model, artifact, hw, opts), hw) : null;
  return {
    values,
    detail,
    hw,
    model,
    family: catalog.families.find((f) => f.id === (values.family ?? entry?.family)) ?? null,
    opts,
    ready,
    fit,
    chosen,
    waysOut: ready && fit === 'none' ? waysOut(model, hw, opts, catalog.models) : null,
    contextLabel: catalog.contexts.find((x) => x.tokens === opts.contextTokens)?.label,
    otherHardware: catalog.hardware.filter((h) => h.id !== values.hw),
    assumptions: A,
    engine: catalog.engine,
  };
}

/** Named collections that slot options are built from ("options": { "from": … }). */
export const COLLECTIONS = {
  families: () => catalog.families,
  models: (c) =>
    catalog.models.map((m) => ({ ...withNames(m), fit: modelStatus(m, c.hw, c.opts) })),
  hardware: () => catalog.hardware,
  ram: () => catalog.ram,
  bitWidths: () =>
    [...new Set(catalog.models.flatMap((m) => m.artifacts.map((a) => a.bits)))]
      .filter((bits) => bits < A.fullPrecisionBits)
      .sort((a, b) => b - a)
      .map((bits) => ({ bits })),
  placements: (c) => {
    if (!c.model || !c.hw) return [];
    const tags = recipeTags(c.model, c.hw, c.opts);
    return c.model.artifacts.map((a) => ({
      ...placed(placeArtifact(c.model, a, c.hw, c.opts), c.hw),
      tag: tags.get(a.q) ?? null,
    }));
  },
  contexts: (c) =>
    catalog.contexts.map((x) => {
      if (!c.chosen) return x;
      const artifact = c.model.artifacts.find((a) => a.q === c.chosen.q);
      const p = placeArtifact(c.model, artifact, c.hw, { ...c.opts, contextTokens: x.tokens });
      return { ...placed(p, c.hw), ...x };
    }),
};
