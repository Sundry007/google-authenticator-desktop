import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DpapiProtector } from '../src/main/core/vaultCrypto';
import { VaultStore } from '../src/main/core/vaultStore';
import { accountSyncKey } from '../src/main/core/syncMerge';

const protector: DpapiProtector = {
  isAvailable: () => true,
  encrypt: (b) => Buffer.from(b.map((x) => x ^ 0x5a)),
  decrypt: (b) => Buffer.from(b.map((x) => x ^ 0x5a)),
};

describe('VaultStore 同步相关状态', () => {
  let dir: string;
  let path: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'deskauth-vs-'));
    path = join(dir, 'vault.json');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('删除写入墓碑、重新添加清除墓碑，且同步密钥与墓碑加密落盘并可恢复', () => {
    const s = new VaultStore(path, protector);
    s.load();
    const v = s.addAccount({ issuer: 'GitHub', name: 'a', secret: 'JBSWY3DPEHPK3PXP' });
    s.updateSyncSecrets({ refreshToken: 'REFRESH-TOKEN-XYZ', passphrase: 'PASS-PHRASE-XYZ' });
    s.deleteAccount(v.id);
    const key = accountSyncKey({ secret: 'JBSWY3DPEHPK3PXP', type: 'totp' });
    expect(s.getSyncSnapshot().tombstones[key]).toBeGreaterThan(0);

    const raw = readFileSync(path, 'utf8');
    expect(raw).not.toContain('REFRESH-TOKEN-XYZ');
    expect(raw).not.toContain('PASS-PHRASE-XYZ');

    const s2 = new VaultStore(path, protector);
    s2.load();
    expect(s2.getSyncSecrets()).toMatchObject({ refreshToken: 'REFRESH-TOKEN-XYZ', passphrase: 'PASS-PHRASE-XYZ' });
    expect(s2.getSyncSecrets().deviceId).toBeTruthy();
    expect(s2.getSyncSnapshot().tombstones[key]).toBeGreaterThan(0);
    s2.addAccount({ issuer: 'GitHub', name: 'a', secret: 'JBSWY3DPEHPK3PXP' });
    expect(s2.getSyncSnapshot().tombstones[key]).toBeUndefined();
  });

  it('主密码模式锁定后清空同步密钥，解锁后恢复；退出登录保留 Client 配置', () => {
    const s = new VaultStore(path, protector);
    s.load();
    s.updateSyncSecrets({ clientId: 'c.apps.googleusercontent.com', clientSecret: 'cs', refreshToken: 'rt' });
    s.enablePasswordMode('pw1234');
    s.lock();
    expect(s.getSyncSecrets()).toEqual({});
    s.unlockWithPassword('pw1234');
    expect(s.getSyncSecrets().refreshToken).toBe('rt');
    s.clearSyncAuth();
    expect(s.getSyncSecrets()).toMatchObject({ clientId: 'c.apps.googleusercontent.com', clientSecret: 'cs' });
    expect(s.getSyncSecrets().refreshToken).toBeUndefined();
  });

  it('用户修改触发变更回调，应用合并快照不触发', () => {
    const s = new VaultStore(path, protector);
    s.load();
    let n = 0;
    s.setOnDataMutated(() => void n++);
    s.addAccount({ issuer: 'A', name: 'b', secret: 'JBSWY3DPEHPK3PXP' });
    expect(n).toBe(1);
    s.applyMergedSnapshot({ accounts: [], tombstones: {} });
    expect(n).toBe(1);
  });
});
