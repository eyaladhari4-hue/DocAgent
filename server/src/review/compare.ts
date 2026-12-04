import type { Block } from '../types.js';
import { canonical, contentTokens } from '../util/text.js';
import { diffSegments, type DiffSegment } from './changes.js';

export type DiffKind = 'equal' | 'modified' | 'added' | 'deleted' | 'moved';

export interface DiffSide {
  blockId: string;
  index: number;
  type: Block['type'];
  level?: number;
  text: string;
}

export interface DiffItem {
  id: string;
  kind: DiffKind;
  left?: DiffSide;
  right?: DiffSide;
  segments?: DiffSegment[];
  similarity?: number;
  order: number;
  leftOrder: number;
}

export interface ComparisonResult {
  items: DiffItem[];
  stats: Record<DiffKind, number>;
}

const side = (b: Block, position: number): DiffSide => ({ blockId: b.id, index: position, type: b.type, ...(b.level !== undefined ? { level: b.level } : {}), text: b.text });

function similarity(a: string, b: string): number {
  const x = new Set(contentTokens(a));
  const y = new Set(contentTokens(b));
  if (x.size === 0 && y.size === 0) return canonical(a) === canonical(b) ? 1 : 0;
  let common = 0;
  for (const t of x) if (y.has(t)) common++;
  return (2 * common) / (x.size + y.size || 1);
}

function lcsPairs(a: string[], b: string[]): Array<[number, number]> {
  const n = a.length;
  const m = b.length;
  if (n * m > 4_000_000) {
    const pairs: Array<[number, number]> = [];
    let j = 0;
    for (let i = 0; i < n && j < m; i++) {
      const k = b.indexOf(a[i], j);
      if (k >= 0) {
        pairs.push([i, k]);
        j = k + 1;
      }
    }
    return pairs;
  }
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const pairs: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  return pairs;
}

export function compareBlocks(left: Block[], right: Block[]): ComparisonResult {
  const ln = left.map((b) => canonical(b.text));
  const rn = right.map((b) => canonical(b.text));
  const leftMatch = Array.from({ length: left.length }, () => -1);
  const rightMatch = Array.from({ length: right.length }, () => -1);
  const kindOf = new Map<number, DiffKind>();

  for (const [i, j] of lcsPairs(ln, rn)) {
    leftMatch[i] = j;
    rightMatch[j] = i;
    kindOf.set(i, 'equal');
  }
  for (let i = 0; i < left.length; i++) {
    if (leftMatch[i] >= 0) continue;
    const j = rn.findIndex((t, k) => rightMatch[k] < 0 && t === ln[i]);
    if (j >= 0) {
      leftMatch[i] = j;
      rightMatch[j] = i;
      kindOf.set(i, 'moved');
    }
  }
  const candidates: Array<{ i: number; j: number; s: number }> = [];
  for (let i = 0; i < left.length; i++) {
    if (leftMatch[i] >= 0) continue;
    for (let j = 0; j < right.length; j++) {
      if (rightMatch[j] >= 0 || left[i].type !== right[j].type) continue;
      const s = similarity(left[i].text, right[j].text);
      if (s >= 0.45) candidates.push({ i, j, s: s - Math.abs(i / Math.max(1, left.length) - j / Math.max(1, right.length)) * 0.2 });
    }
  }
  candidates.sort((a, b) => b.s - a.s);
  for (const c of candidates) {
    if (leftMatch[c.i] >= 0 || rightMatch[c.j] >= 0) continue;
    leftMatch[c.i] = c.j;
    rightMatch[c.j] = c.i;
    kindOf.set(c.i, 'modified');
  }

  const rightOrderOfLeft = (i: number): number => {
    for (let k = i - 1; k >= 0; k--) if (leftMatch[k] >= 0) return leftMatch[k] + 0.5;
    return -0.5;
  };
  const leftOrderOfRight = (j: number): number => {
    for (let k = j - 1; k >= 0; k--) if (rightMatch[k] >= 0) return rightMatch[k] + 0.5;
    return -0.5;
  };

  const items: DiffItem[] = [];
  for (let i = 0; i < left.length; i++) {
    const j = leftMatch[i];
    if (j < 0) {
      items.push({ id: `d${i}`, kind: 'deleted', left: side(left[i], i), order: rightOrderOfLeft(i) + i * 1e-6, leftOrder: i });
      continue;
    }
    const kind = kindOf.get(i) ?? 'equal';
    items.push({
      id: `${kind[0]}${i}_${j}`,
      kind,
      left: side(left[i], i),
      right: side(right[j], j),
      ...(kind === 'modified' ? { segments: diffSegments(left[i].text, right[j].text), similarity: Math.round(similarity(left[i].text, right[j].text) * 100) / 100 } : {}),
      order: j,
      leftOrder: i,
    });
  }
  for (let j = 0; j < right.length; j++) {
    if (rightMatch[j] >= 0) continue;
    items.push({ id: `a${j}`, kind: 'added', right: side(right[j], j), order: j, leftOrder: leftOrderOfRight(j) + j * 1e-6 });
  }
  items.sort((a, b) => a.order - b.order || (a.kind === 'deleted' ? -1 : 1));
  const stats: Record<DiffKind, number> = { equal: 0, modified: 0, added: 0, deleted: 0, moved: 0 };
  for (const item of items) stats[item.kind]++;
  return { items, stats };
}

