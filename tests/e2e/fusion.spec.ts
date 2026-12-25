import { test, expect } from '@playwright/test';
import { makeTestDng } from '../fixtures/dng';
import { D65_XY, D75_XY, XYZ_D65_TO_SRGB, bradfordAdaptation, mul3 } from '../../src/core/color/matrices';

// Synthetic DNGs use CalibrationIlluminant1=21 (D75); this matrix makes the
// derived CCM an exact identity after white balance.
const IDENTITY_CCM_COLOR_MATRIX = mul3(XYZ_D65_TO_SRGB, bradfordAdaptation(D75_XY, D65_XY));

function makeWdrPair(): { long: Buffer; short: Buffer } {
  const width = 64;
  const height = 48;
  const common = {
    width,
    height,
    black: 0,
    white: 4095,
    colorMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    asShotNeutral: [1, 1, 1] as [number, number, number],
  };
  const value = (exposureScale: number) => (x: number) => {
    const sceneInLongDomain = x < width / 2 ? 0.25 : 2.0;
    return Math.round(Math.min(1, sceneInLongDomain * exposureScale) * 4095);
  };
  const sequenceBase = { sequenceId: 'camera-console.wdr.f0', count: 2, sequenceType: 'Exposure Bracket' };
  return {
    long: makeTestDng({
      ...common,
      exposureTimeUs: 4000,
      sequence: { ...sequenceBase, index: 1, final: false },
      value: value(1),
    }),
    short: makeTestDng({
      ...common,
      exposureTimeUs: 1000,
      sequence: { ...sequenceBase, index: 2, final: true },
      value: value(0.25),
    }),
  };
}

type BridgeMessage = { type?: string; filename?: string };

