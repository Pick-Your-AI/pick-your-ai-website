// Formula estimator ("pyai-formula", confidence: estimated). See DATA_SOURCES.md §5.
// Memory = artifact file size + KV cache + engine overhead. A weights-only size can prove a miss,
// never a fit, so every fit here is labelled an estimate.
import { ASSUMPTIONS as A, MODELS } from './data.js';

export function kvCacheGb(model, contextTokens) {
  if (!model.kv) return 0;
  const { layers, kvHeads, headDim } = model.kv;
  return (2 * layers * kvHeads * headDim * A.kvBytesPerElement * contextTokens) / 1e9;
}

/** Where one artifact would live on a machine. fit: 'gpu' | 'unified' | 'offload' | 'none'. */
export function placeArtifact(model, artifact, hw, { reserve, contextTokens }) {
  const reserveGb = reserve ? A.reserveGb : 0;
  const kvGb = kvCacheGb(model, contextTokens);
  const totalGb = artifact.gb + kvGb + A.engineOverheadGb;
  if (hw.kind === 'mac') {
    const poolGb = hw.unifiedGb * A.macGpuShare - reserveGb;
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

const RANK = { gpu: 2, unified: 2, offload: 1, none: 0 };

/** Best placement any artifact of the model achieves, plus the smallest file for "doesn't fit" messages. */
export function modelFit(model, hw, opts) {
  const all = placements(model, hw, opts);
  const best = all.reduce((a, b) => (RANK[b.fit] > RANK[a.fit] ? b : a));
  const smallestGb = Math.min(...model.artifacts.map((a) => a.gb));
  return { fit: best.fit, smallestGb };
}

export function machineCapacityGb(hw) {
  return hw.kind === 'mac' ? hw.unifiedGb : hw.vramGb + (hw.ramGb ?? 0);
}

/**
 * Up to three distinct recipes. Artifacts are ordered by size, largest first.
 * Best quality: largest that fits. Most headroom: smallest that fits.
 * Fastest: smallest remaining one that needs no RAM offload (fewer bytes read per token).
 */
export function recipes(model, hw, opts) {
  const fits = placements(model, hw, opts).filter((p) => p.fit !== 'none');
  if (!fits.length) return [];
  const best = fits[0];
  const headroom = fits[fits.length - 1];
  const fastest = fits.filter((p) => p.fit !== 'offload' && p !== best && p !== headroom).at(-1);
  const out = [{ kind: 'best', placement: best }];
  if (fastest) out.push({ kind: 'fastest', placement: fastest });
  if (headroom !== best) out.push({ kind: 'headroom', placement: headroom });
  return out;
}

export function speedWord(fit) {
  if (fit === 'gpu') return 'fast';
  if (fit === 'unified') return 'good (unified memory)';
  if (fit === 'offload') return 'slower (RAM offload)';
  return 'n/a';
}

/** Lower bounds for running a model that does not fit (weights only). */
export function waysOut(model, hw, opts) {
  const smallestGb = Math.min(...model.artifacts.map((a) => a.gb));
  const fourBit =
    model.artifacts.find((a) => a.q === 'NVFP4') ??
    model.artifacts.filter((a) => a.bits === 4).sort((a, b) => a.gb - b.gb)[0];
  const alternative = MODELS.filter((m) => m !== model).find(
    (m) => modelFit(m, hw, opts).fit !== 'none',
  );
  return {
    smallestGb,
    capacityGb: machineCapacityGb(hw),
    alternative,
    gpus5090: Math.ceil(smallestGb / 32),
    ramServerGb: 2 ** Math.ceil(Math.log2(smallestGb)),
    rackGpus: fourBit ? Math.ceil(fourBit.gb / A.rackGpuGb) : null,
  };
}
