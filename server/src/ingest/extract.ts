import JSZip from 'jszip';
import mammoth from 'mammoth';
import { createRequire } from 'node:module';
import { AppError, errorMessage } from '../errors.js';
import type { Block, BlockType, SupportedExtension } from '../types.js';
import { logger } from '../util/logger.js';
import { cleanWhitespace, stripControlChars, wordCount } from '../util/text.js';
import { createOcrEngine, type OcrEngine } from './ocr.js';

const require = createRequire(import.meta.url);

export interface ExtractionOptions {
  maxPages: number;
  maxChars: number;
  ocrMaxPages: number;
  ocrLangs: string[];
  cacheDir: string;
}

export interface ExtractionResult {
  blocks: Block[];
  pageCount: number | null;
  headings: { blockId: string; text: string; level: number }[];
  title?: string;
  author?: string;
  ocrUsed: boolean;
  ocrPages: number[];
  ocrConfidence?: number;
  warnings: string[];
}

interface DraftBlock {
  type: BlockType;
  text: string;
  level?: number;
  page?: number;
}

const BULLET_RE = /^\s*(?:[•●▪◦‣\-–*+]|\(?\d{1,3}[.)]|[a-zA-Z][.)])\s+/;

export function finalizeBlocks(drafts: DraftBlock[]): Pick<ExtractionResult, 'blocks' | 'headings'> {
  const blocks: Block[] = [];
  const headings: ExtractionResult['headings'] = [];
  let section: string | undefined;
  for (const draft of drafts) {
    const text = cleanWhitespace(stripControlChars(draft.text));
    if (!text) continue;
    const id = `b${blocks.length}`;
    if (draft.type === 'heading') {
      section = text;
      headings.push({ blockId: id, text, level: draft.level ?? 1 });
    }
    blocks.push({
      id,
      index: blocks.length,
      type: draft.type,
      ...(draft.level !== undefined ? { level: draft.level } : {}),
      text,
      ...(draft.page !== undefined ? { page: draft.page } : {}),
      ...(section !== undefined ? { section } : {}),
    });
  }
  return { blocks, headings };
}

function decodeText(buffer: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('latin1').decode(buffer);
  }
}

