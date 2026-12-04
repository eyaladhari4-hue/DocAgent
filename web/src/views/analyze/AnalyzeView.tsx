import { BrainCircuit, CircleExclamationPoint, CloudUpload, Radar, ShieldCheck, TextCursorInput, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import { StrikeButton, type StrikeHandle } from '../../components/fx/StrikeButton';
import { useStorm } from '../../components/fx/ThorStorm';
import { playThunderSound } from '../../lib/audio';
import { isMotionReduced } from '../../lib/a11y/settings';
import { useAnalysis } from '../../lib/hooks';
import { acceptAttribute, useUpload } from '../../lib/upload';
import { errorText, useApp } from '../../store/app';
import { VOICE_EVENT } from '../../lib/voiceCommands';
import type { TaskName, VoiceCommand } from '../../types';
import { TaskProgress } from './TaskProgress';
import { DocumentList } from './DocumentList';
import { DropZone, type CrumpleState } from './DropZone';
import { OverviewPanel } from './OverviewPanel';
import { TextInput } from './TextInput';
import { PageHeader } from '../../components/layout/PageHeader';
import { SecurityStatusList } from '../../components/security/SecurityStatus';
import { useViewActive } from '../../lib/viewActive';

const STORM_END_MS = 3300;
const STATUS_SWITCH_MS = 1850;
const IMPACT_MS = 400;
const CALM_END_MS = 900;

export function AnalyzeView() {
  const { documents, active, notify, setAnalysis, health, reuseIn, setView } = useApp();
  const activeDocumentId = active.analyze;
  const storm = useStorm();
  const doc = documents.find((d) => d.id === activeDocumentId) ?? null;
  const payload = useAnalysis(activeDocumentId);
  const strikeRef = useRef<StrikeHandle>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const timers = useRef<number[]>([]);
  const { upload, createFromText, uploading, errors: uploadErrors, scans, retry } = useUpload('analyze');
  const [source, setSource] = useState<'file' | 'text'>('file');
  const [instructions, setInstructions] = useState('');
  const [warn, setWarn] = useState(false);
  const [crumple, setCrumple] = useState<CrumpleState>('idle');
  const [launchError, setLaunchError] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);

  useEffect(
    () => () => {
      timers.current.forEach(clearTimeout);
      useStorm.getState().stop();
      document.body.classList.remove('animate-screen-shake');
    },
    [],
  );

  const viewActive = useViewActive();
  useEffect(() => {
    if (viewActive || timers.current.length === 0) return;
    timers.current.forEach(clearTimeout);
    timers.current = [];
    useStorm.getState().stop();
    document.body.classList.remove('animate-screen-shake');
    setCrumple('idle');
    setLaunching(false);
  }, [viewActive]);

  const onFiles = async (files: File[]) => {
    setWarn(false);
    await upload(files);
  };

  const schedule = (fn: () => void, ms: number) => timers.current.push(window.setTimeout(fn, ms));

  const triggerThorAnalysis = async () => {
    if (!doc) {
      setWarn(true);
      window.setTimeout(() => setWarn(false), 1200);
      return;
    }
    if (launching) return;
    timers.current.forEach(clearTimeout);
    timers.current = [];
    setLaunchError(null);
    setLaunching(true);
    setCrumple('idle');
    document.body.classList.remove('animate-screen-shake');

    let apiError: string | null = null;
    const started = api
      .runTasks(doc.id, { tasks: ['comprehension'], instructions: instructions.trim() || undefined })
      .then((res) => setAnalysis(doc.id, res))
      .catch((e) => {
        apiError = errorText(e);
      });

    const calm = isMotionReduced();
    if (!calm) await strikeRef.current?.strike();
    await Promise.resolve();
    if (apiError) {
      setLaunchError(apiError);
      setLaunching(false);
      return;
    }

    if (calm) {
      storm.start(window.innerWidth / 2, window.innerHeight / 2, `Analyse générale de « ${doc.filename} » : erreurs, structure et cohérence…`, true);
      schedule(() => {
        useStorm.getState().stop();
        setLaunching(false);
        resultsRef.current?.scrollIntoView({ block: 'start' });
      }, CALM_END_MS);
      await started;
      if (apiError) {
        timers.current.forEach(clearTimeout);
        useStorm.getState().stop();
        setLaunching(false);
        setLaunchError(apiError);
      }
      return;
    }

    playThunderSound();
    void document.body.offsetWidth;
    document.body.classList.add('animate-screen-shake');
    setCrumple('crumpling');
    const rect = strikeRef.current?.rect();
    storm.start(rect ? rect.left + rect.width / 2 : window.innerWidth / 2, rect ? rect.top + rect.height / 2 : window.innerHeight / 2, `Éclairs & tempête de feuilles sur « ${doc.filename} »…`);

    schedule(() => useStorm.getState().setStatus('Analyse générale en cours : erreurs, structure et cohérence…'), STATUS_SWITCH_MS - IMPACT_MS);
    schedule(() => {
      useStorm.getState().stop();
      document.body.classList.remove('animate-screen-shake');
      setCrumple('uncrumpling');
      setLaunching(false);
      resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, STORM_END_MS - IMPACT_MS);
    schedule(() => setCrumple('idle'), STORM_END_MS - IMPACT_MS + 650);

    await started;
    if (apiError) {
      timers.current.forEach(clearTimeout);
      useStorm.getState().stop();
      document.body.classList.remove('animate-screen-shake');
      setCrumple('idle');
      setLaunching(false);
      setLaunchError(apiError);
    }
  };

  const retryTask = async (task: TaskName) => {
    if (!doc) return;
    try {
      setAnalysis(doc.id, await api.runTasks(doc.id, { tasks: [task], instructions: instructions.trim() || undefined }));
    } catch (e) {
      notify('error', errorText(e));
    }
  };

  const triggerRef = useRef(triggerThorAnalysis);
  triggerRef.current = triggerThorAnalysis;
  useEffect(() => {
    const onVoice = (e: Event) => {
      const action = (e as CustomEvent<VoiceCommand['action']>).detail;
      if (useApp.getState().view !== 'analyze') return;
      if (action === 'import_document') {
        setSource('file');
        window.setTimeout(() => document.getElementById('file-upload')?.click(), 50);
      } else if (action === 'start_analysis') void triggerRef.current();
    };
    window.addEventListener(VOICE_EVENT, onVoice);
    return () => window.removeEventListener(VOICE_EVENT, onVoice);
  }, []);

  const reuse = async () => {
    if (!doc) return;
    const copy = await reuseIn(doc.id, 'intelligence');
    if (copy) setView('intelligence');
  };

  const analysis = payload?.analysis;
  const compRun = analysis?.tasks.comprehension;
  const hasResults = Boolean(analysis && compRun && (compRun.status !== 'pending' || analysis.comprehension));
  const accept = acceptAttribute(health);

  return (
    <section id="page-analyze" className="relative z-10 flex-grow">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 pb-24 space-y-8">
        <PageHeader kicker="Chambre d’analyse holographique" title="Analyser" accent="un document" icon={<Radar className="w-3.5 h-3.5" />} description="Importez un fichier (PDF, DOCX, TXT, Markdown, HTML, image) ou collez du texte, puis frappez avec Mjölnir : en une seule lecture rapide, DocuHero compte les erreurs, les suggestions de structure et les incohérences, donne un score de qualité et des exemples précis. Le document n’est jamais modifié ici ; pour corriger, passez à Intelligence documentaire." />

        {health && !health.llm.configured && (
          <div className="flex items-start gap-3 p-4 rounded-2xl bg-amber-500/10 border border-amber-400/40 text-amber-100 text-sm">
            <CircleExclamationPoint className="w-5 h-5 shrink-0 text-amber-300" />
            <p>
              Aucune clé <code className="font-mono">GROQ_API_KEY</code> n’est configurée sur le serveur : l’import et l’extraction fonctionnent, mais l’analyse IA et l’assistant sont désactivés tant que la clé n’est pas
              renseignée dans <code className="font-mono">.env</code>.
            </p>
          </div>
        )}

        <div className="rounded-3xl bg-[#0B1121]/90 border border-white/10 p-6 sm:p-10 shadow-[0_0_50px_rgba(0,240,255,0.08)] backdrop-blur-xl space-y-6 relative">
          <div role="tablist" aria-label="Source du document" className="inline-flex p-1 rounded-xl bg-slate-950/80 border border-white/10">
            {(
              [
                ['file', 'Importer un fichier', <CloudUpload key="f" className="w-4 h-4" />],
                ['text', 'Coller un texte', <TextCursorInput key="t" className="w-4 h-4" />],
              ] as const
            ).map(([id, label, icon]) => (
              <button key={id} type="button" role="tab" aria-selected={source === id} onClick={() => setSource(id)} className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg font-tech font-bold text-xs uppercase tracking-wider transition-all ${source === id ? 'bg-cyan-500/20 text-cyan-100 border border-cyan-400/50' : 'text-slate-400 hover:text-white border border-transparent'}`}>
                {icon} {label}
              </button>
            ))}
          </div>
          {source === 'file' ? (
            <DropZone onFiles={(f) => void onFiles(f)} uploading={uploading} crumple={crumple} warn={warn} activeName={doc?.filename ?? null} accept={accept} maxMb={health?.limits.maxFileMb ?? 20} />
          ) : (
            <TextInput busy={uploading} onSubmit={(title, text, format) => createFromText(title, text, format)} />
          )}

          <SecurityStatusList entries={scans} onRetry={(e) => void retry(e)} />

          {uploadErrors.length > 0 && (
            <ul className="space-y-1.5" role="alert">
              {uploadErrors.map((e) => (
                <li key={e.filename + e.message} className="flex items-start gap-2 p-3 rounded-xl bg-rose-500/10 border border-rose-400/40 text-rose-100 text-sm">
                  <CircleExclamationPoint className="w-4 h-4 mt-0.5 shrink-0" />
                  <span>
                    <strong>{e.filename}</strong> — {e.message}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <DocumentList workspace="analyze" />

          <label className="block space-y-1.5">
            <span className="font-tech font-bold text-xs uppercase tracking-wider text-slate-300">Consignes personnalisées (facultatif)</span>
            <textarea
              value={instructions}
              onChange={(e) => setInstructions(e.target.value.slice(0, 1500))}
              rows={2}
              placeholder="Ex. : concentre-toi sur les obligations contractuelles et les échéances."
              className="w-full rounded-xl bg-slate-950/80 border border-white/10 focus:border-cyan-400/60 focus:outline-none px-3 py-2 text-sm text-white placeholder:text-slate-500"
            />
          </label>

          <div className="relative flex flex-col sm:flex-row items-center justify-center gap-4 pt-2">
            <StrikeButton
              ref={strikeRef}
              id="mjolnir-analyze-btn"
              onClick={() => void triggerThorAnalysis()}
              disabled={launching || compRun?.status === 'running'}
              className="w-full sm:w-auto min-w-[290px] py-4 px-8 rounded-2xl font-tech font-bold text-lg uppercase tracking-widest text-slate-950 bg-gradient-to-r from-cyan-400 via-sky-300 to-amber-300 hover:from-cyan-300 hover:to-amber-200 shadow-[0_0_30px_rgba(0,240,255,0.45)] hover:shadow-[0_0_45px_rgba(0,240,255,0.75)] transition-all flex items-center justify-center gap-3 hover:-translate-y-0.5 active:scale-95 disabled:opacity-70 disabled:cursor-not-allowed"
            >
              <Zap className="w-6 h-6 text-slate-950" />
              <span>{compRun?.status === 'running' ? 'Analyse en cours…' : 'Analyser le document'}</span>
            </StrikeButton>
          </div>

          {warn && (
            <div id="upload-warning-msg" role="alert" className="text-center p-3 rounded-xl bg-amber-500/15 border border-amber-400/40 text-amber-200 font-tech text-sm uppercase tracking-wider">
              ⚠️ Veuillez d’abord importer un fichier, saisir un texte ou sélectionner un document dans la liste avant de lancer l’analyse.
            </div>
          )}
          {launchError && (
            <div role="alert" className="flex items-start gap-2 p-3 rounded-xl bg-rose-500/10 border border-rose-400/40 text-rose-100 text-sm">
              <CircleExclamationPoint className="w-4 h-4 mt-0.5 shrink-0" /> {launchError}
            </div>
          )}
        </div>

        <div ref={resultsRef} id="analyze-results-container" className={`${hasResults ? '' : 'hidden'} space-y-6 scroll-mt-24`}>
          {analysis && doc && payload && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 rounded-2xl bg-slate-900/90 border border-cyan-400/40">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-cyan-500/20 border border-cyan-400/50 flex items-center justify-center text-cyan-300">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-tech font-bold text-sm uppercase tracking-wider text-cyan-300">{compRun?.status === 'running' ? 'Analyse en cours' : 'Analyse générale terminée'}</div>
                    <div id="analyzed-doc-title" className="text-white font-semibold text-sm truncate">
                      {doc.filename}
                    </div>
                  </div>
                </div>
                {!analysis.comprehension && (
                <button type="button" onClick={() => void reuse()} title="Crée une copie indépendante dans Intelligence documentaire (nouvel identifiant, résultats séparés)" className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-cyan-400/40 text-cyan-100 text-xs font-tech font-bold uppercase tracking-wider hover:bg-cyan-500/10">
                  <BrainCircuit className="w-4 h-4" /> Réutiliser dans Intelligence documentaire
                </button>
                )}
              </div>

              {compRun?.status !== 'done' && <TaskProgress analysis={analysis} only={['comprehension']} onRetry={(t) => void retryTask(t)} title="Analyse générale" />}

              {analysis.comprehension && <OverviewPanel docId={doc.id} data={analysis.comprehension} blocks={payload.workingBlocks} onReuse={() => void reuse()} />}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
