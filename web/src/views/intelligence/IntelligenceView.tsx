import { BookOpen, BrainCircuit, CircleExclamationPoint, Layers, LoaderCircle, TriangleExclamationPoint, WandSparkles, Workflow } from 'lucide-react';
import type { ReactNode } from 'react';
import { PageHeader } from '../../components/layout/PageHeader';
import { useAnalysis, useTaskRunner } from '../../lib/hooks';
import { useApp, type IntelligenceMode } from '../../store/app';
import { TaskProgress } from '../analyze/TaskProgress';
import { ConsistencyPanel } from './ConsistencyPanel';
import { CorrectionPanel } from './CorrectionPanel';
import { EditHistory } from './EditHistory';
import { IntelligencePaper3D } from './IntelligencePaper3D';
import { ParagraphEditor } from './ParagraphEditor';
import { ResumeExperiencePanel } from './ResumeExperiencePanel';
import { SourcePanel } from './SourcePanel';
import { StructuringPanel } from './StructuringPanel';
import { describeSelection, toScope } from './ui';
import { finalBlocks } from '../../lib/segments';

export const INTELLIGENCE_MODES: { id: IntelligenceMode; label: string; role: string; icon: ReactNode; color: string }[] = [
  { id: 'resume', label: 'Résumé', role: 'Résumé instantané', icon: <BookOpen className="w-4 h-4" />, color: '#F5B82E' },
  { id: 'correction', label: 'Correction', role: 'Correction intelligente', icon: <WandSparkles className="w-4 h-4" />, color: '#00E5FF' },
  { id: 'consistency', label: 'Cohérence', role: 'Vérificateur de cohérence', icon: <TriangleExclamationPoint className="w-4 h-4" />, color: '#FFB800' },
  { id: 'structuring', label: 'Structuration', role: 'Structure et données', icon: <Layers className="w-4 h-4" />, color: '#A855F7' },
];

export function IntelligenceView() {
  const { intelligenceMode, setIntelligenceMode, active, documents, health, selection } = useApp();
  const docId = active.intelligence;
  const doc = documents.find((d) => d.id === docId && d.workspace === 'intelligence') ?? null;
  const payload = useAnalysis(doc?.id ?? null);
  const { run, launching } = useTaskRunner(doc?.id ?? null);

  return (
    <main id="page-intelligence-3d" className="relative z-10 flex-grow">
      <div className="max-w-[1500px] mx-auto px-4 sm:px-6 lg:px-8 pt-8 pb-24 space-y-6">
        <PageHeader
          kicker="Espace de travail indépendant"
          title="Intelligence"
          accent="documentaire"
          icon={<BrainCircuit className="w-3.5 h-3.5" />}
          description="Collez un texte ou importez un document dans cet espace : il possède ses propres documents, résultats et modifications, distincts d’Analyser. Le document se déploie en papier 3D ; sélectionnez un paragraphe ou un passage, puis résumez, corrigez, vérifiez la cohérence ou structurez. Rien n’est appliqué sans votre validation et l’original reste intact."
        />

        {health && !health.llm.configured && (
          <div className="flex items-start gap-3 p-4 rounded-2xl bg-amber-500/10 border border-amber-400/40 text-amber-100 text-sm">
            <CircleExclamationPoint className="w-5 h-5 shrink-0 text-amber-300" />
            <p>
              Aucune clé <code className="font-mono">GROQ_API_KEY</code> n’est configurée sur le serveur : les traitements IA sont désactivés. L’import, la sélection et l’édition manuelle restent disponibles.
            </p>
          </div>
        )}

        <SourcePanel />

        {!doc ? (
          <div className="rounded-3xl bg-[#0B121E]/90 border border-dashed border-white/20 p-10 text-center space-y-2">
            <p className="font-tech font-bold uppercase tracking-wider text-white">Aucun document dans cet espace</p>
            <p className="text-sm text-slate-400">Collez un texte, importez un fichier ou copiez explicitement un document d’Analyser pour déployer le papier 3D.</p>
          </div>
        ) : !payload ? (
          <p className="flex items-center gap-2 text-slate-400">
            <LoaderCircle className="w-4 h-4 animate-spin" /> Chargement du document…
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div role="tablist" aria-label="Modes d’intelligence documentaire" className="grid grid-cols-2 sm:grid-cols-4 gap-2 flex-1 min-w-[280px]" id="intelligence-modes">
                {INTELLIGENCE_MODES.map((m) => {
                  const selected = intelligenceMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="tab"
                      id={`mode-${m.id}`}
                      aria-selected={selected}
                      onClick={() => setIntelligenceMode(m.id)}
                      className="flex items-center gap-2 px-3 py-2.5 rounded-2xl border text-left transition-all bg-[#0B121E]/85"
                      style={selected ? { borderColor: m.color, boxShadow: `0 0 22px ${m.color}40`, background: `${m.color}1A` } : { borderColor: 'rgba(255,255,255,0.1)' }}
                    >
                      <span className="w-8 h-8 shrink-0 rounded-lg flex items-center justify-center border" style={{ color: m.color, borderColor: `${m.color}80` }}>
                        {m.icon}
                      </span>
                      <span className="min-w-0">
                        <span className="block font-display font-bold text-[13px] uppercase tracking-wider text-white leading-tight">{m.label}</span>
                        <span className="block text-[10px] font-tech uppercase tracking-wider" style={{ color: m.color }}>
                          {m.role}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-col items-stretch gap-1.5">
              <button
                type="button"
                disabled={launching || payload.analysis.status === 'running' || !payload.llmConfigured}
                onClick={() => void run({ unified: true, scope: toScope(useApp.getState().selection) })}
                title="Correction, cohérence, structure, données et résumé en une seule passe séquentielle"
                className="inline-flex items-center gap-2 px-4 py-3 rounded-2xl border border-white/20 text-slate-100 font-tech font-bold text-xs uppercase tracking-wider hover:border-cyan-300 disabled:opacity-40"
              >
                {launching ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Workflow className="w-4 h-4 text-cyan-300" />} Traitement complet en une passe
              </button>
              <span id="intelligence-target" className="text-center text-[11px] font-tech font-bold uppercase tracking-wider text-slate-400 truncate max-w-[300px]" aria-live="polite">
                Cible : <span className="text-cyan-300">{selection.kind === 'passage' ? 'Passage sélectionné' : describeSelection(selection, finalBlocks(payload)).replace(/^Paragraphes? /, '')}</span>
              </span>
              </div>
            </div>

            {payload.analysis.status === 'running' && <TaskProgress analysis={payload.analysis} onRetry={(t) => void run({ tasks: [t] })} />}

            <div className="grid xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] gap-6 items-start">
              <div className="space-y-4 xl:sticky xl:top-20">
                <IntelligencePaper3D doc={doc} payload={payload} mode={intelligenceMode} />
                <ParagraphEditor docId={doc.id} payload={payload} />
              </div>
              <div className="space-y-4" role="tabpanel" aria-labelledby={`mode-${intelligenceMode}`}>
                {intelligenceMode === 'resume' && <ResumeExperiencePanel docMeta={doc} payload={payload} />}
                {intelligenceMode === 'correction' && <CorrectionPanel docId={doc.id} payload={payload} />}
                {intelligenceMode === 'consistency' && <ConsistencyPanel docId={doc.id} payload={payload} />}
                {intelligenceMode === 'structuring' && <StructuringPanel docId={doc.id} payload={payload} />}
                <EditHistory payload={payload} />
              </div>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
