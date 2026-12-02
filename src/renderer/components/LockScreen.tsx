import { useEffect, useRef, useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock } from 'lucide-react';
import { BrandLogo } from './BrandLogo';

interface Props {
  /** unlock：解锁；setup：系统安全存储不可用时首次设置主密码 */
  mode: 'unlock' | 'setup';
  onSubmit: (password: string) => Promise<string | null>;
}

/** 锁屏 / 首次设置主密码界面（支持密码显隐切换与粘贴） */
export function LockScreen({ mode, onSubmit }: Props) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState('');
  const [shake, setShake] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    ref.current?.focus();
  }, []);

  const submit = async () => {
    if (busy) return;
    if (mode === 'setup' && pw !== pw2) {
      setError('两次输入的密码不一致');
      return;
    }
    setBusy(true);
    const err = await onSubmit(pw);
    setBusy(false);
    if (err) {
      setError(err);
      setShake(true);
      setTimeout(() => setShake(false), 400);
      setPw('');
      ref.current?.focus();
    }
  };

  return (
    <div className="lock">
      <div className={'lock-box' + (shake ? ' shake' : '')}>
        <div className="lock-brand">
          <BrandLogo size={64} />
          <span className="lock-badge" aria-hidden="true">
            {mode === 'unlock' ? <Lock size={13} /> : <KeyRound size={13} />}
          </span>
        </div>
        <h2 style={{ margin: 0 }}>{mode === 'unlock' ? '密钥库已锁定' : '设置主密码'}</h2>
        <div className="hint">
          {mode === 'unlock' ? '请输入主密码解锁你的验证器账号' : '当前系统不支持安全存储，请设置主密码保护你的验证器数据（至少 4 个字符）'}
        </div>
        <div className="pw-wrap">
          <input
            ref={ref}
            className="input"
            type={showPw ? 'text' : 'password'}
            aria-label="主密码"
            autoComplete={mode === 'unlock' ? 'current-password' : 'new-password'}
            placeholder="主密码"
            value={pw}
            onChange={(e) => {
              setPw(e.target.value);
              setError('');
            }}
            onKeyDown={(e) => e.key === 'Enter' && (mode === 'unlock' ? void submit() : undefined)}
          />
          <button
            type="button"
            className="pw-toggle"
            aria-label={showPw ? '隐藏密码' : '显示密码'}
            title={showPw ? '隐藏密码' : '显示密码'}
            onClick={() => setShowPw((v) => !v)}
          >
            {showPw ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
          </button>
        </div>
        {mode === 'setup' && (
          <input
            className="input"
            type={showPw ? 'text' : 'password'}
            aria-label="再次输入主密码"
            autoComplete="new-password"
            placeholder="再次输入主密码"
            value={pw2}
            onChange={(e) => {
              setPw2(e.target.value);
              setError('');
            }}
            onKeyDown={(e) => e.key === 'Enter' && void submit()}
          />
        )}
        {error && (
          <div className="error-text" role="alert">
            {error}
          </div>
        )}
        <button type="button" className="btn primary" style={{ width: '100%' }} disabled={busy || !pw} onClick={() => void submit()}>
          {busy ? '处理中…' : mode === 'unlock' ? '解锁' : '设置并开始使用'}
        </button>
      </div>
    </div>
  );
}
