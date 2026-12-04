import { ArrowRightLeft, ChevronLeft, ChevronRight, GitCompareArrows, LoaderCircle } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api/client';
import { errorText, useApp } from '../../store/app';
import type { CompareResult, CompareSide, CompareVersion, DiffItem, DiffKind } from '../../types';
import { WORKSPACE_LABEL } from '../../components/layout/DocumentPicker';

const KIND: Record<DiffKind, { label: string; cls: string; row: string }> = {
  equal: { label: 'Identique', cls: 'bg-slate-700/50 text-slate-200', row: 'border-white/5' },
  modified: { label: 'Modifié', cls: 'bg-amber-500/20 text-amber-100', row: 'border-amber-400/40' },
  added: { label: 'Ajouté', cls: 'bg-emerald-500/20 text-emerald-100', row: 'border-emerald-400/40' },
  deleted: { label: 'Supprimé', cls: 'bg-rose-500/20 text-rose-100', row: 'border-rose-400/40' },
  moved: { label: 'Déplacé', cls: 'bg-sky-500/20 text-sky-100', row: 'border-sky-400/40' },
};

const VERSION_OPTIONS: { value: CompareVersion; label: string }[] = [
  { value: 'original', label: 'Original importé' },
  { value: 'current', label: 'Version actuelle (décisions appliquées)' },
  { value: 'proposed', label: 'Proposition de l’IA (tout accepté)' },
];

function Side({ item, side }: { item: DiffItem; side: 'left' | 'right' }) {
  const block = item[side];
  if (!block) return <div className="text-xs italic text-slate-600">{side === 'left' ? '(absent)' : '(supprimé)'}</div>;
  if (item.kind === 'modified' && item.segments) {
    return (
      <p className="a11y-doc text-sm leading-relaxed">
        {item.segments
          .filter((s) => (side === 'left' ? s.op !== 'insert' : s.op !== 'delete'))
          .map((s, i) => (
            <span key={i} className={s.op === 'equal' ? 'text-slate-200' : side === 'left' ? 'diff-del rounded px-0.5' : 'diff-ins rounded px-0.5'}>
              {s.text}
            </span>
          ))}
      </p>
    );
  }
  const tone = item.kind === 'added' ? 'text-emerald-200' : item.kind === 'deleted' ? 'text-rose-200 line-through' : item.kind === 'moved' ? 'text-sky-100' : 'text-slate-300';
  return <p className={`a11y-doc text-sm leading-relaxed ${block.type === 'heading' ? 'font-bold' : ''} ${tone}`}>{block.text}</p>;
}

