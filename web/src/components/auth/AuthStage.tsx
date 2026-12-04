import { ShieldCheck, Zap } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useAnimationFrame } from '../../lib/hooks';
import { useReducedMotion } from '../../lib/a11y/settings';
import { OCTA_FACES } from '../../views/home/HoloStack';

export type StagePhase = 'idle' | 'loading' | 'error' | 'success' | 'closing';
export type CrystalState = 'idle' | 'scanning' | 'waiting';

interface Props {
  phase: StagePhase;
  errorKey?: number;
  replayKey?: string;
  eyebrow: string;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  aside?: 'stack' | 'orbit';
  crystal?: CrystalState;
  granted?: string;
}

function Crystal({ state, className = '' }: { state: CrystalState; className?: string }) {
  return (
    <div className={`crystal-anchor ${state === 'scanning' ? 'auth-crystal-scanning' : state === 'waiting' ? 'auth-crystal-waiting' : ''} ${className}`} aria-hidden="true">
      <div className="octahedron">
        <div className="octa-glow" />
        {OCTA_FACES.map((f, i) => (
          <div key={i} className="octa-face" style={{ top: f.top, clipPath: f.clip, transformOrigin: f.origin, transform: f.transform, filter: `brightness(${f.shade + 0.35})` }} />
        ))}
      </div>
    </div>
  );
}

function SheetLines({ widths }: { widths: string[] }) {
  return (
    <div className="space-y-2.5 my-auto opacity-75">
      {widths.map((w, i) => (
        <div key={i} className="h-2 bg-white/15 rounded" style={{ width: w }} />
      ))}
    </div>
  );
}

function DecorativeStack({ phase, crystal }: { phase: StagePhase; crystal: CrystalState }) {
  const viewport = useRef<HTMLDivElement>(null);
  const stack = useRef<HTMLDivElement>(null);
  const tilt = useRef({ x: 0, y: 0, tx: 0, ty: 0 });
  const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;

  useAnimationFrame(() => {
    const t = tilt.current;
    t.x += (t.tx - t.x) * 0.08;
    t.y += (t.ty - t.y) * 0.08;
    if (stack.current) stack.current.style.transform = `rotateX(${16 - t.y * 7}deg) rotateY(${-20 + t.x * 10}deg) rotateZ(3deg)`;
  }, !coarse);

  const aligned = phase === 'success';
  const folded = phase === 'closing';
  return (
    <div
      ref={viewport}
      onMouseMove={(e) => {
        if (coarse) return;
        const rect = viewport.current?.getBoundingClientRect();
        if (!rect) return;
        tilt.current.tx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
        tilt.current.ty = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
      }}
      className="auth-stack-scene relative w-full h-[520px] flex items-center justify-center"
      style={{ '--scan-duration': '4.2s', '--scan-intensity': 1 } as CSSProperties}
      aria-hidden="true"
    >
      <div className="absolute -bottom-2 w-72 h-20 rounded-full blur-2xl opacity-40" style={{ background: 'var(--scan-color)', transform: 'rotateX(75deg)' }} />
      <div ref={stack} className={`stack-3d auth-stack relative w-[280px] h-[400px] ${aligned ? 'auth-aligned' : ''} ${folded ? 'auth-folded' : ''}`}>
        <div className="doc-sheet sheet-4 absolute inset-0 rounded-2xl p-5 flex flex-col justify-between">
          <span className="font-tech text-[10px] font-bold tracking-widest text-slate-300/70 uppercase">Feuille #04 • Archives</span>
          <SheetLines widths={['70%', '55%']} />
        </div>
        <div className="doc-sheet sheet-3 absolute inset-0 rounded-2xl p-5 flex flex-col justify-between">
          <span className="font-tech text-[10px] font-bold tracking-widest text-purple-300/80 uppercase">Feuille #03 • Espaces</span>
          <SheetLines widths={['100%', '82%', '60%']} />
        </div>
        <div className="doc-sheet sheet-2 absolute inset-0 rounded-2xl p-5 flex flex-col justify-between">
          <span className="font-tech text-[10px] font-bold tracking-widest text-amber-300/85 uppercase">Feuille #02 • Analyses</span>
          <SheetLines widths={['75%', '90%', '50%']} />
        </div>
        <div className="doc-sheet sheet-1 absolute inset-0 rounded-2xl p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between border-b border-white/15 pb-2">
            <span className="font-tech text-[10px] font-bold tracking-widest text-cyan-300 uppercase">Feuille #01 • Identité</span>
            <ShieldCheck className="w-3.5 h-3.5 text-cyan-300" />
          </div>
          <SheetLines widths={['100%', '88%', '94%', '64%']} />
          <div className="h-10 rounded-xl border border-cyan-400/30 bg-cyan-500/5" />
          {phase !== 'closing' && (
            <div className="auth-laser">
              <div className="scanner-beam">
                <div className="scanner-trail" />
              </div>
            </div>
          )}
        </div>
        <span className="corner-bracket tl" />
        <span className="corner-bracket tr" />
        <span className="corner-bracket bl" />
        <span className="corner-bracket br" />
        <Crystal state={crystal} className="-right-6 -top-14" />
        <div className="floating-hud flex items-center gap-2 absolute -left-12 bottom-16 px-3 py-1.5 rounded-xl bg-[#0B1121]/85 backdrop-blur-md border border-cyan-400/40 shadow-[0_10px_25px_rgba(0,0,0,0.6)] z-40">
          <ShieldCheck className="w-4 h-4 text-cyan-300" />
          <span className="font-tech font-bold text-[11px] uppercase tracking-widest text-cyan-100">Accès sécurisé</span>
        </div>
      </div>
    </div>
  );
}

