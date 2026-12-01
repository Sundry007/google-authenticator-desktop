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

/** 单个账号卡片：整卡点击复制验证码 */
export function AccountCard(p: Props) {
  const { account: a, now } = p;
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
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
      aria-label={`${a.issuer} ${a.name}，点击复制验证码`}
      onClick={p.onCopy}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          p.onCopy();
        }
      }}
    >
      <span className="copy-hint">{p.copied ? '已复制' : '点击复制'}</span>
      <div className="badge" style={{ background: a.color }}>
        {p.copied ? <Check size={20} /> : badgeText(a.issuer, a.name)}
      </div>
      <div className="info">
        <div className="issuer">
          {a.pinned && <Pin size={12} />}
          <span>{a.issuer || a.name}</span>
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
        <button className="icon-btn" title="生成下一个验证码" onClick={act(p.onRefreshHotp)}>
          <RefreshCw size={16} />
        </button>
      )}
      <div className="card-actions" ref={menuRef}>
        <button
          className="icon-btn"
          aria-label="更多操作"
          onClick={(e) => {
            e.stopPropagation();
            setMenuOpen((v) => !v);
          }}
        >
          <MoreHorizontal size={16} />
        </button>
        {menuOpen && (
          <div className="menu" onClick={(e) => e.stopPropagation()}>
            <button onClick={act(p.onEdit)}>
              <Pencil size={14} /> 编辑 / 二维码
            </button>
            <button onClick={act(p.onTogglePin)}>
              {a.pinned ? <PinOff size={14} /> : <Pin size={14} />} {a.pinned ? '取消置顶' : '置顶'}
            </button>
            {p.canMoveUp && (
              <button onClick={act(() => p.onMove(-1))}>
                <ArrowUp size={14} /> 上移
              </button>
            )}
            {p.canMoveDown && (
              <button onClick={act(() => p.onMove(1))}>
                <ArrowDown size={14} /> 下移
              </button>
            )}
            <button className="danger" onClick={act(p.onDelete)}>
              <Trash2 size={14} /> 删除
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
