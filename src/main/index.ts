/** Electron 主进程入口：窗口、托盘、全局快捷键、闲置自动锁定 */
import { app, BrowserWindow, globalShortcut, Menu, nativeImage, powerMonitor, safeStorage, session, shell, Tray, dialog } from 'electron';
import { join } from 'node:path';
import type { VaultSettings } from '../shared/types';
import { VaultStore } from './core/vaultStore';
import type { DpapiProtector } from './core/vaultCrypto';
import { registerIpc } from './ipc';
import { copyCodeWithAutoClear } from './services/clipboardService';
import { GmailClient } from './services/gmailClient';
import { fetchImapMessages, testImapConnection } from './services/imapClient';
import { MailManager } from './services/mailManager';
import { createMainQrScanner } from './services/mainQrScanner';
import { createElectronNetClient } from './services/netClient';
import { SyncManager } from './services/syncManager';

const APP_TITLE = '谷歌验证器';
const ROOT = join(__dirname, '..');

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let store: VaultStore;
let sync: SyncManager;
let mail: MailManager;
let quitting = false;
let registeredShortcut: string | null = null;

/** 基于 Electron safeStorage（Windows 上即 DPAPI）的系统级保护器 */
const protector: DpapiProtector = {
  isAvailable: () => safeStorage.isEncryptionAvailable(),
  encrypt: (plain) => safeStorage.encryptString(plain.toString('base64')),
  decrypt: (cipher) => Buffer.from(safeStorage.decryptString(cipher), 'base64'),
};

/** 资源路径：安装版从 resources/assets 读取，开发态从项目 assets 读取（避免 asar 内托盘图标加载失败） */
const assetPath = (name: string) => (app.isPackaged ? join(process.resourcesPath, 'assets', name) : join(ROOT, 'assets', name));
const icon = () => nativeImage.createFromPath(assetPath('icon.png'));

function showWindow(): void {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  win.webContents.send('event:windowShown');
}

function toggleWindow(): void {
  if (win && win.isVisible() && win.isFocused()) win.hide();
  else showWindow();
}

