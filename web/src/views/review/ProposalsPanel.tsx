import { Eye, LoaderCircle, PencilLine } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import { useAnalysis } from '../../lib/hooks';
import { TONE_LABEL } from '../../lib/segments';
import { errorText, useApp } from '../../store/app';
import type { AnalysisPayload } from '../../types';
import { DualPageStage } from './DualPageStage';
import { MetricsRibbon } from './MetricsRibbon';
import { OriginalPage, RevisedPage } from './PageContent';
import { RevisionSidebar } from './RevisionSidebar';

export function ProposalsPanel({ docId }: { docId: string }) {
  const { documents, activeChangeId, setActiveChange, activeIssueId, setActiveIssue, setAnalysis, notify, setView, activate } = useApp();
  const doc = documents.find((d) => d.id === docId) ?? null;
  const payload = useAnalysis(docId);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [mode, setMode] = useState<'proposed' | 'final'>('proposed');
  const [freeEdit, setFreeEdit] = useState(false);
  const [focus, setFocus] = useState(false);

  const ordered = useMemo(() => {
    if (!payload) return [];
    const order = new Map(payload.workingBlocks.map((b, i) => [b.id, i]));
    return [...payload.analysis.changes].sort((a, b) => (order.get(a.blockId) ?? 0) - (order.get(b.blockId) ?? 0) || a.start - b.start);
  }, [payload]);

  useEffect(() => {
    if (!activeChangeId) return;
    const t = window.setTimeout(() => {
      document.querySelectorAll<HTMLElement>(`[data-page] [data-change="${activeChangeId}"]`).forEach((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' }));
    }, 30);
    return () => clearTimeout(t);
  }, [activeChangeId, mode]);
  useEffect(() => {
    if (!activeIssueId) return;
    document.querySelector<HTMLElement>(`[data-page="left"] [data-issue="${activeIssueId}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [activeIssueId]);

  if (!doc || !payload) {
    return (
      <div className="flex items-center justify-center py-24 text-slate-300 font-tech uppercase tracking-widest text-sm gap-2">
        <LoaderCircle className="w-5 h-5 animate-spin" /> Chargement du parchemin…
      </div>
    );
  }

  const { analysis } = payload;
  const notAnalyzed = analysis.tasks.correction.status === 'pending' && analysis.changes.length === 0;

  const act = async (task: () => Promise<AnalysisPayload>) => {
    try {
      setAnalysis(doc.id, await task());
    } catch (e) {
      notify('error', errorText(e));
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="font-tech font-bold text-xs uppercase tracking-[0.3em] text-violet-300">Parchemin vivant IA • Espace de révision</div>
        <span className={`px-3 py-1 rounded-full text-[11px] font-tech font-bold uppercase tracking-wider border ${analysis.status === 'running' ? 'border-cyan-400/50 text-cyan-200 bg-cyan-500/10' : 'border-emerald-400/40 text-emerald-200 bg-emerald-500/10'}`}>
          {analysis.status === 'running' ? 'Analyse IA en cours…' : `${payload.counts.total} révision(s) • ${TONE_LABEL[analysis.tone]}`}
        </span>
      </div>

      <MetricsRibbon metrics={payload.metrics} />

        {notAnalyzed && (
          <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-400/40 text-amber-100 text-sm flex flex-wrap items-center justify-between gap-3">
            Aucune correction n’a encore été proposée pour ce document : lancez la correction dans Intelligence documentaire, ou utilisez le Tone Dial ci-contre. Les modifications manuelles restent possibles avec le bouton « Éditer ».
            {doc.workspace === 'intelligence' && (
              <button
                type="button"
                onClick={() => {
                  activate('intelligence', doc.id);
                  useApp.getState().setIntelligenceMode('correction');
                  setView('intelligence');
                }}
                className="px-3 py-1.5 rounded-lg bg-amber-400 text-slate-950 font-tech font-bold text-xs uppercase"
              >
                Ouvrir dans Intelligence documentaire
              </button>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 2xl:grid-cols-[1fr_340px] xl:grid-cols-[1fr_320px] gap-5 items-start">
          <DualPageStage
            focus={focus}
            verified={`${payload.counts.accepted + payload.counts.manually_edited}/${payload.counts.total} validées`}
            leftHeader={
              <>
                <span className="font-tech font-bold text-[11px] uppercase tracking-[0.25em] text-slate-300">Original • Annoté</span>
                <span className="text-[10px] text-slate-500 truncate max-w-[50%]">{doc.filename}</span>
              </>
            }
            rightHeader={
              <>
                <span className="font-tech font-bold text-[11px] uppercase tracking-[0.25em] text-violet-200">{freeEdit ? 'Édition libre • Version finale' : mode === 'proposed' ? 'Révisé par l’IA • Prêt pour relecture' : 'Version finale • Décisions appliquées'}</span>
                <span className="flex items-center gap-1">
                  <button type="button" onClick={() => setMode(mode === 'proposed' ? 'final' : 'proposed')} disabled={freeEdit} title="Basculer entre la proposition IA et la version finale" className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-white/15 text-[10px] font-tech uppercase text-slate-300 hover:text-white disabled:opacity-40">
                    <Eye className="w-3 h-3" /> {mode === 'proposed' ? 'Finale' : 'Proposée'}
                  </button>
                  <button type="button" onClick={() => setFreeEdit((f) => !f)} aria-pressed={freeEdit} className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-tech uppercase ${freeEdit ? 'border-fuchsia-300 text-fuchsia-100 bg-fuchsia-500/20' : 'border-white/15 text-slate-300 hover:text-white'}`}>
                    <PencilLine className="w-3 h-3" /> Éditer
                  </button>
                </span>
              </>
            }
            left={
              <OriginalPage
                blocks={payload.workingBlocks}
                changes={analysis.changes}
                issues={analysis.issues}
                activeId={activeChangeId}
                hoverId={hoverId}
                onHover={setHoverId}
                onSelect={setActiveChange}
                activeIssueId={activeIssueId}
                onSelectIssue={setActiveIssue}
              />
            }
            right={
              <>
              {!freeEdit && mode === 'proposed' && (
                <div className="mb-3 flex flex-wrap gap-1.5">
                  <span className="text-[10px] font-tech font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border border-violet-400/50 bg-violet-500/10 text-violet-200">• Ton : {TONE_LABEL[analysis.tone]}</span>
                  {payload.counts.pending > 0 && <span className="text-[10px] font-tech font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border border-emerald-400/50 bg-emerald-500/10 text-emerald-200">{payload.counts.pending} révision(s) à accepter (✓)</span>}
                </div>
              )}
              <RevisedPage
                blocks={payload.workingBlocks}
                changes={analysis.changes}
                overrides={analysis.blockOverrides}
                activeId={activeChangeId}
                hoverId={hoverId}
                onHover={setHoverId}
                onSelect={setActiveChange}
                mode={mode}
                freeEdit={freeEdit}
                onAccept={(id) => void act(() => api.decide(doc.id, id, 'accept'))}
                onSaveBlock={(blockId, text) => void act(() => api.setBlock(doc.id, blockId, text))}
                onRestoreBlock={(blockId) => void act(() => api.clearBlock(doc.id, blockId))}
              />
              </>
            }
          />
          <RevisionSidebar docId={doc.id} doc={doc} payload={payload} ordered={ordered} focus={focus} setFocus={setFocus} />
        </div>
    </div>
  );
}
