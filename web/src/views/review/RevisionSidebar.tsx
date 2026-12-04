import { Check, CheckCheck, ChevronLeft, ChevronRight, Download, FileDown, LoaderCircle, Pencil, RotateCcw, SlidersHorizontal, Target, TriangleExclamationPoint, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { CATEGORY_LABEL, charDiff, ISSUE_LABEL, STATUS_LABEL, TONE_LABEL } from '../../lib/segments';
import { errorText, useApp } from '../../store/app';
import type { AnalysisPayload, Change, DocumentSummary, ExportFormat, ExportMode, Tone } from '../../types';
import { AICrystal3D } from './AICrystal3D';

interface Props {
  docId: string;
  doc: DocumentSummary;
  payload: AnalysisPayload;
  ordered: Change[];
  focus: boolean;
  setFocus: (on: boolean) => void;
}

const TONES: Tone[] = ['formal', 'concise', 'creative'];

interface ExportOption {
  key: string;
  format: ExportFormat;
  mode: ExportMode;
  label: string;
  hint: string;
}

function exportOptions(doc: DocumentSummary): ExportOption[] {
  const out: ExportOption[] = [];
  if (doc.ext === 'docx') {
    out.push({ key: 'docx-preserved', format: 'docx', mode: 'preserved', label: 'DOCX · mise en forme d’origine', hint: 'Modification chirurgicale du fichier importé : styles, polices, tableaux, images, en-têtes et pieds de page conservés.' });
    out.push({ key: 'docx-rebuilt', format: 'docx', mode: 'reconstructed', label: 'DOCX reconstruit', hint: 'Nouveau document propre généré à partir du texte final.' });
  } else {
    out.push({ key: 'docx', format: 'docx', mode: 'reconstructed', label: 'DOCX reconstruit', hint: 'Document Word généré à partir du texte final.' });
  }
  if (doc.ext === 'pdf') out.push({ key: 'pdf-annotated', format: 'pdf', mode: 'annotated', label: 'PDF original annoté', hint: 'Le PDF importé, inchangé, avec une note par modification validée et par incohérence.' });
  out.push({ key: 'pdf', format: 'pdf', mode: 'reconstructed', label: 'PDF reconstruit', hint: 'Nouveau PDF mis en page à partir du texte final.' });
  out.push({ key: 'txt', format: 'txt', mode: 'auto', label: 'TXT', hint: 'Texte brut final.' });
  out.push({ key: 'md', format: 'md', mode: 'auto', label: 'Markdown', hint: 'Texte final structuré en Markdown.' });
  out.push({ key: 'json', format: 'json', mode: 'auto', label: 'JSON', hint: 'Texte final, décisions, incohérences, données et résumé.' });
  return out;
}

const MODE_TEXT: Record<string, string> = { preserved: 'mise en forme d’origine préservée', annotated: 'original annoté', reconstructed: 'export reconstruit', generated: 'export généré' };

export function RevisionSidebar({ docId, doc, payload, ordered, focus, setFocus }: Props) {
  const { activeChangeId, setActiveChange, setAnalysis, notify, activeIssueId, setActiveIssue } = useApp();
  const { analysis, counts, metrics } = payload;
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState('');
  const active = ordered.find((c) => c.id === activeChangeId) ?? null;
  const index = active ? ordered.indexOf(active) : -1;
  const running = analysis.status === 'running';

  useEffect(() => {
    setEditing(false);
    setEditText(active ? (active.editedText ?? active.proposed) : '');
  }, [active?.id]);

  const run = async (key: string, task: () => Promise<AnalysisPayload | void>) => {
    setBusy(key);
    try {
      const res = await task();
      if (res) setAnalysis(docId, res);
    } catch (e) {
      notify('error', errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const decide = (action: 'accept' | 'reject' | 'reset' | 'edit', text?: string) =>
    active &&
    run(action, async () => {
      const res = await api.decide(docId, active.id, action, text);
      setEditing(false);
      if (focus && action !== 'reset' && index < ordered.length - 1) setActiveChange(ordered[index + 1].id);
      return res;
    });

  const go = (delta: number) => {
    if (ordered.length === 0) return;
    const next = index < 0 ? 0 : Math.min(ordered.length - 1, Math.max(0, index + delta));
    setActiveChange(ordered[next].id);
  };

  const exportAs = (option: ExportOption) =>
    run(`export-${option.key}`, async () => {
      const { filename, mode } = await api.exportDocument(docId, option.format, option.mode);
      notify('success', `« ${filename} » généré à partir de vos décisions et vérifié (${MODE_TEXT[mode ?? 'generated'] ?? 'export'}).`);
    });

  const setTone = (tone: Tone) =>
    run('tone', async () => {
      const res = await api.setTone(docId, tone);
      notify('info', `Ton « ${TONE_LABEL[tone]} » : la correction est relancée, vos décisions déjà prises sont conservées.`);
      return res;
    });

  return (
    <aside className="space-y-4" aria-label="Rapport de révision et actions">
      <div className="rounded-2xl bg-[#0B1121]/90 border border-violet-400/30 p-4">
        <AICrystal3D scanning={running} />
        <div className="text-center -mt-2">
          <div className="font-tech font-bold text-xs uppercase tracking-[0.25em] text-violet-200">{running ? 'Analyse IA en cours…' : 'Révision IA prête'}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">
            {metrics.highlights.syntacticRewrites} réécriture(s) syntaxique(s) · {metrics.highlights.clarityRewrites} de clarté · {metrics.highlights.manualEdits} édition(s) libre(s)
          </div>
        </div>
      </div>

      <section className="rounded-2xl bg-[#0B1121]/90 border border-white/10 p-4 space-y-2.5" id="tone-dial">
        <h3 className="font-tech font-bold text-xs uppercase tracking-[0.2em] text-slate-300 flex items-center gap-1.5">
          <SlidersHorizontal className="w-3.5 h-3.5" /> Tone Dial · ton de la correction
        </h3>
        <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Ton de la correction">
          {TONES.map((t) => (
            <button key={t} type="button" role="radio" aria-checked={analysis.tone === t} disabled={busy !== null || running || !payload.llmConfigured} onClick={() => void setTone(t)} className={`py-2 rounded-lg border text-[11px] font-tech font-bold uppercase leading-tight disabled:opacity-50 ${analysis.tone === t ? 'border-violet-300 bg-violet-500/25 text-white' : 'border-white/10 text-slate-300 hover:border-violet-400/50'}`}>
              {TONE_LABEL[t].split(' & ')[0]}
            </button>
          ))}
        </div>
      </section>

      <section className="rounded-2xl bg-[#0B1121]/90 border border-white/10 p-4 space-y-3">
        <h3 className="font-tech font-bold text-xs uppercase tracking-[0.2em] text-slate-300">Centre des décisions</h3>
        <div className="flex items-baseline justify-between">
          <span className="font-display font-black text-2xl text-white">
            {counts.accepted + counts.manually_edited}
            <span className="text-slate-500 text-base"> / {counts.total}</span>
          </span>
          <span className="text-[11px] text-slate-400">
            {counts.pending} en attente · {counts.rejected} rejetée(s)
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={counts.pending === 0 || busy !== null} onClick={() => run('accept_all', () => api.bulk(docId, 'accept_all'))} className="inline-flex items-center justify-center gap-1.5 py-2 rounded-xl bg-gradient-to-r from-emerald-400 to-cyan-400 text-slate-950 font-tech font-bold text-xs uppercase tracking-wider disabled:opacity-40">
            <CheckCheck className="w-4 h-4" /> Tout accepter ({counts.pending} / {counts.total})
          </button>
          <button type="button" disabled={counts.pending === 0 || busy !== null} onClick={() => run('reject_all', () => api.bulk(docId, 'reject_all'))} className="inline-flex items-center justify-center gap-1.5 py-2 rounded-xl border border-rose-400/40 text-rose-200 font-tech font-bold text-xs uppercase tracking-wider disabled:opacity-40">
            <X className="w-4 h-4" /> Tout rejeter ({counts.pending})
          </button>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setFocus(!focus);
              if (!focus && !active && ordered[0]) setActiveChange(ordered[0].id);
            }}
            aria-pressed={focus}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-xl border font-tech font-bold text-xs uppercase tracking-wider ${focus ? 'bg-violet-500/25 border-violet-300 text-white' : 'border-white/15 text-slate-300'}`}
          >
            <Target className="w-4 h-4" /> Revue une par une
          </button>
          <button type="button" aria-label="Modification précédente" onClick={() => go(-1)} disabled={index <= 0} className="p-2 rounded-lg border border-white/15 text-slate-300 disabled:opacity-30">
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-xs font-tech text-slate-300 min-w-[48px] text-center">{ordered.length ? `${index + 1 || '–'} / ${ordered.length}` : '0 / 0'}</span>
          <button type="button" aria-label="Modification suivante" onClick={() => go(1)} disabled={index >= ordered.length - 1} className="p-2 rounded-lg border border-white/15 text-slate-300 disabled:opacity-30">
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
        {counts.total > counts.pending && (
          <button type="button" disabled={busy !== null} onClick={() => window.confirm('Remettre toutes les décisions en attente ?') && run('reset_all', () => api.bulk(docId, 'reset_all'))} className="w-full inline-flex items-center justify-center gap-1.5 text-[11px] text-slate-400 hover:text-white">
            <RotateCcw className="w-3 h-3" /> Réinitialiser toutes les décisions
          </button>
        )}
      </section>

      {active && (
        <section className="rounded-2xl bg-[#0B1121]/90 border border-violet-400/40 p-4 space-y-2.5" aria-live="polite">
          <div className="flex items-center justify-between gap-2">
            <span className="font-tech font-bold text-xs uppercase tracking-wider text-violet-200">{CATEGORY_LABEL[active.category]}</span>
            <span className="text-[10px] font-tech uppercase text-slate-400">
              {STATUS_LABEL[active.status]}
              {active.confidence !== null ? ` · ${Math.round(active.confidence * 100)}%` : ''}
            </span>
          </div>
          <div className="text-[10px] text-slate-500 font-tech uppercase tracking-wider">
            {active.id} · {[active.section, active.page ? `p.${active.page}` : ''].filter(Boolean).join(' · ')}
          </div>
          <p className="text-xs leading-relaxed">
            {charDiff(active.original, active.editedText ?? active.proposed).map((d, i) => (
              <span key={i} className={d.op === 'insert' ? 'diff-ins rounded px-0.5' : d.op === 'delete' ? 'diff-del rounded px-0.5' : 'text-slate-300'}>
                {d.text}
              </span>
            ))}
          </p>
          {active.explanation && <p className="text-xs text-slate-400">{active.explanation}</p>}
          {editing ? (
            <div className="space-y-2">
              <textarea value={editText} onChange={(e) => setEditText(e.target.value)} rows={3} aria-label="Votre correction" className="w-full rounded-lg bg-slate-950 border border-violet-400/50 px-2 py-1.5 text-sm text-white focus:outline-none" />
              <div className="flex gap-2">
                <button type="button" disabled={busy !== null} onClick={() => decide('edit', editText)} className="flex-1 py-1.5 rounded-lg bg-violet-500 text-white font-tech font-bold text-xs uppercase">
                  Valider ma version
                </button>
                <button type="button" onClick={() => setEditing(false)} className="px-3 py-1.5 rounded-lg border border-white/15 text-slate-300 text-xs">
                  Annuler
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-1.5">
              <button type="button" disabled={busy !== null} onClick={() => decide('accept')} className="inline-flex items-center justify-center gap-1 py-1.5 rounded-lg border border-emerald-400/50 text-emerald-200 text-xs font-tech font-bold uppercase hover:bg-emerald-500/10">
                {busy === 'accept' ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} Accepter
              </button>
              <button type="button" disabled={busy !== null} onClick={() => decide('reject')} className="inline-flex items-center justify-center gap-1 py-1.5 rounded-lg border border-rose-400/50 text-rose-200 text-xs font-tech font-bold uppercase hover:bg-rose-500/10">
                <X className="w-3.5 h-3.5" /> Rejeter
              </button>
              <button type="button" onClick={() => setEditing(true)} className="inline-flex items-center justify-center gap-1 py-1.5 rounded-lg border border-violet-400/50 text-violet-200 text-xs font-tech font-bold uppercase hover:bg-violet-500/10">
                <Pencil className="w-3.5 h-3.5" /> Éditer
              </button>
            </div>
          )}
          {active.status !== 'pending' && !editing && (
            <button type="button" onClick={() => decide('reset')} className="text-[11px] text-slate-400 hover:text-white inline-flex items-center gap-1">
              <RotateCcw className="w-3 h-3" /> Remettre en attente
            </button>
          )}
        </section>
      )}

      {analysis.issues.length > 0 && (
        <section className="rounded-2xl bg-[#0B1121]/90 border border-amber-400/30 p-4 space-y-2">
          <h3 className="font-tech font-bold text-xs uppercase tracking-[0.2em] text-amber-200 flex items-center gap-1.5">
            <TriangleExclamationPoint className="w-3.5 h-3.5" /> Points à vérifier ({analysis.issues.filter((i) => i.status === 'open').length})
          </h3>
          <ul className="space-y-1.5 max-h-[220px] overflow-y-auto pr-1">
            {analysis.issues.map((i) => (
              <li key={i.id}>
                <button
                  type="button"
                  onClick={() => setActiveIssue(i.id)}
                  className={`w-full text-left p-2 rounded-lg border text-[11px] ${activeIssueId === i.id ? 'border-amber-300 bg-amber-500/15' : 'border-white/10 bg-slate-950/60'} ${i.status === 'dismissed' ? 'opacity-50' : ''}`}
                >
                  <span className="font-tech uppercase tracking-wider text-amber-300">
                    {ISSUE_LABEL[i.kind]} · {i.certainty === 'confirmed' ? 'confirmé' : 'à vérifier'}
                  </span>
                  <span className="block text-slate-300">{i.description}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="rounded-2xl bg-[#0B1121]/90 border border-cyan-400/30 p-4 space-y-2.5">
        <h3 className="font-tech font-bold text-xs uppercase tracking-[0.2em] text-cyan-200 flex items-center gap-1.5">
          <FileDown className="w-3.5 h-3.5" /> Exporter & finaliser
        </h3>
        {counts.pending > 0 && <p className="text-[11px] text-amber-200">{counts.pending} modification(s) en attente ne seront pas incluses : seules les modifications acceptées ou éditées le sont.</p>}
        <ul className="space-y-1.5">
          {exportOptions(doc).map((o) => (
            <li key={o.key}>
              <button type="button" disabled={busy !== null} onClick={() => void exportAs(o)} title={o.hint} className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-cyan-400/30 text-cyan-100 text-[11px] font-tech font-bold uppercase hover:bg-cyan-500/15 disabled:opacity-50">
                <span>{o.label}</span>
                {busy === `export-${o.key}` ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              </button>
            </li>
          ))}
          <li>
            <button type="button" onClick={() => api.downloadOriginal(docId).catch((e) => notify('error', errorText(e)))} className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-white/15 text-slate-200 text-[11px] font-tech font-bold uppercase hover:bg-white/5">
              <span>Fichier original (immuable)</span>
              <Download className="w-3.5 h-3.5" />
            </button>
          </li>
        </ul>
      </section>
    </aside>
  );
}