test('auto-groups WDR long/short DNG and renders RAW CFA fusion', async ({ context, baseURL }) => {
  const origin = new URL(baseURL ?? 'http://127.0.0.1:5173').origin;
  const pair = makeWdrPair();
  const longBase64 = pair.long.toString('base64');
  const shortBase64 = pair.short.toString('base64');

  const opener = await context.newPage();
  await opener.addInitScript(() => {
    const w = window as unknown as {
      __bridgeMsgs: BridgeMessage[];
      __bridgePopup?: Window | null;
    };
    w.__bridgeMsgs = [];
    window.addEventListener('message', (event) => {
      const data = event.data as BridgeMessage | null;
      if (data && typeof data.type === 'string') {
        w.__bridgeMsgs.push({ type: data.type, filename: data.filename });
      }
    });
  });
  await opener.goto('/');
  await opener.evaluate(() => {
    const w = window as unknown as { __bridgePopup?: Window | null };
    const btn = document.createElement('button');
    btn.id = 'open-rawlab';
    btn.textContent = 'open';
    btn.addEventListener('click', () => {
      w.__bridgePopup = window.open(`${location.origin}/`, '_blank');
    });
    document.body.appendChild(btn);
  });
  const popupPromise = context.waitForEvent('page');
  await opener.locator('#open-rawlab').click();
  const popup = await popupPromise;
  await popup.waitForLoadState('domcontentloaded');

  await expect.poll(() => opener.evaluate(() => {
    const w = window as unknown as { __bridgeMsgs: BridgeMessage[] };
    return w.__bridgeMsgs.some((m) => m.type === 'rawlab:ready');
  }), { timeout: 20_000 }).toBe(true);

  const send = async (filename: string, base64: string) => {
    await opener.evaluate(({ targetOrigin, filename, base64 }) => {
      const w = window as unknown as { __bridgePopup?: Window | null };
      if (!w.__bridgePopup) throw new Error('popup missing');
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const buffer = bytes.buffer;
      w.__bridgePopup.postMessage({
        type: 'rawlab:import',
        protocol: 'rawlab-import',
        version: 1,
        filename,
        mime: 'image/x-adobe-dng',
        buffer,
      }, targetOrigin, [buffer]);
    }, { targetOrigin: origin, filename, base64 });
    await expect.poll(() => opener.evaluate((name) => {
      const w = window as unknown as { __bridgeMsgs: BridgeMessage[] };
      return w.__bridgeMsgs.some((m) => m.type === 'rawlab:imported' && m.filename === name);
    }, filename), { timeout: 30_000 }).toBe(true);
  };

  // First frame is imported as a normal single frame; the sibling upgrades it
  // to one fused document with the long frame as the reference.
  await send('wdr-long.dng', longBase64);
  await expect.poll(() => popup.evaluate(() => {
    const s = window.__rawlab!.useStore.getState();
    return s.order.length;
  }), { timeout: 30_000 }).toBe(1);
  await send('wdr-short.dng', shortBase64);

  const grouped = await popup.waitForFunction(() => {
    const s = window.__rawlab!.useStore.getState();
    const d = s.activeId ? s.docs[s.activeId] : null;
    if (!d?.fusion) return null;
    return {
      count: s.order.length,
      fileName: d.fileName,
      ratio: d.fusion.ratio,
      long: d.fusion.long.exposureTimeUs,
      short: d.fusion.short.exposureTimeUs,
      shortName: d.fusion.short.fileName,
      mode: d.params.fusion.mode,
      paramRatio: d.params.fusion.ratio,
    };
  }, { timeout: 30_000 }).then((h) => h.jsonValue());
  expect(grouped).toEqual({
    count: 1,
    fileName: 'wdr-long.dng',
    ratio: 4,
    long: 4000,
    short: 1000,
    shortName: 'wdr-short.dng',
    mode: 'fused',
    paramRatio: 4,
  });

  await expect(popup.getByTestId('fusion-panel')).toBeVisible({ timeout: 20_000 });
  await expect(popup.getByText('多帧曝光融合（RAW CFA）').first()).toBeVisible();

  await popup.getByTestId('fusion-panel').getByRole('button', { name: '短帧原始', exact: true }).click();
  await expect.poll(() => popup.evaluate(() => {
    const s = window.__rawlab!.useStore.getState();
    const d = s.activeId ? s.docs[s.activeId] : null;
    return d?.params.fusion.mode;
  })).toBe('short');
  await expect(popup.getByTestId('fusion-panel')).toContainText('正在查看原始短帧基线');
  await popup.getByTestId('fusion-panel').getByRole('button', { name: '融合结果', exact: true }).click();
  await expect.poll(() => popup.evaluate(() => {
    const s = window.__rawlab!.useStore.getState();
    const d = s.activeId ? s.docs[s.activeId] : null;
    return d?.params.fusion.mode;
  })).toBe('fused');

  const readFusedLevels = async (
    mode: 'fused' | 'long' | 'short',
    patch: { transitionWidth?: number } = {},
  ) => {
    return popup.evaluate(async ({ targetMode, patch }) => {
      const s = window.__rawlab!.useStore.getState();
      const id = s.activeId!;
      const params = structuredClone(s.docs[id].params);
      params.fusion.mode = targetMode;
      params.fusion.exposureEv = 0;
      params.fusion.highlightRolloff = 1;
      if (patch.transitionWidth !== undefined) params.fusion.transitionWidth = patch.transitionWidth;
      s.setParams(id, params);
      s.setSelectedStage('levels');
      s.setAnalysisStage('levels');
      s.setSource(id, 'preview');
      window.__rawlab!.renderActive();
      await new Promise<void>((resolve) => {
        const started = performance.now();
        const tick = () => {
          const cur = window.__rawlab!.useStore.getState().docs[id];
          if (cur && cur.stage === 'levels' && cur.stats && performance.now() - started > 120) resolve();
          else if (performance.now() - started > 10_000) resolve();
          else window.setTimeout(tick, 50);
        };
        tick();
      });
      const session = window.__rawlab!.getSession(id);
      if (!session) throw new Error('session missing');
      const left = await session.readStage('preview', 'levels', { x: 16, y: 24, w: 1, h: 1 });
      const right = await session.readStage('preview', 'levels', { x: 48, y: 24, w: 1, h: 1 });
      return {
        left: left.data[0],
        right: right.data[0],
      };
    }, { targetMode: mode, patch });
  };

  const fused = await readFusedLevels('fused');
  expect(fused.left).toBeCloseTo(0.25, 2);
  expect(fused.right).toBeCloseTo(2, 2);

  const hardCut = await readFusedLevels('fused', { transitionWidth: 0 });
  expect(hardCut.left).toBeCloseTo(0.25, 2);
  expect(hardCut.right).toBeCloseTo(2, 2);

  const baseline = await readFusedLevels('long');
  expect(baseline.left).toBeCloseTo(0.25, 2);
  expect(baseline.right).toBeCloseTo(1, 2);

  // Short baseline shows the raw short frame under the same pipeline params,
  // without multiplying by the exposure ratio.
  const shortBaseline = await readFusedLevels('short');
  expect(shortBaseline.left).toBeCloseTo(0.0625, 3);
  expect(shortBaseline.right).toBeCloseTo(0.5, 2);

  // Restore fused mode and verify the panel reports the longer exposure ratio.
  await popup.evaluate(() => {
    const s = window.__rawlab!.useStore.getState();
    const id = s.activeId!;
    const params = structuredClone(s.docs[id].params);
    params.fusion.mode = 'fused';
    params.fusion.transitionWidth = 0.04;
    s.setParams(id, params);
    window.__rawlab!.renderActive();
  });
  await expect(popup.getByTestId('fusion-panel')).toContainText('4.000×');

  const exported = await popup.evaluate(async () => {
    const s = window.__rawlab!.useStore.getState();
    const d = s.docs[s.activeId!];
    const session = window.__rawlab!.getSession(d.id);
    if (!session) throw new Error('session missing');
    const out = await session.exportPng(d.params, 8, null, 'sharpen');
    return { width: out.width, height: out.height, bytes: out.data.length, scaled: out.scaled };
  });
  expect(exported).toEqual({ width: 64, height: 48, bytes: expect.any(Number), scaled: false });
  expect(exported.bytes).toBeGreaterThan(100);
});

