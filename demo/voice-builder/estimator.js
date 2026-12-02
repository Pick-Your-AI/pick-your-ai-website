// Formula estimator ("pyai-formula", confidence: estimated). See DATA_SOURCES.md §5.
// Memory = artifact file size + KV cache + engine overhead. A weights-only size can prove a miss,
// never a fit, so every fit here is an estimate. Parameters come from catalog.json "assumptions".
// fit: 'gpu' | 'unified' | 'offload' | 'none'
import catalog from './catalog.json' with { type: 'json' };

const A = catalog.assumptions;
const RANK = { gpu: 2, unified: 2, offload: 1, none: 0 };

export const capacityGb = (hw) => (hw.memory === 'unified' ? hw.unifiedGb : hw.vramGb);
export const totalMemoryGb = (hw) =>
  hw.memory === 'unified' ? hw.unifiedGb : hw.vramGb + (hw.ramGb ?? 0);

export function kvCacheGb(model, contextTokens) {
  if (!model.kv) return 0;
  const { layers, kvHeads, headDim } = model.kv;
  return (2 * layers * kvHeads * headDim * A.kvBytesPerElement * contextTokens) / 1e9;
}

/** Where one artifact would live on a machine. */
export function placeArtifact(model, artifact, hw, { reserve, contextTokens }) {
  const reserveGb = reserve ? A.reserveGb : 0;
  const kvGb = kvCacheGb(model, contextTokens);
  const totalGb = artifact.gb + kvGb + A.engineOverheadGb;
  if (hw.memory === 'unified') {
    const poolGb = hw.unifiedGb * A.unifiedGpuShare - reserveGb;
    return {
      artifact,
      kvGb,
      totalGb,
      poolGb,
      gpuGb: Math.min(totalGb, poolGb),
      ramGb: 0,
      fit: totalGb <= poolGb ? 'unified' : 'none',
    };
  }
  const poolGb = hw.vramGb - reserveGb;
  if (totalGb <= poolGb)
    return { artifact, kvGb, totalGb, poolGb, gpuGb: totalGb, ramGb: 0, fit: 'gpu' };
  const spillGb = totalGb - poolGb;
  const ramFreeGb = hw.ramGb ? hw.ramGb - A.osRamGb : 0;
  return {
    artifact,
    kvGb,
    totalGb,
    poolGb,
    gpuGb: poolGb,
    ramGb: spillGb,
    fit: spillGb <= ramFreeGb ? 'offload' : 'none',
  };
}

export function placements(model, hw, opts) {
  return model.artifacts.map((artifact) => placeArtifact(model, artifact, hw, opts));
}

/** Best placement any artifact of the model achieves. */
export function modelFit(model, hw, opts) {
  return placements(model, hw, opts).reduce((a, b) => (RANK[b.fit] > RANK[a.fit] ? b : a)).fit;
}

/**
 * Tags for up to three distinct recommendations. Artifacts are ordered by size, largest first.
 * best: largest that fits. headroom: smallest that fits. fastest: smallest remaining one that needs
 * no RAM offload (fewer bytes read per token).
 */
export function recipeTags(model, hw, opts) {
  const fits = placements(model, hw, opts).filter((p) => p.fit !== 'none');
  const tags = new Map();
  if (!fits.length) return tags;
  const best = fits[0];
  const headroom = fits[fits.length - 1];
  const fastest = fits.filter((p) => p.fit !== 'offload' && p !== best && p !== headroom).at(-1);
  tags.set(best.artifact.q, 'best');
  if (fastest) tags.set(fastest.artifact.q, 'fastest');
  if (headroom !== best) tags.set(headroom.artifact.q, 'headroom');
  return tags;
}

/** Lower bounds for running a model that does not fit (weights only). */
export function waysOut(model, hw, opts, models) {
  const smallestGb = Math.min(...model.artifacts.map((a) => a.gb));
  const fourBit = model.artifacts.filter((a) => a.bits === 4).sort((a, b) => b.gb - a.gb)[0];
  return {
    smallestGb,
    capacityGb: totalMemoryGb(hw),
    alternative:
      models.filter((m) => m !== model).find((m) => modelFit(m, hw, opts) !== 'none') ?? null,
    scaleOutGpus: Math.ceil(smallestGb / A.scaleOutGpu.gb),
    scaleOutGpuName: A.scaleOutGpu.name,
    ramServerGb: 2 ** Math.ceil(Math.log2(smallestGb)),
    rackGpus: fourBit ? Math.ceil(fourBit.gb / A.rackGpu.gb) : null,
    rackGpuName: A.rackGpu.name,
  };
}
