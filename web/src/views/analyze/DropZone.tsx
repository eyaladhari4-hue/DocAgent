import { CloudUpload, FileCheck, FileQuestionMark, LoaderCircle } from 'lucide-react';
import { useRef, useState, type DragEvent } from 'react';

export type CrumpleState = 'idle' | 'crumpling' | 'uncrumpling';

interface Props {
  onFiles: (files: File[]) => void;
  uploading: boolean;
  crumple: CrumpleState;
  warn: boolean;
  activeName: string | null;
  accept: string;
  maxMb: number;
}

export function DropZone({ onFiles, uploading, crumple, warn, activeName, accept, maxMb }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const files = Array.from(e.dataTransfer.files ?? []);
    if (files.length) onFiles(files);
  };

  return (
    <div
      id="drop-zone"
      role="button"
      tabIndex={0}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        setOver(false);
      }}
      onDrop={onDrop}
      onClick={() => inputRef.current?.click()}
      className={`group relative cursor-pointer rounded-2xl border-2 border-dashed p-10 sm:p-14 text-center transition-all duration-300 shadow-[inset_0_0_35px_rgba(0,240,255,0.08)] overflow-hidden ${
        warn ? 'border-amber-400 bg-amber-500/10 animate-pulse shadow-[0_0_30px_rgba(251,191,36,0.35)]' : over ? 'border-cyan-300 bg-cyan-950/40 scale-[1.01]' : 'border-cyan-400/50 hover:border-cyan-300 bg-slate-950/75 hover:bg-slate-900/95'
      } ${crumple === 'crumpling' ? 'animate-paper-crumple' : crumple === 'uncrumpling' ? 'animate-paper-uncrumple' : ''}`}
    >
      <div
        id="crumpled-paper-overlay"
        className={`${crumple === 'crumpling' ? '' : 'hidden'} pointer-events-none absolute inset-0 z-20 opacity-90`}
        style={{
          background:
            'linear-gradient(125deg, rgba(255,255,255,0.22) 0%, transparent 28%, rgba(0,0,0,0.45) 30%, rgba(255,255,255,0.18) 52%, rgba(0,0,0,0.5) 55%, transparent 78%, rgba(255,255,255,0.25) 100%), linear-gradient(38deg, transparent 15%, rgba(255,255,255,0.2) 32%, rgba(0,0,0,0.42) 35%, transparent 62%, rgba(255,255,255,0.22) 78%, rgba(0,0,0,0.45) 81%)',
        }}
      >
        <svg className="absolute inset-0 w-full h-full" viewBox="0 0 400 200" preserveAspectRatio="none" aria-hidden="true">
          <g fill="none" strokeLinecap="round">
            <path d="M0 62 L118 88 L214 54 L312 96 L400 70" stroke="rgba(255,255,255,0.55)" strokeWidth="1.4" />
            <path d="M0 64 L118 90 L214 56 L312 98 L400 72" stroke="rgba(0,0,0,0.55)" strokeWidth="1.6" />
            <path d="M0 150 L96 128 L206 160 L298 132 L400 152" stroke="rgba(255,255,255,0.5)" strokeWidth="1.3" />
            <path d="M0 152 L96 130 L206 162 L298 134 L400 154" stroke="rgba(0,0,0,0.5)" strokeWidth="1.5" />
            <path d="M118 0 L138 88 L104 128 L130 200" stroke="rgba(255,255,255,0.45)" strokeWidth="1.2" />
            <path d="M120 0 L140 88 L106 128 L132 200" stroke="rgba(0,0,0,0.45)" strokeWidth="1.4" />
            <path d="M286 0 L270 96 L298 132 L276 200" stroke="rgba(255,255,255,0.45)" strokeWidth="1.2" />
            <path d="M288 0 L272 96 L300 132 L278 200" stroke="rgba(0,0,0,0.45)" strokeWidth="1.4" />
            <path d="M214 56 L206 160" stroke="rgba(255,255,255,0.35)" strokeWidth="1" />
          </g>
        </svg>
      </div>
      <input
        ref={inputRef}
        id="file-upload"
        type="file"
        multiple
        accept={accept}
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) onFiles(files);
        }}
      />
      <span className="absolute top-3 left-3 w-5 h-5 border-t-2 border-l-2 border-cyan-400 rounded-tl-md" />
      <span className="absolute top-3 right-3 w-5 h-5 border-t-2 border-r-2 border-cyan-400 rounded-tr-md" />
      <span className="absolute bottom-3 left-3 w-5 h-5 border-b-2 border-l-2 border-cyan-400 rounded-bl-md" />
      <span className="absolute bottom-3 right-3 w-5 h-5 border-b-2 border-r-2 border-cyan-400 rounded-br-md" />

      <div className="w-20 h-20 mx-auto rounded-2xl bg-gradient-to-br from-cyan-500/20 to-blue-600/20 border border-cyan-400/50 flex items-center justify-center text-cyan-300 group-hover:scale-110 group-hover:shadow-[0_0_30px_rgba(0,240,255,0.45)] transition-all mb-4">
        {uploading ? <LoaderCircle className="w-10 h-10 animate-spin" /> : <CloudUpload className="w-10 h-10" />}
      </div>
      <h2 className="font-display font-bold text-xl sm:text-2xl text-white uppercase tracking-wide">{uploading ? 'Extraction en cours…' : 'Glissez & Déposez vos fichiers ici'}</h2>
      <p className="text-sm text-slate-400 mt-2">
        Glisser-déposer (PDF, DOCX, TXT, Markdown, HTML, PNG, JPG — {maxMb} Mo max, plusieurs fichiers acceptés) ou <span className="text-cyan-300 underline">cliquez pour importer depuis votre ordinateur</span>
      </p>
      <div
        id="uploaded-file-name"
        className={`mt-5 inline-flex items-center gap-2.5 px-4 py-2 rounded-full border text-xs sm:text-sm font-tech ${activeName ? 'border-emerald-400/50 bg-emerald-950/30 text-slate-300' : 'bg-slate-900 border-cyan-500/35 text-slate-300'}`}
      >
        {activeName ? (
          <>
            <FileCheck className="w-4 h-4 text-emerald-400" />
            <span className="text-cyan-200 font-semibold">{activeName}</span>
            <span className="text-emerald-400 text-xs">(Prêt pour l’analyse)</span>
          </>
        ) : (
          <>
            <FileQuestionMark className="w-4 h-4 text-amber-400" />
            <span>Aucun fichier importé pour le moment</span>
          </>
        )}
      </div>
    </div>
  );
}
