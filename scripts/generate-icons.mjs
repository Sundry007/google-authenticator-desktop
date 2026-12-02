// 纯 Node + pngjs 解析 SDF 生成「脉冲之盾」应用图标（assets/icon.png）、托盘图标（assets/tray.png）与多尺寸 assets/icon.ico
// 几何路径、渐变与配色与矢量源文件 assets/logo.svg、assets/tray.svg 严格对齐
import { PNG } from 'pngjs';
import { mkdirSync, writeFileSync } from 'node:fs';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** 十六进制色值转为 [r, g, b] */
function hex(h) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** 线性多停靠点渐变采样 */
function sampleGradient(stops, t) {
  const tc = clamp(t, 0, 1);
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (tc <= t1) {
      const k = t1 === t0 ? 0 : (tc - t0) / (t1 - t0);
      return [lerp(c0[0], c1[0], k), lerp(c0[1], c1[1], k), lerp(c0[2], c1[2], k), lerp(c0[3] ?? 1, c1[3] ?? 1, k)];
    }
  }
  const last = stops[stops.length - 1][1];
  return [last[0], last[1], last[2], last[3] ?? 1];
}

/** 计算点在方向线段上的线性渐变参数 t */
function linearGradT(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  return ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy);
}

/** Porter-Duff Source-Over Alpha 合成（输入为直通色 [r,g,b,a]，其中 a 为 0..1） */
function blendOver(dst, src) {
  const sa = clamp(src[3], 0, 1);
  if (sa <= 0) return dst;
  const da = dst[3];
  const oa = sa + da * (1 - sa);
  if (oa <= 1e-6) return [0, 0, 0, 0];
  return [
    (src[0] * sa + dst[0] * da * (1 - sa)) / oa,
    (src[1] * sa + dst[1] * da * (1 - sa)) / oa,
    (src[2] * sa + dst[2] * da * (1 - sa)) / oa,
    oa,
  ];
}

/** 圆角矩形有向距离（中心 cx,cy，半宽高 bx,by，圆角 r） */
function sdRoundRect(px, py, cx, cy, bx, by, r) {
  const qx = Math.abs(px - cx) - (bx - r);
  const qy = Math.abs(py - cy) - (by - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

/** 线段距离 */
function distSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  const t = lenSq > 0 ? clamp((wx * vx + wy * vy) / lenSq, 0, 1) : 0;
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t));
}

/** 带圆角端帽的顺时针圆弧有向距离（a0 起始弧度，sweep > 0 为顺时针扫角） */
function sdArc(px, py, cx, cy, r, a0, sweep, halfWidth) {
  const dx = px - cx;
  const dy = py - cy;
  const ang = Math.atan2(dy, dx);
  const TWO_PI = Math.PI * 2;
  const rel = (((ang - a0) % TWO_PI) + TWO_PI) % TWO_PI;
  let d;
  if (rel <= sweep) {
    d = Math.abs(Math.hypot(dx, dy) - r);
  } else {
    const sx = cx + r * Math.cos(a0);
    const sy = cy + r * Math.sin(a0);
    const ex = cx + r * Math.cos(a0 + sweep);
    const ey = cy + r * Math.sin(a0 + sweep);
    d = Math.min(Math.hypot(px - sx, py - sy), Math.hypot(px - ex, py - ey));
  }
  return d - halfWidth;
}

/** 三次贝塞尔采样 */
function sampleCubic(p0, p1, p2, p3, steps) {
  const pts = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const x = mt * mt * mt * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t * t * t * p3[0];
    const y = mt * mt * mt * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t * t * t * p3[1];
    pts.push([x, y]);
  }
  return pts;
}

/**
 * 构建关于 x = cx 轴对称且右半边 y 严格单调递增的盾牌 SDF 器
 * @param {number} cx 对称轴 x 坐标
 * @param {Array<[number, number]>} rightPoly 右半轮廓有序点列（从顶部中点到底部中点）
 */
function createSymmetricShieldSdf(cx, rightPoly) {
  const yMin = rightPoly[0][1];
  const yMax = rightPoly[rightPoly.length - 1][1];

  return function sdShield(px, py) {
    const qx = cx + Math.abs(px - cx);
    let minD = Infinity;
    let inside = false;

    for (let i = 0; i < rightPoly.length - 1; i++) {
      const [ax, ay] = rightPoly[i];
      const [bx, by] = rightPoly[i + 1];
      const d = distSegment(qx, py, ax, ay, bx, by);
      if (d < minD) minD = d;
      if (py >= ay && py <= by && by > ay) {
        const xEdge = ax + ((py - ay) / (by - ay)) * (bx - ax);
        if (qx <= xEdge) inside = true;
      }
    }
    if (py < yMin || py > yMax) inside = false;
    return inside ? -minD : minD;
  };
}

