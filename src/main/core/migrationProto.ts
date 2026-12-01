/**
 * Google Authenticator 迁移二维码（otpauth-migration://）的 Protobuf 编解码，
 * 零外部依赖，手写 wire-format 读写。
 */
import type { OtpAlgorithm, OtpDigits, OtpType } from '../../shared/types';
import { base32Decode, base32Encode } from './base32';
import { normalizeLabel } from './otpauthUri';

export interface MigrationAccount {
  issuer: string;
  name: string;
  secret: string;
  type: OtpType;
  algorithm: OtpAlgorithm;
  digits: OtpDigits;
  counter: number;
}

export interface MigrationPayload {
  version: number;
  batchSize: number;
  batchIndex: number;
  batchId: number;
  accounts: MigrationAccount[];
}

// ---------- 写入器 ----------

class Writer {
  private bytes: number[] = [];

  /** 写 varint；负数按 64 位补码（10 字节） */
  varint(v: bigint): void {
    let x = BigInt.asUintN(64, v);
    while (x >= 0x80n) {
      this.bytes.push(Number(x & 0x7fn) | 0x80);
      x >>= 7n;
    }
    this.bytes.push(Number(x));
  }

  tag(field: number, wire: number): void {
    this.varint(BigInt((field << 3) | wire));
  }

  int(field: number, v: number): void {
    this.tag(field, 0);
    this.varint(BigInt(v));
  }

  bytesField(field: number, data: Uint8Array): void {
    this.tag(field, 2);
    this.varint(BigInt(data.length));
    for (const b of data) this.bytes.push(b);
  }

  string(field: number, s: string): void {
    this.bytesField(field, Buffer.from(s, 'utf8'));
  }

  finish(): Buffer {
    return Buffer.from(this.bytes);
  }
}

// ---------- 读取器 ----------

class Reader {
  private pos = 0;
  constructor(private buf: Uint8Array) {}

  get eof(): boolean {
    return this.pos >= this.buf.length;
  }

  varint(): bigint {
    let result = 0n;
    let shift = 0n;
    for (let i = 0; i < 10; i++) {
      if (this.pos >= this.buf.length) throw new Error('迁移数据已截断');
      const b = this.buf[this.pos++];
      result |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) return result;
      shift += 7n;
    }
    throw new Error('迁移数据 varint 过长');
  }

  take(n: number): Uint8Array {
    if (n < 0 || this.pos + n > this.buf.length) throw new Error('迁移数据已截断');
    const out = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }

  /** 读取下一个字段，返回字段号、线型与值 */
  next(): { field: number; wire: number; num?: bigint; data?: Uint8Array } {
    const key = Number(this.varint());
    const field = key >>> 3;
    const wire = key & 7;
    switch (wire) {
      case 0:
        return { field, wire, num: this.varint() };
      case 1:
        return { field, wire, data: this.take(8) };
      case 2: {
        const len = Number(this.varint());
        return { field, wire, data: this.take(len) };
      }
      case 5:
        return { field, wire, data: this.take(4) };
      default:
        throw new Error('迁移数据包含不支持的线型：' + wire);
    }
  }
}

const ALGO_FROM: Record<number, OtpAlgorithm> = { 0: 'SHA1', 1: 'SHA1', 2: 'SHA256', 3: 'SHA512' };
const ALGO_TO: Record<OtpAlgorithm, number> = { SHA1: 1, SHA256: 2, SHA512: 3 };

