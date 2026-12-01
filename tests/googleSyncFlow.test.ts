import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VaultStore } from '../src/main/core/vaultStore';
import type { DpapiProtector } from '../src/main/core/vaultCrypto';
import { SyncPassphraseError } from '../src/main/core/syncCrypto';
import { AuthExpiredError, generatePkce, parseGoogleClientJson, startLoopbackAuthFlow } from '../src/main/services/googleOAuth';
import { SyncManager } from '../src/main/services/syncManager';
import type { FetchLike } from '../src/main/services/netClient';
import type { GoogleSyncStatus } from '../src/shared/types';

const protector: DpapiProtector = {
  isAvailable: () => true,
  encrypt: (b) => Buffer.from(b.map((x) => x ^ 0x5a)),
  decrypt: (b) => Buffer.from(b.map((x) => x ^ 0x5a)),
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** 模拟 Google OAuth 令牌端点、userinfo 与 Drive appDataFolder */
class MockGoogle {
  validAccess = new Set<string>();
  refreshRevoked = false;
  file: { id: string; content: string } | null = null;
  refreshCount = 0;
  private seq = 0;
  lastAuthCodeParams: URLSearchParams | null = null;

  fetch: FetchLike = async (input, init) => {
    const url = new URL(input);
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    if (url.origin === 'https://oauth2.googleapis.com' && url.pathname === '/token') {
      const p = new URLSearchParams(String(init?.body));
      if (p.get('grant_type') === 'authorization_code') {
        this.lastAuthCodeParams = p;
        if (p.get('code') !== 'good-code' || !p.get('code_verifier')) return json({ error: 'invalid_grant' }, 400);
        const at = `at-${++this.seq}`;
        this.validAccess.add(at);
        return json({ access_token: at, refresh_token: 'rt-1', expires_in: 3600 });
      }
      this.refreshCount++;
      if (this.refreshRevoked || p.get('refresh_token') !== 'rt-1') return json({ error: 'invalid_grant', error_description: 'revoked' }, 400);
      const at = `at-${++this.seq}`;
      this.validAccess.add(at);
      return json({ access_token: at, expires_in: 3600 });
    }
    const auth = headers.get('Authorization')?.replace('Bearer ', '') ?? '';
    if (!this.validAccess.has(auth)) return json({ error: { message: 'Invalid Credentials' } }, 401);
    if (url.origin === 'https://openidconnect.googleapis.com') return json({ email: 'me@gmail.com', name: '测试用户' });
    if (url.pathname === '/drive/v3/files' && method === 'GET') {
      return json({ files: this.file ? [{ id: this.file.id, modifiedTime: 'now' }] : [] });
    }
    const m = /\/files\/([^/?]+)/.exec(url.pathname);
    if (method === 'GET' && m) {
      if (!this.file || this.file.id !== m[1]) return json({ error: { message: 'not found' } }, 404);
      return new Response(this.file.content, { status: 200 });
    }
    if (method === 'POST' && url.pathname === '/upload/drive/v3/files') {
      const body = String(init?.body);
      const content = /Content-Type: application\/json\r\n\r\n([\s\S]*)\r\n--[^\r\n]+--$/.exec(body)![1];
      this.file = { id: 'file-1', content };
      return json({ id: 'file-1', modifiedTime: 'now' });
    }
    if (method === 'PATCH' && m) {
      if (!this.file || this.file.id !== m[1]) return json({ error: { message: 'not found' } }, 404);
      this.file.content = String(init?.body);
      return json({ id: 'file-1', modifiedTime: 'now' });
    }
    return json({ error: { message: 'unhandled ' + method + ' ' + input } }, 500);
  };
}

describe('OAuth 工具', () => {
  it('解析 Google 凭据 JSON（installed / web）并拒绝非法文件', () => {
    expect(parseGoogleClientJson(JSON.stringify({ installed: { client_id: 'a.apps.googleusercontent.com', client_secret: 'S' } }))).toEqual({
      clientId: 'a.apps.googleusercontent.com',
      clientSecret: 'S',
    });
    expect(parseGoogleClientJson(JSON.stringify({ web: { client_id: 'w', client_secret: 'x' } })).clientId).toBe('w');
    expect(() => parseGoogleClientJson('nope')).toThrow('不是有效的 JSON');
    expect(() => parseGoogleClientJson('{}')).toThrow('installed');
    expect(() => parseGoogleClientJson(JSON.stringify({ installed: { client_id: 'a' } }))).toThrow('client_secret');
  });

  it('PKCE challenge 为 verifier 的 SHA-256 base64url', () => {
    const { verifier, challenge } = generatePkce();
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
    expect(verifier.length).toBeGreaterThanOrEqual(43);
  });

  it('回环授权：拦截错误 state，随后用正确 state 换取令牌并取得用户信息', async () => {
    const g = new MockGoogle();
    let authUrl = '';
    const flow = startLoopbackAuthFlow({ clientId: 'cid', clientSecret: 'sec', fetchFn: g.fetch, openUrl: (u) => void (authUrl = u) });
    for (let i = 0; i < 50 && !authUrl; i++) await sleep(20);
    const u = new URL(authUrl);
    expect(u.origin + u.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('access_type')).toBe('offline');
    expect(u.searchParams.get('scope')).toContain('drive.appdata');
    const redirect = u.searchParams.get('redirect_uri')!;
    expect(redirect).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);

    const bad = await fetch(`${redirect}?code=good-code&state=forged`);
    expect(bad.status).toBe(400);
    const ok = await fetch(`${redirect}?code=good-code&state=${u.searchParams.get('state')}`);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toContain('登录成功');

    const t = await flow.promise;
    expect(t).toMatchObject({ refreshToken: 'rt-1', email: 'me@gmail.com', name: '测试用户' });
    expect(g.lastAuthCodeParams!.get('redirect_uri')).toBe(redirect);
    expect(createHash('sha256').update(g.lastAuthCodeParams!.get('code_verifier')!).digest('base64url')).toBe(u.searchParams.get('code_challenge'));
  });

  it('用户拒绝授权与主动取消都会终止流程', async () => {
    const g = new MockGoogle();
    let authUrl = '';
    const flow = startLoopbackAuthFlow({ clientId: 'c', clientSecret: 's', fetchFn: g.fetch, openUrl: (u) => void (authUrl = u) });
    for (let i = 0; i < 50 && !authUrl; i++) await sleep(20);
    const redirect = new URL(authUrl).searchParams.get('redirect_uri')!;
    void fetch(`${redirect}?error=access_denied`);
    await expect(flow.promise).rejects.toThrow('拒绝或取消');

    let url2 = '';
    const f2 = startLoopbackAuthFlow({ clientId: 'c', clientSecret: 's', fetchFn: g.fetch, openUrl: (u) => void (url2 = u) });
    for (let i = 0; i < 50 && !url2; i++) await sleep(20);
    f2.cancel();
    await expect(f2.promise).rejects.toThrow('已取消登录');
  });
});

