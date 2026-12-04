import { diffChars } from 'diff';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import type { Block } from '../types.js';

interface TextNode {
  start: number;
  end: number;
  openTag: string;
  text: string;
}

interface ParagraphXml {
  start: number;
  end: number;
  xml: string;
  nodes: TextNode[];
  text: string;
}

interface Unit {
  blockId: string;
  cell: number | null;
  text: string;
}

export interface DocxPatchResult {
  buffer: Buffer;
  patchedBlocks: number;
  removedBlocks: number;
  unmatchedBlocks: string[];
}

const PARAGRAPH = /<w:p\b(?:[^>]*\/>|[^>]*>[\s\S]*?<\/w:p>)/g;
const TEXT_NODE = /(<w:t(?:\s[^>]*)?>)([\s\S]*?)<\/w:t>|<w:t(?:\s[^>]*)?\/>/g;

const unescapeXml = (text: string): string =>
  text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(Number.parseInt(n, 16)))
    .replace(/&amp;/g, '&');

const escapeXml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const canonicalText = (text: string): string => text.replace(/[\s ]+/g, ' ').trim();

function parseParagraphs(xml: string): ParagraphXml[] {
  const out: ParagraphXml[] = [];
  for (const match of xml.matchAll(PARAGRAPH)) {
    const pxml = match[0];
    if (pxml.includes('<w:txbxContent')) continue;
    const nodes: TextNode[] = [];
    let text = '';
    for (const t of pxml.matchAll(TEXT_NODE)) {
      const value = t[2] === undefined ? '' : unescapeXml(t[2]);
      nodes.push({ start: t.index ?? 0, end: (t.index ?? 0) + t[0].length, openTag: t[1] ?? '<w:t>', text: value });
      text += value;
    }
    out.push({ start: match.index ?? 0, end: (match.index ?? 0) + pxml.length, xml: pxml, nodes, text });
  }
  return out;
}

function unitsOf(blocks: Block[]): Unit[] {
  return blocks.flatMap((b): Unit[] => (b.type === 'table-row' ? b.text.split(' | ').map((text, cell) => ({ blockId: b.id, cell, text })) : [{ blockId: b.id, cell: null, text: b.text }]));
}

function matchParagraphs(paragraphs: ParagraphXml[], units: Unit[]): Map<number, Unit> {
  const matched = new Map<number, Unit>();
  let j = 0;
  for (let i = 0; i < paragraphs.length && j < units.length; i++) {
    const text = canonicalText(paragraphs[i].text);
    if (!text) continue;
    for (let k = j; k < Math.min(units.length, j + 8); k++) {
      if (canonicalText(units[k].text) === text) {
        matched.set(i, units[k]);
        j = k + 1;
        break;
      }
    }
  }
  return matched;
}

function nodeIndexAt(nodes: TextNode[], position: number): number {
  let cursor = 0;
  for (let i = 0; i < nodes.length; i++) {
    cursor += nodes[i].text.length;
    if (position < cursor) return i;
  }
  return nodes.length - 1;
}

export function patchParagraphXml(paragraph: ParagraphXml, target: string): string {
  if (paragraph.nodes.length === 0) return paragraph.xml;
  const pieces = paragraph.nodes.map(() => '');
  let position = 0;
  for (const part of diffChars(paragraph.text, target)) {
    if (part.removed) {
      position += part.value.length;
      continue;
    }
    if (part.added) {
      const owner = position > 0 ? nodeIndexAt(paragraph.nodes, position - 1) : 0;
      pieces[owner] += part.value;
      continue;
    }
    for (const ch of part.value) {
      pieces[nodeIndexAt(paragraph.nodes, position)] += ch;
      position += ch.length;
    }
  }
  let out = '';
  let cursor = 0;
  paragraph.nodes.forEach((node, i) => {
    out += paragraph.xml.slice(cursor, node.start);
    const open = node.openTag.includes('xml:space') ? node.openTag : node.openTag.replace('<w:t', '<w:t xml:space="preserve"');
    out += `${open}${escapeXml(pieces[i])}</w:t>`;
    cursor = node.end;
  });
  return out + paragraph.xml.slice(cursor);
}

export async function patchDocx(original: Buffer, originalBlocks: Block[], finalText: Map<string, string | null>): Promise<DocxPatchResult> {
  const zip = await JSZip.loadAsync(original);
  const entry = zip.file('word/document.xml');
  if (!entry) throw new Error('word/document.xml introuvable');
  const xml = await entry.async('string');
  const paragraphs = parseParagraphs(xml);
  const units = unitsOf(originalBlocks);
  const matched = matchParagraphs(paragraphs, units);
  const changedIds = new Set(originalBlocks.filter((b) => finalText.get(b.id) !== b.text).map((b) => b.id));
  const touched = new Set<string>();
  const replacements = new Map<number, string>();
  let removed = 0;

  for (const [index, unit] of matched) {
    if (!changedIds.has(unit.blockId)) continue;
    const block = originalBlocks.find((b) => b.id === unit.blockId) as Block;
    const target = finalText.get(unit.blockId) ?? null;
    if (target === null) {
      const keepElement = unit.cell !== null || /<w:sectPr|<w:drawing|<w:pict|<w:object/.test(paragraphs[index].xml);
      replacements.set(index, keepElement ? patchParagraphXml(paragraphs[index], '') : '');
      touched.add(unit.blockId);
      if (unit.cell === null) removed++;
      continue;
    }
    if (unit.cell === null) {
      replacements.set(index, patchParagraphXml(paragraphs[index], target));
      touched.add(unit.blockId);
      continue;
    }
    const before = block.text.split(' | ');
    const after = target.split(' | ');
    if (before.length !== after.length) continue;
    replacements.set(index, patchParagraphXml(paragraphs[index], after[unit.cell]));
    touched.add(unit.blockId);
  }

  const unmatched = [...changedIds].filter((id) => !touched.has(id));
  let out = '';
  let cursor = 0;
  paragraphs.forEach((p, i) => {
    const replacement = replacements.get(i);
    if (replacement === undefined) return;
    out += xml.slice(cursor, p.start) + replacement;
    cursor = p.end;
  });
  out += xml.slice(cursor);
  zip.file('word/document.xml', out, { createFolders: false });
  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return { buffer, patchedBlocks: touched.size, removedBlocks: removed, unmatchedBlocks: unmatched };
}

export async function docxPlainText(buffer: Buffer): Promise<string> {
  return (await mammoth.extractRawText({ buffer })).value;
}
