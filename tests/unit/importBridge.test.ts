import { describe, expect, it, vi } from 'vitest';
import {
  installRawLabImportBridge,
  isRawLabImportMessage,
  RAWLAB_IMPORT_PROTOCOL,
  RAWLAB_IMPORT_VERSION,
} from '../../src/services/importBridge';

function makeFakeWindow() {
  const listeners = new Map<string, Set<(event: MessageEvent) => void>>();
  const posted: Array<{ payload: Record<string, unknown>; origin: string }> = [];
  const intervals: number[] = [];
  let nextTimer = 1;
  const opener = {
    postMessage: (payload: Record<string, unknown>, origin: string) => {
      posted.push({ payload, origin });
    },
  };
  const win = {
    opener,
    addEventListener: (type: string, handler: (event: MessageEvent) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(handler);
    },
    removeEventListener: (type: string, handler: (event: MessageEvent) => void) => {
      listeners.get(type)?.delete(handler);
    },
    setInterval: (handler: () => void, ms: number) => {
      void handler;
      void ms;
      const id = nextTimer++;
      intervals.push(id);
      return id;
    },
    clearInterval: (id: number) => {
      const idx = intervals.indexOf(id);
      if (idx >= 0) intervals.splice(idx, 1);
    },
    focus: vi.fn(),
  };
  const dispatch = (event: { source: unknown; origin: string; data: unknown }) => {
    for (const handler of listeners.get('message') ?? []) {
      handler(event as unknown as MessageEvent);
    }
  };
  return { win, opener, posted, dispatch, intervals };
}

describe('RAW Lab import bridge', () => {
  it('validates protocol and opener source', () => {
    const opener = {};
    const msg = {
      type: 'rawlab:import',
      protocol: RAWLAB_IMPORT_PROTOCOL,
      version: RAWLAB_IMPORT_VERSION,
      buffer: new ArrayBuffer(4),
    };
    expect(isRawLabImportMessage(opener, opener, msg)).toBe(true);
    expect(isRawLabImportMessage({}, opener, msg)).toBe(false);
    expect(isRawLabImportMessage(opener, opener, { ...msg, version: 2 })).toBe(false);
    expect(isRawLabImportMessage(opener, opener, { ...msg, type: 'rawlab:ready' })).toBe(false);
  });

  it('announces ready and imports transferred DNG from opener', async () => {
    const fake = makeFakeWindow();
    const importDng = vi.fn().mockResolvedValue(null);
    const setShowImport = vi.fn();
    const dispose = installRawLabImportBridge({
      win: fake.win as unknown as Window,
      importDng,
      setShowImport,
    });
    expect(fake.posted.some((p) => p.payload.type === 'rawlab:ready' && p.payload.protocol === RAWLAB_IMPORT_PROTOCOL)).toBe(true);
    expect(fake.intervals.length).toBeGreaterThan(0);

    const buffer = new ArrayBuffer(16);
    fake.dispatch({ source: {}, origin: 'https://console.example', data: {
      type: 'rawlab:import', protocol: RAWLAB_IMPORT_PROTOCOL, version: 1, buffer, filename: 'a.dng', mime: 'image/x-adobe-dng',
    } });
    expect(importDng).not.toHaveBeenCalled();

    fake.dispatch({ source: fake.opener, origin: 'https://console.example', data: {
      type: 'rawlab:import', protocol: RAWLAB_IMPORT_PROTOCOL, version: 1, buffer, filename: 'a.dng', mime: 'image/x-adobe-dng',
    } });
    await vi.waitFor(() => expect(importDng).toHaveBeenCalledTimes(1));
    const file = importDng.mock.calls[0][0] as File;
    expect(file.name).toBe('a.dng');
    expect(file.size).toBe(16);
    expect(setShowImport).toHaveBeenCalledWith(false);
    await vi.waitFor(() => expect(fake.posted.some((p) =>
      p.payload.type === 'rawlab:imported' && p.origin === 'https://console.example')).toBe(true));
    expect(fake.intervals.length).toBe(0);
    dispose();
  });

  it('imports multiple DNGs sequentially into the same page', async () => {
    const fake = makeFakeWindow();
    const importDng = vi.fn().mockResolvedValue(null);
    const dispose = installRawLabImportBridge({
      win: fake.win as unknown as Window,
      importDng,
      setShowImport: vi.fn(),
    });
    for (const name of ['a.dng', 'b.dng']) {
      fake.dispatch({ source: fake.opener, origin: 'https://console.example', data: {
        type: 'rawlab:import', protocol: RAWLAB_IMPORT_PROTOCOL, version: 1,
        buffer: new ArrayBuffer(8), filename: name,
      } });
      await vi.waitFor(() => expect(fake.posted.some((p) =>
        p.payload.type === 'rawlab:imported' && p.payload.filename === name)).toBe(true));
    }
    expect(importDng).toHaveBeenCalledTimes(2);
    expect((importDng.mock.calls[0][0] as File).name).toBe('a.dng');
    expect((importDng.mock.calls[1][0] as File).name).toBe('b.dng');
    dispose();
  });

  it('reports decode errors back to the opener', async () => {
    const fake = makeFakeWindow();
    const importDng = vi.fn().mockResolvedValue('decode failed');
    const dispose = installRawLabImportBridge({
      win: fake.win as unknown as Window,
      importDng,
      setShowImport: vi.fn(),
    });
    fake.dispatch({ source: fake.opener, origin: 'https://console.example', data: {
      type: 'rawlab:import', protocol: RAWLAB_IMPORT_PROTOCOL, version: 1, buffer: new ArrayBuffer(8), filename: 'bad.dng',
    } });
    await vi.waitFor(() => expect(fake.posted.some((p) =>
      p.payload.type === 'rawlab:error' && p.payload.message === 'decode failed' &&
      p.origin === 'https://console.example')).toBe(true));
    dispose();
  });
});
