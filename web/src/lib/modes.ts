export type Mode = 'analyser' | 'chat' | 'resumer';

export interface ModeConfig {
  label: string;
  color: string;
  glow: string;
  secondary: string;
  rgb: string;
  orb1: string;
  orb2: string;
  badgeText: string;
  scannerLabel: string;
  sheetBadge: string;
}

export const POWER_MODES: Record<Mode, ModeConfig> = {
  analyser: {
    label: 'Analyser',
    color: '#00F0FF',
    glow: 'rgba(0, 240, 255, 0.65)',
    secondary: 'rgba(0, 240, 255, 0.16)',
    rgb: '0, 240, 255',
    orb1: '#00F0FF',
    orb2: '#2563EB',
    badgeText: "Super-Pouvoir d'Analyse Documentaire IA",
    scannerLabel: "SCANNER D'ANALYSE PROFONDE",
    sheetBadge: 'ANALYSE LASER',
  },
  chat: {
    label: 'Chat IA',
    color: '#A855F7',
    glow: 'rgba(168, 85, 247, 0.65)',
    secondary: 'rgba(168, 85, 247, 0.18)',
    rgb: '168, 85, 247',
    orb1: '#9D4EDD',
    orb2: '#4F46E5',
    badgeText: 'Super-Pouvoir de Dialogue Neuronal IA',
    scannerLabel: 'SCANNER DE COMPRÉHENSION CONTEXTUELLE',
    sheetBadge: 'CHAT CONNECTÉ',
  },
  resumer: {
    label: 'Résumer',
    color: '#FFB800',
    glow: 'rgba(255, 184, 0, 0.65)',
    secondary: 'rgba(255, 184, 0, 0.16)',
    rgb: '255, 184, 0',
    orb1: '#FFB800',
    orb2: '#EA580C',
    badgeText: 'Super-Pouvoir de Synthèse Ultra-Rapide',
    scannerLabel: 'RAYON DE SYNTHÈSE ÉCLAIR',
    sheetBadge: 'SYNTHÈSE PRÊTE',
  },
};

export const MODE_ORDER: Mode[] = ['analyser', 'chat', 'resumer'];

export function applyAccent(mode: Mode): void {
  const cfg = POWER_MODES[mode];
  const root = document.documentElement.style;
  root.setProperty('--scan-color', cfg.color);
  root.setProperty('--scan-glow', cfg.glow);
  root.setProperty('--scan-secondary', cfg.secondary);
  root.setProperty('--accent-rgb', cfg.rgb);
}
