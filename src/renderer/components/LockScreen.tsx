import { useEffect, useRef, useState } from 'react';
import { KeyRound, Lock } from 'lucide-react';

interface Props {
  /** unlock：解锁；setup：系统安全存储不可用时首次设置主密码 */
  mode: 'unlock' | 'setup';
  onSubmit: (password: string) => Promise<string | null>;
}

/** 锁屏 / 首次设置主密码界面 */
export function LockScreen({ mode, onSubmit }: Props) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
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
        <div className="logo">{mode === 'unlock' ? <Lock size={30} /> : <KeyRound size={30} />}</div>
        <h2 style={{ margin: 0 }}>{mode === 'unlock' ? '已锁定' : '设置主密码'}</h2>
        <div className="hint">
          {mode === 'unlock' ? '请输入主密码解锁' : '当前系统不支持安全存储，请设置主密码保护你的验证器数据（至少 4 个字符）'}
        </div>
        <input
          ref={ref}
          className="input"
          type="password"
          placeholder="主密码"
          value={pw}
          onChange={(e) => {
            setPw(e.target.value);
            setError('');
          }}
          onKeyDown={(e) => e.key === 'Enter' && (mode === 'unlock' ? void submit() : undefined)}
        />
        {mode === 'setup' && (
          <input
            className="input"
            type="password"
            placeholder="再次输入主密码"
            value={pw2}
            onChange={(e) => setPw2(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void submit()}
          />
        )}
        {error && <div className="error-text">{error}</div>}
        <button className="btn primary" style={{ width: '100%' }} disabled={busy || !pw} onClick={() => void submit()}>
          {busy ? '处理中…' : mode === 'unlock' ? '解锁' : '设置并开始使用'}
        </button>
      </div>
    </div>
  );
}
