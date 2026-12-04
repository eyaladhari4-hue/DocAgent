import type { VoiceCommand, VoiceSection } from '../types';

export type VoiceLang = 'fr-FR' | 'en-US';

export const normalizeSpeech = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’']/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const SECTIONS: { section: VoiceSection; re: RegExp }[] = [
  { section: 'home', re: /\b(accueil|home|homepage|page d accueil)\b/ },
  { section: 'analyze', re: /\b(analyser|analyse|analyze|analysis)\b/ },
  { section: 'intelligence', re: /\b(intelligence documentaire|intelligence|document intelligence)\b/ },
  { section: 'review', re: /\b(revision|comparaison|review|comparison)\b/ },
  { section: 'reports', re: /\b(rapports?|reports?|report generation|generation de rapports?)\b/ },
  { section: 'grot', re: /\b(grot|gros|groot|assistant)\b/ },
];

const NAV_VERB = /^(va|vas|aller|allons|ouvre|ouvrir|affiche|afficher|montre|retour|retourne|reviens|navigue|naviguer|passe|go|open|show|navigate|take me|back)\b/;

export function matchVoiceCommand(raw: string): VoiceCommand | null {
  const t = normalizeSpeech(raw);
  if (!t) return null;
  if (/^(arrete|arreter|stop|stoppe) (d ecouter|l ecoute|listening)|^stop listening|^arrete toi$|^ne m ecoute plus/.test(t)) return { action: 'stop_listening' };
  if (/^(fais |faire )?(defile|defiler|descends|descendre|scroll down|go down)\b/.test(t)) return { action: 'scroll', direction: /haut|up/.test(t) ? 'up' : 'down' };
  if (/^(monte|monter|remonte|scroll up|go up)\b/.test(t)) return { action: 'scroll', direction: 'up' };
  if (/\b(tout en haut|en haut de la page|go to top|scroll to top|back to top)\b/.test(t)) return { action: 'scroll', direction: 'top' };
  if (/\b(tout en bas|en bas de la page|go to bottom|scroll to bottom)\b/.test(t)) return { action: 'scroll', direction: 'bottom' };
  if (/^(importe|importer|charge|charger|upload|import)\b.*\b(document|fichier|file)\b/.test(t)) return { action: 'import_document' };
  if (/^(lance|lancer|demarre|demarrer|commence|start|run|begin)\b.*\b(analyse|analysis)\b/.test(t)) return { action: 'start_analysis' };
  if (/^(genere|generer|fais|faire|cree|creer|lance|generate|create|make)\b.*\b(resume|synthese|summary)\b/.test(t)) return { action: 'generate_summary' };
  if (/^(corrige|corriger|correct|fix)\b.*\b(paragraphe|passage|selection|selected|paragraph)\b/.test(t)) return { action: 'correct_selection' };
  if (/^(lis|lire|read)\b.*\b(resume|synthese|summary)\b/.test(t)) return { action: 'read_summary' };
  if (NAV_VERB.test(t) || /^(accueil|analyser|intelligence documentaire|grot|rapports|revision)$/.test(t)) {
    const hit = SECTIONS.find((s) => s.re.test(t));
    if (hit) return { action: 'navigate', section: hit.section };
  }
  return null;
}

export const ACTION_LABEL: Record<VoiceCommand['action'], string> = {
  navigate: 'Navigation',
  scroll: 'Défilement',
  import_document: 'Importer un document',
  start_analysis: 'Lancer l’analyse',
  generate_summary: 'Générer le résumé',
  correct_selection: 'Corriger la sélection',
  read_summary: 'Lire le résumé',
  stop_listening: 'Arrêter l’écoute',
  none: 'Commande inconnue',
};

export const VOICE_EVENT = 'docuhero:voice-action';

export function dispatchVoiceAction(action: VoiceCommand['action']): void {
  window.dispatchEvent(new CustomEvent(VOICE_EVENT, { detail: action }));
}
