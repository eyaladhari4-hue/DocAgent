import { LoaderCircle, Save } from 'lucide-react';
import { useState } from 'react';
import type { DocumentSummary } from '../../types';

export function TextInput({ busy, onSubmit }: { busy: boolean; onSubmit: (title: string, text: string, format: 'txt' | 'md') => Promise<DocumentSummary | null> }) {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [format, setFormat] = useState<'txt' | 'md'>('txt');
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;

  const submit = async () => {
    const doc = await onSubmit(title.trim() || 'Texte saisi', text, format);
    if (doc) {
      setText('');
      setTitle('');
    }
  };

  return (
    <div className="rounded-2xl border-2 border-dashed border-cyan-400/40 bg-slate-950/75 p-5 space-y-3" id="text-input-zone">
      <div className="grid sm:grid-cols-[1fr_auto] gap-3">
        <input value={title} onChange={(e) => setTitle(e.target.value.slice(0, 120))} placeholder="Titre du document" aria-label="Titre du document" className="rounded-xl bg-slate-900 border border-white/10 focus:border-cyan-400/60 focus:outline-none px-3 py-2 text-sm text-white" />
        <select value={format} onChange={(e) => setFormat(e.target.value as 'txt' | 'md')} aria-label="Format du texte" className="rounded-xl bg-slate-900 border border-white/10 px-3 py-2 text-sm text-white">
          <option value="txt">Texte brut</option>
          <option value="md">Markdown</option>
        </select>
      </div>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={10}
        aria-label="Texte à analyser"
        placeholder="Collez ou saisissez directement le texte à analyser…"
        className="w-full rounded-xl bg-slate-900 border border-white/10 focus:border-cyan-400/60 focus:outline-none px-3 py-2 text-sm text-white font-mono leading-relaxed"
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-slate-400">{words} mot(s) · {text.length} caractère(s)</span>
        <button type="button" disabled={busy || text.trim().length < 20} onClick={() => void submit()} className="inline-flex items-center gap-2 px-4 py-2 rounded-xl font-tech font-bold text-xs uppercase tracking-wider text-slate-950 bg-gradient-to-r from-cyan-300 to-sky-300 disabled:opacity-40">
          {busy ? <LoaderCircle className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} Enregistrer comme document
        </button>
      </div>
    </div>
  );
}
