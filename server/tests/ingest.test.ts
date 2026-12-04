import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError } from '../src/errors.js';
import { sanitizeFilename } from '../src/ingest/validate.js';
import { blankPdf, proposalDocx, proposalMarkdown, proposalPdf, proposalText, scannedPdf } from './helpers/fixtures.js';
import { createHarness, SESSION_A, type Harness } from './helpers/harness.js';
import { ScriptedLLM } from './helpers/scriptedLlm.js';

let h: Harness;
beforeAll(async () => {
  h = await createHarness(new ScriptedLLM());
});
afterAll(async () => h.cleanup());

async function expectAppError(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toBeInstanceOf(AppError);
  await expect(promise).rejects.toMatchObject({ code });
}

describe('document processing — valid uploads', () => {
  it('extracts a TXT file with headings, paragraphs, list items and sections', async () => {
    const doc = await h.ingest(SESSION_A, 'proposition.txt', proposalText());
    expect(doc.ext).toBe('txt');
    expect(doc.headings.map((x) => [x.level, x.text])).toEqual([
      [1, 'Proposition de mission — Plateforme IA souveraine'],
      [2, '1. CONTEXTE'],
      [2, '2. LIVRABLES'],
      [2, '3. CALENDRIER ET BUDGET'],
    ]);
    const list = doc.blocks.filter((b) => b.type === 'list-item');
    expect(list.map((b) => b.text)).toEqual(['Audit de sécurité prévu le 24 mars 2026', 'Formation des équipes opérationnelles', 'Rapport final de mise en production']);
    const livrable = doc.blocks.find((b) => b.text.startsWith('Les livrable serons'));
    expect(livrable?.section).toBe('2. LIVRABLES');
    expect(doc.metadata.wordCount).toBeGreaterThan(60);
    expect(doc.blocks.every((b, i) => b.id === `b${i}`)).toBe(true);
  });

  it('extracts Markdown structure', async () => {
    const doc = await h.ingest(SESSION_A, 'proposition.md', proposalMarkdown());
    expect(doc.headings[0]).toMatchObject({ level: 1, text: 'Proposition de mission — Plateforme IA souveraine' });
    expect(doc.headings.filter((x) => x.level === 2)).toHaveLength(3);
  });

  it('extracts a DOCX file with heading levels, bullets and core properties', async () => {
    const doc = await h.ingest(SESSION_A, 'proposition.docx', await proposalDocx());
    expect(doc.ext).toBe('docx');
    expect(doc.headings.map((x) => x.level)).toEqual([1, 2, 2, 2]);
    expect(doc.blocks.filter((b) => b.type === 'list-item')).toHaveLength(3);
    expect(doc.metadata.title).toBe('Proposition');
    expect(doc.blocks.some((b) => b.text.includes("3,8 millions d'euros"))).toBe(true);
  });

  it('extracts a PDF with page numbers, font-size headings and bullets', async () => {
    const doc = await h.ingest(SESSION_A, 'proposition.pdf', await proposalPdf());
    expect(doc.pageCount).toBe(2);
    expect(doc.metadata.ocrUsed).toBe(false);
    expect(doc.headings.map((x) => x.text)).toContain('2. Livrables');
    const budget = doc.blocks.find((b) => b.text.includes('3,8 millions'));
    expect(budget?.page).toBe(2);
    expect(doc.blocks.find((b) => b.text.includes('4,2 millions'))?.page).toBe(1);
    expect(doc.blocks.filter((b) => b.type === 'list-item').length).toBe(3);
  });

  it('runs OCR on a scanned (image-only) PDF', async () => {
    const pdf = await scannedPdf(['Facture numero 2026-118', 'Montant total 1250 euros', 'Echeance le 15 mai 2026']);
    const doc = await h.ingest(SESSION_A, 'scan.pdf', pdf);
    expect(doc.metadata.ocrUsed).toBe(true);
    expect(doc.metadata.ocrPages).toEqual([1]);
    const text = doc.blocks.map((b) => b.text).join(' ');
    expect(text).toMatch(/Facture/);
    expect(text).toMatch(/1250/);
  });

  it('keeps the original upload byte-for-byte and read-only', async () => {
    const original = await proposalDocx();
    const doc = await h.ingest(SESSION_A, 'immuable.docx', original);
    const stored = await h.store.readOriginal(SESSION_A, doc.id);
    expect(Buffer.compare(stored, original)).toBe(0);
    const file = join(h.dataDir, 'sessions', SESSION_A, 'documents', doc.id, 'original.bin');
    expect((await stat(file)).mode & 0o222).toBe(0);
    expect((await readFile(file)).length).toBe(original.length);
  });
});

describe('document processing — invalid uploads', () => {
  it('rejects unsupported extensions', async () => {
    await expectAppError(h.ingest(SESSION_A, 'malware.exe', Buffer.from('MZ\x90\x00')), 'UNSUPPORTED_FORMAT');
  });

  it('rejects a binary disguised as PDF (corrupted / wrong signature)', async () => {
    await expectAppError(h.ingest(SESSION_A, 'fake.pdf', Buffer.from('this is not a pdf at all')), 'CORRUPTED_DOCUMENT');
  });

  it('rejects an extension that does not match the real content', async () => {
    await expectAppError(h.ingest(SESSION_A, 'report.docx', await proposalPdf()), 'INVALID_UPLOAD');
  });

  it('rejects a truncated (corrupted) PDF', async () => {
    const pdf = await proposalPdf();
    await expectAppError(h.ingest(SESSION_A, 'broken.pdf', pdf.subarray(0, 400)), 'CORRUPTED_DOCUMENT');
  });

  it('rejects binary content in a .txt file', async () => {
    await expectAppError(h.ingest(SESSION_A, 'data.txt', Buffer.from([0x48, 0x00, 0x49, 0x00])), 'CORRUPTED_DOCUMENT');
  });

  it('rejects files above the size limit', async () => {
    const small = await createHarness(new ScriptedLLM(), undefined, {});
    small.config.limits.maxFileBytes = 1024;
    await expectAppError(small.ingest(SESSION_A, 'big.txt', 'a'.repeat(2048)), 'FILE_TOO_LARGE');
    await small.cleanup();
  });
});

describe('document processing — empty documents', () => {
  it('rejects a zero-byte file', async () => {
    await expectAppError(h.ingest(SESSION_A, 'empty.txt', ''), 'EMPTY_DOCUMENT');
  });

  it('rejects a whitespace-only text file', async () => {
    await expectAppError(h.ingest(SESSION_A, 'blank.txt', '   \n\n \t \n'), 'EMPTY_DOCUMENT');
  });

  it('rejects a blank PDF even after OCR', async () => {
    await expect(h.ingest(SESSION_A, 'blank.pdf', await blankPdf())).rejects.toMatchObject({ code: expect.stringMatching(/EMPTY_DOCUMENT|OCR_FAILED/) });
  });
});

describe('filename safety', () => {
  it('strips directories, traversal sequences and control characters', () => {
    expect(sanitizeFilename('../../etc/passwd.txt')).toBe('passwd.txt');
    expect(sanitizeFilename('..\\..\\windows\\evil.docx')).toBe('evil.docx');
    expect(sanitizeFilename('a\u0000b<c>.pdf')).toBe('ab_c_.pdf');
    expect(sanitizeFilename('')).toBe('document');
  });
});
