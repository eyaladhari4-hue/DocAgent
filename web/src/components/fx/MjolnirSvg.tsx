import { useId } from 'react';

export function MjolnirSvg({ className = 'w-32 h-32 sm:w-36 sm:h-36' }: { className?: string }) {
  const uid = useId().replace(/:/g, '');
  const metal = `uruMetal-${uid}`;
  const bevel = `uruBevel-${uid}`;
  const leather = `leatherGrip-${uid}`;
  const glow = `veinGlow-${uid}`;
  return (
    <svg className={className} viewBox="0 0 140 140" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={metal} x1="25" y1="20" x2="115" y2="75" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E2E8F0" />
          <stop offset="35%" stopColor="#94A3B8" />
          <stop offset="70%" stopColor="#475569" />
          <stop offset="100%" stopColor="#1E293B" />
        </linearGradient>
        <linearGradient id={bevel} x1="25" y1="20" x2="115" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F8FAFC" />
          <stop offset="50%" stopColor="#CBD5E1" />
          <stop offset="100%" stopColor="#64748B" />
        </linearGradient>
        <linearGradient id={leather} x1="63" y1="68" x2="77" y2="68" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#451A03" />
          <stop offset="50%" stopColor="#92400E" />
          <stop offset="100%" stopColor="#451A03" />
        </linearGradient>
        <filter id={glow} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="1.4" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      <path d="M70 118 C60 128, 80 134, 70 122" stroke="#78350F" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M70 120 C63 127, 77 131, 70 123" stroke="#B45309" strokeWidth="1" strokeLinecap="round" opacity="0.7" />

      <rect x="64" y="66" width="12" height="50" rx="3" fill={`url(#${leather})`} stroke="#B45309" strokeWidth="1.5" />
      <path d="M64 74L76 79M64 83L76 88M64 92L76 97M64 101L76 106" stroke="#451A03" strokeWidth="2" />
      <path d="M66 72l2 2M70 76l2 2M66 81l2 2M70 85l2 2M66 90l2 2M70 94l2 2M66 99l2 2M70 103l2 2M66 108l2 2" stroke="#FCD34D" strokeWidth="0.7" opacity="0.55" />
      <rect x="62" y="113" width="16" height="6" rx="2" fill="#94A3B8" stroke="#334155" strokeWidth="1.2" />

      <polygon points="32,22 108,22 116,30 116,60 108,68 32,68 24,60 24,30" fill={`url(#${metal})`} stroke="#00F0FF" strokeWidth="2" />
      <polygon points="32,22 108,22 114,28 26,28" fill={`url(#${bevel})`} opacity="0.85" />
      <polygon points="26,62 114,62 108,68 32,68" fill="#0F172A" opacity="0.45" />
      <path d="M30 40h8M30 48h6M104 38h8M106 52h6" stroke="#E2E8F0" strokeWidth="0.6" opacity="0.4" />
      <rect x="34" y="31" width="72" height="28" rx="3" fill="#1E293B" fillOpacity="0.55" stroke="#38BDF8" strokeWidth="1.2" />

      <g filter={`url(#${glow})`} stroke="#E0FFFF" strokeWidth="0.9" strokeLinecap="round" opacity="0.9">
        <path d="M28 34l5 4-3 5 6 4" />
        <path d="M112 34l-5 4 3 5-6 4" />
        <path d="M54 62l4-3 3 3 5-4" />
        <path d="M78 62l4-3 3 3 5-4" />
      </g>

      <g filter={`url(#${glow})`}>
        <path d="M70 38 A8 8 0 0 1 76.93 50 A8 8 0 0 1 70 38 Z M76.93 50 A8 8 0 0 1 63.07 50 A8 8 0 0 1 76.93 50 Z M63.07 50 A8 8 0 0 1 70 38 A8 8 0 0 1 63.07 50 Z" stroke="#00F0FF" strokeWidth="1.8" fill="none" strokeLinejoin="round" />
        <circle cx="70" cy="46" r="9.5" stroke="#7DD3FC" strokeWidth="1.2" fill="none" />
        <path d="M42 36v18M42 42l5-5M42 47l5 5M98 36v18M98 42l-5-5M98 47l-5 5" stroke="#00F0FF" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M52 37l4 8-4 8M88 37l-4 8 4 8" stroke="#7DD3FC" strokeWidth="1.2" strokeLinecap="round" />
      </g>
    </svg>
  );
}
