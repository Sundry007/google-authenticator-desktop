/** 密钥库状态机：加载、保存、账号增删改查与安全模式切换 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import {
  DEFAULT_SETTINGS,
  type AccountCodeView,
  type AccountPatch,
  type AccountRecord,
  type ImportCandidate,
  type LockMode,
  type NewAccountInput,
  type ParseImportResult,
  type VaultSettings,
  type VaultStatus,
} from '../../shared/types';
import { brandColor } from '../../shared/brandColors';
import { base32Decode, normalizeBase32 } from './base32';
import { generateHotp, generateTotp } from './otp';
import { buildOtpAuthUri, normalizeLabel, parseOtpAuthUri } from './otpauthUri';
import { buildMigrationUris, parseMigrationUri } from './migrationProto';
import { accountSyncKey } from './syncMerge';
import type { SyncSnapshot } from './syncCrypto';
import {
  decryptBackup,
  encryptBackup,
  newDek,
  openVault,
  resealData,
  sealVault,
  unwrapDek,
  type DpapiProtector,
  type MailAccountSecret,
  type SyncSecrets,
  type VaultFile,
  type VaultPayload,
} from './vaultCrypto';

/** 去重键：规整密钥 + 类型 + 服务商 + 账号名 */
function dedupeKey(a: { secret: string; type: string; issuer: string; name: string }): string {
  return [a.secret.replace(/=+$/, '').toUpperCase(), a.type, a.issuer.trim().toLowerCase(), a.name.trim().toLowerCase()].join('|');
}

export class VaultStore {
  private file: VaultFile | null = null;
  private dek: Buffer | null = null;
  private accounts: AccountRecord[] = [];
  private tombstones: Record<string, number> = {};
  private syncSecrets: SyncSecrets = {};
  private mailAccounts: MailAccountSecret[] = [];
  private onDataMutated: (() => void) | null = null;
  private settings: VaultSettings = { ...DEFAULT_SETTINGS };
  private mode: LockMode = 'dpapi';
  private locked = false;
  private initialized = false;

  constructor(
    private readonly filePath: string,
    private readonly protector: DpapiProtector,
  ) {}

  /** 加载密钥库；dpapi 模式自动解锁，password 模式保持锁定 */
  load(): void {
    if (!existsSync(this.filePath)) {
      if (this.protector.isAvailable()) {
        this.mode = 'dpapi';
        this.dek = newDek();
        this.accounts = [];
        this.applyPayload({ accounts: [] });
        this.initialized = true;
        this.locked = false;
        this.persist(true);
      } else {
        // 系统安全存储不可用：等待用户设置主密码
        this.initialized = false;
      }
      return;
    }
    const file = JSON.parse(readFileSync(this.filePath, 'utf8')) as VaultFile;
    this.file = file;
    this.mode = file.mode;
    this.settings = { ...DEFAULT_SETTINGS, ...(file.settings ?? {}) };
    this.initialized = true;
    if (file.mode === 'dpapi') {
      this.dek = unwrapDek(file, { protector: this.protector });
      this.applyPayload(openVault(file, this.dek));
      this.locked = false;
    } else {
      this.locked = true;
    }
  }

  // ---------- 状态 ----------

  getStatus(): VaultStatus {
    return {
      initialized: this.initialized,
      locked: this.locked,
      lockMode: this.mode,
      dpapiAvailable: this.protector.isAvailable(),
      accountCount: this.locked ? 0 : this.accounts.length,
      settings: { ...this.settings },
    };
  }

  isLocked(): boolean {
    return this.locked;
  }

  getSettings(): VaultSettings {
    return { ...this.settings };
  }

  updateSettings(patch: Partial<VaultSettings>): VaultSettings {
    this.settings = { ...this.settings, ...patch };
    if (this.initialized && this.file) {
      // 设置为明文字段，锁定状态下也可保存
      this.file = { ...this.file, settings: this.settings };
      this.writeFile(this.file);
    }
    return { ...this.settings };
  }

