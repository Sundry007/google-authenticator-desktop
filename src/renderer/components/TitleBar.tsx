import { Cloud, CloudOff, Lock, Minus, Moon, Pin, RefreshCw, Square, Sun, X } from 'lucide-react';
import type { GoogleSyncStatus, ThemeMode } from '../../shared/types';
import { BrandLogo } from './BrandLogo';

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
}

/** 云同步按钮的图标、颜色与提示 */
function syncButton(sync: GoogleSyncStatus | null): { icon: JSX.Element; title: string; color: string } {
  if (!sync || !sync.connected) {
    return { icon: <CloudOff size={18} />, title: '登录 Google 账号开启云同步', color: '' };
  }
  if (sync.state === 'syncing') return { icon: <RefreshCw size={18} className="spin" />, title: '正在同步…', color: 'var(--accent)' };
  if (sync.state === 'idle') return { icon: <Cloud size={18} />, title: `Google 云同步已连接（${sync.email}）· 点击立即同步`, color: 'var(--success)' };
  const reason = sync.state === 'need_passphrase' ? '需要同步口令' : sync.state === 'auth_expired' ? '登录已失效，请重新登录' : sync.lastError || '同步出错';
  return { icon: <CloudOff size={18} />, title: `${reason} · 点击处理`, color: 'var(--warning)' };
}

/** 自绘无边框标题栏（Material 3：与外壳同色无缝融合） */
export function TitleBar({ alwaysOnTop, theme, canLock, sync, onSyncClick, onTogglePin, onToggleTheme, onLock }: Props) {
  const isLight = theme === 'light' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: light)').matches);
  const sb = syncButton(sync);
  return (
    <div className="titlebar" onDoubleClick={() => window.deskAuth.maximizeToggle()}>
      <div className="brand">
        <span className="brand-logo">
          <BrandLogo size={26} />
        </span>
        <span>谷歌验证器</span>
        <span className="brand-sub">DeskAuth</span>
      </div>
      <div className="actions" onDoubleClick={(e) => e.stopPropagation()}>
        <button className="tb-btn" title={sb.title} aria-label="Google 云同步" style={sb.color ? { color: sb.color } : undefined} onClick={onSyncClick}>
          {sb.icon}
        </button>
        <button
          className={'tb-btn' + (alwaysOnTop ? ' active' : '')}
          title={alwaysOnTop ? '取消置顶' : '窗口置顶'}
          aria-label={alwaysOnTop ? '取消置顶' : '窗口置顶'}
          aria-pressed={alwaysOnTop}
          onClick={onTogglePin}
        >
          <Pin size={16} aria-hidden="true" />
        </button>
        <button className="tb-btn" title="切换浅色 / 深色" aria-label="切换浅色或深色主题" onClick={onToggleTheme}>
          {isLight ? <Moon size={16} aria-hidden="true" /> : <Sun size={16} aria-hidden="true" />}
        </button>
        {canLock && (
          <button className="tb-btn" title="立即锁定" aria-label="立即锁定" onClick={onLock}>
            <Lock size={16} aria-hidden="true" />
          </button>
        )}
        <button className="tb-btn" title="最小化" aria-label="最小化" onClick={() => window.deskAuth.minimize()}>
          <Minus size={16} aria-hidden="true" />
        </button>
        <button className="tb-btn" title="最大化 / 还原" aria-label="最大化或还原窗口" onClick={() => window.deskAuth.maximizeToggle()}>
          <Square size={12.5} aria-hidden="true" />
        </button>
        <button className="tb-btn close" title="关闭" aria-label="关闭窗口" onClick={() => window.deskAuth.close()}>
          <X size={17} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
