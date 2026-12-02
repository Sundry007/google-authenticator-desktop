import { useState } from 'react';
import { ChevronLeft, ChevronRight, Download, ExternalLink, Heart, KeyRound, ShieldCheck, Smartphone, Upload, Users } from 'lucide-react';
import type { GoogleSyncStatus, ThemeMode, VaultSettings, VaultStatus } from '../../shared/types';
import { GoogleSyncSection } from './GoogleSyncSection';

declare const __APP_VERSION__: string;

const ABOUT_LINKS = {
  homepage: 'https://keston.dev/deskauth',
  privacy: 'https://keston.dev/deskauth/privacy',
  terms: 'https://keston.dev/deskauth/terms',
  repo: 'https://github.com/Sundry007/google-authenticator-desktop',
  releases: 'https://github.com/Sundry007/google-authenticator-desktop/releases/latest',
  support: 'https://keston.dev/deskauth#support',
  team: 'https://keston.dev/deskauth#team',
} as const;

interface Props {
  status: VaultStatus;
  syncStatus: GoogleSyncStatus | null;
  onSyncStatus: (s: GoogleSyncStatus) => void;
  /** 设置/状态变化后刷新 */
  onChanged: () => void;
  toast: (msg: string, kind?: 'ok' | 'err') => void;
}

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button className={'switch' + (on ? ' on' : '')} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} />;
}

/** 将键盘事件转为 Electron Accelerator 字符串 */
function eventToAccelerator(e: React.KeyboardEvent): string | null {
  const mods: string[] = [];
  if (e.ctrlKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push('Super');
  const k = e.key;
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(k)) return null;
  let key = k.length === 1 ? k.toUpperCase() : k.replace(/^Arrow/, '');
  if (key === ' ') key = 'Space';
  if (mods.length === 0) return null;
  return [...mods, key].join('+');
}

