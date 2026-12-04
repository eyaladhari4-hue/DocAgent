import type { ReactNode } from 'react';

export function PageHeader({ kicker, title, accent, description, icon, children }: { kicker: string; title: string; accent?: string; description?: string; icon: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="space-y-1.5">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-900/80 border border-[rgba(var(--accent-rgb),0.55)] shadow-[0_0_14px_rgba(var(--accent-rgb),0.18)] font-tech font-bold text-[11px] uppercase tracking-[0.3em] text-cyan-300 transition-colors duration-700">
          {icon} {kicker}
        </div>
        <h1 className="font-display font-black text-2xl sm:text-4xl tracking-tight text-white uppercase">
          {title} {accent && <span className="page-header-accent text-transparent bg-clip-text bg-gradient-to-r from-cyan-300 via-violet-300 to-amber-200">{accent}</span>}
        </h1>
        {description && <p className="text-sm text-slate-300 max-w-3xl">{description}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}
