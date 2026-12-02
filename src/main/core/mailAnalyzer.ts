/** 邮件智能分析：验证码、安全提示、操作链接、服务商与二维码（图片扫描由外部注入） */
import type { ExtractedLink, ExtractedQrItem, MailMessageSummary, MailProvider } from '../../shared/types';

export interface RawMailImage {
  filename: string;
  mime: string;
  data: Buffer;
}

/** 收信服务给出的原始邮件 */
export interface RawMail {
  id: string;
  accountId: string;
  accountLabel: string;
  provider: MailProvider;
  fromName: string;
  fromEmail: string;
  subject: string;
  date: number;
  text?: string;
  html?: string;
  images: RawMailImage[];
}

const OTP_URI_RE = /otpauth(?:-migration)?:\/\/[^\s"'<>]+/gi;
const MAX_IMAGES = 6;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const MAX_PREVIEW_BYTES = 400 * 1024;

// ---------- 文本清洗 ----------

const ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", hellip: '…', mdash: '—', ndash: '–' };

/** 剥离样式/脚本/标签并反转义常见实体，得到安全的纯文本 */
export function sanitizeTextFromHtml(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(style|script|iframe|head|object|embed)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6]|table)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t\f\v\u00a0]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ---------- 验证码 ----------

const KEYWORD_RE =
  /验证码|校验码|动态码|安全码|确认码|一次性密码|登录码|动态口令|verification code|security code|login code|sign-?in code|one-?time (?:code|password|pin)|passcode|\botp\b|2fa code|auth(?:entication)? code|confirmation code|your code|code is|\bcode\b/gi;

const NON_OTP_PREFIX_RE = /(?:postal|zip|area|country|promo(?:tion)?|coupon|error|status|discount|invite|referral|voucher|gift|tracking)[\s-]*code$/i;

// 候选：3+3 / 4+4 分组数字、4–8 位数字、含数字且含大写字母的 6–8 位字母数字
const CANDIDATE_RE = /(?<![\w#$¥.\-@:/=?&])(\d{3}[ -]\d{3}|\d{4}[ -]\d{4}|\d{4,8}|(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{6,8})(?![\w@/]|\.\w|%|元|分钟|分|秒|天|小时|min|hours?)/g;

function isYear(code: string): boolean {
  return /^\d{4}$/.test(code) && Number(code) >= 1990 && Number(code) <= 2039;
}

/** 从邮件主题与正文提取一次性验证码（最多 3 个，已去除分隔符） */
export function extractVerificationCodes(subject: string, text: string): string[] {
  const body = `${subject}\n${text}`;
  const found: string[] = [];
  const push = (raw: string) => {
    const code = raw.replace(/[ -]/g, '');
    if (!code || isYear(code) || found.includes(code)) return;
    found.push(code);
  };

  KEYWORD_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = KEYWORD_RE.exec(body)) && found.length < 3) {
    // 排除邮编、错误码、优惠码等非验证码语境
    if (NON_OTP_PREFIX_RE.test(body.slice(Math.max(0, m.index - 14), m.index + m[0].length))) continue;
    const after = body.slice(m.index + m[0].length, m.index + m[0].length + 60);
    const before = body.slice(Math.max(0, m.index - 24), m.index);
    for (const win of [after, before]) {
      CANDIDATE_RE.lastIndex = 0;
      let c: RegExpExecArray | null;
      while ((c = CANDIDATE_RE.exec(win))) {
        // 候选所在的“无空格片段”若是链接/参数则忽略
        const start = Math.max(0, c.index - 12);
        const around = win.slice(start, c.index + c[0].length + 12);
        if (/https?:|www\.|[?&]\w+=/.test(around)) continue;
        push(c[1]);
        if (found.length >= 3) break;
      }
      if (found.length > 0) break; // 关键词后找到就不再看前面
    }
  }

  // 兜底：验证类主题下单独成行的 6/8 位数字
  if (found.length === 0 && /验证|校验|动态|verify|verification|code|otp|passcode|sign-?in|login/i.test(subject)) {
    for (const line of text.split(/\n/)) {
      const lm = /^\s*(\d{6}|\d{8})\s*$/.exec(line);
      if (lm && !isYear(lm[1])) push(lm[1]);
    }
  }
  return found.slice(0, 3);
}

// ---------- 安全标签 ----------

