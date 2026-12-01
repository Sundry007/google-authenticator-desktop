/**
 * 二维码多策略识别管线：纯 RGBA 像素输入，浏览器 Canvas 与 Node 测试共用。
 * 策略依次为：原图 → 缩放 → 中心裁切补白静区 → Otsu 二值化。
 */
import jsQR from 'jsqr';

export interface RgbaImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** 单次扫描，命中返回文本 */
function scan(img: RgbaImage): string | null {
  const r = jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' });
  return r && r.data ? r.data : null;
}

/** 区域平均（盒式）缩放，适合缩小 */
export function resizeArea(img: RgbaImage, newW: number, newH: number): RgbaImage {
  const out = new Uint8ClampedArray(newW * newH * 4);
  const sx = img.width / newW;
  const sy = img.height / newH;
  for (let y = 0; y < newH; y++) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.min(img.height, Math.floor((y + 1) * sy)));
    for (let x = 0; x < newW; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.min(img.width, Math.floor((x + 1) * sx)));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) {
        let i = (yy * img.width + x0) * 4;
        for (let xx = x0; xx < x1; xx++, i += 4) {
          r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; a += img.data[i + 3]; n++;
        }
      }
      const o = (y * newW + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = a / n;
    }
  }
  return { data: out, width: newW, height: newH };
}

/** 缩放使长边不超过 maxSide */
export function fitMax(img: RgbaImage, maxSide: number): RgbaImage {
  const longest = Math.max(img.width, img.height);
  if (longest <= maxSide) return img;
  const k = maxSide / longest;
  return resizeArea(img, Math.max(1, Math.round(img.width * k)), Math.max(1, Math.round(img.height * k)));
}

/** 取中心正方形（边长 = 短边 × ratio），四周填充纯白静区 */
export function centerCropWithQuietZone(img: RgbaImage, ratio: number, pad = 24): RgbaImage {
  const side = Math.floor(Math.min(img.width, img.height) * ratio);
  const x0 = Math.floor((img.width - side) / 2);
  const y0 = Math.floor((img.height - side) / 2);
  const size = side + pad * 2;
  const out = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < side; y++) {
    const src = ((y0 + y) * img.width + x0) * 4;
    out.set(img.data.subarray(src, src + side * 4), ((y + pad) * size + pad) * 4);
  }
  return { data: out, width: size, height: size };
}

/** 大津法灰度二值化 */
export function otsuBinarize(img: RgbaImage): RgbaImage {
  const n = img.width * img.height;
  const gray = new Uint8Array(n);
  const hist = new Array<number>(256).fill(0);
  for (let i = 0; i < n; i++) {
    const g = Math.round(0.299 * img.data[i * 4] + 0.587 * img.data[i * 4 + 1] + 0.114 * img.data[i * 4 + 2]);
    gray[i] = g;
    hist[g]++;
  }
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0, wB = 0, best = 0, threshold = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = n - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; threshold = t; }
  }
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const v = gray[i] > threshold ? 255 : 0;
    out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = v;
    out[i * 4 + 3] = 255;
  }
  return { data: out, width: img.width, height: img.height };
}

/** 多策略解码，返回二维码文本，失败返回 null；优先返回 otpauth 前缀结果 */
export function decodeQrFromImage(img: RgbaImage): string | null {
  let fallback: string | null = null;
  const attempt = (candidate: () => RgbaImage): string | null => {
    let text: string | null = null;
    try {
      text = scan(candidate());
    } catch {
      return null;
    }
    if (!text) return null;
    if (/^otpauth(-migration)?:\/\//i.test(text)) return text;
    fallback ??= text;
    return null;
  };

  const strategies: Array<() => RgbaImage> = [
    () => img,
    () => fitMax(img, 960),
    () => fitMax(img, 640),
    () => fitMax(centerCropWithQuietZone(img, 0.75), 960),
    () => fitMax(centerCropWithQuietZone(img, 0.6), 960),
    () => fitMax(centerCropWithQuietZone(img, 0.6), 640),
    () => otsuBinarize(img),
    () => otsuBinarize(fitMax(img, 960)),
    () => otsuBinarize(fitMax(centerCropWithQuietZone(img, 0.75), 960)),
  ];
  for (const s of strategies) {
    const hit = attempt(s);
    if (hit) return hit;
  }
  return fallback;
}
