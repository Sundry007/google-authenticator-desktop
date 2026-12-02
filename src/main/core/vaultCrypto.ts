/** 密钥库信封加密与加密备份 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import type { AccountRecord, ImapPresetId, LockMode, VaultSettings } from '../../shared/types';

/** 系统级保护器（生产环境由 Electron safeStorage / Windows DPAPI 实现） */
export interface DpapiProtector {
  isAvailable(): boolean;
  encrypt(plain: Buffer): Buffer;
  decrypt(cipher: Buffer): Buffer;
}

/** 落盘的密钥库载荷（明文结构，加密前） */
/** Google 云同步相关的敏感信息（仅存在于加密载荷中，绝不暴露给渲染进程） */
export interface SyncSecrets {
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  accessToken?: string;
  expiresAt?: number;
  email?: string;
  name?: string;
  /** 云端端到端加密口令 */
  passphrase?: string;
  deviceId?: string;
  driveFileId?: string;
  lastSyncAt?: number;
  /** 已授予的 Google OAuth 权限（空格分隔），用于判断是否含 gmail.readonly */
  grantedScopes?: string;
}

/** IMAP 邮箱凭据（密码/授权码仅存在于加密载荷与主进程内存） */
export interface MailAccountSecret {
  id: string;
  label: string;
  email: string;
  password: string;
  host: string;
  port: number;
  secure: boolean;
  preset?: ImapPresetId;
  enabled: boolean;
  createdAt: number;
}

export interface VaultPayload {
  accounts: AccountRecord[];
  /** 已删除账号的墓碑（syncKey → 删除时间），用于云同步传播删除 */
  tombstones?: Record<string, number>;
  syncSecrets?: SyncSecrets;
  /** IMAP 邮箱账号：绝不参与云同步 */
  mailAccounts?: MailAccountSecret[];
}

/** vault.json 的文件结构 */
export interface VaultFile {
  version: 1;
  mode: LockMode;
  /** dpapi 模式：safeStorage 封装的 DEK（base64） */
  wrappedKey?: string;
  /** password 模式参数 */
  salt?: string;
  keyIv?: string;
  keyTag?: string;
  encryptedKey?: string;
  /** 非敏感的界面/行为设置（明文，便于锁定状态下读取） */
  settings?: VaultSettings;
  /** 数据密文 */
  iv: string;
  tag: string;
  data: string;
}

const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } as const;
const b64 = (b: Buffer) => b.toString('base64');
const fromB64 = (s: string) => Buffer.from(s, 'base64');

function aesEncrypt(key: Buffer, plain: Buffer): { iv: Buffer; tag: Buffer; data: Buffer } {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(plain), c.final()]);
  return { iv, tag: c.getAuthTag(), data };
}

function aesDecrypt(key: Buffer, iv: Buffer, tag: Buffer, data: Buffer): Buffer {
  const d = createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]);
}

function deriveKek(password: string, salt: Buffer): Buffer {
  return scryptSync(password.normalize('NFKC'), salt, 32, SCRYPT);
}

/** 生成随机数据加密密钥 */
export function newDek(): Buffer {
  return randomBytes(32);
}

/** 用 DEK 加密载荷并按模式封装 DEK，得到完整文件结构 */
export function sealVault(
  payload: VaultPayload,
  dek: Buffer,
  mode: LockMode,
  opts: { protector?: DpapiProtector; password?: string; salt?: Buffer },
): VaultFile {
  const enc = aesEncrypt(dek, Buffer.from(JSON.stringify(payload), 'utf8'));
  const base = { version: 1 as const, mode, iv: b64(enc.iv), tag: b64(enc.tag), data: b64(enc.data) };
  if (mode === 'dpapi') {
    if (!opts.protector || !opts.protector.isAvailable()) throw new Error('当前系统不支持安全存储，请使用主密码模式');
    return { ...base, wrappedKey: b64(opts.protector.encrypt(dek)) };
  }
  if (!opts.password) throw new Error('缺少主密码');
  const salt = opts.salt ?? randomBytes(16);
  const kek = deriveKek(opts.password, salt);
  const wrapped = aesEncrypt(kek, dek);
  return {
    ...base,
    salt: b64(salt),
    keyIv: b64(wrapped.iv),
    keyTag: b64(wrapped.tag),
    encryptedKey: b64(wrapped.data),
  };
}