const TAG_RULES: Array<[string, RegExp]> = [
  ['验证码', /验证码|校验码|动态码|登录码|verification code|one-?time (?:code|password)|\botp\b|passcode|security code/i],
  ['登录提醒', /新设备|新的登录|异常登录|登录提醒|登录通知|sign-?in (?:attempt|alert|notification)|new (?:sign|log)-?in|logged in from|login from|suspicious (?:sign|log)-?in/i],
  ['双重验证', /two-?factor|\b2fa\b|两步验证|双重验证|二次验证|multi-?factor|authenticator|身份验证器/i],
  ['账号安全', /安全提醒|账号安全|账户安全|安全通知|security (?:alert|notice|warning)|account (?:security|protection)|unusual activity|异常活动/i],
  ['密码重置', /重置密码|找回密码|修改密码|password reset|reset your password|forgot (?:your )?password/i],
];

/** 识别安全相关标签（中文） */
export function detectSecurityTags(subject: string, text: string): string[] {
  const body = `${subject}\n${text.slice(0, 4000)}`;
  return TAG_RULES.filter(([, re]) => re.test(body)).map(([tag]) => tag);
}

// ---------- 操作链接 ----------

const LINK_BLOCK_RE = /unsubscribe|opt-?out|退订|取消订阅|privacy|terms|policy|隐私|条款|协议|facebook\.|twitter\.|x\.com|linkedin\.|instagram\.|youtube\.|weibo\.|\.(?:png|jpe?g|gif|svg|webp)(?:\?|$)/i;
const LINK_GOOD_RE = /verify|confirm|activate|validate|login|log-in|signin|sign-in|auth|reset|magic|token|code=|验证|确认|激活|登录|重置/i;

/** 提取验证/确认/登录类操作链接（仅 https，最多 2 条） */
export function extractActionLinks(text: string, html?: string): ExtractedLink[] {
  const out: ExtractedLink[] = [];
  const seen = new Set<string>();
  const add = (url: string, label: string) => {
    const clean = url.replace(/&amp;/g, '&').replace(/[)\].,;，。]+$/, '');
    if (!/^https:\/\//i.test(clean) || seen.has(clean) || LINK_BLOCK_RE.test(clean) || LINK_BLOCK_RE.test(label)) return;
    if (!LINK_GOOD_RE.test(clean) && !LINK_GOOD_RE.test(label)) return;
    seen.add(clean);
    let host = '';
    try {
      host = new URL(clean).hostname;
    } catch {
      return;
    }
    out.push({ label: (label.trim().slice(0, 24) || `打开 ${host}`), url: clean });
  };

  if (html) {
    const re = /<a\s[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) && out.length < 2) add(m[1], sanitizeTextFromHtml(m[2]).replace(/\s+/g, ' '));
  }
  const urlRe = /https:\/\/[^\s"'<>）)]+/gi;
  let m: RegExpExecArray | null;
  while ((m = urlRe.exec(text)) && out.length < 2) add(m[0], '');
  return out.slice(0, 2);
}

// ---------- 服务商 ----------

const SERVICES: Array<[RegExp, string]> = [
  [/github/i, 'GitHub'],
  [/gitlab/i, 'GitLab'],
  [/openai|chatgpt/i, 'OpenAI'],
  [/anthropic|claude/i, 'Anthropic'],
  [/cloudflare/i, 'Cloudflare'],
  [/google|gmail|youtube/i, 'Google'],
  [/apple|icloud/i, 'Apple'],
  [/microsoft|outlook|office365|live\.com|hotmail|azure/i, 'Microsoft'],
  [/steam/i, 'Steam'],
  [/discord/i, 'Discord'],
  [/amazon|aws/i, 'Amazon / AWS'],
  [/aliyun|alibaba|taobao|alipay|支付宝|阿里/i, '阿里云 / 阿里'],
  [/tencent|qq\.com|腾讯|weixin|wechat/i, '腾讯'],
  [/163\.com|126\.com|netease|网易/i, '网易'],
  [/paypal/i, 'PayPal'],
  [/binance/i, 'Binance'],
  [/okx/i, 'OKX'],
  [/npmjs|npm,? inc/i, 'npm'],
  [/notion/i, 'Notion'],
  [/figma/i, 'Figma'],
  [/dropbox/i, 'Dropbox'],
  [/facebook|meta\.com/i, 'Facebook'],
];

