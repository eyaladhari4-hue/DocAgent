import { BookOpen, BrainCircuit, CircleCheck, CircleX, Layers, ListTree, LoaderCircle, RefreshCw, Square, TriangleExclamationPoint, WandSparkles } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { api } from '../../api/client';
import { errorText, useApp } from '../../store/app';
import type { AnalysisState, TaskName } from '../../types';
import { PipelineSteps } from './PipelineSteps';

export const TASK_META: Record<TaskName, { label: string; icon: ReactNode; color: string; bar: string }> = {
  comprehension: { label: 'Analyse générale', icon: <BrainCircuit className="w-4 h-4" />, color: 'text-sky-300', bar: 'bg-sky-400' },
  correction: { label: 'Correction intelligente', icon: <WandSparkles className="w-4 h-4" />, color: 'text-cyan-300', bar: 'bg-cyan-400' },
  consistency: { label: 'Vérificateur de cohérence', icon: <TriangleExclamationPoint className="w-4 h-4" />, color: 'text-amber-300', bar: 'bg-amber-400' },
  structuring: { label: 'Structuration des données', icon: <Layers className="w-4 h-4" />, color: 'text-purple-300', bar: 'bg-purple-400' },
  restructure: { label: 'Structure du document', icon: <ListTree className="w-4 h-4" />, color: 'text-violet-300', bar: 'bg-violet-400' },
  summary: { label: 'Synthèse instantanée', icon: <BookOpen className="w-4 h-4" />, color: 'text-emerald-300', bar: 'bg-emerald-400' },
};

export function TaskProgress({ analysis, onRetry, only, title = 'Service d’intelligence documentaire' }: { analysis: AnalysisState; onRetry: (task: TaskName) => void; only?: TaskName[]; title?: string }) {
  const runs = Object.values(analysis.tasks).filter((run) => (only ? only.includes(run.task) : run.status !== 'pending' || run.progress > 0));
  const setAnalysis = useApp((s) => s.setAnalysis);
  const notify = useApp((s) => s.notify);
  const [cancelling, setCancelling] = useState(false);
  const cancel = async () => {
    setCancelling(true);
    try {
      setAnalysis(analysis.documentId, await api.cancelTasks(analysis.documentId));
    } catch (e) {
      notify('error', errorText(e));
    } finally {
      setCancelling(false);
    }
  };
  return (
    <div className="rounded-2xl bg-slate-900/90 border border-cyan-400/30 p-5 space-y-3" aria-live="polite">
      <div className="flex items-center justify-between gap-2">
        <span className="font-tech font-bold text-sm uppercase tracking-widest text-cyan-300">{title}</span>
        <span className="flex items-center gap-2 text-xs font-tech uppercase tracking-wider text-slate-400">
          {analysis.status === 'running' ? 'Traitement en cours…' : analysis.status === 'done' ? 'Terminé' : analysis.status === 'partial' ? 'Terminé avec erreurs' : analysis.status === 'failed' ? 'Échec' : 'En attente'}
          {analysis.status === 'running' && (
            <button type="button" onClick={() => void cancel()} disabled={cancelling} className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-400/40 text-rose-200 hover:bg-rose-500/10 disabled:opacity-50">
              <Square className="w-3 h-3" aria-hidden="true" /> Annuler
            </button>
          )}
        </span>
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        {runs.map((run) => {
          const meta = TASK_META[run.task];
          return (
            <div key={run.task} className="rounded-xl bg-slate-950/80 border border-white/10 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className={`flex items-center gap-1.5 font-tech font-bold text-xs uppercase tracking-wider ${meta.color}`}>
                  {meta.icon} {meta.label}
                </span>
                {run.status === 'running' && <LoaderCircle className="w-4 h-4 animate-spin text-cyan-300" aria-label="en cours" />}
                {run.status === 'done' && <CircleCheck className="w-4 h-4 text-emerald-400" aria-label="terminé" />}
                {run.status === 'failed' && <CircleX className="w-4 h-4 text-rose-400" aria-label="échec" />}
              </div>
              <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden" role="progressbar" aria-valuenow={Math.round(run.progress * 100)} aria-valuemin={0} aria-valuemax={100}>
                <div className={`h-full ${run.status === 'failed' ? 'bg-rose-500' : meta.bar} transition-all duration-500`} style={{ width: `${run.status === 'done' ? 100 : Math.max(run.status === 'running' ? 6 : 0, run.progress * 100)}%` }} />
              </div>
              {analysis.pipelines?.[run.task] && <PipelineSteps run={analysis.pipelines[run.task]!} />}
              <div className="text-[11px] text-slate-400 min-h-[16px]">
                {run.status === 'failed' ? (
                  <span className="flex items-start justify-between gap-2 text-rose-300">
                    <span>{run.error}</span>
                    {analysis.status !== 'running' && (
                      <button type="button" onClick={() => onRetry(run.task)} className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-400/40 hover:bg-rose-500/10">
                        <RefreshCw className="w-3 h-3" /> Relancer
                      </button>
                    )}
                  </span>
                ) : (
                  (run.detail ?? (run.status === 'pending' ? 'En attente' : ''))
                )}
              </div>
            </div>
          );
        })}
      </div>
      {analysis.notes.length > 0 && (
        <ul className="text-[11px] text-slate-400 space-y-0.5 border-t border-white/10 pt-2">
          {analysis.notes.map((n) => (
            <li key={n}>• {n}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
