import type { DocumentRecord, Workspace } from '../types.js';
import { splitSentences } from '../util/text.js';

export interface Chunk {
  id: string;
  sessionId: string;
  userId?: string;
  workspace: Workspace;
  documentId: string;
  filename: string;
  paragraphIds: string[];
  page?: number;
  pageEnd?: number;
  section?: string;
  blockIds: string[];
  text: string;
}

export interface ChunkOptions {
  targetChars: number;
  overlapChars: number;
}

const DEFAULTS: ChunkOptions = { targetChars: 900, overlapChars: 160 };

export const chunkId = (documentId: string, n: number): string => `c_${documentId.replace(/-/g, '').slice(0, 12)}_${n}`;

export function chunkDocument(doc: DocumentRecord, options: Partial<ChunkOptions> = {}): Chunk[] {
  const { targetChars, overlapChars } = { ...DEFAULTS, ...options };
  const chunks: Chunk[] = [];
  const paragraphOf = new Map(doc.blocks.map((b, i) => [b.id, `P${i + 1}`]));
  let parts: string[] = [];
  let blockIds: string[] = [];
  let page: number | undefined;
  let pageEnd: number | undefined;
  let section: string | undefined;
  let size = 0;

  const flush = (carryOverlap: boolean) => {
    if (parts.length === 0) return;
    const text = parts.join('\n');
    chunks.push({
      id: chunkId(doc.id, chunks.length),
      sessionId: doc.sessionId,
      ...(doc.userId ? { userId: doc.userId } : {}),
      workspace: doc.workspace,
      documentId: doc.id,
      filename: doc.filename,
      paragraphIds: [...new Set(blockIds)].map((id) => paragraphOf.get(id) ?? id),
      ...(page !== undefined ? { page } : {}),
      ...(pageEnd !== undefined && pageEnd !== page ? { pageEnd } : {}),
      ...(section !== undefined ? { section } : {}),
      blockIds: [...new Set(blockIds)],
      text,
    });
    if (carryOverlap) {
      const sentences = splitSentences(text);
      let tail = '';
      for (let i = sentences.length - 1; i >= 0 && tail.length < overlapChars; i--) tail = `${sentences[i]} ${tail}`;
      tail = tail.trim();
      parts = tail && tail.length < text.length ? [tail] : [];
      blockIds = parts.length ? [blockIds[blockIds.length - 1]] : [];
      size = tail.length;
    } else {
      parts = [];
      blockIds = [];
      size = 0;
    }
  };

  for (const block of doc.blocks) {
    const sectionChanged = block.section !== section && (block.type === 'heading' || section !== undefined);
    const pageChanged = block.page !== undefined && page !== undefined && block.page !== pageEnd;
    if (parts.length > 0 && (sectionChanged || pageChanged)) flush(false);
    if (parts.length === 0) {
      page = block.page;
      section = block.section;
    }
    pageEnd = block.page;

    const pieces = block.text.length > targetChars * 1.3 ? splitLong(block.text, targetChars) : [block.text];
    for (const piece of pieces) {
      if (size > 0 && size + piece.length > targetChars) flush(true);
      if (parts.length === 0) {
        page = block.page;
        section = block.section;
      }
      parts.push(piece);
      blockIds.push(block.id);
      size += piece.length + 1;
    }
  }
  flush(false);
  return chunks;
}

function splitLong(text: string, target: number): string[] {
  const out: string[] = [];
  let current = '';
  for (const sentence of splitSentences(text)) {
    if (current && current.length + sentence.length + 1 > target) {
      out.push(current);
      current = '';
    }
    if (sentence.length > target) {
      for (let i = 0; i < sentence.length; i += target) out.push(sentence.slice(i, i + target));
      continue;
    }
    current = current ? `${current} ${sentence}` : sentence;
  }
  if (current) out.push(current);
  return out;
}