describe('Google Drive 双向同步（两台设备）', () => {
  let dir: string;
  let g: MockGoogle;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'deskauth-sync-'));
    g = new MockGoogle();
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function device(name: string) {
    const store = new VaultStore(join(dir, name + '.json'), protector);
    store.load();
    g.validAccess.add('at-0');
    store.updateSyncSecrets({
      clientId: 'cid.apps.googleusercontent.com',
      clientSecret: 'sec',
      refreshToken: 'rt-1',
      accessToken: 'at-0',
      expiresAt: Date.now() + 3600_000,
      email: 'me@gmail.com',
    });
    const statuses: GoogleSyncStatus[] = [];
    let updated = 0;
    const sync = new SyncManager(store, {
      fetchFn: g.fetch,
      applyProxy: async () => undefined,
      openUrl: () => undefined,
      onStatusChanged: (s) => statuses.push(s),
      onAccountsUpdated: () => void updated++,
    });
    return { store, sync, statuses, get updated() { return updated; } };
  }

  const names = (s: VaultStore) => s.listAccountCodes().map((a) => `${a.issuer}/${a.name}`).sort();

  it('完整流程：上传 → 另一设备拉取 → 编辑/删除/新增传播 → 令牌刷新 → 口令保护 → 授权失效', async () => {
    const A = device('A');
    const B = device('B');
    A.store.addAccount({ issuer: 'GitHub', name: 'alice', secret: 'JBSWY3DPEHPK3PXP' });
    A.store.addAccount({ issuer: 'AWS', name: 'root', secret: 'GEZDGNBVGY3TQOJQ' });

    // 状态：已登录但未设置口令
    expect(A.sync.getStatus()).toMatchObject({ connected: true, hasPassphrase: false, state: 'need_passphrase', configured: true });
    expect(A.sync.getStatus().clientIdPreview).toContain('…');
    await expect(A.sync.syncNow()).rejects.toThrow('同步口令');
    await expect(A.sync.setPassphrase('123', false)).rejects.toThrow('至少需要');

    // 1) A 首次上传
    const s1 = await A.sync.setPassphrase('secret-pass', false);
    expect(s1.uploaded).toBe(true);
    expect(g.file).not.toBeNull();
    expect(g.file!.content).not.toContain('JBSWY3DPEHPK3PXP');
    expect(A.sync.getStatus()).toMatchObject({ hasPassphrase: true, state: 'idle', lastError: null });
    expect(A.sync.getStatus().lastSyncAt).not.toBeNull();

    // 2) B 用错误口令：失败、不保存口令、不覆盖云端
    const before = g.file!.content;
    await expect(B.sync.setPassphrase('wrong-pass', false)).rejects.toBeInstanceOf(SyncPassphraseError);
    expect(B.sync.getStatus()).toMatchObject({ hasPassphrase: false, state: 'need_passphrase' });
    expect(g.file!.content).toBe(before);
    expect(B.store.listAccountCodes()).toHaveLength(0);

    // 3) B 用正确口令：拉取 2 个账号
    const s3 = await B.sync.setPassphrase('secret-pass', false);
    expect(s3).toMatchObject({ added: 2, uploaded: false });
    expect(names(B.store)).toEqual(['AWS/root', 'GitHub/alice']);
    expect(B.updated).toBe(1);

    // 4) B 编辑、删除、新增，同步；A 再同步后一致
    await sleep(5);
    const gh = B.store.listAccountCodes().find((a) => a.issuer === 'GitHub')!;
    const aws = B.store.listAccountCodes().find((a) => a.issuer === 'AWS')!;
    B.store.updateAccount(gh.id, { note: '工作账号' });
    B.store.deleteAccount(aws.id);
    B.store.addAccount({ issuer: 'Cloudflare', name: 'me', secret: 'MFRGGZDFMZTWQ2LK' });
    const sB = await B.sync.syncNow();
    expect(sB.uploaded).toBe(true);

    const sA = await A.sync.syncNow();
    expect(sA).toMatchObject({ added: 1, updated: 1, deleted: 1 });
    expect(names(A.store)).toEqual(['Cloudflare/me', 'GitHub/alice']);
    expect(A.store.listAccountCodes().find((a) => a.issuer === 'GitHub')!.note).toBe('工作账号');
    expect(A.updated).toBeGreaterThanOrEqual(1);

    // 无变化时再次同步不上传
    expect((await A.sync.syncNow()).uploaded).toBe(false);

    // 5) 访问令牌过期 → 自动刷新
    A.store.updateSyncSecrets({ expiresAt: Date.now() - 1000 });
    const refreshBefore = g.refreshCount;
    await A.sync.syncNow();
    expect(g.refreshCount).toBe(refreshBefore + 1);

    // 6) 令牌在服务端被撤销但本地未过期（401）→ 重试刷新
    g.validAccess.clear();
    await A.sync.syncNow();
    expect(g.refreshCount).toBe(refreshBefore + 2);

    // 7) 更换口令：A 以新口令覆盖云端，B 旧口令同步失败并提示重新输入
    await A.sync.setPassphrase('brand-new-pass', true);
    await expect(B.sync.syncNow()).rejects.toBeInstanceOf(SyncPassphraseError);
    expect(B.sync.getStatus().state).toBe('need_passphrase');
    await B.sync.setPassphrase('brand-new-pass', false);
    expect(B.sync.getStatus()).toMatchObject({ state: 'idle', hasPassphrase: true });
    expect(names(B.store)).toEqual(['Cloudflare/me', 'GitHub/alice']);

    // 8) 授权被撤销 → auth_expired
    g.refreshRevoked = true;
    g.validAccess.clear();
    await expect(A.sync.syncNow()).rejects.toBeInstanceOf(AuthExpiredError);
    expect(A.sync.getStatus()).toMatchObject({ state: 'auth_expired' });
    expect(A.sync.getStatus().lastError).toContain('重新登录');

    // 9) 退出登录：清除令牌但保留 Client 配置
    const out = A.sync.signOut();
    expect(out).toMatchObject({ connected: false, configured: true, hasPassphrase: false, state: 'idle' });
  });

  it('同步配置校验与代理设置', async () => {
    const A = device('P');
    await expect(A.sync.saveConfig({ clientId: 'bad-id', clientSecret: 'x' })).rejects.toThrow('格式不正确');
    await expect(A.sync.saveConfig({ proxyUrl: 'not a proxy!' })).rejects.toThrow('代理地址格式');
    const st = await A.sync.saveConfig({ proxyUrl: 'http://127.0.0.1:7890' });
    expect(st.proxyUrl).toBe('http://127.0.0.1:7890');
    const st2 = await A.sync.saveConfig({ clientId: 'x.apps.googleusercontent.com', clientSecret: 'y' });
    expect(st2.configured).toBe(true);
    expect(A.sync.setAuto(false).autoSync).toBe(false);
    // 状态中绝不包含密钥类字段
    expect(JSON.stringify(A.sync.getStatus())).not.toMatch(/rt-1|clientSecret|refreshToken|passphrase"/);
  });
});
