import { diffWordsWithSpace } from 'diff';
import { AppError } from '../errors.js';
import type { AnalysisState, Block, Change, DocumentRecord } from '../types.js';
import { readability } from '../util/text.js';

export type ReviewAction = 'accept' | 'reject' | 'edit' | 'reset';
export type BulkAction = 'accept_all' | 'reject_all' | 'reset_all';
export type BuildMode = 'final' | 'proposed';

export const MAX_EDIT_LENGTH = 20_000;
export const MAX_BLOCK_LENGTH = 100_000;

export function replacementFor(change: Change, mode: BuildMode): string | null {
  switch (change.status) {
    case 'accepted':
      return change.proposed;
    case 'manually_edited':
      return change.editedText ?? change.proposed;
    case 'pending':
      return mode === 'proposed' ? change.proposed : null;
    case 'rejected':
      return null;
  }
}

export function applyChangesToText(original: string, changes: Change[], mode: BuildMode): string {
  const ordered = [...changes].sort((a, b) => a.start - b.start);
  let out = '';
  let cursor = 0;
  for (const change of ordered) {
    if (change.start < cursor) {
      throw new AppError('CONFLICT', `Modifications qui se chevauchent dans le bloc ${change.blockId} (${change.id}).`);
    }
    if (original.slice(change.start, change.end) !== change.original) {
      throw new AppError('CONFLICT', `L'ancre de la modification ${change.id} ne correspond plus au texte original.`);
    }
    const replacement = replacementFor(change, mode);
    out += original.slice(cursor, change.start) + (replacement ?? change.original);
    cursor = change.end;
  }
  return out + original.slice(cursor);
}

export function workingBlocks(doc: DocumentRecord, state: AnalysisState): Block[] {
  return state.working ?? doc.blocks;
}

export function changesByBlock(changes: Change[]): Map<string, Change[]> {
  const map = new Map<string, Change[]>();
  for (const change of changes) {
    const list = map.get(change.blockId) ?? [];
    list.push(change);
    map.set(change.blockId, list);
  }
  return map;
}

export function buildBlocks(doc: DocumentRecord, state: AnalysisState, mode: BuildMode): Block[] {
  const grouped = changesByBlock(state.changes);
  const out: Block[] = [];
  for (const block of workingBlocks(doc, state)) {
    const override = state.blockOverrides[block.id];
    const text = override ?? applyChangesToText(block.text, grouped.get(block.id) ?? [], mode);
    if (text.trim() === '') continue;
    out.push({ ...block, text });
  }
  return out;
}

export function reviewCounts(state: AnalysisState) {
  const counts = { total: state.changes.length, pending: 0, accepted: 0, rejected: 0, manually_edited: 0 };
  for (const c of state.changes) counts[c.status]++;
  return counts;
}

export function decideChange(state: AnalysisState, changeId: string, action: ReviewAction, text?: string): Change {
  const change = state.changes.find((c) => c.id === changeId);
  if (!change) throw new AppError('NOT_FOUND', 'Modification introuvable.');
  const now = new Date().toISOString();
  switch (action) {
    case 'accept':
      change.status = 'accepted';
      delete change.editedText;
      break;
    case 'reject':
      change.status = 'rejected';
      delete change.editedText;
      break;
    case 'edit': {
      if (typeof text !== 'string') throw new AppError('BAD_REQUEST', 'Le texte corrigé est requis pour une modification manuelle.');
      if (text.length > MAX_EDIT_LENGTH) throw new AppError('BAD_REQUEST', 'Texte trop long.');
      if (text === change.proposed) {
        change.status = 'accepted';
        delete change.editedText;
      } else {
        change.status = 'manually_edited';
        change.editedText = text;
      }
      break;
    }
    case 'reset':
      change.status = 'pending';
      delete change.editedText;
      delete change.decidedAt;
      return change;
    default:
      throw new AppError('BAD_REQUEST', 'Action inconnue.');
  }
  change.decidedAt = now;
  return change;
}

export function bulkDecide(state: AnalysisState, action: BulkAction): number {
  const now = new Date().toISOString();
  let affected = 0;
  for (const change of state.changes) {
    if (action === 'accept_all' && change.status === 'pending') {
      change.status = 'accepted';
    } else if (action === 'reject_all' && change.status === 'pending') {
      change.status = 'rejected';
    } else if (action === 'reset_all' && change.status !== 'pending') {
      change.status = 'pending';
      delete change.editedText;
      delete change.decidedAt;
      affected++;
      continue;
    } else continue;
    change.decidedAt = now;
    affected++;
  }
  return affected;
}

export function setBlockOverride(doc: DocumentRecord, state: AnalysisState, blockId: string, text: string): void {
  const block = workingBlocks(doc, state).find((b) => b.id === blockId);
  if (!block) throw new AppError('NOT_FOUND', 'Bloc introuvable.');
  if (typeof text !== 'string' || text.length > MAX_BLOCK_LENGTH) throw new AppError('BAD_REQUEST', 'Texte de bloc invalide.');
  const computed = applyChangesToText(block.text, state.changes.filter((c) => c.blockId === blockId), 'final');
  if (text === computed) delete state.blockOverrides[blockId];
  else state.blockOverrides[blockId] = text;
}

export function clearBlockOverride(doc: DocumentRecord, state: AnalysisState, blockId: string): void {
  if (!workingBlocks(doc, state).some((b) => b.id === blockId)) throw new AppError('NOT_FOUND', 'Bloc introuvable.');
  delete state.blockOverrides[blockId];
}

