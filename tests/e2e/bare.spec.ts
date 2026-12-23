import { test, expect } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
import { PNG } from 'pngjs';

const fixture = path.resolve('tests/fixtures/test-flat.raw');

test.setTimeout(120_000);

test('bare RAW import level defaults follow the selected bit depth', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '导入图像' }).first().click();
  await page.getByRole('button', { name: '裸 RAW 二进制' }).click();

  const bitDepth = page.getByLabel('位宽');
  await bitDepth.selectOption('10');
  await expect(page.getByLabel('black DN')).toHaveValue('64');
  await expect(page.getByLabel('white DN')).toHaveValue('1023');

  await bitDepth.selectOption('12');
  await expect(page.getByLabel('black DN')).toHaveValue('256');
  await expect(page.getByLabel('white DN')).toHaveValue('4095');

  await bitDepth.selectOption('14');
  await expect(page.getByLabel('black DN')).toHaveValue('1024');
  await expect(page.getByLabel('white DN')).toHaveValue('16383');
});

test('imports a bare Y-channel RAW as monochrome', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '导入图像' }).first().click();
  await page.getByRole('button', { name: '裸 RAW 二进制' }).click();
  await page.setInputFiles('.modal input[type=file]', fixture);
  await page.getByLabel('存储宽').fill('64');
  await page.getByLabel('存储高').fill('48');
  await page.getByLabel('CFA / 通道').selectOption('Y');
  await page.getByLabel('white DN (Y)').fill('4095');
  await page.locator('.modal').getByRole('button', { name: '导入', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__rawlab.useStore.getState().order.length), { timeout: 60_000 }).toBe(1);
  const cfa = await page.evaluate(() => {
    const s = window.__rawlab.useStore.getState();
    return s.docs[s.activeId!].meta.cfa;
  });
  expect(cfa.pattern).toBe('Y');
  expect(cfa.sites).toEqual(['Y', 'Y', 'Y', 'Y']);
  const demosaicBypass = await page.evaluate(() => {
    const s = window.__rawlab.useStore.getState();
    return s.docs[s.activeId!].params.demosaic.bypass;
  });
  expect(demosaicBypass).toBe(true);
  await expect(page.locator('.stage-row').filter({ hasText: '去马赛克' }).locator('.badge')).toHaveText('BYP');
  await expect(page.locator('.stage-row').filter({ hasText: 'Gamma' }).locator('.badge')).toHaveText('ON');
  await page.locator('.analysis-collapse').click();
  await page.locator('.analysis-controls select').selectOption('levels');
  await expect(page.getByTestId('histogram-stats')).toContainText('单色输入', { timeout: 30_000 });
  await expect(page.getByText('64×48 · Y · 12bit').first()).toBeVisible();

  // The demosaic stage is bypassed, but the Y plane must still expand into a
  // neutral RGB output through the remaining display stages.
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: '导出', exact: true }).first().click();
  await page.getByRole('button', { name: '8-bit sRGB（默认）' }).click();
  await page.getByRole('button', { name: '导出', exact: true }).last().click();
  const png = PNG.sync.read(fs.readFileSync(await (await downloadPromise).path()!));
  expect(png.width).toBe(64);
  expect(png.height).toBe(48);
  for (let i = 0; i < png.data.length; i += 4) {
    expect(png.data[i]).toBe(png.data[i + 1]);
    expect(png.data[i + 1]).toBe(png.data[i + 2]);
  }
});

test('imports a bare RAW and reports bad configuration', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '导入图像' }).first().click();
  await page.getByRole('button', { name: '裸 RAW 二进制' }).click();
  await page.setInputFiles('.modal input[type=file]', fixture);
  await page.getByLabel('存储宽').fill('64');
  await page.getByLabel('存储高').fill('48');
  await page.getByLabel('white DN').fill('4095');
  await page.locator('.modal').getByRole('button', { name: '导入', exact: true }).click();
  // The first WebGL2 session in a cold CI browser can spend a while compiling
  // SwiftShader shaders. Wait for the document itself rather than the file
  // label in the dialog, then allow extra time for the histogram.
  await expect.poll(() => page.evaluate(() => window.__rawlab.useStore.getState().order.length), { timeout: 60_000 }).toBe(1);
  await page.locator('.analysis-collapse').click();
  await expect(page.getByText(/1024 bins/).first()).toBeVisible({ timeout: 30_000 });

  // Bad header offset: error should be explicit and the dialog should remain.
  await page.getByRole('button', { name: '导入图像' }).first().click();
  await page.getByRole('button', { name: '裸 RAW 二进制' }).click();
  await page.setInputFiles('.modal input[type=file]', fixture);
  await page.getByLabel('存储宽').fill('64');
  await page.getByLabel('存储高').fill('48');
  await page.getByLabel('white DN').fill('4095');
  await page.getByLabel('header offset (B)').fill('999999');
  await page.locator('.modal').getByRole('button', { name: '导入', exact: true }).click();
  await expect(page.locator('.modal').getByText(/文件长度不足/)).toBeVisible({ timeout: 20_000 });
});

