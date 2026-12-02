import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, ClipboardPaste, FileText, ImageUp, Monitor, ScanLine } from 'lucide-react';
import type { ImportCandidate } from '../../shared/types';
import { badgeText, brandColor } from '../../shared/brandColors';
import { readQrFromBlob, readQrFromDataUrl } from '../utils/imageQrReader';
import { formatCode } from '../utils/format';
import { CameraScanner } from './CameraScanner';
import { Modal } from './Modal';

type Tab = 'camera' | 'image' | 'screen' | 'manual';

interface Props {
  onClose: () => void;
  /** 默认打开的标签 */
  initialTab?: Tab;
  /** 预先带入的 otpauth / 迁移链接（如来自收件箱的二维码），挂载后自动解析 */
  initialText?: string;
  /** 导入或添加完成 */
  onDone: (message: string) => void;
}

/** 导入 / 添加账号：图片二维码、屏幕扫码、链接与手动录入 */
export function ImportModal({ onClose, onDone, initialTab = 'camera', initialText }: Props) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const rawRef = useRef<string[]>([]);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const [candidates, setCandidates] = useState<ImportCandidate[]>([]);
  // 用户主动取消勾选的账号身份键（重新解析后 tempId 会变，故按身份键记录）
  const [deselected, setDeselected] = useState<Set<string>>(new Set());
  const [messages, setMessages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  /** 追加原始文本并重新解析全部候选项（相同账号自动去重）。串行执行，避免摄像头连续识别时互相覆盖 */
  const addTexts = useCallback((texts: string[], notes: string[] = []): Promise<void> => {
    const run = async () => {
      const msgs = [...notes];
      // 先单独解析新文本：若没有任何有效账号，只提示错误，不污染已识别的结果
      if (texts.length > 0) {
        const probe = await window.deskAuth.parseImportText(texts.join('\n'));
        if (!probe.ok || probe.data.candidates.length === 0) {
          msgs.push(...(probe.ok ? probe.data.errors : [probe.error]));
          setMessages(msgs);
          return;
        }
      }
      const all = [...rawRef.current, ...texts];
      let cands: ImportCandidate[] = [];
      if (all.length > 0) {
        const r = await window.deskAuth.parseImportText(all.join('\n'));
        if (r.ok) {
          cands = r.data.candidates;
          msgs.push(...r.data.errors);
        } else msgs.push(r.error);
      }
      rawRef.current = all;
      setCandidates(cands);
      setMessages(msgs);
    };
    const next = queueRef.current.then(run, run);
    queueRef.current = next.catch(() => undefined);
    return next;
  }, []);
  /** 处理一批图片（File/Blob 或 DataURL） */
  const handleImages = useCallback(
    async (items: Array<Blob | string>, label: string) => {
      setBusy(true);
      try {
        const texts: string[] = [];
        let failed = 0;
        for (const it of items) {
          try {
            const text = typeof it === 'string' ? await readQrFromDataUrl(it) : await readQrFromBlob(it);
            if (text) texts.push(text);
            else failed++;
          } catch {
            failed++;
          }
        }
        const notes: string[] = [];
        if (texts.length === 0) notes.push(`未在${label}中识别到二维码，请确认二维码完整清晰`);
        else if (failed > 0) notes.push(`${failed} 张图片未识别到二维码`);
        const nonOtp = texts.filter((t) => !/^otpauth(-migration)?:\/\//i.test(t));
        if (nonOtp.length > 0) notes.push('识别到的二维码不是验证器格式，已忽略');
        await addTexts(
          texts.filter((t) => /^otpauth(-migration)?:\/\//i.test(t)),
          notes,
        );
      } finally {
        setBusy(false);
      }
    },
    [addTexts],
  );

  // 从收件箱带入的二维码链接：挂载时自动解析一次
  const initDone = useRef(false);
  useEffect(() => {
    if (initialText && !initDone.current) {
      initDone.current = true;
      void addTexts([initialText]);
    }
  }, [initialText, addTexts]);

  // 弹窗内 Ctrl+V 粘贴图片
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.items ?? [])
        .filter((i) => i.type.startsWith('image/'))
        .map((i) => i.getAsFile())
        .filter((f): f is File => !!f);
      if (files.length > 0) {
        e.preventDefault();
        void handleImages(files, '粘贴的图片');
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleImages]);

  const pasteFromClipboard = async () => {
    const r = await window.deskAuth.readClipboardImage();
    if (r.ok && r.data) await handleImages([r.data], '剪贴板图片');
    else setMessages(['剪贴板中没有图片。可先用 Win+Shift+S 截图后再点击此按钮']);
  };

  const captureScreen = async () => {
    setBusy(true);
    const r = await window.deskAuth.captureScreens();
    setBusy(false);
    if (!r.ok) return setMessages([r.error]);
    await handleImages(r.data, '屏幕');
  };

  // 批次进度：按 batchId 汇总已识别批次
  const batches = new Map<number, { size: number; idx: Set<number> }>();
  for (const c of candidates) {
    if (c.batchId === undefined) continue;
    const b = batches.get(c.batchId) ?? { size: c.batchSize ?? 1, idx: new Set<number>() };
    b.idx.add(c.batchIndex ?? 0);
    batches.set(c.batchId, b);
  }
  const batchNotes = [...batches.values()]
    .filter((b) => b.size > 1)
    .map((b) => (b.idx.size < b.size ? `迁移二维码共 ${b.size} 批，已识别 ${b.idx.size} 批，请继续添加剩余批次` : `迁移二维码共 ${b.size} 批，已全部识别`));

  const keyOf = (c: ImportCandidate) => `${c.secret}|${c.issuer}|${c.name}`;
  const selectable = candidates.filter((c) => !c.isDuplicate);
  const isChecked = (c: ImportCandidate) => !c.isDuplicate && !deselected.has(keyOf(c));
  const selectedCount = selectable.filter(isChecked).length;
  const allSelected = selectable.length > 0 && selectedCount === selectable.length;

  const doImport = async () => {
    const chosen = candidates.filter(isChecked);
    if (chosen.length === 0) return;
    setBusy(true);
    const r = await window.deskAuth.importAccounts(chosen);
    setBusy(false);
    if (!r.ok) return setMessages([r.error]);
    onDone(`已导入 ${r.data.added} 个账号` + (r.data.skipped ? `，跳过 ${r.data.skipped} 个重复项` : ''));
  };

  return (
    <Modal
      title="导入 / 添加账号"
      onClose={onClose}
      footer={
        candidates.length > 0 ? (
          <>
            <button className="btn" onClick={onClose}>
              取消
            </button>
            <button className="btn primary" disabled={busy || selectedCount === 0} onClick={() => void doImport()}>
              导入所选（{selectedCount}）
            </button>
          </>
        ) : undefined
      }
    >
      <div className="tabs">
        <button className={tab === 'camera' ? 'active' : ''} onClick={() => setTab('camera')}>
          <Camera size={15} /> 摄像头
        </button>
        <button className={tab === 'image' ? 'active' : ''} onClick={() => setTab('image')}>
          <ImageUp size={15} /> 图片导入
        </button>
        <button className={tab === 'screen' ? 'active' : ''} onClick={() => setTab('screen')}>
          <ScanLine size={15} /> 屏幕扫码
        </button>
        <button className={tab === 'manual' ? 'active' : ''} onClick={() => setTab('manual')}>
          <FileText size={15} /> 链接 / 手动
        </button>
      </div>



      {(messages.length > 0 || batchNotes.length > 0) && (
        <div className="notice warn">
          {[...messages, ...batchNotes].map((m, i) => (
            <div key={i}>{m}</div>
          ))}
        </div>
      )}

      {candidates.length > 0 && (
        <>
          <div className="row">
            <span className="label grow">识别到 {candidates.length} 个账号</span>
            <button
              className="btn small"
              onClick={() => setDeselected(allSelected ? new Set(selectable.map(keyOf)) : new Set())}
            >
              {allSelected ? '取消全选' : '全选'}
            </button>
          </div>
          <div className="cand-list">
            {candidates.map((c) => (
              <label key={c.tempId} className={'cand' + (c.isDuplicate ? ' dup' : '')}>
                <input
                  type="checkbox"
                  checked={isChecked(c)}
                  disabled={c.isDuplicate}
                  onChange={(e) => {
                    const next = new Set(deselected);
                    if (e.target.checked) next.delete(keyOf(c));
                    else next.add(keyOf(c));
                    setDeselected(next);
                  }}
                />
                <div className="badge" style={{ background: brandColor(c.issuer, c.name), width: 30, height: 30, fontSize: 14, borderRadius: 9 }}>
                  {badgeText(c.issuer, c.name)}
                </div>
                <div className="info">
                  <div className="t1">{c.issuer || c.name}</div>
                  <div className="t2">{c.issuer ? c.name : ''}</div>
                </div>
                {c.isDuplicate ? <span className="tag">已存在，将跳过</span> : <span className="c">{c.type === 'totp' ? formatCode(c.currentCode) : 'HOTP'}</span>}
              </label>
            ))}
          </div>
        </>
      )}

      {tab === 'camera' && (
        <>
          <ol className="steps">
            <li>手机 Google Authenticator → 右上角头像 → 转移账号 → 导出账号</li>
            <li>把手机上的二维码对准摄像头，自动识别；账号多时有多个二维码，依次切换扫描即可</li>
          </ol>
          <div className="hint">导出不会删除手机上的账号，手机和电脑会同时显示一致的验证码。</div>
          <CameraScanner onDetected={(uri) => void addTexts([uri])} />
        </>
      )}

      {tab === 'image' && (
        <>
          <ol className="steps">
            <li>手机 Google Authenticator → 右上角头像 → 转移账号 → 导出账号</li>
            <li>用手机截屏（或拍照）显示的二维码，发送到电脑</li>
            <li>把图片拖到下方，或复制后按 Ctrl+V 粘贴；账号多时会有多个二维码，可依次添加</li>
          </ol>
          <div
            className={'dropzone' + (over ? ' over' : '')}
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('image/'));
              if (files.length) void handleImages(files, '图片');
            }}
          >
            <ImageUp size={28} />
            <div>{busy ? '正在识别…' : '拖入二维码图片（可多张），或点击选择'}</div>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              if (files.length) void handleImages(files, '图片');
            }}
          />
          <div className="row">
            <button className="btn grow" disabled={busy} onClick={() => void pasteFromClipboard()}>
              <ClipboardPaste size={15} /> 粘贴剪贴板图片
            </button>
          </div>
        </>
      )}

      {tab === 'screen' && (
        <>
          <div className="notice">
            先把二维码显示在屏幕上（网页、聊天窗口、手机投屏均可），点击下方按钮，程序会暂时隐藏自己并扫描所有显示器。
          </div>
          <button className="btn primary" disabled={busy} onClick={() => void captureScreen()}>
            <Monitor size={16} /> {busy ? '扫描中…' : '扫描屏幕上的二维码'}
          </button>
        </>
      )}

      {tab === 'manual' && <ManualTab busy={busy} onLinks={(t) => addTexts([t])} onAdded={onDone} />}
    </Modal>
  );
}

