import QRCode from 'qrcode';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildMigrationUris, parseMigrationUri, type MigrationAccount } from '../src/main/core/migrationProto';
import { decodeQrFromImage, type RgbaImage } from '../src/shared/qrDecodePipeline';
import { compressHighlights, decodeCameraFrame, flipHorizontal, initZxingReader } from '../src/shared/zxingDecoder';

/** 把二维码渲染到指定尺寸的 RGBA 画布，模拟手机截屏（上下有文字/灰条干扰） */
function renderQr(text: string, canvasW: number, canvasH: number, qrPx: number, opts: { dark?: boolean; noise?: boolean } = {}): RgbaImage {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'L' });
  const n = qr.modules.size;
  const quiet = 4;
  const total = n + quiet * 2;
  const cell = qrPx / total;
  const bg = opts.dark ? 20 : 255;
  const fg = opts.dark ? 235 : 0;
  const data = new Uint8ClampedArray(canvasW * canvasH * 4);
  const x0 = Math.floor((canvasW - qrPx) / 2);
  const y0 = Math.floor((canvasH - qrPx) / 2);
  for (let y = 0; y < canvasH; y++) {
    for (let x = 0; x < canvasW; x++) {
      let v = opts.dark ? 28 : 245; // 页面背景
      if (opts.noise && (y < 160 || y > canvasH - 260) && (x * 7 + y * 3) % 23 < 9) v = 120; // 模拟标题与按钮文字
      const qx = x - x0;
      const qy = y - y0;
      if (qx >= 0 && qy >= 0 && qx < qrPx && qy < qrPx) {
        const mx = Math.floor(qx / cell) - quiet;
        const my = Math.floor(qy / cell) - quiet;
        const dark = mx >= 0 && my >= 0 && mx < n && my < n && qr.modules.get(mx, my) === 1;
        v = dark ? fg : bg;
      }
      const i = (y * canvasW + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return { data, width: canvasW, height: canvasH };
}

const accounts = (n: number): MigrationAccount[] =>
  Array.from({ length: n }, (_, i) => ({
    issuer: `服务${i}`,
    name: `user${i}@example.com`,
    secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
    type: 'totp',
    algorithm: 'SHA1',
    digits: 6,
    counter: 0,
  }));

describe('二维码解码管线', () => {
  it('1080×2400 手机截屏中的高密度迁移码（10 个账号）可识别', () => {
    const [uri] = buildMigrationUris(accounts(10));
    const img = renderQr(uri, 1080, 2400, 760, { noise: true });
    const text = decodeQrFromImage(img);
    expect(text).toBe(uri);
    expect(parseMigrationUri(text!).accounts).toHaveLength(10);
  });

  it('深色模式（反色）二维码可识别', () => {
    const uri = buildMigrationUris(accounts(3))[0];
    const img = renderQr(uri, 900, 1600, 700, { dark: true });
    expect(decodeQrFromImage(img)).toBe(uri);
  });

  it('普通 otpauth 小图可识别；无二维码返回 null', () => {
    const uri = 'otpauth://totp/GitHub:alice?secret=JBSWY3DPEHPK3PXP&issuer=GitHub';
    expect(decodeQrFromImage(renderQr(uri, 400, 400, 300))).toBe(uri);
    const blank: RgbaImage = { data: new Uint8ClampedArray(300 * 300 * 4).fill(200), width: 300, height: 300 };
    expect(decodeQrFromImage(blank)).toBeNull();
  });
});

/** 模拟摄像头拍手机屏：黑点被抬灰（过曝）、白底 255，并做 3×3 盒式模糊 */
function cameraLook(img: RgbaImage, opts: { overexpose?: boolean; blur?: boolean; mirror?: boolean }): RgbaImage {
  let out = new Uint8ClampedArray(img.data);
  if (opts.overexpose) {
    for (let i = 0; i < out.length; i += 4) {
      const v = 135 + (out[i] * 120) / 255;
      out[i] = out[i + 1] = out[i + 2] = v;
    }
  }
  if (opts.blur) {
    const src = out;
    out = new Uint8ClampedArray(src.length);
    for (let y = 0; y < img.height; y++) {
      for (let x = 0; x < img.width; x++) {
        let s = 0;
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx, yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= img.width || yy >= img.height) continue;
            s += src[(yy * img.width + xx) * 4];
            n++;
          }
        }
        const i = (y * img.width + x) * 4;
        out[i] = out[i + 1] = out[i + 2] = s / n;
        out[i + 3] = 255;
      }
    }
  }
  const res = { data: out, width: img.width, height: img.height };
  return opts.mirror ? flipHorizontal(res) : res;
}

describe('ZXing 摄像头帧识别', () => {
  beforeAll(async () => {
    await initZxingReader(new Uint8Array(readFileSync('node_modules/zxing-wasm/dist/reader/zxing_reader.wasm')));
  });

  const uri = buildMigrationUris(accounts(10))[0];

  it('2560×1440 画面中的小尺寸高密度迁移码（过曝 + 模糊）可识别并解出 10 个账号', async () => {
    const frame = cameraLook(renderQr(uri, 2560, 1440, 440, { dark: false, noise: true }), { overexpose: true, blur: true });
    const text = await decodeCameraFrame(frame, 'deep');
    expect(text).toBe(uri);
    expect(parseMigrationUri(text!).accounts).toHaveLength(10);
  }, 60000);

  it('硬件水平镜像流（二维码被左右翻转）也能识别', async () => {
    const mirrored = cameraLook(renderQr(uri, 1920, 1080, 480, { noise: true }), { overexpose: true, mirror: true });
    const text = await decodeCameraFrame(mirrored, 'deep');
    expect(text).toBe(uri);
  }, 60000);

  it('抗过曝处理把抬灰的黑点拉回低灰度', () => {
    const img = cameraLook(renderQr(uri, 600, 600, 560), { overexpose: true });
    const fixed = compressHighlights(img);
    let min = 255;
    for (let i = 0; i < fixed.data.length; i += 4) min = Math.min(min, fixed.data[i]);
    expect(min).toBeLessThan(20);
  });

  it('空白画面返回 null', async () => {
    const blank: RgbaImage = { data: new Uint8ClampedArray(800 * 600 * 4).fill(90), width: 800, height: 600 };
    expect(await decodeCameraFrame(blank, 'deep')).toBeNull();
  }, 60000);
});