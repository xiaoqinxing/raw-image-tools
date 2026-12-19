import type { BitDepth, Vec4 } from '../types';

export const SUPPORTED_BIT_DEPTHS: BitDepth[] = [8, 10, 12, 14, 16];

/** Clamp arbitrary metadata bit depths to the values the pipeline supports. */
export function normalizeBitDepth(value: number | undefined): BitDepth {
  return value === 8 || value === 10 || value === 12 || value === 14 || value === 16 ? value : 16;
}

/**
 * Default black/white levels for a sensor bit depth.
 *
 * White is the largest DN the container can represent. Black follows the
 * common sensor convention of 1/16 of full scale: 10-bit -> 64,
 * 12-bit -> 256, 14-bit -> 1024, 16-bit -> 4096.
 */
export function defaultLevelsForBitDepth(bitDepth: number): { black: Vec4; white: Vec4 } {
  const bits = normalizeBitDepth(bitDepth);
  const white = 2 ** bits - 1;
  const black = 2 ** Math.max(0, bits - 4);
  return {
    black: [black, black, black, black],
    white: [white, white, white, white],
  };
}

/**
 * Digital gain that restores full scale after black-level subtraction.
 *
 * Levels outputs `(d - black) / white`, so sensor white ends at
 * `(white - black) / white < 1`. A digital gain of `white / (white - black)`
 * maps saturated samples back to 1. Without it the green channel can stay
 * below 1 while WB-amplified red/blue clip, which turns clipped highlights
 * pink. When per-CFA levels differ, use the largest factor so every channel
 * reaches full scale.
 */
export function blackLevelCompensationGain(black: Vec4, white: Vec4): number {
  let gain = 1;
  let found = false;
  for (let i = 0; i < 4; i++) {
    const w = white[i];
    const b = black[i];
    const span = w - b;
    if (!Number.isFinite(w) || !Number.isFinite(b) || !(w > 0) || !(span > 1e-9)) continue;
    const factor = w / span;
    if (!Number.isFinite(factor) || factor <= 0) continue;
    gain = found ? Math.max(gain, factor) : factor;
    found = true;
  }
  return Math.max(0, Math.min(8, gain));
}
