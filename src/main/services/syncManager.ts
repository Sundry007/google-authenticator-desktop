/** Google 云同步编排：登录、令牌管理、端到端加密同步与自动同步调度 */
import type { GoogleSyncStatus, SyncResultSummary, SyncState } from '../../shared/types';
import { decryptCloudPayload, encryptCloudPayload, SyncPassphraseError } from '../core/syncCrypto';
import { mergeSyncSnapshots } from '../core/syncMerge';
import type { VaultStore } from '../core/vaultStore';
import { DriveNotFoundError, GoogleDriveAppDataClient } from './googleDriveClient';
import { AuthExpiredError, GMAIL_READONLY_SCOPE, GOOGLE_SCOPES_WITH_GMAIL, refreshAccessToken, startLoopbackAuthFlow } from './googleOAuth';
import type { FetchLike } from './netClient';

export interface SyncDeps {
  fetchFn: FetchLike;
  applyProxy: (proxyUrl: string) => Promise<void>;
  openUrl: (url: string) => Promise<void> | void;
  onStatusChanged: (status: GoogleSyncStatus) => void;
  onAccountsUpdated: () => void;
  /** 授权流程结束（成功或失败）后的回调，用于把应用窗口拉回前台 */
  onAuthComplete?: () => void;
}

const MIN_PASSPHRASE = 6;
const AUTO_DELAY_MS = 3000;
const PERIODIC_MS = 5 * 60_000;

export class SyncManager {
  private readonly drive: GoogleDriveAppDataClient;
  private state: SyncState = 'idle';
  private lastError: string | null = null;
  private signingIn = false;
  private cancelAuth: (() => void) | null = null;
  private syncing: Promise<SyncResultSummary> | null = null;
  private pending = false;
  private debounce: NodeJS.Timeout | null = null;
  private periodic: NodeJS.Timeout | null = null;

  constructor(
    private readonly store: VaultStore,
    private readonly deps: SyncDeps,
  ) {
    this.drive = new GoogleDriveAppDataClient(deps.fetchFn);
  }

  // ---------- 状态 ----------

  getStatus(): GoogleSyncStatus {
    const s = this.store.getSyncSecrets();
    const connected = !!s.refreshToken;
    const hasPassphrase = !!s.passphrase;
    const id = s.clientId ?? '';
    let state = this.state;
    if (connected && !hasPassphrase && state === 'idle') state = 'need_passphrase';
    return {
      configured: !!(s.clientId && s.clientSecret),
      connected,
      signingIn: this.signingIn,
      email: s.email ?? '',
      name: s.name ?? '',
      hasPassphrase,
      autoSync: this.store.getSettings().syncAutoEnabled,
      proxyUrl: this.store.getSettings().syncProxyUrl,
      clientIdPreview: id.length > 24 ? `${id.slice(0, 12)}…${id.slice(-10)}` : id,
      state,
      lastSyncAt: s.lastSyncAt ?? null,
      lastError: this.lastError,
    };
  }

  private emit(): void {
    this.deps.onStatusChanged(this.getStatus());
  }

  private setState(state: SyncState, error: string | null = null): void {
    this.state = state;
    this.lastError = error;
    this.emit();
  }

  // ---------- 配置 ----------

  /** 启动时应用已保存的代理设置 */
  async applySavedProxy(): Promise<void> {
    await this.deps.applyProxy(this.store.getSettings().syncProxyUrl);
  }

  async saveConfig(cfg: { clientId?: string; clientSecret?: string; proxyUrl?: string }): Promise<GoogleSyncStatus> {
    const cur = this.store.getSyncSecrets();
    if (cfg.clientId !== undefined || cfg.clientSecret !== undefined) {
      const clientId = (cfg.clientId ?? cur.clientId ?? '').trim();
      const clientSecret = (cfg.clientSecret ?? cur.clientSecret ?? '').trim();
      if (!clientId || !clientSecret) throw new Error('请同时填写 Client ID 与 Client Secret');
      if (!/\.apps\.googleusercontent\.com$/.test(clientId)) throw new Error('Client ID 格式不正确，应以 .apps.googleusercontent.com 结尾');
      if (clientId !== cur.clientId && cur.refreshToken) this.store.clearSyncAuth();
      this.store.updateSyncSecrets({ clientId, clientSecret });
    }
    if (cfg.proxyUrl !== undefined) {
      const proxy = cfg.proxyUrl.trim();
      if (proxy && !/^((https?|socks[45]?):\/\/)?[^\s/:]+(:\d+)?\/?$/i.test(proxy)) throw new Error('代理地址格式不正确，例如 http://127.0.0.1:7890');
      this.store.updateSettings({ syncProxyUrl: proxy });
      await this.deps.applyProxy(proxy);
    }
    this.emit();
    return this.getStatus();
  }

