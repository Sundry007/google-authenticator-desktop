/** 共享类型定义：主进程、预加载脚本与渲染进程共用 */

export type OtpType = 'totp' | 'hotp';
export type OtpAlgorithm = 'SHA1' | 'SHA256' | 'SHA512';
export type OtpDigits = 6 | 8;
export type LockMode = 'dpapi' | 'password';
export type ThemeMode = 'dark' | 'light' | 'system';

/** 账号完整记录（仅存在于主进程内存与加密密钥库） */
export interface AccountRecord {
  id: string;
  issuer: string;
  name: string;
  /** Base32 密钥（无填充、大写） */
  secret: string;
  type: OtpType;
  algorithm: OtpAlgorithm;
  digits: OtpDigits;
  period: number;
  counter: number;
  pinned: boolean;
  color: string;
  note: string;
  createdAt: number;
  updatedAt: number;
  order: number;
}

/** 传给渲染进程的安全视图（不含 secret） */
export interface AccountCodeView {
  id: string;
  issuer: string;
  name: string;
  type: OtpType;
  algorithm: OtpAlgorithm;
  digits: OtpDigits;
  period: number;
  counter: number;
  pinned: boolean;
  color: string;
  note: string;
  order: number;
  currentCode: string;
  nextCode: string;
  periodStartMs: number;
  periodEndMs: number;
}

/** 待确认导入项 */
export interface ImportCandidate {
  tempId: string;
  issuer: string;
  name: string;
  secret: string;
  type: OtpType;
  algorithm: OtpAlgorithm;
  digits: OtpDigits;
  period: number;
  counter: number;
  currentCode: string;
  isDuplicate: boolean;
  batchIndex?: number;
  batchSize?: number;
  batchId?: number;
}

/** 解析文本得到的结果 */
export interface ParseImportResult {
  candidates: ImportCandidate[];
  errors: string[];
}

/** 手动添加账号的输入 */
export interface NewAccountInput {
  issuer: string;
  name: string;
  secret: string;
  type?: OtpType;
  algorithm?: OtpAlgorithm;
  digits?: OtpDigits;
  period?: number;
  counter?: number;
}

/** 账号可编辑字段 */
export interface AccountPatch {
  issuer?: string;
  name?: string;
  note?: string;
  color?: string;
}

export interface VaultSettings {
  /** 主密码模式下的闲置自动锁定分钟数，0 为从不 */
  autoLockMinutes: number;
  /** 复制验证码后自动清空剪贴板秒数，0 为不清空 */
  clearClipboardSeconds: number;
  alwaysOnTop: boolean;
  minimizeToTray: boolean;
  showNextCode: boolean;
  globalShortcut: string;
  globalShortcutEnabled: boolean;
  theme: ThemeMode;
  /** 是否启用 Google 云同步的自动同步 */
  syncAutoEnabled: boolean;
  /** 开机自动启动（静默到托盘，仅安装版生效） */
  autoLaunch: boolean;
  /** 同步使用的代理地址，空表示跟随系统代理 */
  syncProxyUrl: string;
}

export interface VaultStatus {
  initialized: boolean;
  locked: boolean;
  lockMode: LockMode;
  dpapiAvailable: boolean;
  accountCount: number;
  settings: VaultSettings;
}

export const DEFAULT_SETTINGS: VaultSettings = {
  autoLockMinutes: 5,
  clearClipboardSeconds: 30,
  alwaysOnTop: false,
  minimizeToTray: true,
  showNextCode: true,
  globalShortcut: 'Alt+Shift+A',
  globalShortcutEnabled: true,
  theme: 'light',
  syncAutoEnabled: true,
  autoLaunch: true,
  syncProxyUrl: '',
};

/** 云同步状态 */
export type SyncState = 'idle' | 'syncing' | 'error' | 'need_passphrase' | 'auth_expired';

/** 传给渲染进程的 Google 同步状态（已脱敏，不含任何密钥/令牌） */
export interface GoogleSyncStatus {
  configured: boolean;
  connected: boolean;
  signingIn: boolean;
  email: string;
  name: string;
  hasPassphrase: boolean;
  autoSync: boolean;
  proxyUrl: string;
  clientIdPreview: string;
  state: SyncState;
  lastSyncAt: number | null;
  lastError: string | null;
}

/** 一次同步的结果摘要 */
export interface SyncResultSummary {
  added: number;
  updated: number;
  deleted: number;
  uploaded: boolean;
  syncedAt: number;
}

// ---------- 邮箱 / 收件箱 ----------

export type MailProvider = 'gmail_oauth' | 'imap';
export type MailCategory = 'all' | 'otp' | 'qr' | 'security';
export type ImapPresetId = 'qq' | '163' | '126' | 'yeah' | 'gmail' | 'outlook' | 'icloud' | 'aliyun' | 'exmail_qq' | 'custom';

/** 传给渲染进程的邮箱视图（不含密码/授权码） */
export interface MailAccountView {
  id: string;
  provider: MailProvider;
  label: string;
  email: string;
  host?: string;
  port?: number;
  secure?: boolean;
  preset?: ImapPresetId;
  enabled: boolean;
  lastSyncAt: number | null;
  lastError: string | null;
}

export interface NewImapAccountInput {
  label?: string;
  email: string;
  password: string;
  host: string;
  port: number;
  secure: boolean;
  preset?: ImapPresetId;
}

