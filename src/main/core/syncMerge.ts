/** 本地与云端快照的双向合并：LWW + 墓碑删除传播 */
import type { AccountRecord } from '../../shared/types';
import type { SyncSnapshot } from './syncCrypto';

export const TOMBSTONE_TTL_MS = 180 * 24 * 3600 * 1000;

/** 跨设备稳定的账号标识：规整密钥 + 类型 */
export function accountSyncKey(a: { secret: string; type: string }): string {
  return a.secret.replace(/[\s=-]+/g, '').toUpperCase() + '|' + a.type;
}

export interface MergeResult {
  merged: SyncSnapshot;
  localChanged: boolean;
  remoteChanged: boolean;
  stats: { added: number; updated: number; deleted: number };
}

/** 判断两条账号记录的同步相关内容是否一致 */
function sameRecord(a: AccountRecord, b: AccountRecord): boolean {
  return (
    a.issuer === b.issuer &&
    a.name === b.name &&
    a.pinned === b.pinned &&
    a.color === b.color &&
    a.note === b.note &&
    a.order === b.order &&
    a.counter === b.counter &&
    a.algorithm === b.algorithm &&
    a.digits === b.digits &&
    a.period === b.period
  );
}

function sameTombstones(a: Record<string, number>, b: Record<string, number>): boolean {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}

function sameSet(a: AccountRecord[], b: AccountRecord[]): boolean {
  if (a.length !== b.length) return false;
  const map = new Map(b.map((x) => [accountSyncKey(x), x]));
  return a.every((x) => {
    const y = map.get(accountSyncKey(x));
    return !!y && sameRecord(x, y);
  });
}

/** 合并本地与远端快照 */
export function mergeSyncSnapshots(local: SyncSnapshot, remote: SyncSnapshot, nowMs: number = Date.now()): MergeResult {
  const localMap = new Map(local.accounts.map((a) => [accountSyncKey(a), a]));
  const remoteMap = new Map(remote.accounts.map((a) => [accountSyncKey(a), a]));
  const keys = new Set<string>([...localMap.keys(), ...remoteMap.keys(), ...Object.keys(local.tombstones), ...Object.keys(remote.tombstones)]);

  const accounts: AccountRecord[] = [];
  const tombstones: Record<string, number> = {};
  const stats = { added: 0, updated: 0, deleted: 0 };

  for (const k of keys) {
    const L = localMap.get(k);
    const R = remoteMap.get(k);
    const deletedAt = Math.max(local.tombstones[k] ?? 0, remote.tombstones[k] ?? 0);

    let winner: AccountRecord | undefined;
    if (L && R) {
      winner = R.updatedAt > L.updatedAt ? { ...R, id: L.id } : { ...L };
      if (winner.type === 'hotp') winner.counter = Math.max(L.counter, R.counter);
    } else {
      winner = L ?? R;
    }

    if (winner && deletedAt > winner.updatedAt) {
      // 删除胜出
      if (nowMs - deletedAt <= TOMBSTONE_TTL_MS) tombstones[k] = deletedAt;
      if (L) stats.deleted++;
      continue;
    }
    if (winner) {
      accounts.push(winner);
      if (!L) stats.added++;
      else if (!sameRecord(L, winner)) stats.updated++;
    } else if (deletedAt > 0 && nowMs - deletedAt <= TOMBSTONE_TTL_MS) {
      tombstones[k] = deletedAt;
    }
  }

  accounts.sort((a, b) => a.order - b.order);
  const merged: SyncSnapshot = { accounts, tombstones };
  return {
    merged,
    localChanged: !sameSet(merged.accounts, local.accounts) || !sameTombstones(merged.tombstones, local.tombstones),
    remoteChanged: !sameSet(merged.accounts, remote.accounts) || !sameTombstones(merged.tombstones, remote.tombstones),
    stats,
  };
}
