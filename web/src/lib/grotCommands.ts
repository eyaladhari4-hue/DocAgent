import type { IntelligenceMode, View } from '../store/app';
import type { Block, ExportFormat, TargetedOperation, TaskName } from '../types';

export type GrotLang = 'fr' | 'en';

export type GrotTarget = { kind: 'paragraph'; index: number } | { kind: 'section'; name: string } | { kind: 'position'; which: 'first' | 'last' };

export type GrotIntent =
  | { kind: 'navigate'; view: View; mode?: IntelligenceMode; label: string }
  | { kind: 'run_task'; task: TaskName; label: string }
  | { kind: 'report' }
  | { kind: 'export'; format: ExportFormat }
  | { kind: 'bulk'; action: 'accept_all' | 'reject_all' }
  | { kind: 'results' }
  | { kind: 'targeted'; target: GrotTarget; operation: TargetedOperation; instruction: string }
  | { kind: 'confirm' }
  | { kind: 'cancel' }
  | { kind: 'help' };

export const IMPORTANT: GrotIntent['kind'][] = ['run_task', 'report', 'export', 'bulk'];

export const normalize = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[’']/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const detectLang = (raw: string): GrotLang => {
  const t = ` ${normalize(raw)} `;
  const en = (t.match(/ (the|what|which|is|are|go|open|show|run|start|please|paragraph|summary|accept|reject|export|generate|report|results|rewrite|simplify|expand|help|yes|no|cancel|how|who|when|where|does|do) /g) ?? []).length;
  const fr = (t.match(/ (le|la|les|du|des|un|une|est|quel|quelle|quels|quelles|va|ouvre|montre|lance|paragraphe|resume|synthese|accepte|rejette|exporte|genere|rapport|resultats|reformule|simplifie|developpe|aide|oui|non|annule|comment|qui|quand|ou) /g) ?? []).length;
  return en > fr ? 'en' : 'fr';
};

const MODES: { re: RegExp; mode: IntelligenceMode; label: string; task: TaskName }[] = [
  { re: /\b(correction|corrige|corriger|correct|proofread\w*)\b/, mode: 'correction', label: 'Correction', task: 'correction' },
  { re: /\b(coherence|incoherences?|contradictions?|consistency|inconsistenc\w*)\b/, mode: 'consistency', label: 'Cohérence', task: 'consistency' },
  { re: /\b(structuration|restructur\w*|structure|structuring)\b/, mode: 'structuring', label: 'Structuration', task: 'restructure' },
  { re: /\b(synthese|resume|resumer|summary|summari\w*)\b/, mode: 'resume', label: 'Résumé', task: 'summary' },
];

const VIEWS: { re: RegExp; view: View; label: string }[] = [
  { re: /\b(accueil|home|dashboard|tableau de bord)\b/, view: 'home', label: 'Accueil' },
  { re: /\b(analyser|analyse|analyze|analysis)\b/, view: 'analyze', label: 'Analyser' },
  { re: /\bintelligence\b/, view: 'intelligence', label: 'Intelligence documentaire' },
  { re: /\b(revision|comparaison|comparer|review|compare|comparison)\b/, view: 'review', label: 'Révision et comparaison' },
  { re: /\b(rapports?|reports?)\b/, view: 'reports', label: 'Génération de rapports' },
  { re: /\bgrot\b/, view: 'grot', label: 'GROT' },
];

const NAV_VERB = /^(va|vas|aller|allons|ouvre|ouvrir|affiche|afficher|montre|montrer|navigue|naviguer|emmene|amene|passe|go|open|show|navigate|take me)\b/;
const RUN_VERB = /^(lance|lancer|execute|executer|demarre|demarrer|fais|faire|effectue|effectuer|run|start|launch)\b/;
const OPS: { re: RegExp; op: TargetedOperation }[] = [
  { re: /^(reformul\w*|rephrase|rewrite|reword)\b/, op: 'rephrase' },
  { re: /^(simplifi\w*|simplify)\b/, op: 'simplify' },
  { re: /^(develop\w*|expand|elaborate)\b/, op: 'expand' },
  { re: /^(corrig\w*|correct|fix)\b/, op: 'correct' },
];
const WORD_NUMBERS: Record<string, number> = { un: 1, one: 1, deux: 2, two: 2, trois: 3, three: 3, quatre: 4, four: 4, cinq: 5, five: 5, six: 6, sept: 7, seven: 7, huit: 8, eight: 8, neuf: 9, nine: 9, dix: 10, ten: 10 };
const ORDINALS: Record<string, number> = { premier: 1, first: 1, deuxieme: 2, second: 2, troisieme: 3, third: 3, quatrieme: 4, fourth: 4, cinquieme: 5, fifth: 5 };
const SECTION_WORDS = /\b(?:la |le |l |the )?(conclusion|introduction|intro|resume|summary|objectifs?|objectives?|contexte|context|recommandations?|recommendations?|budget|planning|calendrier|schedule|methodologie|methodology)\b/;

