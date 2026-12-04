import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import mammoth from 'mammoth';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import { AppError, errorMessage } from '../errors.js';
import { buildBlocks, reviewCounts } from '../review/changes.js';
import type { AnalysisState, Block, DocumentRecord, StructuredData } from '../types.js';
import { patchDocx } from './docxPreserve.js';
import { annotatePdf } from './pdfAnnotate.js';

export const EXPORT_FORMATS = ['docx', 'pdf', 'txt', 'md', 'html', 'json'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
export type RichFormat = Exclude<ExportFormat, 'json'>;
export const RICH_FORMATS: RichFormat[] = ['docx', 'pdf', 'txt', 'md', 'html'];

export type ExportMode = 'auto' | 'preserved' | 'annotated' | 'reconstructed';

export interface ExportResult {
  buffer: Buffer;
  mime: string;
  filename: string;
}

export interface DocumentExportResult extends ExportResult {
  mode: 'preserved' | 'annotated' | 'reconstructed' | 'generated';
}

const MIME: Record<ExportFormat, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  html: 'text/html; charset=utf-8',
  json: 'application/json; charset=utf-8',
};

const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];

export function exportBaseName(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return `${(dot > 0 ? filename.slice(0, dot) : filename).replace(/[^\p{L}\p{N}._ -]+/gu, '_').trim() || 'document'}_revise`;
}

function groupBlocks(blocks: Block[]): Array<{ kind: 'block'; block: Block } | { kind: 'table'; rows: Block[] }> {
  const out: Array<{ kind: 'block'; block: Block } | { kind: 'table'; rows: Block[] }> = [];
  for (const block of blocks) {
    const last = out[out.length - 1];
    if (block.type === 'table-row' && last?.kind === 'table') last.rows.push(block);
    else if (block.type === 'table-row') out.push({ kind: 'table', rows: [block] });
    else out.push({ kind: 'block', block });
  }
  return out;
}

export function renderText(blocks: Block[]): string {
  const lines: string[] = [];
  let prevType: Block['type'] | null = null;
  for (const block of blocks) {
    const tight = (block.type === 'list-item' || block.type === 'table-row') && prevType === block.type;
    if (lines.length > 0) lines.push(tight ? '\n' : '\n\n');
    lines.push(block.type === 'list-item' ? `• ${block.text}` : block.text);
    prevType = block.type;
  }
  return `${lines.join('')}\n`;
}

export function renderMarkdown(blocks: Block[]): string {
  const parts: string[] = [];
  for (const group of groupBlocks(blocks)) {
    if (group.kind === 'table') {
      const rows = group.rows.map((r) => r.text.split(' | ').map((c) => c.replace(/\|/g, '\\|')));
      const width = Math.max(...rows.map((r) => r.length));
      const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
      parts.push([line(rows[0]), `|${' --- |'.repeat(width)}`, ...rows.slice(1).map(line)].join('\n'));
      continue;
    }
    const b = group.block;
    switch (b.type) {
      case 'heading':
        parts.push(`${'#'.repeat(Math.min(6, b.level ?? 1))} ${b.text}`);
        break;
      case 'list-item':
        parts.push(`- ${b.text}`);
        break;
      case 'quote':
        parts.push(`> ${b.text}`);
        break;
      case 'code':
        parts.push(`\`\`\`\n${b.text}\n\`\`\``);
        break;
      default:
        parts.push(b.text);
    }
  }
  return `${parts.join('\n\n').replace(/^(- .*)\n\n(?=- )/gm, '$1\n')}\n`;
}

