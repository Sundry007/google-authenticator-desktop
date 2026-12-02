import { useState } from 'react';
import { Cloud, ExternalLink, FileJson, KeyRound, LogOut, RefreshCw, ShieldCheck, Wifi } from 'lucide-react';
import type { GoogleSyncStatus } from '../../shared/types';

interface Props {
  status: GoogleSyncStatus | null;
  onStatus: (s: GoogleSyncStatus) => void;
  toast: (msg: string, kind?: 'ok' | 'err') => void;
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button className={'switch' + (on ? ' on' : '')} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />;
}

const STATE_TEXT: Record<GoogleSyncStatus['state'], string> = {
  idle: '已就绪',
  syncing: '同步中…',
  error: '同步出错',
  need_passphrase: '需要同步口令',
  auth_expired: '登录已失效',
};

/** 设置页中的「Google 账号云同步」区块 */
export function GoogleSyncSection({ status, onStatus, toast }: Props) {
  const [busy, setBusy] = useState('');
  const [showManual, setShowManual] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [proxy, setProxy] = useState<string | null>(null);
  const [testMsg, setTestMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pass, setPass] = useState('');
  const [showRotate, setShowRotate] = useState(false);
  const [newPass, setNewPass] = useState('');

  if (!status) return null;
  const proxyValue = proxy ?? status.proxyUrl;

  /** 统一执行异步操作并处理错误提示 */
  const run = async <T,>(key: string, fn: () => Promise<{ ok: true; data: T } | { ok: false; error: string }>, onOk: (d: T) => void) => {
    setBusy(key);
    try {
      const r = await fn();
      if (r.ok) onOk(r.data);
      else toast(r.error, 'err');
    } finally {
      setBusy('');
    }
  };

  const saveManual = () =>
    run('manual', () => window.deskAuth.saveSyncConfig({ clientId, clientSecret }), (s) => {
      onStatus(s);
      setClientId('');
      setClientSecret('');
      setShowManual(false);
      toast('已保存 Google 凭据');
    });

  const importJson = () =>
    run('json', () => window.deskAuth.importGoogleClientJson(), (s) => {
      if (s) {
        onStatus(s);
        toast('已导入 Google 凭据');
      }
    });

  const saveProxy = () =>
    run('proxy', () => window.deskAuth.saveSyncConfig({ proxyUrl: proxyValue }), (s) => {
      onStatus(s);
      setProxy(null);
      toast(proxyValue ? '代理已保存' : '已改为自动跟随系统代理');
    });

  const testConn = async () => {
    setTestMsg(null);
    setBusy('test');
    try {
      const r = await window.deskAuth.testGoogleConnection(proxyValue);
      setTestMsg(r.ok ? { ok: true, text: `连接 Google 成功，延迟 ${r.data.latencyMs} ms` } : { ok: false, text: r.error });
    } finally {
      setBusy('');
    }
  };

  const signIn = async () => {
    setBusy('login');
    const r = await window.deskAuth.googleSignIn();
    setBusy('');
    if (r.ok) {
      onStatus(r.data);
      toast(`已登录 ${r.data.email}`);
    } else if (!r.error.includes('已取消')) toast(r.error, 'err');
  };

  const syncNow = () =>
    run('sync', () => window.deskAuth.syncNow(), (d) =>
      toast(d.added + d.updated + d.deleted === 0 ? (d.uploaded ? '已上传到云端' : '已是最新') : `同步完成：新增 ${d.added}、更新 ${d.updated}、删除 ${d.deleted}`),
    );

  const setPassphrase = (value: string, rotate: boolean) =>
    run('pass', () => window.deskAuth.setSyncPassphrase(value, rotate), () => {
      setPass('');
      setNewPass('');
      setShowRotate(false);
      toast(rotate ? '同步口令已更换，云端数据已用新口令重新加密' : '端到端加密同步已启用');
    });

  const proxyRow = (
    <div className="field">
      <label>网络代理（访问 Google 需要时设置，如 http://127.0.0.1:7890）</label>
      <div className="row">
        <input
          className="input grow"
          value={proxyValue}
          onChange={(e) => setProxy(e.target.value)}
          placeholder="留空则自动跟随系统代理"
          spellCheck={false}
        />
        <button className="btn small" disabled={busy !== '' || proxyValue === status.proxyUrl} onClick={() => void saveProxy()}>
          保存
        </button>
        <button className="btn small" disabled={busy !== ''} onClick={() => void testConn()}>
          <Wifi size={14} /> {busy === 'test' ? '测试中…' : '测试'}
        </button>
      </div>
      {testMsg && <div className={testMsg.ok ? 'hint' : 'error-text'}>{testMsg.text}</div>}
    </div>
  );

  return (
    <>
      <div className="section-title">Google 账号云同步</div>
      <div className="panel" id="google-sync">
        <div className="notice">
          登录你自己的 Google 账号，验证器数据会<b>端到端加密</b>后同步到你的 Google Drive 隐藏空间，多台电脑自动保持一致，Google 看不到明文。
          手机官方 Google Authenticator 不开放云端读取，旧账号请先用「迁移二维码」导入一次。
        </div>

        {!status.connected ? (
          <>
            <div className="row">
              <Cloud size={18} style={{ color: status.configured ? 'var(--success)' : 'var(--text-muted)' }} />
              <div className="grow">
                {status.configured ? (
                  <>
                    <b>凭据已配置</b>
                    <div className="hint" style={{ wordBreak: 'break-all' }}>
                      {status.clientIdPreview}
                    </div>
                  </>
                ) : (
                  <>
                    <b>还没有配置 Google 凭据</b>
                    <div className="hint">需要你自己的 OAuth 客户端（免费，约 2 分钟）</div>
                  </>
                )}
              </div>
              <button className="btn small" disabled={busy !== ''} onClick={() => void importJson()}>
                <FileJson size={14} /> {status.configured ? '重新导入' : '导入凭据 JSON'}
              </button>
            </div>

            <div className="row wrap">
              <button className="btn small" onClick={() => setShowManual(!showManual)}>
                手动填写 Client ID / Secret
              </button>
              <button className="btn small" onClick={() => setShowGuide(!showGuide)}>
                如何获取凭据？
              </button>
            </div>

            {showManual && (
              <>
                <input className="input" value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="Client ID（xxx.apps.googleusercontent.com）" spellCheck={false} />
                <input className="input" type="password" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} placeholder="Client Secret" />
                <button className="btn small primary" disabled={busy !== '' || !clientId || !clientSecret} onClick={() => void saveManual()}>
                  保存凭据
                </button>
              </>
            )}

            {showGuide && (
              <div className="guide">
                <ol className="steps">
                  <li>打开 Google Cloud 控制台，新建（或选择）一个项目。</li>
                  <li>「API 和服务 → 库」中搜索并启用 <b>Google Drive API</b>（如需一键读取 Gmail 邮件，请同时启用 <b>Gmail API</b>）。</li>
                  <li>「OAuth 同意屏幕」：用户类型选「外部」，填应用名称；在「测试用户」里添加你自己的 Google 邮箱。</li>
                  <li>「凭据 → 创建凭据 → OAuth 客户端 ID」，应用类型选<b>桌面应用</b>，创建后点「下载 JSON」，回到这里导入。</li>
                </ol>
                <div className="hint">
                  提示：处于「测试」状态时授权约 7 天后会失效。同步只申请 Drive 的应用私有数据权限（drive.appdata），可在同意屏幕点击「发布应用」避免频繁重新登录。
                </div>
                <button className="btn small" onClick={() => void window.deskAuth.openExternalUrl('https://console.cloud.google.com/apis/credentials')}>
                  <ExternalLink size={14} /> 打开 Google Cloud 控制台
                </button>
              </div>
            )}

            {proxyRow}

            {status.signingIn ? (
              <div className="row">
                <div className="grow hint">已在浏览器中打开 Google 登录页，请完成授权…</div>
                <button className="btn small" onClick={() => void window.deskAuth.googleCancelSignIn()}>
                  取消
                </button>
              </div>
            ) : (
              <button className="btn primary" disabled={!status.configured || busy === 'login'} onClick={() => void signIn()}>
                <Cloud size={16} /> 登录 Google 账号
              </button>
            )}
          </>
        ) : (
          <>
            <div className="row">
              <div className="badge" style={{ background: '#4285f4', width: 36, height: 36, fontSize: 15, borderRadius: 11 }}>
                {(status.name || status.email || 'G').slice(0, 1).toUpperCase()}
              </div>
              <div className="grow" style={{ minWidth: 0 }}>
                <b>{status.name || status.email}</b>
                <div className="hint" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {status.email}
                </div>
              </div>
              <span className="tag">{STATE_TEXT[status.state]}</span>
            </div>
            <div className="hint">
              上次同步：{status.lastSyncAt ? new Date(status.lastSyncAt).toLocaleString('zh-CN') : '尚未同步'}
            </div>
            {status.lastError && status.state !== 'idle' && <div className="error-text">{status.lastError}</div>}
            <div className="row wrap">
              <button className="btn small primary" disabled={busy !== '' || !status.hasPassphrase || status.state === 'syncing'} onClick={() => void syncNow()}>
                <RefreshCw size={14} className={status.state === 'syncing' || busy === 'sync' ? 'spin' : ''} /> 立即同步
              </button>
              <button
                className="btn small"
                disabled={busy !== ''}
                onClick={() =>
                  void run('out', () => window.deskAuth.googleSignOut(), (s) => {
                    onStatus(s);
                    toast('已退出 Google 账号');
                  })
                }
              >
                <LogOut size={14} /> {status.state === 'auth_expired' ? '退出后重新登录' : '退出登录'}
              </button>
            </div>

            {!status.hasPassphrase || status.state === 'need_passphrase' ? (
              <div className="panel" style={{ background: 'var(--bg-input)' }}>
                <div className="row">
                  <KeyRound size={16} style={{ color: 'var(--warning)' }} />
                  <b>{status.hasPassphrase ? '请重新输入同步口令' : '设置同步加密口令'}</b>
                </div>
                <div className="hint">
                  口令只保存在本机，用于加密云端数据（至少 6 位）。第一次请自己设一个；在其他电脑上请输入<b>同一个口令</b>。忘记口令将无法解密云端数据。
                </div>
                <input className="input" type="password" value={pass} onChange={(e) => setPass(e.target.value)} placeholder="同步口令" onKeyDown={(e) => e.key === 'Enter' && pass && void setPassphrase(pass, false)} />
                <button className="btn primary small" disabled={busy !== '' || pass.length < 6} onClick={() => void setPassphrase(pass, false)}>
                  {busy === 'pass' ? '验证中…' : '启用并同步'}
                </button>
              </div>
            ) : (
              <>
                <div className="row">
                  <ShieldCheck size={16} style={{ color: 'var(--success)' }} />
                  <div className="grow">端到端加密已就绪</div>
                </div>
                <div className="setting-row">
                  <div>
                    <div>自动同步</div>
                    <div className="desc">修改账号后自动上传，并每 5 分钟检查云端更新</div>
                  </div>
                  <Switch
                    on={status.autoSync}
                    label="自动同步"
                    onChange={(v) => void run('auto', () => window.deskAuth.setSyncAuto(v), (s) => onStatus(s))}
                  />
                </div>
                <button className="btn small" onClick={() => setShowRotate(!showRotate)}>
                  更换同步口令
                </button>
                {showRotate && (
                  <>
                    <input className="input" type="password" value={newPass} onChange={(e) => setNewPass(e.target.value)} placeholder="新的同步口令（至少 6 位）" />
                    <div className="notice warn">更换后，其他电脑需要输入新口令才能继续同步。</div>
                    <button className="btn small primary" disabled={busy !== '' || newPass.length < 6} onClick={() => void setPassphrase(newPass, true)}>
                      确认更换
                    </button>
                  </>
                )}
              </>
            )}
            {proxyRow}
          </>
        )}
      </div>
    </>
  );
}
