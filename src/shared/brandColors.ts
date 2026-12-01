/** 常见服务商品牌色与徽章规则 */

const BRAND: Record<string, string> = {
  google: '#4285f4',
  github: '#6e7681',
  microsoft: '#00a4ef',
  cloudflare: '#f38020',
  amazon: '#ff9900',
  aws: '#ff9900',
  discord: '#5865f2',
  apple: '#a2aaad',
  openai: '#10a37f',
  anthropic: '#d97757',
  steam: '#66c0f4',
  twitter: '#1d9bf0',
  x: '#8b98a5',
  aliyun: '#ff6a00',
  alibaba: '#ff6a00',
  tencent: '#1e90ff',
  binance: '#f0b90b',
  okx: '#9aa0a6',
  npm: '#cb3837',
  gitlab: '#fc6d26',
  bitwarden: '#175ddc',
  notion: '#9b9b9b',
  figma: '#a259ff',
  dropbox: '#0061ff',
  facebook: '#1877f2',
  instagram: '#e1306c',
  reddit: '#ff4500',
  slack: '#4a154b',
  linkedin: '#0a66c2',
  paypal: '#169bd7',
  coinbase: '#0052ff',
  docker: '#2496ed',
  digitalocean: '#0080ff',
};

const PALETTE = ['#5b8def', '#4fb3a5', '#c58b5a', '#a47bd1', '#d0707f', '#6fa35f', '#c9a23f', '#5aa0c9'];

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 根据服务商名称得到品牌色（已知品牌取固定色，其余按名称哈希） */
export function brandColor(issuer: string, name = ''): string {
  const key = (issuer || name).trim().toLowerCase();
  if (!key) return PALETTE[0];
  for (const k of Object.keys(BRAND)) {
    if (key === k || key.startsWith(k + ' ') || key.startsWith(k + '.') || (k.length > 2 && key.includes(k))) {
      return BRAND[k];
    }
  }
  return PALETTE[hash(key) % PALETTE.length];
}

/** 徽章文字：取首个可见字符（中文取首字，英文大写） */
export function badgeText(issuer: string, name = ''): string {
  const s = (issuer || name).trim();
  if (!s) return '?';
  return Array.from(s)[0].toUpperCase();
}
