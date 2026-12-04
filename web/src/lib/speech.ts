import { speak } from './a11y/reader';

export interface RecognitionResultEvent {
  resultIndex?: number;
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
}

export interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: RecognitionResultEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort?: () => void;
}

export type RecognitionCtor = new () => Recognition;

export function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const synthesisSupported = (): boolean => typeof window !== 'undefined' && 'speechSynthesis' in window;

export function speakText(text: string, lang: string, handlers: { onStart?: () => void; onEnd?: () => void } = {}): void {
  speak(text, { lang, source: 'voice', onStart: handlers.onStart, onEnd: handlers.onEnd });
}

export const recognitionErrorText = (code: string): string =>
  code === 'not-allowed' || code === 'service-not-allowed'
    ? 'Accès au microphone refusé : autorisez le micro dans les réglages du navigateur.'
    : code === 'no-speech'
      ? 'Aucune parole détectée.'
      : code === 'audio-capture'
        ? 'Aucun microphone disponible.'
        : code === 'network'
          ? 'Reconnaissance vocale indisponible (réseau).'
          : `Erreur de reconnaissance vocale (${code}).`;
