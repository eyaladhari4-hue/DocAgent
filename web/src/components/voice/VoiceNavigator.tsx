import { Mic, MicOff, Volume2, VolumeX } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { api } from '../../api/client';
import { TTS_EVENT } from '../../lib/a11y/reader';
import { recognitionCtor, recognitionErrorText, speakText, synthesisSupported, type Recognition } from '../../lib/speech';
import { ACTION_LABEL, dispatchVoiceAction, matchVoiceCommand, normalizeSpeech, type VoiceLang } from '../../lib/voiceCommands';
import { errorText, useApp, VIEW_TITLE, type View } from '../../store/app';
import type { VoiceCommand } from '../../types';

interface VoiceState {
  listening: boolean;
  lang: VoiceLang;
  announce: boolean;
  last: string;
  stop: () => void;
  setState: (patch: Partial<Omit<VoiceState, 'setState'>>) => void;
}

export const useVoice = create<VoiceState>((set) => ({
  listening: false,
  lang: 'fr-FR',
  announce: true,
  last: '',
  stop: () => undefined,
  setState: (patch) => set(patch),
}));

const SECTION_VIEW: Record<NonNullable<VoiceCommand['section']>, View> = { home: 'home', analyze: 'analyze', intelligence: 'intelligence', review: 'review', reports: 'reports', grot: 'grot' };

const DUPLICATE_WINDOW_MS = 2500;

export function executeVoiceCommand(command: VoiceCommand, lang: VoiceLang): string | null {
  const app = useApp.getState();
  const fr = lang === 'fr-FR';
  switch (command.action) {
    case 'navigate': {
      const view = command.section ? SECTION_VIEW[command.section] : null;
      if (!view) return null;
      app.setView(view);
      return fr ? `${VIEW_TITLE[view]} ouvert.` : `${VIEW_TITLE[view]} opened.`;
    }
    case 'scroll': {
      const step = Math.round(window.innerHeight * 0.7);
      if (command.direction === 'top') window.scrollTo({ top: 0, behavior: 'smooth' });
      else if (command.direction === 'bottom') window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
      else window.scrollBy({ top: command.direction === 'up' ? -step : step, behavior: 'smooth' });
      return null;
    }
    case 'import_document':
    case 'start_analysis': {
      const target: View = app.view === 'intelligence' && command.action === 'import_document' ? 'intelligence' : 'analyze';
      if (app.view !== target) app.setView(target);
      window.setTimeout(() => dispatchVoiceAction(command.action), app.view === target ? 0 : 700);
      return null;
    }
    case 'generate_summary':
    case 'correct_selection':
    case 'read_summary': {
      if (app.view !== 'intelligence') app.setView('intelligence');
      if (command.action !== 'read_summary') app.setIntelligenceMode(command.action === 'generate_summary' ? 'resume' : 'correction');
      window.setTimeout(() => dispatchVoiceAction(command.action), app.view === 'intelligence' ? 0 : 700);
      return null;
    }
    default:
      return null;
  }
}

