/** 云端同步载荷的端到端加密（scrypt + AES-256-GCM） */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import type { AccountRecord } from '../../shared/types';

export interface SyncSnapshot {
  accounts: AccountRecord[];
  /** syncKey → 删除时间戳 */
  tombstones: Record<string, number>;
}

/** 口令错误或云端数据损坏 */
export class SyncPassphraseError extends Error {
  readonly code = 'PASSPHRASE_MISMATCH';
  constructor(message = '云端同步口令不正确，或云端数据已损坏') {
    super(message);
    this.name = 'SyncPassphraseError';
  }
}

interface CloudFile {
  format: 'deskauth-cloud-sync';
  version: 1;
  updatedAt: number;
  deviceId: string;
  salt: string;
  iv: string;
  tag: string;
  data: string;
}

const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } as const;

function deriveKey(passphrase: string, salt: Buffer): Buffer {
  return scryptSync(passphrase.normalize('NFKC'), salt, 32, SCRYPT);
}

/** 加密同步快照为 JSON 文本 */
export function encryptCloudPayload(snapshot: SyncSnapshot, passphrase: string, deviceId: string): string {
  if (!passphrase) throw new Error('同步口令不能为空');
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', deriveKey(passphrase, salt), iv);
  const data = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(snapshot), 'utf8')), cipher.final()]);
  const file: CloudFile = {
    format: 'deskauth-cloud-sync',
    version: 1,
    updatedAt: Date.now(),
    deviceId,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
  return JSON.stringify(file);
}

/** 解密云端文件；口令错误或被篡改抛出 SyncPassphraseError */
export function decryptCloudPayload(rawJson: string, passphrase: string): { snapshot: SyncSnapshot; updatedAt: number; deviceId: string } {
  let file: CloudFile;
  try {
    file = JSON.parse(rawJson) as CloudFile;
  } catch {
    throw new Error('云端同步文件格式无效');
  }
  if (file.format !== 'deskauth-cloud-sync') throw new Error('云端文件不是 DeskAuth 同步数据');
  try {
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(passphrase, Buffer.from(file.salt, 'base64')), Buffer.from(file.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(file.tag, 'base64'));
    const plain = Buffer.concat([decipher.update(Buffer.from(file.data, 'base64')), decipher.final()]);
    const parsed = JSON.parse(plain.toString('utf8')) as Partial<SyncSnapshot>;
    return {
      snapshot: { accounts: parsed.accounts ?? [], tombstones: parsed.tombstones ?? {} },
      updatedAt: file.updatedAt,
      deviceId: file.deviceId,
    };
  } catch {
    throw new SyncPassphraseError();
  }
}
