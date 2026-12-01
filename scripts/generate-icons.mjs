// 纯 Node + pngjs 生成应用图标（渐变底座 + 白色盾牌 + 金色锁孔）、托盘图标与多尺寸 .ico
import { PNG } from 'pngjs';
import { mkdirSync, writeFileSync } from 'node:fs';

/** 判断点是否在圆角矩形内 */
function inRoundRect(x, y, w, h, r) {
  const cx = Math.min(Math.max(x, r), w - r);
  const cy = Math.min(Math.max(y, r), h - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

/** 盾牌轮廓（归一化坐标 0..1）：上部圆润宽肩，下部收拢为尖 */
function inShield(u, v, scale = 1) {
  const top = 0.5 - 0.4 * scale;
  const bottom = 0.5 + 0.4 * scale;
  if (v < top || v > bottom) return false;
  const t = (v - top) / (bottom - top);
  const half = (t < 0.45 ? 0.3 : 0.3 * (1 - ((t - 0.45) / 0.55) ** 1.7)) * scale;
  // 顶部两角略圆润
  const cornerCut = t < 0.08 ? (0.08 - t) * 0.9 * scale : 0;
  return Math.abs(u - 0.5) <= half - cornerCut;
}

/** 锁孔：圆 + 梯形 */
function inKeyhole(u, v) {
  const dx = u - 0.5, dy = v - 0.46;
  return dx * dx + dy * dy <= 0.068 ** 2 || (v >= 0.46 && v <= 0.67 && Math.abs(u - 0.5) <= 0.034 + (v - 0.46) * 0.08);
}

function draw(size, withBg) {
  const png = new PNG({ width: size, height: size });
  const ss = size <= 48 ? 5 : 3; // 超采样抗锯齿
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const px = x + (sx + 0.5) / ss;
          const py = y + (sy + 0.5) / ss;
          const u = px / size, v = py / size;
          let c = null;
          if (withBg) {
            if (!inRoundRect(px, py, size, size, size * 0.22)) continue;
            // 对角线靛蓝 → 亮蓝渐变，顶部叠加柔和高光
            const k = (u + v) / 2;
            c = [26 + 40 * k, 38 + 78 * k, 112 + 128 * k, 255];
            const hl = Math.max(0, 0.22 - v) * 1.4;
            c = c.map((ch, i) => (i < 3 ? Math.min(255, ch + 255 * hl * 0.35) : ch));
            // 内描边高光
            if (!inRoundRect(px, py, size, size, size * 0.22) || !inRoundRect(px - size * 0.012, py - size * 0.012, size - size * 0.024, size - size * 0.024, size * 0.2)) {
              c = [c[0] + 30, c[1] + 40, c[2] + 40, 255];
            }
          }
          const sc = withBg ? 1 : 1.18; // 托盘图标盾牌占满
          if (inShield(u, v, sc)) {
            const k = (v - 0.1) / 0.8;
            c = withBg ? [255 - 40 * k, 255 - 28 * k, 255, 255] : [96 + 40 * k, 160 + 30 * k, 255, 255];
            if (inKeyhole(u, v)) c = withBg ? [255, 196 - 20 * k, 64, 255] : [255, 205, 70, 255];
          }
          if (c) { r += c[0]; g += c[1]; b += c[2]; a += c[3]; }
        }
      }
      const n = ss * ss;
      const idx = (y * size + x) * 4;
      const alpha = a / n;
      if (alpha > 0) {
        const cnt = a / 255;
        png.data[idx] = Math.min(255, Math.round(r / cnt));
        png.data[idx + 1] = Math.min(255, Math.round(g / cnt));
        png.data[idx + 2] = Math.min(255, Math.round(b / cnt));
        png.data[idx + 3] = Math.round(alpha);
      }
    }
  }
  return PNG.sync.write(png);
}

/** 组装 PNG-in-ICO 容器 */
function buildIco(sizes) {
  const images = sizes.map((s) => ({ size: s, data: draw(s, true) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = 6 + images.length * 16;
  const entries = images.map((img) => {
    const e = Buffer.alloc(16);
    e.writeUInt8(img.size >= 256 ? 0 : img.size, 0);
    e.writeUInt8(img.size >= 256 ? 0 : img.size, 1);
    e.writeUInt16LE(1, 4); // 色彩平面
    e.writeUInt16LE(32, 6); // 位深
    e.writeUInt32LE(img.data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += img.data.length;
    return e;
  });
  return Buffer.concat([header, ...entries, ...images.map((i) => i.data)]);
}

mkdirSync('assets', { recursive: true });
writeFileSync('assets/icon.png', draw(256, true));
writeFileSync('assets/tray.png', draw(32, false));
writeFileSync('assets/icon.ico', buildIco([16, 32, 48, 64, 128, 256]));
console.log('图标已生成：assets/icon.png, assets/tray.png, assets/icon.ico');