  private assertUnlocked(): void {
    if (!this.initialized) throw new Error('密钥库尚未初始化，请先设置主密码');
    if (this.locked || !this.dek) throw new Error('密钥库已锁定');
  }

  // ---------- 持久化 ----------

  private writeFile(file: VaultFile): void {
    const tmp = this.filePath + '.tmp';
    writeFileSync(tmp, JSON.stringify(file), 'utf8');
    renameSync(tmp, this.filePath);
  }

  /** 组装需要加密落盘的完整载荷 */
  private buildPayload(): VaultPayload {
    return { accounts: this.accounts, tombstones: this.tombstones, syncSecrets: this.syncSecrets, mailAccounts: this.mailAccounts };
  }

  /** 从解密后的载荷恢复内存状态（缺少设备 ID 时自动生成） */
  private applyPayload(payload: VaultPayload): void {
    this.accounts = payload.accounts;
    this.tombstones = payload.tombstones ?? {};
    this.syncSecrets = { ...(payload.syncSecrets ?? {}) };
    this.mailAccounts = [...(payload.mailAccounts ?? [])];
    if (!this.syncSecrets.deviceId) this.syncSecrets.deviceId = randomUUID();
  }

  /** 用户主动修改后的保存：落盘并通知同步模块 */
  private commit(): void {
    this.persist();
    this.onDataMutated?.();
  }

  /** 注册用户数据变更回调（用于触发防抖自动同步） */
  setOnDataMutated(cb: (() => void) | null): void {
    this.onDataMutated = cb;
  }

  /** 保存；first 为 true 时首次生成封装 DEK 的文件 */
  private persist(first = false): void {
    if (!this.dek) throw new Error('密钥库已锁定');
    const payload = this.buildPayload();
    if (first || !this.file) {
      this.file = sealVault(payload, this.dek, 'dpapi', { protector: this.protector });
      this.file.settings = this.settings;
    } else {
      this.file = { ...resealData(this.file, payload, this.dek), settings: this.settings };
    }
    this.writeFile(this.file);
  }

  // ---------- 锁定与安全模式 ----------

  unlockWithPassword(password: string): void {
    if (!this.file || this.file.mode !== 'password') throw new Error('当前不是主密码模式');
    const dek = unwrapDek(this.file, { password });
    this.applyPayload(openVault(this.file, dek));
    this.dek = dek;
    this.locked = false;
  }

  lock(): void {
    if (this.mode !== 'password') throw new Error('仅主密码模式支持锁定');
    this.dek?.fill(0);
    this.dek = null;
    this.accounts = [];
    this.tombstones = {};
    this.syncSecrets = {};
    this.mailAccounts = [];
    this.locked = true;
  }

  enablePasswordMode(newPassword: string): void {
    if (newPassword.length < 4) throw new Error('主密码至少需要 4 个字符');
    if (!this.initialized) {
      // 无安全存储时的首次初始化
      this.dek = newDek();
      this.accounts = [];
      this.applyPayload({ accounts: [] });
      this.initialized = true;
      this.locked = false;
    } else {
      this.assertUnlocked();
      if (this.mode === 'password') throw new Error('已处于主密码模式');
    }
    // 轮换 DEK，使旧的 dpapi 封装密钥失效
    const newKey = newDek();
    this.file = sealVault(this.buildPayload(), newKey, 'password', { password: newPassword });
    this.file.settings = this.settings;
    this.dek = newKey;
    this.mode = 'password';
    this.writeFile(this.file);
  }

  changePassword(oldPassword: string, newPassword: string): void {
    this.assertUnlocked();
    if (this.mode !== 'password' || !this.file) throw new Error('当前不是主密码模式');
    if (newPassword.length < 4) throw new Error('主密码至少需要 4 个字符');
    unwrapDek(this.file, { password: oldPassword }); // 校验旧密码
    const newKey = newDek();
    this.file = sealVault(this.buildPayload(), newKey, 'password', { password: newPassword });
    this.file.settings = this.settings;
    this.dek = newKey;
    this.writeFile(this.file);
  }

