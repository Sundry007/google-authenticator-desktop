import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VaultStore } from '../src/main/core/vaultStore';
import type { DpapiProtector, MailAccountSecret } from '../src/main/core/vaultCrypto';
import type { RawMail } from '../src/main/core/mailAnalyzer';
import { GmailClient, parseFromHeader } from '../src/main/services/gmailClient';
import { explainImapError, guessPresetByEmail, IMAP_PRESETS } from '../src/main/services/imapClient';
import { AuthExpiredError } from '../src/main/services/googleOAuth';
import { MailManager } from '../src/main/services/mailManager';
import type { FetchLike } from '../src/main/services/netClient';
import type { MailStateSnapshot, NewImapAccountInput } from '../src/shared/types';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const b64url = (s: string | Buffer) => Buffer.from(s).toString('base64url');

describe('GmailClient', () => {
  const messageBody = {
    id: 'm1',
    internalDate: '1700000000000',
    payload: {
      mimeType: 'multipart/mixed',
      headers: [
        { name: 'From', value: '"GitHub" <noreply@github.com>' },
        { name: 'Subject', value: 'Your verification code' },
      ],
      parts: [
        { mimeType: 'text/plain', body: { data: b64url('验证码：123456') } },
        { mimeType: 'text/html', body: { data: b64url('<p>验证码：123456</p>') } },
        { mimeType: 'image/png', filename: 'qr.png', body: { attachmentId: 'att1', size: 10 } },
        { mimeType: 'image/png', filename: 'inline.png', body: { data: b64url('PNGDATA'), size: 7 } },
      ],
    },
  };

  const okFetch: FetchLike = async (input) => {
    const url = new URL(input);
    if (url.pathname.endsWith('/messages') ) {
      expect(url.searchParams.get('q')).toBe('in:inbox');
      return json({ messages: [{ id: 'm1' }] });
    }
    if (url.pathname.endsWith('/messages/m1')) return json(messageBody);
    if (url.pathname.endsWith('/attachments/att1')) return json({ data: b64url('ATTACHDATA') });
    return json({}, 404);
  };

  it('解析正文、内联图与附件图', async () => {
    const mails = await new GmailClient(okFetch).listRecentMessages('tok');
    expect(mails).toHaveLength(1);
    const m = mails[0];
    expect(m).toMatchObject({ id: 'm1', fromName: 'GitHub', fromEmail: 'noreply@github.com', subject: 'Your verification code', date: 1700000000000 });
    expect(m.text).toBe('验证码：123456');
    expect(m.html).toContain('<p>');
    expect(m.images.map((i) => i.data.toString())).toEqual(['ATTACHDATA', 'PNGDATA']);
  });

  it('401 抛出 AuthExpiredError', async () => {
    const f: FetchLike = async () => json({ error: {} }, 401);
    await expect(new GmailClient(f).listRecentMessages('t')).rejects.toBeInstanceOf(AuthExpiredError);
  });

  it('403 未启用 Gmail API 与缺少权限给出中文引导', async () => {
    const off: FetchLike = async () => json({ error: { errors: [{ reason: 'accessNotConfigured' }], message: 'Gmail API has not been used' } }, 403);
    await expect(new GmailClient(off).listRecentMessages('t')).rejects.toThrow('启用 Gmail API');
    const scope: FetchLike = async () => json({ error: { errors: [{ reason: 'insufficientPermissions' }] } }, 403);
    await expect(new GmailClient(scope).listRecentMessages('t')).rejects.toThrow('重新授权');
  });

  it('解析 From 头', () => {
    expect(parseFromHeader('Foo Bar <a@b.com>')).toEqual({ name: 'Foo Bar', email: 'a@b.com' });
    expect(parseFromHeader('a@b.com')).toEqual({ name: '', email: 'a@b.com' });
  });
});

