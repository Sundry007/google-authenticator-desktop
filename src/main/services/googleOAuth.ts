/** Google OAuth 2.0（桌面应用：系统浏览器 + 127.0.0.1 回环 + PKCE） */
import { createHash, randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FetchLike } from './netClient';

export const GOOGLE_SCOPES = 'openid email profile https://www.googleapis.com/auth/drive.appdata';
export const GMAIL_READONLY_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
export const GOOGLE_SCOPES_WITH_GMAIL = `${GOOGLE_SCOPES} ${GMAIL_READONLY_SCOPE}`;
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';

/** 授权已失效（刷新令牌被撤销/过期），需要重新登录 */
export class AuthExpiredError extends Error {
  constructor(message = 'Google 登录授权已失效，请重新登录') {
    super(message);
    this.name = 'AuthExpiredError';
  }
}

export interface GoogleTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  email: string;
  name: string;
  /** 本次授权实际获得的权限（空格分隔） */
  grantedScopes: string;
}

/** 解析 Google Cloud 控制台下载的 OAuth 客户端 JSON */
export function parseGoogleClientJson(rawJson: string): { clientId: string; clientSecret: string } {
  let obj: Record<string, { client_id?: string; client_secret?: string } | undefined>;
  try {
    obj = JSON.parse(rawJson);
  } catch {
    throw new Error('凭据文件不是有效的 JSON');
  }
  const c = obj.installed ?? obj.web;
  if (!c) throw new Error('凭据文件中没有 installed（桌面应用）或 web 配置，请确认下载的是 OAuth 客户端 JSON');
  if (!c.client_id) throw new Error('凭据文件缺少 client_id');
  if (!c.client_secret) throw new Error('凭据文件缺少 client_secret');
  return { clientId: c.client_id.trim(), clientSecret: c.client_secret.trim() };
}

/** 生成 PKCE verifier 与 S256 challenge */
export function generatePkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

const form = (data: Record<string, string>) => new URLSearchParams(data).toString();

async function postToken(fetchFn: FetchLike, data: Record<string, string>): Promise<Record<string, unknown>> {
  const res = await fetchFn(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form(data),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    if (json.error === 'invalid_grant') throw new AuthExpiredError();
    const desc = (json.error_description as string) || (json.error as string) || `HTTP ${res.status}`;
    throw new Error(`Google 令牌请求失败：${desc}`);
  }
  return json;
}

/** 用刷新令牌换取新的访问令牌 */
export async function refreshAccessToken(opts: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  fetchFn: FetchLike;
}): Promise<{ accessToken: string; expiresAt: number }> {
  const json = await postToken(opts.fetchFn, {
    client_id: opts.clientId,
    client_secret: opts.clientSecret,
    refresh_token: opts.refreshToken,
    grant_type: 'refresh_token',
  });
  return {
    accessToken: json.access_token as string,
    expiresAt: Date.now() + (Number(json.expires_in) || 3600) * 1000,
  };
}

const page = (title: string, body: string, ok: boolean) =>
  `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>谷歌验证器</title></head>` +
  `<body style="margin:0;height:100vh;display:grid;place-items:center;background:#f0f4f9;color:#1f1f1f;font-family:'Segoe UI','Microsoft YaHei',sans-serif">` +
  `<div style="text-align:center;max-width:420px;padding:36px 32px;background:#fff;border-radius:28px;box-shadow:0 1px 3px rgba(60,64,67,.15)">` +
  `<div style="width:56px;height:56px;margin:0 auto;border-radius:50%;display:grid;place-items:center;font-size:28px;color:#fff;background:${ok ? '#188038' : '#d93025'}">${ok ? '✔' : '✖'}</div>` +
  `<h2 style="margin:16px 0 8px;font-weight:500;color:#0b57d0">${title}</h2><p style="color:#444746;line-height:1.6;margin:0">${body}</p></div></body></html>`;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** 启动回环授权流程，返回结果 Promise 与取消函数 */
