import { Check, PencilLine, X } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import { charDiff, OPERATION_LABEL } from '../../lib/segments';
import { errorText, useApp } from '../../store/app';
import type { DiffSegment, TargetedEdit } from '../../types';

export function DiffText({ segments }: { segments: DiffSegment[] }) {
  return (
    <p className="text-sm leading-relaxed whitespace-pre-wrap">
      {segments.map((s, i) =>
        s.op === 'equal' ? (
          <span key={i} className="text-slate-200">
            {s.text}
          </span>
        ) : s.op === 'insert' ? (
          <ins key={i} className="no-underline bg-emerald-500/20 text-emerald-200 rounded px-0.5">
            {s.text}
          </ins>
        ) : (
          <del key={i} className="bg-rose-500/20 text-rose-300 rounded px-0.5">
            {s.text}
          </del>
        ),
      )}
    </p>
  );
}

const STATUS: Record<TargetedEdit['status'], string> = { pending: 'En attente de décision', accepted: 'Appliquée', rejected: 'Rejetée', manually_edited: 'Appliquée après modification' };

export function ProposalCard({ docId, edit }: { docId: string; edit: TargetedEdit }) {
  const { setAnalysis, notify } = useApp();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(edit.after);
  const [busy, setBusy] = useState(false);

  const decide = async (action: 'accept' | 'reject' | 'edit') => {
    setBusy(true);
    try {
      const res = await api.decideTargetedEdit(docId, edit.id, action, action === 'edit' ? text : undefined);
      setAnalysis(docId, res);
      setEditing(false);
      notify(action === 'reject' ? 'info' : 'success', action === 'reject' ? 'Proposition rejetée.' : 'Modification appliquée au document.');
    } catch (e) {
      notify('error', errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`p-4 rounded-2xl border space-y-3 ${edit.status === 'pending' ? 'bg-violet-500/5 border-violet-400/40' : 'bg-slate-950/70 border-white/10 opacity-80'}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-tech font-bold text-[11px] uppercase tracking-wider text-violet-200">
          {OPERATION_LABEL[edit.operation]} · « {edit.instruction} »
        </span>
        <span className="text-[10px] font-tech uppercase tracking-wider text-slate-400">
          {STATUS[edit.status]} · {new Date(edit.createdAt).toLocaleTimeString('fr-FR')}
        </span>
      </div>
      {edit.selection && <p className="text-xs text-slate-400">Passage sélectionné : « {edit.selection.text} »</p>}
      <DiffText segments={charDiff(edit.before, edit.status === 'manually_edited' ? (edit.editedText ?? edit.after) : edit.after)} />
      {edit.status === 'pending' &&
        (editing ? (
          <div className="space-y-2">
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} aria-label="Modifier la proposition" className="w-full rounded-xl bg-slate-950 border border-violet-400/40 px-3 py-2 text-sm text-white focus:outline-none" />
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={busy || !text.trim()} onClick={() => void decide('edit')} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-400/50 text-emerald-100 text-xs font-tech font-bold uppercase disabled:opacity-40">
                <Check className="w-3.5 h-3.5" /> Appliquer ma version
              </button>
              <button type="button" onClick={() => setEditing(false)} className="px-3 py-1.5 rounded-lg border border-white/15 text-slate-300 text-xs font-tech font-bold uppercase">
                Annuler
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => void decide('accept')} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-400/50 text-emerald-100 text-xs font-tech font-bold uppercase disabled:opacity-40">
              <Check className="w-3.5 h-3.5" /> Accepter
            </button>
            <button type="button" disabled={busy} onClick={() => void decide('reject')} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-400/50 text-rose-100 text-xs font-tech font-bold uppercase disabled:opacity-40">
              <X className="w-3.5 h-3.5" /> Rejeter
            </button>
            <button type="button" disabled={busy} onClick={() => setEditing(true)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/20 text-slate-200 text-xs font-tech font-bold uppercase disabled:opacity-40">
              <PencilLine className="w-3.5 h-3.5" /> Modifier avant d’appliquer
            </button>
          </div>
        ))}
    </div>
  );
}
