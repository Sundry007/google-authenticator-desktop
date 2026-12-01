/** 渲染进程图片二维码读取：Canvas 取像素后优先用 ZXing，失败再用 jsQR 多策略管线兜底 */
import { decodeQrFromImage, type RgbaImage } from '../../shared/qrDecodePipeline';
import { decodeCameraFrame } from '../../shared/zxingDecoder';
import { ensureZxingReady } from './zxingClient';

async function decodeFromSource(source: CanvasImageSource, width: number, height: number): Promise<string | null> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('无法创建画布');
  ctx.drawImage(source, 0, 0);
  const img = ctx.getImageData(0, 0, width, height);
  const frame: RgbaImage = { data: img.data, width, height };
  if (await ensureZxingReady()) {
    // 截图/文件一般很干净，deep 模式会依次尝试更多预处理
    const hit = await decodeCameraFrame(frame, 'deep');
    if (hit) return hit;
  }
  return decodeQrFromImage(frame);
}

/** 从 File / Blob 识别二维码，未识别返回 null */
export async function readQrFromBlob(blob: Blob): Promise<string | null> {
  const bmp = await createImageBitmap(blob);
  try {
    return await decodeFromSource(bmp, bmp.width, bmp.height);
  } finally {
    bmp.close();
  }
}

/** 从 DataURL 识别二维码，未识别返回 null */
export async function readQrFromDataUrl(url: string): Promise<string | null> {
  const img = new Image();
  img.src = url;
  await img.decode();
  return decodeFromSource(img, img.naturalWidth, img.naturalHeight);
}
