import { describe, expect, it } from 'vitest';
import { applyCcmStage, applyLevelsFlatWb } from '../../src/core/pipeline/cpu';
import { createDefaultParams } from '../../src/core/pipeline/params';
import { mul3Vec } from '../../src/core/color/matrices';
import { cfaChannelAt, makeCfaLayout } from '../../src/core/raw/cfa';
import type { Mat3, RawImage } from '../../src/core/types';

function makeRaw(value: number): RawImage {
  const width = 4;
  const height = 4;
  return {
    id: 'test-raw',
    fileName: 'test.raw',
    fileSize: 0,
    sha256: 'test',
    kind: 'bare',
    geometry: {
      storedWidth: width,
      storedHeight: height,
      rowStrideBytes: width * 2,
      active: { x: 0, y: 0, w: width, h: height },
      bitDepth: 12,
      packing: { kind: 'unpacked', container: 'u16', endian: 'le', alignment: 'right' },
    },
    cfa: makeCfaLayout('RGGB'),
    data: new Uint16Array(width * height).fill(value),
    levels: { black: [256, 256, 256, 256], white: [4095, 4095, 4095, 4095], source: 'user' },
    wb: { asShot: null, source: 'none' },
    color: null,
    orientation: 1,
    decoder: { name: 'test', version: '0' },
    diagnostics: {
      requiredBytes: 0,
      actualBytes: 0,
      bytesDelta: 0,
      perChannel: [],
      cfaConsistency: 1,
      warnings: [],
      suggestions: [],
    },
    createdAt: 0,
  };
}

describe('levels and digital gain reference pipeline', () => {
  it('default digital gain restores saturated RAW samples to 1 after black-level subtraction', () => {
    const raw = makeRaw(4095);
    const p = createDefaultParams(raw);
    expect(p.digitalGain.bypass).toBe(false);
    expect(p.digitalGain.global).toBeCloseTo(4095 / 3839, 12);

    const plane = applyLevelsFlatWb(raw, p);
    for (const v of plane.data) expect(v).toBeCloseTo(1, 6);

    // Without the compensation, highlights stay below 1 and can turn pink
    // after WB/CCM/gamma clipping.
    const uncompensated = structuredClone(p);
    uncompensated.digitalGain.global = 1;
    const planeUncompensated = applyLevelsFlatWb(raw, uncompensated);
    for (const v of planeUncompensated.data) {
      expect(v).toBeCloseTo((4095 - 256) / 4095, 6);
      expect(v).toBeLessThan(1);
    }
  });

  it('keeps clipped highlights above 1 in every channel after WB so they do not turn pink', () => {
    const raw = makeRaw(4095);
    const p = createDefaultParams(raw);
    p.wb.multipliers = [1.8, 1, 1, 1.5];

    const channels = (params: typeof p) => {
      const plane = applyLevelsFlatWb(raw, params);
      const max = [0, 0, 0, 0];
      for (let y = 0; y < plane.height; y++) {
        for (let x = 0; x < plane.width; x++) {
          const ch = cfaChannelAt(raw.cfa, x, y);
          max[ch] = Math.max(max[ch], plane.data[y * plane.width + x]);
        }
      }
      return max;
    };

    const compensated = channels(p);
    expect(compensated[0]).toBeCloseTo(1.8, 6);
    expect(compensated[1]).toBeCloseTo(1, 6);
    expect(compensated[2]).toBeCloseTo(1, 6);
    expect(compensated[3]).toBeCloseTo(1.5, 6);

    // Missing compensation leaves green < 1 while red/blue clip to 1 after WB,
    // producing a pink highlight.
    const uncompensatedParams = structuredClone(p);
    uncompensatedParams.digitalGain.global = 1;
    const uncompensated = channels(uncompensatedParams);
    expect(uncompensated[0]).toBeGreaterThan(1);
    expect(uncompensated[1]).toBeCloseTo((4095 - 256) / 4095, 6);
    expect(uncompensated[1]).toBeLessThan(1);
    expect(uncompensated[3]).toBeGreaterThan(1);
  });

  it('clamps WB-amplified clipped camera RGB before the CCM so highlights stay neutral', () => {
    // Row sums are 1, with negative off-diagonals like a camera profile.
    const ccm: Mat3 = [
      1.6, -0.5, -0.1,
      -0.4, 1.8, -0.4,
      -0.1, -0.7, 1.8,
    ];
    // A sensor-clipped pixel after levels/digital gain is [1, 1, 1]; WB pushes
    // R and B above 1 while green stays 1 (AsShotNeutral ~ [0.705, 1, 0.394]).
    const wbCamera: [number, number, number] = [1 / 0.705234, 1, 1 / 0.394453];
    const unclamped = mul3Vec(ccm, wbCamera);
    expect(unclamped[0]).toBeGreaterThan(1);
    expect(unclamped[1]).toBeLessThan(0.5);
    expect(unclamped[2]).toBeGreaterThan(1);

    const neutral = applyCcmStage(ccm, wbCamera);
    expect(neutral[0]).toBeCloseTo(1, 12);
    expect(neutral[1]).toBeCloseTo(1, 12);
    expect(neutral[2]).toBeCloseTo(1, 12);
  });
});