export function parsePlainText(text: string, markdown: boolean): DraftBlock[] {
  const drafts: DraftBlock[] = [];
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let paragraph: string[] = [];
  let inCode = false;
  let code: string[] = [];

  const flush = () => {
    if (paragraph.length > 0) drafts.push({ type: 'paragraph', text: paragraph.join(' ') });
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (markdown && trimmed.startsWith('```')) {
      if (inCode) {
        drafts.push({ type: 'code', text: code.join('\n') });
        code = [];
      } else flush();
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      code.push(line);
      continue;
    }
    if (!trimmed) {
      flush();
      continue;
    }
    const mdHeading = markdown ? /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed) : null;
    if (mdHeading) {
      flush();
      drafts.push({ type: 'heading', level: mdHeading[1].length, text: mdHeading[2] });
      continue;
    }
    const next = lines[i + 1]?.trim() ?? '';
    if (/^(=+|-+)$/.test(next) && next.length >= 3 && paragraph.length === 0) {
      drafts.push({ type: 'heading', level: next.startsWith('=') ? 1 : 2, text: trimmed });
      i++;
      continue;
    }
    if (markdown && trimmed.startsWith('>')) {
      flush();
      drafts.push({ type: 'quote', text: trimmed.replace(/^>\s?/, '') });
      continue;
    }
    if (markdown && /^\|.*\|$/.test(trimmed)) {
      flush();
      if (!/^\|[\s:|-]+\|$/.test(trimmed)) {
        drafts.push({ type: 'table-row', text: trimmed.slice(1, -1).split('|').map((c) => c.trim()).join(' | ') });
      }
      continue;
    }
    const prevBlank = i === 0 || lines[i - 1].trim() === '';
    const nextBlank = next === '';
    const isFirstLine = drafts.length === 0 && paragraph.length === 0;
    const looksLikeTitle =
      !markdown &&
      prevBlank &&
      nextBlank &&
      trimmed.length <= 90 &&
      !/[.,;:!?]$/.test(trimmed) &&
      /\p{L}/u.test(trimmed) &&
      (isFirstLine || /^[\p{Lu}\d\s\-–:'’&/.]+$/u.test(trimmed) || /^(?:\d+(?:\.\d+)*[.)]?|[IVX]+[.)])\s+\p{Lu}/u.test(trimmed));
    if (looksLikeTitle) {
      flush();
      const numbering = /^(\d+(?:\.\d+)*)[.)]?\s/.exec(trimmed)?.[1];
      const level = isFirstLine && !numbering ? 1 : numbering ? Math.min(numbering.split('.').filter(Boolean).length + 1, 4) : 2;
      drafts.push({ type: 'heading', level, text: trimmed });
      continue;
    }
    if (BULLET_RE.test(line)) {
      flush();
      drafts.push({ type: 'list-item', text: trimmed.replace(BULLET_RE, '') });
      continue;
    }
    paragraph.push(trimmed);
  }
  flush();
  if (inCode && code.length > 0) drafts.push({ type: 'code', text: code.join('\n') });
  return drafts;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (_, ent: string) => {
      if (ent.startsWith('#x') || ent.startsWith('#X')) return String.fromCodePoint(Number.parseInt(ent.slice(2), 16));
      if (ent.startsWith('#')) return String.fromCodePoint(Number.parseInt(ent.slice(1), 10));
      return ENTITIES[ent.toLowerCase()] ?? `&${ent};`;
    });
}

export function parseDocxHtml(html: string): DraftBlock[] {
  const drafts: DraftBlock[] = [];
  const re = /<(h[1-6]|p|li|tr|blockquote|pre)\b[^>]*>([\s\S]*?)<\/\1>/gi;
  const flat = html.replace(/<(td|th)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, _tag, inner: string) => `${decodeHtml(inner).trim()}␟`);
  let m: RegExpExecArray | null;
  while ((m = re.exec(flat)) !== null) {
    const tag = m[1].toLowerCase();
    const inner = m[2];
    if (tag === 'tr') {
      const cells = inner.split('␟').map((c) => decodeHtml(c).trim()).filter((c, i, arr) => c || i < arr.length - 1);
      const text = cells.filter(Boolean).join(' | ');
      if (text) drafts.push({ type: 'table-row', text });
      continue;
    }
    if (tag === 'li') {
      const own = inner.replace(/<(ul|ol)\b[\s\S]*$/i, '');
      drafts.push({ type: 'list-item', text: decodeHtml(own) });
      continue;
    }
    const text = decodeHtml(inner);
    if (tag.startsWith('h')) drafts.push({ type: 'heading', level: Number(tag[1]), text });
    else if (tag === 'blockquote') drafts.push({ type: 'quote', text });
    else if (tag === 'pre') drafts.push({ type: 'code', text });
    else drafts.push({ type: 'paragraph', text });
  }
  return drafts;
}

async function docxProperties(buffer: Buffer): Promise<{ pages: number | null; title?: string; author?: string }> {
  try {
    const zip = await JSZip.loadAsync(buffer);
    const app = (await zip.file('docProps/app.xml')?.async('string')) ?? '';
    const core = (await zip.file('docProps/core.xml')?.async('string')) ?? '';
    const pages = /<Pages>(\d+)<\/Pages>/.exec(app)?.[1];
    const title = /<dc:title>([^<]*)<\/dc:title>/.exec(core)?.[1]?.trim();
    const author = /<dc:creator>([^<]*)<\/dc:creator>/.exec(core)?.[1]?.trim();
    return {
      pages: pages ? Number(pages) : null,
      ...(title ? { title: decodeHtml(title) } : {}),
      ...(author ? { author: decodeHtml(author) } : {}),
    };
  } catch {
    return { pages: null };
  }
}

