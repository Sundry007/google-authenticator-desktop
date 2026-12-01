import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { decryptBackup, encryptBackup, newDek, openVault, sealVault, unwrapDek, type DpapiProtector, type VaultFile } from '../src/main/core/vaultCrypto';
import { VaultStore } from '../src/main/core/vaultStore';
import { buildMigrationUris } from '../src/main/core/migrationProto';
import { buildOtpAuthUri } from '../src/main/core/otpauthUri';

/** 模拟 DPAPI：简单异或，仅测试用 */
const mockProtector: DpapiProtector = {
  isAvailable: () => true,
  encrypt: (b) => Buffer.from(b.map((x) => x ^ 0x5a)),
  decrypt: (b) => Buffer.from(b.map((x) => x ^ 0x5a)),
};
const noProtector: DpapiProtector = { isAvailable: () => false, encrypt: () => { throw new Error('x'); }, decrypt: () => { throw new Error('x'); } };

describe('vaultCrypto', () => {
  it('password 模式：正确密码可解封，错误密码抛中文错误', () => {
    const dek = newDek();
    const file = sealVault({ accounts: [] }, dek, 'password', { password: 'pw1234' });
    expect(unwrapDek(file, { password: 'pw1234' }).equals(dek)).toBe(true);
    expect(() => unwrapDek(file, { password: 'wrong' })).toThrow('主密码错误或数据已损坏');
  });
  it('数据密文被篡改时检测失败', () => {
    const dek = newDek();
    const file = sealVault({ accounts: [] }, dek, 'dpapi', { protector: mockProtector });
    const buf = Buffer.from(file.data, 'base64');
    buf[0] ^= 1;
    expect(() => openVault({ ...file, data: buf.toString('base64') }, dek)).toThrow('损坏');
  });
  it('备份加解密往返；密码错误失败', () => {
    const accounts = [{ id: '1', issuer: 'A', name: 'b', secret: 'JBSWY3DPEHPK3PXP' }] as never;
    const raw = encryptBackup(accounts, 'bk-pass');
    expect(decryptBackup(raw, 'bk-pass').accounts).toHaveLength(1);
    expect(() => decryptBackup(raw, 'nope')).toThrow('备份密码错误');
    expect(() => decryptBackup('{}', 'x')).toThrow('不是有效');
  });
});

