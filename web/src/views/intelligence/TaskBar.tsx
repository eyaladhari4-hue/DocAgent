import { LoaderCircle, Play } from 'lucide-react';
import type { ReactNode } from 'react';
import type { AnalysisPayload, TaskName } from '../../types';
import { TaskProgress } from '../analyze/TaskProgress';

export function TaskBar({ payload, tasks, label, onLaunch, launching, children, onRetry, target }: { payload: AnalysisPayload; tasks: TaskName[]; label: string; onLaunch: () => void; launching: boolean; children?: ReactNode; onRetry: (task: TaskName) => void; target?: string }) {
  const running = tasks.some((t) => payload.analysis.tasks[t].status === 'running');
  const busy = payload.analysis.status === 'running';
  const touched = tasks.some((t) => payload.analysis.tasks[t].status !== 'pending');
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 p-4 rounded-2xl bg-slate-900/85 border border-white/10">
        <button
          type="button"
          onClick={onLaunch}
          disabled={launching || busy || !payload.llmConfigured}
          title={!payload.llmConfigured ? 'Aucune clé GROQ_API_KEY configurée sur le serveur' : busy && !running ? 'Un autre traitement est en cours sur ce document : patientez.' : undefined}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl font-tech font-bold text-sm uppercase tracking-wider text-slate-950 shadow-[0_0_20px_rgba(var(--accent-rgb),0.35)] disabled:opacity-50"
          style={{ background: 'linear-gradient(90deg, var(--scan-color), #FFD700)' }}
        >
          {launching || busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
          {running ? 'Traitement en cours…' : busy ? 'Autre traitement en cours…' : label}
        </button>
        {target && <span className="text-xs text-slate-400">Cible : <strong className="text-slate-200">{target}</strong></span>}
        {children}
      </div>
      {touched && <TaskProgress analysis={payload.analysis} only={tasks} onRetry={onRetry} />}
    </div>
  );
}