async function extractDocx(buffer: Buffer): Promise<{ drafts: DraftBlock[]; pageCount: number | null; title?: string; author?: string; warnings: string[] }> {
  let html: string;
  let messages: { type: string; message: string }[];
  try {
    ({ value: html, messages } = await mammoth.convertToHtml({ buffer }));
  } catch (error) {
    throw new AppError('CORRUPTED_DOCUMENT', `Le fichier DOCX est illisible ou corrompu : ${errorMessage(error)}`);
  }
  const props = await docxProperties(buffer);
  const warnings = messages
    .filter((m) => m.type === 'warning')
    .slice(0, 5)
    .map((m) => `DOCX : ${m.message}`);
  return { drafts: parseDocxHtml(html), pageCount: props.pages, title: props.title, author: props.author, warnings };
}

export function parseHtmlDocument(html: string): { drafts: DraftBlock[]; title?: string } {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  const body = (/<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|template|svg|iframe|object|head)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<(nav|footer)\b[\s\S]*?<\/\1>/gi, '');
  let drafts = parseDocxHtml(body);
  if (drafts.length === 0) {
    const text = decodeHtml(body.replace(/<\/(div|section|article|br)>/gi, '\n\n'));
    drafts = parsePlainText(text, false);
  }
  const cleanTitle = title ? decodeHtml(title).trim() : undefined;
  return { drafts, ...(cleanTitle ? { title: cleanTitle } : {}) };
}

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let pdfjsPromise: Promise<PdfJs> | null = null;
const loadPdfJs = (): Promise<PdfJs> => (pdfjsPromise ??= import('pdfjs-dist/legacy/build/pdf.mjs'));

interface PdfTextItem {
  str: string;
  transform: number[];
  height: number;
  hasEOL?: boolean;
}

interface PdfLine {
  text: string;
  y: number;
  size: number;
}

function pdfLines(items: PdfTextItem[]): PdfLine[] {
  const lines: PdfLine[] = [];
  let current: PdfLine | null = null;
  for (const item of items) {
    const y = item.transform[5];
    const size = Math.abs(item.height || item.transform[3] || 0);
    if (current && Math.abs(current.y - y) > Math.max(2, size * 0.5)) {
      lines.push(current);
      current = null;
    }
    if (!current) current = { text: '', y, size };
    current.text += item.str;
    current.size = Math.max(current.size, size);
    if (item.hasEOL) {
      lines.push(current);
      current = null;
    }
  }
  if (current) lines.push(current);
  return lines.map((l) => ({ ...l, text: l.text.replace(/\s+/g, ' ').trim() })).filter((l) => l.text);
}

