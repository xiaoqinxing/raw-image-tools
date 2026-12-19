// 与 camera-console 的 RAW 导出页握手：只接受 opener 发来的 rawlab:import，
// 把 transfer 过来的 DNG ArrayBuffer 交给现有 importDng 流程（本地解码，不上传）。
import { useStore } from '../state/store';

export const RAWLAB_IMPORT_PROTOCOL = 'rawlab-import';
export const RAWLAB_IMPORT_VERSION = 1;

const READY_INTERVAL_MS = 500;
const READY_MAX_ATTEMPTS = 120;
const MAX_IMPORT_BYTES = 512 * 1024 * 1024;

export interface RawLabImportBridgeOptions {
  win?: Window;
  importDng: (file: File) => Promise<string | null>;
  setShowImport?: (show: boolean) => void;
}

export function isRawLabImportMessage(source: unknown, opener: unknown, data: unknown): boolean {
  if (!opener || source !== opener) return false;
  if (!data || typeof data !== 'object') return false;
  const msg = data as Record<string, unknown>;
  return msg.type === 'rawlab:import' &&
    msg.protocol === RAWLAB_IMPORT_PROTOCOL &&
    Number(msg.version) === RAWLAB_IMPORT_VERSION;
}

/**
 * 在 RAW Lab 页面挂载导入桥；返回清理函数。
 * 仅在 window.opener 存在时发送 rawlab:ready，并严格校验 event.source === window.opener。
 */
export function installRawLabImportBridge(options: RawLabImportBridgeOptions): () => void {
  const win = options.win ?? (typeof window !== 'undefined' ? window : undefined);
  if (!win) return () => {};
  const opener = win.opener;
  if (!opener || opener === win) return () => {};

  const importFile = options.importDng;
  const setShowImport = options.setShowImport ?? ((show: boolean) => useStore.getState().setShowImport(show));
  let readyTimer: number | null = null;
  let attempts = 0;
  let importing = false;
  let imported = false;
  let disposed = false;
  let replyOrigin = '*';

  const post = (payload: Record<string, unknown>, origin: string) => {
    try {
      opener.postMessage(payload, origin);
    } catch {
      // 关闭中的标签页/受限环境：静默忽略，保持页面可用。
    }
  };

  const stopReady = () => {
    if (readyTimer !== null) {
      win.clearInterval(readyTimer);
      readyTimer = null;
    }
  };

  const scheduleReady = () => {
    if (disposed || imported || importing || readyTimer !== null) return;
    attempts = 0;
    const tick = () => {
      if (disposed || imported || importing) {
        stopReady();
        return;
      }
      post({ type: 'rawlab:ready', protocol: RAWLAB_IMPORT_PROTOCOL, version: RAWLAB_IMPORT_VERSION }, '*');
      attempts += 1;
      if (attempts >= READY_MAX_ATTEMPTS) stopReady();
    };
    tick();
    if (!imported && !importing) readyTimer = win.setInterval(tick, READY_INTERVAL_MS);
  };

  const postError = (message: string) => {
    post({
      type: 'rawlab:error',
      protocol: RAWLAB_IMPORT_PROTOCOL,
      version: RAWLAB_IMPORT_VERSION,
      message,
    }, replyOrigin);
  };

  const onMessage = (event: MessageEvent) => {
    if (!isRawLabImportMessage(event.source, opener, event.data)) return;
    const msg = event.data as Record<string, unknown>;
    if (importing) return;
    replyOrigin = event.origin && event.origin !== 'null' ? event.origin : '*';
    const buffer = msg.buffer;
    if (!(buffer instanceof ArrayBuffer) || buffer.byteLength <= 0) {
      postError('无效的 DNG 数据');
      return;
    }
    if (buffer.byteLength > MAX_IMPORT_BYTES) {
      postError('DNG 文件超过浏览器导入上限');
      return;
    }
    importing = true;
    stopReady();
    const filename = typeof msg.filename === 'string' && msg.filename.trim()
      ? msg.filename.trim()
      : 'camera-console-raw.dng';
    const mime = typeof msg.mime === 'string' && msg.mime ? msg.mime : 'image/x-adobe-dng';
    void (async () => {
      try {
        const file = new File([buffer], filename, { type: mime });
        try {
          setShowImport(false);
        } catch {
          // 弹窗状态更新失败不影响导入。
        }
        const error = await importFile(file);
        if (error) {
          postError(error);
        } else {
          imported = true;
          post({
            type: 'rawlab:imported',
            protocol: RAWLAB_IMPORT_PROTOCOL,
            version: RAWLAB_IMPORT_VERSION,
            filename,
            bytes: buffer.byteLength,
          }, replyOrigin);
          try {
            win.focus();
          } catch {
            // 忽略无法聚焦的环境。
          }
        }
      } catch (error) {
        postError(error instanceof Error ? error.message : String(error));
      } finally {
        importing = false;
        if (!imported && !disposed) scheduleReady();
      }
    })();
  };

  win.addEventListener('message', onMessage);
  scheduleReady();

  return () => {
    disposed = true;
    stopReady();
    win.removeEventListener('message', onMessage);
  };
}
