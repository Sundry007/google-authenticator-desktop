/** 渲染进程的 ZXing 初始化：通过主进程离线获取 WASM，失败时优雅降级为 jsQR */
import { initZxingReader } from '../../shared/zxingDecoder';

let ready: Promise<boolean> | null = null;

/** 确保 ZXing 已就绪；返回 false 表示不可用（调用方应回退到 jsQR） */
export function ensureZxingReady(): Promise<boolean> {
  if (!ready) {
    ready = (async () => {
      try {
        const r = await window.deskAuth.getQrWasmBinary();
        if (!r.ok) throw new Error(r.error);
        await initZxingReader(r.data);
        return true;
      } catch (e) {
        console.error('ZXing 初始化失败，将使用 jsQR：', e);
        ready = null; // 允许之后重试
        return false;
      }
    })();
  }
  return ready;
}
