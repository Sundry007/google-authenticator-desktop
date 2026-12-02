/** 通用 IMAP 只读收信客户端（imapflow + mailparser） */
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import type { ImapPresetId, NewImapAccountInput } from '../../shared/types';
import type { MailAccountSecret } from '../core/vaultCrypto';
import type { RawMail, RawMailImage } from '../core/mailAnalyzer';

export interface ImapPreset {
  id: ImapPresetId;
  label: string;
  host: string;
  port: number;
  secure: boolean;
  /** 获取授权码/应用密码的简短提示 */
  hint: string;
  /** 邮箱域名匹配，用于输入地址时自动选择预设 */
  domains: string[];
}

export const IMAP_PRESETS: Record<ImapPresetId, ImapPreset> = {
  qq: { id: 'qq', label: 'QQ 邮箱', host: 'imap.qq.com', port: 993, secure: true, hint: '需在 QQ 邮箱网页版「设置 → 账号」开启 IMAP，并使用生成的「授权码」而不是 QQ 密码', domains: ['qq.com', 'foxmail.com'] },
  '163': { id: '163', label: '163 邮箱', host: 'imap.163.com', port: 993, secure: true, hint: '需在网易邮箱「设置 → POP3/SMTP/IMAP」开启 IMAP，并使用「客户端授权码」', domains: ['163.com'] },
  '126': { id: '126', label: '126 邮箱', host: 'imap.126.com', port: 993, secure: true, hint: '需在网易邮箱「设置 → POP3/SMTP/IMAP」开启 IMAP，并使用「客户端授权码」', domains: ['126.com'] },
  yeah: { id: 'yeah', label: 'Yeah 邮箱', host: 'imap.yeah.net', port: 993, secure: true, hint: '需开启 IMAP 并使用「客户端授权码」', domains: ['yeah.net'] },
  gmail: { id: 'gmail', label: 'Gmail', host: 'imap.gmail.com', port: 993, secure: true, hint: '需开启两步验证后创建「应用专用密码」（也可直接用上方「授权读取 Gmail」）', domains: ['gmail.com', 'googlemail.com'] },
  outlook: { id: 'outlook', label: 'Outlook', host: 'outlook.office365.com', port: 993, secure: true, hint: '个人 Outlook/Hotmail 已限制密码登录，如失败请改用其他邮箱或企业账号', domains: ['outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'outlook.cn'] },
  icloud: { id: 'icloud', label: 'iCloud 邮箱', host: 'imap.mail.me.com', port: 993, secure: true, hint: '需在 Apple ID 官网创建「App 专用密码」', domains: ['icloud.com', 'me.com', 'mac.com'] },
  aliyun: { id: 'aliyun', label: '阿里邮箱', host: 'imap.aliyun.com', port: 993, secure: true, hint: '需开启 IMAP 服务，使用邮箱密码或独立密码', domains: ['aliyun.com'] },
  exmail_qq: { id: 'exmail_qq', label: '腾讯企业邮', host: 'imap.exmail.qq.com', port: 993, secure: true, hint: '需在企业邮「设置 → 收发信设置」开启 IMAP，并使用安全登录授权码', domains: ['exmail.qq.com'] },
  custom: { id: 'custom', label: '自定义', host: '', port: 993, secure: true, hint: '填写你的邮箱服务商提供的 IMAP 服务器地址与端口', domains: [] },
};

/** 按邮箱地址域名猜测预设，猜不到返回 null */
export function guessPresetByEmail(email: string): ImapPresetId | null {
  const domain = email.split('@')[1]?.toLowerCase();
  if (!domain) return null;
  for (const p of Object.values(IMAP_PRESETS)) if (p.domains.includes(domain)) return p.id;
  return null;
}

/** 将 imapflow / 网络异常翻译成清晰的中文提示 */
export function explainImapError(e: unknown): Error {
  const err = e as { message?: string; code?: string; responseText?: string; authenticationFailed?: boolean };
  const text = `${err?.message ?? ''} ${err?.responseText ?? ''} ${err?.code ?? ''}`;
  if (err?.authenticationFailed || /AUTHENTICATIONFAILED|authentication failed|invalid credentials|login failed|Unsafe Login|LOGIN Login error|535/i.test(text)) {
    return new Error('登录失败：请确认已在邮箱网页端开启 IMAP，并使用「授权码 / 应用专用密码」而不是登录密码');
  }
  if (/CONNECT_TIMEOUT|ETIMEDOUT|timed out|timeout/i.test(text)) return new Error('连接邮箱服务器超时，请检查网络、服务器地址与端口，或在设置中配置代理');
  if (/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|getaddrinfo|ECONNRESET|EPROXY|ProxyError/i.test(text)) {
    return new Error('无法连接邮箱服务器，请检查服务器地址、端口、网络或代理设置');
  }
  if (/certificate|SSL|TLS|ERR_SSL|wrong version/i.test(text)) return new Error('安全连接失败，请确认端口与「SSL/TLS」选项匹配（通常 993 端口需开启 SSL）');
  return new Error(err?.message ? `邮箱连接失败：${err.message}` : '邮箱连接失败');
}

const OVERSEAS_HOST_RE = /gmail\.com|googlemail\.com|outlook\.com|office365\.com|mail\.me\.com|hotmail\.com/i;

function normalizeProxy(url: string): string {
  const u = url.trim();
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(u) ? u : `http://${u}`;
}

/** 创建带兼容参数的 ImapFlow 客户端（163/126 需要 ID 命令，故始终提供 clientInfo） */
function createClient(cfg: { email: string; password: string; host: string; port: number; secure: boolean; preset?: ImapPresetId }, proxyUrl?: string): ImapFlow {
  const useProxy = !!proxyUrl?.trim() && (cfg.preset === 'gmail' || cfg.preset === 'outlook' || cfg.preset === 'icloud' || OVERSEAS_HOST_RE.test(cfg.host));
  return new ImapFlow({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.email, pass: cfg.password },
    logger: false,
    clientInfo: { name: 'DeskAuth', version: '1.1.0', vendor: 'DeskAuth' },
    connectionTimeout: 15_000,
    greetingTimeout: 12_000,
    socketTimeout: 25_000,
    ...(useProxy ? { proxy: normalizeProxy(proxyUrl!) } : {}),
  });
}

/** 测试连接：登录并读取收件箱邮件总数 */
export async function testImapConnection(input: NewImapAccountInput, proxyUrl?: string): Promise<{ inboxTotal: number }> {
  const client = createClient(input, proxyUrl);
  client.on('error', () => undefined); // 防止未处理的 error 事件使主进程崩溃
  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX', { readOnly: true });
    try {
      const mb = client.mailbox;
      return { inboxTotal: mb ? mb.exists : 0 };
    } finally {
      lock.release();
    }
  } catch (e) {
    throw explainImapError(e);
  } finally {
    await client.logout().catch(() => undefined);
  }
}