export function startLoopbackAuthFlow(opts: {
  clientId: string;
  clientSecret: string;
  fetchFn: FetchLike;
  openUrl: (url: string) => Promise<void> | void;
  timeoutMs?: number;
  /** 申请的权限，默认仅 Drive 应用私有数据 */
  scopes?: string;
}): { promise: Promise<GoogleTokens>; cancel: () => void } {
  const scopes = opts.scopes ?? GOOGLE_SCOPES;
  const { verifier, challenge } = generatePkce();
  const state = randomBytes(16).toString('hex');
  let cancelFn: () => void = () => {};

  const promise = new Promise<GoogleTokens>((resolve, reject) => {
    let finished = false;
    let port = 0;
    const server = http.createServer();
    const timer = setTimeout(() => finish(new Error('等待 Google 授权超时，请重新登录')), opts.timeoutMs ?? 5 * 60_000);

    function finish(err: Error | null, tokens?: GoogleTokens): void {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      server.close();
      server.closeAllConnections();
      if (err) reject(err);
      else resolve(tokens!);
    }
    cancelFn = () => finish(new Error('已取消登录'));

    server.on('request', (req, res) => {
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
      if (url.pathname !== '/callback') {
        res.writeHead(404).end();
        return;
      }
      const html = (status: number, title: string, body: string, ok = false) => {
        res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
        res.end(page(title, body, ok));
      };
      const error = url.searchParams.get('error');
      if (error) {
        html(200, '授权未完成', `Google 返回：${escapeHtml(error)}。可以关闭此页面并回到应用重试。`);
        finish(new Error(error === 'access_denied' ? '你已拒绝或取消了 Google 授权' : `Google 授权失败：${error}`));
        return;
      }
      if (url.searchParams.get('state') !== state) {
        // 伪造或过期的回调：拒绝但不终止正在进行的流程
        html(400, '请求无效', '授权状态校验失败，请回到应用重新登录。');
        return;
      }
      const code = url.searchParams.get('code');
      if (!code) {
        html(400, '请求无效', '缺少授权码。');
        return;
      }
      void (async () => {
        try {
          const json = await postToken(opts.fetchFn, {
            client_id: opts.clientId,
            client_secret: opts.clientSecret,
            code,
            code_verifier: verifier,
            redirect_uri: `http://127.0.0.1:${port}/callback`,
            grant_type: 'authorization_code',
          });
          if (!json.refresh_token) throw new Error('Google 未返回刷新令牌，请重试并同意全部授权项');
          const info = await opts.fetchFn(USERINFO_URL, { headers: { Authorization: `Bearer ${json.access_token as string}` } });
          const u = (await info.json().catch(() => ({}))) as { email?: string; name?: string };
          const tokens: GoogleTokens = {
            accessToken: json.access_token as string,
            refreshToken: json.refresh_token as string,
            expiresAt: Date.now() + (Number(json.expires_in) || 3600) * 1000,
            email: u.email ?? '',
            name: u.name ?? u.email ?? '',
            grantedScopes: typeof json.scope === 'string' && json.scope ? json.scope : scopes,
          };
          html(200, '登录成功', '已完成 Google 授权，可以关闭此页面回到谷歌验证器。', true);
          finish(null, tokens);
        } catch (e) {
          html(500, '登录失败', escapeHtml((e as Error).message));
          finish(e as Error);
        }
      })();
    });

    server.on('error', (e) => finish(e));
    server.listen(0, '127.0.0.1', () => {
      port = (server.address() as AddressInfo).port;
      const authUrl =
        AUTH_URL +
        '?' +
        form({
          client_id: opts.clientId,
          redirect_uri: `http://127.0.0.1:${port}/callback`,
          response_type: 'code',
          scope: scopes,
          access_type: 'offline',
          prompt: 'consent select_account',
          code_challenge: challenge,
          code_challenge_method: 'S256',
          state,
        });
      Promise.resolve(opts.openUrl(authUrl)).catch((e) => finish(e as Error));
    });
  });

  return { promise, cancel: () => cancelFn() };
}
