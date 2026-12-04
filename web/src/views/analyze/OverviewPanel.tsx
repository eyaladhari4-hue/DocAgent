import { Braces, BrainCircuit, CircleCheck, LayoutList, SpellCheck, TriangleExclamationPoint } from 'lucide-react';
import type { ReactNode } from 'react';
import { api } from '../../api/client';
import { paragraphLabel } from '../../lib/segments';
import { errorText, useApp } from '../../store/app';
import type { Block, Comprehension, OverviewFinding } from '../../types';

function qualityTone(score: number): { label: string; color: string; ring: string } {
  if (score >= 80) return { label: 'Bonne qualité', color: 'text-emerald-300', ring: '#34d399' };
  if (score >= 55) return { label: 'À améliorer', color: 'text-amber-300', ring: '#fbbf24' };
  return { label: 'Révision nécessaire', color: 'text-rose-300', ring: '#fb7185' };
}

function Counter({ value, label, hint, icon, tone }: { value: number; label: string; hint: string; icon: ReactNode; tone: string }) {
  return (
    <div className={`rounded-2xl border p-5 bg-[#0B1121]/95 ${tone}`}>
      <div className="flex items-center justify-between">
        <span className="font-tech font-bold text-xs uppercase tracking-[0.2em] opacity-90">{label}</span>
        {icon}
      </div>
      <div className="mt-2 font-display font-black text-5xl text-white tabular-nums">{value}</div>
      <p className="mt-1 text-xs text-slate-400">{hint}</p>
    </div>
  );
}