test('project save/relink preserves a WDR fusion group', async ({ page }) => {
  const pair = makeWdrPair();
  await page.goto('/');
  await page.evaluate(async ({ longBase64, shortBase64 }) => {
    const decode = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    await window.__rawlab.importDng(new File([decode(longBase64)], 'wdr-long.dng', { type: 'image/x-adobe-dng' }));
    await window.__rawlab.importDng(new File([decode(shortBase64)], 'wdr-short.dng', { type: 'image/x-adobe-dng' }));
    const s = window.__rawlab.useStore.getState();
    const id = s.activeId!;
    const params = structuredClone(s.docs[id].params);
    params.fusion.exposureEv = -0.5;
    s.setParams(id, params);
  }, { longBase64: pair.long.toString('base64'), shortBase64: pair.short.toString('base64') });
  const info = await page.waitForFunction(() => {
    const s = window.__rawlab.useStore.getState();
    const d = s.activeId ? s.docs[s.activeId] : null;
    return d?.fusion ? { id: d.id, ratio: d.fusion.ratio, shortName: d.fusion.short.fileName } : null;
  }, { timeout: 30_000 }).then((h) => h.jsonValue());
  if (!info) throw new Error('WDR fusion group was not created');
  expect(info).toEqual({ id: info.id, ratio: 4, shortName: 'wdr-short.dng' });

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '工程', exact: true }).click();
  await page.getByRole('button', { name: '保存工程 JSON' }).click();
  const projectPath = await (await downloadPromise).path();
  const project = JSON.parse((await import('node:fs')).readFileSync(projectPath!, 'utf8'));
  expect(project.images[0].fusion).toMatchObject({ ratio: 4, short: { fileName: 'wdr-short.dng' } });

  await page.reload();
  await page.getByRole('button', { name: '工程', exact: true }).click();
  await page.locator('input[accept*="rawlab"]').setInputFiles(projectPath!);
  await expect(page.getByText('重新关联 RAW 文件', { exact: true })).toBeVisible();
  await page.locator(`input[data-relink-main="${info.id}"]`).setInputFiles({
    name: 'wdr-long.dng', mimeType: 'image/x-adobe-dng', buffer: pair.long,
  });
  await page.locator(`input[data-relink-fusion="${info.id}"]`).setInputFiles({
    name: 'wdr-short.dng', mimeType: 'image/x-adobe-dng', buffer: pair.short,
  });
  await page.getByRole('button', { name: '关联长/短帧' }).click();
  await expect(page.getByText('已关联').first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: '完成恢复' }).click();
  await expect(page.getByTestId('fusion-panel')).toBeVisible({ timeout: 20_000 });

  const restored = await page.evaluate(() => {
    const s = window.__rawlab.useStore.getState();
    const d = s.docs[s.activeId!];
    return {
      fusionRatio: d.fusion?.ratio,
      shortName: d.fusion?.short.fileName,
      ev: d.params.fusion.exposureEv,
    };
  });
  expect(restored).toEqual({ fusionRatio: 4, shortName: 'wdr-short.dng', ev: -0.5 });
});

