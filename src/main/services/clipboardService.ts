/** 剪贴板服务：复制验证码并在到期后安全清空 */
import { clipboard } from 'electron';

let timer: NodeJS.Timeout | null = null;
let lastCopied: string | null = null;

/**
 * 复制验证码；到期时仅当剪贴板内容仍等于本次复制的验证码才清空，
 * 绝不误删用户随后复制的其他内容。
 */
export function copyCodeWithAutoClear(code: string, clearAfterSeconds: number): void {
  if (timer) clearTimeout(timer);
  timer = null;
  clipboard.writeText(code);
  lastCopied = code;
  if (clearAfterSeconds > 0) {
    timer = setTimeout(() => {
      if (lastCopied !== null && clipboard.readText() === lastCopied) clipboard.clear();
      lastCopied = null;
      timer = null;
    }, clearAfterSeconds * 1000);
  }
}
