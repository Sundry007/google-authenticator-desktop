/** 预加载脚本：通过 contextBridge 向渲染进程暴露类型安全的 API */
import { contextBridge, ipcRenderer } from 'electron';
import type { DeskAuthApi, GoogleSyncStatus, MailStateSnapshot } from '../shared/types';

const invoke = <T>(channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args) as Promise<T>;

/** 订阅主进程事件，返回取消订阅函数 */
function subscribe(channel: string, cb: () => void): () => void {
  const listener = () => cb();
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api: DeskAuthApi = {
  getStatus: () => invoke('vault:status'),
  unlock: (pw) => invoke('vault:unlock', pw),
  lock: () => invoke('vault:lock'),
  updateSettings: (patch) => invoke('vault:updateSettings', patch),
  enablePassword: (pw) => invoke('vault:enablePassword', pw),
  changePassword: (o, n) => invoke('vault:changePassword', o, n),
  disablePassword: (pw) => invoke('vault:disablePassword', pw),

  listCodes: () => invoke('accounts:listCodes'),
  addAccount: (input) => invoke('accounts:add', input),
  importAccounts: (c) => invoke('accounts:import', c),
  updateAccount: (id, patch) => invoke('accounts:update', id, patch),
  deleteAccount: (id) => invoke('accounts:delete', id),
  togglePin: (id) => invoke('accounts:togglePin', id),
  reorder: (ids) => invoke('accounts:reorder', ids),
  incrementHotp: (id) => invoke('accounts:incrementHotp', id),
  getAccountQr: (id) => invoke('accounts:getQrData', id),
  exportMigrationQrs: () => invoke('accounts:exportMigrationQrs'),

  parseImportText: (t) => invoke('import:parseText', t),
  getQrWasmBinary: () => invoke('qr:getWasmBinary'),
  captureScreens: () => invoke('import:captureScreens'),
  readClipboardImage: () => invoke('clipboard:readImageDataUrl'),
  copyCode: (id) => invoke('clipboard:copyCode', id),

  exportBackup: (pw) => invoke('backup:exportFile', pw),
  importBackup: (pw) => invoke('backup:importFile', pw),

  minimize: () => ipcRenderer.send('window:minimize'),
  close: () => ipcRenderer.send('window:close'),
  setAlwaysOnTop: (flag) => invoke('window:setAlwaysOnTop', flag),

  getSyncStatus: () => invoke('sync:status'),
  saveSyncConfig: (cfg) => invoke('sync:saveConfig', cfg),
  importGoogleClientJson: () => invoke('sync:importClientJson'),
  testGoogleConnection: (proxyUrl) => invoke('sync:testConnection', proxyUrl),
  googleSignIn: () => invoke('sync:signIn'),
  googleCancelSignIn: () => invoke('sync:cancelSignIn'),
  googleSignOut: () => invoke('sync:signOut'),
  setSyncPassphrase: (passphrase, rotate) => invoke('sync:setPassphrase', passphrase, rotate),
  syncNow: () => invoke('sync:now'),
  setSyncAuto: (enabled) => invoke('sync:setAuto', enabled),
  openExternalUrl: (url) => invoke('shell:openExternal', url),

  maximizeToggle: () => ipcRenderer.send('window:maximizeToggle'),
  getMailState: () => invoke('mail:getState'),
  addImapAccount: (input) => invoke('mail:addImapAccount', input),
  testImapAccount: (input) => invoke('mail:testImapAccount', input),
  removeImapAccount: (id) => invoke('mail:removeImapAccount', id),
  refreshMail: (opts) => invoke('mail:refresh', opts),
  authorizeGmail: () => invoke('mail:authorizeGmail'),
  copyPlainText: (text) => invoke('clipboard:copyPlainText', text),
  openMailLink: (url) => invoke('mail:openLink', url),

  onVaultLocked: (cb) => subscribe('event:vaultLocked', cb),
  onWindowShown: (cb) => subscribe('event:windowShown', cb),
  onSyncStatusChanged: (cb) => {
    const listener = (_e: unknown, status: GoogleSyncStatus) => cb(status);
    ipcRenderer.on('event:syncStatus', listener);
    return () => ipcRenderer.removeListener('event:syncStatus', listener);
  },
  onAccountsUpdated: (cb) => subscribe('event:accountsUpdated', cb),
  onMailStateChanged: (cb) => {
    const listener = (_e: unknown, state: MailStateSnapshot) => cb(state);
    ipcRenderer.on('event:mailState', listener);
    return () => ipcRenderer.removeListener('event:mailState', listener);
  },
};

contextBridge.exposeInMainWorld('deskAuth', api);
