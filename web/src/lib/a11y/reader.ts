import { create } from 'zustand';
import { useA11y } from './settings';

export type ReaderStatus = 'idle' | 'speaking' | 'paused';

interface ReaderState {
  status: ReaderStatus;
  source: string | null;
  voices: { name: string; lang: string }[];
}

export const useReader = create<ReaderState>(() => ({ status: 'idle', source: null, voices: [] }));

export const TTS_EVENT = 'docuhero:tts';
const HIGHLIGHT = 'a11y-reading';
const CHUNK = 220;

interface Segment {
  node: Text;
  start: number;
  end: number;
}

interface Session {
  id: number;
  segments: Segment[];
  onEnd?: () => void;
}

let session: Session | null = null;
let counter = 0;

export const synthesisAvailable = (): boolean => typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';

const highlightsAvailable = (): boolean => typeof CSS !== 'undefined' && 'highlights' in CSS && typeof (window as unknown as { Highlight?: unknown }).Highlight === 'function';

function clearHighlight(): void {
  if (highlightsAvailable()) (CSS as unknown as { highlights: Map<string, unknown> }).highlights.delete(HIGHLIGHT);
}

function highlight(segments: Segment[], index: number, length: number): void {
  if (!highlightsAvailable() || segments.length === 0) return;
  const seg = segments.find((s) => index >= s.start && index < s.end);
  if (!seg || !seg.node.isConnected) return;
  const from = index - seg.start;
  const to = Math.min(seg.node.data.length, from + Math.max(1, length));
  try {
    const range = document.createRange();
    range.setStart(seg.node, from);
    range.setEnd(seg.node, to);
    const HighlightCtor = (window as unknown as { Highlight: new (...r: Range[]) => unknown }).Highlight;
    (CSS as unknown as { highlights: Map<string, unknown> }).highlights.set(HIGHLIGHT, new HighlightCtor(range));
  } catch {
    clearHighlight();
  }
}

const SKIP = 'script, style, noscript, [aria-hidden="true"], [hidden], [data-a11y-skip], button, select, option, svg, canvas';

export function collectText(roots: Element[]): { text: string; segments: Segment[] } {
  const segments: Segment[] = [];
  let text = '';
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => {
        const parent = node.parentElement;
        if (!parent || parent.closest(SKIP) || !(node as Text).data.trim()) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      if (text && !/\s$/.test(text)) text += ' ';
      segments.push({ node, start: text.length, end: text.length + node.data.length });
      text += node.data;
    }
    if (text && !/[.!?…:]\s*$/.test(text)) text += '. ';
  }
  return { text, segments };
}

function chunks(text: string): { text: string; offset: number }[] {
  const out: { text: string; offset: number }[] = [];
  let offset = 0;
  while (offset < text.length) {
    let end = Math.min(text.length, offset + CHUNK);
    if (end < text.length) {
      const window = text.slice(offset, end);
      const cut = Math.max(window.lastIndexOf('. '), window.lastIndexOf('! '), window.lastIndexOf('? '), window.lastIndexOf('\n'));
      const space = window.lastIndexOf(' ');
      end = offset + (cut > CHUNK * 0.4 ? cut + 1 : space > 0 ? space : window.length);
    }
    const piece = text.slice(offset, end);
    if (piece.trim()) out.push({ text: piece, offset });
    offset = end;
  }
  return out;
}

function pickVoice(lang: string): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices();
  const wanted = useA11y.getState().settings.speechVoice;
  return (wanted ? voices.find((v) => v.name === wanted) : undefined) ?? voices.find((v) => v.lang.toLowerCase().startsWith(lang.slice(0, 2).toLowerCase()));
}

function finish(id: number, cancelled: boolean): void {
  if (!session || session.id !== id) return;
  const done = session.onEnd;
  session = null;
  clearHighlight();
  useReader.setState({ status: 'idle', source: null });
  window.dispatchEvent(new CustomEvent(TTS_EVENT, { detail: { speaking: false, cancelled } }));
  done?.();
}

export function stopReading(): void {
  if (!synthesisAvailable()) return;
  const id = session?.id;
  window.speechSynthesis.cancel();
  if (id !== undefined) finish(id, true);
}

export function pauseReading(): void {
  if (!synthesisAvailable() || useReader.getState().status !== 'speaking') return;
  window.speechSynthesis.pause();
  useReader.setState({ status: 'paused' });
}

export function resumeReading(): void {
  if (!synthesisAvailable() || useReader.getState().status !== 'paused') return;
  window.speechSynthesis.resume();
  useReader.setState({ status: 'speaking' });
}

export interface SpeakOptions {
  lang?: string;
  source?: string;
  segments?: Segment[];
  onStart?: () => void;
  onEnd?: () => void;
}

export function speak(text: string, options: SpeakOptions = {}): boolean {
  if (!synthesisAvailable() || !text.trim()) return false;
  stopReading();
  const id = ++counter;
  const lang = options.lang ?? 'fr-FR';
  session = { id, segments: options.segments ?? [], onEnd: options.onEnd };
  const parts = chunks(text);
  const rate = useA11y.getState().settings.speechRate;
  const voice = pickVoice(lang);
  window.dispatchEvent(new CustomEvent(TTS_EVENT, { detail: { speaking: true } }));
  useReader.setState({ status: 'speaking', source: options.source ?? null });
  parts.forEach((part, i) => {
    const utterance = new SpeechSynthesisUtterance(part.text);
    utterance.lang = lang;
    utterance.rate = rate;
    if (voice) utterance.voice = voice;
    if (i === 0) utterance.onstart = () => options.onStart?.();
    utterance.onboundary = (e) => {
      if (session?.id !== id) return;
      const length = (e as SpeechSynthesisEvent & { charLength?: number }).charLength || (/^\S+/.exec(part.text.slice(e.charIndex))?.[0].length ?? 1);
      highlight(session.segments, part.offset + e.charIndex, length);
    };
    utterance.onerror = (e) => {
      if (e.error !== 'interrupted' && e.error !== 'canceled') finish(id, false);
    };
    if (i === parts.length - 1) utterance.onend = () => finish(id, false);
    window.speechSynthesis.speak(utterance);
  });
  return true;
}

export function readElements(roots: Element[], source: string, lang = 'fr-FR'): boolean {
  const { text, segments } = collectText(roots);
  return speak(text, { lang, source, segments });
}

export function refreshVoices(): void {
  if (!synthesisAvailable()) return;
  const voices = window.speechSynthesis.getVoices().map((v) => ({ name: v.name, lang: v.lang }));
  useReader.setState({ voices });
}

if (synthesisAvailable()) {
  refreshVoices();
  window.speechSynthesis.addEventListener?.('voiceschanged', refreshVoices);
}