/** 复用已封装的 DEK，仅用新 iv 重新加密数据（避免每次保存都执行 scrypt） */
export function resealData(file: VaultFile, payload: VaultPayload, dek: Buffer): VaultFile {
  const enc = aesEncrypt(dek, Buffer.from(JSON.stringify(payload), 'utf8'));
  return { ...file, iv: b64(enc.iv), tag: b64(enc.tag), data: b64(enc.data) };
}

/** 解封 DEK */
export function unwrapDek(file: VaultFile, opts: { protector?: DpapiProtector; password?: string }): Buffer {
  try {
    if (file.mode === 'dpapi') {
      if (!opts.protector || !file.wrappedKey) throw new Error('缺少系统保护器');
      return opts.protector.decrypt(fromB64(file.wrappedKey));
    }
    if (!opts.password || !file.salt || !file.keyIv || !file.keyTag || !file.encryptedKey) {
      throw new Error('缺少主密码');
    }
    const kek = deriveKek(opts.password, fromB64(file.salt));
    return aesDecrypt(kek, fromB64(file.keyIv), fromB64(file.keyTag), fromB64(file.encryptedKey));
  } catch {
    throw new Error(file.mode === 'password' ? '主密码错误或数据已损坏' : '无法通过系统安全存储解密，数据可能来自其他 Windows 用户或已损坏');
  }
}

/** 用 DEK 解密载荷 */
export function openVault(file: VaultFile, dek: Buffer): VaultPayload {
  try {
    const plain = aesDecrypt(dek, fromB64(file.iv), fromB64(file.tag), fromB64(file.data));
    return JSON.parse(plain.toString('utf8')) as VaultPayload;
  } catch {
    throw new Error('密钥库数据已损坏或被篡改');
  }
}

// ---------- 加密备份 ----------

export interface BackupFile {
  format: 'deskauth-backup';
  version: 1;
  exportedAt: number;
  salt: string;
  iv: string;
  tag: string;
  data: string;
}

/** 加密备份（scrypt + AES-256-GCM），返回 JSON 文本 */
export function encryptBackup(accounts: AccountRecord[], password: string): string {
  if (!password) throw new Error('备份密码不能为空');
  const salt = randomBytes(16);
  const key = deriveKek(password, salt);
  const enc = aesEncrypt(key, Buffer.from(JSON.stringify({ accounts }), 'utf8'));
  const file: BackupFile = {
    format: 'deskauth-backup',
    version: 1,
    exportedAt: Date.now(),
    salt: b64(salt),
    iv: b64(enc.iv),
    tag: b64(enc.tag),
    data: b64(enc.data),
  };
  return JSON.stringify(file, null, 2);
}

/** 解密备份文件 */
export function decryptBackup(rawJson: string, password: string): { accounts: AccountRecord[]; exportedAt: number } {
  let file: BackupFile;
  try {
    file = JSON.parse(rawJson) as BackupFile;
  } catch {
    throw new Error('备份文件格式无效');
  }
  if (file.format !== 'deskauth-backup') throw new Error('不是有效的 DeskAuth 备份文件');
  try {
    const key = deriveKek(password, fromB64(file.salt));
    const plain = aesDecrypt(key, fromB64(file.iv), fromB64(file.tag), fromB64(file.data));
    const parsed = JSON.parse(plain.toString('utf8')) as { accounts: AccountRecord[] };
    return { accounts: parsed.accounts, exportedAt: file.exportedAt };
  } catch {
    throw new Error('备份密码错误或文件已损坏');
  }
}
