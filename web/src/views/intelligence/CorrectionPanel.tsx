import { Check, PencilLine, RotateCcw, Save, WandSparkles, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api/client';
import { useTaskRunner } from '../../lib/hooks';
import { VOICE_EVENT } from '../../lib/voiceCommands';
import { CATEGORY_LABEL, finalBlocks, paragraphLabel, STATUS_LABEL, TONE_LABEL } from '../../lib/segments';
import { errorText, useApp } from '../../store/app';
import type { AnalysisPayload, Change, VoiceCommand } from '../../types';
import { TaskBar } from './TaskBar';
import { describeSelection, toScope, useIntelligenceUi } from './ui';

function ChangeItem({ docId, change, label, focused }: { docId: string; change: Change; label: string; focused: boolean }) {
  const { setAnalysis, notify, setSelection } = useApp();
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [focused]);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(change.editedText ?? change.proposed);
  const decide = async (action: 'accept' | 'reject' | 'edit' | 'reset') => {
    try {
      setAnalysis(docId, await api.decide(docId, change.id, action, action === 'edit' ? text : undefined));
      setEditing(false);
    } catch (e) {
      notify('error', errorText(e));
    }
  };
  return (
    <li ref={ref} className={`p-3 rounded-xl border text-sm space-y-2 ${focused ? 'ring-2 ring-cyan-300' : ''} ${change.status === 'pending' ? 'bg-slate-950/80 border-cyan-400/25' : 'bg-slate-950/50 border-white/10'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-tech uppercase tracking-wider text-[10px] text-cyan-300">{CATEGORY_LABEL[change.category]}</span>
        <button type="button" onClick={() => setSelection({ kind: 'blocks', blockIds: [change.blockId] })} className="text-[10px] text-slate-400 hover:text-cyan-200" title="Afficher le paragraphe dans le document 3D">
          {[label, change.section, change.page ? `p.${change.page}` : '', change.confidence !== null ? `confiance ${Math.round(change.confidence * 100)} %` : ''].filter(Boolean).join(' · ')}
        </button>
      </div>
      <div className="grid sm:grid-cols-2 gap-2">
        <div className="p-2 rounded-lg bg-rose-500/5 border border-rose-400/20">
          <div className="text-[10px] font-tech uppercase text-rose-300 mb-0.5">Original</div>
          <div className="text-rose-200">{change.original}</div>
        </div>
        <div className="p-2 rounded-lg bg-emerald-500/5 border border-emerald-400/20">
          <div className="text-[10px] font-tech uppercase text-emerald-300 mb-0.5">Proposition</div>
          {editing ? (
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} aria-label="Modifier la correction" className="w-full bg-slate-950 border border-white/10 rounded px-2 py-1 text-white text-sm" />
          ) : (
            <div className="text-emerald-200">{change.editedText ?? change.proposed}</div>
          )}
        </div>
      </div>
      {change.explanation && <p className="text-xs text-slate-400">{change.explanation}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[10px] font-tech uppercase text-slate-400">{STATUS_LABEL[change.status]}</span>
        <span className="flex flex-wrap gap-1.5 text-xs">
          {editing ? (
            <>
              <button type="button" onClick={() => void decide('edit')} className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-400/40 text-emerald-200">
                <Save className="w-3 h-3" /> Valider
              </button>
              <button type="button" onClick={() => setEditing(false)} className="px-2 py-0.5 rounded border border-white/15 text-slate-300">
                Annuler
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => void decide('accept')} disabled={change.status === 'accepted'} className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-emerald-400/40 text-emerald-200 hover:bg-emerald-500/10 disabled:opacity-40">
                <Check className="w-3 h-3" /> Accepter
              </button>
              <button type="button" onClick={() => void decide('reject')} disabled={change.status === 'rejected'} className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-400/40 text-rose-200 hover:bg-rose-500/10 disabled:opacity-40">
                <X className="w-3 h-3" /> Rejeter
              </button>
              <button type="button" onClick={() => setEditing(true)} className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-white/15 text-slate-300 hover:text-white">
                <PencilLine className="w-3 h-3" /> Modifier
              </button>
              {change.status !== 'pending' && (
                <button type="button" onClick={() => void decide('reset')} className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-white/15 text-slate-300 hover:text-white">
                  <RotateCcw className="w-3 h-3" /> Remettre en attente
                </button>
              )}
            </>
          )}
        </span>
      </div>
    </li>
  );
}

export function CorrectionPanel({ docId, payload }: { docId: string; payload: AnalysisPayload }) {
  const { setAnalysis, notify, selection } = useApp();
  const { focusChangeId } = useIntelligenceUi();
  const { run, launching } = useTaskRunner(docId);
  const [filter, setFilter] = useState<'all' | Change['status']>('all');
  const { changes } = payload.analysis;
  const visible = filter === 'all' ? changes : changes.filter((c) => c.status === filter);
  const blocks = useMemo(() => finalBlocks(payload), [payload]);
  const labelOf = (blockId: string) => {
    const i = payload.workingBlocks.findIndex((b) => b.id === blockId);
    return i >= 0 ? paragraphLabel(i) : '';
  };
  const launch = () => void run({ tasks: ['correction'], scope: toScope(useApp.getState().selection) });
  const launchRef = useRef(launch);
  launchRef.current = launch;

  useEffect(() => {
    const onVoice = (e: Event) => {
      if ((e as CustomEvent<VoiceCommand['action']>).detail === 'correct_selection' && useApp.getState().intelligenceMode === 'correction') launchRef.current();
    };
    window.addEventListener(VOICE_EVENT, onVoice);
    return () => window.removeEventListener(VOICE_EVENT, onVoice);
  }, []);

  const bulk = async (action: 'accept_all' | 'reject_all' | 'reset_all') => {
    try {
      setAnalysis(docId, await api.bulk(docId, action));
    } catch (e) {
      notify('error', errorText(e));
    }
  };

  return (
    <div className="space-y-4">
      <TaskBar payload={payload} tasks={['correction']} label="Lancer la correction intelligente" launching={launching} onLaunch={launch} onRetry={launch} target={describeSelection(selection, blocks)}>
        <span className="text-xs text-slate-400">Ton : {TONE_LABEL[payload.analysis.tone]} (réglable dans Révision et comparaison)</span>
      </TaskBar>

      <section className="rounded-2xl bg-[#0B121E]/95 border border-cyan-400/30 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-tech font-bold text-sm uppercase tracking-wider text-cyan-300 flex items-center gap-2">
            <WandSparkles className="w-4 h-4" /> Suggestions ({changes.length})
          </h3>
          <span className="text-xs text-slate-400" id="correction-counters">
            {payload.counts.pending} en attente · {payload.counts.accepted} acceptée(s) · {payload.counts.manually_edited} modifiée(s) · {payload.counts.rejected} rejetée(s)
          </span>
        </div>
        {changes.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} aria-label="Filtrer par statut" className="rounded-lg bg-slate-950 border border-white/15 px-2 py-1 text-xs text-white">
              <option value="all">Toutes</option>
              <option value="pending">En attente</option>
              <option value="accepted">Acceptées</option>
              <option value="manually_edited">Modifiées</option>
              <option value="rejected">Rejetées</option>
            </select>
            <button type="button" disabled={payload.counts.pending === 0} onClick={() => void bulk('accept_all')} className="px-2.5 py-1 rounded-lg border border-emerald-400/40 text-emerald-200 text-xs font-tech font-bold uppercase disabled:opacity-40">
              Tout accepter
            </button>
            <button type="button" disabled={payload.counts.pending === 0} onClick={() => void bulk('reject_all')} className="px-2.5 py-1 rounded-lg border border-rose-400/40 text-rose-200 text-xs font-tech font-bold uppercase disabled:opacity-40">
              Tout rejeter
            </button>
            <button type="button" onClick={() => void bulk('reset_all')} className="px-2.5 py-1 rounded-lg border border-white/15 text-slate-300 text-xs font-tech font-bold uppercase">
              Tout remettre en attente
            </button>
          </div>
        )}
        {changes.length === 0 ? (
          <p className="text-sm text-slate-400">{payload.analysis.tasks.correction.status === 'done' ? 'Aucune faute ni tournure à corriger n’a été détectée dans la cible.' : 'Lancez la correction pour obtenir les suggestions. Chacune reste en attente jusqu’à votre décision.'}</p>
        ) : (
          <ul className="space-y-2 max-h-[620px] overflow-y-auto pr-1">
            {visible.map((c) => (
              <ChangeItem key={`${c.id}-${c.status}`} docId={docId} change={c} label={labelOf(c.blockId)} focused={focusChangeId === c.id} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
