import { describe, expect, it } from 'vitest';
import { buildOtpAuthUri, parseOtpAuthUri } from '../src/main/core/otpauthUri';

describe('otpauth URI', () => {
  it('解析标准 TOTP 链接并拆分 issuer', () => {
    const r = parseOtpAuthUri('otpauth://totp/Example%3Aalice%40google.com?secret=jbsw y3dp-ehpk3pxp&issuer=Example');
    expect(r).toMatchObject({ issuer: 'Example', name: 'alice@google.com', secret: 'JBSWY3DPEHPK3PXP', type: 'totp', algorithm: 'SHA1', digits: 6, period: 30 });
  });
  it('无 issuer 参数时从 label 前缀推断', () => {
    const r = parseOtpAuthUri('otpauth://totp/GitHub:bob?secret=JBSWY3DPEHPK3PXP');
    expect(r.issuer).toBe('GitHub');
    expect(r.name).toBe('bob');
  });
  it('解析 HOTP、算法、位数与周期', () => {
    const r = parseOtpAuthUri('otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=7&algorithm=sha256&digits=8');
    expect(r).toMatchObject({ type: 'hotp', counter: 7, algorithm: 'SHA256', digits: 8 });
    const t = parseOtpAuthUri('otpauth://totp/x?secret=JBSWY3DPEHPK3PXP&period=60');
    expect(t.period).toBe(60);
  });
  it('缺少 secret 或类型错误时抛错', () => {
    expect(() => parseOtpAuthUri('otpauth://totp/x')).toThrow('secret');
    expect(() => parseOtpAuthUri('otpauth://foo/x?secret=AAAA')).toThrow('不支持');
    expect(() => parseOtpAuthUri('http://a.com')).toThrow();
  });
  it('生成后再解析保持一致', () => {
    const a = { issuer: '谷歌 Google', name: 'a b@c.com', secret: 'JBSWY3DPEHPK3PXP', type: 'totp' as const, algorithm: 'SHA512' as const, digits: 8 as const, period: 60, counter: 0 };
    expect(parseOtpAuthUri(buildOtpAuthUri(a))).toEqual(a);
  });
});
