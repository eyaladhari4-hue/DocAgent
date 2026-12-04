import { PDFArray, PDFDocument, PDFHexString, PDFName, PDFNumber } from 'pdf-lib';
import { AppError, errorMessage } from '../errors.js';
import { buildBlocks } from '../review/changes.js';
import type { AnalysisState, DocumentRecord } from '../types.js';

export interface PdfNote {
  page: number;
  title: string;
  text: string;
}

export function collectPdfNotes(doc: DocumentRecord, state: AnalysisState): PdfNote[] {
  const pageOf = new Map(doc.blocks.map((b) => [b.id, b.page ?? 1]));
  const notes: PdfNote[] = [];
  for (const change of state.changes) {
    if (change.status !== 'accepted' && change.status !== 'manually_edited') continue;
    const replacement = change.status === 'manually_edited' ? (change.editedText ?? change.proposed) : change.proposed;
    notes.push({ page: change.page ?? pageOf.get(change.blockId) ?? 1, title: 'DocuHero · correction validée', text: `« ${change.original} » → « ${replacement} »${change.explanation ? `\n${change.explanation}` : ''}` });
  }
  const final = new Map(buildBlocks(doc, state, 'final').map((b) => [b.id, b.text]));
  for (const [blockId, text] of Object.entries(state.blockOverrides)) {
    const original = doc.blocks.find((b) => b.id === blockId);
    if (!original) continue;
    notes.push({ page: pageOf.get(blockId) ?? 1, title: 'DocuHero · paragraphe réécrit', text: `Avant : ${original.text}\nAprès : ${final.get(blockId) ?? text}` });
  }
  for (const issue of state.issues) {
    if (issue.status === 'dismissed') continue;
    notes.push({
      page: issue.location.page ?? pageOf.get(issue.location.blockId) ?? 1,
      title: `DocuHero · cohérence (${issue.certainty === 'confirmed' ? 'incohérence confirmée' : 'vérification humaine requise'})`,
      text: `${issue.description}\n« ${issue.originalText} »${issue.resolution ? `\nRésolution : ${issue.resolution}` : ''}`,
    });
  }
  return notes;
}

export async function annotatePdf(original: Buffer, doc: DocumentRecord, state: AnalysisState): Promise<Buffer> {
  if (state.working) throw new AppError('BAD_REQUEST', "La structure du document a été réorganisée : l'annotation du PDF d'origine n'est plus possible, utilisez l'export reconstruit.");
  const notes = collectPdfNotes(doc, state);
  if (notes.length === 0) throw new AppError('BAD_REQUEST', "Aucune modification validée ni incohérence à annoter : téléchargez simplement l'original.");
  let pdf: PDFDocument;
  try {
    pdf = await PDFDocument.load(original, { updateMetadata: false });
  } catch (error) {
    throw new AppError('EXPORT_FAILED', `Le PDF d'origine n'a pas pu être relu : ${errorMessage(error)}`);
  }
  const pages = pdf.getPages();
  const perPage = new Map<number, number>();
  for (const note of notes) {
    const index = Math.min(Math.max(1, note.page), pages.length) - 1;
    const page = pages[index];
    const { width, height } = page.getSize();
    const slot = perPage.get(index) ?? 0;
    perPage.set(index, slot + 1);
    const y = Math.max(24, height - 48 - slot * 28);
    const x = Math.max(4, width - 30);
    const annotation = pdf.context.obj({
      Type: 'Annot',
      Subtype: 'Text',
      Rect: [x, y, x + 20, y + 20],
      Contents: PDFHexString.fromText(note.text.slice(0, 4000)),
      T: PDFHexString.fromText(note.title),
      Name: 'Comment',
      C: [0, 0.9, 1],
      F: 4,
      Open: false,
    });
    const ref = pdf.context.register(annotation);
    const existing = page.node.lookup(PDFName.of('Annots'));
    if (existing instanceof PDFArray) existing.push(ref);
    else page.node.set(PDFName.of('Annots'), pdf.context.obj([ref]));
  }
  pdf.setProducer('DocuHero');
  const bytes = await pdf.save();
  const check = await PDFDocument.load(bytes);
  const count = check.getPages().reduce((n, p) => {
    const annots = p.node.lookup(PDFName.of('Annots'));
    return n + (annots instanceof PDFArray ? annots.size() : 0);
  }, 0);
  if (count < notes.length || PDFNumber.of(check.getPageCount()).asNumber() !== pages.length) throw new AppError('EXPORT_FAILED', "Validation de l'export PDF annoté échouée.");
  return Buffer.from(bytes);
}