describe('IMAP 预设与错误翻译', () => {
  it('常用邮箱预设齐全且主机正确', () => {
    expect(IMAP_PRESETS.qq).toMatchObject({ host: 'imap.qq.com', port: 993, secure: true });
    expect(IMAP_PRESETS['163'].host).toBe('imap.163.com');
    expect(IMAP_PRESETS.gmail.host).toBe('imap.gmail.com');
    expect(IMAP_PRESETS.outlook.host).toBe('outlook.office365.com');
    expect(Object.keys(IMAP_PRESETS)).toHaveLength(10);
  });

  it('按邮箱域名猜测预设', () => {
    expect(guessPresetByEmail('a@qq.com')).toBe('qq');
    expect(guessPresetByEmail('a@126.com')).toBe('126');
    expect(guessPresetByEmail('a@icloud.com')).toBe('icloud');
    expect(guessPresetByEmail('a@unknown.org')).toBeNull();
  });

  it('错误翻译为中文', () => {
    expect(explainImapError({ authenticationFailed: true, message: 'Command failed' }).message).toContain('授权码');
    expect(explainImapError({ message: 'Unsafe Login. Please contact kefu@188.com' }).message).toContain('授权码');
    expect(explainImapError({ code: 'ETIMEDOUT', message: 'connect ETIMEDOUT' }).message).toContain('超时');
    expect(explainImapError({ code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND x' }).message).toContain('无法连接');
  });
});

// ---------- MailManager ----------
const protector: DpapiProtector = {
  isAvailable: () => true,
  encrypt: (b) => Buffer.from(b.map((x) => x ^ 0x5a)),
  decrypt: (b) => Buffer.from(b.map((x) => x ^ 0x5a)),
};

const raw = (accountId: string, id: string, date: number, text: string): RawMail => ({
  id,
  accountId,
  accountLabel: accountId,
  provider: 'imap',
  fromName: 'Svc',
  fromEmail: 'no-reply@svc.com',
  subject: `主题 ${id}`,
  date,
  text,
  images: [],
});

describe('MailManager', () => {
  let dir: string;
  let file: string;
  let store: VaultStore;
  let events: MailStateSnapshot[];
  let gmailAuthorized: boolean;
  let imapMails: Record<string, RawMail[] | Error>;
  let mgr: MailManager;
  const input = (email: string): NewImapAccountInput => ({ email, password: 'secret-auth-code', host: 'imap.example.com', port: 993, secure: true });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'mailmgr-'));
    file = join(dir, 'vault.json');
    store = new VaultStore(file, protector);
    store.load();
    events = [];
    gmailAuthorized = false;
    imapMails = {};
    mgr = new MailManager({
      store,
      sync: {
        hasGmailScope: () => gmailAuthorized,
        getConnectedEmail: () => 'me@gmail.com',
        withAccessToken: (fn) => fn('tok'),
        signIn: async () => {
          gmailAuthorized = true;
          return {} as never;
        },
      },
      fetchGmail: async () => [raw('x', 'g1', 3000, '验证码 111222')],
      fetchImap: async (acc: MailAccountSecret) => {
        const r = imapMails[acc.email];
        if (r instanceof Error) throw r;
        return r ?? [];
      },
      testImap: async (i) => {
        if (i.password === 'bad') throw new Error('登录失败');
        return { inboxTotal: 42 };
      },
      qrScanner: async () => [],
      onStateChanged: (s) => events.push(s),
    });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('添加前先测试连接；失败不保存；成功后密码仅加密落盘且不进入视图', async () => {
    await expect(mgr.addImapAccount({ ...input('a@x.com'), password: 'bad' })).rejects.toThrow('登录失败');
    expect(mgr.getState().accounts).toHaveLength(0);

    imapMails['a@x.com'] = [raw('?', '1', 1000, '验证码 482910')];
    const view = await mgr.addImapAccount(input('a@x.com'));
    expect(JSON.stringify(view)).not.toContain('secret-auth-code');
    expect(JSON.stringify(mgr.getState())).not.toContain('secret-auth-code');
    expect(readFileSync(file, 'utf8')).not.toContain('secret-auth-code');
    await expect(mgr.addImapAccount(input('A@x.com'))).rejects.toThrow('已添加');
  });

  it('参数校验', async () => {
    await expect(mgr.testImapAccount({ ...input('bad-email') })).rejects.toThrow('邮箱地址');
    await expect(mgr.testImapAccount({ ...input('a@x.com'), password: '' })).rejects.toThrow('授权码');
    await expect(mgr.testImapAccount({ ...input('a@x.com'), port: 70000 })).rejects.toThrow('端口');
    await expect(mgr.testImapAccount(input('a@x.com'))).resolves.toEqual({ inboxTotal: 42 });
  });

  it('刷新：合并多个邮箱并按时间倒序，单个邮箱出错不影响其他邮箱', async () => {
    await mgr.addImapAccount(input('a@x.com'));
    await mgr.addImapAccount(input('b@x.com'));
    imapMails['a@x.com'] = [raw('?', '1', 1000, '验证码 482910'), raw('?', '2', 5000, 'hello')];
    imapMails['b@x.com'] = new Error('收信炸了');
    gmailAuthorized = true;

    const s = await mgr.refresh();
    expect(s.messages.map((m) => m.date)).toEqual([5000, 3000, 1000]);
    expect(s.messages.find((m) => m.date === 1000)?.codes).toEqual(['482910']);
    expect(s.accounts.find((a) => a.email === 'b@x.com')?.lastError).toBe('收信炸了');
    expect(s.accounts.find((a) => a.email === 'a@x.com')?.lastError).toBeNull();
    expect(s.gmailAuthorized).toBe(true);
    expect(s.accounts[0]).toMatchObject({ provider: 'gmail_oauth', email: 'me@gmail.com' });
    expect(s.syncing).toBe(false);
    expect(events.some((e) => e.syncing)).toBe(true);
  });

  it('删除邮箱同时清理其邮件', async () => {
    const v = await mgr.addImapAccount(input('a@x.com'));
    imapMails['a@x.com'] = [raw('?', '1', 1000, 'x')];
    await mgr.refresh();
    expect(mgr.getState().messages).toHaveLength(1);
    mgr.removeImapAccount(v.id);
    expect(mgr.getState().messages).toHaveLength(0);
    expect(mgr.getState().accounts).toHaveLength(0);
  });

  it('clearCache 清空邮件缓存', async () => {
    await mgr.addImapAccount(input('a@x.com'));
    imapMails['a@x.com'] = [raw('?', '1', 1000, 'x')];
    await mgr.refresh();
    mgr.clearCache();
    const s = mgr.getState();
    expect(s.messages).toHaveLength(0);
    expect(s.lastRefreshAt).toBeNull();
  });

  it('授权 Gmail 后出现 Gmail 账号', async () => {
    await mgr.authorizeGmail();
    expect(mgr.getState().gmailAuthorized).toBe(true);
  });

  it('主密码模式锁定后：状态为空，且不可读取邮箱', async () => {
    const pwFile = join(dir, 'pw.json');
    const pwStore = new VaultStore(pwFile, protector);
    pwStore.load();
    pwStore.enablePasswordMode('1234');
    const m = new MailManager({
      store: pwStore,
      sync: { hasGmailScope: () => false, getConnectedEmail: () => '', withAccessToken: (fn) => fn('t'), signIn: async () => ({}) as never },
      fetchGmail: async () => [],
      fetchImap: async () => [raw('?', '1', 1, 'x')],
      testImap: async () => ({ inboxTotal: 1 }),
      qrScanner: async () => [],
      onStateChanged: () => undefined,
    });
    await m.addImapAccount(input('a@x.com'));
    await m.refresh();
    expect(m.getState().messages).toHaveLength(1);
    pwStore.lock();
    m.clearCache();
    expect(m.getState()).toMatchObject({ accounts: [], messages: [] });
    pwStore.unlockWithPassword('1234');
    expect(m.getState().accounts).toHaveLength(1);
  });
});
