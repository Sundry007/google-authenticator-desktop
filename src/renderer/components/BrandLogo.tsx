import { useId } from 'react';

interface Props {
  /** 图标边长（像素），默认 28 */
  size?: number;
  className?: string;
}

/**
 * DeskAuth「脉冲之盾」矢量品牌徽标组件
 * 与桌面端 assets/logo.svg 及应用图标保持严格视觉统一，使用独立 defs ID 避免多实例冲突
 */
export function BrandLogo({ size = 28, className }: Props) {
  const uid = useId().replace(/:/g, '');
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 256 256"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${uid}-bg`} x1="24" y1="16" x2="232" y2="244" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3582FF" />
          <stop offset="52%" stopColor="#0B57D0" />
          <stop offset="100%" stopColor="#072D73" />
        </linearGradient>
        <radialGradient id={`${uid}-glow`} cx="30%" cy="18%" r="65%">
          <stop offset="0%" stopColor="#A8D1FF" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#0B57D0" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${uid}-rim`} x1="20" y1="12" x2="236" y2="244" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.48" />
          <stop offset="50%" stopColor="#FFFFFF" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#7AB3FF" stopOpacity="0.22" />
        </linearGradient>
        <linearGradient id={`${uid}-shield`} x1="128" y1="43" x2="128" y2="213" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#E4EEFF" />
        </linearGradient>
        <linearGradient id={`${uid}-arc`} x1="92" y1="86" x2="164" y2="160" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0B57D0" />
          <stop offset="65%" stopColor="#1A73E8" />
          <stop offset="100%" stopColor="#00ACC1" />
        </linearGradient>
        <filter id={`${uid}-shadow`} x="-15%" y="-10%" width="130%" height="135%">
          <feDropShadow dx="0" dy="8" stdDeviation="8" floodColor="#041942" floodOpacity="0.34" />
        </filter>
        <clipPath id={`${uid}-clip`}>
          <path d="M128 43 C153 43 176 51 189 58 C195 61 198 67 198 74 V119 C198 164 166 196 134 211 C130 213 126 213 122 211 C90 196 58 164 58 119 V74 C58 67 61 61 67 58 C80 51 103 43 128 43 Z" />
        </clipPath>
      </defs>
      <rect x="8" y="8" width="240" height="240" rx="56" fill={`url(#${uid}-bg)`} />
      <rect x="8" y="8" width="240" height="240" rx="56" fill={`url(#${uid}-glow)`} />
      <rect x="9.5" y="9.5" width="237" height="237" rx="54.5" stroke={`url(#${uid}-rim)`} strokeWidth="3" />
      <g filter={`url(#${uid}-shadow)`}>
        <path
          d="M128 43 C153 43 176 51 189 58 C195 61 198 67 198 74 V119 C198 164 166 196 134 211 C130 213 126 213 122 211 C90 196 58 164 58 119 V74 C58 67 61 61 67 58 C80 51 103 43 128 43 Z"
          fill={`url(#${uid}-shield)`}
        />
        <rect x="128" y="40" width="80" height="180" fill="#0B57D0" fillOpacity="0.055" clipPath={`url(#${uid}-clip)`} />
      </g>
      <circle cx="128" cy="123" r="37" stroke="#D3E3FD" strokeWidth="11" />
      <circle
        cx="128"
        cy="123"
        r="37"
        stroke={`url(#${uid}-arc)`}
        strokeWidth="11"
        strokeLinecap="round"
        strokeDasharray="162 240"
        transform="rotate(-90 128 123)"
      />
      <circle cx="96" cy="104" r="6.5" fill="#F59E0B" />
      <path d="M113 123 L123.5 133.5 L145 111" stroke="#0B57D0" strokeWidth="10.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
