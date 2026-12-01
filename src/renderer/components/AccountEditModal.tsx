import { useState } from 'react';
import { Eye, QrCode, Trash2 } from 'lucide-react';
import type { AccountCodeView } from '../../shared/types';
import { PRESET_COLORS } from '../utils/format';
import { Modal } from './Modal';

interface Props {
  account: AccountCodeView;
  onClose: () => void;
  onSaved: () => void;
  onDelete: () => void;
  onError: (msg: string) => void;
}

/** 编辑账号信息，并可按需展示标准二维码（手机扫码同步） */
export function AccountEditModal({ account, onClose, onSaved, onDelete, onError }: Props) {
  const [issuer, setIssuer] = useState(account.issuer);
  const [name, setName] = useState(account.name);
  const [note, setNote] = useState(account.note);
  const [color, setColor] = useState(account.color);
  const [qr, setQr] = useState<string | null>(null);

  const save = async () => {
    const r = await window.deskAuth.updateAccount(account.id, { issuer, name, note, color });
    if (r.ok) onSaved();
    else onError(r.error);
  };

  const showQr = async () => {
    const r = await window.deskAuth.getAccountQr(account.id);
    if (r.ok) setQr(r.data.dataUrl);
    else onError(r.error);
  };

  return (
    <Modal
      title="编辑账号"
      onClose={onClose}
      narrow
      footer={
        <>
          <button className="btn danger" style={{ marginRight: 'auto' }} onClick={onDelete}>
            <Trash2 size={15} /> 删除
          </button>
          <button className="btn" onClick={onClose}>
            取消
          </button>
          <button className="btn primary" onClick={() => void save()}>
            保存
          </button>
        </>
      }
    >
      <div className="field">
        <label>服务商</label>
        <input className="input" value={issuer} onChange={(e) => setIssuer(e.target.value)} />
      </div>
      <div className="field">
        <label>账号</label>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label>备注</label>
        <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="可选" />
      </div>
      <div className="field">
        <label>徽章颜色</label>
        <div className="swatches">
          {PRESET_COLORS.map((c) => (
            <button key={c} className={'swatch' + (c === color ? ' sel' : '')} style={{ background: c }} onClick={() => setColor(c)} aria-label={c} />
          ))}
        </div>
      </div>
      <div className="panel">
        {qr ? (
          <div className="qr-box">
            <img src={qr} alt="账号二维码" />
            <div className="hint">用手机验证器扫描即可添加。此二维码包含密钥，请勿泄露。</div>
            <button className="btn small" onClick={() => setQr(null)}>
              隐藏
            </button>
          </div>
        ) : (
          <button className="btn" onClick={() => void showQr()}>
            <QrCode size={15} /> <Eye size={14} /> 显示二维码（含密钥）
          </button>
        )}
      </div>
    </Modal>
  );
}
