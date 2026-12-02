import { useState } from 'react';
import { CheckCircle2, Mail, Trash2 } from 'lucide-react';
import type { GoogleSyncStatus, ImapPresetId, MailAccountView, MailStateSnapshot } from '../../shared/types';
import { Modal } from './Modal';

interface Preset {
  label: string;
  host: string;
  hint: string;
}

/** 前端轻量预设（与主进程预设保持一致，仅用于表单自动填充） */
const PRESETS: Record<ImapPresetId, Preset> = {
  qq: { label: 'QQ 邮箱', host: 'imap.qq.com', hint: '在 QQ 邮箱网页版「设置 → 账号」开启 IMAP，使用生成的「授权码」，不是 QQ 密码' },
  '163': { label: '163 邮箱', host: 'imap.163.com', hint: '在网易邮箱「设置 → POP3/SMTP/IMAP」开启 IMAP，使用「客户端授权码」' },
  '126': { label: '126 邮箱', host: 'imap.126.com', hint: '在网易邮箱「设置 → POP3/SMTP/IMAP」开启 IMAP，使用「客户端授权码」' },
  yeah: { label: 'Yeah 邮箱', host: 'imap.yeah.net', hint: '开启 IMAP 并使用「客户端授权码」' },
  gmail: { label: 'Gmail', host: 'imap.gmail.com', hint: '开启两步验证后创建「应用专用密码」；也可直接用上方「授权读取 Gmail」' },
  outlook: { label: 'Outlook', host: 'outlook.office365.com', hint: '个人 Outlook/Hotmail 已限制密码登录，失败时请改用其他邮箱' },
  icloud: { label: 'iCloud 邮箱', host: 'imap.mail.me.com', hint: '在 Apple ID 官网创建「App 专用密码」' },
  aliyun: { label: '阿里邮箱', host: 'imap.aliyun.com', hint: '开启 IMAP 服务，使用邮箱密码或独立密码' },
  exmail_qq: { label: '腾讯企业邮', host: 'imap.exmail.qq.com', hint: '在企业邮「收发信设置」开启 IMAP，使用安全登录授权码' },
  custom: { label: '自定义', host: '', hint: '填写邮箱服务商提供的 IMAP 服务器地址与端口' },
};
const CHIPS: ImapPresetId[] = ['qq', '163', 'gmail', 'outlook', 'custom'];
const DOMAINS: Record<string, ImapPresetId> = {
  'qq.com': 'qq',
  'foxmail.com': 'qq',
  '163.com': '163',
  '126.com': '126',
  'yeah.net': 'yeah',
  'gmail.com': 'gmail',
  'googlemail.com': 'gmail',
  'outlook.com': 'outlook',
  'hotmail.com': 'outlook',
  'live.com': 'outlook',
  'icloud.com': 'icloud',
  'me.com': 'icloud',
  'aliyun.com': 'aliyun',
  'exmail.qq.com': 'exmail_qq',
};

interface Props {
  mail: MailStateSnapshot;
  sync: GoogleSyncStatus | null;
  onSync: (s: GoogleSyncStatus) => void;
  onClose: () => void;
  /** 未配置 Google 凭据时，跳转到设置页 */
  onGoSettings: () => void;
  toast: (msg: string, kind?: 'ok' | 'err') => void;
}

