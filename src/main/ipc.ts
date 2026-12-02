/** IPC 通道注册：所有渲染进程请求在此统一处理，并统一返回 Result */
import { BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import QRCode from 'qrcode';
import type { AccountPatch, ImportCandidate, NewAccountInput, NewImapAccountInput, Result, VaultSettings } from '../shared/types';
import type { VaultStore } from './core/vaultStore';
import { copyCodeWithAutoClear } from './services/clipboardService';
import { captureAllScreens } from './services/screenCapture';
import { parseGoogleClientJson } from './services/googleOAuth';
import type { MailManager } from './services/mailManager';
import type { SyncManager } from './services/syncManager';

/** 允许从应用内打开的外部站点（仅 https） */
const EXTERNAL_HOSTS = new Set([
  'console.cloud.google.com',
  'accounts.google.com',
  'cloud.google.com',
  'developers.google.com',
  'myaccount.google.com',
  'keston.dev',
  'github.com',
]);

export interface IpcContext {
  store: VaultStore;
  sync: SyncManager;
  mail: MailManager;
  getWindow: () => BrowserWindow | null;
  /** 资源文件路径解析（开发态与安装版不同） */
  assetPath: (name: string) => string;
  /** 设置变更后回调（重新注册快捷键、置顶等） */
  onSettingsChanged: (settings: VaultSettings) => void;
  /** 锁定/解锁等状态变化后回调（刷新托盘） */
  onStateChanged: () => void;
}

/** 包装处理函数：捕获异常并转为带中文信息的 Result */
function handle<A extends unknown[], T>(channel: string, fn: (...args: A) => T | Promise<T>): void {
  ipcMain.handle(channel, async (_e, ...args): Promise<Result<T>> => {
    try {
      return { ok: true, data: await fn(...(args as A)) };
    } catch (e) {
      return { ok: false, error: (e as Error).message || '未知错误' };
    }
  });
}

export function registerIpc(ctx: IpcContext): void {
  const { store } = ctx;

  // 状态查询不走 Result 包装
  ipcMain.handle('vault:status', () => store.getStatus());

  handle('vault:unlock', (password: string) => {
    store.unlockWithPassword(password);
    ctx.onStateChanged();
    ctx.sync.scheduleAutoSync(1500);
  });
  handle('vault:lock', () => {
    ctx.sync.cancelSignIn();
    store.lock();
    ctx.mail.clearCache();
    ctx.onStateChanged();
  });
  handle('vault:updateSettings', (patch: Partial<VaultSettings>) => {
    const s = store.updateSettings(patch);
    ctx.onSettingsChanged(s);
    return s;
  });
  handle('vault:enablePassword', (password: string) => {
    store.enablePasswordMode(password);
    ctx.onStateChanged();
  });
  handle('vault:changePassword', (oldPw: string, newPw: string) => store.changePassword(oldPw, newPw));
  handle('vault:disablePassword', (password: string) => {
    store.disablePasswordMode(password);
    ctx.onStateChanged();
  });

  handle('accounts:listCodes', () => store.listAccountCodes());
  handle('accounts:add', (input: NewAccountInput) => {
    const v = store.addAccount(input);
    ctx.onStateChanged();
    return v;
  });
  handle('accounts:import', (candidates: ImportCandidate[]) => {
    const r = store.importAccounts(candidates);
    ctx.onStateChanged();
    return r;
  });
  handle('accounts:update', (id: string, patch: AccountPatch) => {
    store.updateAccount(id, patch);
    ctx.onStateChanged();
  });
  handle('accounts:delete', (id: string) => {
    store.deleteAccount(id);
    ctx.onStateChanged();
  });
  handle('accounts:togglePin', (id: string) => {
    store.togglePin(id);
    ctx.onStateChanged();
  });
  handle('accounts:reorder', (ids: string[]) => store.reorderAccounts(ids));
  handle('accounts:incrementHotp', (id: string) => store.incrementHotp(id));
  handle('accounts:getQrData', async (id: string) => {
    const uri = store.getAccountOtpAuthUri(id);
    const dataUrl = await QRCode.toDataURL(uri, { width: 280, margin: 2, errorCorrectionLevel: 'M' });
    return { uri, dataUrl };
  });
  handle('accounts:exportMigrationQrs', async () => {
    const uris = store.exportMigrationUris();
    return Promise.all(uris.map((u) => QRCode.toDataURL(u, { width: 420, margin: 2, errorCorrectionLevel: 'L' })));
  });

  handle('import:parseText', (text: string) => store.parseImportText(text));
  // 离线提供 ZXing 的 WASM 二进制，渲染进程无需（也不允许）自行 fetch 本地文件
  let wasmCache: Buffer | null = null;
  handle('qr:getWasmBinary', () => {
    wasmCache ??= readFileSync(ctx.assetPath('zxing_reader.wasm'));
    return new Uint8Array(wasmCache);
  });
  handle('import:captureScreens', () => captureAllScreens(ctx.getWindow()));

  handle('clipboard:copyCode', (id: string) => {
    const code = store.getCurrentCode(id);
    const seconds = store.getSettings().clearClipboardSeconds;
    copyCodeWithAutoClear(code, seconds);
    return { clearAfterSeconds: seconds };
  });
  handle('clipboard:readImageDataUrl', () => {
    const img = clipboard.readImage();
    return img.isEmpty() ? null : img.toDataURL();
  });

  handle('backup:exportFile', async (password: string) => {
    if (!password) throw new Error('请设置备份密码');
    const win = ctx.getWindow();
    const stamp = new Date().toISOString().slice(0, 10);
    const opts = {
      title: '导出加密备份',
      defaultPath: `DeskAuth-备份-${stamp}.deskauth`,
      filters: [{ name: 'DeskAuth 加密备份', extensions: ['deskauth'] }],
    };
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return null;
    writeFileSync(r.filePath, store.exportBackupText(password), 'utf8');
    return { path: r.filePath };
  });
  handle('backup:importFile', async (password: string) => {
    const win = ctx.getWindow();
    const opts = {
      title: '恢复加密备份',
      properties: ['openFile' as const],
      filters: [{ name: 'DeskAuth 加密备份', extensions: ['deskauth', 'json'] }],
    };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (r.canceled || r.filePaths.length === 0) return null;
    const result = store.importBackupText(readFileSync(r.filePaths[0], 'utf8'), password);
    ctx.onStateChanged();
    return result;
  });

  ipcMain.on('window:minimize', () => ctx.getWindow()?.minimize());
  ipcMain.on('window:close', () => ctx.getWindow()?.close());
  ipcMain.on('window:maximizeToggle', () => {
    const w = ctx.getWindow();
    if (!w) return;
    if (w.isMaximized()) w.unmaximize();
    else w.maximize();
  });

  // ---------- Google 云同步 ----------
  const sync = ctx.sync;
  ipcMain.handle('sync:status', () => sync.getStatus());
  handle('sync:saveConfig', (cfg: { clientId?: string; clientSecret?: string; proxyUrl?: string }) => sync.saveConfig(cfg));
  handle('sync:importClientJson', async () => {
    const win = ctx.getWindow();
    const opts = {
      title: '选择 Google OAuth 客户端凭据 JSON',
      properties: ['openFile' as const],
      filters: [{ name: 'JSON 凭据文件', extensions: ['json'] }],
    };
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    if (r.canceled || r.filePaths.length === 0) return null;
    const { clientId, clientSecret } = parseGoogleClientJson(readFileSync(r.filePaths[0], 'utf8'));
    return sync.saveConfig({ clientId, clientSecret });
  });
  handle('sync:testConnection', (proxyUrl?: string) => sync.testConnection(proxyUrl));
  handle('sync:signIn', (opts?: { includeGmail?: boolean }) => sync.signIn(opts));
  handle('sync:cancelSignIn', () => sync.cancelSignIn());
  handle('sync:signOut', () => {
    const s = sync.signOut();
    ctx.mail.clearCache();
    return s;
  });
  handle('sync:setPassphrase', (passphrase: string, rotate?: boolean) => sync.setPassphrase(passphrase, !!rotate));
  handle('sync:now', () => sync.syncNow());
  handle('sync:setAuto', (enabled: boolean) => sync.setAuto(enabled));
  handle('shell:openExternal', async (url: string) => {
    const u = new URL(url);
    if (u.protocol !== 'https:' || !EXTERNAL_HOSTS.has(u.hostname)) throw new Error('不允许打开该链接');
    await shell.openExternal(u.toString());
  });

  handle('window:setAlwaysOnTop', (flag: boolean) => {
    const s = store.updateSettings({ alwaysOnTop: flag });
    ctx.onSettingsChanged(s);
    return flag;
  });

  // ---------- 邮箱（只读收信） ----------
  const mail = ctx.mail;
  ipcMain.handle('mail:getState', () => mail.getState());
  handle('mail:addImapAccount', (input: NewImapAccountInput) => mail.addImapAccount(input));
  handle('mail:testImapAccount', (input: NewImapAccountInput) => mail.testImapAccount(input));
  handle('mail:removeImapAccount', (id: string) => mail.removeImapAccount(id));
  handle('mail:refresh', (opts?: { accountId?: string; query?: string }) => mail.refresh(opts));
  handle('mail:authorizeGmail', () => mail.authorizeGmail());
  handle('clipboard:copyPlainText', (text: string) => {
    const seconds = store.getSettings().clearClipboardSeconds;
    copyCodeWithAutoClear(String(text), seconds);
    return { clearAfterSeconds: seconds };
  });
  handle('mail:openLink', async (url: string) => {
    const u = new URL(url);
    if (u.protocol !== 'https:') throw new Error('出于安全考虑，仅允许打开 HTTPS 链接');
    await shell.openExternal(u.toString());
  });
}

