import { FileText, LoaderCircle, RotateCcw, ShieldAlert, ShieldCheck, ShieldQuestion, ShieldX } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ScanStatus } from '../../types';

export type ChipStatus = ScanStatus | 'uploading';

export interface ScanEntry {
  key: string;
  filename: string;
  status: ChipStatus;
  documentId?: string;
  threat?: string | null;
  message?: string;
  retrying?: boolean;
}

const CHIP: Record<ChipStatus, { label: string; icon: ReactNode; tone: string }> = {
  uploading: { label: 'Envoi et analyse de sécurité en cours…', icon: <LoaderCircle className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />, tone: 'border-cyan-400/50 text-cyan-100 bg-cyan-500/10' },
  scanning: { label: 'Analyse de sécurité en cours…', icon: <LoaderCircle className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />, tone: 'border-cyan-400/50 text-cyan-100 bg-cyan-500/10' },
  clean: { label: 'Aucune menace détectée', icon: <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />, tone: 'border-emerald-400/50 text-emerald-200 bg-emerald-500/10' },
  not_applicable: { label: 'Texte collé : aucune analyse de fichier nécessaire', icon: <FileText className="w-3.5 h-3.5" aria-hidden="true" />, tone: 'border-white/15 text-slate-300 bg-slate-900/60' },
  infected: { label: 'Fichier bloqué : menace détectée', icon: <ShieldX className="w-3.5 h-3.5" aria-hidden="true" />, tone: 'border-amber-400/60 text-amber-100 bg-amber-500/10' },
  suspicious: { label: 'Fichier bloqué : contenu actif ou anormal', icon: <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />, tone: 'border-amber-400/60 text-amber-100 bg-amber-500/10' },
  scan_failed: { label: 'Analyse impossible, réessayez', icon: <ShieldQuestion className="w-3.5 h-3.5" aria-hidden="true" />, tone: 'border-amber-400/60 text-amber-100 bg-amber-500/10' },
  pending_scan: { label: 'Analyse en attente : antivirus indisponible', icon: <ShieldQuestion className="w-3.5 h-3.5" aria-hidden="true" />, tone: 'border-amber-400/60 text-amber-100 bg-amber-500/10' },
};

export const chipLabel = (status: ChipStatus): string => CHIP[status].label;

export function ScanChip({ entry, onRetry }: { entry: ScanEntry; onRetry?: (entry: ScanEntry) => void }) {
  const chip = CHIP[entry.status];
  const retryable = (entry.status === 'scan_failed' || entry.status === 'pending_scan') && entry.documentId && onRetry;
  return (
    <li className={`flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-xs ${chip.tone}`}>
      <span className="inline-flex items-center gap-1.5 font-tech font-bold uppercase tracking-wider">
        {chip.icon}
        {chip.label}
      </span>
      <span className="text-slate-300 truncate max-w-[220px]" title={entry.filename}>
        — {entry.filename}
      </span>
      {entry.message && entry.status !== 'clean' && entry.status !== 'uploading' && <span className="basis-full text-[11px] text-slate-300">{entry.message}</span>}
      {retryable && (
        <button type="button" disabled={entry.retrying} onClick={() => onRetry(entry)} className="ml-auto inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-lg border border-amber-300/50 font-tech font-bold uppercase disabled:opacity-60">
          {entry.retrying ? <LoaderCircle className="w-3 h-3 animate-spin" aria-hidden="true" /> : <RotateCcw className="w-3 h-3" aria-hidden="true" />} Réessayer
        </button>
      )}
    </li>
  );
}

export function SecurityStatusList({ entries, onRetry }: { entries: ScanEntry[]; onRetry?: (entry: ScanEntry) => void }) {
  if (entries.length === 0) return null;
  return (
    <div aria-live="polite" aria-label="État de sécurité des fichiers importés">
      <ul className="space-y-1.5">
        {entries.map((e) => (
          <ScanChip key={e.key} entry={e} onRetry={onRetry} />
        ))}
      </ul>
      <p className="mt-1.5 text-[10px] text-slate-500">Aucune analyse ne garantit à 100 % l’absence de danger : « Aucune menace détectée » signifie que l’antivirus et les contrôles de format n’ont rien trouvé.</p>
    </div>
  );
}
