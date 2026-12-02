/** Gmail REST 客户端（只读，无 SDK）：拉取最近邮件并解析正文与图片 */
import type { RawMail, RawMailImage } from '../core/mailAnalyzer';
import { AuthExpiredError } from './googleOAuth';
import type { FetchLike } from './netClient';

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const MAX_IMAGES = 6;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const CONCURRENCY = 5;

interface GmailPart {
  mimeType?: string;
  filename?: string;
  headers?: Array<{ name: string; value: string }>;
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: GmailPart[];
}

interface GmailMessage {
  id: string;
  internalDate?: string;
  payload?: GmailPart;
}

const b64urlToBuffer = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/** 解析 `名称 <邮箱>` 形式的发件人 */
export function parseFromHeader(raw: string): { name: string; email: string } {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(raw);
  if (m) return { name: m[1].trim(), email: m[2].trim() };
  return { name: '', email: raw.trim() };
}

export class GmailClient {
  constructor(private readonly fetchFn: FetchLike) {}

  private async getJson<T>(token: string, url: string): Promise<T> {
    const res = await this.fetchFn(url, { headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 401) throw new AuthExpiredError();
    if (!res.ok) {
      let raw = '';
      try {
        raw = await res.text();
      } catch {
        /* 忽略 */
      }
      if (res.status === 403) {
        if (/accessNotConfigured|SERVICE_DISABLED|has not been used|is disabled/i.test(raw)) {
          throw new Error('该 Google Cloud 项目尚未启用 Gmail API，请在 Google Cloud 控制台的 API 库中搜索并启用 Gmail API 后重试');
        }
        if (/insufficientPermissions|insufficient authentication scopes|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i.test(raw)) {
          throw new Error('当前 Google 授权不包含读取邮件权限，请点击「授权读取 Gmail」重新授权');
        }
      }
      throw new Error(`读取 Gmail 失败（HTTP ${res.status}）`);
    }
    return (await res.json()) as T;
  }

  /** 拉取最近的邮件；query 为 Gmail 搜索语法（默认只看收件箱） */
  async listRecentMessages(token: string, opts: { maxResults?: number; query?: string } = {}): Promise<RawMail[]> {
    const max = Math.min(50, Math.max(1, opts.maxResults ?? 25));
    const q = opts.query?.trim() ? opts.query.trim() : 'in:inbox';
    const list = await this.getJson<{ messages?: Array<{ id: string }> }>(token, `${API}/messages?maxResults=${max}&q=${encodeURIComponent(q)}`);
    const ids = (list.messages ?? []).map((m) => m.id);
    const out: RawMail[] = new Array(ids.length);
    let next = 0;
    const worker = async () => {
      while (next < ids.length) {
        const i = next++;
        out[i] = await this.fetchOne(token, ids[i]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, ids.length) }, worker));
    return out.filter(Boolean);
  }

  private async fetchOne(token: string, id: string): Promise<RawMail> {
    const msg = await this.getJson<GmailMessage>(token, `${API}/messages/${id}?format=full`);
    const headers = msg.payload?.headers ?? [];
    const header = (n: string) => headers.find((h) => h.name.toLowerCase() === n)?.value ?? '';
    const from = parseFromHeader(header('from'));

    let text = '';
    let html = '';
    const imageRefs: Array<{ filename: string; mime: string; data?: string; attachmentId?: string; size: number }> = [];
    const walk = (p: GmailPart) => {
      const mime = (p.mimeType ?? '').toLowerCase();
      if (mime === 'text/plain' && p.body?.data && !p.filename) text += b64urlToBuffer(p.body.data).toString('utf8');
      else if (mime === 'text/html' && p.body?.data && !p.filename) html += b64urlToBuffer(p.body.data).toString('utf8');
      else if (mime.startsWith('image/') && (p.body?.data || p.body?.attachmentId)) {
        imageRefs.push({ filename: p.filename || `image-${imageRefs.length + 1}`, mime, data: p.body.data, attachmentId: p.body.attachmentId, size: p.body.size ?? 0 });
      }
      p.parts?.forEach(walk);
    };
    if (msg.payload) walk(msg.payload);

    const images: RawMailImage[] = [];
    for (const ref of imageRefs.slice(0, MAX_IMAGES)) {
      if (ref.size > MAX_IMAGE_BYTES) continue;
      try {
        let b64 = ref.data;
        if (!b64 && ref.attachmentId) {
          const att = await this.getJson<{ data?: string }>(token, `${API}/messages/${id}/attachments/${ref.attachmentId}`);
          b64 = att.data;
        }
        if (!b64) continue;
        const data = b64urlToBuffer(b64);
        if (data.length > 0 && data.length <= MAX_IMAGE_BYTES) images.push({ filename: ref.filename, mime: ref.mime, data });
      } catch (e) {
        if (e instanceof AuthExpiredError) throw e;
        /* 单张图片失败不影响整封邮件 */
      }
    }

    return {
      id,
      accountId: 'gmail_oauth',
      accountLabel: 'Gmail',
      provider: 'gmail_oauth',
      fromName: from.name,
      fromEmail: from.email,
      subject: header('subject'),
      date: Number(msg.internalDate) || Date.parse(header('date')) || Date.now(),
      text: text || undefined,
      html: html || undefined,
      images,
    };
  }
}