export interface ExtractedQrItem {
  text: string;
  /** 是否为验证器二维码（otpauth:// 或 otpauth-migration://） */
  isOtp: boolean;
  filename?: string;
  previewDataUrl?: string;
}

export interface ExtractedLink {
  label: string;
  url: string;
}

export interface MailMessageSummary {
  id: string;
  accountId: string;
  accountLabel: string;
  provider: MailProvider;
  fromName: string;
  fromEmail: string;
  serviceName: string;
  subject: string;
  snippet: string;
  date: number;
  codes: string[];
  qrItems: ExtractedQrItem[];
  securityTags: string[];
  actionLinks: ExtractedLink[];
  hasImages: boolean;
  bodyText: string;
  imagePreviews: Array<{ filename: string; dataUrl: string }>;
}

export interface MailStateSnapshot {
  accounts: MailAccountView[];
  messages: MailMessageSummary[];
  syncing: boolean;
  gmailAuthorized: boolean;
  gmailConnectedEmail: string;
  lastRefreshAt: number | null;
  lastError: string | null;
}

/** 操作结果统一封装，避免 IPC 抛错丢失中文信息 */
export type Result<T = undefined> = { ok: true; data: T } | { ok: false; error: string };

/** 预加载脚本暴露给 window.deskAuth 的接口 */
export interface DeskAuthApi {
  getStatus(): Promise<VaultStatus>;
  unlock(password: string): Promise<Result>;
  lock(): Promise<Result>;
  updateSettings(patch: Partial<VaultSettings>): Promise<Result<VaultSettings>>;
  enablePassword(password: string): Promise<Result>;
  changePassword(oldPassword: string, newPassword: string): Promise<Result>;
  disablePassword(password: string): Promise<Result>;

  listCodes(): Promise<Result<AccountCodeView[]>>;
  addAccount(input: NewAccountInput): Promise<Result<AccountCodeView>>;
  importAccounts(candidates: ImportCandidate[]): Promise<Result<{ added: number; skipped: number }>>;
  updateAccount(id: string, patch: AccountPatch): Promise<Result>;
  deleteAccount(id: string): Promise<Result>;
  togglePin(id: string): Promise<Result>;
  reorder(orderedIds: string[]): Promise<Result>;
  incrementHotp(id: string): Promise<Result>;
  getAccountQr(id: string): Promise<Result<{ uri: string; dataUrl: string }>>;
  exportMigrationQrs(): Promise<Result<string[]>>;

  parseImportText(text: string): Promise<Result<ParseImportResult>>;
  /** 获取离线 ZXing 解码器的 WASM 二进制 */
  getQrWasmBinary(): Promise<Result<Uint8Array>>;
  captureScreens(): Promise<Result<string[]>>;
  readClipboardImage(): Promise<Result<string | null>>;
  copyCode(id: string): Promise<Result<{ clearAfterSeconds: number }>>;

  exportBackup(password: string): Promise<Result<{ path: string } | null>>;
  importBackup(password: string): Promise<Result<{ added: number; skipped: number } | null>>;

  minimize(): void;
  close(): void;
  setAlwaysOnTop(flag: boolean): Promise<Result<boolean>>;

  getSyncStatus(): Promise<GoogleSyncStatus>;
  saveSyncConfig(cfg: { clientId?: string; clientSecret?: string; proxyUrl?: string }): Promise<Result<GoogleSyncStatus>>;
  importGoogleClientJson(): Promise<Result<GoogleSyncStatus | null>>;
  testGoogleConnection(proxyUrl?: string): Promise<Result<{ latencyMs: number }>>;
  googleSignIn(): Promise<Result<GoogleSyncStatus>>;
  googleCancelSignIn(): Promise<Result>;
  googleSignOut(): Promise<Result<GoogleSyncStatus>>;
  setSyncPassphrase(passphrase: string, rotateRemote?: boolean): Promise<Result<SyncResultSummary>>;
  syncNow(): Promise<Result<SyncResultSummary>>;
  setSyncAuto(enabled: boolean): Promise<Result<GoogleSyncStatus>>;
  openExternalUrl(url: string): Promise<Result>;

  maximizeToggle(): void;
  getMailState(): Promise<MailStateSnapshot>;
  addImapAccount(input: NewImapAccountInput): Promise<Result<MailAccountView>>;
  testImapAccount(input: NewImapAccountInput): Promise<Result<{ inboxTotal: number }>>;
  removeImapAccount(id: string): Promise<Result>;
  refreshMail(opts?: { accountId?: string; query?: string }): Promise<Result<MailStateSnapshot>>;
  /** 带 gmail.readonly 权限登录 / 重新授权 Google */
  authorizeGmail(): Promise<Result<GoogleSyncStatus>>;
  copyPlainText(text: string): Promise<Result<{ clearAfterSeconds: number }>>;
  openMailLink(url: string): Promise<Result>;

  onVaultLocked(cb: () => void): () => void;
  onWindowShown(cb: () => void): () => void;
  onSyncStatusChanged(cb: (status: GoogleSyncStatus) => void): () => void;
  onAccountsUpdated(cb: () => void): () => void;
  onMailStateChanged(cb: (state: MailStateSnapshot) => void): () => void;
}

declare global {
  interface Window {
    deskAuth: DeskAuthApi;
  }
}

