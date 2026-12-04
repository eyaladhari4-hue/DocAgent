import mammoth from 'mammoth';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportDocument, exportStructured, renderMarkdown } from '../src/export/exporter.js';
import {
  applyChangesToText,
  buildBlocks,
  bulkDecide,
  computeComparison,
  decideChange,
  reviewCounts,
  setBlockOverride,
} from '../src/review/changes.js';
import { emptyAnalysis } from '../src/store/store.js';
import type { AnalysisState, Change, DocumentRecord } from '../src/types.js';
import { FONT_DIR, proposalDocx } from './helpers/fixtures.js';
import { createHarness, SESSION_A, type Harness } from './helpers/harness.js';
import { ScriptedLLM } from './helpers/scriptedLlm.js';

let h: Harness;
let doc: DocumentRecord;

beforeAll(async () => {
  h = await createHarness(new ScriptedLLM());
  doc = await h.ingest(SESSION_A, 'proposition.docx', await proposalDocx());
});
afterAll(async () => h.cleanup());

function change(blockId: string, original: string, proposed: string, id: string): Change {
  const block = doc.blocks.find((b) => b.id === blockId);
  if (!block) throw new Error(blockId);
  const start = block.text.indexOf(original);
  if (start < 0) throw new Error(original);
  return { id, source: 'correction', blockId, start, end: start + original.length, original, proposed, category: 'grammar', explanation: '', confidence: 0.9, status: 'pending', createdAt: '' };
}

function freshState(): { state: AnalysisState; ids: Record<string, string> } {
  const livrable = doc.blocks.find((b) => b.text.startsWith('Les livrable'))!;
  const contexte = doc.blocks.find((b) => b.text.includes('Nordwind'))!;
  const state = emptyAnalysis(doc.id);
  state.changes = [
    change(livrable.id, 'Les livrable serons envoyer', 'Les livrables seront transmis', 'chg_aaa1'),
    change(livrable.id, 'planning validé', 'calendrier validé', 'chg_aaa2'),
    change(contexte.id, 'souhaite déployer', 'prévoit de déployer', 'chg_aaa3'),
    change(contexte.id, '4,2', '4,20', 'chg_aaa4'),
  ];
  return { state, ids: { livrable: livrable.id, contexte: contexte.id } };
}

const textOf = (state: AnalysisState, id: string) => buildBlocks(doc, state, 'final').find((b) => b.id === id)?.text;