interface ManualProps {
  busy: boolean;
  onLinks: (text: string) => Promise<void>;
  onAdded: (message: string) => void;
}

/** 链接粘贴与手动表单（带实时验证码预览） */
function ManualTab({ busy, onLinks, onAdded }: ManualProps) {
  const [text, setText] = useState('');
  const [issuer, setIssuer] = useState('');
  const [name, setName] = useState('');
  const [secret, setSecret] = useState('');
  const [algorithm, setAlgorithm] = useState('SHA1');
  const [digits, setDigits] = useState('6');
  const [period, setPeriod] = useState('30');
  const [preview, setPreview] = useState<string>('');
  const [error, setError] = useState('');

  const buildUri = () =>
    `otpauth://totp/${encodeURIComponent(issuer ? `${issuer}:${name}` : name || 'account')}?secret=${encodeURIComponent(secret)}` +
    `&issuer=${encodeURIComponent(issuer)}&algorithm=${algorithm}&digits=${digits}&period=${period}`;

  // 密钥有效时，实时预览当前验证码
  useEffect(() => {
    if (!secret.trim()) {
      setPreview('');
      setError('');
      return;
    }
    const t = setTimeout(async () => {
      const r = await window.deskAuth.parseImportText(buildUri());
      if (r.ok && r.data.candidates[0]) {
        setPreview(formatCode(r.data.candidates[0].currentCode));
        setError('');
      } else {
        setPreview('');
        setError(r.ok ? r.data.errors[0] ?? '密钥无效' : r.error);
      }
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secret, algorithm, digits, period, issuer, name]);

  const add = async () => {
    const r = await window.deskAuth.addAccount({
      issuer,
      name,
      secret,
      algorithm: algorithm as 'SHA1',
      digits: Number(digits) === 8 ? 8 : 6,
      period: Math.max(1, Number(period) || 30),
    });
    if (r.ok) onAdded(`已添加 ${issuer || name}`);
    else setError(r.error);
  };

  return (
    <>
      <div className="field">
        <label>粘贴 otpauth:// 或 otpauth-migration:// 链接（可多行）</label>
        <textarea className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="otpauth://totp/GitHub:me?secret=...&#10;otpauth-migration://offline?data=..." />
        <div className="row">
          <button
            className="btn small"
            disabled={busy || !text.trim()}
            onClick={async () => {
              await onLinks(text);
              setText('');
            }}
          >
            解析链接
          </button>
        </div>
      </div>
      <div className="section-title">手动录入密钥</div>
      <div className="panel">
        <div className="row">
          <div className="field grow">
            <label>服务商</label>
            <input className="input" value={issuer} onChange={(e) => setIssuer(e.target.value)} placeholder="如 GitHub" />
          </div>
          <div className="field grow">
            <label>账号</label>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="如 me@example.com" />
          </div>
        </div>
        <div className="field">
          <label>密钥（Base32，空格与大小写均可）</label>
          <input className="input" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="JBSW Y3DP EHPK 3PXP" spellCheck={false} />
        </div>
        <div className="row">
          <select className="select" value={algorithm} onChange={(e) => setAlgorithm(e.target.value)} title="算法">
            <option>SHA1</option>
            <option>SHA256</option>
            <option>SHA512</option>
          </select>
          <select className="select" value={digits} onChange={(e) => setDigits(e.target.value)} title="位数">
            <option value="6">6 位</option>
            <option value="8">8 位</option>
          </select>
          <input className="input" type="number" min={1} value={period} onChange={(e) => setPeriod(e.target.value)} title="周期（秒）" style={{ maxWidth: 90 }} />
          <span className="hint">秒</span>
        </div>
        {error && <div className="error-text">{error}</div>}
        <div className="row">
          <div className="grow">
            {preview && (
              <span>
                当前验证码：<b style={{ fontFamily: 'Consolas, monospace', color: 'var(--accent)' }}>{preview}</b>
              </span>
            )}
          </div>
          <button className="btn primary" disabled={busy || !preview || (!issuer && !name)} onClick={() => void add()}>
            添加
          </button>
        </div>
      </div>
    </>
  );
}

