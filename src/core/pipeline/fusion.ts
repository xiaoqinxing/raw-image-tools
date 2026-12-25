import type { FusionParams } from '../types';
import { DEFAULT_FUSION_PARAMS, FUSION_LIMITS, FUSION_SHORT_CLIP_THRESHOLD } from './params';

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

/** GLSL-compatible smoothstep. */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x < edge0 ? 0 : 1;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export interface FusedCfaSample {
  /** Fused linear CFA value in the long-frame exposure domain (may exceed 1). */
  value: number;
  /** True when both frames are saturated at this site. */
  allClipped: boolean;
  /** Weight of the long frame in the deterministic blend. */
  longWeight: number;
}

/**
 * CPU reference for the RAW CFA exposure-ratio fusion shader.
 *
 * `longNorm` and `shortNorm` are each frame's sensor-normalized value
 * `(dn - black) / (white - black)`, so the sensor ceiling is 1.0 regardless of
 * black level. The short frame is scaled by the long/short exposure ratio into
 * the long frame's linear domain. The long frame is preferred while it is below
 * the saturation threshold; near clipping the weight blends smoothly to the
 * short frame so highlight detail is recovered without a seam. Short-frame
 * saturation is always judged against the fixed sensor ceiling, never against
 * the user-tunable long-frame clipThreshold.
 */
export function fuseWdrCfaSample(
  longNorm: number,
  shortNorm: number,
  params: Pick<FusionParams, 'ratio' | 'clipThreshold' | 'transitionWidth'>,
  clampNegative = true,
): FusedCfaSample {
  let l = longNorm;
  let s = shortNorm;
  if (clampNegative) {
    l = Math.max(0, l);
    s = Math.max(0, s);
  }
  const ratio = Math.max(FUSION_LIMITS.ratio.min, Math.min(FUSION_LIMITS.ratio.max, Number.isFinite(params.ratio) ? params.ratio : DEFAULT_FUSION_PARAMS.ratio));
  const threshold = Math.max(FUSION_LIMITS.clipThreshold.min, Math.min(FUSION_LIMITS.clipThreshold.max, params.clipThreshold));
  const width = Math.max(FUSION_LIMITS.transitionWidth.min, Math.min(FUSION_LIMITS.transitionWidth.max, params.transitionWidth));
  const edge0 = Math.max(0, threshold - width);
  const longWeight = 1 - smoothstep(edge0, threshold, l);
  const allClipped = l >= threshold && s >= FUSION_SHORT_CLIP_THRESHOLD;
  let value = l * longWeight + s * ratio * (1 - longWeight);
  if (allClipped) value = 1;
  return { value, allClipped, longWeight };
}