function createWindow(): void {
  const settings = store.getSettings();
  win = new BrowserWindow({
    width: 780,
    height: 680,
    minWidth: 440,
    minHeight: 560,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: settings.theme === 'dark' ? '#0d1118' : '#eef3fa',
    title: APP_TITLE,
    icon: icon(),
    show: !process.argv.includes('--hidden'),
    alwaysOnTop: settings.alwaysOnTop,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) void win.loadURL(devUrl);
  else void win.loadFile(join(ROOT, 'dist', 'index.html'));

  // 禁止新窗口与外部导航，外部链接交给系统浏览器
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  // 渲染进程加载失败与错误日志（便于排查白屏）
  win.webContents.on('did-fail-load', (_e, code, desc, url) => console.error('页面加载失败：', code, desc, url));
  win.webContents.on('console-message', (e) => {
    if (e.level === 'error') console.error('[渲染进程]', e.message);
  });

  win.on('close', (e) => {
    if (!quitting && tray !== null && store.getSettings().minimizeToTray) {
      e.preventDefault();
      win?.hide();
    }
  });
  win.on('closed', () => {
    win = null;
  });
}

/** 刷新托盘菜单；右键时动态重建，展示置顶验证码 */
function buildTrayMenu(): Menu {
  const settings = store.getSettings();
  const status = store.getStatus();
  const pinned = !status.locked && status.initialized ? store.listAccountCodes().filter((a) => a.pinned).slice(0, 5) : [];
  return Menu.buildFromTemplate([
    { label: '显示主窗口', click: showWindow },
    {
      label: '窗口置顶',
      type: 'checkbox',
      checked: settings.alwaysOnTop,
      click: (item) => {
        const s = store.updateSettings({ alwaysOnTop: item.checked });
        applySettings(s);
      },
    },
    { type: 'separator' },
    ...(pinned.length > 0
      ? [
          { label: '快速复制置顶验证码', enabled: false },
          ...pinned.map((a) => ({
            label: `${a.issuer || a.name}  ${a.currentCode.replace(/(\d{3,4})(\d{3,4})/, '$1 $2')}`,
            click: () => copyCodeWithAutoClear(a.currentCode, store.getSettings().clearClipboardSeconds),
          })),
          { type: 'separator' as const },
        ]
      : []),
    {
      label: '立即锁定',
      enabled: status.lockMode === 'password' && !status.locked,
      click: lockNow,
    },
    { label: '退出程序', click: () => app.quit() },
  ]);
}

function createTray(): void {
  try {
    const img = nativeImage.createFromPath(assetPath('tray.png'));
    tray = new Tray(img);
    tray.setToolTip(APP_TITLE);
    tray.on('click', toggleWindow);
    tray.on('right-click', () => tray?.popUpContextMenu(buildTrayMenu()));
  } catch (e) {
    // 无通知区等极端环境下不影响主功能
    tray = null;
    console.warn('托盘创建失败：', (e as Error).message);
  }
}

function lockNow(): void {
  try {
    store.lock();
  } catch {
    return;
  }
  mail?.clearCache();
  win?.webContents.send('event:vaultLocked');
}

/** 开机自启动：仅安装版写入（开发态不污染启动项），以 --hidden 静默到托盘 */
function applyAutoLaunch(enabled: boolean): void {
  if (!app.isPackaged) return;
  try {
    app.setLoginItemSettings({ openAtLogin: enabled, path: process.execPath, args: ['--hidden'] });
  } catch (e) {
    console.warn('设置开机自启动失败：', (e as Error).message);
  }
}

/** 应用设置：置顶、开机自启动与全局快捷键 */
function applySettings(s: VaultSettings): void {
  applyAutoLaunch(s.autoLaunch);
  win?.setAlwaysOnTop(s.alwaysOnTop, 'floating');
  if (registeredShortcut) {
    globalShortcut.unregister(registeredShortcut);
    registeredShortcut = null;
  }
  if (s.globalShortcutEnabled && s.globalShortcut) {
    try {
      if (globalShortcut.register(s.globalShortcut, toggleWindow)) registeredShortcut = s.globalShortcut;
      else console.warn('全局快捷键注册失败（可能被占用）：', s.globalShortcut);
    } catch (e) {
      console.warn('全局快捷键无效：', s.globalShortcut, (e as Error).message);
    }
  }
}

/** 主密码模式下，系统闲置超时自动锁定 */
function startIdleLock(): void {
  setInterval(() => {
    const st = store.getStatus();
    if (st.lockMode !== 'password' || st.locked || !st.initialized) return;
    const minutes = st.settings.autoLockMinutes;
    if (minutes > 0 && powerMonitor.getSystemIdleTime() >= minutes * 60) lockNow();
  }, 15_000);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.on('before-quit', () => {
    quitting = true;
    sync?.stop();
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  // 托盘常驻：关闭所有窗口不退出
  app.on('window-all-closed', () => {});

  void app.whenReady().then(() => {
    app.setAppUserModelId('com.deskauth.app');
    // 仅放行摄像头/麦克风类“media”权限，用于摄像头扫码；其余权限一律拒绝
    session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'media'));
    session.defaultSession.setPermissionCheckHandler((_wc, perm) => perm === 'media');
    store = new VaultStore(join(app.getPath('userData'), 'vault.json'), protector);
    try {
      store.load();
    } catch (e) {
      dialog.showErrorBox(APP_TITLE, `无法打开密钥库：${(e as Error).message}\n\n文件位置：${join(app.getPath('userData'), 'vault.json')}\n程序不会覆盖该文件。`);
      app.exit(1);
      return;
    }
    const net = createElectronNetClient();
    sync = new SyncManager(store, {
      fetchFn: net.fetch,
      applyProxy: net.applyProxy,
      openUrl: (url) => shell.openExternal(url),
      onStatusChanged: (status) => win?.webContents.send('event:syncStatus', status),
      onAccountsUpdated: () => win?.webContents.send('event:accountsUpdated'),
      onAuthComplete: showWindow,
    });
    store.setOnDataMutated(() => sync.scheduleAutoSync());
    const gmail = new GmailClient(net.fetch);
    mail = new MailManager({
      store,
      sync,
      fetchGmail: (token, opts) => gmail.listRecentMessages(token, opts),
      fetchImap: fetchImapMessages,
      testImap: testImapConnection,
      qrScanner: createMainQrScanner(assetPath('zxing_reader.wasm')),
      onStateChanged: (state) => win?.webContents.send('event:mailState', state),
    });
    registerIpc({
      store,
      sync,
      mail,
      getWindow: () => win,
      assetPath,
      onSettingsChanged: applySettings,
      onStateChanged: () => {},
    });
    createWindow();
    createTray();
    applySettings(store.getSettings());
    startIdleLock();
    // 应用代理设置后，延迟做一次静默同步，并开启定时同步
    void sync.applySavedProxy().catch((e) => console.warn('应用同步代理失败：', (e as Error).message));
    sync.scheduleAutoSync(1500);
    sync.startPeriodicSync();
  });
}
