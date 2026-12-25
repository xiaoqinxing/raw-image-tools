import { describe, expect, it } from 'vitest';
import { STAGE_ORDER, bypassStage, createDefaultParams, digitalGainFor, effectiveCcm, effectiveCscTransform, fromPresetParams, migrateParams, paramsHash, stageIsActive, toPresetParams } from '../../src/core/pipeline/params';
import { IDENTITY3 } from '../../src/core/color/matrices';
import { createIdentityToneCurvePoints } from '../../src/core/color/tone-curve';
import { makeCfaLayout } from '../../src/core/raw/cfa';
import type { RawImage } from '../../src/core/types';

describe('pipeline params', () => {
  it('creates sane defaults without RAW metadata', () => {
    const p = createDefaultParams();
    expect(p.schemaVersion).toBe(4);
    expect(p.levels.black).toEqual([0, 0, 0, 0]);
    expect(p.levels.white).toEqual([65535, 65535, 65535, 65535]);
    expect(p.fusion).toEqual({
      mode: 'fused',
      ratio: 1,
      clipThreshold: 0.95,
      transitionWidth: 0.04,
      exposureEv: 0,
      highlightRolloff: 1,
    });
    expect(p.wb.multipliers).toEqual([1, 1, 1, 1]);
    expect(p.digitalGain.bypass).toBe(false);
    expect(p.digitalGain.global).toBe(1);
    expect(p.demosaic.algorithm).toBe('mhc');
    expect(p.ccm.source).toBe('identity');
    expect(p.csc.standard).toBe('bt709');
    expect(p.csc.saturation).toBe(100);
    expect(p.csc.contrast).toBe(100);
    expect(p.csc.hue).toBe(0);
    expect(p.csc.brightness).toBe(0);
    expect(p.toneCurve.bypass).toBe(true);
    expect(p.toneCurve.points).toEqual(createIdentityToneCurvePoints());
    expect(STAGE_ORDER.indexOf('toneCurve')).toBe(STAGE_ORDER.indexOf('gamma') + 1);
    expect(STAGE_ORDER.indexOf('toneCurve')).toBe(STAGE_ORDER.indexOf('csc') - 1);
  });

  it('enables black-level compensation through digital gain by default', () => {
    const raw = {
      cfa: makeCfaLayout('RGGB'),
      color: null,
      wb: { asShot: null, source: 'none' },
      geometry: { bitDepth: 12 },
      levels: { black: [256, 256, 256, 256], white: [4095, 4095, 4095, 4095] },
    } as unknown as RawImage;
    const p = createDefaultParams(raw);
    expect(p.digitalGain.bypass).toBe(false);
    expect(p.digitalGain.global).toBeCloseTo(4095 / 3839, 12);
    // levels maps white DN to (W - B) / W; the default digital gain restores 1.
    expect(((4095 - 256) / 4095) * digitalGainFor(p)).toBeCloseTo(1, 12);
  });

  it('applies global digital gain only when the stage is enabled', () => {
    const p = createDefaultParams();
    expect(digitalGainFor(p)).toBe(1);
    p.digitalGain.global = 2.5;
    expect(digitalGainFor(p)).toBe(2.5);
    p.digitalGain.bypass = true;
    expect(digitalGainFor(p)).toBe(1);
  });

  it('bypasses a stage immutably', () => {
    const p = createDefaultParams();
    const q = bypassStage(p, 'gamma');
    expect(q.gamma.bypass).toBe(true);
    expect(p.gamma.bypass).toBe(false);
  });

  it('marks downstream stages inactive when an upstream stage is bypassed', () => {
    const p = createDefaultParams();
    expect(stageIsActive(p, 'gamma', false)).toBe(true);
    expect(stageIsActive(p, 'csc', false)).toBe(true);
    expect(stageIsActive(p, 'digitalGain', false)).toBe(true); // enabled by default
    expect(stageIsActive(p, 'sharpen', false)).toBe(false); // sharpen is bypassed by default
    p.sharpen.bypass = false;
    expect(stageIsActive(p, 'sharpen', false)).toBe(true);
    p.digitalGain.bypass = true;
    expect(stageIsActive(p, 'digitalGain', false)).toBe(false);
    p.digitalGain.bypass = false;
    expect(stageIsActive(p, 'digitalGain', false)).toBe(true);
    p.gamma.bypass = true;
    expect(stageIsActive(p, 'sharpen', false)).toBe(false);
    expect(stageIsActive(p, 'csc', false)).toBe(false);
    expect(stageIsActive(p, 'toneCurve', false)).toBe(false);
    p.gamma.bypass = false;
    p.toneCurve.bypass = false;
    expect(stageIsActive(p, 'toneCurve', false)).toBe(true);
    p.demosaic.bypass = true;
    expect(stageIsActive(p, 'csc', false)).toBe(false);
    expect(stageIsActive(p, 'levels', false)).toBe(true);
    expect(stageIsActive(p, 'flat', false)).toBe(false);
  });

  it('uses a visible sharpen default and keeps gamma selected for display', () => {
    const p = createDefaultParams();
    expect(p.gamma.mode).toBe('srgb');
    expect(p.sharpen.amount).toBe(100);
    expect(p.sharpen.radius).toBeCloseTo(1.2, 5);
    expect(p.sharpen.bypass).toBe(true);
  });

  it('disables demosaic, WB and CCM by default for a Y-channel input', () => {
    const raw = {
      cfa: makeCfaLayout('Y'),
      color: { colorMatrix1: [2, 0, 0, 0, 2, 0, 0, 0, 2], tagSource: 'dng', warnings: [] },
      wb: { asShot: [2, 1, 1, 2], source: 'dng' },
      geometry: { bitDepth: 12 },
      levels: { black: [256, 256, 256, 256], white: [4095, 4095, 4095, 4095] },
    } as unknown as RawImage;
    const p = createDefaultParams(raw);
    expect(p.digitalGain.bypass).toBe(false);
    expect(p.digitalGain.global).toBeCloseTo(4095 / 3839, 12);
    expect(p.wb.bypass).toBe(true);
    expect(p.wb.multipliers).toEqual([1, 1, 1, 1]);
    expect(p.ccm.bypass).toBe(true);
    expect(p.ccm.source).toBe('identity');
    expect(p.demosaic.bypass).toBe(true);
    expect(effectiveCcm(p)).toEqual(IDENTITY3);
    // The demosaic stage is BYP, but a Y plane can still feed the RGB stages.
    expect(stageIsActive(p, 'gamma', false, true)).toBe(true);
    expect(stageIsActive(p, 'csc', false, true)).toBe(true);
    expect(stageIsActive(p, 'gamma', false, false)).toBe(false);
  });

  it('round-trips preset params while preserving file-bound fields', () => {
    const p = createDefaultParams();
    p.flat.flatId = 'flat-1';
    p.flat.bypass = false;
    p.output.crop = { x: 10, y: 20, w: 30, h: 40 };
    p.wb.multipliers = [1.2, 1, 1, 0.8];
    const preset = toPresetParams(p);
    expect(preset.flat).not.toHaveProperty('flatId');
    expect(preset.output).not.toHaveProperty('crop');
    expect(preset.wb.multipliers).toEqual([1.2, 1, 1, 0.8]);

    const current = createDefaultParams();
    current.flat.flatId = 'flat-current';
    current.output.crop = { x: 1, y: 2, w: 3, h: 4 };
    const merged = fromPresetParams(preset, current);
    expect(merged.flat.flatId).toBe('flat-current');
    expect(merged.output.crop).toEqual({ x: 1, y: 2, w: 3, h: 4 });
    expect(merged.wb.multipliers).toEqual([1.2, 1, 1, 0.8]);
    expect(merged.fusion.ratio).toBe(1);
  });

  it('sanitizes fusion parameters and keeps per-document ratio/mode when applying a preset', () => {
    const migrated = migrateParams({
      ...createDefaultParams(),
      schemaVersion: 3,
      fusion: { mode: 'long', ratio: 0, clipThreshold: 9, transitionWidth: -1, exposureEv: 99, highlightRolloff: 2 },
    });
    expect(migrated.fusion).toEqual({
      mode: 'long',
      ratio: 1,
      clipThreshold: 1,
      transitionWidth: 0,
      exposureEv: 8,
      highlightRolloff: 1,
    });
    const shortView = migrateParams({
      ...createDefaultParams(),
      fusion: { ...createDefaultParams().fusion, mode: 'short' },
    });
    expect(shortView.fusion.mode).toBe('short');
    const preset = toPresetParams({ ...createDefaultParams(), fusion: { ...createDefaultParams().fusion, clipThreshold: 0.9 } });
    const current = createDefaultParams();
    current.fusion.ratio = 8;
    current.fusion.mode = 'short';
    const merged = fromPresetParams(preset, current);
    expect(merged.fusion.ratio).toBe(8);
    expect(merged.fusion.mode).toBe('short');
    expect(merged.fusion.clipThreshold).toBe(0.9);
  });

  it('hashes params deterministically and effectively returns identity matrices', () => {
    const a = createDefaultParams();
    const b = createDefaultParams();
    expect(paramsHash(a)).toBe(paramsHash(b));
    b.wb.multipliers = [1.1, 1, 1, 0.9];
    expect(paramsHash(a)).not.toBe(paramsHash(b));
    expect(effectiveCcm(a)).toEqual(IDENTITY3);
    const neutral = effectiveCscTransform(a);
    expect(neutral.matrix).toEqual(IDENTITY3);
    expect(neutral.offset).toEqual([0, 0, 0]);
  });

  it('adds identity tone curves to older v3 params and sanitizes imported curves', () => {
    const old = createDefaultParams();
    delete (old as Partial<typeof old>).toneCurve;
    const migrated = migrateParams(old);
    expect(migrated.schemaVersion).toBe(4);
    expect(migrated.toneCurve.bypass).toBe(true);
    expect(migrated.toneCurve.points).toEqual(createIdentityToneCurvePoints());

    const withCurve = createDefaultParams();
    withCurve.toneCurve.bypass = false;
    withCurve.toneCurve.points.rgb = [
      { x: 1, y: 1 },
      { x: 0.5, y: 0.2 },
      { x: 0, y: 0 },
    ];
    const sanitized = migrateParams(withCurve);
    expect(sanitized.toneCurve.points.rgb).toEqual([
      { x: 0, y: 0 },
      { x: 0.5, y: 0.2 },
      { x: 1, y: 1 },
    ]);
  });

  it('migrates v2 levels-normalized params into the compensation digital gain', () => {
    const base = createDefaultParams();
    const old = {
      ...base,
      schemaVersion: 2,
      levels: { ...base.levels, black: [256, 256, 256, 256], white: [4095, 4095, 4095, 4095] },
      digitalGain: { bypass: true, global: 1 },
    };
    const migrated = migrateParams(old);
    expect(migrated.schemaVersion).toBe(4);
    expect(migrated.digitalGain.bypass).toBe(false);
    expect(migrated.digitalGain.global).toBeCloseTo(4095 / 3839, 12);

    const custom = migrateParams({ ...old, digitalGain: { bypass: false, global: 2 } });
    expect(custom.digitalGain.bypass).toBe(false);
    expect(custom.digitalGain.global).toBeCloseTo((2 * 4095) / 3839, 12);

    const bypassed = migrateParams({ ...old, digitalGain: { bypass: true, global: 5 } });
    expect(bypassed.digitalGain.bypass).toBe(false);
    expect(bypassed.digitalGain.global).toBeCloseTo(4095 / 3839, 12);
  });

  it('migrates v1 CSC + CCM into the v3 camera profile and keeps the total color transform', () => {
    const old = {
      ...createDefaultParams(),
      schemaVersion: 1,
      ccm: { bypass: false, source: 'manual', matrix: [0.9, 0.05, 0.02, 0.03, 0.95, 0.02, 0.01, 0.04, 0.95] },
      csc: { bypass: false, source: 'dng', matrix: [1.1, -0.1, 0.02, -0.05, 1.08, -0.03, 0.02, -0.06, 1.04], adaptation: 'bradford' },
    };
    const migrated = migrateParams(old);
    expect(migrated.schemaVersion).toBe(4);
    expect(migrated.ccm.source).toBe('manual');
    expect(migrated.digitalGain.bypass).toBe(false);
    expect(migrated.digitalGain.global).toBe(1);
    expect(migrated.csc.standard).toBe('bt709');
    const expected = [
      1.1 * 0.9 + -0.1 * 0.03 + 0.02 * 0.01,
      1.1 * 0.05 + -0.1 * 0.95 + 0.02 * 0.04,
      1.1 * 0.02 + -0.1 * 0.02 + 0.02 * 0.95,
      -0.05 * 0.9 + 1.08 * 0.03 + -0.03 * 0.01,
      -0.05 * 0.05 + 1.08 * 0.95 + -0.03 * 0.04,
      -0.05 * 0.02 + 1.08 * 0.02 + -0.03 * 0.95,
      0.02 * 0.9 + -0.06 * 0.03 + 1.04 * 0.01,
      0.02 * 0.05 + -0.06 * 0.95 + 1.04 * 0.04,
      0.02 * 0.02 + -0.06 * 0.02 + 1.04 * 0.95,
    ];
    for (let i = 0; i < 9; i++) expect(migrated.ccm.matrix[i]).toBeCloseTo(expected[i], 9);
  });
});
