import { useMemo, useRef, useState, type RefObject } from 'react';
import { Check, ChevronDown, ChevronUp, Copy, ExternalLink, Inbox, KeyRound, Mail, QrCode, RefreshCw, Search, Settings2, ShieldCheck, X } from 'lucide-react';
import type { MailCategory, MailMessageSummary, MailStateSnapshot } from '../../shared/types';
import { badgeText, brandColor } from '../../shared/brandColors';
import { formatCode } from '../utils/format';
import { Modal } from './Modal';

interface Props {
  mail: MailStateSnapshot | null;
  searchRef: RefObject<HTMLInputElement>;
  onRefresh: () => void;
  onManage: () => void;
  /** 把邮件中的 otpauth / 迁移链接送去导入 */
  onImportQr: (text: string) => void;
  toast: (msg: string, kind?: 'ok' | 'err') => void;
}

/** 相对时间：刚刚 / N 分钟前 / 今天 / 昨天 / 日期 */
export function formatMailTime(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const diff = now - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  const today = new Date(now);
  const startToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (ts >= startToday) return `今天 ${hm}`;
  if (ts >= startToday - 86_400_000) return `昨天 ${hm}`;
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

const FILTERS: Array<{ id: MailCategory; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'otp', label: '验证码' },
  { id: 'qr', label: '二维码' },
  { id: 'security', label: '安全提示' },
];

const matchCategory = (m: MailMessageSummary, c: MailCategory) =>
  c === 'all' ? true : c === 'otp' ? m.codes.length > 0 : c === 'qr' ? m.qrItems.length > 0 : m.securityTags.length > 0;

const isHttps = (s: string) => /^https:\/\//i.test(s);