test('CFA false color aligns with sampled GRBG pixels', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '导入图像' }).first().click();
  await page.getByRole('button', { name: '裸 RAW 二进制' }).click();
  const width = 256;
  const height = 192;
  const buffer = Buffer.alloc(width * height * 2);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = 1200 + (((x * 3 + y * 5) % 4) * 700);
      buffer.writeUInt16LE(v, (y * width + x) * 2);
    }
  }
  await page.setInputFiles('.modal input[type=file]', {
    name: 'grbg-pattern.raw',
    mimeType: 'application/octet-stream',
    buffer,
  });
  await page.getByLabel('存储宽').fill(String(width));
  await page.getByLabel('存储高').fill(String(height));
  await page.getByLabel('CFA / 通道').selectOption('GRBG');
  await page.locator('.modal').getByRole('button', { name: '导入', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__rawlab.useStore.getState().order.length), { timeout: 60_000 }).toBe(1);

  const info = await page.evaluate(() => {
    const s = window.__rawlab.useStore.getState();
    const doc = s.docs[s.activeId!];
    s.setSelectedStage('levels');
    const fit = Math.min(s.viewport.width / doc.meta.geometry.active.w, s.viewport.height / doc.meta.geometry.active.h) * 0.96;
    const panX = doc.meta.geometry.active.w / 2;
    const panY = doc.meta.geometry.active.h / 2;
    s.setView(doc.id, { zoom: 16 / fit, panX, panY });
    const before = doc.generation;
    window.__rawlab.renderActive();
    return {
      id: doc.id as string,
      before: before as number,
      viewportWidth: s.viewport.width as number,
      viewportHeight: s.viewport.height as number,
      scale: 16,
      panX,
      panY,
    };
  });
  await expect.poll(() => page.evaluate(({ id, before }) => {
    const s = window.__rawlab.useStore.getState();
    const d = s.docs[id];
    return !!d && d.generation > before && d.stage === 'levels' && d.domain === 'raw-cfa';
  }, { id: info.id, before: info.before }), { timeout: 60_000 }).toBe(true);

  const canvas = page.locator('.canvas-host canvas').first();
  const box = await canvas.boundingBox();
  expect(box).toBeTruthy();
  const png = PNG.sync.read(await canvas.screenshot());
  const scaleX = png.width / box!.width;
  const scaleY = png.height / box!.height;
  const sampleCss = (cssX: number, cssY: number): [number, number, number] => {
    const x = Math.max(0, Math.min(png.width - 1, Math.floor(cssX * scaleX)));
    const y = Math.max(0, Math.min(png.height - 1, Math.floor(cssY * scaleY)));
    const i = (y * png.width + x) * 4;
    return [png.data[i], png.data[i + 1], png.data[i + 2]];
  };
  const classify = ([r, g, b]: [number, number, number]) => {
    if (r > g * 1.4 && r > b * 1.4) return 'R';
    if (g > r * 1.4 && g > b * 1.4) return 'G';
    if (b > r * 1.4 && b > g * 1.4) return 'B';
    return '?';
  };
  const cells: Array<{ x: number; y: number; channel: 'R' | 'G' | 'B' }> = [
    { x: 128, y: 96, channel: 'G' },
    { x: 129, y: 96, channel: 'R' },
    { x: 128, y: 97, channel: 'B' },
    { x: 129, y: 97, channel: 'G' },
  ];
  for (const cell of cells) {
    const cssX = info.viewportWidth / 2 + (cell.x + 0.5 - info.panX) * info.scale;
    const cssY = info.viewportHeight / 2 + (cell.y + 0.5 - info.panY) * info.scale;
    const samples = [[0, 0], [-5, -5], [5, -5], [-5, 5], [5, 5]]
      .map(([dx, dy]) => sampleCss(cssX + dx, cssY + dy));
    for (const sample of samples) expect(classify(sample)).toBe(cell.channel);
    for (const sample of samples) expect(sample).toEqual(samples[0]);
  }
});
