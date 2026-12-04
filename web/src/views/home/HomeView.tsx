import { BookOpen, BrainCircuit, CloudUpload, Columns2, FileChartColumn, Layers, LoaderCircle, Radar, Sparkles, Sprout, TriangleExclamationPoint, WandSparkles, Zap } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useInterval } from '../../lib/hooks';
import { MODE_ORDER, POWER_MODES } from '../../lib/modes';
import { acceptAttribute, useUpload } from '../../lib/upload';
import { useViewActive } from '../../lib/viewActive';
import { useApp, type IntelligenceMode, type View } from '../../store/app';
import { HoloStack, type Module } from './HoloStack';

const CAPABILITIES: { mode: IntelligenceMode; title: string; text: string; icon: ReactNode; tone: string }[] = [
  { mode: 'resume', title: 'Résumé', text: 'Synthèse instantanée, traçable jusqu’aux passages sources.', icon: <BookOpen className="w-5 h-5" />, tone: 'text-amber-300 border-amber-400/40' },
  { mode: 'correction', title: 'Correction', text: 'Orthographe, grammaire, style : chaque suggestion se valide.', icon: <WandSparkles className="w-5 h-5" />, tone: 'text-cyan-300 border-cyan-400/40' },
  { mode: 'consistency', title: 'Cohérence', text: 'Contradictions, dates et chiffres vérifiés avec preuves.', icon: <TriangleExclamationPoint className="w-5 h-5" />, tone: 'text-amber-300 border-amber-400/40' },
  { mode: 'structuring', title: 'Structuration', text: 'Plan, titres, table des matières et données structurées.', icon: <Layers className="w-5 h-5" />, tone: 'text-violet-300 border-violet-400/40' },
];

const SECTIONS: { view: View; title: string; text: string; icon: ReactNode }[] = [
  { view: 'analyze', title: 'Analyser', text: 'Diagnostic complet d’un document.', icon: <Zap className="w-5 h-5 text-cyan-300" /> },
  { view: 'intelligence', title: 'Intelligence documentaire', text: 'Papier 3D, sélection et édition.', icon: <BrainCircuit className="w-5 h-5 text-cyan-300" /> },
  { view: 'review', title: 'Révision et comparaison', text: 'Avant / après, décisions, export.', icon: <Columns2 className="w-5 h-5 text-violet-300" /> },
  { view: 'reports', title: 'Génération de rapports', text: 'Rapports sourcés multi-documents.', icon: <FileChartColumn className="w-5 h-5 text-emerald-300" /> },
  { view: 'grot', title: 'GROT', text: 'Questions et commandes, à l’écrit ou à la voix.', icon: <Sprout className="w-5 h-5 text-violet-300" /> },
];

