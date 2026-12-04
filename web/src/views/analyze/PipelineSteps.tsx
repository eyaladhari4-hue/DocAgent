import { Ban, CircleCheck, CircleDashed, CircleX, LoaderCircle, SkipForward } from 'lucide-react';
import type { PipelineRun, PipelineStepStatus } from '../../types';

const STATUS_TEXT: Record<PipelineStepStatus, string> = {
  pending: 'en attente',
  running: 'en cours',
  done: 'terminée',
  failed: 'échouée',
  skipped: 'non exécutée',
  cancelled: 'annulée',
};

const STATUS_STYLE: Record<PipelineStepStatus, string> = {
  pending: 'border-white/10 text-slate-500',
  running: 'border-cyan-400/50 text-cyan-200',
  done: 'border-emerald-400/40 text-emerald-200',
  failed: 'border-rose-400/50 text-rose-200',
  skipped: 'border-white/10 text-slate-500',
  cancelled: 'border-amber-400/40 text-amber-200',
};

function StatusIcon({ status }: { status: PipelineStepStatus }) {
  if (status === 'running') return <LoaderCircle className="w-3 h-3 animate-spin" aria-hidden="true" />;
  if (status === 'done') return <CircleCheck className="w-3 h-3" aria-hidden="true" />;
  if (status === 'failed') return <CircleX className="w-3 h-3" aria-hidden="true" />;
  if (status === 'cancelled') return <Ban className="w-3 h-3" aria-hidden="true" />;
  if (status === 'skipped') return <SkipForward className="w-3 h-3" aria-hidden="true" />;
  return <CircleDashed className="w-3 h-3" aria-hidden="true" />;
}

export function PipelineSteps({ run }: { run: PipelineRun }) {
  return (
    <ol className="flex flex-wrap items-center gap-1.5" aria-label="Étapes du traitement">
      {run.steps.map((step, index) => {
        const info = step.status === 'failed' ? step.error : step.detail;
        return (
          <li key={step.id} title={info} className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border bg-slate-950/60 text-[10px] font-tech uppercase tracking-wider ${STATUS_STYLE[step.status]}`}>
            <StatusIcon status={step.status} />
            <span>{step.label}</span>
            <span className="sr-only">
              {`, étape ${index + 1} sur ${run.steps.length}, ${STATUS_TEXT[step.status]}${info ? ` : ${info}` : ''}`}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