const numberOf = (word: string): number | undefined => (/^\d+$/.test(word) ? Number(word) : WORD_NUMBERS[word] ?? ORDINALS[word]);

function parseTarget(t: string): GrotTarget | null {
  const forward = t.match(/\b(?:paragraphe|paragraph|para|p) ?(\d+|[a-z]+)\b/);
  if (forward) {
    const n = numberOf(forward[1]);
    if (n) return { kind: 'paragraph', index: n };
  }
  const ordinal = t.match(/\b(premier|first|deuxieme|second|troisieme|third|quatrieme|fourth|cinquieme|fifth|\d+(?:e|eme|st|nd|rd|th)) (?:paragraphe|paragraph)\b/);
  if (ordinal) {
    const n = ORDINALS[ordinal[1]] ?? Number(ordinal[1].replace(/\D/g, ''));
    if (n) return { kind: 'paragraph', index: n };
  }
  if (/\b(dernier paragraphe|last paragraph)\b/.test(t)) return { kind: 'position', which: 'last' };
  const quoted = t.match(/\bsection (.+)$/);
  if (quoted) return { kind: 'section', name: quoted[1].trim() };
  const named = t.match(SECTION_WORDS);
  if (named) return { kind: 'section', name: named[1] };
  return null;
}

export function parseGrotCommand(raw: string): GrotIntent | null {
  const t = normalize(raw);
  if (!t) return null;
  if (/^(oui|confirme|confirmer|je confirme|vas y|d accord|ok|valide|yes|confirm|go ahead|sure)$/.test(t)) return { kind: 'confirm' };
  if (/^(non|annule|annuler|stop|laisse tomber|no|cancel|never mind)$/.test(t)) return { kind: 'cancel' };
  if (/^(aide|que sais tu faire|quelles commandes|commandes|help|what can you do|commands)\b/.test(t)) return { kind: 'help' };

  const op = OPS.find((o) => o.re.test(t));
  if (op) {
    const target = parseTarget(t.replace(op.re, '').trim());
    if (target) return { kind: 'targeted', target, operation: op.op, instruction: raw.trim() };
  }

  if (/^(accepte|accepter|accept) (toutes|tout|all)\b/.test(t)) return { kind: 'bulk', action: 'accept_all' };
  if (/^(rejette|rejeter|refuse|refuser|reject) (toutes|tout|all)\b/.test(t)) return { kind: 'bulk', action: 'reject_all' };

  const exp = t.match(/^(exporte|exporter|telecharge|telecharger|export|download)\b.*\b(pdf|docx|word|txt|markdown|md|html|json)\b/);
  if (exp) return { kind: 'export', format: ({ word: 'docx', markdown: 'md' } as Record<string, ExportFormat>)[exp[2]] ?? (exp[2] as ExportFormat) };

  if (/^(genere|generer|cree|creer|redige|rediger|produis|produire|generate|create|write|draft)\b.*\b(rapport|report)\b/.test(t)) return { kind: 'report' };

  if (RUN_VERB.test(t)) {
    if (/\b(comprehension|diagnostic|analyse|analysis)\b/.test(t)) return { kind: 'run_task', task: 'comprehension', label: 'Analyse générale' };
    if (/\b(extraction|donnees structurees|data extraction|structured data)\b/.test(t)) return { kind: 'run_task', task: 'structuring', label: 'Extraction de données' };
    const mode = MODES.find((x) => x.re.test(t));
    if (mode) return { kind: 'run_task', task: mode.task, label: mode.label };
  }

  if (/^(montre|affiche|donne|show|give)( moi| me)?( les| the)? (resultats|results)\b/.test(t)) return { kind: 'results' };
  if (/\b(resultats?|bilan|results|status)\b/.test(t) && !raw.trim().endsWith('?') && t.split(' ').length <= 6) return { kind: 'results' };

  if (NAV_VERB.test(t)) {
    const mode = MODES.find((x) => x.re.test(t));
    if (mode) return { kind: 'navigate', view: 'intelligence', mode: mode.mode, label: `Intelligence documentaire · ${mode.label}` };
    const view = VIEWS.find((v) => v.re.test(t));
    if (view) return { kind: 'navigate', view: view.view, label: view.label };
  }
  return null;
}