test('attaching the short frame first still creates a long-first fusion group', async ({ page }) => {
  const pair = makeWdrPair();
  await page.goto('/');
  const result = await page.evaluate(async ({ longBase64, shortBase64 }) => {
    const decode = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    await window.__rawlab.importDng(new File([decode(shortBase64)], 'wdr-short.dng'));
    {
      const before = window.__rawlab.useStore.getState();
      const id = before.activeId!;
      before.setSnapshots(id, [{
        id: 'pre-fusion',
        name: '快照 1',
        createdAt: new Date().toISOString(),
        params: structuredClone(before.docs[id].params),
      }]);
    }
    await window.__rawlab.importDng(new File([decode(longBase64)], 'wdr-long.dng'));
    const s = window.__rawlab.useStore.getState();
    const d = s.docs[s.activeId!];
    return {
      order: s.order.length,
      fileName: d.fileName,
      metaFileName: d.meta.fileName,
      fusion: d.fusion,
      ratio: d.params.fusion.ratio,
      mode: d.params.fusion.mode,
    };
  }, { longBase64: pair.long.toString('base64'), shortBase64: pair.short.toString('base64') });
  expect(result.order).toBe(1);
  expect(result.fileName).toBe('wdr-long.dng');
  expect(result.metaFileName).toBe('wdr-long.dng');
  expect(result.fusion).toMatchObject({
    ratio: 4,
    long: { fileName: 'wdr-long.dng' },
    short: { fileName: 'wdr-short.dng' },
  });
  expect(result.ratio).toBe(4);
  expect(result.mode).toBe('fused');

  // Applying a snapshot created before the group existed must keep the
  // document-bound exposure ratio instead of resetting it to 1x.
  await page.getByRole('button', { name: '快照 1' }).click();
  const appliedRatio = await page.evaluate(() => {
    const s = window.__rawlab.useStore.getState();
    return s.docs[s.activeId!].params.fusion.ratio;
  });
  expect(appliedRatio).toBe(4);
});

test('partially clipped highlight cells clamp uniformly at the sensor ceiling', async ({ page }) => {
  const width = 32;
  const height = 24;
  const common = {
    width,
    height,
    black: 0,
    white: 4095,
    colorMatrix: IDENTITY_CCM_COLOR_MATRIX,
    asShotNeutral: [1, 1, 1] as [number, number, number],
  };
  const longSeq = { sequenceId: 'camera-console.partial.f0', count: 2, sequenceType: 'Exposure Bracket' };
  // Long is saturated everywhere. Short is saturated only at R sites; G/B
  // sites are still recoverable (x4 -> 2.0). The whole 2x2 cell must clamp
  // uniformly instead of leaving a per-site checkerboard or magenta cast.
  const isRedSite = (x: number, y: number) => (x & 1) === 0 && (y & 1) === 0;
  const make = (longFrame: boolean) => makeTestDng({
    ...common,
    exposureTimeUs: longFrame ? 4000 : 1000,
    sequence: { ...longSeq, index: longFrame ? 1 : 2, final: !longFrame },
    value: (x, y) => {
      if (longFrame) return 4095;
      return isRedSite(x, y) ? Math.round(0.99 * 4095) : Math.round(0.5 * 4095);
    },
  });
  const long = make(true);
  const short = make(false);
  await page.goto('/');
  const result = await page.evaluate(async ({ longBase64, shortBase64 }) => {
    const decode = (b: string) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
    await window.__rawlab.importDng(new File([decode(longBase64)], 'partial-long.dng'));
    await window.__rawlab.importDng(new File([decode(shortBase64)], 'partial-short.dng'));
    const s = window.__rawlab.useStore.getState();
    const id = s.activeId!;
    const session = window.__rawlab.getSession(id);
    if (!session) throw new Error('session missing');
    s.setSelectedStage('ccm');
    s.setAnalysisStage('ccm');
    s.setSource(id, 'preview');
    window.__rawlab.renderActive();
    await new Promise<void>((resolve) => {
      const started = performance.now();
      const tick = () => {
        const cur = window.__rawlab.useStore.getState().docs[id];
        if (cur && cur.stage === 'ccm' && cur.stats && performance.now() - started > 150) resolve();
        else if (performance.now() - started > 10_000) resolve();
        else window.setTimeout(tick, 50);
      };
      tick();
    });
    const pixels = [];
    for (const [x, y] of [[16, 12], [17, 12], [16, 13], [17, 13]]) {
      const px = await session.readStage('preview', 'ccm', { x, y, w: 1, h: 1 });
      pixels.push(Array.from(px.data.slice(0, 3)));
    }
    return { fused: !!s.docs[id].fusion, pixels };
  }, { longBase64: long.toString('base64'), shortBase64: short.toString('base64') });
  expect(result.fused).toBe(true);
  for (const [r, g, b] of result.pixels) {
    expect(r).toBeCloseTo(1, 2);
    expect(g).toBeCloseTo(1, 2);
    expect(b).toBeCloseTo(1, 2);
  }
});