  disablePasswordMode(currentPassword: string): void {
    this.assertUnlocked();
    if (this.mode !== 'password' || !this.file) throw new Error('当前不是主密码模式');
    if (!this.protector.isAvailable()) throw new Error('当前系统不支持安全存储，无法切换为免密模式');
    unwrapDek(this.file, { password: currentPassword });
    this.dek = newDek();
    this.mode = 'dpapi';
    this.file = null;
    this.persist(true);
  }

  // ---------- 账号 CRUD ----------

  private toView(a: AccountRecord, nowMs: number): AccountCodeView {
    const { secret, ...rest } = a;
    const bytes = base32Decode(secret);
    if (a.type === 'hotp') {
      return {
        ...rest,
        currentCode: generateHotp(bytes, a.counter, a.digits, a.algorithm),
        nextCode: '',
        periodStartMs: 0,
        periodEndMs: 0,
      };
    }
    const t = generateTotp(bytes, { timestampMs: nowMs, period: a.period, digits: a.digits, algorithm: a.algorithm });
    return {
      ...rest,
      currentCode: t.code,
      nextCode: t.nextCode,
      periodStartMs: t.periodStartMs,
      periodEndMs: t.periodEndMs,
    };
  }

  listAccountCodes(nowMs: number = Date.now()): AccountCodeView[] {
    this.assertUnlocked();
    return [...this.accounts]
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.order - b.order)
      .map((a) => this.toView(a, nowMs));
  }

  /** 获取当前验证码（主进程内部复制剪贴板用） */
  getCurrentCode(id: string, nowMs: number = Date.now()): string {
    this.assertUnlocked();
    const a = this.accounts.find((x) => x.id === id);
    if (!a) throw new Error('账号不存在');
    return this.toView(a, nowMs).currentCode;
  }

  private makeRecord(input: NewAccountInput): AccountRecord {
    const secret = normalizeBase32(input.secret);
    base32Decode(secret); // 校验可解码
    const { issuer, name } = normalizeLabel(input.issuer, input.name);
    if (!issuer && !name) throw new Error('服务商与账号名不能同时为空');
    const now = Date.now();
    const maxOrder = this.accounts.reduce((m, a) => Math.max(m, a.order), -1);
    return {
      id: randomUUID(),
      issuer,
      name,
      secret,
      type: input.type ?? 'totp',
      algorithm: input.algorithm ?? 'SHA1',
      digits: input.digits ?? 6,
      period: input.period ?? 30,
      counter: input.counter ?? 0,
      pinned: false,
      color: brandColor(issuer, name),
      note: '',
      createdAt: now,
      updatedAt: now,
      order: maxOrder + 1,
    };
  }

  addAccount(input: NewAccountInput): AccountCodeView {
    this.assertUnlocked();
    const rec = this.makeRecord(input);
    const key = dedupeKey(rec);
    if (this.accounts.some((a) => dedupeKey(a) === key)) throw new Error('该账号已存在');
    delete this.tombstones[accountSyncKey(rec)];
    this.accounts.push(rec);
    this.commit();
    return this.toView(rec, Date.now());
  }

  importAccounts(candidates: ImportCandidate[]): { added: number; skipped: number } {
    this.assertUnlocked();
    const keys = new Set(this.accounts.map(dedupeKey));
    let added = 0;
    let skipped = 0;
    for (const c of candidates) {
      const rec = this.makeRecord(c);
      const key = dedupeKey(rec);
      if (keys.has(key)) {
        skipped++;
        continue;
      }
      keys.add(key);
      delete this.tombstones[accountSyncKey(rec)];
      this.accounts.push(rec);
      added++;
    }
    if (added > 0) this.commit();
    return { added, skipped };
  }

  updateAccount(id: string, patch: AccountPatch): void {
    this.assertUnlocked();
    const a = this.accounts.find((x) => x.id === id);
    if (!a) throw new Error('账号不存在');
    if (patch.issuer !== undefined) a.issuer = patch.issuer.trim();
    if (patch.name !== undefined) a.name = patch.name.trim();
    if (patch.note !== undefined) a.note = patch.note;
    if (patch.color !== undefined) a.color = patch.color;
    if (!a.issuer && !a.name) throw new Error('服务商与账号名不能同时为空');
    a.updatedAt = Date.now();
    this.commit();
  }

  deleteAccount(id: string): void {
    this.assertUnlocked();
    const n = this.accounts.length;
    const removed = this.accounts.find((a) => a.id === id);
    this.accounts = this.accounts.filter((a) => a.id !== id);
    if (!removed || this.accounts.length === n) throw new Error('账号不存在');
    // 记录墓碑，使其他设备同步时也删除该账号
    this.tombstones[accountSyncKey(removed)] = Date.now();
    this.commit();
  }

  togglePin(id: string): void {
    this.assertUnlocked();
    const a = this.accounts.find((x) => x.id === id);
    if (!a) throw new Error('账号不存在');
    a.pinned = !a.pinned;
    a.updatedAt = Date.now();
    this.commit();
  }

  reorderAccounts(orderedIds: string[]): void {
    this.assertUnlocked();
    const pos = new Map(orderedIds.map((id, i) => [id, i]));
    const now = Date.now();
    for (const a of this.accounts) {
      if (pos.has(a.id) && a.order !== pos.get(a.id)) {
        a.order = pos.get(a.id)!;
        a.updatedAt = now;
      }
    }
    this.commit();
  }

  incrementHotp(id: string): void {
    this.assertUnlocked();
    const a = this.accounts.find((x) => x.id === id);
    if (!a || a.type !== 'hotp') throw new Error('不是 HOTP 账号');
    a.counter += 1;
    a.updatedAt = Date.now();
    this.commit();
  }

  getAccountOtpAuthUri(id: string): string {
    this.assertUnlocked();
    const a = this.accounts.find((x) => x.id === id);
    if (!a) throw new Error('账号不存在');
    return buildOtpAuthUri(a);
  }

  /** 导出为手机版 Google Authenticator 可导入的迁移链接 */
  exportMigrationUris(): string[] {
    this.assertUnlocked();
    return buildMigrationUris(
      [...this.accounts].sort((a, b) => a.order - b.order).map((a) => ({
        issuer: a.issuer,
        name: a.name,
        secret: a.secret,
        type: a.type,
        algorithm: a.algorithm,
        digits: a.digits,
        counter: a.counter,
      })),
    );
  }

  // ---------- 导入与备份 ----------

  /** 解析文本中的 otpauth:// 与 otpauth-migration:// 链接（支持多行混合） */
  parseImportText(rawText: string): ParseImportResult {
    this.assertUnlocked();
    const keys = new Set(this.accounts.map(dedupeKey));
    const seen = new Set<string>();
    const candidates: ImportCandidate[] = [];
    const errors: string[] = [];
    const tokens = rawText.match(/otpauth(?:-migration)?:\/\/[^\s"'<>]+/gi) ?? [];
    if (tokens.length === 0) errors.push('未找到 otpauth:// 或 otpauth-migration:// 链接');

    const push = (
      a: { issuer: string; name: string; secret: string; type: 'totp' | 'hotp'; algorithm: ImportCandidate['algorithm']; digits: ImportCandidate['digits']; period?: number; counter: number },
      batch?: { batchIndex: number; batchSize: number; batchId: number },
    ) => {
      const period = a.period ?? 30;
      const key = dedupeKey(a);
      if (seen.has(key)) return; // 同一次解析内的重复（如重复截图）直接忽略
      seen.add(key);
      const bytes = base32Decode(a.secret);
      const currentCode =
        a.type === 'hotp'
          ? generateHotp(bytes, a.counter, a.digits, a.algorithm)
          : generateTotp(bytes, { period, digits: a.digits, algorithm: a.algorithm }).code;
      candidates.push({
        tempId: randomUUID(),
        issuer: a.issuer,
        name: a.name,
        secret: a.secret,
        type: a.type,
        algorithm: a.algorithm,
        digits: a.digits,
        period,
        counter: a.counter,
        currentCode,
        isDuplicate: keys.has(key),
        ...batch,
      });
    };

    for (const token of tokens) {
      try {
        if (/^otpauth-migration:/i.test(token)) {
          const p = parseMigrationUri(token);
          for (const acc of p.accounts) {
            push(acc, { batchIndex: p.batchIndex, batchSize: p.batchSize, batchId: p.batchId });
          }
        } else {
          push(parseOtpAuthUri(token));
        }
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
    return { candidates, errors };
  }

  exportBackupText(password: string): string {
    this.assertUnlocked();
    return encryptBackup(this.accounts, password);
  }

  importBackupText(rawJson: string, password: string): { added: number; skipped: number } {
    this.assertUnlocked();
    const { accounts } = decryptBackup(rawJson, password);
    const keys = new Set(this.accounts.map(dedupeKey));
    let added = 0;
    let skipped = 0;
    for (const a of accounts) {
      const key = dedupeKey(a);
      if (keys.has(key)) {
        skipped++;
        continue;
      }
      keys.add(key);
      const maxOrder = this.accounts.reduce((m, x) => Math.max(m, x.order), -1);
      delete this.tombstones[accountSyncKey(a)];
      this.accounts.push({ ...a, id: randomUUID(), order: maxOrder + 1 });
      added++;
    }
    if (added > 0) this.commit();
    return { added, skipped };
  }

  // ---------- 云同步支持 ----------

  /** 取得当前同步快照（深拷贝，避免外部修改内存状态） */
  getSyncSnapshot(): SyncSnapshot {
    this.assertUnlocked();
    return JSON.parse(JSON.stringify({ accounts: this.accounts, tombstones: this.tombstones })) as SyncSnapshot;
  }

  /** 应用合并后的快照并落盘（不触发数据变更回调，避免同步循环） */
  applyMergedSnapshot(snapshot: SyncSnapshot): void {
    this.assertUnlocked();
    this.accounts = snapshot.accounts;
    this.tombstones = snapshot.tombstones;
    this.persist();
  }

  getSyncSecrets(): SyncSecrets {
    return { ...this.syncSecrets };
  }

  /** 更新同步敏感信息；库未初始化或已锁定时仅允许读取，写入会报错 */
  updateSyncSecrets(patch: Partial<SyncSecrets>): void {
    this.assertUnlocked();
    this.syncSecrets = { ...this.syncSecrets, ...patch };
    this.persist();
  }

  /** 退出 Google 登录：清除令牌与账号信息，保留 Client ID/Secret 与设备 ID */
  clearSyncAuth(): void {
    this.assertUnlocked();
    const { clientId, clientSecret, deviceId } = this.syncSecrets;
    this.syncSecrets = { clientId, clientSecret, deviceId };
    this.persist();
  }

  // ---------- 邮箱账号（不参与云同步） ----------

  /** 含密码的邮箱账号列表，仅供主进程内部使用 */
  listMailAccounts(): MailAccountSecret[] {
    this.assertUnlocked();
    return this.mailAccounts.map((m) => ({ ...m }));
  }

  addMailAccount(acc: MailAccountSecret): void {
    this.assertUnlocked();
    if (this.mailAccounts.some((m) => m.email.toLowerCase() === acc.email.toLowerCase())) throw new Error('该邮箱已添加');
    this.mailAccounts.push(acc);
    this.persist();
  }

  removeMailAccount(id: string): void {
    this.assertUnlocked();
    const n = this.mailAccounts.length;
    this.mailAccounts = this.mailAccounts.filter((m) => m.id !== id);
    if (this.mailAccounts.length === n) throw new Error('邮箱不存在');
    this.persist();
  }
}