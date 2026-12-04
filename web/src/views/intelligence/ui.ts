import { create } from 'zustand';
import type { Selection } from '../../store/app';
import type { Block, Scope } from '../../types';
import { paragraphLabel } from '../../lib/segments';

interface IntelligenceUi {
  highlight: string[];
  focusChangeId: string | null;
  replay: number;
  setHighlight: (ids: string[]) => void;
  setFocusChange: (id: string | null) => void;
  replayUnfold: () => void;
}

export const useIntelligenceUi = create<IntelligenceUi>((set) => ({
  highlight: [],
  focusChangeId: null,
  replay: 0,
  setHighlight: (ids) => set({ highlight: ids }),
  setFocusChange: (id) => set({ focusChangeId: id }),
  replayUnfold: () => set((s) => ({ replay: s.replay + 1 })),
}));

export function toScope(selection: Selection): Scope {
  if (selection.kind === 'passage') return { kind: 'passage', start: selection.start, end: selection.end };
  return selection;
}

export function describeSelection(selection: Selection, blocks: Block[]): string {
  if (selection.kind === 'document') return 'Document entier';
  if (selection.kind === 'blocks') {
    const labels = selection.blockIds.map((id) => blocks.findIndex((b) => b.id === id)).filter((i) => i >= 0).map(paragraphLabel);
    return labels.length === 1 ? `Paragraphe ${labels[0]}` : `Paragraphes ${labels.join(', ')}`;
  }
  const text = selection.text.length > 70 ? `${selection.text.slice(0, 70)}…` : selection.text;
  return `Passage « ${text} »`;
}

export function selectedBlockIds(selection: Selection, blocks: Block[]): string[] {
  if (selection.kind === 'document') return [];
  if (selection.kind === 'blocks') return selection.blockIds;
  const start = blocks.findIndex((b) => b.id === selection.start.blockId);
  const end = blocks.findIndex((b) => b.id === selection.end.blockId);
  return start < 0 || end < 0 ? [] : blocks.slice(start, end + 1).map((b) => b.id);
}
