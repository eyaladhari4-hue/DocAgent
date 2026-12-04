import { create } from 'zustand';

export const A11Y_STORAGE_KEY = 'docuhero.a11y';
export const A11Y_VERSION = 1;

export const FONTS = ['default', 'arial', 'verdana', 'opendyslexic'] as const;
export const READING_BACKGROUNDS = ['none', 'cream', 'beige', 'pastel'] as const;
export const COLOR_VISION = ['none', 'protanopia', 'deuteranopia', 'tritanopia', 'monochrome'] as const;
export const MOTION = ['system', 'reduce', 'full'] as const;

export type FontChoice = (typeof FONTS)[number];
export type ReadingBackground = (typeof READING_BACKGROUNDS)[number];
export type ColorVision = (typeof COLOR_VISION)[number];
export type MotionChoice = (typeof MOTION)[number];

export interface A11ySettings {
  letterSpacing: number;
  wordSpacing: number;
  lineHeight: number;
  docTextScale: number;
  font: FontChoice;
  readingBackground: ReadingBackground;
  alignLeft: boolean;
  readingRuler: boolean;
  shortParagraphs: boolean;
  largeInterfaceText: boolean;
  highContrast: boolean;
  strongFocus: boolean;
  separation: boolean;
  colorVision: ColorVision;
  motion: MotionChoice;
  simplifiedNavigation: boolean;
  speechRate: number;
  speechVoice: string;
  keepReadingOnNavigate: boolean;
}

export const RANGES = {
  letterSpacing: { min: 0, max: 0.2, step: 0.02 },
  wordSpacing: { min: 0, max: 0.5, step: 0.05 },
  lineHeight: { min: 0, max: 1, step: 0.1 },
  docTextScale: { min: 1, max: 1.6, step: 0.1 },
  speechRate: { min: 0.6, max: 1.6, step: 0.1 },
} as const;

export const DEFAULTS: A11ySettings = {
  letterSpacing: 0,
  wordSpacing: 0,
  lineHeight: 0,
  docTextScale: 1,
  font: 'default',
  readingBackground: 'none',
  alignLeft: false,
  readingRuler: false,
  shortParagraphs: false,
  largeInterfaceText: false,
  highContrast: false,
  strongFocus: false,
  separation: false,
  colorVision: 'none',
  motion: 'full',
  simplifiedNavigation: false,
  speechRate: 1,
  speechVoice: '',
  keepReadingOnNavigate: false,
};

const media = (query: string): boolean => {
  try {
    return typeof window !== 'undefined' && window.matchMedia?.(query).matches === true;
  } catch {
    return false;
  }
};

export const systemPrefersReducedMotion = (): boolean => media('(prefers-reduced-motion: reduce)');
export const systemPrefersContrast = (): boolean => media('(prefers-contrast: more)');
export const systemPrefersLight = (): boolean => media('(prefers-color-scheme: light)');

export function systemDefaults(): A11ySettings {
  return { ...DEFAULTS, highContrast: systemPrefersContrast() };
}

const inRange = (value: unknown, range: { min: number; max: number }): value is number => typeof value === 'number' && Number.isFinite(value) && value >= range.min && value <= range.max;
const oneOf = <T extends string>(value: unknown, list: readonly T[]): value is T => typeof value === 'string' && (list as readonly string[]).includes(value);

export function parseSettings(raw: unknown): A11ySettings | null {
  if (!raw || typeof raw !== 'object') return null;
  const box = raw as { version?: unknown; settings?: unknown };
  if (box.version !== A11Y_VERSION || !box.settings || typeof box.settings !== 'object') return null;
  const s = box.settings as Record<string, unknown>;
  const out: A11ySettings = { ...DEFAULTS };
  for (const key of ['letterSpacing', 'wordSpacing', 'lineHeight', 'docTextScale', 'speechRate'] as const) {
    if (inRange(s[key], RANGES[key])) out[key] = s[key];
  }
  for (const key of ['alignLeft', 'readingRuler', 'shortParagraphs', 'largeInterfaceText', 'highContrast', 'strongFocus', 'separation', 'simplifiedNavigation', 'keepReadingOnNavigate'] as const) {
    if (typeof s[key] === 'boolean') out[key] = s[key];
  }
  if (oneOf(s.font, FONTS)) out.font = s.font;
  if (oneOf(s.readingBackground, READING_BACKGROUNDS)) out.readingBackground = s.readingBackground;
  if (oneOf(s.colorVision, COLOR_VISION)) out.colorVision = s.colorVision;
  if (oneOf(s.motion, MOTION)) out.motion = s.motion;
  if (typeof s.speechVoice === 'string' && s.speechVoice.length <= 200) out.speechVoice = s.speechVoice;
  return out;
}

function readStored(): unknown {
  try {
    const raw = window.localStorage.getItem(A11Y_STORAGE_KEY);
    return raw ? JSON.parse(raw) : undefined;
  } catch {
    return null;
  }
}

