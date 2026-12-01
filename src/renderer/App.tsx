import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, ImageUp, ScanLine, ShieldCheck, ShieldPlus } from 'lucide-react';
import type { AccountCodeView, GoogleSyncStatus, ThemeMode, VaultStatus } from '../shared/types';
import { AccountCard } from './components/AccountCard';
import { AccountEditModal } from './components/AccountEditModal';
import { ImportModal } from './components/ImportModal';
import { LockScreen } from './components/LockScreen';
import { ConfirmDialog } from './components/Modal';
import { SearchBar } from './components/SearchBar';
import { SettingsModal } from './components/SettingsModal';
import { TitleBar } from './components/TitleBar';
import { Toast, type ToastState } from './components/Toast';
import { formatCode } from './utils/format';

/** 根据主题模式解析最终的明/暗主题 */
function resolveTheme(mode: ThemeMode): 'dark' | 'light' {
  if (mode === 'system') return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  return mode;
}

export function App() {
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [syncStatus, setSyncStatus] = useState<GoogleSyncStatus | null>(null);
  const [accounts, setAccounts] = useState<AccountCodeView[]>([]);
  const [now, setNow] = useState(Date.now());
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [importTab, setImportTab] = useState<'camera' | 'image' | 'screen' | 'manual'>('camera');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const fetching = useRef(false);
  const toastTimer = useRef<number>();
  const toastSeq = useRef(0);

  const showToast = useCallback((message: string, kind: 'ok' | 'err' = 'ok') => {
    window.clearTimeout(toastTimer.current);
    setToast({ id: ++toastSeq.current, message, kind });
    toastTimer.current = window.setTimeout(() => setToast(null), kind === 'ok' ? 2200 : 3600);
  }, []);

  const loadStatus = useCallback(async () => {
    const s = await window.deskAuth.getStatus();
    setStatus(s);
    return s;
  }, []);

  const loadAccounts = useCallback(async () => {
    if (fetching.current) return;
    fetching.current = true;
    try {
      const r = await window.deskAuth.listCodes();
      if (r.ok) setAccounts(r.data);
      else setAccounts([]);
    } finally {
      fetching.current = false;
    }
  }, []);

  const refresh = useCallback(async () => {
    const s = await loadStatus();
    if (s.initialized && !s.locked) await loadAccounts();
    else setAccounts([]);
  }, [loadAccounts, loadStatus]);

  // 初始化与主进程事件
  useEffect(() => {
    void refresh();
    void window.deskAuth.getSyncStatus().then(setSyncStatus);
    const offLock = window.deskAuth.onVaultLocked(() => void refresh());
    const offShown = window.deskAuth.onWindowShown(() => {
      void loadAccounts();
      searchRef.current?.focus();
      searchRef.current?.select();
    });
    // 云同步：状态变化与云端拉回新账号后即时刷新
    const offSync = window.deskAuth.onSyncStatusChanged(setSyncStatus);
    const offAccounts = window.deskAuth.onAccountsUpdated(() => void refresh());
    return () => {
      offLock();
      offShown();
      offSync();
      offAccounts();
    };
  }, [refresh, loadAccounts]);

  // 时钟滴答（驱动倒计时圆环）
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(t);
  }, []);

  // 有账号周期结束时重新拉取验证码
  useEffect(() => {
    if (accounts.some((a) => a.type === 'totp' && now >= a.periodEndMs)) void loadAccounts();
  }, [now, accounts, loadAccounts]);

  // 应用主题
  const theme = status?.settings.theme ?? 'dark';
  useEffect(() => {
    document.documentElement.dataset.theme = resolveTheme(theme);
    if (theme !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const on = () => (document.documentElement.dataset.theme = resolveTheme('system'));
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [theme]);

  const hideOrMinimize = useCallback(() => {
    if (status?.settings.minimizeToTray) window.deskAuth.close();
    else window.deskAuth.minimize();
  }, [status]);

  // 全局键盘：/ 与 Ctrl+F 聚焦搜索，Esc 清空或隐藏
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if ((e.key === '/' && !typing) || (e.key.toLowerCase() === 'f' && e.ctrlKey)) {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === 'Escape' && !typing) {
        if (search) setSearch('');
        else hideOrMinimize();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [search, hideOrMinimize]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base = pinnedOnly ? accounts.filter((a) => a.pinned) : accounts;
    if (!q) return base;
    return base.filter((a) => `${a.issuer} ${a.name} ${a.note}`.toLowerCase().includes(q));
  }, [accounts, search, pinnedOnly]);

  const copy = async (a: AccountCodeView) => {
    const r = await window.deskAuth.copyCode(a.id);
    if (!r.ok) return showToast(r.error, 'err');
    setCopiedId(a.id);
    window.setTimeout(() => setCopiedId((c) => (c === a.id ? null : c)), 1200);
    const sec = r.data.clearAfterSeconds;
    showToast(`已复制 ${formatCode(a.currentCode)}` + (sec > 0 ? ` · ${sec} 秒后自动清空剪贴板` : ''));
  };

  const move = async (a: AccountCodeView, dir: -1 | 1) => {
    const ids = accounts.map((x) => x.id);
    const i = ids.indexOf(a.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length || accounts[j].pinned !== a.pinned) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    await window.deskAuth.reorder(ids);
    await loadAccounts();
  };

  const toggleTheme = async () => {
    const cur = resolveTheme(theme);
    await window.deskAuth.updateSettings({ theme: cur === 'dark' ? 'light' : 'dark' });
    await loadStatus();
  };

  if (!status) return <div className="app" />;

  const canLock = status.lockMode === 'password' && !status.locked && status.initialized;
  const needSetup = !status.initialized;
  const editAccount = accounts.find((a) => a.id === editId) ?? null;
  const deleteAccount = accounts.find((a) => a.id === deleteId) ?? null;
  const openImport = (tab: 'camera' | 'image' | 'screen' | 'manual' = 'camera') => {
    setImportTab(tab);
    setShowImport(true);
  };
  const pinnedCount = accounts.filter((a) => a.pinned).length;
  // 顶部全局倒计时细条：取第一个 TOTP 账号的周期进度
  const firstTotp = accounts.find((a) => a.type === 'totp');
  const barRemain = firstTotp ? Math.max(0, firstTotp.periodEndMs - now) : 0;
  const barRatio = firstTotp ? Math.min(1, barRemain / (firstTotp.period * 1000)) : 0;
  const barColor = barRemain <= 5000 ? 'var(--danger)' : barRemain <= 10000 ? 'var(--warning)' : 'var(--accent)';

  return (
    <div className="app">
      <TitleBar
        alwaysOnTop={status.settings.alwaysOnTop}
        theme={theme}
        canLock={canLock}
        sync={syncStatus}
        onSyncClick={async () => {
          // 已正常连接则直接同步，否则打开设置去登录/处理
          if (syncStatus?.connected && syncStatus.hasPassphrase && syncStatus.state !== 'need_passphrase' && syncStatus.state !== 'auth_expired') {
            const r = await window.deskAuth.syncNow();
            if (r.ok) showToast(r.data.added + r.data.updated + r.data.deleted === 0 ? '已是最新' : `同步完成：新增 ${r.data.added}、更新 ${r.data.updated}、删除 ${r.data.deleted}`);
            else showToast(r.error, 'err');
          } else setShowSettings(true);
        }}
        onTogglePin={async () => {
          await window.deskAuth.setAlwaysOnTop(!status.settings.alwaysOnTop);
          await loadStatus();
        }}
        onToggleTheme={() => void toggleTheme()}
        onLock={async () => {
          const r = await window.deskAuth.lock();
          if (!r.ok) showToast(r.error, 'err');
          await refresh();
        }}
        onSettings={() => setShowSettings(true)}
      />
      <div className="global-bar">
        {!needSetup && !status.locked && firstTotp && <i style={{ width: `${barRatio * 100}%`, background: barColor, color: barColor }} />}
      </div>

      {needSetup ? (
        <LockScreen
          mode="setup"
          onSubmit={async (pw) => {
            const r = await window.deskAuth.enablePassword(pw);
            if (!r.ok) return r.error;
            await refresh();
            return null;
          }}
        />
      ) : status.locked ? (
        <LockScreen
          mode="unlock"
          onSubmit={async (pw) => {
            const r = await window.deskAuth.unlock(pw);
            if (!r.ok) return r.error;
            await refresh();
            return null;
          }}
        />
      ) : (
        <>
          <SearchBar
            ref={searchRef}
            value={search}
            onChange={setSearch}
            onEnter={() => filtered[0] && void copy(filtered[0])}
            onEscape={() => (search ? setSearch('') : hideOrMinimize())}
            onAdd={() => openImport('camera')}
          />
          {pinnedCount > 0 && (
            <div className="pills">
              <button className={'pill' + (!pinnedOnly ? ' active' : '')} onClick={() => setPinnedOnly(false)}>
                全部 ({accounts.length})
              </button>
              <button className={'pill' + (pinnedOnly ? ' active' : '')} onClick={() => setPinnedOnly(true)}>
                已置顶 ({pinnedCount})
              </button>
            </div>
          )}
          <div className="list">
            {accounts.length === 0 && (
              <>
                <div className="hero">
                  <div className="shield">
                    <ShieldCheck size={36} />
                  </div>
                  <h2>电脑上随时看验证码</h2>
                  <p>从手机导出一次，手机和电脑就能同时看到一致的验证码</p>
                </div>
                <div className="entry-cards">
                  <button className="entry-card rec" onClick={() => openImport('camera')}>
                    <span className="ico">
                      <Camera size={22} />
                    </span>
                    <span>
                      <b>摄像头直接扫码</b>
                      <span className="d">手机显示导出二维码，对准摄像头即可</span>
                    </span>
                    <span className="tagrec">推荐</span>
                  </button>
                  <button className="entry-card" onClick={() => openImport('image')}>
                    <span className="ico">
                      <ImageUp size={22} />
                    </span>
                    <span>
                      <b>拖入 / 粘贴二维码截图</b>
                      <span className="d">手机截屏发到电脑，拖进来或按 Ctrl+V</span>
                    </span>
                  </button>
                  <button className="entry-card" onClick={() => openImport('screen')}>
                    <span className="ico">
                      <ScanLine size={22} />
                    </span>
                    <span>
                      <b>屏幕扫码 / 手动录入</b>
                      <span className="d">二维码在屏幕上，或手里只有密钥文本</span>
                    </span>
                  </button>
                </div>
              </>
            )}
            {accounts.length > 0 && filtered.length === 0 && (
              <div className="empty">
                <ShieldPlus size={44} />
                <h3>没有匹配的账号</h3>
              </div>
            )}
            {filtered.map((a, idx) => (
              <AccountCard
                key={a.id}
                account={a}
                now={now}
                showNextCode={status.settings.showNextCode}
                copied={copiedId === a.id}
                canMoveUp={!search && idx > 0 && filtered[idx - 1].pinned === a.pinned}
                canMoveDown={!search && idx < filtered.length - 1 && filtered[idx + 1].pinned === a.pinned}
                onCopy={() => void copy(a)}
                onEdit={() => setEditId(a.id)}
                onTogglePin={async () => {
                  await window.deskAuth.togglePin(a.id);
                  await loadAccounts();
                }}
                onMove={(d) => void move(a, d)}
                onDelete={() => setDeleteId(a.id)}
                onRefreshHotp={async () => {
                  await window.deskAuth.incrementHotp(a.id);
                  await loadAccounts();
                }}
              />
            ))}
          </div>
        </>
      )}

      {showImport && (
        <ImportModal
          initialTab={importTab}
          onClose={() => setShowImport(false)}
          onDone={(msg) => {
            setShowImport(false);
            showToast(msg);
            void refresh();
          }}
        />
      )}
      {showSettings && (
        <SettingsModal
          status={status}
          syncStatus={syncStatus}
          onSyncStatus={setSyncStatus}
          onClose={() => setShowSettings(false)}
          onChanged={() => void refresh()}
          toast={showToast}
        />
      )}
      {editAccount && (
        <AccountEditModal
          account={editAccount}
          onClose={() => setEditId(null)}
          onSaved={() => {
            setEditId(null);
            void loadAccounts();
          }}
          onDelete={() => {
            setDeleteId(editAccount.id);
            setEditId(null);
          }}
          onError={(m) => showToast(m, 'err')}
        />
      )}
      {deleteAccount && (
        <ConfirmDialog
          title="删除账号"
          message={`确定删除「${deleteAccount.issuer || deleteAccount.name}${deleteAccount.issuer && deleteAccount.name ? ' · ' + deleteAccount.name : ''}」吗？删除后无法恢复，请确认该服务已有其他登录方式或已保存恢复码。`}
          confirmText="删除"
          danger
          onClose={() => setDeleteId(null)}
          onConfirm={async () => {
            const r = await window.deskAuth.deleteAccount(deleteAccount.id);
            if (r.ok) showToast('已删除');
            else showToast(r.error, 'err');
            await refresh();
          }}
        />
      )}
      <Toast toast={toast} />
    </div>
  );
}
