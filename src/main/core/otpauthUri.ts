/** otpauth:// URI 的解析与生成 */
import type { OtpAlgorithm, OtpDigits, OtpType } from '../../shared/types';
import { normalizeBase32 } from './base32';

export interface ParsedOtpAuth {
  issuer: string;
  name: string;
  secret: string;
  type: OtpType;
  algorithm: OtpAlgorithm;
  digits: OtpDigits;
  period: number;
  counter: number;
}

/** 规整 issuer 与 name：拆分 "Issuer:account" 并去除重复前缀 */
export function normalizeLabel(issuerRaw: string, nameRaw: string): { issuer: string; name: string } {
  let issuer = (issuerRaw ?? '').trim();
  let name = (nameRaw ?? '').trim();
  const idx = name.indexOf(':');
  if (idx > 0) {
    const prefix = name.slice(0, idx).trim();
    const rest = name.slice(idx + 1).trim();
    if (!issuer) {
      issuer = prefix;
      name = rest;
    } else if (prefix.toLowerCase() === issuer.toLowerCase()) {
      name = rest;
    }
  }
  return { issuer, name };
}

/** 解析算法名，容错大小写与连字符 */
export function parseAlgorithm(v: string | null | undefined): OtpAlgorithm {
  const s = (v ?? '').toUpperCase().replace(/-/g, '');
  if (s === 'SHA256') return 'SHA256';
  if (s === 'SHA512') return 'SHA512';
  return 'SHA1';
}

/** 解析 otpauth://totp|hotp/... */
export function parseOtpAuthUri(uri: string): ParsedOtpAuth {
  let url: URL;
  try {
    url = new URL(uri.trim());
  } catch {
    throw new Error('无效的 otpauth 链接');
  }
  if (url.protocol !== 'otpauth:') throw new Error('不是 otpauth:// 链接');
  const type = url.hostname.toLowerCase();
  if (type !== 'totp' && type !== 'hotp') throw new Error('不支持的类型：' + url.hostname);

  const secretRaw = url.searchParams.get('secret');
  if (!secretRaw) throw new Error('链接中缺少 secret 参数');
  const secret = normalizeBase32(secretRaw);

  let label = url.pathname.replace(/^\//, '');
  try {
    label = decodeURIComponent(label);
  } catch {
    /* 保留原始文本 */
  }
  const { issuer, name } = normalizeLabel(url.searchParams.get('issuer') ?? '', label);

  const digitsNum = Number(url.searchParams.get('digits') ?? 6);
  const digits: OtpDigits = digitsNum === 8 ? 8 : 6;
  const periodNum = Number(url.searchParams.get('period') ?? 30);
  const period = Number.isFinite(periodNum) && periodNum > 0 ? Math.floor(periodNum) : 30;
  const counterNum = Number(url.searchParams.get('counter') ?? 0);
  const counter = Number.isFinite(counterNum) && counterNum >= 0 ? Math.floor(counterNum) : 0;

  return {
    issuer,
    name,
    secret,
    type: type as OtpType,
    algorithm: parseAlgorithm(url.searchParams.get('algorithm')),
    digits,
    period,
    counter,
  };
}

/** 生成标准 otpauth:// 链接 */
export function buildOtpAuthUri(a: ParsedOtpAuth): string {
  const label = a.issuer
    ? `${encodeURIComponent(a.issuer)}:${encodeURIComponent(a.name)}`
    : encodeURIComponent(a.name);
  const params = new URLSearchParams();
  params.set('secret', a.secret);
  if (a.issuer) params.set('issuer', a.issuer);
  if (a.algorithm !== 'SHA1') params.set('algorithm', a.algorithm);
  if (a.digits !== 6) params.set('digits', String(a.digits));
  if (a.type === 'totp' && a.period !== 30) params.set('period', String(a.period));
  if (a.type === 'hotp') params.set('counter', String(a.counter));
  return `otpauth://${a.type}/${label}?${params.toString().replace(/\+/g, '%20')}`;
}
