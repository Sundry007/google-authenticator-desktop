import { describe, expect, it } from 'vitest';
import QRCode from 'qrcode';
import {
  analyzeEmail,
  detectSecurityTags,
  detectServiceName,
  extractActionLinks,
  extractVerificationCodes,
  sanitizeTextFromHtml,
  type RawMail,
} from '../src/main/core/mailAnalyzer';
import { createMainQrScanner } from '../src/main/services/mainQrScanner';

describe('sanitizeTextFromHtml', () => {
  it('剔除脚本/样式并保留换行、反转义实体', () => {
    const html = '<style>.a{color:red}</style><script>alert(1)</script><p>你好&nbsp;世界</p><div>A &amp; B &lt;ok&gt;</div><iframe src="x"></iframe>';
    const text = sanitizeTextFromHtml(html);
    expect(text).not.toMatch(/alert|color|iframe/);
    expect(text).toContain('你好 世界');
    expect(text).toContain('A & B <ok>');
    expect(text.split('\n').length).toBeGreaterThanOrEqual(2);
  });
});

describe('extractVerificationCodes', () => {
  it('中文与英文关键词后的验证码', () => {
    expect(extractVerificationCodes('登录验证', '您的验证码是 482910，10 分钟内有效')).toEqual(['482910']);
    expect(extractVerificationCodes('Your code', 'Your verification code is 731 594. Do not share.')).toEqual(['731594']);
    expect(extractVerificationCodes('GitHub', 'Here is your GitHub launch code: 12345678')).toEqual(['12345678']);
  });

  it('字母数字混合码', () => {
    expect(extractVerificationCodes('Verify', 'Your security code is A7K9Q2')).toEqual(['A7K9Q2']);
  });

  it('验证类主题下单独成行的数字兜底', () => {
    expect(extractVerificationCodes('Verification', 'Hello\n\n  654321  \n\nThanks')).toEqual(['654321']);
  });

  it('不把年份、邮编、链接参数、价格、时长当成验证码', () => {
    expect(extractVerificationCodes('订单通知', '您的订单已发货，预计 2026 年送达')).toEqual([]);
    expect(extractVerificationCodes('Shipping', 'Shipping to postal code 10001 in New York')).toEqual([]);
    expect(extractVerificationCodes('Link', 'Click https://example.com/verify?code=123456 to continue')).toEqual([]);
    expect(extractVerificationCodes('Promo', 'Use promo code 20260 for a discount')).toEqual([]);
  });
});

describe('detectSecurityTags / extractActionLinks / detectServiceName', () => {
  it('识别安全标签', () => {
    const tags = detectSecurityTags('Security alert', 'New sign-in from Windows. Reset your password if this was not you.');
    expect(tags).toEqual(expect.arrayContaining(['登录提醒', '账号安全', '密码重置']));
  });

  it('只保留 https 的验证/确认类链接，过滤退订与隐私链接', () => {
    const html =
      '<a href="https://example.com/verify?token=abc">确认邮箱</a> <a href="https://example.com/unsubscribe">退订</a> ' +
      '<a href="http://insecure.example.com/verify">不安全</a> <a href="https://example.com/privacy">隐私</a>';
    const links = extractActionLinks('', html);
    expect(links).toHaveLength(1);
    expect(links[0].url).toBe('https://example.com/verify?token=abc');
  });

  it('推断服务商', () => {
    expect(detectServiceName('GitHub', 'noreply@github.com', 'x')).toBe('GitHub');
    expect(detectServiceName('', 'no-reply@accounts.google.com', 'x')).toBe('Google');
    expect(detectServiceName('Foo Inc', 'a@foo.io', 'x')).toBe('Foo Inc');
  });
});

describe('analyzeEmail（真实 ZXing 离线识别二维码）', () => {
  const scanner = createMainQrScanner();
  const otpUri = 'otpauth://totp/Demo:me@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Demo';

  const base = (extra: Partial<RawMail>): RawMail => ({
    id: '1',
    accountId: 'acc',
    accountLabel: 'acc',
    provider: 'imap',
    fromName: 'Demo',
    fromEmail: 'no-reply@demo.com',
    subject: '设置双重验证',
    date: Date.now(),
    images: [],
    ...extra,
  });

  it('附件中的 2FA 二维码被识别并生成预览', async () => {
    const png = await QRCode.toBuffer(otpUri, { width: 320, margin: 4 });
    const r = await analyzeEmail(base({ text: '请扫描附件二维码', images: [{ filename: 'qr.png', mime: 'image/png', data: png }] }), scanner);
    expect(r.qrItems).toHaveLength(1);
    expect(r.qrItems[0]).toMatchObject({ text: otpUri, isOtp: true });
    expect(r.qrItems[0].previewDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(r.securityTags).toContain('双重验证');
    expect(r.hasImages).toBe(true);
  });

  it('HTML 内嵌 data: 图片中的普通二维码被识别为非验证器二维码', async () => {
    const png = await QRCode.toBuffer('https://example.com/hello', { width: 300, margin: 4 });
    const html = `<p>扫码</p><img src="data:image/png;base64,${png.toString('base64')}">`;
    const r = await analyzeEmail(base({ html, subject: '欢迎' }), scanner);
    expect(r.qrItems).toHaveLength(1);
    expect(r.qrItems[0]).toMatchObject({ text: 'https://example.com/hello', isOtp: false });
  });

  it('正文中的 otpauth 链接与验证码一并提取', async () => {
    const r = await analyzeEmail(base({ text: `验证码：246810\n密钥链接：${otpUri}` }), scanner);
    expect(r.codes).toContain('246810');
    expect(r.qrItems.some((q) => q.isOtp && q.text === otpUri)).toBe(true);
  });

  it('损坏的图片不会中断分析', async () => {
    const r = await analyzeEmail(base({ text: '验证码 135790', images: [{ filename: 'bad.png', mime: 'image/png', data: Buffer.from('not an image') }] }), scanner);
    expect(r.qrItems).toEqual([]);
    expect(r.codes).toEqual(['135790']);
  });
});
