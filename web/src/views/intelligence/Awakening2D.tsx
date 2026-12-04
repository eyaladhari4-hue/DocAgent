import { MjolnirSvg } from '../../components/fx/MjolnirSvg';
import { runePath } from '../../lib/runes';
import type { AwakeningStep } from './KnowledgeScene';

export function Awakening2D({ step, keywords, cardTitles, docTitle }: { step: AwakeningStep; keywords: string[]; cardTitles: string[]; docTitle: string }) {
  return (
    <div className="relative h-full w-full flex items-end justify-center overflow-hidden" style={{ perspective: 900 }}>
      <svg viewBox="-120 -120 240 240" className="absolute bottom-6 w-[420px] h-[420px] rune-circle-2d transition-opacity duration-700" style={{ opacity: step >= 1 ? 0.9 : 0 }} aria-hidden="true">
        <g fill="none" stroke="#7dd3fc" strokeWidth="1.4" style={{ filter: 'drop-shadow(0 0 4px #00F0FF)' }}>
          <circle r="112" />
          <circle r="100" />
          <circle r="70" />
          {Array.from({ length: 20 }, (_, i) => (
            <path key={i} d={runePath(i, 10)} transform={`rotate(${(i / 20) * 360}) translate(-3 -110)`} />
          ))}
        </g>
      </svg>

      <div
        className="absolute bottom-24 w-40 h-52 rounded-lg bg-slate-50 shadow-[0_20px_40px_rgba(0,0,0,0.6)] p-3 space-y-1.5 transition-all duration-700"
        style={{ transform: 'rotateX(48deg)', opacity: step >= 4 ? 0.15 : 1, filter: step === 1 ? 'brightness(1.25)' : undefined }}
      >
        <div className="h-2.5 w-3/4 bg-slate-800 rounded" title={docTitle} />
        {Array.from({ length: 9 }, (_, i) => (
          <div key={i} className={`h-1.5 rounded transition-colors duration-300 ${step === 3 && i % 2 === 0 ? 'bg-cyan-400 shadow-[0_0_8px_#00F0FF]' : 'bg-slate-400'}`} style={{ width: `${70 + ((i * 17) % 30)}%` }} />
        ))}
      </div>

      {step >= 2 && (
        <div className="absolute transition-all duration-700" style={{ bottom: step === 5 ? 120 : 300 }}>
          <div className={step === 5 ? '' : 'hammer-hover-2d'} style={{ filter: 'drop-shadow(0 0 18px #00F0FF)' }}>
            <MjolnirSvg className="w-28 h-28" />
          </div>
        </div>
      )}

      {step === 3 &&
        keywords.slice(0, 8).map((k, i) => (
          <span key={k + i} className="absolute rune-rise font-tech font-bold text-sm text-cyan-200" style={{ bottom: 150, left: `${30 + ((i * 11) % 40)}%`, animationDelay: `${i * 0.25}s`, textShadow: '0 0 10px #00F0FF' }}>
            {k}
          </span>
        ))}

      {step >= 4 && (
        <div className="absolute top-24 inset-x-0 flex flex-wrap justify-center gap-3 px-6">
          {cardTitles.slice(0, 5).map((t, i) => (
            <div key={t} className="card-reveal w-32 h-20 rounded-xl border border-cyan-400/70 bg-slate-950/80 p-2 shadow-[0_0_18px_rgba(0,240,255,0.35)]" style={{ animationDelay: `${i * 0.15}s` }}>
              <div className="font-tech font-bold text-[10px] uppercase tracking-wider text-cyan-300 truncate">{t}</div>
              <div className="mt-2 space-y-1">
                <div className="h-1 w-full bg-slate-500/60 rounded" />
                <div className="h-1 w-3/4 bg-slate-500/60 rounded" />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
