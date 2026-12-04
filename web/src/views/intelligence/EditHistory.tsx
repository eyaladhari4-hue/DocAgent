import { History } from 'lucide-react';
import { useMemo } from 'react';
import { CATEGORY_LABEL, OPERATION_LABEL, paragraphLabel } from '../../lib/segments';
import type { AnalysisPayload } from '../../types';

interface Entry {
  at: string;
  label: string;
  detail: string;
  status: string;
}

const STATUS = { accepted: 'Acceptée', rejected: 'Rejetée', manually_edited: 'Modifiée manuellement', pending: 'En attente', applied: 'Appliquée' } as const;

export function EditHistory({ payload }: { payload: AnalysisPayload }) {
  const entries = useMemo(() => {
    const index = (blockId: string) => {
      const i = payload.workingBlocks.findIndex((b) => b.id === blockId);
      return i >= 0 ? paragraphLabel(i) : '—';
    };
    const out: Entry[] = [];
    for (const c of [...payload.analysis.changes, ...payload.analysis.archivedChanges]) {
      if (c.status === 'pending' || !c.decidedAt) continue;
      out.push({ at: c.decidedAt, label: `Correction · ${CATEGORY_LABEL[c.category]}`, detail: `« ${c.original} » → « ${c.status === 'manually_edited' ? (c.editedText ?? c.proposed) : c.proposed} »`, status: STATUS[c.status] });
    }
    for (const e of payload.analysis.targetedEdits) {
      if (e.status === 'pending' || !e.decidedAt) continue;
      out.push({ at: e.decidedAt, label: `${OPERATION_LABEL[e.operation]} · ${index(e.blockId)}`, detail: e.instruction, status: STATUS[e.status] });
    }
    const r = payload.analysis.restructure;
    if (r && r.status !== 'pending' && r.decidedAt) out.push({ at: r.decidedAt, label: 'Structure du document', detail: `${r.tableOfContents.length} titre(s) proposés`, status: r.status === 'applied' ? STATUS.applied : STATUS.rejected });
    for (const [blockId] of Object.entries(payload.analysis.blockOverrides)) {
      if (payload.analysis.targetedEdits.some((e) => e.blockId === blockId && (e.status === 'accepted' || e.status === 'manually_edited'))) continue;
      out.push({ at: '', label: `Édition manuelle · ${index(blockId)}`, detail: 'Texte du paragraphe réécrit à la main', status: 'Appliquée' });
    }
    return out.sort((a, b) => b.at.localeCompare(a.at));
  }, [payload]);

  return (
    <section className="rounded-2xl bg-[#0B121E]/95 border border-white/10 p-5 space-y-2" id="edit-history">
      <h3 className="font-tech font-bold text-sm uppercase tracking-wider text-slate-300 flex items-center gap-2">
        <History className="w-4 h-4" /> Journal des modifications ({entries.length})
      </h3>
      {entries.length === 0 ? (
        <p className="text-xs text-slate-500">Aucune modification appliquée : le document de travail est identique à l’original.</p>
      ) : (
        <ol className="space-y-1.5 max-h-64 overflow-y-auto pr-1">
          {entries.map((e, i) => (
            <li key={i} className="text-xs p-2 rounded-lg bg-[#070C16] border border-white/10">
              <div className="flex justify-between gap-2">
                <span className="font-tech font-bold uppercase tracking-wider text-cyan-200">{e.label}</span>
                <span className="text-slate-400 shrink-0">
                  {e.status}
                  {e.at ? ` · ${new Date(e.at).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}
                </span>
              </div>
              <p className="text-slate-300 truncate">{e.detail}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
