import { describe, expect, it } from 'vitest';
import { decodeBareRaw } from '../../src/core/raw/bare';
import { cfaAt } from '../../src/core/raw/cfa';
import { previewFactor, resourceFactor, scaleRaw } from '../../src/core/raw/scale';

function makeRaw(width: number, height: number, values: number[]) {
  const buffer = new ArrayBuffer(width * height * 2);
  const view = new DataView(buffer);
  values.forEach((v, i) => view.setUint16(i * 2, v, true));
  return decodeBareRaw(buffer, {
    width,
    height,
    cfa: 'GRBG',
    bitDepth: 16,
    packing: { kind: 'unpacked', container: 'u16', endian: 'le', alignment: 'right' },
    headerOffset: 0,
    rowStride: 0,
    black: 0,
    white: 65535,
  });
}

describe('RAW preview scaling', () => {
  it('keeps even factors and only scales when the edge limit requires it', () => {
    expect(previewFactor(1920, 1080, 2048)).toBe(1);
    expect(previewFactor(2560, 1600, 2048)).toBe(2);
    expect(previewFactor(6000, 4000, 2048)).toBe(4);
    expect(resourceFactor(6000, 4000, 32_000_000, 8192)).toBe(1);
  });

  it('preserves the GRBG 2x2 phase and same-channel sample for factor 2', () => {
    const width = 8;
    const height = 8;
    const values = Array.from({ length: width * height }, (_, i) => i + 1);
    const raw = makeRaw(width, height, values);
    const out = scaleRaw(raw, 2);
    expect(out.geometry.active.w).toBe(4);
    expect(out.geometry.active.h).toBe(4);
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 2; x++) {
        const sx = 2 * x + (x & 1);
        const sy = 2 * y + (y & 1);
        expect(out.data[y * 4 + x]).toBe(values[sy * width + sx]);
        expect(cfaAt(out.cfa, x, y)).toBe(cfaAt(raw.cfa, sx, sy));
      }
    }
    expect(cfaAt(out.cfa, 1, 0)).toBe('R');
    expect(cfaAt(out.cfa, 0, 1)).toBe('B');
    expect(cfaAt(out.cfa, 1, 1)).toBe('G2');
  });

  it('averages only matching CFA sites for factor 4', () => {
    const width = 8;
    const height = 8;
    const values = Array.from({ length: width * height }, (_, i) => i + 1);
    const raw = makeRaw(width, height, values);
    const out = scaleRaw(raw, 4);
    expect(out.geometry.active.w).toBe(2);
    expect(out.geometry.active.h).toBe(2);
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 2; x++) {
        const ch = cfaAt(raw.cfa, x, y);
        let sum = 0;
        let count = 0;
        for (let dy = y & 1; dy < 4; dy += 2) {
          for (let dx = x & 1; dx < 4; dx += 2) {
            const sx = x * 4 + dx;
            const sy = y * 4 + dy;
            if (cfaAt(raw.cfa, sx, sy) !== ch) continue;
            sum += values[sy * width + sx];
            count++;
          }
        }
        expect(out.data[y * 2 + x]).toBe(Math.round(sum / count));
        expect(cfaAt(out.cfa, x, y)).toBe(cfaAt(raw.cfa, x * 4 + (x & 1), y * 4 + (y & 1)));
      }
    }
  });
});
