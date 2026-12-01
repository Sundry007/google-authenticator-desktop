/**
 * ZXing-C++（WebAssembly）二维码解码：比 jsQR 更适合摄像头拍摄的高亮手机屏、高密度迁移码。
 * 纯像素处理，无 DOM 依赖，可在 Node 单元测试与渲染进程共用；WASM 二进制由外部注入，确保完全离线。
 */
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import { decodeQrFromImage, fitMax, type RgbaImage } from './qrDecodePipeline';

const OTP_RE = /^otpauth(-migration)?:\/\//i;
let initPromise: Promise<void> | null = null;

/** 幂等初始化 ZXing（使用注入的 WASM 字节，不访问任何网络） */
export function initZxingReader(wasmBinary: Uint8Array): Promise<void> {
  if (!initPromise) {
    const buf = wasmBinary.buffer.slice(wasmBinary.byteOffset, wasmBinary.byteOffset + wasmBinary.byteLength) as ArrayBuffer;
    initPromise = prepareZXingModule({ overrides: { wasmBinary: buf }, fireImmediately: true }).then(
      () => undefined,
      (e) => {
        initPromise = null; // 失败后允许重试
        throw e;
      },
    );
  }
  return initPromise;
}

/** 用 ZXing 识别一张图，优先返回验证器二维码；binarizer 依次尝试局部均值与全局直方图 */
export async function decodeQrWithZxing(img: RgbaImage): Promise<string | null> {
  const input = { data: img.data, width: img.width, height: img.height } as unknown as ImageData;
  let fallback: string | null = null;
  for (const binarizer of ['LocalAverage', 'GlobalHistogram'] as const) {
    const results = await readBarcodes(input, {
      formats: ['QRCode'],
      tryHarder: true,
      tryRotate: true,
      tryInvert: true,
      tryDownscale: true,
      binarizer,
      maxNumberOfSymbols: 3,
    });
    const texts = results.filter((r) => r.isValid && r.text).map((r) => r.text);
    const otp = texts.find((t) => OTP_RE.test(t));
    if (otp) return otp;
    fallback ??= texts[0] ?? null;
  }
  return fallback;
}

// ---------- 像素处理 ----------

/** 裁剪矩形区域 */
export function cropRect(img: RgbaImage, x: number, y: number, w: number, h: number): RgbaImage {
  const x0 = Math.max(0, Math.min(img.width - 1, Math.floor(x)));
  const y0 = Math.max(0, Math.min(img.height - 1, Math.floor(y)));
  const cw = Math.max(1, Math.min(img.width - x0, Math.floor(w)));
  const ch = Math.max(1, Math.min(img.height - y0, Math.floor(h)));
  const out = new Uint8ClampedArray(cw * ch * 4);
  for (let r = 0; r < ch; r++) {
    const src = ((y0 + r) * img.width + x0) * 4;
    out.set(img.data.subarray(src, src + cw * 4), r * cw * 4);
  }
  return { data: out, width: cw, height: ch };
}

/** 取中心正方形（边长 = 短边 × ratio），不缩放，保留原始锐度 */
export function centerSquare(img: RgbaImage, ratio: number): RgbaImage {
  const side = Math.floor(Math.min(img.width, img.height) * ratio);
  return cropRect(img, (img.width - side) / 2, (img.height - side) / 2, side, side);
}

/** 水平翻转（应对部分摄像头硬件镜像流） */
export function flipHorizontal(img: RgbaImage): RgbaImage {
  const out = new Uint8ClampedArray(img.data.length);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const s = (y * img.width + x) * 4;
      const d = (y * img.width + (img.width - 1 - x)) * 4;
      out[d] = img.data[s];
      out[d + 1] = img.data[s + 1];
      out[d + 2] = img.data[s + 2];
      out[d + 3] = img.data[s + 3];
    }
  }
  return { data: out, width: img.width, height: img.height };
}

/**
 * 抗过曝：按 2%~98% 分位拉伸对比度并压暗中间调，
 * 专治暗室里拍高亮手机屏时“黑点被抬灰、整体泛白”。
 */
export function compressHighlights(img: RgbaImage): RgbaImage {
  const n = img.width * img.height;
  const gray = new Uint8Array(n);
  const hist = new Array<number>(256).fill(0);
  for (let i = 0; i < n; i++) {
    const g = (img.data[i * 4] * 77 + img.data[i * 4 + 1] * 150 + img.data[i * 4 + 2] * 29) >> 8;
    gray[i] = g;
    hist[g]++;
  }
  const percentile = (p: number) => {
    let acc = 0;
    for (let t = 0; t < 256; t++) {
      acc += hist[t];
      if (acc >= n * p) return t;
    }
    return 255;
  };
  const lo = percentile(0.02);
  const hi = Math.max(lo + 8, percentile(0.98));
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
    lut[v] = Math.round(255 * Math.pow(t, 1.4));
  }
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const v = lut[gray[i]];
    out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = v;
    out[i * 4 + 3] = 255;
  }
  return { data: out, width: img.width, height: img.height };
}

/**
 * 摄像头帧识别。fast：中心满分辨率裁切 + 全帧；deep：再加抗过曝、抗镜像、更近裁剪与 jsQR 兜底。
 */
export async function decodeCameraFrame(frame: RgbaImage, mode: 'fast' | 'deep'): Promise<string | null> {
  const center65 = centerSquare(frame, 0.65);
  let hit = await decodeQrWithZxing(center65);
  if (hit) return hit;
  hit = await decodeQrWithZxing(fitMax(frame, 1280));
  if (hit || mode === 'fast') return hit;

  hit = await decodeQrWithZxing(compressHighlights(center65));
  if (hit) return hit;
  hit = await decodeQrWithZxing(flipHorizontal(center65));
  if (hit) return hit;
  hit = await decodeQrWithZxing(compressHighlights(flipHorizontal(center65)));
  if (hit) return hit;
  hit = await decodeQrWithZxing(centerSquare(frame, 0.45));
  if (hit) return hit;
  hit = await decodeQrWithZxing(compressHighlights(fitMax(frame, 1280)));
  if (hit) return hit;
  return decodeQrFromImage(fitMax(frame, 960));
}
