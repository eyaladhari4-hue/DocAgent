import { BookOpen, CircleExclamationPoint, Hammer, RefreshCw } from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api/client';
import { playRevealChime, playThunderSound } from '../../lib/audio';
import { useReducedMotion } from '../../lib/a11y/settings';
import { webglAvailable } from '../../lib/hooks';
import { readElements } from '../../lib/a11y/reader';
import { speakText } from '../../lib/speech';
import { VOICE_EVENT } from '../../lib/voiceCommands';
import { finalBlocks } from '../../lib/segments';
import { errorText, useApp } from '../../store/app';
import type { AnalysisPayload, DocumentSummary, RichFormat, SummaryFocus, SummaryFormat, SummaryLength, VoiceCommand } from '../../types';
import { describeSelection, toScope } from './ui';
import { Awakening2D } from './Awakening2D';
import type { AwakeningStep } from './KnowledgeScene';
import { SummaryResult, summaryToMarkdown, type Density } from './SummaryResult';

const KnowledgeScene = lazy(() => import('./KnowledgeScene').then((m) => ({ default: m.KnowledgeScene })));

type Phase = 'config' | 'sequence' | 'result' | 'error';

const STEP_MS: Record<AwakeningStep, number> = { 1: 1300, 2: 1500, 3: 2000, 4: 1600, 5: 1900 };
const STEP_LABEL: Record<AwakeningStep, string> = {
  1: 'Invocation — le cercle runique s’éveille',
  2: 'Réveil du marteau — Mjölnir se charge d’énergie',
  3: 'Extraction du savoir — le faisceau lit le document',
  4: 'Création de la synthèse — les runes se rassemblent',
  5: 'Révélation finale',
};

const LENGTHS: { value: SummaryLength; label: string; hint: string }[] = [
  { value: 'quick', label: 'Rapide', hint: 'L’essentiel en quelques lignes' },
  { value: 'standard', label: 'Standard', hint: 'Idées, faits, dates, décisions' },
  { value: 'detailed', label: 'Détaillé', hint: 'Tout, section par section' },
];
const FORMATS: { value: SummaryFormat; label: string }[] = [
  { value: 'key_points', label: 'Points clés' },
  { value: 'paragraphs', label: 'Paragraphes exécutifs' },
  { value: 'structured', label: 'Plan structuré' },
];
const FOCUSES: { value: SummaryFocus; label: string; hint: string }[] = [
  { value: 'full', label: 'Synthèse complète', hint: 'Tout le contenu' },
  { value: 'decisions', label: 'Décisions et actions', hint: 'Qui, quoi, quand' },
  { value: 'citations', label: 'Citations traçables', hint: 'Faits sourcés, cliquables' },
];
const DENSITIES: { value: Density; label: string }[] = [
  { value: 'compact', label: 'Compacte' },
  { value: 'comfortable', label: 'Confortable' },
];

const STOP = new Set('les des une pour dans avec sur est sont par plus que qui aux du de la le et the and for with that this from are was were have has will'.split(' '));