const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function renderHtml(blocks: Block[], title: string): string {
  const body: string[] = [];
  let listOpen = false;
  for (const group of groupBlocks(blocks)) {
    const isList = group.kind === 'block' && group.block.type === 'list-item';
    if (listOpen && !isList) {
      body.push('</ul>');
      listOpen = false;
    }
    if (group.kind === 'table') {
      const rows = group.rows.map((r) => r.text.split(' | '));
      body.push(
        `<table>${rows
          .map((cells, i) => `<tr>${cells.map((c) => (i === 0 ? `<th>${escapeHtml(c)}</th>` : `<td>${escapeHtml(c)}</td>`)).join('')}</tr>`)
          .join('')}</table>`,
      );
      continue;
    }
    const b = group.block;
    switch (b.type) {
      case 'heading': {
        const level = Math.min(6, b.level ?? 1);
        body.push(`<h${level}>${escapeHtml(b.text)}</h${level}>`);
        break;
      }
      case 'list-item':
        if (!listOpen) {
          body.push('<ul>');
          listOpen = true;
        }
        body.push(`<li>${escapeHtml(b.text)}</li>`);
        break;
      case 'quote':
        body.push(`<blockquote>${escapeHtml(b.text)}</blockquote>`);
        break;
      case 'code':
        body.push(`<pre>${escapeHtml(b.text)}</pre>`);
        break;
      default:
        body.push(`<p>${escapeHtml(b.text)}</p>`);
    }
  }
  if (listOpen) body.push('</ul>');
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>body{font-family:Inter,Arial,sans-serif;max-width:820px;margin:40px auto;padding:0 20px;color:#111827;line-height:1.6}h1,h2,h3{color:#0f172a}table{border-collapse:collapse;width:100%;margin:12px 0}td,th{border:1px solid #cbd5e1;padding:6px 8px;text-align:left}th{background:#f1f5f9}blockquote{border-left:3px solid #94a3b8;margin:0;padding-left:12px;color:#334155}</style>
</head>
<body>
${body.join('\n')}
</body>
</html>
`;
}

async function renderDocx(blocks: Block[], title: string): Promise<Buffer> {
  const children: (Paragraph | Table)[] = [];
  for (const group of groupBlocks(blocks)) {
    if (group.kind === 'table') {
      const rows = group.rows.map((r) => r.text.split(' | '));
      const width = Math.max(...rows.map((r) => r.length));
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: rows.map(
            (cells, ri) =>
              new TableRow({
                children: Array.from(
                  { length: width },
                  (_, ci) =>
                    new TableCell({
                      children: [new Paragraph({ children: [new TextRun({ text: cells[ci] ?? '', bold: ri === 0 })] })],
                      borders: {
                        top: { style: BorderStyle.SINGLE, size: 4, color: '999999' },
                        bottom: { style: BorderStyle.SINGLE, size: 4, color: '999999' },
                        left: { style: BorderStyle.SINGLE, size: 4, color: '999999' },
                        right: { style: BorderStyle.SINGLE, size: 4, color: '999999' },
                      },
                    }),
                ),
              }),
          ),
        }),
      );
      continue;
    }
    const b = group.block;
    switch (b.type) {
      case 'heading':
        children.push(new Paragraph({ text: b.text, heading: HEADINGS[Math.min(5, (b.level ?? 1) - 1)] }));
        break;
      case 'list-item':
        children.push(new Paragraph({ text: b.text, bullet: { level: 0 } }));
        break;
      case 'quote':
        children.push(new Paragraph({ children: [new TextRun({ text: b.text, italics: true })], indent: { left: 720 } }));
        break;
      case 'code':
        children.push(
          new Paragraph({
            children: b.text.split('\n').flatMap((line, i) => [...(i > 0 ? [new TextRun({ text: '', break: 1 })] : []), new TextRun({ text: line, font: 'Consolas' })]),
          }),
        );
        break;
      default:
        children.push(new Paragraph({ text: b.text, alignment: AlignmentType.LEFT, spacing: { after: 160 } }));
    }
  }
  const doc = new Document({ title, creator: 'DocuHero', description: 'Document révisé avec DocuHero', sections: [{ children }] });
  return Packer.toBuffer(doc);
}

function renderPdf(blocks: Block[], title: string, fontDir: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: 'A4', margins: { top: 64, bottom: 64, left: 64, right: 64 }, info: { Title: title, Creator: 'DocuHero' }, bufferPages: true });
    const chunks: Buffer[] = [];
    pdf.on('data', (c: Buffer) => chunks.push(c));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
    pdf.registerFont('Body', join(fontDir, 'DejaVuSans.ttf'));
    pdf.registerFont('Bold', join(fontDir, 'DejaVuSans-Bold.ttf'));
    const opts = { features: [] as never[], lineGap: 3 };
    for (const b of blocks) {
      switch (b.type) {
        case 'heading': {
          const size = [20, 16, 14, 13, 12, 12][Math.min(5, (b.level ?? 1) - 1)];
          pdf.moveDown(0.6).font('Bold').fontSize(size).fillColor('#111827').text(b.text, opts).moveDown(0.3);
          break;
        }
        case 'list-item':
          pdf.font('Body').fontSize(11).fillColor('#1f2937').text(`•  ${b.text}`, { ...opts, indent: 0, paragraphGap: 2 });
          break;
        case 'quote':
          pdf.font('Body').fontSize(11).fillColor('#374151').text(b.text, { ...opts, indent: 18 }).moveDown(0.4);
          break;
        case 'table-row':
          pdf.font('Body').fontSize(10).fillColor('#1f2937').text(b.text, { ...opts, paragraphGap: 1 });
          break;
        default:
          pdf.font('Body').fontSize(11).fillColor('#1f2937').text(b.text, { ...opts, align: 'left' }).moveDown(0.5);
      }
    }
    pdf.end();
  });
}

const squash = (text: string): string => text.normalize('NFC').replace(/[\s|]+/g, '');

function assertContainsInOrder(extracted: string, blocks: Block[], format: string): void {
  const haystack = squash(extracted);
  let cursor = 0;
  for (const block of blocks) {
    const needle = squash(block.text);
    if (!needle) continue;
    const idx = haystack.indexOf(needle, cursor);
    if (idx === -1) {
      throw new AppError('EXPORT_FAILED', `Validation de l'export ${format.toUpperCase()} échouée : le bloc ${block.id} est absent ou altéré.`);
    }
    cursor = idx + needle.length;
  }
}

