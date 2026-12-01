import { describe, expect, it } from 'vitest';
import { buildMigrationUris, parseMigrationUri, type MigrationAccount } from '../src/main/core/migrationProto';

const sample = (n: number): MigrationAccount => ({
  issuer: n % 2 ? 'GitHub' : '',
  name: n % 2 ? `user${n}` : `Plain${n}:me@x.com`,
  secret: 'JBSWY3DPEHPK3PXP',
  type: n % 5 === 0 ? 'hotp' : 'totp',
  algorithm: (['SHA1', 'SHA256', 'SHA512'] as const)[n % 3],
  digits: n % 4 === 0 ? 8 : 6,
  counter: n % 5 === 0 ? n : 0,
});

describe('迁移二维码 Protobuf', () => {
  it('构建后解析往返一致，并按每批 10 个分批', () => {
    const accounts = Array.from({ length: 23 }, (_, i) => sample(i + 1));
    const uris = buildMigrationUris(accounts);
    expect(uris).toHaveLength(3);
    const parsed = uris.map(parseMigrationUri);
    expect(parsed.map((p) => p.accounts.length)).toEqual([10, 10, 3]);
    expect(parsed.map((p) => p.batchIndex)).toEqual([0, 1, 2]);
    expect(new Set(parsed.map((p) => p.batchId)).size).toBe(1);
    expect(parsed.every((p) => p.batchSize === 3 && p.version === 1)).toBe(true);
    const flat = parsed.flatMap((p) => p.accounts);
    // 空 issuer 的账号，name 中 "Issuer:account" 会被拆分
    expect(flat[0]).toMatchObject({ issuer: 'GitHub', name: 'user1', algorithm: 'SHA256', digits: 6, type: 'totp' });
    expect(flat[1]).toMatchObject({ issuer: 'Plain2', name: 'me@x.com', algorithm: 'SHA512' });
    expect(flat[4]).toMatchObject({ type: 'hotp', counter: 5 });
    expect(flat[3].digits).toBe(8);
  });

  it('兼容 + 被替换成空格、Base64URL 与缺失 padding', () => {
    const [uri] = buildMigrationUris([sample(1), sample(2), sample(3)]);
    const data = decodeURIComponent(/data=(.*)$/.exec(uri)![1]);
    const mangled = 'otpauth-migration://offline?data=' + data.replace(/\+/g, ' ').replace(/=+$/, '');
    expect(parseMigrationUri(mangled).accounts).toHaveLength(3);
    const url = 'otpauth-migration://offline?data=' + data.replace(/\+/g, '-').replace(/\//g, '_');
    expect(parseMigrationUri(url).accounts).toHaveLength(3);
  });

  it('负数 batch_id（10 字节 varint）被正确还原', () => {
    // 手工构造：version=1, batch_size=1, batch_index=0, batch_id=-123456789（int32 负数按 64 位补码写）
    const neg = BigInt.asUintN(64, -123456789n);
    const varint: number[] = [];
    let x = neg;
    while (x >= 0x80n) {
      varint.push(Number(x & 0x7fn) | 0x80);
      x >>= 7n;
    }
    varint.push(Number(x));
    expect(varint).toHaveLength(10);
    const bytes = Buffer.from([0x10, 1, 0x18, 1, 0x20, 0, 0x28, ...varint]);
    const uri = 'otpauth-migration://offline?data=' + encodeURIComponent(bytes.toString('base64'));
    expect(parseMigrationUri(uri).batchId).toBe(-123456789);
  });

  it('未知字段被跳过；非法输入抛出中文错误', () => {
    const bytes = Buffer.from([0x38, 0x05, 0x42, 0x02, 0x61, 0x62, 0x10, 0x01]); // 未知 field 7(varint) 与 field 8(bytes)
    const uri = 'otpauth-migration://offline?data=' + encodeURIComponent(bytes.toString('base64'));
    expect(parseMigrationUri(uri).version).toBe(1);
    expect(() => parseMigrationUri('otpauth://totp/x')).toThrow('迁移链接');
    expect(() => parseMigrationUri('otpauth-migration://offline')).toThrow('data');
    expect(() => parseMigrationUri('otpauth-migration://offline?data=CgM')).toThrow();
  });
});