export function VoiceNavigator() {
  const { listening, lang, announce, setState } = useVoice();
  const notify = useApp((s) => s.notify);
  const recognition = useRef<Recognition | null>(null);
  const wanted = useRef(false);
  const resumeAfterSpeech = useRef(false);
  const recent = useRef<{ text: string; at: number } | null>(null);
  const [interim, setInterim] = useState('');
  const supported = recognitionCtor() !== null;

  const say = useCallback(
    (text: string) => {
      if (announce && synthesisSupported()) speakText(text, lang);
    },
    [announce, lang],
  );

  const stop = useCallback(() => {
    wanted.current = false;
    resumeAfterSpeech.current = false;
    recognition.current?.stop();
    recognition.current = null;
    setInterim('');
    setState({ listening: false });
  }, [setState]);

  const handle = useCallback(
    async (transcript: string) => {
      const key = normalizeSpeech(transcript);
      const now = Date.now();
      if (!key || (recent.current && recent.current.text === key && now - recent.current.at < DUPLICATE_WINDOW_MS)) return;
      recent.current = { text: key, at: now };
      setState({ last: transcript });
      let command = matchVoiceCommand(transcript);
      const words = key.split(' ').length;
      if (!command && words >= 2 && words <= 12 && /\b(va|vas|ouvre|affiche|montre|lance|demarre|genere|corrige|lis|importe|charge|defile|descends|monte|arrete|go|open|show|start|run|generate|correct|read|import|upload|scroll|stop)\b/.test(key)) {
        try {
          command = await api.interpretVoice(transcript);
        } catch (error) {
          notify('warning', `Commande vocale non reconnue : « ${transcript} » (${errorText(error)}).`);
          return;
        }
      }
      if (!command || command.action === 'none') {
        notify('info', `Commande vocale non reconnue : « ${transcript} ».`);
        return;
      }
      if (command.action === 'stop_listening') {
        stop();
        say(lang === 'fr-FR' ? 'Écoute arrêtée.' : 'Listening stopped.');
        return;
      }
      const message = executeVoiceCommand(command, lang);
      notify('success', `${ACTION_LABEL[command.action]} : « ${transcript} »`);
      if (message) say(message);
    },
    [lang, notify, say, setState, stop],
  );

  const start = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor) {
      notify('warning', 'La navigation vocale n’est pas prise en charge par ce navigateur (utilisez Chrome ou Edge). La navigation au clavier et à la souris reste disponible.');
      return;
    }
    window.dispatchEvent(new CustomEvent('docuhero:global-voice-start'));
    resumeAfterSpeech.current = false;
    wanted.current = true;
    const rec = new Ctor();
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e) => {
      let partial = '';
      for (let i = e.resultIndex ?? 0; i < e.results.length; i++) {
        const result = e.results[i];
        const text = result[0].transcript.trim();
        if (result.isFinal) void handle(text);
        else partial += text;
      }
      setInterim(partial);
    };
    rec.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      notify('error', recognitionErrorText(e.error));
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed' || e.error === 'audio-capture') wanted.current = false;
    };
    rec.onend = () => {
      if (wanted.current) {
        try {
          rec.start();
          return;
        } catch {
          wanted.current = false;
        }
      }
      setState({ listening: false });
      setInterim('');
    };
    recognition.current = rec;
    try {
      rec.start();
      setState({ listening: true, stop });
    } catch (error) {
      wanted.current = false;
      notify('error', errorText(error));
    }
  }, [handle, lang, notify, setState, stop]);

  const startRef = useRef(start);
  startRef.current = start;
  useEffect(() => {
    const onSpeech = (e: Event) => {
      const { speaking } = (e as CustomEvent<{ speaking: boolean }>).detail;
      if (speaking && wanted.current) {
        resumeAfterSpeech.current = true;
        wanted.current = false;
        recognition.current?.stop();
        recognition.current = null;
        setInterim('');
      } else if (!speaking && resumeAfterSpeech.current) {
        resumeAfterSpeech.current = false;
        startRef.current();
      }
    };
    window.addEventListener(TTS_EVENT, onSpeech);
    return () => window.removeEventListener(TTS_EVENT, onSpeech);
  }, []);

  useEffect(() => {
    const pause = () => stop();
    window.addEventListener('docuhero:grot-voice-start', pause);
    return () => {
      window.removeEventListener('docuhero:grot-voice-start', pause);
      wanted.current = false;
      recognition.current?.stop();
    };
  }, [stop]);

  useEffect(() => {
    if (listening && recognition.current && recognition.current.lang !== lang) {
      stop();
      start();
    }
  }, [lang, listening, start, stop]);

  return (
    <div className="flex items-center gap-1.5" id="voice-navigator">
      <button
        type="button"
        onClick={() => (listening ? stop() : start())}
        aria-pressed={listening}
        aria-label={listening ? 'Arrêter la navigation vocale' : 'Activer la navigation vocale'}
        title={supported ? (listening ? 'Arrêter la navigation vocale' : 'Navigation vocale (FR / EN)') : 'Navigation vocale non prise en charge par ce navigateur'}
        className={`relative p-2 rounded-lg border transition-all ${listening ? 'bg-rose-500/20 border-rose-400/70 text-rose-100 shadow-[0_0_16px_rgba(244,63,94,0.45)]' : 'bg-slate-900/70 border-white/10 text-cyan-200 hover:border-cyan-400/50'} ${supported ? '' : 'opacity-50'}`}
      >
        {listening ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
        {listening && <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-rose-400 animate-ping" />}
      </button>
      <select value={lang} onChange={(e) => setState({ lang: e.target.value as VoiceLang })} aria-label="Langue de la navigation vocale" className="hidden sm:block rounded-lg bg-slate-900/70 border border-white/10 text-[11px] font-tech font-bold text-slate-200 px-1.5 py-2">
        <option value="fr-FR">FR</option>
        <option value="en-US">EN</option>
      </select>
      <button type="button" onClick={() => setState({ announce: !announce })} aria-pressed={announce} aria-label={announce ? 'Couper les annonces vocales' : 'Activer les annonces vocales'} title={announce ? 'Annonces vocales activées' : 'Annonces vocales coupées'} className="hidden sm:block p-2 rounded-lg bg-slate-900/70 border border-white/10 text-slate-300 hover:text-white">
        {announce ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
      </button>
      {listening && (
        <span role="status" className="hidden lg:block max-w-[180px] truncate text-[11px] font-tech uppercase tracking-wider text-rose-200">
          {interim ? `« ${interim} »` : 'Écoute…'}
        </span>
      )}
    </div>
  );
}