// ---------- 1. 主应用图标「脉冲之盾」几何与配色（256x256 逻辑空间，对齐 assets/logo.svg） ----------

const MAIN_SHIELD_POLY = [
  [128, 43],
  ...sampleCubic([128, 43], [153, 43], [176, 51], [189, 58], 16),
  ...sampleCubic([189, 58], [195, 61], [198, 67], [198, 74], 8),
  [198, 119],
  ...sampleCubic([198, 119], [198, 164], [166, 196], [134, 211], 24),
  // 底部圆润过渡至中点（对称切半 t=0..0.5）
  ...sampleCubic([134, 211], [130, 213], [126, 213], [122, 211], 12).slice(0, 6),
];
const sdMainShield = createSymmetricShieldSdf(128, MAIN_SHIELD_POLY);

const BG_STOPS = [
  [0, [...hex('#3582FF'), 1]],
  [0.52, [...hex('#0B57D0'), 1]],
  [1, [...hex('#072D73'), 1]],
];
const RIM_STOPS = [
  [0, [255, 255, 255, 0.48]],
  [0.5, [255, 255, 255, 0.1]],
  [1, [...hex('#7AB3FF'), 0.22]],
];
const SHIELD_STOPS = [
  [0, [...hex('#FFFFFF'), 1]],
  [1, [...hex('#E4EEFF'), 1]],
];
const ARC_STOPS = [
  [0, [...hex('#0B57D0'), 1]],
  [0.65, [...hex('#1A73E8'), 1]],
  [1, [...hex('#00ACC1'), 1]],
];

const COLOR_GLOW = hex('#A8D1FF');
const COLOR_SHADOW = hex('#041942');
const COLOR_TRACK = hex('#D3E3FD');
const COLOR_PULSE_DOT = hex('#F59E0B');
const COLOR_CHECK = hex('#0B57D0');
const ARC_START = -Math.PI / 2;
const ARC_SWEEP = (162 / (2 * Math.PI * 37)) * Math.PI * 2;

/** 采样主应用图标在逻辑坐标 (px, py) 的像素颜色 [r, g, b, a(0..1)] */
function shadeMainIcon(px, py, aa, smallBoost) {
  let col = [0, 0, 0, 0];

  // 1) 圆角超椭圆渐变底板
  const dBg = sdRoundRect(px, py, 128, 128, 120, 120, 56);
  const bgAlpha = 1 - smoothstep(-aa, aa, dBg);
  if (bgAlpha <= 0) return col;

  const bgT = linearGradT(px, py, 24, 16, 232, 244);
  const base = sampleGradient(BG_STOPS, bgT);

  // 左上径向柔光 (cx=30%, cy=18%, r=65% of 240)
  const glowDist = Math.hypot(px - (8 + 240 * 0.3), py - (8 + 240 * 0.18)) / (240 * 0.65);
  const glowA = Math.max(0, 1 - glowDist) * 0.45;
  col = blendOver([base[0], base[1], base[2], 1], [COLOR_GLOW[0], COLOR_GLOW[1], COLOR_GLOW[2], glowA]);

  // 内高光渐变描边（宽 3px）
  const dRim = Math.abs(dBg + 1.5) - 1.5;
  const rimCov = 1 - smoothstep(-aa, aa, dRim);
  if (rimCov > 0) {
    const rimC = sampleGradient(RIM_STOPS, linearGradT(px, py, 20, 12, 236, 244));
    col = blendOver(col, [rimC[0], rimC[1], rimC[2], rimC[3] * rimCov]);
  }

  // 2) 盾牌柔和深蓝投影（向下偏移 8px，平滑高斯衰减）
  const dShShadow = sdMainShield(px, py - 8);
  if (dShShadow < 28) {
    const sMask = dShShadow <= 0 ? 1 : Math.exp(-((dShShadow / 11.5) ** 2));
    col = blendOver(col, [COLOR_SHADOW[0], COLOR_SHADOW[1], COLOR_SHADOW[2], 0.34 * sMask]);
  }

  // 3) 圆润微立体白盾（含右侧半面 5.5% 淡蓝折面微影）
  const dShield = sdMainShield(px, py);
  const shieldCov = 1 - smoothstep(-aa, aa, dShield);
  if (shieldCov > 0) {
    const shT = clamp((py - 43) / (213 - 43), 0, 1);
    let shC = sampleGradient(SHIELD_STOPS, shT);
    // 右半面微折面（中心线 128 柔化 1px）
    const rightFold = smoothstep(127.5, 128.5, px);
    if (rightFold > 0) {
      shC = blendOver(shC, [11, 87, 208, 0.055 * rightFold]);
    }
    col = blendOver(col, [shC[0], shC[1], shC[2], shieldCov]);
  }

  // 4) 盾牌内部：TOTP 倒计时轨道 + 流光进度弧 + 缺口流金脉动点 + 中心安全勾
  // 小尺寸（<=24px）自动进行轻微光学加粗补偿，提升任务栏与窗角辨识度
  const ringHalf = 5.5 * (1 + 0.18 * smallBoost);
  const checkHalf = 5.25 * (1 + 0.22 * smallBoost);
  const dotR = 6.5 * (1 + 0.12 * smallBoost);

  // 底层淡蓝轨道
  const dTrack = Math.abs(Math.hypot(px - 128, py - 123) - 37) - ringHalf;
  const trackCov = 1 - smoothstep(-aa, aa, dTrack);
  if (trackCov > 0) {
    col = blendOver(col, [COLOR_TRACK[0], COLOR_TRACK[1], COLOR_TRACK[2], trackCov]);
  }

  // 活跃流光进度弧
  const dArc = sdArc(px, py, 128, 123, 37, ARC_START, ARC_SWEEP, ringHalf);
  const arcCov = 1 - smoothstep(-aa, aa, dArc);
  if (arcCov > 0) {
    const arcC = sampleGradient(ARC_STOPS, linearGradT(px, py, 92, 86, 164, 160));
    col = blendOver(col, [arcC[0], arcC[1], arcC[2], arcCov]);
  }

  // 10 点钟缺口处流金脉动圆点
  const dDot = Math.hypot(px - 96, py - 104) - dotR;
  const dotCov = 1 - smoothstep(-aa, aa, dDot);
  if (dotCov > 0) {
    col = blendOver(col, [COLOR_PULSE_DOT[0], COLOR_PULSE_DOT[1], COLOR_PULSE_DOT[2], dotCov]);
  }

  // 中心安全对勾（圆头 + 圆角拐点）
  const dCheck =
    Math.min(distSegment(px, py, 113, 123, 123.5, 133.5), distSegment(px, py, 123.5, 133.5, 145, 111)) - checkHalf;
  const checkCov = 1 - smoothstep(-aa, aa, dCheck);
  if (checkCov > 0) {
    col = blendOver(col, [COLOR_CHECK[0], COLOR_CHECK[1], COLOR_CHECK[2], checkCov]);
  }

  return [col[0], col[1], col[2], col[3] * bgAlpha];
}

