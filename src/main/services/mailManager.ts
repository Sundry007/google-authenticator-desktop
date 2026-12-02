/** 邮件编排：整合 Gmail OAuth 与 IMAP 邮箱，分析并在内存中缓存邮件（不落盘） */
import { randomUUID } from 'node:crypto';
import type { GoogleSyncStatus, MailAccountView, MailMessageSummary, MailStateSnapshot, NewImapAccountInput } from '../../shared/types';
import { analyzeEmail, type RawMail } from '../core/mailAnalyzer';
import type { MailAccountSecret } from '../core/vaultCrypto';
import type { VaultStore } from '../core/vaultStore';
import type { SyncManager } from './syncManager';

export const GMAIL_ACCOUNT_ID = 'gmail_oauth';
const MAX_PER_ACCOUNT = 25;

export interface MailManagerDeps {
  store: VaultStore;
  sync: Pick<SyncManager, 'hasGmailScope' | 'getConnectedEmail' | 'withAccessToken' | 'signIn'>;
  fetchGmail: (token: string, opts?: { maxResults?: number; query?: string }) => Promise<RawMail[]>;
  fetchImap: (acc: MailAccountSecret, opts?: { maxResults?: number; proxyUrl?: string }) => Promise<RawMail[]>;
  testImap: (input: NewImapAccountInput, proxyUrl?: string) => Promise<{ inboxTotal: number }>;
  qrScanner: (buf: Buffer) => Promise<string[]>;
  onStateChanged: (state: MailStateSnapshot) => void;
}

interface AccountStatus {
  lastSyncAt: number | null;
  lastError: string | null;
}

export class MailManager {
  private readonly messages = new Map<string, MailMessageSummary[]>();
  private readonly status = new Map<string, AccountStatus>();
  private inflight: Promise<MailStateSnapshot> | null = null;
  private queued: Promise<MailStateSnapshot> | null = null;
  private queuedOpts: { accountId?: string; query?: string } = {};
  private syncing = false;
  private lastRefreshAt: number | null = null;
  private lastError: string | null = null;

  constructor(private readonly deps: MailManagerDeps) {}

  // ---------- 状态 ----------

  private imapAccounts(): MailAccountSecret[] {
    try {
      return this.deps.store.listMailAccounts();
    } catch {
      return []; // 未初始化或已锁定
    }
  }

  private proxyUrl(): string {
    return this.deps.store.getSettings().syncProxyUrl;
  }

  private viewOf(a: MailAccountSecret): MailAccountView {
    const st = this.status.get(a.id);
    return {
      id: a.id,
      provider: 'imap',
      label: a.label,
      email: a.email,
      host: a.host,
      port: a.port,
      secure: a.secure,
      preset: a.preset,
      enabled: a.enabled,
      lastSyncAt: st?.lastSyncAt ?? null,
      lastError: st?.lastError ?? null,
    };
  }

  getState(): MailStateSnapshot {
    const locked = this.deps.store.isLocked();
    const imap = locked ? [] : this.imapAccounts();
    const gmailOk = !locked && this.deps.sync.hasGmailScope();
    const accounts: MailAccountView[] = [];
    if (gmailOk) {
      const st = this.status.get(GMAIL_ACCOUNT_ID);
      accounts.push({
        id: GMAIL_ACCOUNT_ID,
        provider: 'gmail_oauth',
        label: 'Gmail',
        email: this.deps.sync.getConnectedEmail(),
        enabled: true,
        lastSyncAt: st?.lastSyncAt ?? null,
        lastError: st?.lastError ?? null,
      });
    }
    accounts.push(...imap.map((a) => this.viewOf(a)));
    const alive = new Set(accounts.map((a) => a.id));
    const messages = locked
      ? []
      : [...this.messages.entries()]
          .filter(([id]) => alive.has(id))
          .flatMap(([, list]) => list)
          .sort((a, b) => b.date - a.date);
    return {
      accounts,
      messages,
      syncing: this.syncing,
      gmailAuthorized: gmailOk,
      gmailConnectedEmail: gmailOk ? this.deps.sync.getConnectedEmail() : '',
      lastRefreshAt: this.lastRefreshAt,
      lastError: this.lastError,
    };
  }

  private emit(): void {
    this.deps.onStateChanged(this.getState());
  }

  // ---------- 邮箱账号管理 ----------

