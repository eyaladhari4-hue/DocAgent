import { Check, ListTree, Merge, Split, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '../../api/client';
import { useTaskRunner } from '../../lib/hooks';
import { finalBlocks } from '../../lib/segments';
import { errorText, useApp } from '../../store/app';
import type { AnalysisPayload, Block } from '../../types';
import { TaskBar } from './TaskBar';
import { describeSelection, toScope } from './ui';
import { StructuredDataPanel } from './StructuredDataPanel';

function BlockPreview({ blocks }: { blocks: Block[] }) {
  return (
    <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1 text-sm">
      {blocks.map((b) =>
        b.type === 'heading' ? (
          <p key={b.id} className={`font-display font-bold text-white ${b.level && b.level > 1 ? 'text-sm pl-3 text-violet-100' : 'text-base'}`}>
            {b.text}
          </p>
        ) : (
          <p key={b.id} className="text-slate-300 leading-relaxed">
            {b.text}
          </p>
        ),
      )}
    </div>
  );
}

export function StructuringPanel({ docId, payload }: { docId: string; payload: AnalysisPayload }) {
  const { setAnalysis, notify, selection } = useApp();
  const { run, launching } = useTaskRunner(docId);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<'proposal' | 'current'>('proposal');
  const proposal = payload.analysis.restructure;
  const current = useMemo(() => finalBlocks(payload), [payload]);
  const textOf = (id: string) => current.find((b) => b.id === id)?.text ?? id;

  const decide = async (action: 'apply' | 'reject') => {
    setBusy(true);
    try {
      setAnalysis(docId, await api.restructure(docId, action));
      notify(action === 'apply' ? 'success' : 'info', action === 'apply' ? 'Nouvelle structure appliquée au document de travail (l’original reste intact). Relancez la correction et la cohérence sur la nouvelle structure.' : 'Proposition de structure rejetée.');
    } catch (e) {
      notify('error', errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <h3 className="font-tech font-bold text-xs uppercase tracking-[0.2em] text-violet-300">1. Structure du document</h3>
      <TaskBar payload={payload} tasks={['restructure']} label="Proposer une nouvelle structure" launching={launching} onLaunch={() => void run({ tasks: ['restructure'] })} onRetry={() => void run({ tasks: ['restructure'] })} target="Document entier" />

      {!proposal ? (
        <p className="text-sm text-slate-400 px-1">DocuHero propose une organisation logique : titres et sous-titres, ordre des sections, fusion ou division de paragraphes et table des matières. Le sens et le contenu sont préservés ; rien n’est appliqué sans votre validation.</p>
      ) : (
        <section className="rounded-2xl bg-[#0B1121]/95 border border-violet-400/40 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-tech font-bold text-sm uppercase tracking-wider text-violet-300 flex items-center gap-2">
              <ListTree className="w-4 h-4" /> Proposition de structure
            </h3>
            <span className={`px-2 py-0.5 rounded text-[10px] font-tech uppercase ${proposal.status === 'pending' ? 'bg-violet-500/20 text-violet-100' : proposal.status === 'applied' ? 'bg-emerald-500/20 text-emerald-100' : 'bg-slate-700 text-slate-200'}`}>
              {proposal.status === 'pending' ? 'En attente de validation' : proposal.status === 'applied' ? 'Appliquée' : 'Rejetée'}
            </span>
          </div>
          {proposal.rationale && <p className="text-sm text-slate-300">{proposal.rationale}</p>}

          <div className="grid lg:grid-cols-[1fr_1.6fr] gap-5">
            <div className="space-y-4">
              <div>
                <h4 className="font-tech font-bold text-xs uppercase tracking-wider text-slate-400 mb-2">Table des matières</h4>
                <ol className="space-y-1 text-sm">
                  {proposal.tableOfContents.map((t, i) => (
                    <li key={`${t.title}-${i}`} className={t.level > 1 ? 'pl-4 text-slate-300' : 'text-white font-semibold'}>
                      {t.title}
                    </li>
                  ))}
                </ol>
              </div>
              {proposal.merges.length > 0 && (
                <div>
                  <h4 className="font-tech font-bold text-xs uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-1.5">
                    <Merge className="w-3.5 h-3.5" /> Fusions de paragraphes ({proposal.merges.length})
                  </h4>
                  <ul className="space-y-1.5 text-xs text-slate-300">
                    {proposal.merges.map((m, i) => (
                      <li key={i} className="p-2 rounded-lg bg-slate-950/70 border border-white/10">
                        {m.reason}
                        <span className="block text-slate-500 mt-0.5">{m.blockIds.map((id) => `« ${textOf(id).slice(0, 50)}… »`).join(' + ')}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {proposal.splits.length > 0 && (
                <div>
                  <h4 className="font-tech font-bold text-xs uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-1.5">
                    <Split className="w-3.5 h-3.5" /> Divisions de paragraphes ({proposal.splits.length})
                  </h4>
                  <ul className="space-y-1.5 text-xs text-slate-300">
                    {proposal.splits.map((s, i) => (
                      <li key={i} className="p-2 rounded-lg bg-slate-950/70 border border-white/10">
                        {s.reason}
                        <span className="block text-slate-500 mt-0.5">« {textOf(s.blockId).slice(0, 70)}… »</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            <div className="space-y-3">
              <div className="inline-flex p-1 rounded-lg bg-slate-950 border border-white/10 text-xs font-tech font-bold uppercase">
                <button type="button" onClick={() => setView('proposal')} aria-pressed={view === 'proposal'} className={`px-3 py-1 rounded ${view === 'proposal' ? 'bg-violet-500/25 text-white' : 'text-slate-400'}`}>
                  Aperçu proposé
                </button>
                <button type="button" onClick={() => setView('current')} aria-pressed={view === 'current'} className={`px-3 py-1 rounded ${view === 'current' ? 'bg-violet-500/25 text-white' : 'text-slate-400'}`}>
                  Version actuelle
                </button>
              </div>
              <BlockPreview blocks={view === 'proposal' ? proposal.proposedBlocks : current} />
            </div>
          </div>

          {proposal.status === 'pending' && (
            <div className="flex flex-wrap gap-2 pt-1">
              <button type="button" disabled={busy} onClick={() => void decide('apply')} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl font-tech font-bold text-xs uppercase tracking-wider text-slate-950 bg-gradient-to-r from-violet-300 to-cyan-300 disabled:opacity-50">
                <Check className="w-4 h-4" /> Appliquer la structure
              </button>
              <button type="button" disabled={busy} onClick={() => void decide('reject')} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-rose-400/50 text-rose-100 font-tech font-bold text-xs uppercase tracking-wider disabled:opacity-50">
                <X className="w-4 h-4" /> Rejeter
              </button>
            </div>
          )}
        </section>
      )}

      <h3 className="font-tech font-bold text-xs uppercase tracking-[0.2em] text-violet-300 pt-2">2. Structuration des données</h3>
      <TaskBar payload={payload} tasks={['structuring']} label="Structurer les données" launching={launching} onLaunch={() => void run({ tasks: ['structuring'], scope: toScope(useApp.getState().selection) })} onRetry={() => void run({ tasks: ['structuring'], scope: toScope(useApp.getState().selection) })} target={describeSelection(selection, current)} />
      <StructuredDataPanel docId={docId} payload={payload} />
    </div>
  );
}
