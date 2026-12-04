import { CircleExclamationPoint, ClipboardPaste, CloudUpload, Copy, LoaderCircle } from 'lucide-react';
import { useEffect, useState, type DragEvent } from 'react';
import { acceptAttribute, useUpload } from '../../lib/upload';
import { VOICE_EVENT } from '../../lib/voiceCommands';
import { useApp } from '../../store/app';
import type { VoiceCommand } from '../../types';
import { DocumentList } from '../analyze/DocumentList';
import { TextInput } from '../analyze/TextInput';
import { SecurityStatusList } from '../../components/security/SecurityStatus';

export function SourcePanel() {
  const { documents, health, reuseIn } = useApp();
  const { upload, createFromText, uploading, errors, scans, retry } = useUpload('intelligence');
  const [source, setSource] = useState<'paste' | 'file'>('file');
  const [dragOver, setDragOver] = useState(false);
  const [reuseId, setReuseId] = useState('');
  const [copying, setCopying] = useState(false);
  const accept = acceptAttribute(health);
  const analyzeDocs = documents.filter((d) => d.workspace === 'analyze');

  useEffect(() => {
    const onVoice = (e: Event) => {
      if ((e as CustomEvent<VoiceCommand['action']>).detail !== 'import_document' || useApp.getState().view !== 'intelligence') return;
      setSource('file');
      window.setTimeout(() => document.getElementById('intelligence-file-upload')?.click(), 50);
    };
    window.addEventListener(VOICE_EVENT, onVoice);
    return () => window.removeEventListener(VOICE_EVENT, onVoice);
  }, []);

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    void upload(Array.from(e.dataTransfer.files ?? []));
  };

  return (
    <section className="rounded-3xl bg-[#0B121E]/90 border border-white/10 p-5 space-y-4" id="intelligence-source">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Source du document" className="inline-flex p-1 rounded-xl bg-[#070C16] border border-white/10">
          <button type="button" role="tab" aria-selected={source === 'paste'} onClick={() => setSource('paste')} className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg font-tech font-bold text-xs uppercase tracking-wider ${source === 'paste' ? 'bg-cyan-500/20 text-cyan-100 border border-cyan-400/50' : 'text-slate-400 border border-transparent hover:text-white'}`}>
            <ClipboardPaste className="w-4 h-4" /> Coller un texte
          </button>
          <button type="button" role="tab" aria-selected={source === 'file'} onClick={() => setSource('file')} className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg font-tech font-bold text-xs uppercase tracking-wider ${source === 'file' ? 'bg-cyan-500/20 text-cyan-100 border border-cyan-400/50' : 'text-slate-400 border border-transparent hover:text-white'}`}>
            <CloudUpload className="w-4 h-4" /> Importer un document
          </button>
        </div>
        {analyzeDocs.length > 0 && (
          <div className="flex items-center gap-2">
            <select value={reuseId} onChange={(e) => setReuseId(e.target.value)} aria-label="Document d’Analyser à réutiliser" className="rounded-lg bg-[#070C16] border border-white/10 px-2 py-1.5 text-xs text-white max-w-[200px]">
              <option value="">Réutiliser un document d’Analyser…</option>
              {analyzeDocs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.filename}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!reuseId || copying}
              onClick={async () => {
                setCopying(true);
                await reuseIn(reuseId, 'intelligence');
                setCopying(false);
                setReuseId('');
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-cyan-400/40 text-cyan-100 text-[11px] font-tech font-bold uppercase disabled:opacity-40"
            >
              {copying ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <Copy className="w-3.5 h-3.5" />} Copier ici
            </button>
          </div>
        )}
      </div>

      <div hidden={source !== 'paste'}>
        <TextInput busy={uploading} onSubmit={(title, text, format) => createFromText(title, text, format)} />
      </div>
      <div hidden={source !== 'file'}>
        <label
          id="intelligence-drop-zone"
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
          className={`block cursor-pointer text-center rounded-2xl border-2 border-dashed p-8 transition-all ${dragOver ? 'border-cyan-300 bg-cyan-500/10' : 'border-cyan-400/40 bg-[#070C16]/80 hover:border-cyan-300'}`}
        >
          <input
            id="intelligence-file-upload"
            type="file"
            multiple
            accept={accept}
            className="sr-only"
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              void upload(files);
            }}
          />
          <span className="inline-flex w-14 h-14 rounded-2xl bg-cyan-500/15 border border-cyan-400/50 items-center justify-center text-cyan-300 mb-2">{uploading ? <LoaderCircle className="w-7 h-7 animate-spin" /> : <CloudUpload className="w-7 h-7" />}</span>
          <span className="block font-display font-bold text-white uppercase tracking-wide">{uploading ? 'Extraction en cours…' : 'Glissez-déposez ou cliquez pour importer'}</span>
          <span className="block text-xs text-slate-400 mt-1">PDF, DOCX, TXT, Markdown (OCR automatique des PDF scannés) — {health?.limits.maxFileMb ?? 20} Mo max. L’original reste intact.</span>
        </label>
      </div>

      <SecurityStatusList entries={scans} onRetry={(e) => void retry(e)} />

      {errors.length > 0 && (
        <ul className="space-y-1.5" role="alert">
          {errors.map((e) => (
            <li key={e.filename + e.message} className="flex items-start gap-2 p-3 rounded-xl bg-rose-500/10 border border-rose-400/40 text-rose-100 text-sm">
              <CircleExclamationPoint className="w-4 h-4 mt-0.5 shrink-0" />
              <span>
                <strong>{e.filename}</strong> — {e.message}
              </span>
            </li>
          ))}
        </ul>
      )}
      <DocumentList workspace="intelligence" />
    </section>
  );
}
