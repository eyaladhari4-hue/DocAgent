import { runePath } from '../../lib/runes';

export function GrotAvatar({ speaking, listening, level, replyKey }: { speaking: boolean; listening: boolean; level: number; replyKey: number }) {
  const bars = Array.from({ length: 11 }, () => {
    const base = speaking ? 0.3 + Math.random() * 0.7 : listening ? Math.max(0.15, Math.min(1, level * 3)) * (0.35 + Math.random() * 0.65) : 0.08;
    return Math.max(0.08, base);
  });

  return (
    <div className="relative flex flex-col items-center">
      <svg viewBox="0 0 220 260" className="w-56 h-64 sm:w-64 sm:h-72" role="img" aria-label={`GROT ${speaking ? 'parle' : listening ? 'écoute' : 'attend'}`}>
        <defs>
          <radialGradient id="grotBody" cx="45%" cy="38%" r="65%">
            <stop offset="0%" stopColor="#5eead4" />
            <stop offset="55%" stopColor="#0f766e" />
            <stop offset="100%" stopColor="#042f2e" />
          </radialGradient>
          <radialGradient id="grotGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="rgba(45,212,191,0.55)" />
            <stop offset="100%" stopColor="rgba(45,212,191,0)" />
          </radialGradient>
          <linearGradient id="grotLeaf" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#86efac" />
            <stop offset="100%" stopColor="#15803d" />
          </linearGradient>
        </defs>
        <ellipse cx="110" cy="240" rx="58" ry="9" fill="rgba(0,0,0,0.45)" />
        <circle cx="110" cy="140" r="104" fill="url(#grotGlow)" />
        <g className="grot-body">
          <path d="M110 62 C108 44 112 32 110 20" stroke="#22c55e" strokeWidth="4" fill="none" strokeLinecap="round" />
          <path d="M110 34 C92 20 78 26 74 36 C88 42 100 40 110 34Z" fill="url(#grotLeaf)" />
          <path d="M110 28 C126 12 142 16 148 26 C134 34 120 34 110 28Z" fill="url(#grotLeaf)" />
          <circle className="grot-bud" cx="110" cy="18" r="5" fill="#bbf7d0" />
          <circle className="grot-bud" cx="76" cy="36" r="3.5" fill="#a7f3d0" style={{ animationDelay: '0.8s' }} />
          <circle className="grot-bud" cx="147" cy="25" r="3.5" fill="#a7f3d0" style={{ animationDelay: '1.6s' }} />

          <path d="M52 150 C30 146 22 160 26 172 C40 172 50 164 56 156Z" fill="url(#grotLeaf)" stroke="#14532d" strokeWidth="1.5" />
          <g key={replyKey} className="grot-hand-wave">
            <path d="M168 150 C192 132 204 140 204 154 C190 160 178 160 166 158Z" fill="url(#grotLeaf)" stroke="#14532d" strokeWidth="1.5" />
          </g>

          <path d="M110 58 C160 58 176 112 172 150 C168 196 140 222 110 222 C80 222 52 196 48 150 C44 112 60 58 110 58Z" fill="url(#grotBody)" stroke="#2dd4bf" strokeWidth="2" />
          <path d="M80 80 C92 70 104 68 116 70" stroke="rgba(255,255,255,0.45)" strokeWidth="4" fill="none" strokeLinecap="round" />

          <rect x="68" y="104" width="84" height="38" rx="19" fill="#022c22" stroke="#5eead4" strokeWidth="1.5" />
          <rect className="grot-eye" x="84" y="112" width="16" height="22" rx="8" fill="#67e8f9" />
          <rect className="grot-eye" x="120" y="112" width="16" height="22" rx="8" fill="#67e8f9" />
          <circle cx="94" cy="117" r="3" fill="#ffffff" />
          <circle cx="130" cy="117" r="3" fill="#ffffff" />

          <ellipse className={`grot-mouth ${speaking ? 'is-talking' : ''}`} cx="110" cy="162" rx="12" ry="7" fill="#022c22" stroke="#5eead4" strokeWidth="1.2" />

          <g fill="none" stroke="#99f6e4" strokeWidth="1.6" strokeLinecap="round" style={{ filter: 'drop-shadow(0 0 3px #2dd4bf)' }}>
            <path className="grot-rune" d={runePath(11, 14)} transform="translate(70 180)" />
            <path className="grot-rune" d={runePath(3, 14)} transform="translate(105 192)" style={{ animationDelay: '1s' }} />
            <path className="grot-rune" d={runePath(12, 14)} transform="translate(140 180)" style={{ animationDelay: '2s' }} />
          </g>
        </g>
      </svg>

      <div className="flex items-end gap-1 h-10 mt-1" aria-hidden="true">
        {bars.map((h, i) => (
          <span key={i} className={`w-1.5 rounded-full transition-all duration-150 ${speaking ? 'bg-emerald-300' : listening ? 'bg-cyan-300' : 'bg-slate-600'}`} style={{ height: `${Math.round(h * 40)}px` }} />
        ))}
      </div>
    </div>
  );
}
