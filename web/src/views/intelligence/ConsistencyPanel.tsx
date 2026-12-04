import { CircleCheck, PencilLine, RotateCcw, Save, TriangleExclamationPoint } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '../../api/client';
import { useTaskRunner } from '../../lib/hooks';
import { finalBlocks, ISSUE_LABEL, ISSUE_STATUS_LABEL } from '../../lib/segments';
import { errorText, useApp } from '../../store/app';
import type { AnalysisPayload, ConsistencyIssue, IssueKind } from '../../types';
import { TaskBar } from './TaskBar';
import { describeSelection, toScope } from './ui';

const where = (r: { section?: string; page?: number }) => [r.section, r.page ? `p.${r.page}` : ''].filter(Boolean).join(' · ');

function IssueCard({ docId, payload, issue }: { docId: string; payload: AnalysisPayload; issue: ConsistencyIssue }) {
  const { setAnalysis, notify, setSelection } = useApp();
  const [note, setNote] = useState(issue.resolution ?? '');
  const [editPassage, setEditPassage] = useState(false);
  const block = useMemo(() => finalBlocks(payload).find((b) => b.id === issue.location.blockId) ?? null, [payload, issue.location.blockId]);
  const [text, setText] = useState(block?.text ?? '');

  const setStatus = async (status: ConsistencyIssue['status'], resolution?: string) => {
    try {
      setAnalysis(docId, await api.setIssueStatus(docId, issue.id, status, resolution));
    } catch (e) {
      notify('error', errorText(e));
    }
  };
  const savePassage = async () => {
    if (!block) return;
    try {
      setAnalysis(docId, await api.setBlock(docId, block.id, text));
      await setStatus('resolved', note.trim() || 'Passage corrigé manuellement.');
      setEditPassage(false);
      notify('success', 'Passage corrigé et incohérence marquée comme résolue.');
    } catch (e) {
      notify('error', errorText(e));
    }
  };

  return (
    <li className={`p-4 rounded-2xl border space-y-2 bg-slate-950/80 ${issue.status === 'resolved' ? 'border-emerald-400/30' : issue.status === 'dismissed' ? 'border-white/10 opacity-60' : issue.certainty === 'confirmed' ? 'border-orange-500/60 shadow-[0_0_18px_rgba(234,88,12,0.18)]' : 'border-amber-400/50'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-tech uppercase tracking-wider text-[11px] text-amber-300">{ISSUE_LABEL[issue.kind]}</span>
        <span className="flex gap-1.5 text-[10px] font-tech uppercase">
          <span className={`px-1.5 py-0.5 rounded ${issue.certainty === 'confirmed' ? 'bg-orange-500/25 text-orange-100' : 'bg-amber-500/20 text-amber-100'}`}>
            {issue.certainty === 'confirmed' ? 'Incohérence confirmée' : 'Vérification humaine requise'} · {Math.round(issue.confidence * 100)} %
          </span>
          <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">{ISSUE_STATUS_LABEL[issue.status]}</span>
        </span>
      </div>
      <p className="text-sm text-amber-50">{issue.description}</p>
      <blockquote onClick={() => setSelection({ kind: 'blocks', blockIds: [issue.location.blockId] })} title="Afficher dans le document 3D" className="cursor-pointer border-l-2 border-amber-400/60 pl-2 text-sm text-slate-300 italic hover:text-white">
        « {issue.originalText} »{where(issue.location) && <span className="not-italic text-slate-500"> — {where(issue.location)}</span>}
      </blockquote>
      {issue.evidence.map((ev) => (
        <blockquote key={ev.text} className="border-l-2 border-slate-500 pl-2 text-sm text-slate-400 italic">
          Preuve : « {ev.text} »{where(ev) && <span className="not-italic text-slate-500"> — {where(ev)}</span>}
        </blockquote>
      ))}
      {issue.suggestedResolution && <p className="text-sm text-slate-300">💡 Piste proposée (non appliquée) : {issue.suggestedResolution}</p>}
      {issue.status === 'resolved' && issue.resolution && <p className="text-sm text-emerald-200">✔ Résolution : {issue.resolution}</p>}

      {issue.status !== 'resolved' && (
        <div className="space-y-2 pt-1">
          <input value={note} onChange={(e) => setNote(e.target.value.slice(0, 500))} placeholder="Note de résolution (facultatif)" aria-label="Note de résolution" className="w-full rounded-lg bg-slate-900 border border-white/10 px-2.5 py-1.5 text-sm text-white focus:outline-none focus:border-emerald-400/50" />
          {editPassage && block && (
            <div className="space-y-2">
              <textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} aria-label="Corriger le passage" className="w-full rounded-lg bg-slate-900 border border-amber-400/40 px-2.5 py-1.5 text-sm text-white focus:outline-none" />
              <button type="button" disabled={text === block.text} onClick={() => void savePassage()} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-emerald-400/50 text-emerald-100 text-xs font-tech font-bold uppercase disabled:opacity-40">
                <Save className="w-3.5 h-3.5" /> Enregistrer le passage corrigé
              </button>
            </div>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-1.5 text-xs">
        {issue.status !== 'resolved' && (
          <button type="button" onClick={() => void setStatus('resolved', note.trim() || undefined)} className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-400/40 text-emerald-200 hover:bg-emerald-500/10">
            <CircleCheck className="w-3.5 h-3.5" /> Marquer comme résolue
          </button>
        )}
        {issue.status !== 'resolved' && block && (
          <button
            type="button"
            onClick={() => {
              setText(block.text);
              setEditPassage((v) => !v);
            }}
            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-amber-400/40 text-amber-200 hover:bg-amber-500/10"
          >
            <PencilLine className="w-3.5 h-3.5" /> Corriger le passage
          </button>
        )}
        {issue.status === 'open' && (
          <button type="button" onClick={() => void setStatus('acknowledged')} className="px-2 py-1 rounded border border-white/15 text-slate-300 hover:text-white">
            Prendre en compte
          </button>
        )}
        {issue.status !== 'dismissed' && issue.status !== 'resolved' && (
          <button type="button" onClick={() => void setStatus('dismissed')} className="px-2 py-1 rounded border border-white/15 text-slate-300 hover:text-white">
            Ignorer
          </button>
        )}
        {issue.status !== 'open' && (
          <button type="button" onClick={() => void setStatus('open')} className="inline-flex items-center gap-1 px-2 py-1 rounded border border-white/15 text-slate-300 hover:text-white">
            <RotateCcw className="w-3 h-3" /> Rouvrir
          </button>
        )}
      </div>
    </li>
  );
}

export function ConsistencyPanel({ docId, payload }: { docId: string; payload: AnalysisPayload }) {
  const { run, launching } = useTaskRunner(docId);
  const selection = useApp((s) => s.selection);
  const launch = () => void run({ tasks: ['consistency'], scope: toScope(useApp.getState().selection) });
  const [kind, setKind] = useState<'all' | IssueKind>('all');
  const [status, setStatus] = useState<'all' | ConsistencyIssue['status']>('all');
  const issues = payload.analysis.issues.filter((i) => (kind === 'all' || i.kind === kind) && (status === 'all' || i.status === status));
  const kinds = [...new Set(payload.analysis.issues.map((i) => i.kind))];
  const open = payload.analysis.issues.filter((i) => i.status === 'open').length;

  return (
    <div className="space-y-5">
      <TaskBar payload={payload} tasks={['consistency']} label="Lancer le vérificateur de cohérence" launching={launching} onLaunch={launch} onRetry={launch} target={describeSelection(selection, finalBlocks(payload))} />
      <section className="rounded-2xl bg-[#0B1121]/95 border border-amber-400/30 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-tech font-bold text-sm uppercase tracking-wider text-amber-300 flex items-center gap-2">
            <TriangleExclamationPoint className="w-4 h-4" /> Incohérences détectées ({payload.analysis.issues.length}, dont {open} ouverte(s))
          </h3>
          {payload.analysis.issues.length > 0 && (
            <div className="flex gap-2">
              <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label="Filtrer par type" className="rounded-lg bg-slate-950 border border-white/15 px-2 py-1 text-xs text-white">
                <option value="all">Tous les types</option>
                {kinds.map((k) => (
                  <option key={k} value={k}>
                    {ISSUE_LABEL[k]}
                  </option>
                ))}
              </select>
              <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Filtrer par statut" className="rounded-lg bg-slate-950 border border-white/15 px-2 py-1 text-xs text-white">
                <option value="all">Tous les statuts</option>
                {(Object.keys(ISSUE_STATUS_LABEL) as ConsistencyIssue['status'][]).map((s) => (
                  <option key={s} value={s}>
                    {ISSUE_STATUS_LABEL[s]}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
        <p className="text-xs text-slate-400">Contradictions, dates, chiffres, noms, identifiants, termes, informations répétées ou manquantes et renvois sont comparés entre les passages, avec preuves citées. Aucune incohérence n’est corrigée automatiquement : chaque point est résolu par vous.</p>
        {payload.analysis.issues.length === 0 ? (
          <p className="text-sm text-slate-400">{payload.analysis.tasks.consistency.status === 'done' ? 'Aucune incohérence détectée.' : 'Lancez le vérificateur pour contrôler la cohérence de la cible.'}</p>
        ) : (
          <ul className="space-y-3">
            {issues.map((i) => (
              <IssueCard key={`${i.id}-${i.status}`} docId={docId} payload={payload} issue={i} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
