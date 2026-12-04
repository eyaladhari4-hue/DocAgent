import { CircleCheck, CircleExclamationPoint, Info, TriangleExclamationPoint, X } from 'lucide-react';
import { useApp } from '../../store/app';

const STYLE = {
  info: { cls: 'border-cyan-400/50 text-cyan-100', icon: <Info className="w-4 h-4 text-cyan-300 shrink-0" /> },
  success: { cls: 'border-emerald-400/50 text-emerald-100', icon: <CircleCheck className="w-4 h-4 text-emerald-300 shrink-0" /> },
  warning: { cls: 'border-amber-400/50 text-amber-100', icon: <TriangleExclamationPoint className="w-4 h-4 text-amber-300 shrink-0" /> },
  error: { cls: 'border-rose-400/60 text-rose-100', icon: <CircleExclamationPoint className="w-4 h-4 text-rose-300 shrink-0" /> },
};

export function Toasts() {
  const { toasts, dismissToast } = useApp();
  return (
    <div id="toast-region" className="fixed bottom-4 right-4 z-[120] flex flex-col gap-2 w-[min(92vw,380px)]" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast-in flex items-start gap-2.5 px-4 py-3 rounded-xl bg-[#0B1121]/95 backdrop-blur-md border shadow-2xl text-sm ${STYLE[t.kind].cls}`}>
          {STYLE[t.kind].icon}
          <p className="flex-1 leading-snug">{t.message}</p>
          <button type="button" onClick={() => dismissToast(t.id)} aria-label="Fermer" className="text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
