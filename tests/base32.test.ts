import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, normalizeBase32 } from '../src/main/core/base32';

describe('base32', () => {
  // RFC 4648 §10 测试向量
  const vectors: Array<[string, string]> = [
    ['', ''],
    ['f', 'MY======'],
    ['fo', 'MZXQ===='],
    ['foo', 'MZXW6==='],
    ['foob', 'MZXW6YQ='],
    ['fooba', 'MZXW6YTB'],
    ['foobar', 'MZXW6YTBOI======'],
  ];
  it('编码符合 RFC 4648 测试向量', () => {
    for (const [plain, enc] of vectors) {
      expect(base32Encode(Buffer.from(plain), true)).toBe(enc);
      expect(base32Encode(Buffer.from(plain))).toBe(enc.replace(/=+$/, ''));
    }
  });
  it('解码符合测试向量', () => {
    for (const [plain, enc] of vectors.slice(1)) {
      expect(base32Decode(enc).toString()).toBe(plain);
    }
  });
  it('规整：忽略空白、连字符与大小写', () => {
    expect(normalizeBase32('mzxw 6ytb-oi')).toBe('MZXW6YTBOI');
  });
  it('非法字符与空输入抛出中文错误', () => {
    expect(() => base32Decode('ABC1')).toThrow('非法字符');
    expect(() => base32Decode('  ')).toThrow('不能为空');
  });
  it('往返一致（随机字节）', () => {
    const bytes = Buffer.from(Array.from({ length: 37 }, (_, i) => (i * 73 + 11) & 0xff));
    expect(base32Decode(base32Encode(bytes)).equals(bytes)).toBe(true);
  });
});