  /** 测试到 Google 的连通性；可临时使用传入的代理 */
  async testConnection(proxyUrl?: string): Promise<{ latencyMs: number }> {
    const saved = this.store.getSettings().syncProxyUrl;
    const temp = proxyUrl !== undefined && proxyUrl.trim() !== saved;
    if (temp) await this.deps.applyProxy(proxyUrl!.trim());
    try {
      const t0 = Date.now();
      const res = await this.deps.fetchFn('https://accounts.google.com/.well-known/openid-configuration');
      if (!res.ok) throw new Error(`Google 返回 HTTP ${res.status}`);
      await res.text();
      return { latencyMs: Date.now() - t0 };
    } finally {
      if (temp) await this.deps.applyProxy(saved);
    }
  }

  setAuto(enabled: boolean): GoogleSyncStatus {
    this.store.updateSettings({ syncAutoEnabled: enabled });
    this.emit();
    return this.getStatus();
  }

  // ---------- 登录 / 退出 ----------

  async signIn(opts?: { includeGmail?: boolean }): Promise<GoogleSyncStatus> {
    const s = this.store.getSyncSecrets();
    if (!s.clientId || !s.clientSecret) throw new Error('请先配置 Google Client ID 与 Client Secret');
    if (this.signingIn) throw new Error('正在等待浏览器授权，请先完成或取消');
    const flow = startLoopbackAuthFlow({
      clientId: s.clientId,
      clientSecret: s.clientSecret,
      fetchFn: this.deps.fetchFn,
      openUrl: this.deps.openUrl,
      scopes: opts?.includeGmail ? GOOGLE_SCOPES_WITH_GMAIL : undefined,
    });
    this.cancelAuth = flow.cancel;
    this.signingIn = true;
    this.emit();
    try {
      const t = await flow.promise;
      this.store.updateSyncSecrets({
        accessToken: t.accessToken,
        refreshToken: t.refreshToken,
        expiresAt: t.expiresAt,
        email: t.email,
        name: t.name,
        grantedScopes: t.grantedScopes,
        driveFileId: undefined,
      });
      this.state = 'idle';
      this.lastError = null;
    } finally {
      this.signingIn = false;
      this.cancelAuth = null;
      this.deps.onAuthComplete?.();
      this.emit();
    }
    if (this.store.getSyncSecrets().passphrase) await this.syncNow().catch(() => undefined);
    return this.getStatus();
  }

  cancelSignIn(): void {
    this.cancelAuth?.();
  }

  signOut(): GoogleSyncStatus {
    this.store.clearSyncAuth();
    this.state = 'idle';
    this.lastError = null;
    this.emit();
    return this.getStatus();
  }

  // ---------- 令牌 ----------

  private async getAccessToken(force = false): Promise<string> {
    const s = this.store.getSyncSecrets();
    if (!s.refreshToken || !s.clientId || !s.clientSecret) throw new Error('尚未登录 Google 账号');
    if (!force && s.accessToken && (s.expiresAt ?? 0) - 60_000 > Date.now()) return s.accessToken;
    const r = await refreshAccessToken({
      clientId: s.clientId,
      clientSecret: s.clientSecret,
      refreshToken: s.refreshToken,
      fetchFn: this.deps.fetchFn,
    });
    this.store.updateSyncSecrets({ accessToken: r.accessToken, expiresAt: r.expiresAt });
    return r.accessToken;
  }

  /** 带令牌执行；遇到 401 时强制刷新后重试一次 */
  private async withToken<T>(fn: (token: string) => Promise<T>): Promise<T> {
    const token = await this.getAccessToken();
    try {
      return await fn(token);
    } catch (e) {
      if (!(e instanceof AuthExpiredError)) throw e;
      return fn(await this.getAccessToken(true));
    }
  }

  // ---------- Gmail 支持（供 MailManager 使用） ----------

  /** 已登录且授权中包含 gmail.readonly */
  hasGmailScope(): boolean {
    const s = this.store.getSyncSecrets();
    return !!s.refreshToken && (s.grantedScopes ?? '').split(/\s+/).includes(GMAIL_READONLY_SCOPE);
  }

  getConnectedEmail(): string {
    return this.store.getSyncSecrets().email ?? '';
  }

  /** 公开的带令牌执行入口（自动刷新 + 401 重试一次） */
  withAccessToken<T>(fn: (token: string) => Promise<T>): Promise<T> {
    return this.withToken(fn);
  }

  // ---------- 同步 ----------

  /** 立即同步（并发时排队合并为一次后续同步） */
  syncNow(): Promise<SyncResultSummary> {
    if (this.syncing) {
      this.pending = true;
      return this.syncing;
    }
    const passphrase = this.store.getSyncSecrets().passphrase;
    if (!passphrase) {
      this.setState('need_passphrase', '请先设置同步口令');
      return Promise.reject(new Error('请先设置同步口令'));
    }
    return this.runExclusive(() => this.doSync(passphrase, passphrase, false));
  }