test('lowering the fusion threshold keeps overexposed highlights neutral', async ({ page }) => {
  const width = 32;
  const height = 24;
  const black = 256;
  const white = 4095;
  const span = white - black;
  const common = {
    width,
    height,
    black,
    white,
    colorMatrix: IDENTITY_CCM_COLOR_MATRIX,
    // Raw G is the most sensitive channel, so G clips first in the short frame.
    asShotNeutral: [0.4, 1, 0.4] as [number, number, number],
  };
  const sequenceBase = { sequenceId: 'camera-console.threshold.f0', count: 2, sequenceType: 'Exposure Bracket' };
  // Left: long is clipped, short G is at 0.75 (below saturation) and must
  // recover 3.0x. Right: short G is clipped and the cell must clamp to white
  // instead of mixing a capped G with HDR R/B.
  const shortLevel = (x: number, ch: number) => {
    const scene = x < width / 2 ? 3.0 : 4.2;
    const neutral = ch === 0 || ch === 3 ? 0.4 : 1;
    return Math.min(1, (scene / 4) * neutral);
  };
  const long = makeTestDng({
    ...common,
    exposureTimeUs: 4000,
    sequence: { ...sequenceBase, index: 1, final: false },
    value: () => white,
  });
  const short = makeTestDng({
    ...common,
    exposureTimeUs: 1000,
    sequence: { ...sequenceBase, index: 2, final: true },
    value: (x, _y, ch) => black + Math.round(shortLevel(x, ch) * span),
  });
  await page.goto('/');
  const result = await page.evaluate(async ({ longBase64, shortBase64 }) => {
    const decode = (b: string) => Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
    await window.__rawlab.importDng(new File([decode(longBase64)], 'threshold-long.dng'));
    await window.__rawlab.importDng(new File([decode(shortBase64)], 'threshold-short.dng'));
    const s = window.__rawlab.useStore.getState();
    const id = s.activeId!;
    const session = window.__rawlab.getSession(id);
    if (!session) throw new Error('session missing');
    s.setSelectedStage('ccm');
    s.setAnalysisStage('ccm');
    s.setSource(id, 'preview');
    const readAt = async (threshold: number) => {
      const state = window.__rawlab.useStore.getState();
      const params = structuredClone(state.docs[id].params);
      params.fusion.clipThreshold = threshold;
      params.fusion.transitionWidth = 0;
      state.setParams(id, params);
      window.__rawlab.renderActive();
      await new Promise<void>((resolve) => {
        const started = performance.now();
        const tick = () => {
          const cur = window.__rawlab.useStore.getState().docs[id];
          if (cur && cur.stage === 'ccm' && cur.stats && performance.now() - started > 150) resolve();
          else if (performance.now() - started > 10_000) resolve();
          else window.setTimeout(tick, 50);
        };
        tick();
      });
      const left = await session.readStage('preview', 'ccm', { x: 8, y: 12, w: 1, h: 1 });
      const right = await session.readStage('preview', 'ccm', { x: 24, y: 12, w: 1, h: 1 });
      return {
        left: Array.from(left.data.slice(0, 3)) as number[],
        right: Array.from(right.data.slice(0, 3)) as number[],
      };
    };
    const lowered = await readAt(0.5);
    const standard = await readAt(0.95);
    return {
      fused: !!window.__rawlab.useStore.getState().docs[id].fusion,
      lowered,
      standard,
    };
  }, { longBase64: long.toString('base64'), shortBase64: short.toString('base64') });
  expect(result.fused).toBe(true);
  for (const { left, right } of [result.lowered, result.standard]) {
    const [lr, lg, lb] = left;
    expect(lr).toBeGreaterThan(2.5);
    expect(lg).toBeGreaterThan(2.5);
    expect(lb).toBeGreaterThan(2.5);
    expect(Math.max(lr, lg, lb) / Math.min(lr, lg, lb)).toBeLessThan(1.08);
    for (const channel of right) {
      expect(channel).toBeGreaterThan(0.8);
      expect(channel).toBeLessThan(1.3);
    }
    expect(Math.max(...right) - Math.min(...right)).toBeLessThan(0.15);
  }
});

