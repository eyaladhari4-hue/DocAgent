import { ShieldCheck } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { useAnimationFrame } from '../../lib/hooks';
import { useViewActive } from '../../lib/viewActive';

interface Props {
  left: ReactNode;
  right: ReactNode;
  leftHeader: ReactNode;
  rightHeader: ReactNode;
  verified: string;
  focus: boolean;
}

export function DualPageStage({ left, right, leftHeader, rightHeader, verified, focus }: Props) {
  const stageRef = useRef<HTMLDivElement>(null);
  const leftRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const tilt = useRef({ x: 0, y: 0, tx: 0, ty: 0 });
  const viewActive = useViewActive();

  useAnimationFrame(() => {
    const t = tilt.current;
    t.x += (t.tx - t.x) * 0.07;
    t.y += (t.ty - t.y) * 0.07;
    if (leftRef.current) leftRef.current.style.transform = `rotateY(${7 + t.x * 3}deg) rotateX(${2 - t.y * 2.5}deg)`;
    if (rightRef.current) rightRef.current.style.transform = `rotateY(${-7 + t.x * 3}deg) rotateX(${2 - t.y * 2.5}deg)`;
  }, viewActive);

  const page = (ref: React.RefObject<HTMLDivElement | null>, header: ReactNode, body: ReactNode, side: 'left' | 'right') => (
    <div ref={ref} className="page-rig" style={{ transformOrigin: side === 'left' ? '100% 50%' : '0% 50%' }}>
      <div className="page-layer" style={{ transform: 'translateZ(-28px) translate(14px, 14px)', opacity: 0.55 }} aria-hidden="true" />
      <div className="page-layer" style={{ transform: 'translateZ(-14px) translate(7px, 7px)', opacity: 0.8 }} aria-hidden="true" />
      <div className="page-card">
        <div className="flex items-center justify-between gap-2 px-5 pt-4 pb-3 border-b border-white/10">{header}</div>
        {side === 'right' && (
          <div className="absolute -top-3 -right-3 flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/20 border border-emerald-400/50 text-emerald-200 text-[10px] font-tech font-bold uppercase tracking-wider shadow-[0_8px_18px_rgba(0,0,0,0.45)]">
            <ShieldCheck className="w-3.5 h-3.5" /> {verified}
          </div>
        )}
        <div className={`px-5 py-4 max-h-[68vh] overflow-y-auto ${focus ? 'focus-mode' : ''}`} data-page={side}>
          {body}
        </div>
      </div>
      <div className="page-shadow" aria-hidden="true" />
    </div>
  );

  return (
    <div
      ref={stageRef}
      className="dual-stage parchment-space rounded-3xl border border-white/10 p-5 sm:p-8"
      onMouseMove={(e) => {
        const r = stageRef.current?.getBoundingClientRect();
        if (!r) return;
        tilt.current.tx = ((e.clientX - r.left) / r.width - 0.5) * 2;
        tilt.current.ty = ((e.clientY - r.top) / r.height - 0.5) * 2;
      }}
      onMouseLeave={() => {
        tilt.current.tx = 0;
        tilt.current.ty = 0;
      }}
    >
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-8 xl:gap-10">
        <div style={{ perspective: '1800px' }}>{page(leftRef, leftHeader, left, 'left')}</div>
        <div style={{ perspective: '1800px' }}>{page(rightRef, rightHeader, right, 'right')}</div>
      </div>
    </div>
  );
}