// ---------- 2. 托盘专用图标（32x32 逻辑空间，对齐 assets/tray.svg） ----------

const TRAY_SHIELD_POLY = [
  [16, 2],
  ...sampleCubic([16, 2], [21, 2], [25.5, 3.6], [28, 5], 12),
  ...sampleCubic([28, 5], [29, 5.6], [29.5, 6.6], [29.5, 7.8], 6),
  [29.5, 15.4],
  ...sampleCubic([29.5, 15.4], [29.5, 22.8], [23.8, 27.9], [17.1, 30.2], 16),
  ...sampleCubic([17.1, 30.2], [16.4, 30.4], [15.6, 30.4], [14.9, 30.2], 8).slice(0, 4),
];
const sdTrayShield = createSymmetricShieldSdf(16, TRAY_SHIELD_POLY);

const TRAY_BG_STOPS = [
  [0, [...hex('#4D94FF'), 1]],
  [1, [...hex('#0B57D0'), 1]],
];
const TRAY_RIM_STOPS = [
  [0, [...hex('#93C5FD'), 0.72]],
  [1, [...hex('#0842A0'), 0.42]],
];

/** 采样托盘图标在 32x32 逻辑坐标下的颜色 */
function shadeTrayIcon(px, py, aa) {
  let col = [0, 0, 0, 0];
  const dShield = sdTrayShield(px, py);
  const outerCov = 1 - smoothstep(-aa, aa, dShield - 0.4);
  if (outerCov <= 0) return col;

  const t = clamp((py - 2) / 28, 0, 1);
  const bg = sampleGradient(TRAY_BG_STOPS, t);
  col = [bg[0], bg[1], bg[2], 1 - smoothstep(-aa, aa, dShield)];

  // 高光微描边，保障纯黑与浅白任务栏均清晰分离
  const dRim = Math.abs(dShield) - 0.42;
  const rimCov = 1 - smoothstep(-aa, aa, dRim);
  if (rimCov > 0) {
    const rc = sampleGradient(TRAY_RIM_STOPS, t);
    col = blendOver(col, [rc[0], rc[1], rc[2], rc[3] * rimCov]);
  }

  // 锐利纯白圆角对勾
  const dCheck =
    Math.min(distSegment(px, py, 10.8, 15.8, 14.4, 19.4), distSegment(px, py, 14.4, 19.4, 21.4, 12.1)) - 1.65;
  const checkCov = 1 - smoothstep(-aa, aa, dCheck);
  if (checkCov > 0) {
    col = blendOver(col, [255, 255, 255, checkCov]);
  }

  return col;
}