/** 从发件人与主题推断服务商名称 */
export function detectServiceName(fromName: string, fromEmail: string, subject: string): string {
  const domain = fromEmail.split('@')[1] ?? '';
  const hay = `${domain} ${fromName}`;
  for (const [re, name] of SERVICES) if (re.test(hay)) return name;
  for (const [re, name] of SERVICES) if (re.test(subject)) return name;
  const cleanName = fromName.replace(/["'<>]/g, '').trim();
  if (cleanName) return cleanName.slice(0, 24);
  const parts = domain.split('.');
  const core = parts.length >= 2 ? parts[parts.length - 2] : domain;
  return core ? core.charAt(0).toUpperCase() + core.slice(1) : '未知发件人';
}

// ---------- 内嵌图片 ----------

/** 提取 HTML 中 data: 协议的内嵌图片 */
export function extractInlineDataImages(html: string): RawMailImage[] {
  const out: RawMailImage[] = [];
  const re = /<img[^>]+src=["']data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)["']/gi;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(html)) && out.length < MAX_IMAGES) {
    const data = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
    if (data.length === 0) continue;
    const ext = m[1].split('/')[1].replace('jpeg', 'jpg').replace(/\+.*$/, '');
    out.push({ filename: `inline-${++i}.${ext}`, mime: m[1], data });
  }
  return out;
}

// ---------- 总分析 ----------

const dataUrl = (img: RawMailImage) => `data:${img.mime};base64,${img.data.toString('base64')}`;

/** 把一封原始邮件分析成结构化摘要；qrScanner 负责从图片字节中解出二维码文本 */
export async function analyzeEmail(raw: RawMail, qrScanner: (buf: Buffer) => Promise<string[]>): Promise<MailMessageSummary> {
  const text = (raw.text?.trim() ? raw.text : raw.html ? sanitizeTextFromHtml(raw.html) : '').replace(/\r/g, '');
  const images = [...raw.images, ...(raw.html ? extractInlineDataImages(raw.html) : [])]
    .filter((i) => i.data.length > 0 && i.data.length <= MAX_IMAGE_BYTES && /^image\//i.test(i.mime))
    .slice(0, MAX_IMAGES);

  const qrItems: ExtractedQrItem[] = [];
  const seenQr = new Set<string>();
  for (const img of images) {
    let texts: string[] = [];
    try {
      texts = await qrScanner(img.data);
    } catch {
      continue;
    }
    for (const t of texts) {
      if (!t || seenQr.has(t)) continue;
      seenQr.add(t);
      const isOtp = /^otpauth(-migration)?:\/\//i.test(t);
      qrItems.push({
        text: t,
        isOtp,
        filename: img.filename,
        previewDataUrl: img.data.length <= MAX_PREVIEW_BYTES ? dataUrl(img) : undefined,
      });
    }
  }
  // 正文里直接给出的 otpauth 链接（密钥设置邮件）
  for (const m of text.match(OTP_URI_RE) ?? []) {
    if (seenQr.has(m)) continue;
    seenQr.add(m);
    qrItems.push({ text: m, isOtp: true });
  }

  const tags = detectSecurityTags(raw.subject, text);
  if (qrItems.some((q) => q.isOtp) && !tags.includes('双重验证')) tags.push('双重验证');

  return {
    id: `${raw.accountId}:${raw.id}`,
    accountId: raw.accountId,
    accountLabel: raw.accountLabel,
    provider: raw.provider,
    fromName: raw.fromName,
    fromEmail: raw.fromEmail,
    serviceName: detectServiceName(raw.fromName, raw.fromEmail, raw.subject),
    subject: raw.subject || '（无主题）',
    snippet: text.replace(/\s+/g, ' ').slice(0, 120),
    date: raw.date,
    codes: extractVerificationCodes(raw.subject, text),
    qrItems,
    securityTags: tags,
    actionLinks: extractActionLinks(text, raw.html),
    hasImages: images.length > 0,
    bodyText: text.slice(0, 6000),
    imagePreviews: images
      .filter((i) => i.data.length <= MAX_PREVIEW_BYTES)
      .slice(0, 3)
      .map((i) => ({ filename: i.filename, dataUrl: dataUrl(i) })),
  };
}
