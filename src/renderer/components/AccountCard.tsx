import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Check, MoreHorizontal, Pencil, Pin, PinOff, RefreshCw, Trash2 } from 'lucide-react';
import type { AccountCodeView } from '../../shared/types';
import { badgeText } from '../../shared/brandColors';
import { formatCode } from '../utils/format';
import { CountdownRing } from './CountdownRing';

interface Props {
  account: AccountCodeView;
  now: number;
  showNextCode: boolean;
  copied: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onCopy: () => void;
  onEdit: () => void;
  onTogglePin: () => void;
  onMove: (dir: -1 | 1) => void;
  onDelete: () => void;
  onRefreshHotp: () => void;
}

/** 单个账号卡片：整卡点击复制验证码，左侧状态条 + 圆环与颜色协同提示状态 */
export function AccountCard(p: Props) {
  const { account: a, now } = p;
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [menuOpen]);

  const isTotp = a.type === 'totp';
  const periodMs = a.period * 1000;
  const remaining = isTotp ? Math.max(0, a.periodEndMs - now) : 0;
  const level = !isTotp ? '' : remaining <= 5000 ? ' danger' : remaining <= 10000 ? ' warn' : '';
  const preview = isTotp && p.showNextCode && remaining <= 5000 && a.nextCode;

  const act = (fn: () => void) => (e: React.MouseEvent) => {
    e.stopPropagation();
    setMenuOpen(false);
    fn();
  };

  return (
    <div
      className={'card' + level + (p.copied ? ' copied' : '')}
      tabIndex={0}
      role="button"
      aria-label={`${a.issuer} ${a.name}，当前验证码 ${formatCode(a.currentCode)}，点击复制`}
      onClick={p.onCopy}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          p.onCopy();
        }
      }}
    >
      <span className="copy-hint" aria-hidden="true">
        {p.copied ? '✓ 已复制' : '点击复制'}
      </span>
      <div className="badge" style={{ background: p.copied ? 'var(--success)' : a.color }} aria-hidden="true">
        {p.copied ? <Check size={20} strokeWidth={2.5} /> : badgeText(a.issuer, a.name)}
      </div>
      <div className="info">
        <div className="issuer">
          {a.pinned && <Pin size={12} aria-hidden="true" />}
          <span>{a.issuer || a.name}</span>
          {!isTotp && <span className="hotp-tag">HOTP</span>}
        </div>
        <div className="name">{a.issuer ? a.name : a.note}</div>
      </div>
      <div className="code-area">
        <div className="code">{formatCode(a.currentCode)}</div>
        {preview && <div className="next-code">下一个 {formatCode(a.nextCode)}</div>}
      </div>
      {isTotp ? (
        <CountdownRing remainingMs={remaining} periodMs={periodMs} />
      ) : (
        <button type="button" className="icon-btn" title="生成下一个验证码" aria-label="生成下一个验证码" onClick={act(p.onRefreshHotp)}>
          <RefreshCw size={16} aria-hidden="true" />
        </button>
      )}
      <div className="card-actions" ref={menuRef}>
        <button
          type="button"
          className="icon-btn"
          aria-label="更多操作"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={(e) => {
            e.stopPropagation();
            setMenuOpen((v) => !v);
          }}
        >
          <MoreHorizontal size={16} aria-hidden="true" />
        </button>
        {menuOpen && (
          <div className="menu" role="menu" onClick={(e) => e.stopPropagation()}>
            <button type="button" role="menuitem" onClick={act(p.onEdit)}>
              <Pencil size={14} aria-hidden="true" /> 编辑 / 二维码
            </button>
            <button type="button" role="menuitem" onClick={act(p.onTogglePin)}>
              {a.pinned ? <PinOff size={14} aria-hidden="true" /> : <Pin size={14} aria-hidden="true" />} {a.pinned ? '取消置顶' : '置顶'}
            </button>
            {p.canMoveUp && (
              <button type="button" role="menuitem" onClick={act(() => p.onMove(-1))}>
                <ArrowUp size={14} aria-hidden="true" /> 上移
              </button>
            )}
            {p.canMoveDown && (
              <button type="button" role="menuitem" onClick={act(() => p.onMove(1))}>
                <ArrowDown size={14} aria-hidden="true" /> 下移
              </button>
            )}
            <button type="button" role="menuitem" className="danger" onClick={act(p.onDelete)}>
              <Trash2 size={14} aria-hidden="true" /> 删除
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