describe('VaultStore', () => {
  let dir: string;
  let path: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'deskauth-'));
    path = join(dir, 'vault.json');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const add = (s: VaultStore, name = 'alice', secret = 'JBSWY3DPEHPK3PXP') => s.addAccount({ issuer: 'GitHub', name, secret });

  it('首次启动自动创建免密库，增删改后重启可恢复', () => {
    const s = new VaultStore(path, mockProtector);
    s.load();
    expect(s.getStatus()).toMatchObject({ initialized: true, locked: false, lockMode: 'dpapi' });
    const v = add(s);
    expect(v.currentCode).toMatch(/^\d{6}$/);
    expect('secret' in v).toBe(false);
    expect(() => add(s)).toThrow('已存在');
    s.togglePin(v.id);
    s.updateAccount(v.id, { note: '备注' });
    const s2 = new VaultStore(path, mockProtector);
    s2.load();
    const list = s2.listAccountCodes();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ pinned: true, note: '备注', issuer: 'GitHub' });
    // 磁盘上不应出现明文密钥
    expect(readFileSync(path, 'utf8')).not.toContain('JBSWY3DPEHPK3PXP');
    s2.deleteAccount(v.id);
    expect(s2.listAccountCodes()).toHaveLength(0);
  });

  it('主密码模式：启用、锁定、错误密码、解锁、修改、关闭', () => {
    const s = new VaultStore(path, mockProtector);
    s.load();
    add(s);
    s.enablePasswordMode('secret1');
    expect(s.getStatus().lockMode).toBe('password');
    s.lock();
    expect(s.getStatus()).toMatchObject({ locked: true, accountCount: 0 });
    expect(() => s.listAccountCodes()).toThrow('已锁定');
    expect(() => add(s, 'bob')).toThrow('已锁定');

    const s2 = new VaultStore(path, mockProtector);
    s2.load();
    expect(s2.isLocked()).toBe(true);
    expect(() => s2.unlockWithPassword('bad')).toThrow('主密码错误');
    s2.unlockWithPassword('secret1');
    expect(s2.listAccountCodes()).toHaveLength(1);
    add(s2, 'carol'); // 解锁后保存复用封装密钥
    s2.changePassword('secret1', 'secret2');
    expect(() => s2.changePassword('wrong', 'abcd1234')).toThrow();
    s2.lock();
    s2.unlockWithPassword('secret2');
    expect(s2.listAccountCodes()).toHaveLength(2);
    s2.disablePasswordMode('secret2');
    const s3 = new VaultStore(path, mockProtector);
    s3.load();
    expect(s3.getStatus()).toMatchObject({ lockMode: 'dpapi', locked: false, accountCount: 2 });
  });

  it('系统安全存储不可用时需先设置主密码', () => {
    const s = new VaultStore(path, noProtector);
    s.load();
    expect(s.getStatus()).toMatchObject({ initialized: false, dpapiAvailable: false });
    expect(() => add(s)).toThrow('主密码');
    s.enablePasswordMode('abcd');
    expect(add(s).issuer).toBe('GitHub');
  });

  it('解析导入文本：混合链接、重复标记与错误收集', () => {
    const s = new VaultStore(path, mockProtector);
    s.load();
    add(s);
    const mig = buildMigrationUris([
      { issuer: 'GitHub', name: 'alice', secret: 'JBSWY3DPEHPK3PXP', type: 'totp', algorithm: 'SHA1', digits: 6, counter: 0 },
      { issuer: 'AWS', name: 'root', secret: 'MFRGGZDFMZTWQ2LK', type: 'totp', algorithm: 'SHA1', digits: 6, counter: 0 },
    ])[0];
    const direct = buildOtpAuthUri({ issuer: 'Cloudflare', name: 'me', secret: 'GEZDGNBVGY3TQOJQ', type: 'totp', algorithm: 'SHA1', digits: 6, period: 30, counter: 0 });
    const r = s.parseImportText(`${mig}\n  ${direct}\notpauth://totp/bad`);
    expect(r.candidates.map((c) => [c.issuer, c.isDuplicate])).toEqual([['GitHub', true], ['AWS', false], ['Cloudflare', false]]);
    expect(r.candidates[0].batchSize).toBe(1);
    expect(r.errors).toHaveLength(1);
    expect(s.importAccounts(r.candidates)).toEqual({ added: 2, skipped: 1 });
    expect(s.listAccountCodes()).toHaveLength(3);
    // 导出迁移码再解析，数量一致
    const exported = s.exportMigrationUris();
    expect(s.parseImportText(exported.join('\n')).candidates).toHaveLength(3);
  });

  it('备份导出与恢复（合并去重）', () => {
    const s = new VaultStore(path, mockProtector);
    s.load();
    add(s, 'a');
    add(s, 'b', 'GEZDGNBVGY3TQOJQ');
    const raw = s.exportBackupText('bkpw');
    const p2 = join(dir, 'v2.json');
    const t = new VaultStore(p2, mockProtector);
    t.load();
    expect(t.importBackupText(raw, 'bkpw')).toEqual({ added: 2, skipped: 0 });
    expect(t.importBackupText(raw, 'bkpw')).toEqual({ added: 0, skipped: 2 });
    expect(() => t.importBackupText(raw, 'bad')).toThrow('备份密码错误');
  });

  it('HOTP 计数器递增改变验证码', () => {
    const s = new VaultStore(path, mockProtector);
    s.load();
    const v = s.addAccount({ issuer: 'H', name: 'x', secret: 'JBSWY3DPEHPK3PXP', type: 'hotp' });
    const before = v.currentCode;
    s.incrementHotp(v.id);
    const after = s.listAccountCodes()[0];
    expect(after.counter).toBe(1);
    expect(after.currentCode).not.toBe(before);
  });

  it('损坏的 vault.json 在 dpapi 模式下加载失败', () => {
    const s = new VaultStore(path, mockProtector);
    s.load();
    add(s);
    const f = JSON.parse(readFileSync(path, 'utf8')) as VaultFile;
    f.tag = Buffer.alloc(16).toString('base64');
    writeFileSync(path, JSON.stringify(f));
    expect(() => new VaultStore(path, mockProtector).load()).toThrow('损坏');
  });
});