function Findings({ title, items, empty, tone, place }: { title: string; items: OverviewFinding[]; empty: string; tone: string; place: (id: string) => string }) {
  return (
    <section className="rounded-2xl bg-[#0B1121]/95 border border-white/10 p-5 space-y-3">
      <h3 className={`font-tech font-bold text-xs uppercase tracking-[0.2em] ${tone}`}>{title}</h3>
      {items.length === 0 ? (
        <p className="text-sm text-slate-500">{empty}</p>
      ) : (
        <ul className="space-y-2.5">
          {items.map((f, i) => (
            <li key={`${f.blockId}-${i}`} className="text-sm leading-relaxed">
              {f.blockId && <span className="mr-1.5 text-[10px] font-tech uppercase tracking-wider text-slate-500 border border-white/10 rounded px-1">{place(f.blockId)}</span>}
              {f.excerpt && (
                <span className="diff-del rounded px-1 text-rose-100">{f.excerpt}</span>
              )}
              {f.suggestion && (
                <>
                  <span className="mx-1 text-slate-500">→</span>
                  <span className="diff-ins rounded px-1 text-emerald-100">{f.suggestion}</span>
                </>
              )}
              {f.detail && <span className="block text-slate-300 text-[13px] mt-0.5">{f.detail}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function OverviewPanel({ docId, data, blocks, onReuse }: { docId: string; data: Comprehension; blocks: Block[]; onReuse: () => void }) {
  const notify = useApp((s) => s.notify);
  const quality = qualityTone(data.quality);
  const index = new Map(blocks.map((b, i) => [b.id, i]));
  const place = (id: string) => (index.has(id) ? paragraphLabel(index.get(id)!) : '');
  const total = data.errors.count + data.structure.count + data.coherence.count;
  const circumference = 2 * Math.PI * 42;

  return (
    <div className="space-y-5" id="overview-panel">
      <section className="rounded-2xl bg-gradient-to-br from-sky-500/10 to-violet-500/10 border border-sky-400/40 p-6 flex flex-col md:flex-row gap-6 items-center">
        <div className="relative w-32 h-32 shrink-0" aria-label={`Score de qualité : ${data.quality} sur 100`}>
          <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
            <circle cx="50" cy="50" r="42" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="9" />
            <circle cx="50" cy="50" r="42" fill="none" stroke={quality.ring} strokeWidth="9" strokeLinecap="round" strokeDasharray={circumference} strokeDashoffset={circumference * (1 - data.quality / 100)} />
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="font-display font-black text-3xl text-white tabular-nums">{data.quality}</span>
            <span className="text-[10px] font-tech uppercase tracking-wider text-slate-400">/ 100</span>
          </div>
        </div>
        <div className="flex-1 min-w-0 space-y-2 text-center md:text-left">
          <div className="flex flex-wrap items-center justify-center md:justify-start gap-2">
            <span className="px-3 py-1 rounded-full bg-sky-500/20 border border-sky-400/50 text-sky-100 text-xs font-tech font-bold uppercase tracking-wider">{data.documentType}</span>
            <span className={`text-xs font-tech font-bold uppercase tracking-wider ${quality.color}`}>{quality.label}</span>
          </div>
          {data.summary && <p className="a11y-doc text-lg text-white font-semibold leading-snug">{data.summary}</p>}
          <p className="text-sm text-slate-300">
            {total === 0 ? 'Aucun problème détecté.' : `${total} point(s) à traiter au total.`}
            {data.coverage < 1 && ` Analyse rapide du début du document (${Math.round(data.coverage * 100)} % du texte) pour économiser le quota.`}
          </p>
        </div>
        <div className="flex flex-col gap-2 shrink-0">
          <button type="button" onClick={onReuse} className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-tech font-bold text-xs uppercase tracking-wider text-slate-950 bg-gradient-to-r from-cyan-300 to-amber-300">
            <BrainCircuit className="w-4 h-4" /> Corriger dans Intelligence documentaire
          </button>
          <button type="button" onClick={() => api.exportComprehension(docId).catch((e) => notify('error', errorText(e)))} className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-white/15 text-slate-200 text-xs hover:border-sky-400/60">
            <Braces className="w-3.5 h-3.5" /> Exporter l’analyse (JSON)
          </button>
        </div>
      </section>

      <div className="grid sm:grid-cols-3 gap-4">
        <Counter value={data.errors.count} label="Erreurs" hint="Orthographe, grammaire, conjugaison, ponctuation" icon={<SpellCheck className="w-5 h-5" />} tone="border-rose-400/40 text-rose-200" />
        <Counter value={data.structure.count} label="Suggestions de structure" hint="Titres, ordre des sections, paragraphes" icon={<LayoutList className="w-5 h-5" />} tone="border-violet-400/40 text-violet-200" />
        <Counter value={data.coherence.count} label="Incohérences" hint="Dates, chiffres, noms contradictoires" icon={<TriangleExclamationPoint className="w-5 h-5" />} tone="border-amber-400/40 text-amber-200" />
      </div>

      <div className="grid lg:grid-cols-3 gap-4">
        <Findings title="Exemples d’erreurs" items={data.errors.examples} empty="Aucune erreur relevée." tone="text-rose-300" place={place} />
        <Findings title="Structure" items={data.structure.suggestions} empty="La structure est claire." tone="text-violet-300" place={place} />
        <Findings title="Cohérence" items={data.coherence.issues} empty="Aucune contradiction relevée." tone="text-amber-300" place={place} />
      </div>

      <section className="rounded-2xl bg-[#0B1121]/95 border border-white/10 p-5">
        <h3 className="font-tech font-bold text-xs uppercase tracking-[0.2em] text-cyan-300 flex items-center gap-2 mb-3">
          <CircleCheck className="w-4 h-4" /> Statistiques du document
        </h3>
        <dl className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-center">
          {(
            [
              ['Mots', data.stats.words],
              ['Paragraphes', data.stats.paragraphs],
              ['Titres', data.stats.headings],
              ['Phrases', data.stats.sentences],
              ['Mots par phrase', data.stats.avgSentenceWords],
              ['Phrases longues', data.stats.longSentences],
              ['Lisibilité', data.stats.readability],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="rounded-xl bg-slate-950/60 border border-white/10 py-2.5">
              <dt className="text-[10px] font-tech uppercase tracking-wider text-slate-400">{label}</dt>
              <dd className="text-lg font-bold text-white tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
