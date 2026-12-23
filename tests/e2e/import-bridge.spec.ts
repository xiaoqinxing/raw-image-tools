import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const fixture = path.resolve('tests/fixtures/test-gradient.dng');

test('imports DNG transferred from opener via postMessage bridge', async ({ context, baseURL }) => {
  const origin = new URL(baseURL ?? 'http://127.0.0.1:5173').origin;
  const opener = await context.newPage();
  await opener.addInitScript(() => {
    const w = window as unknown as {
      __rawlabBridgeMsgs: Array<{ type?: string; filename?: string; bytes?: number }>;
      __bridgePopup?: Window | null;
    };
    w.__rawlabBridgeMsgs = [];
    window.addEventListener('message', (event) => {
      const data = event.data as { type?: string; filename?: string; bytes?: number; buffer?: ArrayBuffer } | null;
      if (!data || typeof data.type !== 'string') return;
      w.__rawlabBridgeMsgs.push({ type: data.type, filename: data.filename, bytes: data.bytes ?? data.buffer?.byteLength });
    });
  });
  await opener.goto('/');
  await opener.evaluate(() => {
    const w = window as unknown as { __bridgePopup?: Window | null };
    const btn = document.createElement('button');
    btn.id = 'open-rawlab-popup';
    btn.textContent = 'open popup';
    btn.style.position = 'fixed';
    btn.style.top = '4px';
    btn.style.left = '4px';
    btn.style.zIndex = '9999';
    btn.addEventListener('click', () => {
      w.__bridgePopup = window.open(`${location.origin}/`, '_blank');
    });
    document.body.appendChild(btn);
  });

  const popupPromise = context.waitForEvent('page');
  await opener.locator('#open-rawlab-popup').click();
  const popup = await popupPromise;
  await popup.waitForLoadState('domcontentloaded');

  await expect.poll(() => opener.evaluate(() => {
    const w = window as unknown as { __rawlabBridgeMsgs: Array<{ type?: string }> };
    return w.__rawlabBridgeMsgs.some((m) => m.type === 'rawlab:ready');
  }), { timeout: 20_000 }).toBe(true);

  const dngBase64 = fs.readFileSync(fixture).toString('base64');
  await opener.evaluate(({ targetOrigin, base64 }) => {
    const w = window as unknown as { __bridgePopup?: Window | null };
    if (!w.__bridgePopup) throw new Error('popup reference missing');
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const buffer = bytes.buffer;
    w.__bridgePopup.postMessage({
      type: 'rawlab:import',
      protocol: 'rawlab-import',
      version: 1,
      filename: 'bridge-test.dng',
      mime: 'image/x-adobe-dng',
      buffer,
    }, targetOrigin, [buffer]);
  }, { targetOrigin: origin, base64: dngBase64 });

  await expect.poll(() => opener.evaluate(() => {
    const w = window as unknown as { __rawlabBridgeMsgs: Array<{ type?: string; filename?: string; bytes?: number }> };
    const imported = w.__rawlabBridgeMsgs.find((m) => m.type === 'rawlab:imported');
    return imported ? { filename: imported.filename, bytes: imported.bytes } : null;
  }), { timeout: 30_000 }).toEqual({
    filename: 'bridge-test.dng',
    bytes: fs.readFileSync(fixture).byteLength,
  });

  const doc = await popup.waitForFunction(() => {
    const w = window as unknown as {
      __rawlab?: {
        useStore: {
          getState: () => {
            activeId: string;
            docs: Record<string, {
              kind?: string;
              meta: { geometry: { active: { w: number; h: number } } };
            }>;
          };
        };
      };
    };
    const s = w.__rawlab?.useStore.getState();
    if (!s || !s.activeId || !s.docs[s.activeId]) return null;
    const d = s.docs[s.activeId];
    return { kind: d.kind, width: d.meta.geometry.active.w, height: d.meta.geometry.active.h };
  }, { timeout: 30_000 }).then((handle) => handle.jsonValue());
  expect(doc).toEqual({ kind: 'dng', width: 256, height: 192 });

  await opener.evaluate(({ targetOrigin, base64 }) => {
    const w = window as unknown as { __bridgePopup?: Window | null };
    if (!w.__bridgePopup) throw new Error('popup reference missing');
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const buffer = bytes.buffer;
    w.__bridgePopup.postMessage({
      type: 'rawlab:import',
      protocol: 'rawlab-import',
      version: 1,
      filename: 'bridge-test-2.dng',
      mime: 'image/x-adobe-dng',
      buffer,
    }, targetOrigin, [buffer]);
  }, { targetOrigin: origin, base64: dngBase64 });

  await expect.poll(() => opener.evaluate(() => {
    const w = window as unknown as { __rawlabBridgeMsgs: Array<{ type?: string; filename?: string }> };
    return w.__rawlabBridgeMsgs.filter((m) => m.type === 'rawlab:imported').map((m) => m.filename);
  }), { timeout: 30_000 }).toEqual(['bridge-test.dng', 'bridge-test-2.dng']);

  const multi = await popup.waitForFunction(() => {
    const w = window as unknown as {
      __rawlab?: {
        useStore: {
          getState: () => {
            activeId: string;
            order: string[];
            docs: Record<string, { fileName?: string }>;
          };
        };
      };
    };
    const s = w.__rawlab?.useStore.getState();
    if (!s || s.order.length !== 2 || !s.activeId) return null;
    return { count: s.order.length, active: s.docs[s.activeId]?.fileName };
  }, { timeout: 30_000 }).then((handle) => handle.jsonValue());
  expect(multi).toEqual({ count: 2, active: 'bridge-test-2.dng' });
  expect(context.pages()).toHaveLength(2);
});
