import { Cloud, CloudOff, Lock, Minus, Moon, Pin, RefreshCw, Settings, ShieldCheck, Sun, X } from 'lucide-react';
import type { GoogleSyncStatus, ThemeMode } from '../../shared/types';

interface Props {
  alwaysOnTop: boolean;
  theme: ThemeMode;
  /** 是否显示手动锁定按钮（仅主密码模式且已解锁） */
  canLock: boolean;
  sync: GoogleSyncStatus | null;
  onSyncClick: () => void;
  onTogglePin: () => void;
  onToggleTheme: () => void;
  onLock: () => void;
  onSettings: () => void;
}

/** 云同步按钮的图标、颜色与提示 */
function syncButton(sync: GoogleSyncStatus | null): { icon: JSX.Element; title: string; color: string } {
  if (!sync || !sync.connected) {
    return { icon: <CloudOff size={15} />, title: '登录 Google 账号开启云同步', color: '' };
  }
  if (sync.state === 'syncing') return { icon: <RefreshCw size={15} className="spin" />, title: '正在同步…', color: 'var(--accent)' };
  if (sync.state === 'idle') return { icon: <Cloud size={15} />, title: `Google 云同步已连接（${sync.email}）· 点击立即同步`, color: 'var(--success)' };
  const reason = sync.state === 'need_passphrase' ? '需要同步口令' : sync.state === 'auth_expired' ? '登录已失效，请重新登录' : sync.lastError || '同步出错';
  return { icon: <CloudOff size={15} />, title: `${reason} · 点击处理`, color: 'var(--warning)' };
}

/** 自绘无边框标题栏 */
export function TitleBar({ alwaysOnTop, theme, canLock, sync, onSyncClick, onTogglePin, onToggleTheme, onLock, onSettings }: Props) {
  const isLight = theme === 'light' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: light)').matches);
  const sb = syncButton(sync);
  return (
    <div className="titlebar">
      <div className="brand">
        <span className="brand-logo">
          <ShieldCheck size={14} />
        </span>
        <span>谷歌验证器</span>
      </div>
      <div className="actions">
        <button className="tb-btn" title={sb.title} aria-label="Google 云同步" style={sb.color ? { color: sb.color } : undefined} onClick={onSyncClick}>
          {sb.icon}
        </button>
        <button className={'tb-btn' + (alwaysOnTop ? ' active' : '')} title={alwaysOnTop ? '取消置顶' : '窗口置顶'} onClick={onTogglePin}>
          <Pin size={15} />
        </button>
        <button className="tb-btn" title="切换主题" onClick={onToggleTheme}>
          {isLight ? <Moon size={15} /> : <Sun size={15} />}
        </button>
        {canLock && (
          <button className="tb-btn" title="立即锁定" onClick={onLock}>
            <Lock size={15} />
          </button>
        )}
        <button className="tb-btn" title="设置" onClick={onSettings}>
          <Settings size={15} />
        </button>
        <button className="tb-btn" title="最小化" onClick={() => window.deskAuth.minimize()}>
          <Minus size={15} />
        </button>
        <button className="tb-btn close" title="关闭" onClick={() => window.deskAuth.close()}>
          <X size={16} />
        </button>
      </div>
    </div>
  );
}