export function pdfLinesToDrafts(pages: PdfLine[][]): DraftBlock[] {
  const sizes = pages.flat().map((l) => l.size).filter((s) => s > 0).sort((a, b) => a - b);
  const body = sizes.length ? sizes[Math.floor(sizes.length / 2)] : 10;
  const drafts: DraftBlock[] = [];
  pages.forEach((lines, pageIndex) => {
    const page = pageIndex + 1;
    let para: string[] = [];
    let prev: PdfLine | null = null;
    const flush = () => {
      if (para.length) drafts.push({ type: 'paragraph', text: para.join(' ').replace(/(\p{L})- (\p{Ll})/gu, '$1$2'), page });
      para = [];
    };
    for (const line of lines) {
      const isHeading = line.size >= body * 1.18 && line.text.length <= 120 && !/[.,;]$/.test(line.text);
      const gap = prev ? Math.abs(prev.y - line.y) : 0;
      if (isHeading) {
        flush();
        const ratio = line.size / body;
        drafts.push({ type: 'heading', level: ratio > 1.7 ? 1 : ratio > 1.35 ? 2 : 3, text: line.text, page });
      } else if (BULLET_RE.test(line.text)) {
        flush();
        drafts.push({ type: 'list-item', text: line.text.replace(BULLET_RE, ''), page });
      } else {
        const lastDraft = drafts[drafts.length - 1];
        const continuesListItem = para.length === 0 && prev && lastDraft?.type === 'list-item' && lastDraft.page === page && gap <= body * 1.6;
        if (continuesListItem) {
          lastDraft.text += ` ${line.text}`;
        } else {
          if (prev && gap > body * 1.75) flush();
          para.push(line.text);
          if (/[.!?:»”"]$/.test(line.text) && line.text.length < 60) flush();
        }
      }
      prev = line;
    }
    flush();
  });
  return drafts;
}

async function renderPdfPage(page: Awaited<ReturnType<Awaited<ReturnType<PdfJs['getDocument']>['promise']>['getPage']>>): Promise<Buffer> {
  const { createCanvas } = require('@napi-rs/canvas') as typeof import('@napi-rs/canvas');
  const viewport = page.getViewport({ scale: 2 });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas: canvas as never, canvasContext: ctx as never, viewport }).promise;
  return canvas.toBuffer('image/png');
}

async function extractPdf(
  buffer: Buffer,
  options: ExtractionOptions,
): Promise<{ drafts: DraftBlock[]; pageCount: number; title?: string; author?: string; ocrPages: number[]; ocrConfidence?: number; warnings: string[] }> {
  const pdfjs = await loadPdfJs();
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, verbosity: 0 });
  let doc;
  try {
    doc = await loadingTask.promise;
  } catch (error) {
    const message = errorMessage(error);
    if (/password/i.test(message)) throw new AppError('CORRUPTED_DOCUMENT', 'Ce PDF est protégé par un mot de passe.');
    throw new AppError('CORRUPTED_DOCUMENT', `Le PDF est illisible ou corrompu : ${message}`);
  }
  try {
    if (doc.numPages > options.maxPages) {
      throw new AppError('DOCUMENT_TOO_LONG', `Ce PDF compte ${doc.numPages} pages (maximum autorisé : ${options.maxPages}).`);
    }
    const meta = (await doc.getMetadata().catch(() => null)) as { info?: { Title?: string; Author?: string } } | null;
    const pageLines: PdfLine[][] = [];
    const scanned: number[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const lines = pdfLines(content.items.filter((i) => 'str' in i) as unknown as PdfTextItem[]);
      pageLines.push(lines);
      if (lines.reduce((n, l) => n + l.text.length, 0) < 20) scanned.push(p);
    }

    const warnings: string[] = [];
    const ocrPages: number[] = [];
    const confidences: number[] = [];
    if (scanned.length > 0) {
      const toOcr = scanned.slice(0, options.ocrMaxPages);
      if (scanned.length > toOcr.length) {
        warnings.push(`OCR limité à ${options.ocrMaxPages} pages : ${scanned.length - toOcr.length} page(s) numérisée(s) non traitée(s).`);
      }
      let engine: OcrEngine | null = null;
      try {
        engine = await createOcrEngine(options.ocrLangs, options.cacheDir);
        for (const p of toOcr) {
          const image = await renderPdfPage(await doc.getPage(p));
          const result = await engine.recognize(image);
          const drafts = parsePlainText(result.text, false);
          if (drafts.length > 0) {
            ocrPages.push(p);
            confidences.push(result.confidence);
            pageLines[p - 1] = drafts.map((d, i) => ({ text: d.text, y: -i * 20, size: d.type === 'heading' ? 14 : 10 }));
          }
        }
      } catch (error) {
        warnings.push(`OCR indisponible pour ${toOcr.length} page(s) numérisée(s) : ${errorMessage(error)}`);
        logger.warn('pdf.ocr_failed', { pages: toOcr.length, error: errorMessage(error) });
      } finally {
        await engine?.dispose();
      }
    }
    const ocrConfidence = confidences.length ? Math.round(confidences.reduce((a, b) => a + b, 0) / confidences.length) : undefined;
    if (ocrConfidence !== undefined && ocrConfidence < 60) {
      warnings.push(`Qualité OCR faible (${ocrConfidence} %) : vérifiez le texte extrait.`);
    }
    return {
      drafts: pdfLinesToDrafts(pageLines),
      pageCount: doc.numPages,
      title: meta?.info?.Title?.trim() || undefined,
      author: meta?.info?.Author?.trim() || undefined,
      ocrPages,
      ocrConfidence,
      warnings,
    };
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }
}

