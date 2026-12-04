import { BadgeCheck, Download, FileChartColumn, LoaderCircle, Plus, RefreshCw, Save, Sparkles, Trash, TriangleAlert, Undo2, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { PageHeader } from '../../components/layout/PageHeader';
import { errorText, useApp } from '../../store/app';
import type { Report, ReportItem, RichFormat } from '../../types';
import { WORKSPACE_LABEL } from '../../components/layout/DocumentPicker';
import { PipelineSteps } from '../analyze/PipelineSteps';

const EMPTY_ITEM: ReportItem = { text: '', sources: [], verified: false };

const EXPORTS: { format: RichFormat; label: string }[] = [
  { format: 'docx', label: 'DOCX' },
  { format: 'pdf', label: 'PDF' },
  { format: 'html', label: 'HTML' },
  { format: 'md', label: 'Markdown' },
];

const field = 'w-full rounded-lg bg-slate-950/80 border border-white/10 focus:border-emerald-400/60 focus:outline-none px-2.5 py-1.5 text-sm text-white leading-relaxed';

function Sources({ item }: { item: ReportItem }) {
  return (
    <span className="flex flex-wrap items-center gap-1 mt-1">
      {item.text.trim() && (
        <span className={`inline-flex items-center gap-1 text-[10px] font-tech font-bold uppercase tracking-wider rounded px-1.5 py-0.5 border ${item.verified ? 'border-emerald-400/50 text-emerald-200 bg-emerald-500/10' : 'border-amber-400/50 text-amber-200 bg-amber-500/10'}`} title={item.verified ? 'Affirmation rattachée à des passages sources qui la confirment.' : 'Aucune source ne confirme entièrement cette affirmation : à vérifier avant diffusion.'}>
          {item.verified ? <BadgeCheck className="w-3 h-3" /> : <TriangleAlert className="w-3 h-3" />}
          {item.verified ? 'Source vérifiée' : 'À vérifier'}
        </span>
      )}
      {item.sources.map((s, i) => (
        <span key={`${s.blockId}-${i}`} className="text-[10px] font-tech uppercase tracking-wider text-slate-400 border border-white/10 rounded px-1.5 py-0.5" title={s.section}>
          {s.filename}
          {s.page ? ` · p.${s.page}` : ''}
        </span>
      ))}
    </span>
  );
}

function ItemEditor({ item, onChange, onRemove, rows = 3 }: { item: ReportItem; onChange: (text: string) => void; onRemove?: () => void; rows?: number }) {
  return (
    <div className="space-y-0.5">
      <div className="flex gap-1.5">
        <textarea value={item.text} onChange={(e) => onChange(e.target.value.slice(0, 5000))} rows={rows} className={`${field} a11y-doc`} aria-label="Texte du rapport" />
        {onRemove && (
          <button type="button" onClick={onRemove} aria-label="Supprimer ce paragraphe" className="self-start p-1.5 text-slate-500 hover:text-rose-300">
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
      <Sources item={item} />
    </div>
  );
}

function ItemList({ title, items, onChange }: { title: string; items: ReportItem[]; onChange: (items: ReportItem[]) => void }) {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="font-tech font-bold text-sm uppercase tracking-wider text-emerald-300">{title}</h3>
        <button type="button" onClick={() => onChange([...items, EMPTY_ITEM])} className="inline-flex items-center gap-1 text-xs text-emerald-200 hover:text-white">
          <Plus className="w-3.5 h-3.5" /> Ajouter
        </button>
      </div>
      {items.length === 0 && <p className="text-xs text-slate-500">Aucun élément.</p>}
      {items.map((it, i) => (
        <ItemEditor key={i} item={it} rows={2} onChange={(text) => onChange(items.map((x, j) => (j === i ? { ...x, text, verified: text === x.text ? x.verified : false } : x)))} onRemove={() => onChange(items.filter((_, j) => j !== i))} />
      ))}
    </section>
  );
}

function ReportEditor({ report, onSaved, onDeleted }: { report: Report; onSaved: (r: Report) => void; onDeleted: () => void }) {
  const notify = useApp((s) => s.notify);
  const documents = useApp((s) => s.documents);
  const [draft, setDraft] = useState(report);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    setDraft(report);
    setDirty(false);
  }, [report]);

  const update = (patch: Partial<Report>) => {
    setDraft((d) => ({ ...d, ...patch }));
    setDirty(true);
  };
  const updateSection = (id: string, patch: Partial<Report['sections'][number]>) => update({ sections: draft.sections.map((s) => (s.id === id ? { ...s, ...patch } : s)) });
  const edit = (item: ReportItem, text: string): ReportItem => ({ ...item, text, verified: text === item.text ? item.verified : false });

  const regenerateSection = async (sectionId: string) => {
    if (dirty) return notify('warning', 'Enregistrez vos modifications avant de régénérer une section.');
    setBusy(`section-${sectionId}`);
    try {
      const updated = await api.regenerateSection(report.id, sectionId);
      onSaved(updated);
      notify('success', 'Section régénérée à partir des passages sources.');
    } catch (e) {
      notify('error', errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const regenerateAll = async () => {
    if (!window.confirm('Régénérer tout le rapport ? Vos modifications manuelles seront remplacées.')) return;
    setBusy('regenerate');
    try {
      onSaved(await api.regenerateReport(report.id));
      notify('info', 'Régénération du rapport lancée.');
    } catch (e) {
      notify('error', errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const all = [draft.executiveSummary, draft.conclusion, ...draft.context, ...draft.findings, ...draft.extractedInformation, ...draft.inconsistencies, ...draft.pointsToVerify, ...draft.recommendations, ...draft.sections.flatMap((x) => x.paragraphs)].filter((x): x is ReportItem => !!x && !!x.text.trim());
  const verifiedCount = all.filter((x) => x.verified).length;

  const save = async () => {
    setBusy('save');
    try {
      const keep = (list: ReportItem[]) => list.filter((p) => p.text.trim());
      const saved = await api.saveReport({ ...draft, sections: draft.sections.map((s) => ({ ...s, paragraphs: keep(s.paragraphs) })), context: keep(draft.context), findings: keep(draft.findings), extractedInformation: keep(draft.extractedInformation), inconsistencies: keep(draft.inconsistencies), pointsToVerify: keep(draft.pointsToVerify), recommendations: keep(draft.recommendations) });
      onSaved(saved);
      notify('success', 'Rapport enregistré ; les citations ont été revérifiées.');
    } catch (e) {
      notify('error', errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const exportAs = async (format: RichFormat) => {
    if (dirty) return notify('warning', 'Enregistrez vos modifications avant d’exporter.');
    setBusy(format);
    try {
      const { filename } = await api.exportReport(report.id, format);
      notify('success', `« ${filename} » téléchargé.`);
    } catch (e) {
      notify('error', errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!window.confirm(`Supprimer le rapport « ${report.title} » ?`)) return;
    try {
      await api.deleteReport(report.id);
      onDeleted();
      notify('info', 'Rapport supprimé.');
    } catch (e) {
      notify('error', errorText(e));
    }
  };

  return (
    <article className="rounded-3xl bg-[#0B1121]/95 border border-emerald-400/30 p-6 space-y-6" id="report-editor">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <input value={draft.title} onChange={(e) => update({ title: e.target.value.slice(0, 200) })} aria-label="Titre du rapport" className="flex-1 min-w-[220px] bg-transparent border-b border-white/15 focus:border-emerald-400 focus:outline-none font-display font-black text-2xl text-white py-1" />
        <div className="flex flex-wrap gap-1.5">
          <button type="button" disabled={!dirty || busy !== null || !draft.title.trim()} onClick={() => void save()} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-emerald-400/50 text-emerald-100 text-xs font-tech font-bold uppercase disabled:opacity-40">
            {busy === 'save' ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Enregistrer
          </button>
          {dirty && (
            <button type="button" onClick={() => { setDraft(report); setDirty(false); }} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/15 text-slate-300 text-xs font-tech font-bold uppercase">
              <Undo2 className="w-3.5 h-3.5" /> Annuler
            </button>
          )}
          {EXPORTS.map((e) => (
            <button key={e.format} type="button" disabled={busy !== null} onClick={() => void exportAs(e.format)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-cyan-400/40 text-cyan-100 text-xs font-tech font-bold uppercase disabled:opacity-40">
              {busy === e.format ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />} {e.label}
            </button>
          ))}
          <button type="button" disabled={busy !== null} onClick={() => void regenerateAll()} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-violet-400/40 text-violet-100 text-xs font-tech font-bold uppercase disabled:opacity-40">
            {busy === 'regenerate' ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} Régénérer
          </button>
          <button type="button" onClick={() => void remove()} aria-label="Supprimer le rapport" className="p-2 rounded-xl border border-white/15 text-slate-400 hover:text-rose-300">
            <Trash className="w-4 h-4" />
          </button>
        </div>
      </div>
      <p className="text-xs text-slate-400">
        {report.documentIds.length} document(s) source · généré le {new Date(report.createdAt).toLocaleString('fr-FR')}
        {report.editedByUser ? ' · modifié manuellement' : ''} · {verifiedCount} / {all.length} affirmation(s) vérifiée(s) par les sources
      </p>

      {draft.executiveSummary && (
        <section className="space-y-2">
          <h3 className="font-tech font-bold text-sm uppercase tracking-wider text-emerald-300">Synthèse exécutive</h3>
          <ItemEditor item={draft.executiveSummary} rows={4} onChange={(text) => update({ executiveSummary: edit(draft.executiveSummary!, text) })} />
        </section>
      )}

      <ItemList title="Contexte" items={draft.context} onChange={(context) => update({ context })} />
      <section className="space-y-1">
        <h3 className="font-tech font-bold text-sm uppercase tracking-wider text-emerald-300">Documents sources</h3>
        <ul className="text-sm text-slate-300 list-disc pl-5">
          {report.documentIds.map((id) => (
            <li key={id}>{documents.find((d) => d.id === id)?.filename ?? 'Document supprimé'}</li>
          ))}
        </ul>
      </section>

      {draft.sections.map((s, si) => (
        <section key={s.id} className="space-y-2 p-4 rounded-2xl bg-slate-950/50 border border-white/10">
          <div className="flex items-center gap-2">
            <span className="font-tech font-bold text-emerald-300">{si + 1}.</span>
            <input value={s.title} onChange={(e) => updateSection(s.id, { title: e.target.value.slice(0, 300) })} aria-label="Titre de section" className="flex-1 bg-transparent border-b border-white/10 focus:border-emerald-400 focus:outline-none font-bold text-lg text-white" />
            <button type="button" disabled={busy !== null} onClick={() => void regenerateSection(s.id)} title="Régénérer cette section à partir des passages sources" className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-violet-400/40 text-violet-100 text-[10px] font-tech font-bold uppercase disabled:opacity-40">
              {busy === `section-${s.id}` ? <LoaderCircle className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />} Régénérer
            </button>
            <button type="button" onClick={() => update({ sections: draft.sections.filter((x) => x.id !== s.id) })} aria-label="Supprimer la section" className="p-1 text-slate-500 hover:text-rose-300">
              <Trash className="w-4 h-4" />
            </button>
          </div>
          {s.paragraphs.map((p, pi) => (
            <ItemEditor key={pi} item={p} onChange={(text) => updateSection(s.id, { paragraphs: s.paragraphs.map((x, j) => (j === pi ? edit(x, text) : x)) })} onRemove={() => updateSection(s.id, { paragraphs: s.paragraphs.filter((_, j) => j !== pi) })} />
          ))}
          <button type="button" onClick={() => updateSection(s.id, { paragraphs: [...s.paragraphs, EMPTY_ITEM] })} className="inline-flex items-center gap-1 text-xs text-emerald-200 hover:text-white">
            <Plus className="w-3.5 h-3.5" /> Ajouter un paragraphe
          </button>
          {s.table && (
            <div className="overflow-x-auto">
              <input value={s.table.title} onChange={(e) => updateSection(s.id, { table: { ...s.table!, title: e.target.value } })} aria-label="Titre du tableau" className="mb-1 bg-transparent text-sm font-semibold text-emerald-100 focus:outline-none" />
              <table className="w-full border-collapse text-sm">
                <thead>
                  <tr>
                    {s.table.columns.map((c, ci) => (
                      <th key={ci} className="border border-white/15 p-0">
                        <input value={c} onChange={(e) => updateSection(s.id, { table: { ...s.table!, columns: s.table!.columns.map((x, j) => (j === ci ? e.target.value : x)) } })} aria-label={`Colonne ${ci + 1}`} className="w-full bg-emerald-500/10 px-2 py-1 font-semibold text-emerald-100 focus:outline-none" />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {s.table.rows.map((r, ri) => (
                    <tr key={ri}>
                      {r.map((cell, ci) => (
                        <td key={ci} className="border border-white/10 p-0">
                          <input value={cell} onChange={(e) => updateSection(s.id, { table: { ...s.table!, rows: s.table!.rows.map((row, i) => (i === ri ? row.map((v, j) => (j === ci ? e.target.value : v)) : row)) } })} aria-label={`${s.table!.columns[ci]} ligne ${ri + 1}`} className="w-full bg-transparent px-2 py-1 text-slate-200 focus:outline-none" />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ))}

      <ItemList title="Constats clés" items={draft.findings} onChange={(findings) => update({ findings })} />
      <ItemList title="Informations extraites" items={draft.extractedInformation} onChange={(extractedInformation) => update({ extractedInformation })} />
      <ItemList title="Incohérences" items={draft.inconsistencies} onChange={(inconsistencies) => update({ inconsistencies })} />
      <ItemList title="Points à vérifier" items={draft.pointsToVerify} onChange={(pointsToVerify) => update({ pointsToVerify })} />
      <ItemList title="Recommandations" items={draft.recommendations} onChange={(recommendations) => update({ recommendations })} />
      {draft.conclusion && (
        <section className="space-y-2">
          <h3 className="font-tech font-bold text-sm uppercase tracking-wider text-emerald-300">Conclusion</h3>
          <ItemEditor item={draft.conclusion} rows={4} onChange={(text) => update({ conclusion: edit(draft.conclusion!, text) })} />
        </section>
      )}
    </article>
  );
}

export function ReportsView() {
  const { documents, reportDocIds, setReportDocIds, notify, health } = useApp();
  const [reports, setReports] = useState<Report[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [instructions, setInstructions] = useState('');
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    try {
      setReports(await api.listReports());
    } catch (e) {
      notify('error', errorText(e));
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const running = reports.some((r) => r.status === 'running');
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void load(), 1200);
    return () => clearInterval(t);
  }, [running, load]);

  const active = reports.find((r) => r.id === activeId) ?? null;
  const toggle = (id: string) => setReportDocIds(reportDocIds.includes(id) ? reportDocIds.filter((x) => x !== id) : [...reportDocIds, id]);

  const create = async () => {
    if (reportDocIds.length === 0) return notify('warning', 'Sélectionnez au moins un document source.');
    setCreating(true);
    try {
      const report = await api.createReport(reportDocIds, title.trim(), instructions.trim());
      setReports((r) => [report, ...r.filter((x) => x.id !== report.id)]);
      setActiveId(report.id);
      notify('info', 'Génération du rapport lancée.');
    } catch (e) {
      notify('error', errorText(e));
    } finally {
      setCreating(false);
    }
  };

  return (
    <main id="page-reports" className="relative z-10 flex-grow">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 pb-24 space-y-6">
        <PageHeader kicker="Section 5" title="Génération" accent="de rapports" icon={<FileChartColumn className="w-3.5 h-3.5" />} description="Produisez un rapport structuré à partir des documents que vous sélectionnez explicitement : titre, synthèse exécutive, contexte, documents sources, constats clés, informations extraites, incohérences, points à vérifier, recommandations, conclusion et références. Chaque affirmation est vérifiée contre ses sources ; chaque section reste modifiable et régénérable avant l’export." />

        <div className="grid lg:grid-cols-[380px_1fr] gap-6 items-start">
          <aside className="space-y-5">
            <section className="rounded-2xl bg-[#0B1121]/95 border border-emerald-400/30 p-5 space-y-3">
              <h2 className="font-tech font-bold text-sm uppercase tracking-wider text-emerald-300 flex items-center gap-2">
                <Sparkles className="w-4 h-4" /> Nouveau rapport
              </h2>
              <fieldset className="space-y-1.5">
                <legend className="text-xs font-tech uppercase tracking-wider text-slate-400 mb-1">Documents sources ({reportDocIds.length})</legend>
                {documents.length === 0 && <p className="text-xs text-slate-500">Aucun document importé.</p>}
                <div className="max-h-[220px] overflow-y-auto space-y-1 pr-1">
                  {documents.map((d) => (
                    <label key={d.id} className="flex items-center gap-2 p-2 rounded-lg bg-slate-950/60 border border-white/10 text-sm text-slate-200 cursor-pointer">
                      <input type="checkbox" checked={reportDocIds.includes(d.id)} onChange={() => toggle(d.id)} />
                      <span className="truncate flex-1">{d.filename}</span>
                      <span className="text-[9px] font-tech uppercase tracking-wider text-slate-500 shrink-0">{WORKSPACE_LABEL[d.workspace]}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <input value={title} onChange={(e) => setTitle(e.target.value.slice(0, 200))} placeholder="Titre (facultatif)" aria-label="Titre du rapport" className={field} />
              <textarea value={instructions} onChange={(e) => setInstructions(e.target.value.slice(0, 1500))} rows={3} placeholder="Consignes : public, angle, sections attendues…" aria-label="Consignes du rapport" className={field} />
              <button type="button" disabled={creating || reportDocIds.length === 0 || health?.llm.configured === false} onClick={() => void create()} className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl font-tech font-bold text-sm uppercase tracking-wider text-slate-950 bg-gradient-to-r from-emerald-300 to-emerald-500 shadow-[0_0_22px_rgba(16,185,129,0.35)] disabled:opacity-50">
                {creating ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <FileChartColumn className="w-4 h-4" />} Générer le rapport
              </button>
              {health?.llm.configured === false && <p className="text-xs text-amber-200">Aucune clé GROQ_API_KEY : la génération est désactivée.</p>}
            </section>

            <section className="rounded-2xl bg-[#0B1121]/95 border border-white/10 p-5 space-y-2">
              <h2 className="font-tech font-bold text-sm uppercase tracking-wider text-slate-300">Rapports ({reports.length})</h2>
              {reports.length === 0 && <p className="text-xs text-slate-500">Aucun rapport pour l’instant.</p>}
              <ul className="space-y-1.5">
                {reports.map((r) => (
                  <li key={r.id}>
                    <button type="button" onClick={() => setActiveId(r.id)} aria-pressed={activeId === r.id} className={`w-full text-left p-2.5 rounded-xl border transition-all ${activeId === r.id ? 'border-emerald-300 bg-emerald-500/10' : 'border-white/10 bg-slate-950/60 hover:border-white/25'}`}>
                      <span className="block text-sm font-semibold text-white truncate">{r.title}</span>
                      <span className="block text-[10px] font-tech uppercase tracking-wider text-slate-400">
                        {r.status === 'running' ? `En cours · ${Math.round(r.progress * 100)} %` : r.status === 'failed' ? 'Échec' : `Terminé · ${r.sections.length} section(s)`} · {new Date(r.createdAt).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      </span>
                      {r.status === 'running' && (
                        <span className="block h-1 mt-1.5 rounded-full bg-slate-800 overflow-hidden">
                          <span className="block h-full bg-emerald-400 transition-all" style={{ width: `${Math.max(5, r.progress * 100)}%` }} />
                        </span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          </aside>

          <div>
            {!active ? (
              <div className="rounded-3xl bg-[#0B1121]/90 border border-dashed border-white/20 p-10 text-center text-sm text-slate-400">Sélectionnez ou générez un rapport pour l’afficher et le modifier.</div>
            ) : active.status === 'running' ? (
              <div className="rounded-3xl bg-[#0B1121]/90 border border-emerald-400/30 p-10 text-center space-y-3">
                <LoaderCircle className="w-8 h-8 mx-auto animate-spin text-emerald-300" />
                <p className="font-tech font-bold uppercase tracking-wider text-white">Rédaction du rapport « {active.title} »…</p>
                <p className="text-sm text-slate-400">Lecture des documents sélectionnés, synthèse des résultats d’analyse et vérification des citations ({Math.round(active.progress * 100)} %).</p>
                {active.pipeline && (
                  <div className="flex justify-center" aria-live="polite">
                    <PipelineSteps run={active.pipeline} />
                  </div>
                )}
                <button type="button" onClick={async () => { await api.cancelReport(active.id).catch((e) => notify('error', errorText(e))); void load(); }} className="px-3 py-1.5 rounded-lg border border-rose-300/50 text-rose-100 text-xs font-tech font-bold uppercase hover:bg-rose-500/10">
                  Annuler
                </button>
              </div>
            ) : active.status === 'failed' ? (
              <div role="alert" className="rounded-3xl bg-rose-500/10 border border-rose-400/40 p-8 text-rose-100 space-y-3">
                <p className="font-tech font-bold uppercase">La génération a échoué</p>
                <p className="text-sm">{active.error}</p>
                <button type="button" onClick={async () => { await api.deleteReport(active.id).catch(() => undefined); setActiveId(null); void load(); }} className="px-3 py-1.5 rounded-lg border border-rose-300/50 text-xs font-tech font-bold uppercase">
                  Supprimer
                </button>
              </div>
            ) : (
              <ReportEditor
                report={active}
                onSaved={(r) => setReports((list) => list.map((x) => (x.id === r.id ? r : x)))}
                onDeleted={() => {
                  setActiveId(null);
                  setReports((list) => list.filter((x) => x.id !== active.id));
                }}
              />
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
