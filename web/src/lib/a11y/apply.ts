import { motionReduced, typographyActive, type A11ySettings, type ColorVision } from './settings';

type Role = 'primary' | 'gold' | 'success' | 'purple' | 'danger' | 'info';

const HUES: Record<Role, string[]> = {
  primary: ['cyan', 'sky', 'teal'],
  gold: ['amber', 'yellow', 'orange'],
  success: ['emerald', 'green', 'lime'],
  purple: ['violet', 'purple', 'fuchsia', 'indigo'],
  danger: ['rose', 'red', 'pink'],
  info: ['blue'],
};

export const PALETTES: Record<Exclude<ColorVision, 'none'>, Record<Role, string>> = {
  protanopia: { primary: '#56b4e9', gold: '#f0e442', success: '#0072b2', purple: '#cc79a7', danger: '#e69f00', info: '#3b82c4' },
  deuteranopia: { primary: '#56b4e9', gold: '#f0e442', success: '#0072b2', purple: '#cc79a7', danger: '#d55e00', info: '#3b82c4' },
  tritanopia: { primary: '#ff7fa8', gold: '#e8433a', success: '#00a5a5', purple: '#5d5fd8', danger: '#b5003a', info: '#008c8c' },
  monochrome: { primary: '#e2e8f0', gold: '#cbd5e1', success: '#f8fafc', purple: '#94a3b8', danger: '#64748b', info: '#a3a3a3' },
};

const SHADES: [string, string][] = [
  ['50', 'color-mix(in oklab, B 8%, white)'],
  ['100', 'color-mix(in oklab, B 16%, white)'],
  ['200', 'color-mix(in oklab, B 32%, white)'],
  ['300', 'color-mix(in oklab, B 55%, white)'],
  ['400', 'color-mix(in oklab, B 80%, white)'],
  ['500', 'B'],
  ['600', 'color-mix(in oklab, B 82%, black)'],
  ['700', 'color-mix(in oklab, B 66%, black)'],
  ['800', 'color-mix(in oklab, B 50%, black)'],
  ['900', 'color-mix(in oklab, B 38%, black)'],
  ['950', 'color-mix(in oklab, B 26%, black)'],
];

const hexToRgb = (hex: string): string => {
  const n = Number.parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
};

export function paletteCss(vision: ColorVision): string {
  if (vision === 'none') return '';
  const palette = PALETTES[vision];
  const lines: string[] = [];
  for (const role of Object.keys(HUES) as Role[]) {
    for (const hue of HUES[role]) for (const [shade, formula] of SHADES) lines.push(`--color-${hue}-${shade}: ${formula.replace('B', palette[role])};`);
  }
  lines.push(`--color-hero-cyan: ${palette.primary};`, `--color-hero-gold: ${palette.gold};`, `--color-hero-purple: ${palette.purple};`, `--color-hero-crimson: ${palette.danger};`);
  lines.push(`--a11y-primary: ${palette.primary};`, `--a11y-primary-rgb: ${hexToRgb(palette.primary)};`, `--a11y-gold: ${palette.gold};`, `--a11y-success: ${palette.success};`, `--a11y-danger: ${palette.danger};`, `--a11y-purple: ${palette.purple};`);
  lines.push(`--scan-color: ${palette.primary};`, `--scan-glow: rgba(${hexToRgb(palette.primary)}, 0.6);`, `--scan-secondary: rgba(${hexToRgb(palette.primary)}, 0.16);`, `--accent-rgb: ${hexToRgb(palette.primary)};`);
  return `html[data-a11y-cvd] body {\n  ${lines.join('\n  ')}\n}`;
}

const FONT_STACK: Record<A11ySettings['font'], string> = {
  default: '',
  arial: 'Arial, Helvetica, sans-serif',
  verdana: 'Verdana, Geneva, sans-serif',
  opendyslexic: "'OpenDyslexic', Verdana, sans-serif",
};

const ATTRS = ['typo', 'font', 'bg', 'align', 'ruler', 'short', 'large', 'contrast', 'focus', 'sep', 'cvd', 'motion', 'simple', 'docsize'] as const;
const VARS = ['--a11y-letter-spacing', '--a11y-word-spacing', '--a11y-line-height', '--a11y-doc-size', '--a11y-font-family'] as const;
const PALETTE_STYLE_ID = 'a11y-palette';

export function clearA11y(root: HTMLElement = document.documentElement): void {
  for (const attr of ATTRS) root.removeAttribute(`data-a11y-${attr}`);
  for (const v of VARS) root.style.removeProperty(v);
  if (root.getAttribute('style') === '') root.removeAttribute('style');
  document.getElementById(PALETTE_STYLE_ID)?.remove();
}

export function applyA11y(s: A11ySettings, root: HTMLElement = document.documentElement): void {
  clearA11y(root);
  const flag = (name: (typeof ATTRS)[number], value: string | boolean) => {
    if (value === false || value === '') return;
    root.setAttribute(`data-a11y-${name}`, value === true ? 'on' : value);
  };
  if (typographyActive(s)) {
    flag('typo', true);
    if (s.letterSpacing > 0) root.style.setProperty('--a11y-letter-spacing', `${s.letterSpacing.toFixed(2)}em`);
    if (s.wordSpacing > 0) root.style.setProperty('--a11y-word-spacing', `${s.wordSpacing.toFixed(2)}em`);
    if (s.lineHeight > 0) root.style.setProperty('--a11y-line-height', (1.6 + s.lineHeight).toFixed(2));
    if (s.docTextScale > 1) {
      flag('docsize', true);
      root.style.setProperty('--a11y-doc-size', `${s.docTextScale.toFixed(2)}rem`);
    }
    if (s.font !== 'default') {
      flag('font', s.font);
      root.style.setProperty('--a11y-font-family', FONT_STACK[s.font]);
    }
  }
  if (!s.highContrast) flag('bg', s.readingBackground === 'none' ? '' : s.readingBackground);
  flag('align', s.alignLeft);
  flag('ruler', s.readingRuler);
  flag('short', s.shortParagraphs);
  flag('large', s.largeInterfaceText);
  flag('contrast', s.highContrast);
  flag('focus', s.strongFocus);
  flag('sep', s.separation);
  flag('simple', s.simplifiedNavigation);
  flag('motion', motionReduced(s) ? 'reduce' : '');
  if (s.colorVision !== 'none') {
    flag('cvd', s.colorVision);
    const style = document.createElement('style');
    style.id = PALETTE_STYLE_ID;
    style.textContent = paletteCss(s.colorVision);
    document.head.appendChild(style);
  }
}
