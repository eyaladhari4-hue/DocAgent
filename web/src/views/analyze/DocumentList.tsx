import { Download, FileText, LoaderCircle, ScanText, Trash, TriangleExclamationPoint } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import { formatBytes } from '../../lib/hooks';
import { errorText, useApp } from '../../store/app';
import type { Workspace } from '../../types';

export function DocumentList({ workspace }: { workspace: Workspace }) {
  const { documents: all, active: activeIds, activate, removeDocument, notify, analyses } = useApp();
  const documents = all.filter((d) => d.workspace === workspace);
  const activeDocumentId = activeIds[workspace];
  const [busy, setBusy] = useState<string | null>(null);
  if (documents.length === 0) return null;

  return (
    <ul className="grid gap-2.5" aria-label="Documents importés">
      {documents.map((d) => {
        const active = d.id === activeDocumentId;
        const status = analyses[d.id]?.analysis.status;
        return (
          <li key={d.id}>
            <div
              className={`flex flex-wrap items-center gap-3 px-4 py-3 rounded-xl border transition-all ${active ? 'bg-cyan-500/10 border-cyan-400/50 shadow-[0_0_18px_rgba(0,240,255,0.12)]' : 'bg-slate-950/70 border-white/10'}`}
            >
              <button type="button" onClick={() => activate(workspace, d.id)} className="flex items-center gap-3 flex-1 min-w-0 text-left" aria-pressed={active}>
                <span className={`w-9 h-9 shrink-0 rounded-lg flex items-center justify-center border ${active ? 'border-cyan-400/60 text-cyan-300' : 'border-white/15 text-slate-400'}`}>
                  <FileText className="w-4 h-4" />
                </span>
                <span className="min-w-0">
                  <span className="block font-semibold text-sm text-white truncate">{d.filename}</span>
                  <span className="block text-[11px] font-tech uppercase tracking-wider text-slate-400">
                    {d.ext.toUpperCase()} · {formatBytes(d.size)} · {d.pageCount ? `${d.pageCount} p.` : 'pagination n/d'} · {d.metadata.wordCount} mots · {d.headings.length} titre(s)
                    {d.layout === 'unstructured' ? ' · texte non structuré' : ''}
                    {d.copiedFrom ? ` · copie depuis ${d.copiedFrom.workspace === 'analyze' ? 'Analyser' : 'Intelligence documentaire'}` : ''}
                    {status && status !== 'idle' ? ` · ${status === 'running' ? 'traitement en cours' : status === 'done' ? 'traité' : status === 'partial' ? 'traitement partiel' : 'échec'}` : ''}
                  </span>
                </span>
              </button>
              {d.metadata.ocrUsed && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-tech uppercase border border-purple-400/40 text-purple-200 bg-purple-500/10" title={`OCR sur les pages ${d.metadata.ocrPages.join(', ')}`}>
                  <ScanText className="w-3 h-3" /> OCR {d.metadata.ocrConfidence !== undefined ? `${d.metadata.ocrConfidence}%` : ''}
                </span>
              )}
              <button type="button" title="Télécharger l’original (inchangé)" aria-label={`Télécharger l’original de ${d.filename}`} onClick={() => api.downloadOriginal(d.id).catch((e) => notify('error', errorText(e)))} className="p-2 rounded-lg border border-white/10 text-slate-300 hover:text-white hover:border-cyan-400/50">
                <Download className="w-4 h-4" />
              </button>
              <button
                type="button"
                title="Supprimer"
                aria-label={`Supprimer ${d.filename}`}
                disabled={busy === d.id || status === 'running'}
                onClick={async () => {
                  if (!window.confirm(`Supprimer « ${d.filename} » et ses résultats ?`)) return;
                  setBusy(d.id);
                  try {
                    await removeDocument(d.id);
                    notify('info', `« ${d.filename} » supprimé.`);
                  } catch (e) {
                    notify('error', errorText(e));
                  } finally {
                    setBusy(null);
                  }
                }}
                className="p-2 rounded-lg border border-white/10 text-slate-300 hover:text-rose-300 hover:border-rose-400/50 disabled:opacity-40"
              >
                {busy === d.id ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Trash className="w-4 h-4" />}
              </button>
            </div>
            {d.metadata.warnings.length > 0 && active && (
              <ul className="mt-1.5 ml-4 space-y-1">
                {d.metadata.warnings.map((w) => (
                  <li key={w} className="flex items-start gap-1.5 text-xs text-amber-200">
                    <TriangleExclamationPoint className="w-3.5 h-3.5 mt-0.5 shrink-0" /> {w}
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}