function Orbit() {
  return (
    <div className="auth-stack-scene relative w-full h-[420px] flex items-center justify-center" aria-hidden="true">
      <div className="auth-orbit">
        {Array.from({ length: 7 }, (_, i) => (
          <span key={i} className="auth-orbit-sheet" style={{ '--auth-i': i } as CSSProperties} />
        ))}
        <Crystal state="scanning" className="left-[108px] top-[92px]" />
      </div>
    </div>
  );
}

export function AuthStage({ phase, errorKey = 0, replayKey = '', eyebrow, title, children, footer, aside = 'stack', crystal, granted = 'Accès autorisé' }: Props) {
  const card = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLElement>(null);
  const reduced = useReducedMotion();
  const [paused, setPaused] = useState(false);
  const crystalState: CrystalState = crystal ?? (phase === 'loading' ? 'scanning' : 'idle');

  useEffect(() => {
    const el = card.current;
    if (!el) return;
    el.classList.remove('auth-unfolding', 'auth-folding');
    void el.offsetWidth;
    el.classList.add('auth-unfolding');
    const done = window.setTimeout(() => el.classList.remove('auth-unfolding'), 1000);
    return () => window.clearTimeout(done);
  }, [replayKey]);

  useEffect(() => {
    const el = card.current;
    if (!el || errorKey === 0) return;
    el.classList.remove('auth-shake', 'auth-alert');
    void el.offsetWidth;
    el.classList.add('auth-shake', 'auth-alert');
    const done = window.setTimeout(() => el.classList.remove('auth-shake'), 500);
    return () => window.clearTimeout(done);
  }, [errorKey]);

  useEffect(() => {
    const el = card.current;
    if (!el) return;
    if (phase === 'closing') {
      el.classList.remove('auth-unfolding');
      void el.offsetWidth;
      el.classList.add('auth-folding');
    }
    if (phase === 'success' || phase === 'idle' || phase === 'loading') el.classList.remove('auth-alert');
  }, [phase]);

  useEffect(() => {
    const onVisibility = () => setPaused(document.hidden);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      card.current?.classList.remove('auth-unfolding', 'auth-folding', 'auth-shake', 'auth-alert');
    };
  }, []);

  return (
    <main ref={root} className={`auth-stage relative z-10 max-w-6xl mx-auto px-4 py-8 grid md:grid-cols-[minmax(0,1fr)_minmax(0,460px)] items-center gap-8 ${paused ? 'auth-paused' : ''}`}>
      <div className="hidden md:block">{aside === 'orbit' ? <Orbit /> : <DecorativeStack phase={reduced ? 'idle' : phase} crystal={crystalState} />}</div>
      <section className="auth-card-scene w-full" aria-labelledby="auth-title">
        <div className="md:hidden flex items-center justify-center gap-2 mb-4">
          <ShieldCheck className="w-4 h-4 text-cyan-300" aria-hidden="true" />
          <span className="font-tech font-bold text-[11px] uppercase tracking-widest text-cyan-100">Accès sécurisé</span>
        </div>
        <div ref={card} className={`auth-card rounded-3xl shadow-[0_25px_60px_rgba(0,0,0,0.55)] ${phase === 'success' || phase === 'closing' ? 'auth-granted' : ''}`}>
          <span className="corner-bracket tl" aria-hidden="true" />
          <span className="corner-bracket tr" aria-hidden="true" />
          <span className="corner-bracket bl" aria-hidden="true" />
          <span className="corner-bracket br" aria-hidden="true" />
          <header className="auth-panel px-7 pt-7 pb-4 border-b border-white/10" style={{ '--auth-i': 0 } as CSSProperties}>
            <div className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2">
                <span className="relative w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-500/25 to-blue-600/25 border border-cyan-400/50 flex items-center justify-center shadow-[0_0_18px_rgba(0,240,255,0.25)]" aria-hidden="true">
                  <ShieldCheck className="w-5 h-5 text-cyan-300" />
                  <Zap className="w-3 h-3 text-amber-400 absolute -bottom-0.5 -right-0.5" />
                </span>
                <span className="font-display font-black text-base tracking-tight text-white">
                  DOCU<span className="text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 via-blue-400 to-amber-300">HERO</span>
                </span>
              </span>
              {(phase === 'success' || phase === 'closing') && (
                <span role="status" className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-emerald-400/60 bg-emerald-500/10 font-tech font-bold text-[11px] uppercase tracking-widest text-emerald-300">
                  <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" /> {granted}
                </span>
              )}
            </div>
            <p className="mt-5 font-tech text-xs uppercase tracking-[0.25em] text-cyan-300">{eyebrow}</p>
            <h1 id="auth-title" className="mt-1 font-display font-bold text-2xl text-white uppercase tracking-wide">
              {title}
            </h1>
          </header>
          <div className="auth-panel px-7 py-6" style={{ '--auth-i': 1 } as CSSProperties}>
            {children}
          </div>
          <footer className="auth-panel px-7 pb-7 pt-4 border-t border-white/10 text-sm text-slate-400" style={{ '--auth-i': 2 } as CSSProperties}>
            {footer}
          </footer>
        </div>
      </section>
    </main>
  );
}