async function pdfText(buffer: Buffer): Promise<string> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer), verbosity: 0 });
  const doc = await loadingTask.promise;
  try {
    let text = '';
    for (let p = 1; p <= doc.numPages; p++) {
      const content = await (await doc.getPage(p)).getTextContent();
      text += content.items.map((i) => ('str' in i ? i.str : '')).join('');
    }
    return text;
  } finally {
    await loadingTask.destroy();
  }
}

export async function validateExport(format: ExportFormat, buffer: Buffer, blocks: Block[]): Promise<void> {
  if (buffer.length === 0) throw new AppError('EXPORT_FAILED', 'Le fichier exporté est vide.');
  switch (format) {
    case 'txt':
    case 'md':
      assertContainsInOrder(buffer.toString('utf8'), blocks, format);
      break;
    case 'html': {
      const text = buffer
        .toString('utf8')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<title[\s\S]*?<\/title>/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&amp;/g, '&');
      assertContainsInOrder(text, blocks, format);
      break;
    }
    case 'docx': {
      const { value } = await mammoth.extractRawText({ buffer });
      assertContainsInOrder(value, blocks, format);
      break;
    }
    case 'pdf':
      if (buffer.subarray(0, 5).toString() !== '%PDF-') throw new AppError('EXPORT_FAILED', 'Le PDF généré est invalide.');
      assertContainsInOrder(await pdfText(buffer), blocks, format);
      break;
    case 'json': {
      const parsed = JSON.parse(buffer.toString('utf8')) as { finalDocument?: { blocks?: Block[] } };
      const exported = parsed.finalDocument?.blocks ?? [];
      if (exported.length !== blocks.length || exported.some((b, i) => b.text !== blocks[i].text)) {
        throw new AppError('EXPORT_FAILED', "Validation de l'export JSON échouée.");
      }
      break;
    }
  }
}

export async function exportBlocks(blocks: Block[], format: RichFormat, title: string, baseName: string, fontDir: string): Promise<ExportResult> {
  if (blocks.length === 0) throw new AppError('EXPORT_FAILED', 'Rien à exporter : le contenu est vide.');
  let buffer: Buffer;
  try {
    switch (format) {
      case 'txt':
        buffer = Buffer.from(renderText(blocks), 'utf8');
        break;
      case 'md':
        buffer = Buffer.from(renderMarkdown(blocks), 'utf8');
        break;
      case 'html':
        buffer = Buffer.from(renderHtml(blocks, title), 'utf8');
        break;
      case 'docx':
        buffer = await renderDocx(blocks, title);
        break;
      case 'pdf':
        buffer = await renderPdf(blocks, title, fontDir);
        break;
    }
  } catch (error) {
    throw new AppError('EXPORT_FAILED', `La génération du fichier ${format.toUpperCase()} a échoué : ${errorMessage(error)}`);
  }
  await validateExport(format, buffer, blocks);
  return { buffer, mime: MIME[format], filename: `${baseName}.${format}` };
}

async function exportPreservedDocx(doc: DocumentRecord, state: AnalysisState, original: Buffer, blocks: Block[], base: string): Promise<DocumentExportResult | string> {
  if (state.working) return 'la structure du document a été réorganisée';
  const finalText = new Map<string, string | null>(doc.blocks.map((b) => [b.id, null]));
  for (const block of blocks) finalText.set(block.id, block.text);
  let patched;
  try {
    patched = await patchDocx(original, doc.blocks, finalText);
  } catch (error) {
    return `le fichier d'origine n'a pas pu être relu (${errorMessage(error)})`;
  }
  if (patched.unmatchedBlocks.length > 0) return `${patched.unmatchedBlocks.length} paragraphe(s) modifié(s) n'ont pas pu être localisés dans le fichier d'origine`;
  const { value } = await mammoth.extractRawText({ buffer: patched.buffer });
  const haystack = squash(value);
  const changed = blocks.filter((b) => doc.blocks.find((o) => o.id === b.id)?.text !== b.text);
  for (const block of changed) {
    for (const cell of block.type === 'table-row' ? block.text.split(' | ') : [block.text]) {
      if (squash(cell) && !haystack.includes(squash(cell))) throw new AppError('EXPORT_FAILED', `Validation de l'export DOCX échouée : le paragraphe ${block.id} est absent ou altéré.`);
    }
  }
  return { buffer: patched.buffer, mime: MIME.docx, filename: `${base}.docx`, mode: 'preserved' };
}

