import { TONE_LABEL } from '../../lib/segments';
import type { Metrics } from '../../types';

export function MetricsRibbon({ metrics }: { metrics: Metrics }) {
  const decided = metrics.counts.accepted + metrics.counts.manually_edited + metrics.counts.rejected;
  const items = [
    { label: 'Impact clarté', value: `${metrics.clarityGainPercent >= 0 ? '+' : ''}${metrics.clarityGainPercent}%`, hint: 'Variation du score de lisibilité (version finale vs original)', color: 'text-cyan-300' },
    { label: 'Révisions traitées', value: `${decided} / ${metrics.counts.total}`, hint: `${metrics.counts.pending} en attente`, color: 'text-violet-300' },
    { label: 'Ton', value: TONE_LABEL[metrics.tone], hint: 'Ton cible de la correction intelligente', color: 'text-amber-300' },
    { label: 'Confiance IA', value: metrics.averageConfidence === null ? '—' : `${metrics.averageConfidence}%`, hint: 'Confiance moyenne des suggestions', color: 'text-emerald-300' },
    { label: 'Lisibilité', value: `${metrics.readability.original} → ${metrics.readability.final}`, hint: `Δ ${metrics.readability.delta >= 0 ? '+' : ''}${metrics.readability.delta} (Flesch)`, color: 'text-sky-300' },
    { label: 'Cohérence', value: `${metrics.issues.open} ouvert(s)`, hint: `${metrics.issues.confirmed} confirmé(s) sur ${metrics.issues.total}`, color: 'text-rose-300' },
  ];
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5">
      {items.map((i) => (
        <div key={i.label} className="rounded-xl bg-slate-950/70 border border-white/10 px-3 py-2" title={i.hint}>
          <div className="text-[10px] font-tech uppercase tracking-widest text-slate-400">{i.label}</div>
          <div className={`font-display font-bold text-sm ${i.color} truncate`}>{i.value}</div>
          <div className="text-[10px] text-slate-500 truncate">{i.hint}</div>
        </div>
      ))}
    </div>
  );
}
