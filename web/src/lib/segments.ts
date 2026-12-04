import { diffWordsWithSpace } from 'diff';
import type { AnalysisPayload, Block, Change, ChangeCategory, ConsistencyIssue, DiffSegment, IssueKind, TargetedOperation, Tone } from '../types';

export type Segment =
  | { kind: 'text'; text: string }
  | { kind: 'change'; text: string; change: Change }
  | { kind: 'issue'; text: string; issue: ConsistencyIssue };

export function revisedText(change: Change, mode: 'proposed' | 'final'): string {
  switch (change.status) {
    case 'accepted':
      return change.proposed;
    case 'manually_edited':
      return change.editedText ?? change.proposed;
    case 'pending':
      return mode === 'proposed' ? change.proposed : change.original;
    case 'rejected':
      return change.original;
  }
}

export function locateIssue(text: string, quote: string): [number, number] | null {
  const exact = text.indexOf(quote);
  if (exact >= 0) return [exact, exact + quote.length];
  const lower = text.toLowerCase();
  const idx = lower.indexOf(quote.toLowerCase().trim());
  return idx >= 0 ? [idx, idx + quote.trim().length] : null;
}

export function originalSegments(text: string, changes: Change[], issues: ConsistencyIssue[]): Segment[] {
  type Span = { start: number; end: number } & ({ change: Change } | { issue: ConsistencyIssue });
  const spans: Span[] = changes.map((change) => ({ start: change.start, end: change.end, change }));
  for (const issue of issues) {
    const hit = locateIssue(text, issue.originalText);
    if (hit && !spans.some((s) => hit[0] < s.end && hit[1] > s.start)) spans.push({ start: hit[0], end: hit[1], issue });
  }
  spans.sort((a, b) => a.start - b.start);
  const out: Segment[] = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start < cursor) continue;
    if (span.start > cursor) out.push({ kind: 'text', text: text.slice(cursor, span.start) });
    const piece = text.slice(span.start, span.end);
    out.push('change' in span ? { kind: 'change', text: piece, change: span.change } : { kind: 'issue', text: piece, issue: span.issue });
    cursor = span.end;
  }
  if (cursor < text.length) out.push({ kind: 'text', text: text.slice(cursor) });
  return out;
}

export function revisedSegments(text: string, changes: Change[], mode: 'proposed' | 'final'): Segment[] {
  const sorted = [...changes].sort((a, b) => a.start - b.start);
  const out: Segment[] = [];
  let cursor = 0;
  for (const change of sorted) {
    if (change.start < cursor) continue;
    if (change.start > cursor) out.push({ kind: 'text', text: text.slice(cursor, change.start) });
    out.push({ kind: 'change', text: revisedText(change, mode), change });
    cursor = change.end;
  }
  if (cursor < text.length) out.push({ kind: 'text', text: text.slice(cursor) });
  return out;
}

export const segmentsText = (segments: Segment[]): string => segments.map((s) => s.text).join('');

export const paragraphLabel = (index: number): string => `P${index + 1}`;

export function finalBlocks(payload: AnalysisPayload): Block[] {
  const { changes, blockOverrides } = payload.analysis;
  return payload.workingBlocks.map((block) => ({
    ...block,
    text: blockOverrides[block.id] ?? segmentsText(revisedSegments(block.text, changes.filter((c) => c.blockId === block.id), 'final')),
  }));
}

export function charDiff(before: string, after: string): DiffSegment[] {
  return diffWordsWithSpace(before, after).map((p) => ({ op: p.added ? 'insert' : p.removed ? 'delete' : 'equal', text: p.value }));
}

export const CATEGORY_LABEL: Record<ChangeCategory, string> = {
  spelling: 'Corriger l’orthographe',
  grammar: 'Corriger la grammaire',
  punctuation: 'Corriger la ponctuation',
  word_usage: 'Mot plus juste',
  clarity: 'Clarifier la phrase',
  professional_tone: 'Ton plus professionnel',
  repetition: 'Supprimer la répétition',
  redundant_jargon: 'Supprimer le jargon redondant',
  passive_voice: 'Reformuler la voix passive',
  tone_polish: 'Polir le ton',
  syntax: 'Corriger la syntaxe',
  style: 'Améliorer le style',
  reformulation: 'Reformuler la phrase',
};

export const ISSUE_LABEL: Record<IssueKind, string> = {
  contradiction: 'Contradiction',
  date: 'Date incohérente',
  name: 'Nom / identifiant',
  quantity: 'Valeur incohérente',
  missing_info: 'Information manquante',
  logic: 'Incohérence logique',
  terminology: 'Terminologie',
  reference: 'Référence erronée',
  unsupported_claim: 'Vérifier l’affirmation',
  identifier: 'Identifiant divergent',
  repeated_value: 'Information répétée avec une autre valeur',
};

export const TONE_LABEL: Record<Tone, string> = {
  formal: 'Formel & Exécutif',
  concise: 'Concis & Direct',
  creative: 'Créatif & Engageant',
};

export const OPERATION_LABEL: Record<TargetedOperation, string> = {
  rephrase: 'Reformuler',
  simplify: 'Simplifier',
  expand: 'Développer',
  tone: 'Changer le ton',
  correct: 'Corriger',
  custom: 'Instruction libre',
};

export const ISSUE_STATUS_LABEL: Record<ConsistencyIssue['status'], string> = {
  open: 'Ouverte',
  acknowledged: 'Prise en compte',
  resolved: 'Résolue',
  dismissed: 'Ignorée',
};

export const STATUS_LABEL: Record<Change['status'], string> = {
  pending: 'En attente',
  accepted: 'Acceptée',
  rejected: 'Rejetée',
  manually_edited: 'Modifiée manuellement',
};

export function categoryTone(category: ChangeCategory): 'cyan' | 'purple' | 'amber' {
  if (category === 'spelling' || category === 'grammar' || category === 'punctuation') return 'purple';
  if (category === 'passive_voice' || category === 'redundant_jargon' || category === 'repetition') return 'amber';
  return 'cyan';
}

export function toDocumentChange(change: Change, paragraphIndex: number, tone: Tone) {
  return {
    id: change.id,
    category: change.category,
    badgeLabel: CATEGORY_LABEL[change.category],
    rightPillLabel: change.status === 'pending' ? '+ Accepter la révision (✓)' : `• Ton : ${TONE_LABEL[tone]}`,
    originalSnippet: change.original,
    revisedSnippet: revisedText(change, 'proposed'),
    paragraphIndex,
    accepted: change.status === 'accepted' || change.status === 'manually_edited',
    confidence: change.confidence ?? 0,
  };
}
