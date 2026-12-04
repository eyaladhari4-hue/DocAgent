import { FileText } from 'lucide-react';
import type { DocumentSummary } from '../../types';

export const WORKSPACE_LABEL = { analyze: 'Analyser', intelligence: 'Intelligence documentaire' } as const;

export function DocumentPicker({ documents, value, onChange, label = 'Document', id }: { documents: DocumentSummary[]; value: string | null; onChange: (id: string | null) => void; label?: string; id?: string }) {
  if (documents.length === 0) return null;
  const groups = (['intelligence', 'analyze'] as const).map((w) => ({ w, docs: documents.filter((d) => d.workspace === w) })).filter((g) => g.docs.length);
  return (
    <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900/80 border border-white/15 text-xs font-tech uppercase tracking-wider text-slate-400">
      <FileText className="w-4 h-4 text-cyan-300" />
      <span className="hidden sm:inline">{label}</span>
      <select id={id} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} className="bg-transparent text-white normal-case tracking-normal font-sans text-sm max-w-[260px] truncate focus:outline-none" aria-label={label}>
        <option value="" className="bg-slate-900">
          — Choisir explicitement un document —
        </option>
        {groups.map((g) => (
          <optgroup key={g.w} label={WORKSPACE_LABEL[g.w]} className="bg-slate-900">
            {g.docs.map((d) => (
              <option key={d.id} value={d.id} className="bg-slate-900">
                {d.filename}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}
