interface Props {
  /** 剩余毫秒 */
  remainingMs: number;
  /** 周期毫秒 */
  periodMs: number;
  size?: number;
}

/** SVG 圆环倒计时：>10s 主题蓝，5~10s 琥珀，≤5s 珊瑚红 */
export function CountdownRing({ remainingMs, periodMs, size = 36 }: Props) {
  const stroke = 3.2;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const ratio = Math.max(0, Math.min(1, remainingMs / periodMs));
  const sec = remainingMs / 1000;
  const color = sec <= 5 ? 'var(--danger)' : sec <= 10 ? 'var(--warning)' : 'var(--accent)';
  const textColor = sec <= 5 ? 'var(--danger)' : sec <= 10 ? 'var(--warning)' : 'var(--text-secondary)';
  return (
    <svg className={'ring' + (sec <= 5 ? ' pulse' : '')} width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`剩余 ${Math.ceil(sec)} 秒`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--border-subtle)" strokeWidth={stroke} />
      <circle
        className="ring-progress"
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={color}
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - ratio)}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text
        className="ring-sec"
        x="50%"
        y="50%"
        dy="0.35em"
        textAnchor="middle"
        fontSize={size * 0.34}
        fill={textColor}
        fontFamily="'Cascadia Mono', Consolas, monospace"
      >
        {Math.ceil(sec)}
      </text>
    </svg>
  );
}
