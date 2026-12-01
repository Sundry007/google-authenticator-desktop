import { describe, expect, it } from 'vitest';
import { generateHotp, generateTotp } from '../src/main/core/otp';

describe('HOTP (RFC 4226 附录 D)', () => {
  const secret = Buffer.from('12345678901234567890');
  const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
  it('前 10 个计数器与官方向量一致', () => {
    expected.forEach((code, i) => expect(generateHotp(secret, i)).toBe(code));
  });
});

describe('TOTP (RFC 6238 附录 B)', () => {
  const sha1 = Buffer.from('12345678901234567890');
  const sha256 = Buffer.from('12345678901234567890123456789012');
  const sha512 = Buffer.from('1234567890123456789012345678901234567890123456789012345678901234');
  const cases: Array<[number, string, string, string]> = [
    [59, '94287082', '46119246', '90693936'],
    [1111111109, '07081804', '68084774', '25091201'],
    [1111111111, '14050471', '67062674', '99943326'],
    [1234567890, '89005924', '91819424', '93441116'],
    [2000000000, '69279037', '90698825', '38618901'],
    [20000000000, '65353130', '77737706', '47863826'],
  ];
  it('8 位验证码与官方向量一致', () => {
    for (const [t, c1, c256, c512] of cases) {
      const ts = t * 1000;
      expect(generateTotp(sha1, { timestampMs: ts, digits: 8, algorithm: 'SHA1' }).code).toBe(c1);
      expect(generateTotp(sha256, { timestampMs: ts, digits: 8, algorithm: 'SHA256' }).code).toBe(c256);
      expect(generateTotp(sha512, { timestampMs: ts, digits: 8, algorithm: 'SHA512' }).code).toBe(c512);
    }
  });
  it('返回周期边界与下一个验证码', () => {
    const r = generateTotp(sha1, { timestampMs: 59_000, digits: 8 });
    expect(r.periodStartMs).toBe(30_000);
    expect(r.periodEndMs).toBe(60_000);
    expect(r.nextCode).toBe(generateTotp(sha1, { timestampMs: 60_000, digits: 8 }).code);
  });
});