export function ResumeExperiencePanel({ docMeta, payload }: { docMeta: DocumentSummary; payload: AnalysisPayload }) {
  const { setAnalysis, notify, selection } = useApp();
  const activeDocumentId = docMeta.id;
  const blocks = useMemo(() => finalBlocks(payload), [payload]);
  const [focus, setFocus] = useState<SummaryFocus>('full');
  const [density, setDensity] = useState<Density>('comfortable');
  const [length, setLength] = useState<SummaryLength>('standard');
  const [format, setFormat] = useState<SummaryFormat>('key_points');
  const [phase, setPhase] = useState<Phase>('config');
  const [step, setStep] = useState<AwakeningStep>(1);
  const [error, setError] = useState<string | null>(null);
  const [use3d, setUse3d] = useState(() => webglAvailable());
  const reduced = useReducedMotion();
  const [unlocked, setUnlocked] = useState(false);
  const [flash, setFlash] = useState(false);
  const stepStarted = useRef(0);
  const requestedAt = useRef(0);

  useEffect(() => {
    setPhase(payload.analysis.summary ? 'result' : 'config');
    setError(null);
  }, [activeDocumentId]);

  const summary = payload.analysis.summary;
  const summaryRun = payload.analysis.tasks.summary;
  const ready = Boolean(summary && summaryRun?.status === 'done' && new Date(summary.generatedAt).getTime() >= requestedAt.current - 2000);
  const failed = phase === 'sequence' && summaryRun?.status === 'failed';

  const keywords = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of blocks.slice(0, 200)) {
      for (const w of b.text.toLowerCase().match(/[\p{L}]{5,}/gu) ?? []) if (!STOP.has(w)) counts.set(w, (counts.get(w) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 16).map(([w]) => w);
  }, [blocks]);
  const docLines = useMemo(() => blocks.slice(0, 12).map((b) => b.text), [blocks]);
  const cardTitles = useMemo(() => {
    const t = ['Vue d’ensemble', 'Idées principales', 'Faits importants', 'Dates et chiffres', 'Décisions', 'Actions', 'Questions ouvertes'];
    if (!summary) return t.slice(0, 5);
    const has: Record<string, boolean> = { 'Faits importants': summary.importantFacts.length > 0, 'Dates et chiffres': summary.keyDatesFigures.length > 0, Décisions: summary.decisions.length > 0, Actions: summary.actionItems.length > 0, 'Questions ouvertes': summary.openQuestions.length > 0 };
    return t.filter((title) => has[title] ?? true).slice(0, 5);
  }, [summary]);

  useEffect(() => {
    if (phase !== 'sequence') return;
    if (failed) {
      setPhase('error');
      setError(summaryRun?.error ?? 'La génération de la synthèse a échoué.');
      return;
    }
    const elapsed = Date.now() - stepStarted.current;
    const wait = Math.max(0, STEP_MS[step] * (reduced ? 0.25 : 1) - elapsed);
    if (step === 3 && !ready) return;
    const t = window.setTimeout(() => {
      stepStarted.current = Date.now();
      if (step < 5) {
        if (step + 1 === 5 && reduced) setUnlocked(true);
        else if (step + 1 === 5) {
          setFlash(true);
          playThunderSound();
          window.setTimeout(() => setFlash(false), 900);
          window.setTimeout(() => {
            setUnlocked(true);
            playRevealChime();
          }, 500);
        }
        setStep((step + 1) as AwakeningStep);
      } else {
        setPhase('result');
      }
    }, wait);
    return () => clearTimeout(t);
  }, [phase, step, ready, failed, summaryRun?.error, reduced]);

  const invoke = async () => {
    setError(null);
    setUnlocked(false);
    requestedAt.current = Date.now();
    try {
      const res = await api.startSummary(docMeta.id, { length, format, focus, scope: toScope(useApp.getState().selection) });
      setAnalysis(docMeta.id, res);
      stepStarted.current = Date.now();
      setStep(1);
      setPhase('sequence');
    } catch (e) {
      setError(errorText(e));
      setPhase('error');
    }
  };

  const invokeRef = useRef(invoke);
  invokeRef.current = invoke;
  useEffect(() => {
    const onVoice = (e: Event) => {
      const action = (e as CustomEvent<VoiceCommand['action']>).detail;
      if (action === 'generate_summary' && useApp.getState().intelligenceMode === 'resume') void invokeRef.current();
      if (action === 'read_summary') {
        const current = useApp.getState().analyses[docMeta.id]?.analysis.summary;
        const shown = document.getElementById('summary-result');
        if (current && shown && shown.offsetParent) readElements([...shown.querySelectorAll('.a11y-doc')], 'summary');
        else if (current) speakText([current.overview.text, ...current.mainIdeas.map((i) => i.text)].join(' '), 'fr-FR');
        else notify('info', 'Aucun résumé à lire pour ce document : générez-le d’abord.');
      }
    };
    window.addEventListener(VOICE_EVENT, onVoice);
    return () => window.removeEventListener(VOICE_EVENT, onVoice);
  }, [docMeta.id, notify]);

  const copy = async () => {
    if (!summary) return;
    try {
      await navigator.clipboard.writeText(summaryToMarkdown(summary, docMeta));
      notify('success', 'Synthèse copiée dans le presse-papiers.');
    } catch {
      notify('error', 'Copie impossible : autorisez l’accès au presse-papiers.');
    }
  };

  const exportAs = (fmt: RichFormat) => {
    api.exportSummary(docMeta.id, fmt).catch((e) => notify('error', errorText(e)));
  };

  return (
    <div className="space-y-6" id="resume-experience-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-amber-500/10 border border-amber-400/30">
          <Hammer className="w-4 h-4 text-amber-300" />
          <span className="font-tech font-bold text-xs uppercase tracking-[0.2em] text-amber-200">Résumé instantané · Mjölnir</span>
        </div>
        <span className="text-xs text-slate-400">
          Cible : <strong className="text-slate-200">{describeSelection(selection, blocks)}</strong>
        </span>
      </div>

      {(phase === 'config' || phase === 'error') && (
        <div className="rounded-3xl bg-[#0B121E]/90 border border-amber-400/30 p-5 space-y-5">
          <fieldset className="space-y-2">
            <legend className="font-tech font-bold text-xs uppercase tracking-[0.25em] text-amber-200 mb-2">Longueur</legend>
            <div className="grid grid-cols-3 gap-2">
              {LENGTHS.map((l) => (
                <button key={l.value} type="button" aria-pressed={length === l.value} onClick={() => setLength(l.value)} className={`text-left p-3 rounded-xl border transition-all ${length === l.value ? 'bg-amber-500/15 border-amber-300 text-white' : 'border-white/10 text-slate-300 hover:border-amber-400/40'}`}>
                  <div className="font-tech font-bold text-sm uppercase">{l.label}</div>
                  <div className="text-[11px] text-slate-400">{l.hint}</div>
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="font-tech font-bold text-xs uppercase tracking-[0.25em] text-amber-200 mb-2">Format</legend>
            <div className="grid grid-cols-3 gap-2">
              {FORMATS.map((f) => (
                <button key={f.value} type="button" aria-pressed={format === f.value} onClick={() => setFormat(f.value)} className={`p-3 rounded-xl border font-tech font-bold text-xs uppercase transition-all ${format === f.value ? 'bg-amber-500/15 border-amber-300 text-white' : 'border-white/10 text-slate-300 hover:border-amber-400/40'}`}>
                  {f.label}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="font-tech font-bold text-xs uppercase tracking-[0.25em] text-amber-200 mb-2">Mode de focus</legend>
            <div className="grid grid-cols-3 gap-2">
              {FOCUSES.map((f) => (
                <button key={f.value} type="button" aria-pressed={focus === f.value} onClick={() => setFocus(f.value)} className={`text-left p-3 rounded-xl border transition-all ${focus === f.value ? 'bg-amber-500/15 border-amber-300 text-white' : 'border-white/10 text-slate-300 hover:border-amber-400/40'}`}>
                  <div className="font-tech font-bold text-xs uppercase">{f.label}</div>
                  <div className="text-[11px] text-slate-400">{f.hint}</div>
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="space-y-2">
            <legend className="font-tech font-bold text-xs uppercase tracking-[0.25em] text-amber-200 mb-2">Densité d’affichage</legend>
            <div className="inline-flex p-1 rounded-xl bg-slate-950 border border-white/10">
              {DENSITIES.map((d) => (
                <button key={d.value} type="button" aria-pressed={density === d.value} onClick={() => setDensity(d.value)} className={`px-3 py-1.5 rounded-lg font-tech font-bold text-xs uppercase ${density === d.value ? 'bg-amber-500/20 text-white' : 'text-slate-400'}`}>
                  {d.label}
                </button>
              ))}
            </div>
          </fieldset>
          <button type="button" onClick={() => void invoke()} disabled={payload.analysis.status === 'running' || !payload.llmConfigured} className="hero-btn-primary w-full flex items-center justify-center gap-3 px-7 py-4 rounded-2xl font-tech font-bold text-base uppercase tracking-wider text-slate-950 disabled:opacity-50">
            <Hammer className="w-5 h-5" /> Générer le résumé
          </button>
          {payload.analysis.status === 'running' && <p className="text-xs text-amber-200">Un traitement est déjà en cours sur ce document : patientez quelques secondes.</p>}
          {summary && (
            <button type="button" onClick={() => setPhase('result')} className="text-xs text-cyan-300 underline">
              Voir le dernier résumé
            </button>
          )}
        </div>
      )}

      {phase === 'error' && error && (
        <div role="alert" className="rounded-2xl border border-rose-400/50 bg-rose-500/10 p-5 flex flex-wrap items-center justify-between gap-3 shadow-[0_0_30px_rgba(244,63,94,0.2)]">
          <div className="flex items-start gap-3 text-rose-100">
            <CircleExclamationPoint className="w-5 h-5 shrink-0 text-rose-300" />
            <div>
              <div className="font-tech font-bold text-xs uppercase tracking-[0.25em] text-rose-300">Invocation interrompue</div>
              <p className="text-sm">{error}</p>
            </div>
          </div>
          <button type="button" onClick={() => void invoke()} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-rose-300/60 text-rose-100 font-tech font-bold text-xs uppercase">
            <RefreshCw className="w-4 h-4" /> Réessayer
          </button>
        </div>
      )}

      {phase === 'sequence' && (
        <ol className="flex items-center justify-center gap-2" aria-label="Étapes de l’éveil du savoir">
          {([1, 2, 3, 4, 5] as AwakeningStep[]).map((n) => (
            <li
              key={n}
              aria-current={n === step ? 'step' : undefined}
              className={`w-8 h-8 rounded-full flex items-center justify-center font-display font-bold text-xs border transition-all duration-500 ${n < step ? 'border-cyan-400/70 bg-cyan-500/20 text-cyan-100' : n === step ? 'border-cyan-300 bg-cyan-400/30 text-white shadow-[0_0_16px_rgba(0,240,255,0.6)] scale-110' : 'border-white/15 text-slate-500'}`}
            >
              {n}
            </li>
          ))}
        </ol>
      )}

      {phase === 'sequence' && (
        <div className="relative h-[520px] rounded-3xl overflow-hidden border border-cyan-400/30 bg-[#02040b]" id="knowledge-awakening">
          <div className="absolute inset-0 bg-black transition-opacity duration-700" style={{ opacity: step >= 1 ? 0.45 : 0 }} />
          {use3d && !reduced ? (
            <Suspense fallback={<div className="absolute inset-0 flex items-center justify-center text-cyan-300 font-tech uppercase tracking-widest text-sm">Chargement de la scène 3D…</div>}>
              <div className="absolute inset-0">
                <KnowledgeScene step={step} docTitle={docMeta.filename} docLines={docLines} keywords={keywords} cardTitles={cardTitles} onError={() => setUse3d(false)} />
              </div>
            </Suspense>
          ) : (
            <Awakening2D step={step} keywords={keywords} cardTitles={cardTitles} docTitle={docMeta.filename} />
          )}
          {flash && <div className="absolute inset-0 bg-gradient-to-b from-white to-cyan-300 flash-out pointer-events-none" />}
          <div className="absolute top-4 inset-x-0 flex justify-center pointer-events-none">
            <div className="px-5 py-2.5 rounded-2xl bg-[#040711]/85 border border-cyan-400/50 text-center">
              <div className="font-tech text-[10px] uppercase tracking-[0.3em] text-cyan-300">Étape {step} / 5</div>
              <div className="font-display font-bold text-sm text-white uppercase tracking-wider" role="status">
                {STEP_LABEL[step]}
                {step === 3 && !ready ? ' …' : ''}
              </div>
            </div>
          </div>
          {unlocked && step === 5 && (
            <div className="absolute bottom-10 inset-x-0 text-center pointer-events-none">
              <div className="font-display font-black text-3xl sm:text-4xl text-white tracking-[0.15em] unlocked-glow card-reveal">SAVOIR DÉVERROUILLÉ</div>
            </div>
          )}
          <div className="absolute bottom-3 right-4 text-[10px] font-tech uppercase tracking-widest text-slate-500">{use3d && !reduced ? 'Rendu 3D WebGL' : 'Mode 2D de secours'}</div>
        </div>
      )}

      {phase === 'result' && summary && <SummaryResult summary={summary} doc={docMeta} blocks={blocks} density={density} onDensity={setDensity} onCopy={() => void copy()} onExport={exportAs} onAgain={() => void invoke()} onBack={() => setPhase('config')} />}
      {phase === 'result' && !summary && (
        <p className="text-center text-slate-400 flex items-center justify-center gap-2">
          <BookOpen className="w-4 h-4" /> Aucun résumé disponible.
        </p>
      )}
    </div>
  );
}
