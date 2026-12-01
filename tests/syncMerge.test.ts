import { describe, expect, it } from 'vitest';
import { accountSyncKey, mergeSyncSnapshots, TOMBSTONE_TTL_MS } from '../src/main/core/syncMerge';
import type { SyncSnapshot } from '../src/main/core/syncCrypto';
import type { AccountRecord } from '../src/shared/types';

const A = 'JBSWY3DPEHPK3PXP';
const B = 'GEZDGNBVGY3TQOJQ';
const rec = (over: Partial<AccountRecord> = {}): AccountRecord => ({
  id: 'id-' + (over.secret ?? A),
  issuer: 'GitHub',
  name: 'alice',
  secret: A,
  type: 'totp',
  algorithm: 'SHA1',
  digits: 6,
  period: 30,
  counter: 0,
  pinned: false,
  color: '#fff',
  note: '',
  createdAt: 1000,
  updatedAt: 1000,
  order: 0,
  ...over,
});
const snap = (accounts: AccountRecord[] = [], tombstones: Record<string, number> = {}): SyncSnapshot => ({ accounts, tombstones });
const NOW = 10_000_000;

describe('accountSyncKey', () => {
  it('忽略空白、连字符、填充与大小写', () => {
    expect(accountSyncKey({ secret: 'jbsw y3dp-ehpk3pxp==', type: 'totp' })).toBe('JBSWY3DPEHPK3PXP|totp');
  });
});

describe('mergeSyncSnapshots', () => {
  it('双端各自新增：合并为并集，双方都需要更新', () => {
    const l = snap([rec()]);
    const r = snap([rec({ secret: B, issuer: 'AWS', id: 'r-b', order: 1 })]);
    const m = mergeSyncSnapshots(l, r, NOW);
    expect(m.merged.accounts.map((a) => a.issuer).sort()).toEqual(['AWS', 'GitHub']);
    expect(m.localChanged).toBe(true);
    expect(m.remoteChanged).toBe(true);
    expect(m.stats).toEqual({ added: 1, updated: 0, deleted: 0 });
  });

  it('相同密钥不重复，内容一致时双方均无变化', () => {
    const m = mergeSyncSnapshots(snap([rec()]), snap([rec({ id: 'other-id' })]), NOW);
    expect(m.merged.accounts).toHaveLength(1);
    expect(m.merged.accounts[0].id).toBe('id-' + A); // 保留本地 id
    expect(m.localChanged).toBe(false);
    expect(m.remoteChanged).toBe(false);
  });

  it('编辑冲突：updatedAt 较新者胜出', () => {
    const l = snap([rec({ note: '本地', updatedAt: 2000 })]);
    const r = snap([rec({ note: '远端', updatedAt: 3000 })]);
    const m = mergeSyncSnapshots(l, r, NOW);
    expect(m.merged.accounts[0].note).toBe('远端');
    expect(m.localChanged).toBe(true);
    expect(m.remoteChanged).toBe(false);
    expect(m.stats.updated).toBe(1);
    // 角色互换：较新的一方作为本地，则只需要更新远端
    const m2 = mergeSyncSnapshots(r, l, NOW);
    expect(m2.merged.accounts[0].note).toBe('远端');
    expect(m2.localChanged).toBe(false);
    expect(m2.remoteChanged).toBe(true);
  });

  it('HOTP 计数器取较大值，不会倒退', () => {
    const l = snap([rec({ type: 'hotp', counter: 9, updatedAt: 2000 })]);
    const r = snap([rec({ type: 'hotp', counter: 5, updatedAt: 3000, note: '新' })]);
    const m = mergeSyncSnapshots(l, r, NOW);
    expect(m.merged.accounts[0]).toMatchObject({ counter: 9, note: '新' });
    expect(m.remoteChanged).toBe(true);
  });

  it('墓碑传播删除：远端删除后本地账号被移除', () => {
    const key = accountSyncKey({ secret: A, type: 'totp' });
    const l = snap([rec({ updatedAt: 1000 })]);
    const r = snap([], { [key]: 5000 });
    const m = mergeSyncSnapshots(l, r, NOW);
    expect(m.merged.accounts).toHaveLength(0);
    expect(m.merged.tombstones[key]).toBe(5000);
    expect(m.localChanged).toBe(true);
    expect(m.remoteChanged).toBe(false);
    expect(m.stats.deleted).toBe(1);
  });

  it('本地删除也会写回远端', () => {
    const key = accountSyncKey({ secret: A, type: 'totp' });
    const m = mergeSyncSnapshots(snap([], { [key]: 5000 }), snap([rec({ updatedAt: 1000 })]), NOW);
    expect(m.merged.accounts).toHaveLength(0);
    expect(m.localChanged).toBe(false);
    expect(m.remoteChanged).toBe(true);
  });

  it('删除后重新添加：较新的账号复活，旧墓碑被清除', () => {
    const key = accountSyncKey({ secret: A, type: 'totp' });
    const l = snap([rec({ updatedAt: 8000 })]);
    const r = snap([], { [key]: 5000 });
    const m = mergeSyncSnapshots(l, r, NOW);
    expect(m.merged.accounts).toHaveLength(1);
    expect(m.merged.tombstones[key]).toBeUndefined();
    expect(m.remoteChanged).toBe(true);
  });

  it('超过 180 天的墓碑被清理', () => {
    const old = NOW - TOMBSTONE_TTL_MS - 1;
    const fresh = NOW - 1000;
    const m = mergeSyncSnapshots(snap([], { 'OLD|totp': old, 'NEW|totp': fresh }), snap(), NOW);
    expect(m.merged.tombstones).toEqual({ 'NEW|totp': fresh });
  });

  it('不同类型（totp/hotp）视为不同账号', () => {
    const m = mergeSyncSnapshots(snap([rec()]), snap([rec({ type: 'hotp' })]), NOW);
    expect(m.merged.accounts).toHaveLength(2);
  });
});
