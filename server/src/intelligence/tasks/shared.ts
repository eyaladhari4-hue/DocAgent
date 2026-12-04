import type { LLMProvider } from '../../llm/provider.js';
import type { Block, SourceRef } from '../../types.js';
import { extractNumbers, findAllTolerant } from '../../util/text.js';

export interface TaskContext {
  llm: LLMProvider;
  lang: 'fr' | 'en';
  concurrency: number;
  instructions?: string;
  onProgress?: (progress: number, detail?: string) => void;
}

export interface Section {
  index: number;
  title: string;
  blocks: Block[];
  chars: number;
}

export function splitIntoSections(blocks: Block[], maxChars: number): Section[] {
  const sections: Section[] = [];
  let current: Block[] = [];
  let chars = 0;
  const push = () => {
    if (current.length === 0) return;
    const heading = current.find((b) => b.type === 'heading');
    sections.push({
      index: sections.length,
      title: heading?.text ?? current[0].section ?? `Section ${sections.length + 1}`,
      blocks: current,
      chars,
    });
    current = [];
    chars = 0;
  };
  for (const block of blocks) {
    const size = block.text.length + 16;
    const headingBreak = block.type === 'heading' && chars > maxChars * 0.45;
    if (current.length > 0 && (chars + size > maxChars || headingBreak)) push();
    current.push(block);
    chars += size;
  }
  push();
  return sections;
}

export function blockMap(blocks: Block[]): Map<string, Block> {
  return new Map(blocks.map((b) => [b.id, b]));
}

export function sourceRef(block: Block): SourceRef {
  return {
    blockId: block.id,
    ...(block.page !== undefined ? { page: block.page } : {}),
    ...(block.section !== undefined ? { section: block.section } : {}),
  };
}

export function anchorSnippet(text: string, snippet: string, taken: Array<[number, number]> = []): [number, number] | null {
  const matches = findAllTolerant(text, snippet);
  for (const [start, end] of matches) {
    if (!taken.some(([s, e]) => start < e && end > s)) return [start, end];
  }
  return null;
}

export function locateQuote(blocks: Block[], quote: string, preferredBlockId?: string): { block: Block; start: number; end: number } | null {
  const ordered = preferredBlockId ? [...blocks.filter((b) => b.id === preferredBlockId), ...blocks.filter((b) => b.id !== preferredBlockId)] : blocks;
  for (const block of ordered) {
    const hit = anchorSnippet(block.text, quote);
    if (hit) return { block, start: hit[0], end: hit[1] };
  }
  return null;
}

export function numbersSupported(candidate: string, source: string): boolean {
  const available = new Set(extractNumbers(source));
  return extractNumbers(candidate).every((n) => available.has(n));
}

export function sameNumbers(a: string, b: string): boolean {
  const x = extractNumbers(a).sort();
  const y = extractNumbers(b).sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

export const clamp01 = (value: unknown): number => {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return 0.5;
  return Math.max(0, Math.min(1, n > 1 ? n / 100 : n));
};
