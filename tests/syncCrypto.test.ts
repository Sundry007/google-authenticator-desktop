import { describe, expect, it } from 'vitest';
import { decryptCloudPayload, encryptCloudPayload, SyncPassphraseError, type SyncSnapshot } from '../src/main/core/syncCrypto';
import type { AccountRecord } from '../src/shared/types';

const rec = (over: Partial<AccountRecord> = {}): AccountRecord => ({
  id: 'id-1',
  issuer: 'GitHub',
  name: 'alice',
  secret: 'JBSWY3DPEHPK3PXP',
  type: 'totp',
  algorithm: 'SHA1',
  digits: 6,
  period: 30,
  counter: 0,
  pinned: false,
  color: '#fff',
  note: '',
  createdAt: 1,
  updatedAt: 1,
  order: 0,
  ...over,
});

const snap: SyncSnapshot = { accounts: [rec(), rec({ id: 'id-2', issuer: '谷歌', secret: 'GEZDGNBVGY3TQOJQ' })], tombstones: { 'ABC|totp': 123 } };

describe('云同步加密', () => {
  it('加解密往返一致，且密文中不含明文密钥', () => {
    const raw = encryptCloudPayload(snap, '口令-123456', 'dev-A');
    expect(raw).not.toContain('JBSWY3DPEHPK3PXP');
    const r = decryptCloudPayload(raw, '口令-123456');
    expect(r.snapshot).toEqual(snap);
    expect(r.deviceId).toBe('dev-A');
    expect(r.updatedAt).toBeGreaterThan(0);
  });
  it('错误口令抛 SyncPassphraseError', () => {
    const raw = encryptCloudPayload(snap, 'right-pass', 'd');
    expect(() => decryptCloudPayload(raw, 'wrong-pass')).toThrow(SyncPassphraseError);
    expect(() => decryptCloudPayload(raw, 'wrong-pass')).toThrow('云端同步口令不正确');
  });
  it('密文或 tag 被篡改时检测失败', () => {
    const f = JSON.parse(encryptCloudPayload(snap, 'right-pass', 'd'));
    const data = Buffer.from(f.data, 'base64');
    data[0] ^= 1;
    expect(() => decryptCloudPayload(JSON.stringify({ ...f, data: data.toString('base64') }), 'right-pass')).toThrow(SyncPassphraseError);
    const tag = Buffer.from(f.tag, 'base64');
    tag[0] ^= 1;
    expect(() => decryptCloudPayload(JSON.stringify({ ...f, tag: tag.toString('base64') }), 'right-pass')).toThrow(SyncPassphraseError);
  });
  it('格式校验：非 JSON 与非 DeskAuth 文件', () => {
    expect(() => decryptCloudPayload('not json', 'x')).toThrow('格式无效');
    expect(() => decryptCloudPayload('{"format":"other"}', 'x')).toThrow('不是 DeskAuth');
  });
  it('空口令拒绝加密', () => {
    expect(() => encryptCloudPayload(snap, '', 'd')).toThrow('不能为空');
  });
});