describe('change review', () => {
  it('accepting a change puts it in the final document', () => {
    const { state, ids } = freshState();
    decideChange(state, 'chg_aaa1', 'accept');
    expect(textOf(state, ids.livrable)).toBe('Les livrables seront transmis au client avant le 30 avril 2026, conformément au planning validé.');
  });

  it('rejecting a change keeps the original content', () => {
    const { state, ids } = freshState();
    decideChange(state, 'chg_aaa1', 'reject');
    expect(textOf(state, ids.livrable)).toBe(doc.blocks.find((b) => b.id === ids.livrable)?.text);
    expect(state.changes[0].status).toBe('rejected');
  });

  it('editing a change makes the user text the accepted version', () => {
    const { state, ids } = freshState();
    decideChange(state, 'chg_aaa1', 'edit', 'Les livrables seront remis');
    expect(state.changes[0]).toMatchObject({ status: 'manually_edited', editedText: 'Les livrables seront remis' });
    expect(textOf(state, ids.livrable)).toMatch(/^Les livrables seront remis au client/);
    decideChange(state, 'chg_aaa1', 'reject');
    expect(state.changes[0].editedText).toBeUndefined();
  });

  it('handles several accepted/rejected/edited changes in the same block and preserves untouched content', () => {
    const { state, ids } = freshState();
    decideChange(state, 'chg_aaa1', 'accept');
    decideChange(state, 'chg_aaa2', 'reject');
    decideChange(state, 'chg_aaa3', 'edit', 'compte déployer');
    expect(textOf(state, ids.livrable)).toBe('Les livrables seront transmis au client avant le 30 avril 2026, conformément au planning validé.');
    expect(textOf(state, ids.contexte)).toMatch(/^La société Nordwind SAS compte déployer une infrastructure.*4,2 millions/);
    const untouched = doc.blocks.filter((b) => b.id !== ids.livrable && b.id !== ids.contexte);
    const final = buildBlocks(doc, state, 'final');
    for (const block of untouched) expect(final.find((b) => b.id === block.id)?.text).toBe(block.text);
    expect(final).toHaveLength(doc.blocks.length);
    expect(reviewCounts(state)).toEqual({ total: 4, pending: 1, accepted: 1, rejected: 1, manually_edited: 1 });
  });

  it('accept all / reject all settle only pending changes', () => {
    const { state } = freshState();
    decideChange(state, 'chg_aaa2', 'reject');
    decideChange(state, 'chg_aaa3', 'edit', 'compte déployer');
    expect(bulkDecide(state, 'accept_all')).toBe(2);
    expect(state.changes.map((c) => c.status)).toEqual(['accepted', 'rejected', 'manually_edited', 'accepted']);
    bulkDecide(state, 'reset_all');
    expect(bulkDecide(state, 'reject_all')).toBe(4);
  });

  it('proposed view applies pending changes, final view does not', () => {
    const { state, ids } = freshState();
    const proposed = buildBlocks(doc, state, 'proposed').find((b) => b.id === ids.livrable)?.text;
    expect(proposed).toBe('Les livrables seront transmis au client avant le 30 avril 2026, conformément au calendrier validé.');
    expect(textOf(state, ids.livrable)).toBe(doc.blocks.find((b) => b.id === ids.livrable)?.text);
  });

  it('free edits of the final document override decisions and appear as manual edits', () => {
    const { state, ids } = freshState();
    decideChange(state, 'chg_aaa1', 'accept');
    setBlockOverride(doc, state, ids.livrable, 'Texte entièrement réécrit par l’utilisateur.');
    expect(textOf(state, ids.livrable)).toBe('Texte entièrement réécrit par l’utilisateur.');
    const comparison = computeComparison(doc, state);
    expect(comparison.manualEdits).toHaveLength(1);
    expect(comparison.blocks.find((b) => b.blockId === ids.livrable)?.overridden).toBe(true);
    setBlockOverride(doc, state, ids.livrable, '');
    expect(buildBlocks(doc, state, 'final')).toHaveLength(doc.blocks.length - 1);
    expect(doc.blocks.find((b) => b.id === ids.livrable)?.text).toMatch(/^Les livrable serons/);
  });

  it('diff segments identify every modification, down to a single character', () => {
    const { state, ids } = freshState();
    decideChange(state, 'chg_aaa4', 'accept');
    const block = computeComparison(doc, state).blocks.find((b) => b.blockId === ids.contexte)!;
    const inserted = block.finalDiff.filter((s) => s.op === 'insert').map((s) => s.text);
    const deleted = block.finalDiff.filter((s) => s.op === 'delete').map((s) => s.text);
    expect(deleted).toEqual(['2']);
    expect(inserted).toEqual(['20']);
    expect(block.finalDiff.map((s) => (s.op === 'insert' ? '' : s.text)).join('')).toBe(block.original);
  });

  it('detects overlapping or stale anchors instead of corrupting the text', () => {
    const { state, ids } = freshState();
    const bad = { ...state.changes[0], id: 'chg_bad', start: 2, end: 8, original: 'nope' };
    expect(() => applyChangesToText(doc.blocks.find((b) => b.id === ids.livrable)!.text, [state.changes[0], bad], 'final')).toThrow(/chevauchent|ancre/);
  });
});

