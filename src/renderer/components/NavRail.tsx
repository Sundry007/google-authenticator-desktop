import { Mail, Settings, ShieldCheck } from 'lucide-react';

export type TabId = 'authenticator' | 'mail' | 'settings';

interface Props {
  active: TabId;
  onChange: (tab: TabId) => void;
  /** 收件箱中含验证码/二维码的邮件数 */
  mailHighlights: number;
}

/** Material 3 导航栏：宽窗为左侧 Rail，窄窗自动变为底部栏 */
export function NavRail({ active, onChange, mailHighlights }: Props) {
  const item = (id: TabId, label: string, icon: JSX.Element, badge = 0) => (
    <button
      key={id}
      type="button"
      className={'nav-item' + (active === id ? ' active' : '')}
      onClick={() => onChange(id)}
      aria-label={label}
      aria-current={active === id ? 'page' : undefined}
    >
      <span className="nav-ind" aria-hidden="true">
        {icon}
        {badge > 0 && <span className="nav-badge">{badge > 99 ? '99+' : badge}</span>}
      </span>
      <span>{label}</span>
    </button>
  );
  return (
    <nav className="navrail" aria-label="主导航">
      {item('authenticator', '验证器', <ShieldCheck size={22} />)}
      {item('mail', '收件箱', <Mail size={22} />, mailHighlights)}
      <span className="nav-spacer" />
      {item('settings', '设置', <Settings size={22} />)}
    </nav>
  );
}