/** 设置页：直接嵌在主画布内（Material 3 单栏） */
export function SettingsView({ status, syncStatus, onSyncStatus, onChanged, toast }: Props) {
  const s = status.settings;
  const isPw = status.lockMode === 'password';
  const [pwNew, setPwNew] = useState('');
  const [pwNew2, setPwNew2] = useState('');
  const [pwOld, setPwOld] = useState('');
  const [section, setSection] = useState<'' | 'enable' | 'change' | 'disable'>('');
  const [backupPw, setBackupPw] = useState('');
  const [qrs, setQrs] = useState<string[] | null>(null);
  const [qrIdx, setQrIdx] = useState(0);

  const update = async (patch: Partial<VaultSettings>) => {
    const r = await window.deskAuth.updateSettings(patch);
    if (!r.ok) toast(r.error, 'err');
    onChanged();
  };

  const run = async (fn: () => Promise<{ ok: boolean; error?: string }>, okMsg: string) => {
    const r = await fn();
    if (r.ok) {
      toast(okMsg);
      setSection('');
      setPwNew('');
      setPwNew2('');
      setPwOld('');
      onChanged();
    } else toast(r.error ?? '操作失败', 'err');
  };

  const checkNew = () => {
    if (pwNew !== pwNew2) {
      toast('两次输入的密码不一致', 'err');
      return false;
    }
    return true;
  };

  return (
    <div className="settings-page">
      <div className="settings-inner">
      <h1>设置</h1>
      <GoogleSyncSection status={syncStatus} onStatus={onSyncStatus} toast={toast} />
      <div className="section-title">安全</div>
      <div className="panel">
        <div className="row">
          <ShieldCheck size={20} style={{ color: 'var(--success)' }} />
          <div className="grow">
            <b>{isPw ? '主密码模式' : '免密模式（Windows 系统加密）'}</b>
            <div className="hint">
              {isPw ? '每次启动或闲置锁定后需输入主密码，数据由主密码派生的密钥加密。' : '数据由当前 Windows 账户加密，打开即用。他人无法在其他账户或电脑上读取。'}
            </div>
          </div>
        </div>
        {!isPw && (
          <button className="btn small" onClick={() => setSection(section === 'enable' ? '' : 'enable')}>
            <KeyRound size={14} /> 启用主密码
          </button>
        )}
        {isPw && (
          <div className="row wrap">
            <button className="btn small" onClick={() => setSection(section === 'change' ? '' : 'change')}>
              修改主密码
            </button>
            {status.dpapiAvailable && (
              <button className="btn small" onClick={() => setSection(section === 'disable' ? '' : 'disable')}>
                切换回免密模式
              </button>
            )}
          </div>
        )}
        {section === 'enable' && (
          <>
            <input className="input" type="password" placeholder="新主密码（至少 4 位）" value={pwNew} onChange={(e) => setPwNew(e.target.value)} />
            <input className="input" type="password" placeholder="再次输入" value={pwNew2} onChange={(e) => setPwNew2(e.target.value)} />
            <div className="notice warn">主密码无法找回，忘记后数据将无法恢复，建议同时导出一份加密备份。</div>
            <button className="btn primary small" onClick={() => checkNew() && void run(() => window.deskAuth.enablePassword(pwNew), '已启用主密码')}>
              确认启用
            </button>
          </>
        )}
        {section === 'change' && (
          <>
            <input className="input" type="password" placeholder="当前主密码" value={pwOld} onChange={(e) => setPwOld(e.target.value)} />
            <input className="input" type="password" placeholder="新主密码" value={pwNew} onChange={(e) => setPwNew(e.target.value)} />
            <input className="input" type="password" placeholder="再次输入新主密码" value={pwNew2} onChange={(e) => setPwNew2(e.target.value)} />
            <button className="btn primary small" onClick={() => checkNew() && void run(() => window.deskAuth.changePassword(pwOld, pwNew), '主密码已修改')}>
              确认修改
            </button>
          </>
        )}
        {section === 'disable' && (
          <>
            <input className="input" type="password" placeholder="当前主密码" value={pwOld} onChange={(e) => setPwOld(e.target.value)} />
            <button className="btn primary small" onClick={() => void run(() => window.deskAuth.disablePassword(pwOld), '已切换为免密模式')}>
              确认切换
            </button>
          </>
        )}
        {isPw && (
          <div className="setting-row">
            <div>闲置自动锁定</div>
            <select className="select" style={{ width: 120 }} value={s.autoLockMinutes} onChange={(e) => void update({ autoLockMinutes: Number(e.target.value) })}>
              {[1, 2, 5, 10, 30, 60].map((m) => (
                <option key={m} value={m}>
                  {m} 分钟
                </option>
              ))}
              <option value={0}>从不</option>
            </select>
          </div>
        )}
      </div>

      <div className="section-title">桌面</div>
      <div className="panel">
        <div className="setting-row">
          <div>
            <div>开机自动启动</div>
            <div className="desc">开机后自动静默运行到右下角托盘，按快捷键随时呼出（仅安装版生效）</div>
          </div>
          <Switch on={s.autoLaunch} onChange={(v) => void update({ autoLaunch: v })} label="开机自动启动" />
        </div>
        <div className="setting-row">
          <div>
            <div>复制后自动清空剪贴板</div>
            <div className="desc">仅当剪贴板仍是该验证码时才清空</div>
          </div>
          <select className="select" style={{ width: 120 }} value={s.clearClipboardSeconds} onChange={(e) => void update({ clearClipboardSeconds: Number(e.target.value) })}>
            {[15, 30, 60, 120].map((m) => (
              <option key={m} value={m}>
                {m} 秒
              </option>
            ))}
            <option value={0}>不清空</option>
          </select>
        </div>
        <div className="setting-row">
          <div>
            <div>关闭窗口时最小化到托盘</div>
            <div className="desc">托盘右键可快速复制置顶账号的验证码</div>
          </div>
          <Switch on={s.minimizeToTray} onChange={(v) => void update({ minimizeToTray: v })} label="最小化到托盘" />
        </div>
        <div className="setting-row">
          <div>
            <div>最后 5 秒预显下一个验证码</div>
          </div>
          <Switch on={s.showNextCode} onChange={(v) => void update({ showNextCode: v })} label="预显下一个验证码" />
        </div>
        <div className="setting-row">
          <div>窗口置顶</div>
          <Switch on={s.alwaysOnTop} onChange={(v) => void update({ alwaysOnTop: v })} label="窗口置顶" />
        </div>
        <div className="setting-row">
          <div>
            <div>全局呼出快捷键</div>
            <div className="desc">点击输入框后按下新的组合键</div>
          </div>
          <div className="row">
            <input
              className="input"
              style={{ width: 150 }}
              readOnly
              value={s.globalShortcut}
              onKeyDown={(e) => {
                e.preventDefault();
                const acc = eventToAccelerator(e);
                if (acc) void update({ globalShortcut: acc });
              }}
            />
            <Switch on={s.globalShortcutEnabled} onChange={(v) => void update({ globalShortcutEnabled: v })} label="启用全局快捷键" />
          </div>
        </div>
        <div className="setting-row">
          <div>主题</div>
          <select className="select" style={{ width: 120 }} value={s.theme} onChange={(e) => void update({ theme: e.target.value as ThemeMode })}>
            <option value="light">浅色</option>
            <option value="dark">深色</option>
            <option value="system">跟随系统</option>
          </select>
        </div>
      </div>

      <div className="section-title">备份与手机同步</div>
      <div className="panel">
        <div className="field">
          <label>备份密码（导出与恢复加密备份时使用）</label>
          <input className="input" type="password" value={backupPw} onChange={(e) => setBackupPw(e.target.value)} placeholder="设置或输入备份密码" />
        </div>
        <div className="row wrap">
          <button
            className="btn small"
            disabled={!backupPw}
            onClick={async () => {
              const r = await window.deskAuth.exportBackup(backupPw);
              if (!r.ok) toast(r.error, 'err');
              else if (r.data) toast('已导出加密备份');
            }}
          >
            <Download size={14} /> 导出加密备份
          </button>
          <button
            className="btn small"
            disabled={!backupPw}
            onClick={async () => {
              const r = await window.deskAuth.importBackup(backupPw);
              if (!r.ok) toast(r.error, 'err');
              else if (r.data) {
                toast(`已恢复 ${r.data.added} 个账号` + (r.data.skipped ? `，跳过 ${r.data.skipped} 个重复项` : ''));
                onChanged();
              }
            }}
          >
            <Upload size={14} /> 恢复备份
          </button>
        </div>
        <button
          className="btn small"
          onClick={async () => {
            const r = await window.deskAuth.exportMigrationQrs();
            if (!r.ok) return toast(r.error, 'err');
            if (r.data.length === 0) return toast('还没有账号可导出', 'err');
            setQrs(r.data);
            setQrIdx(0);
          }}
        >
          <Smartphone size={14} /> 导出为手机迁移二维码
        </button>
        {qrs && (
          <div className="qr-box">
            <img src={qrs[qrIdx]} alt={`迁移二维码 ${qrIdx + 1}`} />
            <div className="row">
              <button className="icon-btn" disabled={qrIdx === 0} onClick={() => setQrIdx(qrIdx - 1)} aria-label="上一个">
                <ChevronLeft size={16} />
              </button>
              <span>
                第 {qrIdx + 1} / {qrs.length} 个
              </span>
              <button className="icon-btn" disabled={qrIdx === qrs.length - 1} onClick={() => setQrIdx(qrIdx + 1)} aria-label="下一个">
                <ChevronRight size={16} />
              </button>
            </div>
            <div className="hint">手机 Google Authenticator → 转移账号 → 导入账号，依次扫描。二维码包含全部密钥，用完请隐藏。</div>
            <button className="btn small" onClick={() => setQrs(null)}>
              隐藏二维码
            </button>
          </div>
        )}
      </div>

      <div className="section-title">关于与支持</div>
      <div className="panel">
        <div className="row">
          <ShieldCheck size={20} style={{ color: 'var(--primary)' }} />
          <div className="grow">
            <b>DeskAuth v{typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.1.0'}</b>
            <div className="hint">免费、本地优先的开源 Windows 桌面 2FA 验证器（MIT 协议）· 与 Google LLC 无隶属关系</div>
          </div>
        </div>
        <div className="row wrap">
          <button className="btn small" onClick={() => void window.deskAuth.openExternalUrl(ABOUT_LINKS.homepage)}>
            <ExternalLink size={14} /> 产品官网
          </button>
          <button className="btn small" onClick={() => void window.deskAuth.openExternalUrl(ABOUT_LINKS.releases)}>
            <Download size={14} /> 检查更新
          </button>
          <button className="btn small" onClick={() => void window.deskAuth.openExternalUrl(ABOUT_LINKS.repo)}>
            <ExternalLink size={14} /> GitHub 源码
          </button>
          <button className="btn small" onClick={() => void window.deskAuth.openExternalUrl(ABOUT_LINKS.privacy)}>
            隐私权政策
          </button>
          <button className="btn small" onClick={() => void window.deskAuth.openExternalUrl(ABOUT_LINKS.terms)}>
            服务条款
          </button>
        </div>
        <div className="setting-row">
          <div>
            <div>团队共享 2FA / 邮箱验证码分发与私有化部署</div>
            <div className="desc">由 KESTON（keston.dev）独立维护 · 如需多人权限隔离、操作审计日志或桌面端软件定制，欢迎了解团队方案</div>
          </div>
          <div className="row">
            <button className="btn small" onClick={() => void window.deskAuth.openExternalUrl(ABOUT_LINKS.support)}>
              <Heart size={14} /> 支持维护
            </button>
            <button className="btn primary small" onClick={() => void window.deskAuth.openExternalUrl(ABOUT_LINKS.team)}>
              <Users size={14} /> 团队与定制
            </button>
          </div>
        </div>
      </div>
      </div>
    </div>
  );
}