describe('export', () => {
  function decided(): AnalysisState {
    const { state } = freshState();
    decideChange(state, 'chg_aaa1', 'accept');
    decideChange(state, 'chg_aaa2', 'reject');
    decideChange(state, 'chg_aaa3', 'edit', 'compte déployer');
    return state;
  }

  it('generates a DOCX reflecting accepted, rejected and edited changes', async () => {
    const out = await exportDocument(doc, decided(), 'docx', FONT_DIR);
    expect(out.filename).toBe('proposition_revise.docx');
    const { value } = await mammoth.extractRawText({ buffer: out.buffer });
    expect(value).toContain('Les livrables seront transmis au client');
    expect(value).toContain('conformément au planning validé');
    expect(value).toContain('Nordwind SAS compte déployer');
    expect(value).not.toContain('Les livrable serons');
    expect(value).toContain('Formation des équipes opérationnelles');
    const html = (await mammoth.convertToHtml({ buffer: out.buffer })).value;
    expect(html).toMatch(/<h1>Proposition de mission/);
    expect(html).toMatch(/<li>Audit de sécurité/);
  });

  it('generates a valid PDF with the reviewed text (accents preserved)', async () => {
    const out = await exportDocument(doc, decided(), 'pdf', FONT_DIR);
    expect(out.buffer.subarray(0, 5).toString()).toBe('%PDF-');
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = pdfjs.getDocument({ data: new Uint8Array(out.buffer), verbosity: 0 });
    const pdf = await task.promise;
    let text = '';
    for (let p = 1; p <= pdf.numPages; p++) text += (await (await pdf.getPage(p)).getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ');
    await task.destroy();
    expect(text.replace(/\s+/g, ' ')).toContain('Les livrables seront transmis');
    expect(text).toContain('sécurité');
    expect(text).not.toContain('livrable serons');
  });

  it('generates TXT and Markdown from the actual reviewed state', async () => {
    const state = decided();
    const txt = (await exportDocument(doc, state, 'txt', FONT_DIR)).buffer.toString('utf8');
    expect(txt).toContain('Les livrables seront transmis au client');
    expect(txt).toContain('• Audit de sécurité prévu le 24 mars 2026\n• Formation');
    const md = (await exportDocument(doc, state, 'md', FONT_DIR)).buffer.toString('utf8');
    expect(md).toMatch(/^# Proposition de mission/);
    expect(md).toContain('## 2. Livrables');
    expect(md).toContain('- Audit de sécurité prévu le 24 mars 2026\n- Formation');
  });

  it('exports JSON with the final document, every change status and no duplication', async () => {
    const out = await exportDocument(doc, decided(), 'json', FONT_DIR);
    const json = JSON.parse(out.buffer.toString('utf8'));
    expect(json.review).toEqual({ total: 4, pending: 1, accepted: 1, rejected: 1, manually_edited: 1 });
    expect(json.finalDocument.blocks).toHaveLength(doc.blocks.length);
    expect(json.finalDocument.blocks.map((b: { id: string }) => b.id)).toEqual(doc.blocks.map((b) => b.id));
    expect(json.changes.find((c: Change) => c.id === 'chg_aaa3').editedText).toBe('compte déployer');
  });

  it('exports structured data as JSON and formula-safe CSV', () => {
    const data = {
      documentType: 'facture',
      entities: [{ id: 'ent_1', type: 'amount' as const, value: '=HYPERLINK("x")', sourceText: 'x', blockId: 'b0', uncertain: false }],
      fields: [{ id: 'fld_1', name: 'Total', value: '-120,50', status: 'found' as const }],
      tables: [{ id: 'tbl_1', title: 'Lignes', columns: ['Article', 'Prix'], rows: [['Licence', '1 200 €']], sourceBlockIds: ['b0'] }],
      lists: [],
      editedByUser: false,
      updatedAt: '',
    };
    expect(JSON.parse(exportStructured(data, 'f.pdf', 'json').buffer.toString()).documentType).toBe('facture');
    const csv = exportStructured(data, 'f.pdf', 'csv', 'entities').buffer.toString();
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(exportStructured(data, 'f.pdf', 'csv', 'fields').buffer.toString()).toContain('Total,"-120,50"');
    expect(exportStructured(data, 'f.pdf', 'csv', 'tbl_1').buffer.toString()).toContain('Licence,1 200 €');
  });

  it('markdown keeps consecutive list items in one list', () => {
    const md = renderMarkdown([
      { id: 'b0', index: 0, type: 'list-item', text: 'a' },
      { id: 'b1', index: 1, type: 'list-item', text: 'b' },
      { id: 'b2', index: 2, type: 'paragraph', text: 'c' },
    ]);
    expect(md).toBe('- a\n- b\n\nc\n');
  });
});