  /** 设置/验证/更换同步口令；验证通过后才保存 */
  async setPassphrase(passphrase: string, rotateRemote = false): Promise<SyncResultSummary> {
    if (passphrase.length < MIN_PASSPHRASE) throw new Error(`同步口令至少需要 ${MIN_PASSPHRASE} 个字符`);
    if (!this.store.getSyncSecrets().refreshToken) throw new Error('请先登录 Google 账号');
    await this.syncing?.catch(() => undefined);
    const old = this.store.getSyncSecrets().passphrase;
    const readPass = rotateRemote && old ? old : passphrase;
    const summary = await this.runExclusive(() => this.doSync(readPass, passphrase, rotateRemote));
    this.store.updateSyncSecrets({ passphrase });
    this.emit();
    return summary;
  }

  private async runExclusive(task: () => Promise<SyncResultSummary>): Promise<SyncResultSummary> {
    this.setState('syncing');
    const run = (async () => {
      try {
        const summary = await task();
        this.setState('idle');
        return summary;
      } catch (e) {
        if (e instanceof SyncPassphraseError) this.setState('need_passphrase', e.message);
        else if (e instanceof AuthExpiredError) this.setState('auth_expired', e.message);
        else this.setState('error', (e as Error).message);
        throw e;
      }
    })();
    this.syncing = run;
    try {
      return await run;
    } finally {
      this.syncing = null;
      if (this.pending) {
        this.pending = false;
        void this.syncNow().catch(() => undefined);
      }
    }
  }

  /** 核心：读取远端 → 合并 → 写回本地/远端。readPass 解密，writePass 加密 */
  private async doSync(readPass: string, writePass: string, forceUpload: boolean): Promise<SyncResultSummary> {
    const secrets = this.store.getSyncSecrets();
    const deviceId = secrets.deviceId ?? 'unknown';

    const remote = await this.withToken(async (token) => {
      if (secrets.driveFileId) {
        try {
          return { id: secrets.driveFileId, text: await this.drive.downloadFile(token, secrets.driveFileId) };
        } catch (e) {
          if (!(e instanceof DriveNotFoundError)) throw e;
        }
      }
      const found = await this.drive.findSyncFile(token);
      if (!found) return null;
      return { id: found.id, text: await this.drive.downloadFile(token, found.id) };
    });

    const syncedAt = Date.now();
    if (!remote) {
      // 云端还没有数据：首次上传本地快照
      const snap = this.store.getSyncSnapshot();
      const content = encryptCloudPayload(snap, writePass, deviceId);
      const meta = await this.withToken((t) => this.drive.createFile(t, content));
      this.store.updateSyncSecrets({ driveFileId: meta.id, lastSyncAt: syncedAt });
      return { added: 0, updated: 0, deleted: 0, uploaded: true, syncedAt };
    }

    const dec = decryptCloudPayload(remote.text, readPass); // 口令错误时抛错，绝不覆盖云端
    // 取本地快照与应用合并结果之间不含 await，避免覆盖期间的用户编辑
    const local = this.store.getSyncSnapshot();
    const m = mergeSyncSnapshots(local, dec.snapshot);
    if (m.localChanged) {
      this.store.applyMergedSnapshot(m.merged);
      this.deps.onAccountsUpdated();
    }
    let uploaded = false;
    if (m.remoteChanged || forceUpload) {
      const content = encryptCloudPayload(m.merged, writePass, deviceId);
      await this.withToken((t) => this.drive.updateFile(t, remote.id, content));
      uploaded = true;
    }
    this.store.updateSyncSecrets({ driveFileId: remote.id, lastSyncAt: syncedAt });
    return { ...m.stats, uploaded, syncedAt };
  }

  // ---------- 自动同步 ----------

  private canAutoSync(): boolean {
    const st = this.getStatus();
    return st.connected && st.hasPassphrase && st.autoSync && !this.store.isLocked() && st.state !== 'auth_expired' && st.state !== 'need_passphrase';
  }

  /** 防抖触发自动同步 */
  scheduleAutoSync(delayMs: number = AUTO_DELAY_MS): void {
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => {
      this.debounce = null;
      if (this.canAutoSync()) void this.syncNow().catch(() => undefined);
    }, delayMs);
  }

  startPeriodicSync(): void {
    if (this.periodic) return;
    this.periodic = setInterval(() => {
      if (this.canAutoSync()) void this.syncNow().catch(() => undefined);
    }, PERIODIC_MS);
  }

  stop(): void {
    if (this.debounce) clearTimeout(this.debounce);
    if (this.periodic) clearInterval(this.periodic);
    this.debounce = this.periodic = null;
    this.cancelSignIn();
  }
}