  private validate(input: NewImapAccountInput): void {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) throw new Error('邮箱地址格式不正确');
    if (!input.password) throw new Error('请填写授权码 / 应用专用密码');
    if (!input.host.trim()) throw new Error('请填写 IMAP 服务器地址');
    if (!Number.isInteger(input.port) || input.port < 1 || input.port > 65535) throw new Error('端口应为 1–65535 的整数');
  }

  async testImapAccount(input: NewImapAccountInput): Promise<{ inboxTotal: number }> {
    this.validate(input);
    return this.deps.testImap({ ...input, email: input.email.trim(), host: input.host.trim() }, this.proxyUrl());
  }

  async addImapAccount(input: NewImapAccountInput): Promise<MailAccountView> {
    this.validate(input);
    const clean: NewImapAccountInput = { ...input, email: input.email.trim(), host: input.host.trim() };
    await this.deps.testImap(clean, this.proxyUrl()); // 先验证，避免保存错误配置
    const acc: MailAccountSecret = {
      id: randomUUID(),
      label: clean.label?.trim() || clean.email,
      email: clean.email,
      password: clean.password,
      host: clean.host,
      port: clean.port,
      secure: clean.secure,
      preset: clean.preset,
      enabled: true,
      createdAt: Date.now(),
    };
    this.deps.store.addMailAccount(acc);
    this.emit();
    void this.refresh({ accountId: acc.id }).catch(() => undefined);
    return this.viewOf(acc);
  }

  removeImapAccount(id: string): void {
    this.deps.store.removeMailAccount(id);
    this.messages.delete(id);
    this.status.delete(id);
    this.emit();
  }

  async authorizeGmail(): Promise<GoogleSyncStatus> {
    const s = await this.deps.sync.signIn({ includeGmail: true });
    this.emit();
    void this.refresh({ accountId: GMAIL_ACCOUNT_ID }).catch(() => undefined);
    return s;
  }

  // ---------- 拉取与分析 ----------

  private async analyzeAll(raws: RawMail[]): Promise<MailMessageSummary[]> {
    const out: MailMessageSummary[] = [];
    const seen = new Set<string>();
    for (const raw of raws) {
      const summary = await analyzeEmail(raw, this.deps.qrScanner);
      if (seen.has(summary.id)) continue;
      seen.add(summary.id);
      out.push(summary);
    }
    return out.sort((a, b) => b.date - a.date);
  }

  /** 刷新全部（或指定）邮箱；单个邮箱失败只记录该邮箱的错误。进行中时排队一次后续刷新 */
  refresh(opts: { accountId?: string; query?: string } = {}): Promise<MailStateSnapshot> {
    if (!this.inflight) return this.start(opts);
    if (!this.queued) {
      this.queuedOpts = { ...opts };
      this.queued = this.inflight
        .catch(() => undefined)
        .then(() => {
          this.queued = null;
          return this.start(this.queuedOpts);
        });
    } else if (this.queuedOpts.accountId !== opts.accountId) {
      // 排队中的刷新范围不同：放宽为全部邮箱
      this.queuedOpts = { accountId: undefined, query: opts.query ?? this.queuedOpts.query };
    }
    return this.queued;
  }

  private start(opts: { accountId?: string; query?: string }): Promise<MailStateSnapshot> {
    const run: Promise<MailStateSnapshot> = this.doRefresh(opts).finally(() => {
      if (this.inflight === run) this.inflight = null;
    });
    this.inflight = run;
    return run;
  }

  private async doRefresh(opts: { accountId?: string; query?: string }): Promise<MailStateSnapshot> {
    if (this.deps.store.isLocked()) return this.getState();
    this.syncing = true;
    this.lastError = null;
    this.emit();
    const tasks: Array<{ id: string; run: () => Promise<RawMail[]> }> = [];
    if (this.deps.sync.hasGmailScope() && (!opts.accountId || opts.accountId === GMAIL_ACCOUNT_ID)) {
      const email = this.deps.sync.getConnectedEmail();
      tasks.push({
        id: GMAIL_ACCOUNT_ID,
        run: async () => {
          const raws = await this.deps.sync.withAccessToken((token) => this.deps.fetchGmail(token, { maxResults: MAX_PER_ACCOUNT, query: opts.query }));
          return raws.map((r) => ({ ...r, accountId: GMAIL_ACCOUNT_ID, accountLabel: email || 'Gmail', provider: 'gmail_oauth' as const }));
        },
      });
    }
    for (const acc of this.imapAccounts()) {
      if (!acc.enabled || (opts.accountId && opts.accountId !== acc.id)) continue;
      tasks.push({ id: acc.id, run: () => this.deps.fetchImap(acc, { maxResults: MAX_PER_ACCOUNT, proxyUrl: this.proxyUrl() }) });
    }

    try {
      await Promise.all(
        tasks.map(async (t) => {
          try {
            const raws = await t.run();
            this.messages.set(t.id, await this.analyzeAll(raws));
            this.status.set(t.id, { lastSyncAt: Date.now(), lastError: null });
          } catch (e) {
            const prev = this.status.get(t.id);
            this.status.set(t.id, { lastSyncAt: prev?.lastSyncAt ?? null, lastError: (e as Error).message || '收信失败' });
          }
        }),
      );
      this.lastRefreshAt = Date.now();
      const errors = tasks.map((t) => this.status.get(t.id)?.lastError).filter(Boolean);
      if (tasks.length > 0 && errors.length === tasks.length) this.lastError = errors[0] ?? null;
    } finally {
      this.syncing = false;
      this.emit();
    }
    return this.getState();
  }

  /** 清空内存中的邮件与状态（锁定密钥库或退出 Google 时调用） */
  clearCache(): void {
    this.messages.clear();
    this.status.clear();
    this.lastRefreshAt = null;
    this.lastError = null;
    this.syncing = false;
    this.emit();
  }
}