export async function exportDocument(
  doc: DocumentRecord,
  state: AnalysisState,
  format: ExportFormat,
  fontDir: string,
  options: { mode?: ExportMode; original?: Buffer } = {},
): Promise<DocumentExportResult> {
  const blocks = buildBlocks(doc, state, 'final');
  if (blocks.length === 0) throw new AppError('EXPORT_FAILED', 'Le document final est vide : rien à exporter.');
  const base = exportBaseName(doc.filename);
  const title = doc.metadata.title ?? base;
  const mode = options.mode ?? 'auto';

  if (format === 'docx' && doc.ext === 'docx' && options.original && (mode === 'auto' || mode === 'preserved')) {
    const preserved = await exportPreservedDocx(doc, state, options.original, blocks, base);
    if (typeof preserved !== 'string') return preserved;
    if (mode === 'preserved') throw new AppError('EXPORT_FAILED', `Export avec mise en forme d'origine impossible : ${preserved}. Utilisez l'export reconstruit.`);
  } else if (mode === 'preserved') {
    throw new AppError('BAD_REQUEST', "La préservation de la mise en forme d'origine n'est possible que pour un document DOCX exporté en DOCX.");
  }

  if (mode === 'annotated') {
    if (format !== 'pdf' || doc.ext !== 'pdf' || !options.original) throw new AppError('BAD_REQUEST', "L'export annoté n'est possible que pour un document PDF exporté en PDF.");
    const buffer = await annotatePdf(options.original, doc, state);
    return { buffer, mime: MIME.pdf, filename: `${base}_annote.pdf`, mode: 'annotated' };
  }

  if (format !== 'json') return { ...(await exportBlocks(blocks, format, title, base, fontDir)), mode: 'reconstructed' };
  let buffer: Buffer;
  try {
    buffer = Buffer.from(
      JSON.stringify(
        {
          document: { id: doc.id, filename: doc.filename, workspace: doc.workspace, pageCount: doc.pageCount, uploadedAt: doc.uploadedAt, sha256: doc.sha256 },
          exportedAt: new Date().toISOString(),
          review: reviewCounts(state),
          finalDocument: { blocks: blocks.map(({ id, type, level, page, section, text }) => ({ id, type, level, page, section, text })) },
          changes: state.changes,
          archivedChanges: state.archivedChanges,
          passageEdits: state.targetedEdits,
          manualBlockEdits: state.blockOverrides,
          consistencyIssues: state.issues,
          structuredData: state.structure,
          summary: state.summary,
        },
        null,
        2,
      ),
      'utf8',
    );
  } catch (error) {
    throw new AppError('EXPORT_FAILED', `La génération du fichier JSON a échoué : ${errorMessage(error)}`);
  }
  await validateExport('json', buffer, blocks);
  return { buffer, mime: MIME.json, filename: `${base}.json`, mode: 'generated' };
}

const csvCell = (value: string | null | undefined): string => {
  const text = (value ?? '').replace(/\r?\n/g, ' ');
  const safe = /^(?:[=+@\t]|-(?!\d))/.test(text) ? `'${text}` : text;
  return /[",;\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function exportStructured(data: StructuredData, filename: string, format: 'json' | 'csv', target?: string): ExportResult {
  const base = exportBaseName(filename).replace(/_revise$/, '_structure');
  if (format === 'json') {
    return { buffer: Buffer.from(JSON.stringify(data, null, 2), 'utf8'), mime: MIME.json, filename: `${base}.json` };
  }
  let rows: string[][];
  let suffix: string;
  if (target === 'fields') {
    rows = [['champ', 'valeur', 'statut', 'source'], ...data.fields.map((f) => [f.name, f.value ?? '', f.status, f.sourceText ?? ''])];
    suffix = 'champs';
  } else if (target && target !== 'entities') {
    const table = data.tables.find((t) => t.id === target);
    if (!table) throw new AppError('NOT_FOUND', 'Tableau introuvable.');
    rows = [table.columns, ...table.rows];
    suffix = 'tableau';
  } else {
    rows = [['type', 'valeur', 'normalise', 'incertain', 'source'], ...data.entities.map((e) => [e.type, e.value, e.normalized ?? '', e.uncertain ? 'oui' : 'non', e.sourceText])];
    suffix = 'entites';
  }
  const csv = `﻿${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
  return { buffer: Buffer.from(csv, 'utf8'), mime: 'text/csv; charset=utf-8', filename: `${base}_${suffix}.csv` };
}