/** 只读收件箱：搜索验证码、二维码与安全提示 */
export function MailView({ mail, searchRef, onRefresh, onManage, onImportQr, toast }: Props) {
  const [query, setQuery] = useState('');
  const [cat, setCat] = useState<MailCategory>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ title: string; dataUrl: string } | null>(null);
  const copyTimer = useRef<number>();

  const messages = mail?.messages ?? [];
  const counts = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f.id, messages.filter((m) => matchCategory(m, f.id)).length])) as Record<MailCategory, number>, [messages]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return messages.filter((m) => {
      if (!matchCategory(m, cat)) return false;
      if (!q) return true;
      const hay = `${m.fromName} ${m.fromEmail} ${m.serviceName} ${m.subject} ${m.snippet} ${m.bodyText} ${m.codes.join(' ')} ${m.qrItems.map((x) => x.text).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [messages, cat, query]);

  const copy = async (text: string, key: string, label: string) => {
    const r = await window.deskAuth.copyPlainText(text);
    if (!r.ok) return toast(r.error, 'err');
    setCopiedKey(key);
    window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopiedKey(null), 1400);
    const sec = r.data.clearAfterSeconds;
    toast(`已复制${label}` + (sec > 0 ? ` · ${sec} 秒后自动清空剪贴板` : ''));
  };

  const openLink = async (url: string) => {
    const r = await window.deskAuth.openMailLink(url);
    if (!r.ok) toast(r.error, 'err');
  };

  const accounts = mail?.accounts ?? [];
  const syncing = !!mail?.syncing;
  const accountErrors = accounts.filter((a) => a.lastError);

  // ---------- 空状态：尚未连接邮箱 ----------
  if (!mail || accounts.length === 0) {
    return (
      <div className="page">
        <div className="state-card">
          <div className="ico">
            <Inbox size={36} />
          </div>
          <h3>在电脑上收验证码</h3>
          <p>连接邮箱后，自动识别邮件里的验证码、2FA 二维码与登录提醒，点一下就能复制或导入验证器。仅只读收信，不会发送或改动任何邮件。</p>
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn primary" onClick={onManage}>
              <Mail size={16} /> 添加邮箱
            </button>
            <button className="btn tonal" onClick={onManage}>
              连接 Gmail
            </button>
          </div>
          <span className="hint">支持 QQ / 163 / Outlook / Gmail 及任意 IMAP 邮箱</span>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="toolbar">
        <div className="search">
          <Search size={16} className="search-ico" aria-hidden="true" />
          <input
            ref={searchRef}
            value={query}
            aria-label="搜索收件箱邮件"
            placeholder="搜索发件人、主题、验证码、二维码内容"
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                e.stopPropagation();
                setQuery('');
              }
            }}
          />
          {query ? (
            <button type="button" className="search-clear" aria-label="清空搜索" title="清空搜索" onClick={() => setQuery('')}>
              <X size={14} aria-hidden="true" />
            </button>
          ) : (
            <kbd className="search-kbd" aria-hidden="true">
              /
            </kbd>
          )}
        </div>
        <button className="btn tonal" disabled={syncing} onClick={onRefresh} title="重新收信">
          <RefreshCw size={16} className={syncing ? 'spin' : ''} /> {syncing ? '收信中' : '刷新'}
        </button>
        <button className="btn" onClick={onManage}>
          <Settings2 size={16} /> 邮箱（{accounts.length}）
        </button>
      </div>
      <div className="pills">
        {FILTERS.map((f) => (
          <button key={f.id} className={'pill' + (cat === f.id ? ' active' : '')} onClick={() => setCat(f.id)}>
            {f.label} <span className="cnt">{counts[f.id]}</span>
          </button>
        ))}
      </div>

      <div className="mail-list">
        {accountErrors.map((a) => (
          <div key={a.id} className="notice warn">
            {a.email || a.label}：{a.lastError}
          </div>
        ))}
        {messages.length === 0 && (
          <div className="state-card">
            <div className="ico">{syncing ? <RefreshCw size={34} className="spin" /> : <Inbox size={36} />}</div>
            <h3>{syncing ? '正在收信…' : '收件箱里还没有邮件'}</h3>
            <p>{syncing ? '首次收信可能需要几秒钟' : '点击「刷新」重新收取，或检查邮箱设置'}</p>
          </div>
        )}
        {messages.length > 0 && shown.length === 0 && (
          <div className="state-card">
            <div className="ico">
              <Search size={34} />
            </div>
            <h3>没有匹配的邮件</h3>
            <p>换个关键词或筛选条件试试</p>
          </div>
        )}
        {shown.map((m) => {
          const open = openId === m.id;
          const otpQrs = m.qrItems.filter((q) => q.isOtp);
          const plainQrs = m.qrItems.filter((q) => !q.isOtp);
          return (
            <div key={m.id} className={'mail-card' + (open ? ' open' : '')}>
              <div
                className="mail-head"
                role="button"
                tabIndex={0}
                aria-expanded={open}
                onClick={() => setOpenId(open ? null : m.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setOpenId(open ? null : m.id);
                  }
                }}
              >
                <div className="mail-ava" style={{ background: brandColor(m.serviceName, m.fromEmail) }}>
                  {badgeText(m.serviceName, m.fromEmail)}
                </div>
                <div className="mail-main">
                  <div className="mail-line1">
                    <span className="mail-from">{m.serviceName}</span>
                    <span className="mail-time">{formatMailTime(m.date)}</span>
                    {open ? <ChevronUp size={16} color="var(--text-muted)" /> : <ChevronDown size={16} color="var(--text-muted)" />}
                  </div>
                  <div className="mail-subject">{m.subject}</div>
                  {!open && <div className="mail-snippet">{m.snippet}</div>}
                  {m.securityTags.length > 0 && (
                    <div className="mail-tags">
                      {m.securityTags.map((t) => (
                        <span key={t} className="tag sec">
                          {t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {(m.codes.length > 0 || m.qrItems.length > 0) && (
                <div className="mail-hl">
                  {m.codes.map((c) => {
                    const key = `${m.id}:c:${c}`;
                    return (
                      <button key={key} className={'code-chip' + (copiedKey === key ? ' copied' : '')} title="点击复制验证码" onClick={() => void copy(c, key, '验证码 ' + formatCode(c))}>
                        {formatCode(c)}
                        {copiedKey === key ? <Check size={18} /> : <Copy size={16} />}
                      </button>
                    );
                  })}
                  {otpQrs.map((q, i) => (
                    <button key={`otp${i}`} className="btn small tonal" onClick={() => onImportQr(q.text)}>
                      <ShieldCheck size={15} /> 导入验证器{otpQrs.length > 1 ? `（${i + 1}）` : ''}
                    </button>
                  ))}
                  {plainQrs.map((q, i) => {
                    const key = `${m.id}:q:${i}`;
                    return (
                      <span key={key} className="row" style={{ gap: 2, minWidth: 0 }}>
                        <button className="qr-chip" title="点击复制二维码内容" onClick={() => void copy(q.text, key, '二维码内容')}>
                          <QrCode size={14} />
                          <span>{copiedKey === key ? '已复制' : q.text}</span>
                        </button>
                        {isHttps(q.text) && (
                          <button className="icon-btn" title="在浏览器中打开" aria-label="打开链接" onClick={() => void openLink(q.text)}>
                            <ExternalLink size={15} />
                          </button>
                        )}
                      </span>
                    );
                  })}
                </div>
              )}

              {open && (
                <div className="mail-body">
                  <div className="mail-meta-line selectable">
                    {m.fromName ? `${m.fromName} ` : ''}&lt;{m.fromEmail}&gt; · {new Date(m.date).toLocaleString('zh-CN')} · {m.accountLabel}
                  </div>
                  {m.bodyText ? <pre className="mail-text selectable">{m.bodyText}</pre> : <div className="hint">（邮件没有可显示的文字内容）</div>}
                  {m.imagePreviews.length > 0 && (
                    <div className="mail-imgs">
                      {m.imagePreviews.map((im, i) => (
                        <button key={i} title="点击放大" onClick={() => setPreview({ title: im.filename, dataUrl: im.dataUrl })}>
                          <img src={im.dataUrl} alt={im.filename} />
                        </button>
                      ))}
                    </div>
                  )}
                  {m.qrItems.length > 0 && (
                    <div className="hint selectable" style={{ wordBreak: 'break-all' }}>
                      <KeyRound size={12} style={{ verticalAlign: -1 }} /> 识别到 {m.qrItems.length} 个二维码：{m.qrItems.map((q) => (q.isOtp ? '验证器二维码' : q.text.slice(0, 60))).join('；')}
                    </div>
                  )}
                  {m.actionLinks.length > 0 && (
                    <div className="mail-links">
                      {m.actionLinks.map((l) => (
                        <button key={l.url} className="btn small" title={l.url} onClick={() => void openLink(l.url)}>
                          <ExternalLink size={14} /> {l.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {messages.length > 0 && (
          <div className="hint" style={{ textAlign: 'center' }}>
            共 {messages.length} 封{mail.lastRefreshAt ? ` · 上次刷新 ${new Date(mail.lastRefreshAt).toLocaleTimeString('zh-CN')}` : ''} · 仅显示最近邮件，只读不改动
          </div>
        )}
      </div>

      {preview && (
        <Modal title={preview.title || '图片预览'} onClose={() => setPreview(null)}>
          <div className="img-preview">
            <img src={preview.dataUrl} alt={preview.title} />
          </div>
        </Modal>
      )}
    </div>
  );
}