/** 光栅化并编码为 PNG Buffer */
function renderPng(size, mode) {
  const png = new PNG({ width: size, height: size });
  const logical = mode === 'tray' ? 32 : 256;
  const ss = size <= 32 ? 4 : size <= 64 ? 3 : 2;
  const aa = mode === 'tray' ? (logical / size) * 0.28 : (logical / size) * 0.42;
  const smallBoost = mode === 'main' && size <= 24 ? (24 - size) / 8 * 0.5 + 0.5 : 0;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let pr = 0;
      let pg = 0;
      let pb = 0;
      let pa = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const px = ((x + (sx + 0.5) / ss) / size) * logical;
          const py = ((y + (sy + 0.5) / ss) / size) * logical;
          const c = mode === 'tray' ? shadeTrayIcon(px, py, aa) : shadeMainIcon(px, py, aa, smallBoost);
          const a = clamp(c[3], 0, 1);
          pr += c[0] * a;
          pg += c[1] * a;
          pb += c[2] * a;
          pa += a;
        }
      }
      const n = ss * ss;
      const idx = (y * size + x) * 4;
      const outA = pa / n;
      if (outA > 1e-4) {
        png.data[idx] = clamp(Math.round(pr / pa), 0, 255);
        png.data[idx + 1] = clamp(Math.round(pg / pa), 0, 255);
        png.data[idx + 2] = clamp(Math.round(pb / pa), 0, 255);
        png.data[idx + 3] = clamp(Math.round(outA * 255), 0, 255);
      }
    }
  }
  return PNG.sync.write(png);
}

/** 组装多尺寸 PNG-in-ICO 容器（支持 Windows 各 DPI 缩放） */
function buildIco(sizes) {
  const images = sizes.map((s) => ({ size: s, data: renderPng(s, 'main') }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = 6 + images.length * 16;
  const entries = images.map((img) => {
    const e = Buffer.alloc(16);
    e.writeUInt8(img.size >= 256 ? 0 : img.size, 0);
    e.writeUInt8(img.size >= 256 ? 0 : img.size, 1);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(img.data.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += img.data.length;
    return e;
  });
  return Buffer.concat([header, ...entries, ...images.map((i) => i.data)]);
}

/** 渲染 Microsoft Store Wide310x150Logo（居中绘制脉冲之盾，四周为品牌深蓝底板） */
function renderWideTile(width, height) {
  const png = new PNG({ width, height });
  const bg = hex('#0B57D0');
  const iconSize = Math.round(height * 0.68);
  const iconPng = PNG.sync.read(renderPng(iconSize, 'main'));
  const ox = Math.floor((width - iconSize) / 2);
  const oy = Math.floor((height - iconSize) / 2);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      png.data[idx] = bg[0];
      png.data[idx + 1] = bg[1];
      png.data[idx + 2] = bg[2];
      png.data[idx + 3] = 255;
    }
  }
  for (let y = 0; y < iconSize; y++) {
    for (let x = 0; x < iconSize; x++) {
      const sIdx = (y * iconSize + x) * 4;
      const sa = iconPng.data[sIdx + 3] / 255;
      if (sa <= 0) continue;
      const dIdx = ((oy + y) * width + (ox + x)) * 4;
      png.data[dIdx] = Math.round(iconPng.data[sIdx] * sa + bg[0] * (1 - sa));
      png.data[dIdx + 1] = Math.round(iconPng.data[sIdx + 1] * sa + bg[1] * (1 - sa));
      png.data[dIdx + 2] = Math.round(iconPng.data[sIdx + 2] * sa + bg[2] * (1 - sa));
      png.data[dIdx + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

mkdirSync('assets', { recursive: true });
writeFileSync('assets/icon.png', renderPng(256, 'main'));
writeFileSync('assets/tray.png', renderPng(32, 'tray'));
writeFileSync('assets/icon.ico', buildIco([16, 24, 32, 48, 64, 128, 256]));

// 生成 Microsoft Store MSIX (AppX) 商店图标资产
mkdirSync('build/appx', { recursive: true });
writeFileSync('build/appx/Square44x44Logo.png', renderPng(44, 'main'));
writeFileSync('build/appx/Square150x150Logo.png', renderPng(150, 'main'));
writeFileSync('build/appx/StoreLogo.png', renderPng(50, 'main'));
writeFileSync('build/appx/Wide310x150Logo.png', renderWideTile(310, 150));

console.log('脉冲之盾图标已生成：assets/icon.png, assets/tray.png, assets/icon.ico, build/appx/*.png');
