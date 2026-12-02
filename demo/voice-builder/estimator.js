// Formula estimator ("pyai-formula", confidence: estimated). See DATA_SOURCES.md §5.
// Memory = artifact file size + KV cache + engine overhead. A weights-only size can prove a miss,
// never a fit, so every fit here is an estimate. Speed is an upper bound from memory bandwidth.
// Parameters come from catalog.json "assumptions". fit: 'gpu' | 'unified' | 'offload' | 'none'
import catalog from './catalog.json' with { type: 'json' };

const A = catalog.assumptions;
const RANK = { gpu: 2, unified: 2, offload: 1, none: 0 };

export const capacityGb = (hw) => (hw.memory === 'unified' ? hw.unifiedGb : hw.vramGb);
export const totalMemoryGb = (hw) =>
  hw.memory === 'unified' ? hw.unifiedGb : hw.vramGb + (hw.ramGb ?? 0);
/** Share of unified memory the GPU may use: per machine when documented, else the assumption. */
export const gpuShare = (hw) => hw.gpuShare ?? A.unifiedGpuShare;

export function kvCacheGb(model, contextTokens) {
  if (!model.kv) return 0;
  const { layers, kvHeads, headDim } = model.kv;
  return (2 * layers * kvHeads * headDim * A.kvBytesPerElement * contextTokens) / 1e9;
}

/**
 * Upper-bound generation speed (tokens per second): every generated token reads the active
 * weights once, from GPU memory or, for the offloaded share, from system RAM. Real speeds are
 * lower (KV-cache reads at long context, compute limits); `decodeEfficiency` is an assumption.
 */
export function decodeTokensPerSecond(model, p, hw) {
  const total = model.paramsB;
  const bandwidth = hw.gpuBandwidthGBs;
  if (p.fit === 'none' || !total || !bandwidth) return null;
  const activeGb = p.artifact.gb * ((model.activeParamsB ?? total) / total);
  const ramShare = p.ramGb > 0 ? Math.min(1, p.ramGb / p.totalGb) : 0;
  if (ramShare && !A.systemRamBandwidthGBs) return null;
  const seconds =
    (activeGb * (1 - ramShare)) / bandwidth +
    (ramShare ? (activeGb * ramShare) / A.systemRamBandwidthGBs : 0);
  return (A.decodeEfficiency ?? 1) / seconds;
}

/** Where one artifact would live on a machine. */
export function placeArtifact(model, artifact, hw, { reserve, contextTokens }) {
  const reserveGb = reserve ? A.reserveGb : 0;
  const kvGb = kvCacheGb(model, contextTokens);
  const totalGb = artifact.gb + kvGb + A.engineOverheadGb;
  let p;
  if (hw.memory === 'unified') {
    const poolGb = hw.unifiedGb * gpuShare(hw) - reserveGb;
    p = {
      artifact,
      kvGb,
      totalGb,
      poolGb,
      gpuGb: Math.min(totalGb, poolGb),
      ramGb: 0,
      fit: totalGb <= poolGb ? 'unified' : 'none',
    };
  } else {
    const poolGb = hw.vramGb - reserveGb;
    if (totalGb <= poolGb)
      p = { artifact, kvGb, totalGb, poolGb, gpuGb: totalGb, ramGb: 0, fit: 'gpu' };
    else {
      const spillGb = totalGb - poolGb;
      const ramFreeGb = hw.ramGb ? hw.ramGb - A.osRamGb : 0;
      p = {
        artifact,
        kvGb,
        totalGb,
        poolGb,
        gpuGb: poolGb,
        ramGb: spillGb,
        fit: spillGb <= ramFreeGb ? 'offload' : 'none',
      };
    }
  }
  return { ...p, tps: decodeTokensPerSecond(model, p, hw) };
}

/** Placements of every artifact, largest file first. */
export function placements(model, hw, opts) {
  return [...model.artifacts]
    .sort((a, b) => b.gb - a.gb)
    .map((artifact) => placeArtifact(model, artifact, hw, opts));
}

/** Best placement any usable artifact of the model achieves. */
export function modelFit(model, hw, opts, usable = () => true) {
  const ps = placements(model, hw, opts).filter(usable);
  if (!ps.length) return 'none';
  return ps.reduce((a, b) => (RANK[b.fit] > RANK[a.fit] ? b : a)).fit;
}

/**
 * Tags for up to three distinct recommendations among usable placements (largest first).
 * best: largest that fits. headroom: smallest that fits. fastest: highest estimated speed among
 * the rest, else the smallest remaining one without RAM offload.
 */
export function recipeTags(model, hw, opts, usable = () => true) {
  const fits = placements(model, hw, opts).filter((p) => p.fit !== 'none' && usable(p));
  const tags = new Map();
  if (!fits.length) return tags;
  const best = fits[0];
  const headroom = fits[fits.length - 1];
  const rest = fits.filter((p) => p !== best && p !== headroom);
  const fastest = rest.some((p) => p.tps)
    ? rest.reduce((a, b) => ((b.tps ?? 0) > (a.tps ?? 0) ? b : a))
    : rest.filter((p) => p.fit !== 'offload').at(-1);
  tags.set(best.artifact, 'best');
  if (fastest) tags.set(fastest.artifact, 'fastest');
  if (headroom !== best) tags.set(headroom.artifact, 'headroom');
  return tags;
}

/** Lower bounds for running a model that does not fit (weights only). */
export function waysOut(model, hw, opts, models, usable = () => true) {
  const smallestGb = Math.min(...model.artifacts.map((a) => a.gb));
  const fourBit = model.artifacts.filter((a) => a.bits === 4).sort((a, b) => b.gb - a.gb)[0];
  // Suggest the newest model that fits, preferring the same family.
  const alternatives = models
    .filter((m) => m !== model)
    .sort(
      (a, b) =>
        Number(b.family === model.family) - Number(a.family === model.family) ||
        String(b.created).localeCompare(String(a.created)),
    );
  return {
    smallestGb,
    capacityGb: totalMemoryGb(hw),
    alternative:
      alternatives.find((m) => modelFit(m, hw, opts, (p) => usable(m, p)) !== 'none') ?? null,
    scaleOutGpus: Math.ceil(smallestGb / A.scaleOutGpu.gb),
    scaleOutGpuName: A.scaleOutGpu.name,
    ramServerGb: 2 ** Math.ceil(Math.log2(smallestGb)),
    rackGpus: fourBit ? Math.ceil(fourBit.gb / A.rackGpu.gb) : null,
    rackGpuName: A.rackGpu.name,
  };
}