const MAX_IMAGES = 6;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const MAX_SOURCE_BYTES = 8 * 1024 * 1024;

/** 拉取收件箱最新的若干封邮件（只读） */
export async function fetchImapMessages(account: MailAccountSecret, opts: { maxResults?: number; proxyUrl?: string } = {}): Promise<RawMail[]> {
  const max = Math.min(50, Math.max(1, opts.maxResults ?? 25));
  const client = createClient(account, opts.proxyUrl);
  client.on('error', () => undefined);
  const out: RawMail[] = [];
  try {
    await client.connect();
    const lock = await client.getMailboxLock('INBOX', { readOnly: true });
    try {
      const total = client.mailbox ? client.mailbox.exists : 0;
      if (total === 0) return [];
      const range = `${Math.max(1, total - max + 1)}:*`;
      for await (const msg of client.fetch(range, { uid: true, internalDate: true, source: { maxLength: MAX_SOURCE_BYTES } })) {
        if (!msg.source) continue;
        try {
          const p = await simpleParser(msg.source);
          const images: RawMailImage[] = [];
          for (const a of p.attachments ?? []) {
            if (images.length >= MAX_IMAGES) break;
            if (/^image\//i.test(a.contentType) && a.content.length > 0 && a.content.length <= MAX_IMAGE_BYTES) {
              images.push({ filename: a.filename || `image-${images.length + 1}`, mime: a.contentType, data: a.content });
            }
          }
          const from = p.from?.value?.[0];
          const internal = msg.internalDate instanceof Date ? msg.internalDate.getTime() : Date.parse(String(msg.internalDate ?? ''));
          out.push({
            id: String(msg.uid),
            accountId: account.id,
            accountLabel: account.label,
            provider: 'imap',
            fromName: from?.name ?? '',
            fromEmail: from?.address ?? '',
            subject: p.subject ?? '',
            date: p.date?.getTime() ?? (Number.isFinite(internal) ? internal : Date.now()),
            text: typeof p.text === 'string' ? p.text : undefined,
            html: typeof p.html === 'string' ? p.html : undefined,
            images,
          });
        } catch {
          /* 单封解析失败不影响其他邮件 */
        }
      }
    } finally {
      lock.release();
    }
    return out;
  } catch (e) {
    throw explainImapError(e);
  } finally {
    await client.logout().catch(() => undefined);
  }
}
