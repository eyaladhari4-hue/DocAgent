import { forwardRef, useCallback, useImperativeHandle, useRef, type CSSProperties, type ReactNode } from 'react';
import { MjolnirSvg } from './MjolnirSvg';

export interface StrikeHandle {
  strike: () => Promise<void>;
  rect: () => DOMRect | null;
}

interface Props {
  id: string;
  onClick: () => void;
  children: ReactNode;
  className?: string;
  size?: 'nav' | 'hero';
  disabled?: boolean;
  title?: string;
  shockwave?: boolean;
  style?: CSSProperties;
  ariaCurrent?: boolean;
}

const CRACKS = (
  <svg className="strike-cracks" viewBox="0 0 300 60" preserveAspectRatio="none" aria-hidden="true">
    <g stroke="#FFFFFF" strokeWidth="1.8" fill="none" strokeLinecap="round" style={{ filter: 'drop-shadow(0 0 3px #00F0FF)' }}>
      <path d="M150 30 L132 18 L118 22 L101 8" />
      <path d="M150 30 L171 14 L186 19 L204 4" />
      <path d="M150 30 L138 44 L121 41 L104 56" />
      <path d="M150 30 L166 47 L183 43 L201 58" />
      <path d="M150 30 L118 31 L90 26 L66 33" />
      <path d="M150 30 L182 29 L214 35 L238 28" />
    </g>
    <g stroke="#0F172A" strokeWidth="0.8" fill="none" opacity="0.6">
      <path d="M132 18 L126 9M171 14 L176 6M138 44 L131 52M166 47 L172 55M90 26 L84 17M214 35 L221 44" />
    </g>
    <circle cx="150" cy="30" r="6" fill="#ffffff" opacity="0.9" />
  </svg>
);

const ARCS = (
  <svg className="strike-arcs" viewBox="0 0 300 60" preserveAspectRatio="none" aria-hidden="true">
    <g stroke="#00F0FF" strokeWidth="3" fill="none" strokeLinejoin="round" style={{ filter: 'drop-shadow(0 0 6px #00F0FF) drop-shadow(0 0 12px #2563EB)' }}>
      <path d="M10 30 L40 22 L58 34 L86 18 L112 30 L150 26" />
      <path d="M290 30 L262 38 L240 24 L214 40 L188 28 L150 34" />
      <path d="M60 4 L74 20 L66 32 L80 56" />
      <path d="M236 6 L226 22 L238 34 L224 56" />
      <path d="M120 2 L132 18 L124 30 L140 44 L132 58" />
      <path d="M176 2 L168 16 L180 28 L166 44 L174 58" />
    </g>
    <g stroke="#FFFFFF" strokeWidth="1.2" fill="none">
      <path d="M10 30 L40 22 L58 34 L86 18 L112 30 L150 26" />
      <path d="M290 30 L262 38 L240 24 L214 40 L188 28 L150 34" />
    </g>
  </svg>
);

export const StrikeButton = forwardRef<StrikeHandle, Props>(function StrikeButton(
  { id, onClick, children, className = '', size = 'hero', disabled, title, shockwave = true, style, ariaCurrent },
  ref,
) {
  const hammerRef = useRef<HTMLDivElement>(null);
  const shadowRef = useRef<HTMLDivElement>(null);
  const waveRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const sparksRef = useRef<HTMLSpanElement>(null);
  const timers = useRef<number[]>([]);
  const animClass = size === 'nav' ? 'hammer-nav-strike-anim' : 'hammer-strike-anim';

  const strike = useCallback(
    () =>
      new Promise<void>((resolve) => {
        timers.current.forEach(clearTimeout);
        timers.current = [];
        const hammer = hammerRef.current;
        const button = buttonRef.current;
        const wave = waveRef.current;
        const shadow = shadowRef.current;
        if (!hammer || !button) return resolve();
        const sparks = sparksRef.current;
        hammer.classList.remove('hidden', animClass);
        shadow?.classList.remove('is-striking');
        button.classList.remove('is-cracked', 'is-lightning', 'is-flash');
        sparks?.classList.remove('is-bursting');
        wave?.classList.add('hidden');
        wave?.classList.remove('animate-shockwave');
        void hammer.offsetWidth;
        hammer.classList.add(animClass);
        shadow?.classList.add('is-striking');
        timers.current.push(
          window.setTimeout(() => {
            button.classList.add('is-cracked', 'is-lightning', 'is-flash');
            sparks?.classList.add('is-bursting');
            if (wave && shockwave) {
              wave.classList.remove('hidden');
              void wave.offsetWidth;
              wave.classList.add('animate-shockwave');
            }
            resolve();
          }, 400),
          window.setTimeout(() => {
            hammer.classList.add('hidden');
            hammer.classList.remove(animClass);
          }, 680),
          window.setTimeout(() => {
            button.classList.remove('is-cracked', 'is-lightning', 'is-flash');
            sparks?.classList.remove('is-bursting');
            wave?.classList.add('hidden');
            wave?.classList.remove('animate-shockwave');
          }, 1500),
        );
      }),
    [shockwave, animClass],
  );

  useImperativeHandle(ref, () => ({ strike, rect: () => buttonRef.current?.getBoundingClientRect() ?? null }), [strike]);

  const hammerClass = size === 'nav' ? 'w-[66px] h-[88px]' : 'w-32 h-32 sm:w-36 sm:h-36';
  const hammerPos = size === 'nav' ? '-top-6 left-1/2 -ml-[33px]' : '-top-14 left-1/2 -translate-x-1/2';
  const sparkCount = size === 'nav' ? 10 : 14;

  return (
    <div className="relative inline-flex items-center justify-center">
      <div
        ref={waveRef}
        className={`hidden pointer-events-none absolute left-1/2 top-1/2 rounded-full border-cyan-300 shadow-[0_0_65px_#00F0FF] z-30 ${size === 'nav' ? 'w-14 h-14' : 'w-28 h-28'}`}
      />
      <span ref={sparksRef} className="strike-sparks" aria-hidden="true">
        {Array.from({ length: sparkCount }, (_, i) => (
          <i key={i} style={{ '--a': `${(i / sparkCount) * 360 + (i % 2) * 12}deg`, '--d': `${(size === 'nav' ? 30 : 60) + (i % 3) * 10}px` } as CSSProperties} />
        ))}
      </span>
      <div ref={hammerRef} className={`hidden pointer-events-none absolute ${hammerPos} z-40 drop-shadow-[0_0_10px_rgba(255,255,255,0.8)] drop-shadow-[0_8px_22px_rgba(0,240,255,1)]`}>
        <MjolnirSvg className={hammerClass} />
      </div>
      <button ref={buttonRef} id={id} type="button" onClick={onClick} disabled={disabled} title={title} className={`relative ${className}`} style={style} aria-current={ariaCurrent ? 'page' : undefined}>
        <span className="strike-fx-layer">
          {CRACKS}
          {ARCS}
        </span>
        <span className="relative z-[4] inline-flex items-center justify-center gap-2.5">{children}</span>
        <div ref={shadowRef} className="hammer-contact-shadow" />
      </button>
    </div>
  );
});
