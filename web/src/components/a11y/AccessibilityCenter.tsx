import { Accessibility, BookOpenText, Brain, Eye, LoaderCircle, Palette, Pause, Play, RotateCcw, Square, TextSelect, TriangleAlert, Volume2, Wand2, X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../../api/client';
import { applyA11y } from '../../lib/a11y/apply';
import { pauseReading, readElements, resumeReading, speak, stopReading, synthesisAvailable, useReader } from '../../lib/a11y/reader';
import {
  A11Y_STORAGE_KEY,
  activeModes,
  BACKGROUND_LABELS,
  COLOR_VISION,
  COLOR_VISION_LABELS,
  conflicts,
  DEFAULTS,
  FONT_LABELS,
  FONTS,
  parseSettings,
  RANGES,
  READING_BACKGROUNDS,
  systemPrefersReducedMotion,
  useA11y,
  type A11ySettings,
} from '../../lib/a11y/settings';
import { errorText, useApp } from '../../store/app';
import { ReadingRuler } from './ReadingRuler';

const PAGE_ID: Record<string, string> = { home: 'page-home', analyze: 'page-analyze', intelligence: 'page-intelligence-3d', review: 'page-review', reports: 'page-reports', grot: 'page-grot' };

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function Section({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-3 rounded-2xl border border-white/10 bg-slate-950/50 p-4">
      <h3 id={id} className="flex items-center gap-2 font-display text-xs font-bold uppercase tracking-[0.18em] text-cyan-200">
        {icon} {title}
      </h3>
      {children}
    </section>
  );
}

function Switch({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const hintId = useId();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-describedby={hint ? hintId : undefined}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-white/10 px-3 py-2 text-left hover:border-cyan-400/50 disabled:opacity-50"
    >
      <span className="min-w-0">
        <span className="block font-tech text-sm font-bold text-white">{label}</span>
        {hint && (
          <span id={hintId} className="block text-xs text-slate-400">
            {hint}
          </span>
        )}
      </span>
      <span aria-hidden="true" className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${checked ? 'border-cyan-300 bg-cyan-500/70' : 'border-white/30 bg-slate-800'}`}>
        <span className={`absolute h-4 w-4 rounded-full bg-white transition-transform ${checked ? 'translate-x-6' : 'translate-x-1'}`} />
        <span className="sr-only">{checked ? 'activé' : 'désactivé'}</span>
      </span>
    </button>
  );
}

function Slider({ label, value, min, max, step, format, onChange }: { label: string; value: number; min: number; max: number; step: number; format: (v: number) => string; onChange: (v: number) => void }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between">
        <label htmlFor={id} className="font-tech text-sm font-bold text-white">
          {label}
        </label>
        <output htmlFor={id} className="font-tech text-sm text-cyan-200">
          {format(value)}
        </output>
      </div>
      <input id={id} type="range" min={min} max={max} step={step} value={value} aria-valuetext={format(value)} onChange={(e) => onChange(Number(e.target.value))} className="h-11 w-full accent-cyan-400" />
    </div>
  );
}

function Choice<T extends string>({ legend, value, options, labels, onChange, disabled }: { legend: string; value: T; options: readonly T[]; labels: Record<T, string>; onChange: (v: T) => void; disabled?: boolean }) {
  const name = useId();
  return (
    <fieldset className="space-y-1.5" disabled={disabled}>
      <legend className="font-tech text-sm font-bold text-white">{legend}</legend>
      <div className="grid grid-cols-2 gap-1.5">
        {options.map((option) => (
          <label key={option} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm ${value === option ? 'border-cyan-300 bg-cyan-500/15 text-white' : 'border-white/10 text-slate-300 hover:border-cyan-400/40'} ${disabled ? 'cursor-not-allowed opacity-50' : ''}`}>
            <input type="radio" name={name} value={option} checked={value === option} onChange={() => onChange(option)} className="accent-cyan-400" />
            <span>{labels[option]}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const percent = (v: number) => `${Math.round(v * 100)} %`;
const em = (v: number) => (v === 0 ? 'Normal' : `+${v.toFixed(2)} em`);

function activePage(): HTMLElement | null {
  const view = useApp.getState().view;
  return document.getElementById(PAGE_ID[view] ?? '') ?? document.querySelector('main');
}

function readPage(): boolean {
  const page = activePage();
  if (!page) return false;
  const docs = [...page.querySelectorAll<HTMLElement>('.a11y-doc')].filter((el) => el.offsetParent !== null && !(el instanceof HTMLTextAreaElement));
  return readElements(docs.length ? docs : [page], 'page');
}

function readSelection(): boolean {
  const selection = window.getSelection();
  const text = selection?.toString().trim() ?? '';
  if (!text || !selection?.rangeCount) return false;
  const range = selection.getRangeAt(0);
  const root = range.commonAncestorContainer instanceof Element ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
  if (root && root.textContent?.trim() === text) return readElements([root], 'selection');
  return speak(text, { source: 'selection' });
}

function SimplifyBlock() {
  const { view, selection, active, documents, analyses, notify } = useApp();
  const docId = active.intelligence;
  const doc = documents.find((d) => d.id === docId && d.workspace === 'intelligence') ?? null;
  const [state, setState] = useState<{ loading: boolean; result: { original: string; simplified: string } | null; error: string | null }>({ loading: false, result: null, error: null });
  const blocks = docId ? (analyses[docId]?.workingBlocks ?? []) : [];

  const target = (() => {
    if (selection.kind === 'blocks' && selection.blockIds.length === 1) return { blockId: selection.blockIds[0] };
    if (selection.kind === 'passage' && selection.start.blockId === selection.end.blockId) {
      const start = Math.min(selection.start.offset, selection.end.offset);
      const end = Math.max(selection.start.offset, selection.end.offset);
      return end > start ? { blockId: selection.start.blockId, selection: { start, end } } : { blockId: selection.start.blockId };
    }
    return null;
  })();
  const label = target ? `P${blocks.findIndex((b) => b.id === target.blockId) + 1}${target.selection ? ' (passage)' : ''}` : '';

  const run = async () => {
    if (!doc || !target) return;
    setState({ loading: true, result: null, error: null });
    try {
      const res = await api.simplifyPreview(doc.id, { ...target, workspace: 'intelligence' });
      setState({ loading: false, result: { original: res.original, simplified: res.simplified }, error: null });
    } catch (e) {
      setState({ loading: false, result: null, error: errorText(e) });
      notify('error', `Simplification impossible : ${errorText(e)}`);
    }
  };

  if (view !== 'intelligence') return <p className="text-xs text-slate-400">La simplification par IA est disponible dans Intelligence documentaire, sur le paragraphe ou le passage sélectionné.</p>;
  if (!doc) return <p className="text-xs text-slate-400">Importez ou ouvrez d’abord un document dans Intelligence documentaire.</p>;
  return (
    <div className="space-y-2">
      <button type="button" disabled={!target || state.loading} onClick={() => void run()} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-violet-300/60 px-3 py-2 font-tech text-sm font-bold uppercase text-violet-100 hover:bg-violet-500/15 disabled:opacity-50">
        {state.loading ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Wand2 className="h-4 w-4" aria-hidden="true" />}
        {target ? `Simplifier ${label} avec l’IA` : 'Sélectionnez un seul paragraphe ou un passage'}
      </button>
      {state.error && (
        <p role="alert" className="text-xs text-rose-200">
          {state.error}
        </p>
      )}
      {state.result && (
        <figure className="space-y-1 rounded-xl border border-violet-300/50 bg-violet-500/10 p-3" aria-label="Version simplifiée par IA">
          <figcaption className="flex items-center gap-1.5 font-tech text-xs font-bold uppercase tracking-wider text-violet-200">
            <Wand2 className="h-3.5 w-3.5" aria-hidden="true" /> Version simplifiée par IA · lecture seule
          </figcaption>
          <p className="a11y-doc whitespace-pre-wrap text-sm leading-relaxed text-white">{state.result.simplified}</p>
          <p className="text-[11px] text-slate-400">Texte généré par l’IA à partir du passage d’origine, sans changer les faits, dates et chiffres. L’original n’est pas modifié et ce texte n’entre ni dans l’historique ni dans les exports.</p>
        </figure>
      )}
    </div>
  );
}

export function AccessibilityCenter() {
  const { settings, open, setOpen, update, reset, replace } = useA11y();
  const reader = useReader();
  const view = useApp((s) => s.view);
  const notify = useApp((s) => s.notify);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  const [systemMotion, setSystemMotion] = useState(systemPrefersReducedMotion());
  const titleId = useId();
  const modes = activeModes(settings);
  const issues = conflicts(settings);
  const speechOk = synthesisAvailable();

  useLayoutEffect(() => applyA11y(settings), [settings, systemMotion]);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== A11Y_STORAGE_KEY) return;
      let parsed: A11ySettings | null = null;
      try {
        parsed = e.newValue ? parseSettings(JSON.parse(e.newValue)) : null;
      } catch {
        parsed = null;
      }
      replace(parsed ?? { ...DEFAULTS });
    };
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const onMotion = () => setSystemMotion(systemPrefersReducedMotion());
    window.addEventListener('storage', onStorage);
    query?.addEventListener?.('change', onMotion);
    return () => {
      window.removeEventListener('storage', onStorage);
      query?.removeEventListener?.('change', onMotion);
    };
  }, [replace]);

  const keepReading = settings.keepReadingOnNavigate;
  useEffect(() => {
    if (!keepReading) stopReading();
  }, [view, keepReading]);

  useEffect(() => {
    const region = document.getElementById('toast-region');
    if (!region || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setOffset(region.offsetHeight > 0 ? region.offsetHeight + 12 : 0));
    observer.observe(region);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    panel?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
        return;
      }
      if (e.key !== 'Tab' || !panel) return;
      const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      } else if (!panel.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      }
    };
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (panel?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open, setOpen]);

  const close = () => {
    setOpen(false);
    buttonRef.current?.focus();
  };

  const startReading = (kind: 'page' | 'selection') => {
    const ok = kind === 'page' ? readPage() : readSelection();
    if (!ok) notify('info', kind === 'selection' ? 'Sélectionnez d’abord un texte à la souris ou au clavier, puis relancez la lecture.' : 'Aucun texte lisible sur cette page.');
  };

  return (
    <div data-a11y-skip>
      {settings.readingRuler && <ReadingRuler />}
      <button
        ref={buttonRef}
        type="button"
        id="a11y-center-button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls="a11y-center-panel"
        style={{ bottom: `calc(1rem + ${offset}px)` }}
        className="fixed right-4 z-[118] flex h-12 w-12 items-center justify-center rounded-full border border-cyan-300/70 bg-[#0B1121]/95 text-cyan-100 shadow-[0_0_18px_rgba(0,240,255,0.35)] backdrop-blur-md transition-[bottom] hover:bg-cyan-500/20"
      >
        <Accessibility className="h-6 w-6" aria-hidden="true" />
        <span className="sr-only">Centre d’accessibilité{modes.length ? ` (${modes.length} mode${modes.length > 1 ? 's' : ''} actif${modes.length > 1 ? 's' : ''})` : ''}</span>
        {modes.length > 0 && (
          <span aria-hidden="true" className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full border border-[#0B1121] bg-amber-300 px-1 font-tech text-[11px] font-bold text-slate-950">
            {modes.length}
          </span>
        )}
      </button>

      {open && (
        <div
          ref={panelRef}
          id="a11y-center-panel"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          style={{ bottom: `calc(4.5rem + ${offset}px)` }}
          className="a11y-panel-enter fixed right-2 z-[119] flex max-h-[min(80vh,760px)] w-[min(96vw,430px)] flex-col overflow-hidden rounded-3xl border border-cyan-400/40 bg-[#060b16]/95 text-slate-100 shadow-2xl backdrop-blur-xl sm:right-4"
        >
          <header className="flex items-start justify-between gap-3 border-b border-white/10 px-5 py-4">
            <div className="min-w-0">
              <h2 id={titleId} className="font-display text-base font-bold uppercase tracking-wider text-white">
                Centre d’accessibilité
              </h2>
              <p className="mt-1 text-xs text-slate-300" aria-live="polite">
                {modes.length ? `Modes actifs : ${modes.join(' · ')}` : 'Aucun mode actif : présentation d’origine.'}
              </p>
            </div>
            <button type="button" onClick={close} aria-label="Fermer le centre d’accessibilité" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/15 text-slate-200 hover:text-white">
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </header>

          <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
            {issues.length > 0 && (
              <div role="note" className="space-y-1 rounded-xl border border-amber-300/60 bg-amber-500/10 p-3 text-xs text-amber-100">
                {issues.map((c) => (
                  <p key={c.setting} className="flex items-start gap-1.5">
                    <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      <strong>{c.setting}</strong> {c.reason}
                    </span>
                  </p>
                ))}
              </div>
            )}

            <Section icon={<BookOpenText className="h-4 w-4" aria-hidden="true" />} title="Dyslexie et lecture">
              <Choice legend="Police des documents" value={settings.font} options={FONTS} labels={FONT_LABELS} onChange={(font) => update({ font })} />
              <Slider label="Taille du texte des documents" {...RANGES.docTextScale} value={settings.docTextScale} format={(v) => (v === 1 ? 'Par défaut' : percent(v))} onChange={(docTextScale) => update({ docTextScale })} />
              <Slider label="Espacement des lettres" {...RANGES.letterSpacing} value={settings.letterSpacing} format={em} onChange={(letterSpacing) => update({ letterSpacing })} />
              <Slider label="Espacement des mots" {...RANGES.wordSpacing} value={settings.wordSpacing} format={em} onChange={(wordSpacing) => update({ wordSpacing })} />
              <Slider label="Interligne" {...RANGES.lineHeight} value={settings.lineHeight} format={(v) => (v === 0 ? 'Par défaut' : (1.6 + v).toFixed(1))} onChange={(lineHeight) => update({ lineHeight })} />
              <Choice legend="Fond de lecture" value={settings.readingBackground} options={READING_BACKGROUNDS} labels={BACKGROUND_LABELS} disabled={settings.highContrast} onChange={(readingBackground) => update({ readingBackground })} />
              <Switch label="Texte aligné à gauche" checked={settings.alignLeft} onChange={(alignLeft) => update({ alignLeft })} />
              <Switch label="Règle de lecture" hint="Une bande suit la souris ou le doigt pour repérer la ligne lue." checked={settings.readingRuler} onChange={(readingRuler) => update({ readingRuler })} />
              <Switch label="Paragraphes aérés" hint="Lignes plus courtes et paragraphes espacés. Présentation seulement : le document n’est pas modifié." checked={settings.shortParagraphs} onChange={(shortParagraphs) => update({ shortParagraphs })} />
            </Section>

            <Section icon={<Eye className="h-4 w-4" aria-hidden="true" />} title="Visuel">
              <Switch label="Agrandir le texte de l’interface" hint="Augmente la taille de base de l’interface (112,5 %)." checked={settings.largeInterfaceText} onChange={(largeInterfaceText) => update({ largeInterfaceText })} />
              <Switch label="Contraste élevé" checked={settings.highContrast} onChange={(highContrast) => update({ highContrast })} />
              <Switch label="Focus clavier renforcé" checked={settings.strongFocus} onChange={(strongFocus) => update({ strongFocus })} />
              <Switch label="Séparation renforcée des éléments" checked={settings.separation} onChange={(separation) => update({ separation })} />
            </Section>

            <Section icon={<Palette className="h-4 w-4" aria-hidden="true" />} title="Daltonisme">
              <Choice legend="Palette de couleurs (une seule à la fois)" value={settings.colorVision} options={COLOR_VISION} labels={COLOR_VISION_LABELS} onChange={(colorVision) => update({ colorVision })} />
              <p className="text-xs text-slate-400">Les statuts gardent toujours une icône ou un libellé ; les ajouts sont soulignés et les suppressions barrées.</p>
            </Section>

            <Section icon={<Volume2 className="h-4 w-4" aria-hidden="true" />} title="Assistance audio">
              {!speechOk ? (
                <p className="text-xs text-amber-200">La synthèse vocale n’est pas disponible dans ce navigateur.</p>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button type="button" onClick={() => startReading('selection')} className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-white/15 px-2 font-tech text-sm font-bold text-white hover:border-cyan-400/50">
                      <TextSelect className="h-4 w-4" aria-hidden="true" /> Lire la sélection
                    </button>
                    <button type="button" onClick={() => startReading('page')} className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-white/15 px-2 font-tech text-sm font-bold text-white hover:border-cyan-400/50">
                      <BookOpenText className="h-4 w-4" aria-hidden="true" /> Lire la page
                    </button>
                    <button type="button" disabled={reader.status === 'idle'} onClick={() => (reader.status === 'paused' ? resumeReading() : pauseReading())} className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-white/15 px-2 font-tech text-sm font-bold text-white hover:border-cyan-400/50 disabled:opacity-40">
                      {reader.status === 'paused' ? <Play className="h-4 w-4" aria-hidden="true" /> : <Pause className="h-4 w-4" aria-hidden="true" />}
                      {reader.status === 'paused' ? 'Reprendre' : 'Pause'}
                    </button>
                    <button type="button" disabled={reader.status === 'idle'} onClick={stopReading} className="flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-white/15 px-2 font-tech text-sm font-bold text-white hover:border-cyan-400/50 disabled:opacity-40">
                      <Square className="h-4 w-4" aria-hidden="true" /> Arrêter
                    </button>
                  </div>
                  <p className="text-xs text-slate-300" aria-live="polite">
                    {reader.status === 'speaking' ? 'Lecture en cours…' : reader.status === 'paused' ? 'Lecture en pause.' : 'Aucune lecture en cours.'}
                  </p>
                  <Slider label="Vitesse de lecture" {...RANGES.speechRate} value={settings.speechRate} format={(v) => `× ${v.toFixed(1)}`} onChange={(speechRate) => update({ speechRate })} />
                  {reader.voices.length > 0 && (
                    <label className="block space-y-1">
                      <span className="font-tech text-sm font-bold text-white">Voix</span>
                      <select value={settings.speechVoice} onChange={(e) => update({ speechVoice: e.target.value })} className="min-h-11 w-full rounded-xl border border-white/15 bg-slate-950 px-3 text-sm text-white">
                        <option value="">Automatique (selon la langue)</option>
                        {reader.voices.map((v) => (
                          <option key={v.name} value={v.name}>
                            {v.name} · {v.lang}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <Switch label="Continuer la lecture en changeant de section" checked={settings.keepReadingOnNavigate} onChange={(keepReadingOnNavigate) => update({ keepReadingOnNavigate })} />
                  <p className="text-xs text-slate-400">Pendant la lecture, la navigation vocale se met en pause puis reprend automatiquement.</p>
                </>
              )}
            </Section>

            <Section icon={<Brain className="h-4 w-4" aria-hidden="true" />} title="Cognitif">
              <Choice
                legend="Animations"
                value={settings.motion}
                options={['system', 'reduce', 'full'] as const}
                labels={{ system: `Selon le système (${systemMotion ? 'réduites' : 'complètes'})`, reduce: 'Réduites', full: 'Complètes' }}
                onChange={(motion) => update({ motion })}
              />
              <Switch label="Navigation simplifiée" hint="Cibles plus grandes et moins de décoration. Les six sections, leur ordre et les commandes vocales ne changent pas." checked={settings.simplifiedNavigation} onChange={(simplifiedNavigation) => update({ simplifiedNavigation })} />
              <SimplifyBlock />
            </Section>
          </div>

          <footer className="border-t border-white/10 px-4 py-3">
            <button
              type="button"
              onClick={() => {
                reset();
                notify('info', 'Réglages d’accessibilité réinitialisés : présentation d’origine.');
              }}
              className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-rose-300/60 font-tech text-sm font-bold uppercase text-rose-100 hover:bg-rose-500/15"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" /> Tout réinitialiser
            </button>
          </footer>
        </div>
      )}
    </div>
  );
}