function decodeOtpParameters(data: Uint8Array): MigrationAccount {
  const r = new Reader(data);
  let secret: Uint8Array = new Uint8Array(0);
  let name = '';
  let issuer = '';
  let algo = 0;
  let digits = 0;
  let type = 0;
  let counter = 0;
  const dec = new TextDecoder();
  while (!r.eof) {
    const f = r.next();
    switch (f.field) {
      case 1:
        if (f.data) secret = f.data;
        break;
      case 2:
        if (f.data) name = dec.decode(f.data);
        break;
      case 3:
        if (f.data) issuer = dec.decode(f.data);
        break;
      case 4:
        algo = Number(BigInt.asIntN(32, f.num ?? 0n));
        break;
      case 5:
        digits = Number(BigInt.asIntN(32, f.num ?? 0n));
        break;
      case 6:
        type = Number(BigInt.asIntN(32, f.num ?? 0n));
        break;
      case 7:
        counter = Number(BigInt.asIntN(64, f.num ?? 0n));
        break;
    }
  }
  const label = normalizeLabel(issuer, name);
  return {
    issuer: label.issuer,
    name: label.name,
    secret: base32Encode(secret),
    type: type === 1 ? 'hotp' : 'totp',
    algorithm: ALGO_FROM[algo] ?? 'SHA1',
    digits: digits === 2 ? 8 : 6,
    counter: counter > 0 ? counter : 0,
  };
}

/** 解码迁移 payload 字节 */
export function decodeMigrationPayload(buf: Uint8Array): MigrationPayload {
  const r = new Reader(buf);
  const payload: MigrationPayload = { version: 0, batchSize: 1, batchIndex: 0, batchId: 0, accounts: [] };
  while (!r.eof) {
    const f = r.next();
    switch (f.field) {
      case 1:
        if (f.data) payload.accounts.push(decodeOtpParameters(f.data));
        break;
      case 2:
        payload.version = Number(BigInt.asIntN(32, f.num ?? 0n));
        break;
      case 3:
        payload.batchSize = Number(BigInt.asIntN(32, f.num ?? 0n));
        break;
      case 4:
        payload.batchIndex = Number(BigInt.asIntN(32, f.num ?? 0n));
        break;
      case 5:
        payload.batchId = Number(BigInt.asIntN(32, f.num ?? 0n));
        break;
    }
  }
  return payload;
}

/** 解析 otpauth-migration://offline?data=... */
export function parseMigrationUri(uri: string): MigrationPayload {
  const text = uri.trim();
  if (!/^otpauth-migration:\/\//i.test(text)) throw new Error('不是 otpauth-migration:// 迁移链接');
  const m = /[?&]data=([^&#]*)/.exec(text);
  if (!m) throw new Error('迁移链接中缺少 data 参数');
  let raw = m[1];
  try {
    raw = decodeURIComponent(raw);
  } catch {
    /* 保留原文本 */
  }
  // 查询串中的 + 可能被还原成空格，必须改回 +；同时兼容 Base64URL
  raw = raw.replace(/ /g, '+').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  while (raw.length % 4 !== 0) raw += '=';
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(raw)) throw new Error('迁移链接 data 不是有效的 Base64');
  return decodeMigrationPayload(Buffer.from(raw, 'base64'));
}

function encodeOtpParameters(a: MigrationAccount): Buffer {
  const w = new Writer();
  w.bytesField(1, base32Decode(a.secret));
  w.string(2, a.issuer ? `${a.issuer}:${a.name}` : a.name);
  if (a.issuer) w.string(3, a.issuer);
  w.int(4, ALGO_TO[a.algorithm]);
  w.int(5, a.digits === 8 ? 2 : 1);
  w.int(6, a.type === 'hotp' ? 1 : 2);
  if (a.type === 'hotp') w.tag(7, 0), w.varint(BigInt(a.counter));
  return w.finish();
}

/** 把账号分批编码为迁移链接，每批最多 batchSize 个 */
export function buildMigrationUris(accounts: MigrationAccount[], batchSize = 10): string[] {
  if (accounts.length === 0) return [];
  const batches: MigrationAccount[][] = [];
  for (let i = 0; i < accounts.length; i += batchSize) batches.push(accounts.slice(i, i + batchSize));
  const batchId = Math.floor(Math.random() * 0x7fffffff);
  return batches.map((batch, index) => {
    const w = new Writer();
    for (const a of batch) w.bytesField(1, encodeOtpParameters(a));
    w.int(2, 1);
    w.int(3, batches.length);
    w.int(4, index);
    w.int(5, batchId);
    return 'otpauth-migration://offline?data=' + encodeURIComponent(w.finish().toString('base64'));
  });
}