export function loadSettings(): { settings: A11ySettings; stored: boolean } {
  const raw = readStored();
  if (raw === undefined) return { settings: systemDefaults(), stored: false };
  const parsed = parseSettings(raw);
  if (parsed) return { settings: parsed, stored: true };
  saveSettings(null);
  return { settings: systemDefaults(), stored: false };
}

export function saveSettings(settings: A11ySettings | null): void {
  try {
    if (settings === null) window.localStorage.removeItem(A11Y_STORAGE_KEY);
    else window.localStorage.setItem(A11Y_STORAGE_KEY, JSON.stringify({ version: A11Y_VERSION, settings }));
  } catch {
    return;
  }
}

export const motionReduced = (s: A11ySettings): boolean => (s.motion === 'system' ? systemPrefersReducedMotion() : s.motion === 'reduce');

export const typographyActive = (s: A11ySettings): boolean => s.letterSpacing > 0 || s.wordSpacing > 0 || s.lineHeight > 0 || s.docTextScale > 1 || s.font !== 'default';

export interface Conflict {
  setting: string;
  reason: string;
}

export function conflicts(s: A11ySettings): Conflict[] {
  const out: Conflict[] = [];
  if (s.highContrast && s.readingBackground !== 'none') out.push({ setting: 'Fond de lecture', reason: 'désactivé : le contraste élevé l’emporte sur les fonds pastel pour garantir la lisibilité.' });
  if (s.motion === 'full' && systemPrefersReducedMotion()) out.push({ setting: 'Animations complètes', reason: 'votre système demande moins d’animations ; DocuHero garde ses effets 3D. Choisissez « Réduites » ou « Selon le système » pour les limiter.' });
  return out;
}

const FONT_LABEL: Record<FontChoice, string> = { default: 'Police par défaut', arial: 'Arial', verdana: 'Verdana', opendyslexic: 'OpenDyslexic' };
const CVD_LABEL: Record<ColorVision, string> = { none: '', protanopia: 'Protanopie', deuteranopia: 'Deutéranopie', tritanopia: 'Tritanopie', monochrome: 'Monochrome' };
const BG_LABEL: Record<ReadingBackground, string> = { none: '', cream: 'Fond crème', beige: 'Fond beige', pastel: 'Fond pastel' };

export function activeModes(s: A11ySettings): string[] {
  const out: string[] = [];
  if (s.font !== 'default') out.push(FONT_LABEL[s.font]);
  if (s.letterSpacing > 0 || s.wordSpacing > 0 || s.lineHeight > 0) out.push('Espacements');
  if (s.docTextScale > 1) out.push(`Texte ${Math.round(s.docTextScale * 100)} %`);
  if (s.readingBackground !== 'none' && !s.highContrast) out.push(BG_LABEL[s.readingBackground]);
  if (s.alignLeft) out.push('Aligné à gauche');
  if (s.readingRuler) out.push('Règle de lecture');
  if (s.shortParagraphs) out.push('Paragraphes aérés');
  if (s.largeInterfaceText) out.push('Interface agrandie');
  if (s.highContrast) out.push('Contraste élevé');
  if (s.strongFocus) out.push('Focus renforcé');
  if (s.separation) out.push('Séparation renforcée');
  if (s.colorVision !== 'none') out.push(CVD_LABEL[s.colorVision]);
  if (motionReduced(s)) out.push(s.motion === 'system' ? 'Animations réduites (système)' : 'Animations réduites');
  if (s.simplifiedNavigation) out.push('Navigation simplifiée');
  return out;
}

export const FONT_LABELS = FONT_LABEL;
export const COLOR_VISION_LABELS: Record<ColorVision, string> = { ...CVD_LABEL, none: 'Aucune' };
export const BACKGROUND_LABELS: Record<ReadingBackground, string> = { ...BG_LABEL, none: 'Aucun' };

interface A11yState {
  settings: A11ySettings;
  open: boolean;
  setOpen: (open: boolean) => void;
  update: (patch: Partial<A11ySettings>) => void;
  reset: () => void;
  replace: (settings: A11ySettings) => void;
}

const initial = typeof window === 'undefined' ? { settings: DEFAULTS, stored: false } : loadSettings();

export const useA11y = create<A11yState>((set, get) => ({
  settings: initial.settings,
  open: false,
  setOpen: (open) => set({ open }),
  update: (patch) => {
    const settings = { ...get().settings, ...patch };
    saveSettings(settings);
    set({ settings });
  },
  reset: () => {
    saveSettings(null);
    set({ settings: { ...DEFAULTS } });
  },
  replace: (settings) => set({ settings }),
}));

export const useReducedMotion = (): boolean => useA11y((s) => motionReduced(s.settings));

export function isMotionReduced(): boolean {
  return motionReduced(useA11y.getState().settings);
}
