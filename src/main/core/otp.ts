/** HOTP (RFC 4226) / TOTP (RFC 6238) 实现 */
import { createHmac } from 'node:crypto';
import type { OtpAlgorithm, OtpDigits } from '../../shared/types';
import { base32Decode } from './base32';

const HASH_NAME: Record<OtpAlgorithm, string> = {
  SHA1: 'sha1',
  SHA256: 'sha256',
  SHA512: 'sha512',
};

/** 生成 HOTP 验证码 */
export function generateHotp(
  secretBytes: Uint8Array,
  counter: number | bigint,
  digits: OtpDigits = 6,
  algorithm: OtpAlgorithm = 'SHA1',
): string {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac(HASH_NAME[algorithm], secretBytes).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const bin =
    ((hmac[offset] & 0x7f) << 24) |
    (hmac[offset + 1] << 16) |
    (hmac[offset + 2] << 8) |
    hmac[offset + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}

export interface TotpOptions {
  timestampMs?: number;
  period?: number;
  digits?: OtpDigits;
  algorithm?: OtpAlgorithm;
}

export interface TotpResult {
  code: string;
  nextCode: string;
  periodStartMs: number;
  periodEndMs: number;
  counter: number;
}

/** 生成 TOTP 验证码及下一个周期的验证码 */
export function generateTotp(secretBytes: Uint8Array, options: TotpOptions = {}): TotpResult {
  const { timestampMs = Date.now(), period = 30, digits = 6, algorithm = 'SHA1' } = options;
  const counter = Math.floor(timestampMs / 1000 / period);
  return {
    code: generateHotp(secretBytes, counter, digits, algorithm),
    nextCode: generateHotp(secretBytes, counter + 1, digits, algorithm),
    periodStartMs: counter * period * 1000,
    periodEndMs: (counter + 1) * period * 1000,
    counter,
  };
}

/** 便捷包装：直接用 Base32 密钥生成 TOTP */
export function generateCodeFromBase32(secret: string, options: TotpOptions = {}): TotpResult {
  return generateTotp(base32Decode(secret), options);
}