async function extractImage(buffer: Buffer, options: ExtractionOptions): Promise<{ drafts: DraftBlock[]; confidence: number }> {
  const engine = await createOcrEngine(options.ocrLangs, options.cacheDir);
  try {
    const result = await engine.recognize(buffer);
    return { drafts: parsePlainText(result.text, false).map((d) => ({ ...d, page: 1 })), confidence: result.confidence };
  } finally {
    await engine.dispose();
  }
}

export async function extractDocument(ext: SupportedExtension, buffer: Buffer, options: ExtractionOptions): Promise<ExtractionResult> {
  let drafts: DraftBlock[];
  let pageCount: number | null = null;
  let title: string | undefined;
  let author: string | undefined;
  let ocrPages: number[] = [];
  let ocrConfidence: number | undefined;
  let warnings: string[] = [];

  try {
    switch (ext) {
      case 'txt':
      case 'md':
        drafts = parsePlainText(decodeText(buffer), ext === 'md');
        break;
      case 'html': {
        const r = parseHtmlDocument(decodeText(buffer));
        drafts = r.drafts;
        title = r.title;
        break;
      }
      case 'docx': {
        const r = await extractDocx(buffer);
        ({ drafts, pageCount, title, author, warnings } = r);
        break;
      }
      case 'pdf': {
        const r = await extractPdf(buffer, options);
        ({ drafts, pageCount, title, author, ocrPages, ocrConfidence, warnings } = r);
        break;
      }
      case 'png':
      case 'jpg': {
        const r = await extractImage(buffer, options);
        drafts = r.drafts;
        pageCount = 1;
        ocrPages = [1];
        ocrConfidence = Math.round(r.confidence);
        break;
      }
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('EXTRACTION_FAILED', `L'extraction du texte a échoué : ${errorMessage(error)}`);
  }

  const { blocks, headings } = finalizeBlocks(drafts);
  const totalChars = blocks.reduce((n, b) => n + b.text.length, 0);
  if (blocks.length === 0 || wordCount(blocks.map((b) => b.text).join(' ')) === 0) {
    if ((ext === 'pdf' || ext === 'png' || ext === 'jpg') && warnings.some((w) => w.startsWith('OCR'))) {
      throw new AppError('OCR_FAILED', `Aucun texte n'a pu être extrait : ${warnings.join(' ')}`);
    }
    throw new AppError(
      'EMPTY_DOCUMENT',
      ext === 'pdf' || ext === 'png' || ext === 'jpg'
        ? "Aucun texte lisible n'a été trouvé, même après OCR."
        : 'Le document ne contient aucun texte exploitable.',
    );
  }
  if (totalChars > options.maxChars) {
    throw new AppError('DOCUMENT_TOO_LONG', `Le document contient ${totalChars} caractères (maximum : ${options.maxChars}).`);
  }
  return {
    blocks,
    headings,
    pageCount,
    ...(title ? { title } : {}),
    ...(author ? { author } : {}),
    ocrUsed: ocrPages.length > 0,
    ocrPages,
    ...(ocrConfidence !== undefined ? { ocrConfidence } : {}),
    warnings,
  };
}
