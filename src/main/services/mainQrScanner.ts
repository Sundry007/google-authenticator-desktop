/** 主进程离线二维码扫描：直接把 PNG/JPG 等图片字节交给 ZXing-C++（WASM），无需 Canvas */
import { readFileSync } from 'node:fs';
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';

const DEV_WASM = 'node_modules/zxing-wasm/dist/reader/zxing_reader.wasm';

/**
 * 创建二维码扫描函数。
 * @param wasmPath ZXing 的 WASM 文件路径（安装版为 resources/assets 下的副本）；省略时回退到 node_modules
 */
export function createMainQrScanner(wasmPath: string = DEV_WASM): (buf: Buffer) => Promise<string[]> {
  let ready: Promise<void> | null = null;
  const init = (): Promise<void> => {
    ready ??= (async () => {
      const bin = readFileSync(wasmPath);
      const wasmBinary = bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength) as ArrayBuffer;
      await prepareZXingModule({ overrides: { wasmBinary }, fireImmediately: true });
    })().catch((e) => {
      ready = null; // 初始化失败后允许重试
      throw e;
    });
    return ready;
  };

  return async (buf: Buffer): Promise<string[]> => {
    try {
      await init();
      const u8 = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      const results = await readBarcodes(u8, {
        formats: ['QRCode'],
        tryHarder: true,
        tryRotate: true,
        tryInvert: true,
        maxNumberOfSymbols: 4,
      });
      return [...new Set(results.filter((r) => r.isValid && r.text).map((r) => r.text))];
    } catch {
      return [];
    }
  };
}
