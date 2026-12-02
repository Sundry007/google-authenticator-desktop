import { AlertCircle, Check } from 'lucide-react';

export interface ToastState {
  id: number;
  message: string;
  kind: 'ok' | 'err';
}

/** 底部提示条 */
export function Toast({ toast }: { toast: ToastState | null }) {
  if (!toast) return null;
  return (
    <div className={'toast ' + toast.kind} key={toast.id} role="status" aria-live="polite">
      {toast.kind === 'ok' ? <Check size={16} aria-hidden="true" /> : <AlertCircle size={16} aria-hidden="true" />}
      <span>{toast.message}</span>
    </div>
  );
}
