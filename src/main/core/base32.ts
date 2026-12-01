/** Base32 (RFC 4648) 编解码 */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** 规整 Base32 文本：去空白与连字符、转大写，并校验字符集 */
export function normalizeBase32(input: string): string {
  const cleaned = input.replace(/[\s-]+/g, '').toUpperCase().replace(/=+$/, '');
  if (cleaned.length === 0) throw new Error('密钥不能为空');
  if (!/^[A-Z2-7]+$/.test(cleaned)) throw new Error('密钥包含非法字符，仅支持 Base32（A-Z 与 2-7）');
  return cleaned;
}

/** Base32 解码为字节 */
export function base32Decode(input: string): Buffer {
  const s = normalizeBase32(input);
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s) {
    value = (value << 5) | ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  if (out.length === 0) throw new Error('密钥长度过短');
  return Buffer.from(out);
}

/** 字节编码为 Base32，默认不带 = 填充 */
export function base32Encode(bytes: Uint8Array, withPadding = false): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  if (withPadding) while (out.length % 8 !== 0) out += '=';
  return out;
}