test('incompatible exposure pair falls back to separate single-frame docs with a toast', async ({ page }) => {
  const width = 64;
  const height = 48;
  const common = {
    width,
    height,
    black: 0,
    white: 4095,
    colorMatrix: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    asShotNeutral: [1, 1, 1] as [number, number, number],
  };
  const makeFrame = (
    sequenceId: string,
    index: number,
    final: boolean,
    exposureTimeUs: number,
    iso = 200,
    sequenceType = 'Exposure Bracket',
  ) => makeTestDng({
    ...common,
    exposureTimeUs,
    iso,
    sequence: { sequenceId, count: 2, index, final, sequenceType },
    value: () => 2048,
  });
  const pairs = {
    exposure: [
      makeFrame('camera-console.bad-exposure.f0', 1, false, 4000).toString('base64'),
      makeFrame('camera-console.bad-exposure.f0', 2, true, 4000).toString('base64'),
    ],
    type: [
      makeFrame('camera-console.bad-type.f0', 1, false, 4000, 200, 'Focus Stack').toString('base64'),
      makeFrame('camera-console.bad-type.f0', 2, true, 1000, 200, 'Focus Stack').toString('base64'),
    ],
    iso: [
      makeFrame('camera-console.bad-iso.f0', 1, false, 4000, 200).toString('base64'),
      makeFrame('camera-console.bad-iso.f0', 2, true, 1000, 800).toString('base64'),
    ],
    ratio: [
      makeFrame('camera-console.bad-ratio.f0', 1, false, 10100).toString('base64'),
      makeFrame('camera-console.bad-ratio.f0', 2, true, 100).toString('base64'),
    ],
  };
  await page.goto('/');
  const result = await page.evaluate(async ({ pairs }) => {
    const decode = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const importFile = async (name: string, b64: string) => {
      await window.__rawlab.importDng(new File([decode(b64)], name));
      return window.__rawlab.useStore.getState().toast;
    };
    const toasts: Record<string, string> = {};
    for (const [kind, [a, b]] of Object.entries(pairs)) {
      await importFile(`${kind}-a.dng`, a);
      toasts[kind] = await importFile(`${kind}-b.dng`, b);
    }
    const s = window.__rawlab.useStore.getState();
    return {
      order: s.order.length,
      fusionCount: s.order.filter((id: string) => !!s.docs[id].fusion).length,
      toasts,
    };
  }, { pairs });
  expect(result.order).toBe(8);
  expect(result.fusionCount).toBe(0);
  expect(result.toasts.exposure).toContain('未自动融合');
  expect(result.toasts.exposure).toContain('曝光时间相同');
  expect(result.toasts.type).toContain('仅支持 Exposure Bracket 曝光序列');
  expect(result.toasts.iso).toContain('ISO 不一致');
  expect(result.toasts.ratio).toContain('超过上限 64×');
});