/** 邮箱管理：Gmail 一键授权 + 通用 IMAP 添加（只读收信） */
export function MailAccountModal({ mail, sync, onSync, onClose, onGoSettings, toast }: Props) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [preset, setPreset] = useState<ImapPresetId>('qq');
  const [host, setHost] = useState(PRESETS.qq.host);
  const [port, setPort] = useState('993');
  const [secure, setSecure] = useState(true);
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState('');
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const choose = (id: ImapPresetId) => {
    setPreset(id);
    setHost(PRESETS[id].host);
    setTestMsg(null);
    if (id === 'custom') setAdvanced(true);
  };

  const onEmailChange = (v: string) => {
    setEmail(v);
    setTestMsg(null);
    const domain = v.split('@')[1]?.toLowerCase();
    const guess = domain ? DOMAINS[domain] : undefined;
    if (guess && guess !== preset) choose(guess);
  };

  const showHostFields = advanced || preset === 'custom';
  const input = () => ({ email: email.trim(), password, host: host.trim(), port: Number(port) || 993, secure, preset, label: email.trim() });

  const test = async () => {
    setBusy('test');
    setTestMsg(null);
    const r = await window.deskAuth.testImapAccount(input());
    setBusy('');
    setTestMsg(r.ok ? { ok: true, text: `连接成功，收件箱共 ${r.data.inboxTotal} 封邮件` } : { ok: false, text: r.error });
  };

  const add = async () => {
    setBusy('add');
    const r = await window.deskAuth.addImapAccount(input());
    setBusy('');
    if (r.ok) {
      toast(`已添加 ${r.data.email}，正在收信…`);
      setEmail('');
      setPassword('');
      setTestMsg(null);
    } else setTestMsg({ ok: false, text: r.error });
  };

  const authorize = async () => {
    setBusy('gmail');
    const r = await window.deskAuth.authorizeGmail();
    setBusy('');
    if (r.ok) {
      onSync(r.data);
      toast('已授权读取 Gmail');
    } else if (!r.error.includes('已取消')) toast(r.error, 'err');
  };

  const remove = async (a: MailAccountView) => {
    const r = await window.deskAuth.removeImapAccount(a.id);
    if (!r.ok) toast(r.error, 'err');
    else toast(`已移除 ${a.email}`);
  };

  const imapAccounts = mail.accounts.filter((a) => a.provider === 'imap');
  const ready = email.trim() && password && host.trim();

  return (
    <Modal title="管理邮箱" onClose={onClose}>
      <div className="notice">只读收信：程序不会发送、删除或修改任何邮件，邮箱授权码仅加密保存在本机，不会上传云端。</div>

      <div className="section-title">Gmail</div>
      <div className="acct-row">
        <Mail size={20} style={{ color: 'var(--accent)' }} />
        <div className="meta">
          <b>{mail.gmailAuthorized ? mail.gmailConnectedEmail || 'Gmail' : '一键读取 Gmail'}</b>
          <span className="hint">
            {mail.gmailAuthorized ? '已授权只读权限' : sync?.configured ? '使用你已配置的 Google 登录凭据授权 gmail.readonly' : '需要先在设置中配置 Google 凭据（Gmail 也可用下方应用专用密码）'}
          </span>
        </div>
        {mail.gmailAuthorized ? (
          <span className="tag ok">
            <CheckCircle2 size={11} style={{ verticalAlign: -1 }} /> 已连接
          </span>
        ) : sync?.configured ? (
          sync.signingIn ? (
            <button className="btn small" onClick={() => void window.deskAuth.googleCancelSignIn()}>
              取消
            </button>
          ) : (
            <button className="btn small tonal" disabled={busy === 'gmail'} onClick={() => void authorize()}>
              {busy === 'gmail' ? '等待授权…' : '授权读取 Gmail'}
            </button>
          )
        ) : (
          <button className="btn small" onClick={onGoSettings}>
            前往设置
          </button>
        )}
      </div>
      {mail.gmailAuthorized && mail.accounts.find((a) => a.provider === 'gmail_oauth')?.lastError && (
        <div className="error-text">{mail.accounts.find((a) => a.provider === 'gmail_oauth')?.lastError}</div>
      )}

      {imapAccounts.length > 0 && (
        <>
          <div className="section-title">已添加的邮箱</div>
          {imapAccounts.map((a) => (
            <div key={a.id} className="acct-row">
              <Mail size={20} style={{ color: 'var(--text-secondary)' }} />
              <div className="meta">
                <b>{a.email}</b>
                {a.lastError ? <span className="error-text">{a.lastError}</span> : <span className="hint">{a.lastSyncAt ? `上次收信 ${new Date(a.lastSyncAt).toLocaleTimeString('zh-CN')}` : '尚未收信'}</span>}
              </div>
              <button className="icon-btn" title="移除邮箱" aria-label="移除邮箱" onClick={() => void remove(a)}>
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </>
      )}

      <div className="section-title">添加邮箱（IMAP）</div>
      <div className="panel">
        <div className="preset-chips">
          {CHIPS.map((id) => (
            <button key={id} className={'pill' + (preset === id ? ' active' : '')} onClick={() => choose(id)}>
              {PRESETS[id].label}
            </button>
          ))}
        </div>
        {!CHIPS.includes(preset) && <div className="hint">已自动识别：{PRESETS[preset].label}</div>}
        <div className="hint">{PRESETS[preset].hint}</div>
        <div className="field">
          <label>邮箱地址</label>
          <input className="input" value={email} onChange={(e) => onEmailChange(e.target.value)} placeholder="name@example.com" spellCheck={false} />
        </div>
        <div className="field">
          <label>授权码 / 应用专用密码</label>
          <input
            className="input"
            type="password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setTestMsg(null);
            }}
            placeholder="不是登录密码"
          />
        </div>
        {!showHostFields && (
          <button className="btn small" style={{ alignSelf: 'flex-start' }} onClick={() => setAdvanced(true)}>
            高级服务器设置
          </button>
        )}
        {showHostFields && (
          <div className="row">
            <div className="field grow">
              <label>IMAP 服务器</label>
              <input className="input" value={host} onChange={(e) => setHost(e.target.value)} placeholder="imap.example.com" spellCheck={false} />
            </div>
            <div className="field" style={{ width: 90 }}>
              <label>端口</label>
              <input className="input" type="number" value={port} onChange={(e) => setPort(e.target.value)} />
            </div>
            <div className="field" style={{ alignItems: 'center' }}>
              <label>SSL</label>
              <button className={'switch' + (secure ? ' on' : '')} role="switch" aria-checked={secure} aria-label="SSL/TLS" onClick={() => setSecure(!secure)} />
            </div>
          </div>
        )}
        {testMsg && <div className={testMsg.ok ? 'notice ok' : 'error-text'}>{testMsg.text}</div>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn" disabled={!ready || busy !== ''} onClick={() => void test()}>
            {busy === 'test' ? '测试中…' : '测试连接'}
          </button>
          <button className="btn primary" disabled={!ready || busy !== ''} onClick={() => void add()}>
            {busy === 'add' ? '验证并添加…' : '添加邮箱'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