export function HomeView() {
  const { mode, setMode, setView, openIntelligence, overview, refreshOverview, documents, health } = useApp();
  const active = useViewActive();
  const { upload, uploading } = useUpload('analyze');
  const fileRef = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<Module>('correction');
  const cfg = POWER_MODES[mode];

  useEffect(() => {
    if (active) void refreshOverview();
  }, [active, refreshOverview, documents.length]);
  useInterval(() => void refreshOverview(), 8000, active);

  const stats = overview?.stats;
  const accept = acceptAttribute(health);

  const importToAnalyze = async (files: FileList | null) => {
    const docs = await upload(Array.from(files ?? []));
    if (docs.length) setView('analyze');
  };

  return (
    <main id="page-home" className="relative z-10 flex-grow">
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-10 pb-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-8 items-center">
          <div className="lg:col-span-6 space-y-6">
            <div className="inline-flex items-center gap-2.5 px-4 py-1.5 rounded-full bg-slate-900/90 border border-cyan-500/30 shadow-[0_0_20px_rgba(0,240,255,0.15)]">
              <span className="relative flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full opacity-75" style={{ background: cfg.color }} />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5" style={{ background: cfg.color }} />
              </span>
              <span id="hero-badge-text" className="font-tech font-bold text-xs sm:text-sm uppercase tracking-[0.18em]" style={{ color: cfg.color }}>
                {cfg.badgeText}
              </span>
            </div>
            <div className="space-y-2">
              <h1 className="font-display font-black text-4xl sm:text-5xl lg:text-6xl tracking-tight text-white leading-[1.08]">
                DOCU<span className="text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 via-blue-400 to-amber-300">HERO</span>
              </h1>
              <p className="font-tech font-bold text-xl sm:text-2xl text-amber-400 tracking-wide uppercase">Plateforme d’intelligence documentaire</p>
            </div>
            <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-xl">
              Importez un document : DocuHero l’<strong className="font-bold text-cyan-300">analyse</strong>, le <strong className="font-bold text-cyan-300">corrige</strong>, en <strong className="font-bold text-amber-300">vérifie la cohérence</strong>, la{' '}
              <strong className="font-bold text-violet-300">structure</strong> et le <strong className="font-bold text-amber-300">résume</strong>, avec des sources vérifiables. Aucune modification n’est appliquée sans votre accord.
            </p>
            <div className="flex flex-wrap items-center gap-4">
              <button type="button" onClick={() => fileRef.current?.click()} disabled={uploading} className="hero-btn-primary flex items-center gap-3 px-7 py-4 rounded-2xl font-tech font-bold text-lg uppercase tracking-wider text-slate-950 disabled:opacity-60">
                {uploading ? <LoaderCircle className="w-5 h-5 animate-spin" /> : <CloudUpload className="w-5 h-5" />} Importer un document
              </button>
              <input ref={fileRef} type="file" multiple accept={accept} className="sr-only" aria-label="Importer un document dans Analyser" onChange={(e) => void importToAnalyze(e.target.files).finally(() => (e.target.value = ''))} />
              <button type="button" onClick={() => setView('analyze')} className="flex items-center gap-2.5 px-6 py-4 rounded-2xl font-tech font-bold text-base uppercase tracking-wider text-white bg-slate-900/90 hover:bg-slate-800 border border-white/15 hover:border-cyan-400/50 transition-all">
                <Radar className="w-5 h-5 text-cyan-300" /> Ouvrir Analyser
              </button>
              <div role="radiogroup" aria-label="Mode de balayage" className="flex items-center gap-1 p-1 rounded-2xl border border-white/10 bg-slate-900/70">
                <Sparkles className="w-4 h-4 text-amber-400 mx-2" aria-hidden="true" />
                {MODE_ORDER.map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={mode === m}
                    onClick={() => setMode(m)}
                    className={`px-3 py-2.5 rounded-xl font-tech font-bold text-xs uppercase tracking-wider border transition-colors duration-700 ${mode === m ? 'text-white' : 'text-slate-400 border-transparent hover:text-white'}`}
                    style={mode === m ? { borderColor: POWER_MODES[m].color, backgroundColor: POWER_MODES[m].secondary, boxShadow: `0 0 16px ${POWER_MODES[m].secondary}` } : undefined}
                  >
                    {POWER_MODES[m].label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="lg:col-span-6">
            <HoloStack selected={selected} onSelect={setSelected} />
          </div>
        </div>
      </section>

      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-24 space-y-10">
        <div>
          <h2 className="font-tech font-bold text-sm uppercase tracking-[0.2em] text-slate-300 mb-3">Capacités</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3" id="capability-selectors">
            {CAPABILITIES.map((c) => (
              <button key={c.mode} type="button" onClick={() => openIntelligence(c.mode)} className={`text-left p-5 rounded-2xl bg-[#0B121E]/85 border hover:-translate-y-0.5 hover:shadow-[0_10px_30px_rgba(0,0,0,0.4)] transition-all ${c.tone}`}>
                {c.icon}
                <div className="font-tech font-bold text-base uppercase tracking-wider mt-2 text-white">{c.title}</div>
                <div className="text-xs text-slate-400 mt-1">{c.text}</div>
                <div className="text-[10px] font-tech uppercase tracking-wider mt-3 opacity-80">Ouvrir dans Intelligence documentaire →</div>
              </button>
            ))}
          </div>
        </div>

        <div>
          <h2 className="font-tech font-bold text-sm uppercase tracking-[0.2em] text-slate-300 mb-3">Statistiques de votre session</h2>
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3" aria-label="Statistiques" id="home-stats">
            <Stat label="Documents importés" value={stats?.documents} tone="text-cyan-300" />
            <Stat label="Documents traités" value={stats?.processedDocuments} tone="text-sky-300" />
            <Stat label="Corrections appliquées" value={stats?.correctionsApplied} tone="text-cyan-200" />
            <Stat label="Résumés générés" value={stats?.summaries} tone="text-amber-300" />
            <Stat label="Incohérences ouvertes" value={stats?.openIssues} tone="text-amber-200" />
            <Stat label="Rapports générés" value={stats?.reportsGenerated} tone="text-emerald-300" />
          </div>
        </div>

        <div>
          <h2 className="font-tech font-bold text-sm uppercase tracking-[0.2em] text-slate-300 mb-3">Navigation</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {SECTIONS.map((s) => (
              <button key={s.view} type="button" onClick={() => setView(s.view)} className="text-left p-4 rounded-2xl bg-[#0B121E]/85 border border-white/10 hover:border-cyan-400/40 transition-all">
                {s.icon}
                <div className="font-tech font-bold text-sm uppercase tracking-wider mt-2 text-white">{s.title}</div>
                <div className="text-xs text-slate-400 mt-1">{s.text}</div>
              </button>
            ))}
          </div>
        </div>
      </section>
    </main>
  );
}

function Stat({ label, value, tone }: { label: string; value: number | undefined; tone: string }) {
  return (
    <div className="rounded-2xl bg-[#0B121E]/85 border border-white/10 px-4 py-3">
      <div className={`font-display font-black text-3xl ${tone}`}>{value ?? '—'}</div>
      <div className="font-tech text-[11px] uppercase tracking-wider text-slate-400">{label}</div>
    </div>
  );
}