export const GROT_HELP: Record<GrotLang, string> = {
  fr: [
    'Commandes vocales ou écrites autorisées :',
    '• « Va à l’accueil », « Ouvre les rapports », « Ouvre la cohérence »',
    '• « Lance la correction », « Lance la cohérence », « Lance le résumé », « Lance l’analyse » (confirmation demandée)',
    '• « Reformule le paragraphe 2 », « Simplifie la conclusion », « Développe le dernier paragraphe » (proposition affichée avant toute application)',
    '• « Montre les résultats »',
    '• « Accepte toutes les corrections », « Exporte en PDF », « Génère un rapport » (confirmation demandée)',
    '• « Oui » pour confirmer, « Non » pour annuler',
    'Toute autre phrase est une question posée à vos documents sélectionnés, en français ou en anglais.',
  ].join('\n'),
  en: [
    'Allowed voice or text commands:',
    '• “Go home”, “Open reports”, “Open consistency”',
    '• “Run correction”, “Run consistency”, “Run summary”, “Run analysis” (confirmation required)',
    '• “Rephrase paragraph 2”, “Simplify the conclusion”, “Expand the last paragraph” (the proposal is shown before anything is applied)',
    '• “Show results”',
    '• “Accept all corrections”, “Export to PDF”, “Generate a report” (confirmation required)',
    '• “Yes” to confirm, “No” to cancel',
    'Any other sentence is a question asked to your selected documents, in English or French.',
  ].join('\n'),
};

const SECTION_ALIASES: Record<string, string[]> = {
  intro: ['introduction', 'intro', 'preambule', 'presentation'],
  introduction: ['introduction', 'intro', 'preambule', 'presentation'],
  conclusion: ['conclusion', 'conclusions', 'synthese finale', 'en conclusion'],
  resume: ['resume', 'synthese', 'summary', 'executive summary'],
  summary: ['resume', 'synthese', 'summary', 'executive summary'],
  objectif: ['objectif', 'objectifs', 'objective', 'objectives', 'goals'],
  objective: ['objectif', 'objectifs', 'objective', 'objectives', 'goals'],
  contexte: ['contexte', 'context', 'background'],
  context: ['contexte', 'context', 'background'],
  recommandation: ['recommandation', 'recommandations', 'recommendation', 'recommendations'],
  recommendation: ['recommandation', 'recommandations', 'recommendation', 'recommendations'],
  schedule: ['planning', 'calendrier', 'schedule', 'timeline'],
  calendrier: ['planning', 'calendrier', 'schedule', 'timeline'],
  methodology: ['methodologie', 'methodology', 'methode', 'method'],
  methodologie: ['methodologie', 'methodology', 'methode', 'method'],
};

export function resolveTarget(blocks: Block[], target: GrotTarget): { block: Block; label: string } | null {
  const paragraphs = blocks.filter((b) => b.type !== 'heading' && b.text.trim());
  if (target.kind === 'paragraph') {
    const block = paragraphs[target.index - 1];
    return block ? { block, label: `paragraphe ${target.index}` } : null;
  }
  if (target.kind === 'position') {
    const block = target.which === 'last' ? paragraphs[paragraphs.length - 1] : paragraphs[0];
    return block ? { block, label: target.which === 'last' ? 'dernier paragraphe' : 'premier paragraphe' } : null;
  }
  const key = normalize(target.name).replace(/s$/, '');
  const names = SECTION_ALIASES[key] ?? SECTION_ALIASES[`${key}s`] ?? [normalize(target.name)];
  const index = blocks.findIndex((b) => b.type === 'heading' && names.some((n) => normalize(b.text).includes(n)));
  if (index >= 0) {
    const block = blocks.slice(index + 1).find((b) => b.type !== 'heading' && b.text.trim());
    return block ? { block, label: `section « ${blocks[index].text} »` } : null;
  }
  if (names.includes('conclusion')) {
    const block = paragraphs[paragraphs.length - 1];
    return block ? { block, label: 'conclusion (dernier paragraphe)' } : null;
  }
  if (names.includes('introduction')) {
    const block = paragraphs[0];
    return block ? { block, label: 'introduction (premier paragraphe)' } : null;
  }
  return null;
}