export function resetBlockToOriginal(doc: DocumentRecord, state: AnalysisState, blockId: string): void {
  if (!workingBlocks(doc, state).some((b) => b.id === blockId)) throw new AppError('NOT_FOUND', 'Paragraphe introuvable.');
  const now = new Date().toISOString();
  delete state.blockOverrides[blockId];
  for (const change of state.changes) {
    if (change.blockId !== blockId || change.status === 'pending' || change.status === 'rejected') continue;
    change.status = 'rejected';
    delete change.editedText;
    change.decidedAt = now;
  }
  for (const edit of state.targetedEdits) {
    if (edit.blockId === blockId && edit.status === 'pending') {
      edit.status = 'rejected';
      edit.decidedAt = now;
    }
  }
}

export function resetBlockToSuggestion(doc: DocumentRecord, state: AnalysisState, blockId: string): 'targeted' | 'correction' {
  const block = workingBlocks(doc, state).find((b) => b.id === blockId);
  if (!block) throw new AppError('NOT_FOUND', 'Paragraphe introuvable.');
  const now = new Date().toISOString();
  const suggestion = [...state.targetedEdits].reverse().find((e) => e.blockId === blockId && e.status !== 'rejected');
  if (suggestion) {
    state.blockOverrides[blockId] = suggestion.after;
    for (const edit of state.targetedEdits) {
      if (edit.blockId === blockId && edit.status === 'pending' && edit.id !== suggestion.id) {
        edit.status = 'rejected';
        edit.decidedAt = now;
      }
    }
    suggestion.status = 'accepted';
    delete suggestion.editedText;
    suggestion.decidedAt = now;
    return 'targeted';
  }
  const changes = state.changes.filter((c) => c.blockId === blockId);
  if (changes.length === 0) throw new AppError('NOT_FOUND', "Aucune suggestion de l'IA n'existe pour ce paragraphe.");
  delete state.blockOverrides[blockId];
  for (const change of changes) {
    change.status = 'accepted';
    delete change.editedText;
    change.decidedAt = now;
  }
  return 'correction';
}

export interface DiffSegment {
  op: 'equal' | 'insert' | 'delete';
  text: string;
}

export function diffSegments(before: string, after: string): DiffSegment[] {
  return diffWordsWithSpace(before, after).map((part) => ({
    op: part.added ? 'insert' : part.removed ? 'delete' : 'equal',
    text: part.value,
  }));
}

export interface ManualEdit {
  id: string;
  blockId: string;
  original: string;
  edited: string;
  segments: DiffSegment[];
}

export interface BlockComparison {
  blockId: string;
  type: Block['type'];
  level?: number;
  page?: number;
  section?: string;
  original: string;
  proposed: string;
  final: string;
  overridden: boolean;
  changeIds: string[];
  finalDiff: DiffSegment[];
}

export function computeComparison(doc: DocumentRecord, state: AnalysisState): { blocks: BlockComparison[]; manualEdits: ManualEdit[] } {
  const grouped = changesByBlock(state.changes);
  const blocks: BlockComparison[] = [];
  const manualEdits: ManualEdit[] = [];
  for (const block of workingBlocks(doc, state)) {
    const changes = grouped.get(block.id) ?? [];
    const override = state.blockOverrides[block.id];
    const proposed = override ?? applyChangesToText(block.text, changes, 'proposed');
    const final = override ?? applyChangesToText(block.text, changes, 'final');
    if (override !== undefined) {
      manualEdits.push({ id: `man_${block.id}`, blockId: block.id, original: block.text, edited: override, segments: diffSegments(block.text, override) });
    }
    blocks.push({
      blockId: block.id,
      type: block.type,
      ...(block.level !== undefined ? { level: block.level } : {}),
      ...(block.page !== undefined ? { page: block.page } : {}),
      ...(block.section !== undefined ? { section: block.section } : {}),
      original: block.text,
      proposed,
      final,
      overridden: override !== undefined,
      changeIds: changes.map((c) => c.id),
      finalDiff: diffSegments(block.text, final),
    });
  }
  return { blocks, manualEdits };
}

export function documentText(blocks: Block[]): string {
  return blocks.map((b) => b.text).join('\n\n');
}

const SYNTACTIC = new Set(['grammar', 'punctuation', 'spelling', 'word_usage', 'passive_voice']);

export function computeMetrics(doc: DocumentRecord, state: AnalysisState) {
  const counts = reviewCounts(state);
  const originalText = documentText(workingBlocks(doc, state));
  const finalText = documentText(buildBlocks(doc, state, 'final'));
  const proposedText = documentText(buildBlocks(doc, state, 'proposed'));
  const before = readability(originalText);
  const after = readability(finalText);
  const potential = readability(proposedText);
  const confidences = state.changes.map((c) => c.confidence).filter((c): c is number => c !== null);
  return {
    counts,
    readability: { original: before, final: after, proposed: potential, delta: Math.round((after - before) * 10) / 10 },
    clarityGainPercent: before > 0 ? Math.round(((after - before) / before) * 100) : 0,
    averageConfidence: confidences.length ? Math.round((confidences.reduce((a, b) => a + b, 0) / confidences.length) * 100) : null,
    tone: state.tone,
    issues: {
      total: state.issues.length,
      open: state.issues.filter((i) => i.status === 'open').length,
      confirmed: state.issues.filter((i) => i.certainty === 'confirmed').length,
    },
    highlights: {
      syntacticRewrites: state.changes.filter((c) => SYNTACTIC.has(c.category)).length,
      clarityRewrites: state.changes.filter((c) => !SYNTACTIC.has(c.category)).length,
      manualEdits: Object.keys(state.blockOverrides).length,
    },
  };
}
