/** 通用格式化工具 */

/** 6 位分为 3+3，8 位分为 4+4 */
export function formatCode(code: string): string {
  if (code.length === 8) return `${code.slice(0, 4)} ${code.slice(4)}`;
  if (code.length === 6) return `${code.slice(0, 3)} ${code.slice(3)}`;
  return code;
}

/** 预设徽章颜色 */
export const PRESET_COLORS = ['#5b8def', '#4fb3a5', '#c58b5a', '#a47bd1', '#d0707f', '#6fa35f', '#c9a23f', '#5aa0c9', '#f38020', '#6e7681'];
