import { describe, expect, it } from 'vitest';
import { fuseWdrCfaSample } from '../../src/core/pipeline/fusion';

const base = { ratio: 4, clipThreshold: 0.95, transitionWidth: 0.04 };

describe('RAW CFA exposure-ratio fusion reference', () => {
  it('keeps the long frame where it is below the saturation knee', () => {
    const out = fuseWdrCfaSample(0.25, 0.0625, base);
    expect(out.value).toBeCloseTo(0.25, 9);
    expect(out.longWeight).toBe(1);
    expect(out.allClipped).toBe(false);
  });

  it('recovers clipped long-frame highlights from the short frame scaled by exposure ratio', () => {
    const out = fuseWdrCfaSample(1, 0.5, base);
    expect(out.longWeight).toBe(0);
    expect(out.value).toBeCloseTo(2, 9);
    expect(out.allClipped).toBe(false);
  });

  it('blends smoothly in the transition band and stays monotonic', () => {
    const values = [0.90, 0.91, 0.92, 0.93, 0.94, 0.95, 0.96].map((l) =>
      fuseWdrCfaSample(l, l / 4, base).value,
    );
    for (let i = 1; i < values.length; i++) {
      expect(values[i]).toBeGreaterThanOrEqual(values[i - 1] - 1e-9);
      expect(values[i] - values[i - 1]).toBeLessThan(0.05);
    }
    const mid = fuseWdrCfaSample(0.93, 0.93 / 4, base);
    expect(mid.longWeight).toBeGreaterThan(0);
    expect(mid.longWeight).toBeLessThan(1);
  });

  it('marks sites saturated in both frames and caps them at the reference ceiling', () => {
    const out = fuseWdrCfaSample(0.98, 0.99, { ...base, ratio: 1 });
    expect(out.allClipped).toBe(true);
    expect(out.value).toBe(1);
  });

  it('keeps the short frame unsaturated when the long-frame threshold is lowered', () => {
    const out = fuseWdrCfaSample(1, 0.6, { ...base, ratio: 4, clipThreshold: 0.5 });
    expect(out.allClipped).toBe(false);
    expect(out.value).toBeCloseTo(2.4, 9);
  });

  it('uses a fixed short-frame saturation threshold independent of clipThreshold', () => {
    const out = fuseWdrCfaSample(1, 0.96, { ...base, ratio: 4, clipThreshold: 0.5 });
    expect(out.allClipped).toBe(false);
    expect(out.value).toBeCloseTo(3.84, 9);
  });

  it('handles zero transition width without division by zero', () => {
    const below = fuseWdrCfaSample(0.949, 0.2, { ...base, transitionWidth: 0 });
    const above = fuseWdrCfaSample(0.951, 0.2, { ...base, transitionWidth: 0 });
    expect(below.longWeight).toBe(1);
    expect(above.longWeight).toBe(0);
  });

  it('matches the shader when negative values are not clamped', () => {
    const clamped = fuseWdrCfaSample(-0.01, 0.1, base, true);
    expect(clamped.value).toBe(0);
    const raw = fuseWdrCfaSample(-0.01, 0.1, base, false);
    expect(raw.value).toBeCloseTo(-0.01, 9);
    expect(raw.longWeight).toBe(1);
  });
});
