import { describe, expect, it } from 'vitest';
import { analyzeRaw } from '../../src/core/raw/validate';
import { makeCfaLayout } from '../../src/core/raw/cfa';
import type { RawGeometry, RawLevels } from '../../src/core/types';

describe('RAW diagnostics sampling', () => {
  it('keeps all four CFA sites on >8 MP images', () => {
    // 4096 * 2048 = 8,388,608 pixels, just above the 8 MP sampling threshold.
    const width = 4096;
    const height = 2048;
    const data = new Uint16Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const site = (y & 1) * 2 + (x & 1);
        data[y * width + x] = [100, 250, 250, 400][site];
      }
    }
    const geometry: RawGeometry = {
      storedWidth: width,
      storedHeight: height,
      rowStrideBytes: width * 2,
      active: { x: 0, y: 0, w: width, h: height },
      bitDepth: 12,
      packing: { kind: 'unpacked', container: 'u16', endian: 'le', alignment: 'right' },
    };
    const levels: RawLevels = {
      black: [0, 0, 0, 0],
      white: [4095, 4095, 4095, 4095],
      source: 'dng',
    };
    const diagnostics = analyzeRaw(
      data,
      geometry,
      makeCfaLayout('BGGR'),
      levels,
      data.byteLength,
      { rowBytes: width * 2, headerOffset: 0, rowStride: width * 2 },
    );
    const byChannel = Object.fromEntries(diagnostics.perChannel.map((c) => [c.channel, c]));
    // BGGR sites: [B=100, G2=250, G1=250, R=400].
    expect(byChannel.B.min).toBe(100);
    expect(byChannel.B.max).toBe(100);
    expect(byChannel.G2.min).toBe(250);
    expect(byChannel.G2.max).toBe(250);
    expect(byChannel.G1.min).toBe(250);
    expect(byChannel.G1.max).toBe(250);
    expect(byChannel.R.min).toBe(400);
    expect(byChannel.R.max).toBe(400);
    expect(diagnostics.warnings.some((w) => w.message.includes('G1/G2'))).toBe(false);
  });
});
