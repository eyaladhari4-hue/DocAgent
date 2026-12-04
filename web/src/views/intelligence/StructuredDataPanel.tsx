import { Braces, Download, Eye, EyeOff, Layers, Plus, Save, Trash, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { errorText, useApp } from '../../store/app';
import type { AnalysisPayload, EntityType, StructuredData } from '../../types';

const ENTITY_LABEL: Record<EntityType, string> = { person: 'Personne', organization: 'Organisation', date: 'Date', amount: 'Montant', location: 'Lieu', identifier: 'Identifiant', other: 'Autre' };

const card = 'rounded-2xl bg-[#0B1121]/95 border p-6 space-y-3';
const newId = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`;

export function StructuredDataPanel({ docId, payload }: { docId: string; payload: AnalysisPayload }) {
  const { setAnalysis, notify } = useApp();
  const source = payload.analysis.structure;
  const [draft, setDraft] = useState<StructuredData | null>(source);
  const [dirty, setDirty] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!dirty) setDraft(source);
  }, [source, dirty]);

  if (!draft) {
    return (
      <section className={`${card} border-purple-400/40`}>
        <span className="font-tech font-bold text-sm uppercase tracking-wider text-purple-300 flex items-center gap-2">
          <Layers className="w-4 h-4" /> Données structurées extraites
        </span>
        <p className="text-sm text-slate-300">Lancez l’extraction pour obtenir les champs, entités, listes et tableaux du document.</p>
      </section>
    );
  }

  const update = (patch: Partial<StructuredData>) => {
    setDraft({ ...draft, ...patch });
    setDirty(true);
  };

  const save = async () => {
    setSaving(true);
    try {
      setAnalysis(docId, await api.saveStructure(docId, draft));
      setDirty(false);
      notify('success', 'Données structurées enregistrées et validées.');
    } catch (e) {
      notify('error', errorText(e));
    } finally {
      setSaving(false);
    }
  };

  const exportAs = (format: 'json' | 'csv', target?: string) => {
    if (dirty) return notify('warning', 'Enregistrez vos modifications avant d’exporter.');
    api.exportStructure(docId, format, target).catch((e) => notify('error', errorText(e)));
  };

  return (
    <section className={`${card} border-purple-400/40 shadow-[0_0_25px_rgba(168,85,247,0.1)]`}>
      <div className="flex items-center justify-between gap-2">
        <span className="font-tech font-bold text-sm uppercase tracking-wider text-purple-300 flex items-center gap-2">
          <Layers className="w-4 h-4" /> Données structurées extraites
        </span>
        <span className="text-[10px] font-tech px-2 py-0.5 rounded bg-purple-500/20 text-purple-200">{draft.editedByUser ? 'ÉDITÉ' : 'STRUCTURÉ'}</span>
      </div>
      <label className="block text-xs text-slate-400">
        Type de document
        <input value={draft.documentType} onChange={(e) => update({ documentType: e.target.value })} className="mt-1 w-full bg-slate-950 border border-white/10 rounded-lg px-2 py-1 text-sm text-white focus:border-purple-400 focus:outline-none" />
      </label>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="font-tech uppercase text-[11px] tracking-wider text-purple-200">Champs clés</span>
          <button type="button" onClick={() => update({ fields: [...draft.fields, { id: newId('fld'), name: 'Nouveau champ', value: null, status: 'missing' }] })} className="inline-flex items-center gap-1 text-[11px] text-purple-200 hover:text-white">
            <Plus className="w-3 h-3" /> Ajouter
          </button>
        </div>
        <div className="space-y-1.5 max-h-[220px] overflow-y-auto pr-1">
          {draft.fields.map((f, idx) => (
            <div key={f.id} className="grid grid-cols-[1fr_1.3fr_auto_auto] gap-1.5 items-center text-xs">
              <input aria-label="Nom du champ" value={f.name} onChange={(e) => update({ fields: draft.fields.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)) })} className="bg-slate-950 border border-white/10 rounded px-1.5 py-1 text-slate-200" />
              <input
                aria-label={`Valeur de ${f.name}`}
                value={f.value ?? ''}
                placeholder="(manquant)"
                onChange={(e) => update({ fields: draft.fields.map((x, i) => (i === idx ? { ...x, value: e.target.value || null, status: e.target.value ? (x.status === 'missing' ? 'uncertain' : x.status) : 'missing' } : x)) })}
                className="bg-slate-950 border border-white/10 rounded px-1.5 py-1 text-white"
                title={f.sourceText ? `Source : « ${f.sourceText} »` : undefined}
              />
              <select aria-label="Statut" value={f.status} onChange={(e) => update({ fields: draft.fields.map((x, i) => (i === idx ? { ...x, status: e.target.value as typeof f.status } : x)) })} className={`bg-slate-950 border border-white/10 rounded px-1 py-1 ${f.status === 'found' ? 'text-emerald-300' : f.status === 'missing' ? 'text-rose-300' : 'text-amber-300'}`}>
                <option value="found">trouvé</option>
                <option value="uncertain">incertain</option>
                <option value="missing">manquant</option>
              </select>
              <button type="button" aria-label="Supprimer le champ" onClick={() => update({ fields: draft.fields.filter((_, i) => i !== idx) })} className="text-slate-500 hover:text-rose-300">
                <Trash className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-1.5">
        <span className="font-tech uppercase text-[11px] tracking-wider text-purple-200">Entités ({draft.entities.length})</span>
        <div className="flex flex-wrap gap-1.5 max-h-[150px] overflow-y-auto">
          {draft.entities.map((e) => (
            <span key={e.id} className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] ${e.uncertain ? 'border-amber-400/40 text-amber-100' : 'border-purple-400/30 text-purple-100'} bg-purple-500/10`} title={`« ${e.sourceText} »${e.uncertain ? ' — incertain' : ''}`}>
              <span className="text-slate-400">{ENTITY_LABEL[e.type]} :</span> {e.value}
              {e.normalized ? <span className="text-slate-500">({e.normalized})</span> : null}
              <button type="button" aria-label={`Retirer ${e.value}`} onClick={() => update({ entities: draft.entities.filter((x) => x.id !== e.id) })} className="text-slate-500 hover:text-rose-300">
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      </div>

      {draft.lists.map((l) => (
        <div key={l.id} className="text-xs">
          <span className="font-tech uppercase text-[11px] tracking-wider text-purple-200">{l.title || 'Liste'}</span>
          <ul className="list-disc ml-4 text-slate-300">
            {l.items.map((it) => (
              <li key={it}>{it}</li>
            ))}
          </ul>
        </div>
      ))}

      {draft.tables.map((t) => (
        <div key={t.id} className="text-xs overflow-x-auto">
          <div className="flex items-center justify-between">
            <span className="font-tech uppercase text-[11px] tracking-wider text-purple-200">{t.title || 'Tableau'}</span>
            <button type="button" onClick={() => exportAs('csv', t.id)} className="text-[11px] text-purple-200 hover:text-white">
              CSV
            </button>
          </div>
          <table className="w-full mt-1 border-collapse">
            <thead>
              <tr>
                {t.columns.map((c) => (
                  <th key={c} className="border border-white/10 px-1.5 py-1 text-left text-purple-100">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {t.rows.map((r, ri) => (
                <tr key={ri}>
                  {r.map((cell, ci) => (
                    <td key={ci} className="border border-white/10 px-1 py-0.5">
                      <input
                        aria-label={`${t.columns[ci]} ligne ${ri + 1}`}
                        value={cell}
                        onChange={(e) => update({ tables: draft.tables.map((x) => (x.id === t.id ? { ...x, rows: x.rows.map((row, i) => (i === ri ? row.map((v, j) => (j === ci ? e.target.value : v)) : row)) } : x)) })}
                        className="w-full bg-transparent text-slate-200 focus:outline-none"
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      {showJson && <pre className="text-[10px] max-h-[240px] overflow-auto bg-slate-950 border border-white/10 rounded-lg p-2 text-slate-300">{JSON.stringify(draft, null, 2)}</pre>}

      <div className="flex flex-wrap gap-1.5 pt-1">
        <button type="button" disabled={!dirty || saving} onClick={() => void save()} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-purple-400/50 text-purple-100 text-xs disabled:opacity-40">
          <Save className="w-3.5 h-3.5" /> Enregistrer
        </button>
        {dirty && (
          <button
            type="button"
            onClick={() => {
              setDraft(source);
              setDirty(false);
            }}
            className="px-2.5 py-1 rounded-lg border border-white/15 text-slate-300 text-xs"
          >
            Annuler
          </button>
        )}
        <button type="button" onClick={() => setShowJson((s) => !s)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-white/15 text-slate-300 text-xs">
          {showJson ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />} JSON
        </button>
        <button type="button" onClick={() => exportAs('json')} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-white/15 text-slate-300 text-xs">
          <Braces className="w-3.5 h-3.5" /> Export JSON
        </button>
        <button type="button" onClick={() => exportAs('csv', 'entities')} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-white/15 text-slate-300 text-xs">
          <Download className="w-3.5 h-3.5" /> Entités CSV
        </button>
        <button type="button" onClick={() => exportAs('csv', 'fields')} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-white/15 text-slate-300 text-xs">
          <Download className="w-3.5 h-3.5" /> Champs CSV
        </button>
      </div>
    </section>
  );
}