export function ComparePanel({ docId }: { docId: string | null }) {
  const { documents, notify } = useApp();
  const [mode, setMode] = useState<'states' | 'documents'>('states');
  const [left, setLeft] = useState<CompareSide>({ documentId: docId ?? '', version: 'original' });
  const [right, setRight] = useState<CompareSide>({ documentId: docId ?? '', version: 'current' });
  const [reference, setReference] = useState('');
  const [others, setOthers] = useState<string[]>([]);
  const [results, setResults] = useState<CompareResult[]>([]);
  const [tab, setTab] = useState(0);
  const [loading, setLoading] = useState(false);
  const [hideEqual, setHideEqual] = useState(true);
  const [cursor, setCursor] = useState(-1);
  const rows = useRef<Record<string, HTMLDivElement | null>>({});
  const result = results[tab] ?? null;

  const execute = async (pairs: [CompareSide, CompareSide][]) => {
    setLoading(true);
    setCursor(-1);
    setTab(0);
    try {
      const out: CompareResult[] = [];
      for (const [l, r] of pairs) out.push(await api.compare(l, r));
      setResults(out);
    } catch (e) {
      notify('error', errorText(e));
    } finally {
      setLoading(false);
    }
  };

  const launch = () => {
    if (mode === 'states') {
      if (!left.documentId) return notify('warning', 'Choisissez d’abord le document dans le sélecteur en haut de la page.');
      if (left.version === right.version) return notify('warning', 'Choisissez deux états différents du document.');
      return void execute([[left, right]]);
    }
    const targets = others.filter((id) => id && id !== reference);
    if (!reference || targets.length === 0) return notify('warning', 'Choisissez un document de référence et au moins un document à comparer.');
    void execute(targets.map((id) => [{ documentId: reference, version: 'current' }, { documentId: id, version: 'current' }]));
  };

  useEffect(() => {
    if (mode === 'states') {
      setLeft((s) => ({ ...s, documentId: docId ?? '' }));
      setRight((s) => ({ ...s, documentId: docId ?? '' }));
      setResults([]);
    }
  }, [docId, mode]);

  const differences = useMemo(() => (result ? result.items.filter((i) => i.kind !== 'equal') : []), [result]);
  const shown = result ? (hideEqual ? differences : result.items) : [];

  const go = (delta: number) => {
    if (!differences.length) return;
    const next = cursor < 0 ? 0 : Math.min(differences.length - 1, Math.max(0, cursor + delta));
    setCursor(next);
    rows.current[differences[next].id]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  const switchMode = (m: 'states' | 'documents') => {
    setMode(m);
    setResults([]);
    setCursor(-1);
  };

  const versionSelect = (value: CompareVersion, onChange: (v: CompareVersion) => void, aria: string) => (
    <select value={value} onChange={(e) => onChange(e.target.value as CompareVersion)} aria-label={aria} className="w-full rounded-xl bg-slate-950 border border-white/10 px-3 py-2 text-sm text-white">
      {VERSION_OPTIONS.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );

  const docLabel = (id: string) => {
    const d = documents.find((x) => x.id === id);
    return d ? `${d.filename} · ${WORKSPACE_LABEL[d.workspace]}` : id;
  };

  return (
    <div className="space-y-5" id="compare-panel">
      <section className="rounded-2xl bg-[#0B1121]/95 border border-white/10 p-5 space-y-4">
        <div className="inline-flex p-1 rounded-xl bg-slate-950 border border-white/10 text-xs font-tech font-bold uppercase">
          <button type="button" aria-pressed={mode === 'states'} onClick={() => switchMode('states')} className={`px-3 py-1.5 rounded-lg ${mode === 'states' ? 'bg-violet-500/25 text-white' : 'text-slate-400'}`}>
            Deux états d’un document
          </button>
          <button type="button" aria-pressed={mode === 'documents'} onClick={() => switchMode('documents')} className={`px-3 py-1.5 rounded-lg ${mode === 'documents' ? 'bg-violet-500/25 text-white' : 'text-slate-400'}`}>
            Plusieurs documents
          </button>
        </div>
        {mode === 'states' ? (
          !docId ? (
            <p className="text-sm text-slate-400">Choisissez d’abord le document dans le sélecteur en haut de la page.</p>
          ) : (
            <div className="grid md:grid-cols-[1fr_auto_1fr_auto] gap-3 items-end">
              <div className="space-y-1">
                <span className="font-tech font-bold text-[11px] uppercase tracking-wider text-rose-300">Avant (gauche)</span>
                {versionSelect(left.version, (v) => setLeft({ ...left, version: v }), 'État de gauche')}
              </div>
              <button type="button" aria-label="Inverser" onClick={() => { setLeft(right); setRight(left); }} className="p-2 rounded-lg border border-white/15 text-slate-300 hover:text-white">
                <ArrowRightLeft className="w-4 h-4" />
              </button>
              <div className="space-y-1">
                <span className="font-tech font-bold text-[11px] uppercase tracking-wider text-emerald-300">Après (droite)</span>
                {versionSelect(right.version, (v) => setRight({ ...right, version: v }), 'État de droite')}
              </div>
              <button type="button" disabled={loading} onClick={launch} className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl font-tech font-bold text-sm uppercase tracking-wider text-slate-950 bg-gradient-to-r from-violet-300 to-cyan-300 disabled:opacity-50">
                {loading ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <GitCompareArrows className="w-4 h-4" />} Comparer
              </button>
            </div>
          )
        ) : documents.length < 2 ? (
          <p className="text-sm text-slate-400">Importez au moins deux documents pour les comparer.</p>
        ) : (
          <div className="grid md:grid-cols-[1fr_1.4fr_auto] gap-4 items-start">
            <div className="space-y-1">
              <span className="font-tech font-bold text-[11px] uppercase tracking-wider text-rose-300">Document de référence</span>
              <select value={reference} onChange={(e) => { setReference(e.target.value); setOthers((o) => o.filter((id) => id !== e.target.value)); }} aria-label="Document de référence" className="w-full rounded-xl bg-slate-950 border border-white/10 px-3 py-2 text-sm text-white">
                <option value="">— Choisir un document —</option>
                {documents.map((d) => (
                  <option key={d.id} value={d.id}>
                    {docLabel(d.id)}
                  </option>
                ))}
              </select>
            </div>
            <fieldset className="space-y-1">
              <legend className="font-tech font-bold text-[11px] uppercase tracking-wider text-emerald-300">Documents comparés à la référence</legend>
              <div className="max-h-40 overflow-y-auto rounded-xl bg-slate-950 border border-white/10 p-2 space-y-1">
                {documents.filter((d) => d.id !== reference).map((d) => (
                  <label key={d.id} className="flex items-center gap-2 text-sm text-slate-200">
                    <input type="checkbox" checked={others.includes(d.id)} onChange={(e) => setOthers((o) => (e.target.checked ? [...o, d.id] : o.filter((x) => x !== d.id)))} />
                    <span className="truncate">{docLabel(d.id)}</span>
                  </label>
                ))}
              </div>
            </fieldset>
            <button type="button" disabled={loading} onClick={launch} className="self-end inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl font-tech font-bold text-sm uppercase tracking-wider text-slate-950 bg-gradient-to-r from-violet-300 to-cyan-300 disabled:opacity-50">
              {loading ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <GitCompareArrows className="w-4 h-4" />} Comparer
            </button>
          </div>
        )}
      </section>

      {results.length > 1 && (
        <div className="overflow-x-auto rounded-2xl border border-white/10 bg-[#0B1121]/95">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] font-tech uppercase tracking-wider text-slate-400">
                <th className="p-3">Document comparé</th>
                {(['modified', 'added', 'deleted', 'moved', 'equal'] as DiffKind[]).map((k) => (
                  <th key={k} className="p-3">{KIND[k].label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {results.map((r, i) => (
                <tr key={r.right.documentId} onClick={() => { setTab(i); setCursor(-1); }} className={`cursor-pointer border-t border-white/5 ${i === tab ? 'bg-violet-500/15' : 'hover:bg-white/5'}`}>
                  <td className="p-3 text-white">{r.right.label}</td>
                  {(['modified', 'added', 'deleted', 'moved', 'equal'] as DiffKind[]).map((k) => (
                    <td key={k} className="p-3 text-slate-300">{r.stats[k]}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {result && (
        <>
          <div className="sticky top-20 z-20 flex flex-wrap items-center justify-between gap-3 p-3 rounded-2xl bg-slate-900/95 border border-violet-400/40 backdrop-blur">
            <div className="flex flex-wrap gap-1.5 text-[11px] font-tech font-bold uppercase">
              {(['modified', 'added', 'deleted', 'moved', 'equal'] as DiffKind[]).map((k) => (
                <span key={k} className={`px-2 py-0.5 rounded ${KIND[k].cls}`}>
                  {result.stats[k]} {KIND[k].label.toLowerCase()}
                  {result.stats[k] > 1 && k !== 'equal' ? 's' : ''}
                </span>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-300">
                <input type="checkbox" checked={hideEqual} onChange={(e) => setHideEqual(e.target.checked)} /> Masquer les passages identiques
              </label>
              <button type="button" aria-label="Différence précédente" onClick={() => go(-1)} disabled={cursor <= 0} className="p-1.5 rounded-lg border border-white/15 text-slate-300 disabled:opacity-30">
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-xs font-tech text-slate-300 min-w-[56px] text-center">{differences.length ? `${cursor + 1 || '–'} / ${differences.length}` : '0 / 0'}</span>
              <button type="button" aria-label="Différence suivante" onClick={() => go(1)} disabled={cursor >= differences.length - 1} className="p-1.5 rounded-lg border border-white/15 text-slate-300 disabled:opacity-30">
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 px-1 text-xs font-tech font-bold uppercase tracking-wider">
            <span className="text-rose-200 truncate">{result.left.label}</span>
            <span className="text-emerald-200 truncate">{result.right.label}</span>
          </div>

          {differences.length === 0 && <p className="text-sm text-emerald-200 px-1">Aucune différence : les deux contenus sont identiques.</p>}

          <div className="space-y-2">
            {shown.map((item) => {
              const focused = differences[cursor]?.id === item.id;
              return (
                <div key={item.id} ref={(el) => { rows.current[item.id] = el; }} className={`rounded-xl border bg-[#0B1121]/90 p-3 space-y-2 transition-all ${KIND[item.kind].row} ${focused ? 'ring-2 ring-violet-300' : ''}`}>
                  <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-tech font-bold uppercase ${KIND[item.kind].cls}`}>
                    {KIND[item.kind].label}
                    {item.kind === 'moved' && item.left && item.right ? ` · P${item.left.index + 1} → P${item.right.index + 1}` : ''}
                    {item.kind === 'modified' && item.similarity !== undefined ? ` · ${Math.round(item.similarity * 100)} % similaire` : ''}
                  </span>
                  <div className="grid grid-cols-2 gap-3">
                    <Side item={item} side="left" />
                    <Side item={item} side="right" />
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
