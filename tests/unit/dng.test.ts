import { describe, expect, it } from 'vitest';
import { makeTestDng } from '../fixtures/dng';
import { parseDngMetadata } from '../../src/core/raw/dng';
import { decodeDng } from '../../src/core/raw/libraw';

describe('DNG import', () => {
  it('parses DNG tags', () => {
    const dng = makeTestDng({ width: 32, height: 24, black: 128, white: 4095, asShotNeutral: [0.5, 1, 0.5] });
    const ab = dng.buffer.slice(dng.byteOffset, dng.byteOffset + dng.byteLength);
    const meta = parseDngMetadata(ab);
    expect(meta.width).toBe(32);
    expect(meta.height).toBe(24);
    expect(meta.cfaPattern).toBe('RGGB');
    expect(meta.black?.[0]).toBe(128);
    expect(meta.white?.[0]).toBe(4095);
    expect(meta.asShotNeutral?.[0]).toBeCloseTo(0.5, 5);
    expect(meta.active).toEqual({ x: 0, y: 0, w: 32, h: 24 });
  });

  it('parses ExposureTime, ISO and DNG 1.7 ImageSequenceInfo sequence metadata', () => {
    const dng = makeTestDng({
      width: 32,
      height: 24,
      exposureTimeUs: 1000,
      iso: 200,
      sequence: { sequenceId: 'camera-console.s1.f2', index: 2, count: 2, final: true },
    });
    const ab = dng.buffer.slice(dng.byteOffset, dng.byteOffset + dng.byteLength);
    const meta = parseDngMetadata(ab);
    expect(meta.exposureTime).toBeCloseTo(0.001, 7);
    expect(meta.iso).toBe(200);
    expect(meta.sequence).toEqual({
      sequenceId: 'camera-console.s1.f2',
      index: 2,
      count: 2,
      final: true,
      sequenceType: 'Exposure Bracket',
    });
  });

  it('parses ExposureTime and ISO from the Exif IFD of a standard DNG', () => {
    const dng = makeTestDng({
      width: 32,
      height: 24,
      exposureTimeUs: 4000,
      iso: 400,
      exifIfd: true,
      sequence: { sequenceId: 'camera-console.exif.f0', index: 1, count: 2, final: false },
    });
    const ab = dng.buffer.slice(dng.byteOffset, dng.byteOffset + dng.byteLength);
    const meta = parseDngMetadata(ab);
    expect(meta.exposureTime).toBeCloseTo(0.004, 7);
    expect(meta.iso).toBe(400);
    expect(meta.sequence).toEqual({
      sequenceId: 'camera-console.exif.f0',
      index: 1,
      count: 2,
      final: false,
      sequenceType: 'Exposure Bracket',
    });
  });

  it('detects a uniform DNG CFA as Y-channel input', () => {
    const dng = makeTestDng({ width: 32, height: 24, cfa: 'Y', black: 64, white: 4095 });
    const ab = dng.buffer.slice(dng.byteOffset, dng.byteOffset + dng.byteLength);
    const meta = parseDngMetadata(ab);
    expect(meta.cfaPattern).toBe('Y');
    expect(meta.black?.[1]).toBe(64);
    expect(meta.white?.[3]).toBe(4095);
  });

  it('decodes pixels and metadata through LibRaw', async () => {
    const dng = makeTestDng({ width: 32, height: 24, black: 128, white: 4095 });
    const ab = dng.buffer.slice(dng.byteOffset, dng.byteOffset + dng.byteLength);
    const raw = await decodeDng(ab, { fileName: 'synthetic.dng', fileSize: dng.length, sha256: 'test' });
    expect(raw.geometry.storedWidth).toBe(32);
    expect(raw.geometry.storedHeight).toBe(24);
    expect(raw.data.length).toBe(32 * 24);
    expect(raw.levels.black[0]).toBe(128);
    expect(raw.levels.white[0]).toBe(4095);
    expect(raw.cfa.sites).toEqual(['R', 'G1', 'G2', 'B']);
    expect(raw.data[0]).toBeGreaterThan(0);
  });

  it('exposes capture metadata and sequence info on decoded DNG', async () => {
    const dng = makeTestDng({
      width: 32,
      height: 24,
      exposureTimeUs: 4000,
      iso: 100,
      sequence: { sequenceId: 'camera-console.s1.f0', index: 1, count: 2, final: false },
    });
    const ab = dng.buffer.slice(dng.byteOffset, dng.byteOffset + dng.byteLength);
    const raw = await decodeDng(ab, { fileName: 'long.dng', fileSize: dng.length, sha256: 'long' });
    expect(raw.capture?.exposureTimeUs).toBe(4000);
    expect(raw.capture?.iso).toBe(100);
    expect(raw.capture?.sequence?.sequenceId).toBe('camera-console.s1.f0');
    expect(raw.capture?.sequence?.index).toBe(1);
    expect(raw.capture?.sequence?.count).toBe(2);
  });

  it('decodes a mono DNG as a Y-channel layout without WB', async () => {
    const dng = makeTestDng({ width: 32, height: 24, cfa: 'Y', black: 64, white: 4095 });
    const ab = dng.buffer.slice(dng.byteOffset, dng.byteOffset + dng.byteLength);
    const raw = await decodeDng(ab, { fileName: 'mono.dng', fileSize: dng.length, sha256: 'test' });
    expect(raw.cfa.pattern).toBe('Y');
    expect(raw.cfa.sites).toEqual(['Y', 'Y', 'Y', 'Y']);
    expect(raw.cfa.siteChannels).toEqual([0, 0, 0, 0]);
    expect(raw.wb.asShot).toBeNull();
  });
});
