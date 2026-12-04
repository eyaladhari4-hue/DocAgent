import mammoth from 'mammoth';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { waitForJob } from '../src/intelligence/documentIntelligenceService.js';
import { waitForReport } from '../src/intelligence/reportJobs.js';
import { buildProposal } from '../src/intelligence/tasks/restructure.js';
import { compareBlocks } from '../src/review/compare.js';
import type { Block } from '../src/types.js';
import JSZip from 'jszip';
import { PDFArray, PDFDocument, PDFName } from 'pdf-lib';
import { patchParagraphXml } from '../src/export/docxPreserve.js';
import { HANDBOOK, proposalDocx, proposalPdf, proposalText } from './helpers/fixtures.js';
import { createHarness, SESSION_B, type Harness } from './helpers/harness.js';
import { fullAnalysisLLM, lastUser, promptBlocks } from './helpers/scriptedLlm.js';

const blocks = (texts: string[], prefix = 'b'): Block[] => texts.map((text, i) => ({ id: `${prefix}${i}`, index: i, type: 'paragraph', text }));

const binary = (res: NodeJS.ReadableStream, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

let h: Harness;
beforeAll(async () => {
  const llm = fullAnalysisLLM()
    .on('comprehension', (m) => {
      const bs = promptBlocks(lastUser(m));
      const budget = bs.find((b) => b.text.includes('4,2 millions')) ?? bs[0];
      const livrable = bs.find((b) => b.text.includes('Les livrable')) ?? bs[0];
      return JSON.stringify({
        documentType: 'proposition commerciale',
        summary: 'Proposition de mission IA souveraine.',
        errors: { count: 3, examples: [{ blockId: livrable.id, excerpt: 'Les livrable', detail: 'Accord du pluriel', suggestion: 'Les livrables' }, { blockId: 'b0', excerpt: 'texte absent', detail: 'inventé', suggestion: '' }] },
        structure: { count: 1, suggestions: [{ blockId: '', excerpt: '', detail: 'Ajouter une conclusion.' }] },
        coherence: { count: 1, issues: [{ blockId: budget.id, excerpt: "4,2 millions d'euros", detail: 'Le budget diffère plus loin (3,8 millions).' }] },
      });
    })
    .on('restructure', (m) => {
      const bs = promptBlocks(lastUser(m)).filter((b) => !/^(\d\.|PROPOSITION)/.test(b.text) && b.text !== b.text.toUpperCase());
      const ids = bs.map((b) => b.id);
      return JSON.stringify({
        sections: [
          { title: 'Budget et calendrier', level: 1, blockIds: ids.slice(-2) },
          { title: 'Contexte et livrables', level: 1, blockIds: ids.slice(0, -2) },
        ],
        merges: [],
        splits: [],
        rationale: 'Les informations financières passent en tête.',
      });
    })
    .on('targeted-edit', (m) => {
      const prompt = lastUser(m);
      if (/invente/.test(prompt)) return JSON.stringify({ rewritten: 'Le budget est de 12 millions.', explanation: 'x' });
      return JSON.stringify({ rewritten: 'Les livrables seront remis au client avant le 30 avril 2026.', explanation: 'Phrase simplifiée.' });
    })
    .on('report-section', (m) => {
      const ref = /\[(D1:b\d+)\][^\n]*4,2 millions/.exec(lastUser(m))?.[1] ?? 'D1:b2';
      return JSON.stringify({ paragraphs: [{ text: "Le budget total du projet s'élève à 4,2 millions d'euros.", sources: [ref] }] });
    })
    .on('voice-command', (m) => (/rapports/.test(lastUser(m)) ? JSON.stringify({ action: 'navigate', section: 'reports', direction: null }) : JSON.stringify({ action: 'none' })))
    .on('report', (m) => {
      const prompt = lastUser(m);
      const ref = /\[(D1:b\d+)\][^\n]*4,2 millions/.exec(prompt)?.[1] ?? 'D1:b2';
      const leave = /\[(D2:b\d+)\][^\n]*25 days/.exec(prompt)?.[1] ?? 'D2:b1';
      return JSON.stringify({
        title: 'Rapport de synthèse',
        executiveSummary: { text: "Le projet Nordwind dispose d'un budget de 4,2 millions d'euros.", sources: [ref] },
        sections: [
          { title: 'Budget', paragraphs: [{ text: "Budget annoncé : 4,2 millions d'euros.", sources: [ref] }, { text: 'Rentabilité de 300 % garantie.', sources: [] }], table: { title: 'Montants', columns: ['Poste', 'Montant'], rows: [['Budget total', "4,2 millions d'euros"]] } },
          { title: 'Ressources humaines', paragraphs: [{ text: 'Les employés disposent de 25 jours de congés.', sources: [leave] }], table: null },
        ],
        context: [{ text: 'Proposition de mission pour Nordwind SAS.', sources: [ref] }],
        findings: [{ text: 'Le budget diffère entre deux sections (4,2 et 3,8 millions).', sources: [ref] }],
        extractedInformation: [{ text: "Budget : 4,2 millions d'euros.", sources: [ref] }],
        inconsistencies: [{ text: 'Deux montants de budget coexistent.', sources: [ref] }],
        pointsToVerify: [{ text: 'Confirmer le montant définitif.', sources: [] }],
        conclusion: { text: 'Le projet doit clarifier son budget.', sources: [ref] },
        recommendations: [{ text: 'Harmoniser le montant du budget.', sources: [ref] }],
      });
    });
  h = await createHarness(llm);
});
afterAll(async () => h.cleanup());

describe('direct text input and HTML import', () => {
  it('creates a document from typed text', async () => {
    const client = h.client();
    const res = await client.post('/api/documents/text').send({ workspace: 'intelligence',  title: 'Note de réunion', text: 'Compte rendu\n\nLa réunion du 3 mars a validé le budget.', format: 'txt' }).expect(201);
    expect(res.body.document).toMatchObject({ filename: 'Note de réunion.txt', ext: 'txt' });
    await client.post('/api/documents/text').send({ workspace: 'intelligence',  title: 'vide', text: '' }).expect(400);
  });

  it('imports an HTML page, ignoring scripts and styles', async () => {
    const html = '<html><head><title>Fiche produit</title><style>p{color:red}</style><script>alert(1)</script></head><body><h1>Fiche</h1><p>Le prix est de 49 euros.</p><ul><li>Garantie 2 ans</li></ul></body></html>';
    const doc = await h.ingest(SESSION_B, 'fiche.html', html);
    expect(doc.ext).toBe('html');
    expect(doc.metadata.title).toBe('Fiche produit');
    expect(doc.blocks.map((b) => [b.type, b.text])).toEqual([
      ['heading', 'Fiche'],
      ['paragraph', 'Le prix est de 49 euros.'],
      ['list-item', 'Garantie 2 ans'],
    ]);
  });
});

describe('comparison engine', () => {
  it('detects additions, deletions, modifications and moves', () => {
    const left = blocks(['Introduction du projet.', 'Le budget est de 4,2 millions.', 'Section supprimée ici.', 'Annexe technique détaillée.']);
    const right = blocks(['Annexe technique détaillée.', 'Introduction du projet.', 'Le budget est de 4,5 millions.', 'Nouvelle conclusion ajoutée.'], 'r');
    const { items, stats } = compareBlocks(left, right);
    expect(stats).toMatchObject({ added: 1, deleted: 1, modified: 1, moved: 1, equal: 1 });
    const modified = items.find((i) => i.kind === 'modified');
    expect(modified?.segments?.filter((s) => s.op !== 'equal').map((s) => s.text)).toEqual(['2', '5']);
  });
});

describe('independent workspaces', () => {
  it('keeps Analyze and Intelligence documents separate and copies only on explicit request', async () => {
    const client = h.client();
    const a = (await client.post('/api/documents').field('workspace', 'analyze').attach('files', Buffer.from(proposalText()), 'proposition.txt').expect(201)).body.results[0].document;
    expect(a.workspace).toBe('analyze');
    await client.post('/api/documents').attach('files', Buffer.from(proposalText()), 'x.txt').expect(400);
    expect((await client.get('/api/documents?workspace=intelligence').expect(200)).body.documents).toHaveLength(0);
    expect((await client.get('/api/documents?workspace=analyze').expect(200)).body.documents).toHaveLength(1);
    await client.get('/api/documents?workspace=deploiement').expect(400);

    const copy = (await client.post(`/api/documents/${a.id}/copy`).send({ workspace: 'intelligence' }).expect(201)).body.document;
    expect(copy.id).not.toBe(a.id);
    expect(copy).toMatchObject({ workspace: 'intelligence', copiedFrom: { documentId: a.id, workspace: 'analyze' } });
    await client.post(`/api/documents/${a.id}/copy`).send({ workspace: 'analyze' }).expect(400);
    const original = await client.get(`/api/documents/${copy.id}/original`).buffer(true).parse(binary as never).expect(200);
    expect((original.body as Buffer).toString()).toBe(proposalText());

    await client.post('/api/chat').send({ question: 'Quel est le budget ?', documentIds: [a.id], workspace: 'intelligence' }).expect(403);
    const ok = await client.post('/api/chat').send({ question: 'Quel est le budget total du projet ?', documentIds: [copy.id], workspace: 'intelligence' }).expect(200);
    expect(ok.body.message.status).toBe('answered');
    expect(ok.body.message.citations[0].paragraphIds[0]).toMatch(/^P\d+$/);
  });

  it('detects unstructured pasted text', async () => {
    const client = h.client();
    const notes = 'réunion lundi\nbudget ok\nvoir avec Paul\nlivraison mars\nrelancer client\nfacture en attente';
    const doc = (await client.post('/api/documents/text').send({ workspace: 'intelligence', title: 'Notes', text: notes }).expect(201)).body.document;
    expect(doc.layout).toBe('unstructured');
    const structured = (await client.post('/api/documents').field('workspace', 'intelligence').attach('files', await proposalDocx(), 'p.docx').expect(201)).body.results[0].document;
    expect(structured.layout).toBe('structured');
  });
});

describe('selection, paragraph editing and structure over HTTP', () => {
  it('runs tasks on a selection, edits paragraphs with resets and applies a structure', async () => {
    const client = h.client();
    const up = await client.post('/api/documents').field('workspace', 'intelligence').attach('files', Buffer.from(proposalText()), 'proposition.txt').expect(201);
    const id: string = up.body.results[0].document.id;
    let payload = (await client.get(`/api/documents/${id}/analysis`).expect(200)).body;
    expect(payload.analysis.versions).toBeUndefined();
    expect(payload.analysis.tasks.correction.status).toBe('pending');

    const livrable = payload.workingBlocks.find((b: Block) => b.text.startsWith('Les livrable'));
    const scoped = await client.post(`/api/documents/${id}/analysis`).send({ tasks: ['correction'], scope: { kind: 'blocks', blockIds: [livrable.id] } }).expect(202);
    await waitForJob(scoped.body.jobId);
    payload = (await client.get(`/api/documents/${id}/analysis`).expect(200)).body;
    expect(payload.analysis.changes.length).toBeGreaterThan(0);
    expect(payload.analysis.changes.every((c: { blockId: string }) => c.blockId === livrable.id)).toBe(true);
    expect(payload.analysis.scopes.correction).toEqual({ kind: 'blocks', blockIds: [livrable.id] });

    const passage = await client
      .post(`/api/documents/${id}/analysis`)
      .send({ tasks: ['comprehension'], instructions: 'Concentre-toi sur le budget.', scope: { kind: 'passage', start: { blockId: livrable.id, offset: 0 }, end: { blockId: livrable.id, offset: 12 } } })
      .expect(202);
    await waitForJob(passage.body.jobId);
    const call = (h.llm as ReturnType<typeof fullAnalysisLLM>).callsFor('comprehension').at(-1)!;
    expect(call.messages[1].content).toContain('Les livrable');
    expect(call.messages[1].content).not.toContain('30 avril');
    expect(call.messages[0].content).toMatch(/USER INSTRUCTIONS[\s\S]*Concentre-toi sur le budget/);
    await client.post(`/api/documents/${id}/analysis`).send({ tasks: ['restructure'], scope: { kind: 'blocks', blockIds: [livrable.id] } }).expect(400);
    await client.post(`/api/documents/${id}/analysis`).send({ tasks: ['correction'], scope: { kind: 'blocks', blockIds: ['b999'] } }).expect(400);

    const proposal = await client.post(`/api/documents/${id}/targeted-edits`).send({ blockId: livrable.id, instruction: 'Simplifie cette phrase' }).expect(201);
    expect(proposal.body.edit).toMatchObject({ operation: 'simplify', status: 'pending', before: livrable.text });
    expect(proposal.body.analysis.blockOverrides[livrable.id]).toBeUndefined();
    const rejectedFact = await client.post(`/api/documents/${id}/targeted-edits`).send({ blockId: livrable.id, instruction: 'invente un budget' }).expect(502);
    expect(rejectedFact.body.error.message).toMatch(/chiffres/);

    await client.put(`/api/documents/${id}/blocks/${livrable.id}`).send({ text: 'Texte saisi à la main.' }).expect(200);
    const suggestion = await client.post(`/api/documents/${id}/blocks/${livrable.id}/reset`).send({ to: 'suggestion' }).expect(200);
    expect(suggestion.body.analysis.blockOverrides[livrable.id]).toBe('Les livrables seront remis au client avant le 30 avril 2026.');
    expect(suggestion.body.analysis.targetedEdits.find((e: { id: string }) => e.id === proposal.body.edit.id).status).toBe('accepted');
    const back = await client.post(`/api/documents/${id}/blocks/${livrable.id}/reset`).send({ to: 'original' }).expect(200);
    expect(back.body.analysis.blockOverrides[livrable.id]).toBeUndefined();
    expect(back.body.analysis.changes.filter((c: { blockId: string; status: string }) => c.blockId === livrable.id && c.status !== 'pending' && c.status !== 'rejected')).toHaveLength(0);

    const again = await client.post(`/api/documents/${id}/targeted-edits`).send({ blockId: livrable.id, instruction: 'Simplifie cette phrase' }).expect(201);
    const accepted = await client.patch(`/api/documents/${id}/targeted-edits/${again.body.edit.id}`).send({ action: 'accept' }).expect(200);
    expect(accepted.body.analysis.blockOverrides[livrable.id]).toBe('Les livrables seront remis au client avant le 30 avril 2026.');
    await client.patch(`/api/documents/${id}/targeted-edits/${again.body.edit.id}`).send({ action: 'accept' }).expect(409);

    const restructure = await client.post(`/api/documents/${id}/analysis`).send({ tasks: ['restructure'] }).expect(202);
    await waitForJob(restructure.body.jobId);
    payload = (await client.get(`/api/documents/${id}/analysis`).expect(200)).body;
    expect(payload.analysis.restructure.tableOfContents.map((t: { title: string }) => t.title)).toEqual(['Budget et calendrier', 'Contexte et livrables']);
    const applied = await client.post(`/api/documents/${id}/restructure/apply`).expect(200);
    expect(applied.body.workingBlocks[0]).toMatchObject({ type: 'heading', text: 'Budget et calendrier' });
    expect(applied.body.workingBlocks.some((b: Block) => b.text === 'Les livrables seront remis au client avant le 30 avril 2026.')).toBe(true);
    expect(applied.body.analysis.changes).toEqual([]);
    expect(applied.body.analysis.restructure.status).toBe('applied');
    await client.post(`/api/documents/${id}/restructure/apply`).expect(404);

    const cmp = await client.post('/api/compare').send({ left: { documentId: id, version: 'original' }, right: { documentId: id, version: 'current' } }).expect(200);
    expect(cmp.body.stats.added + cmp.body.stats.modified + cmp.body.stats.moved).toBeGreaterThan(0);
    await client.post('/api/compare').send({ left: { documentId: id, version: 'v1' }, right: { documentId: id, version: 'current' } }).expect(400);
    await client.post(`/api/documents/${id}/versions`).send({ label: 'x' }).expect(404);
    await client.get('/api/activity').expect(404);

    const exported = await client.get(`/api/documents/${id}/export?format=html`).buffer(true).parse(binary as never).expect(200);
    expect(exported.headers['x-export-mode']).toBe('reconstructed');
    expect((exported.body as Buffer).toString()).toMatch(/<!doctype html>[\s\S]*Budget et calendrier[\s\S]*Les livrables seront remis/);
  });
});

describe('format-preserving export', () => {
  it('patches the original DOCX surgically, keeping styles, and falls back when impossible', async () => {
    const client = h.client();
    const source = await proposalDocx();
    const up = await client.post('/api/documents').field('workspace', 'intelligence').attach('files', source, 'proposition.docx').expect(201);
    const id: string = up.body.results[0].document.id;
    const doc = (await client.get(`/api/documents/${id}`).expect(200)).body.document;
    const target = doc.blocks.find((b: Block) => b.text.startsWith('Les livrable'));
    await client.put(`/api/documents/${id}/blocks/${target.id}`).send({ text: 'Les livrables seront transmis au client avant le 30 avril 2026.' }).expect(200);

    const res = await client.get(`/api/documents/${id}/export?format=docx`).buffer(true).parse(binary as never).expect(200);
    expect(res.headers['x-export-mode']).toBe('preserved');
    const text = (await mammoth.extractRawText({ buffer: res.body as Buffer })).value;
    expect(text).toContain('Les livrables seront transmis au client avant le 30 avril 2026.');
    expect(text).not.toContain('serons envoyer');
    const originalXml = await (await JSZip.loadAsync(source)).file('word/document.xml')!.async('string');
    const exportedXml = await (await JSZip.loadAsync(res.body as Buffer)).file('word/document.xml')!.async('string');
    const styles = (xml: string) => (xml.match(/<w:(pStyle|rPr|b|i|sz|rFonts)\b[^>]*\/?>/g) ?? []).sort();
    expect(styles(exportedXml)).toEqual(styles(originalXml));
    const originalZip = await JSZip.loadAsync(source);
    const exportedZip = await JSZip.loadAsync(res.body as Buffer);
    expect(Object.keys(exportedZip.files).sort()).toEqual(Object.keys(originalZip.files).sort());
    expect(await exportedZip.file('word/styles.xml')!.async('string')).toBe(await originalZip.file('word/styles.xml')!.async('string'));

    const rebuilt = await client.get(`/api/documents/${id}/export?format=docx&mode=reconstructed`).buffer(true).parse(binary as never).expect(200);
    expect(rebuilt.headers['x-export-mode']).toBe('reconstructed');
    await client.get(`/api/documents/${id}/export?format=pdf&mode=preserved`).expect(400);
  });

  it('keeps run formatting when a correction spans several runs', () => {
    const xml = '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Les livrable</w:t></w:r><w:r><w:t xml:space="preserve"> serons envoyer.</w:t></w:r></w:p>';
    const paragraph = { start: 0, end: xml.length, xml, text: 'Les livrable serons envoyer.', nodes: [] as { start: number; end: number; openTag: string; text: string }[] };
    for (const m of xml.matchAll(/(<w:t(?:\s[^>]*)?>)([\s\S]*?)<\/w:t>/g)) paragraph.nodes.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, openTag: m[1], text: m[2] });
    const out = patchParagraphXml(paragraph, 'Les livrables seront envoyés.');
    expect(out).toContain('<w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Les livrables</w:t>');
    expect(out.replace(/<[^>]+>/g, '')).toBe('Les livrables seront envoyés.');
  });

  it('annotates the original PDF with validated changes', async () => {
    const client = h.client();
    const up = await client.post('/api/documents').field('workspace', 'intelligence').attach('files', await proposalPdf(), 'proposition.pdf').expect(201);
    const id: string = up.body.results[0].document.id;
    await client.get(`/api/documents/${id}/export?format=pdf&mode=annotated`).expect(400);
    const doc = (await client.get(`/api/documents/${id}`).expect(200)).body.document;
    const target = doc.blocks.find((b: Block) => b.text.includes('livrable')) ?? doc.blocks[1];
    await client.put(`/api/documents/${id}/blocks/${target.id}`).send({ text: `${target.text} (révisé)` }).expect(200);
    const res = await client.get(`/api/documents/${id}/export?format=pdf&mode=annotated`).buffer(true).parse(binary as never).expect(200);
    expect(res.headers['x-export-mode']).toBe('annotated');
    const pdf = await PDFDocument.load(res.body as Buffer);
    const annots = pdf.getPages().flatMap((p) => {
      const list = p.node.lookup(PDFName.of('Annots'));
      return list instanceof PDFArray ? [list] : [];
    });
    expect(annots.length).toBeGreaterThan(0);
    const reconstructed = await client.get(`/api/documents/${id}/export?format=pdf`).buffer(true).parse(binary as never).expect(200);
    expect(reconstructed.headers['x-export-mode']).toBe('reconstructed');
  });
});

describe('reports, summary export, overview and voice commands', () => {
  it('generates a grounded multi-document report with the full structure', async () => {
    const client = h.client();
    const a = (await client.post('/api/documents').field('workspace', 'intelligence').attach('files', Buffer.from(proposalText()), 'proposition.txt').expect(201)).body.results[0].document.id;
    const b = (await client.post('/api/documents').field('workspace', 'analyze').attach('files', Buffer.from(HANDBOOK), 'handbook.txt').expect(201)).body.results[0].document.id;
    const created = await client.post('/api/reports').send({ documentIds: [a, b], instructions: 'Ton formel.' }).expect(202);
    expect(created.body.report.status).toBe('running');
    await waitForReport(created.body.report.id);
    const { report } = (await client.get(`/api/reports/${created.body.report.id}`).expect(200)).body;
    expect(report.status).toBe('done');
    expect(report.sections.map((s: { title: string }) => s.title)).toEqual(['Budget', 'Ressources humaines']);
    expect(report.sections[0].paragraphs).toHaveLength(1);
    expect(report.sections[0].paragraphs[0].verified).toBe(true);
    expect(report.sections[0].table.rows[0]).toEqual(['Budget total', "4,2 millions d'euros"]);
    expect(report.sections[1].paragraphs[0].sources[0]).toMatchObject({ documentId: b, filename: 'handbook.txt' });
    expect(report.context).toHaveLength(1);
    expect(report.extractedInformation[0].verified).toBe(true);
    expect(report.inconsistencies).toHaveLength(1);
    expect(report.pointsToVerify[0].verified).toBe(false);

    report.sections[0].title = 'Budget du projet';
    report.findings.push({ text: 'Affirmation sans source.', sources: [] });
    const saved = (await client.put(`/api/reports/${report.id}`).send(report).expect(200)).body.report;
    expect(saved.findings.at(-1).verified).toBe(false);
    const docx = await client.get(`/api/reports/${report.id}/export?format=docx`).buffer(true).parse(binary as never).expect(200);
    const text = (await mammoth.extractRawText({ buffer: docx.body as Buffer })).value;
    for (const heading of ['Budget du projet', 'Contexte', 'Documents sources', 'Informations extraites', 'Incohérences', 'Points à vérifier', 'Références']) expect(text).toContain(heading);
    expect(text).toContain('[1] proposition.txt');
    for (const format of ['pdf', 'html', 'md']) await client.get(`/api/reports/${report.id}/export?format=${format}`).buffer(true).parse(binary as never).expect(200);
    await client.get(`/api/reports/${report.id}/export?format=json`).expect(400);

    const regenerated = (await client.post(`/api/reports/${report.id}/sections/${report.sections[0].id}/regenerate`).expect(200)).body.report;
    expect(regenerated.sections[0].paragraphs[0].text).toMatch(/4,2 millions/);
    expect(regenerated.sections[0].paragraphs[0].verified).toBe(true);
    const again = await client.post(`/api/reports/${report.id}/regenerate`).expect(202);
    expect(again.body.report.status).toBe('running');
    await waitForReport(report.id);

    const summary = await client.post(`/api/documents/${a}/summary`).send({ length: 'quick', format: 'key_points', focus: 'decisions' }).expect(202);
    await waitForJob(summary.body.jobId);
    const analysis = (await client.get(`/api/documents/${a}/analysis`)).body.analysis;
    expect(analysis.summary).toMatchObject({ format: 'key_points', focus: 'decisions', scope: { kind: 'document' } });
    const summaryCall = (h.llm as ReturnType<typeof fullAnalysisLLM>).callsFor('summary').at(-1)!;
    expect(summaryCall.messages[0].content).toMatch(/FOCUS: decisions and action items/);
    await client.post(`/api/documents/${a}/summary`).send({ format: 'bullets' }).expect(400);
    const pdf = await client.get(`/api/documents/${a}/summary/export?format=pdf`).buffer(true).parse(binary as never).expect(200);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');

    const overview = (await client.get('/api/overview').expect(200)).body;
    expect(overview.stats).toMatchObject({ documents: 2, analyzeDocuments: 1, intelligenceDocuments: 1, reportsGenerated: 1, summaries: 1 });
    expect(overview.recentActivity).toBeUndefined();

    const voice = await client.post('/api/voice/interpret').send({ transcript: 'emmène-moi vers la partie des rapports stp' }).expect(200);
    expect(voice.body.command).toMatchObject({ action: 'navigate', section: 'reports' });
    const none = await client.post('/api/voice/interpret').send({ transcript: 'supprime tous les fichiers du serveur' }).expect(200);
    expect(none.body.command.action).toBe('none');
  });
});

describe('restructure proposal validation', () => {
  it('puts back forgotten paragraphs and validates merges and splits', () => {
    const doc: Block[] = [
      { id: 'b0', index: 0, type: 'heading', level: 1, text: 'Titre' },
      ...blocks(['Premier paragraphe court.', 'Deuxième paragraphe court.', 'Phrase un. Phrase deux. Phrase trois.', 'Oublié par le modèle.']).map((b, i) => ({ ...b, id: `b${i + 1}`, index: i + 1 })),
    ];
    const proposal = buildProposal(
      doc,
      {
        sections: [{ title: 'Partie A', level: 1, blockIds: ['b1', 'b2', 'b3'] }],
        merges: [{ blockIds: ['b1', 'b2'], reason: 'courts' }, { blockIds: ['b2', 'b9'], reason: 'invalide' }],
        splits: [{ blockId: 'b3', sentenceIndex: 2, reason: 'long' }, { blockId: 'b3', sentenceIndex: 9, reason: 'invalide' }],
        rationale: 'ok',
      },
      0,
    );
    expect(proposal.proposedBlocks.map((b) => b.text)).toEqual(['Partie A', 'Premier paragraphe court. Deuxième paragraphe court.', 'Phrase un. Phrase deux.', 'Phrase trois.', 'Oublié par le modèle.']);
    expect(proposal.merges).toHaveLength(1);
    expect(proposal.splits).toHaveLength(1);
  });
});

describe('analyse générale économe', () => {
  it('fait un seul appel rapide et renvoie des compteurs vérifiés', async () => {
    const client = h.client();
    const id: string = (await client.post('/api/documents').field('workspace', 'analyze').attach('files', Buffer.from(proposalText()), 'proposition.txt').expect(201)).body.results[0].document.id;
    const before = (h.llm as ReturnType<typeof fullAnalysisLLM>).callsFor('comprehension').length;
    const res = await client.post(`/api/documents/${id}/analysis`).send({ tasks: ['comprehension'] }).expect(202);
    await waitForJob(res.body.jobId);
    const calls = (h.llm as ReturnType<typeof fullAnalysisLLM>).callsFor('comprehension');
    expect(calls.length - before).toBe(1);
    expect(calls.at(-1)!.options).toMatchObject({ tier: 'fast', maxTokens: 1200 });
    const payload = (await client.get(`/api/documents/${id}/analysis`).expect(200)).body;
    const overview = payload.analysis.comprehension;
    expect(overview.errors.count).toBe(3);
    expect(overview.errors.examples).toHaveLength(1);
    expect(overview.errors.examples[0]).toMatchObject({ excerpt: 'Les livrable', suggestion: 'Les livrables' });
    expect(overview.structure.count).toBe(1);
    expect(overview.coherence.count).toBe(1);
    expect(overview.stats.words).toBeGreaterThan(50);
    expect(overview.quality).toBeGreaterThan(0);
    expect(overview.quality).toBeLessThanOrEqual(100);
    expect(overview.coverage).toBe(1);
  });
});

describe('simplification IA en aperçu pour le centre d’accessibilité', () => {
  it('simplifie sans rien enregistrer et refuse un autre espace de travail', async () => {
    const client = h.client();
    const id: string = (await client.post('/api/documents').field('workspace', 'intelligence').attach('files', Buffer.from(proposalText()), 'proposition.txt').expect(201)).body.results[0].document.id;
    const before = (await client.get(`/api/documents/${id}/analysis`).expect(200)).body;
    const livrable = before.workingBlocks.find((b: { text: string }) => b.text.includes('Les livrable'));
    const preview = await client.post(`/api/documents/${id}/simplify-preview`).send({ blockId: livrable.id, workspace: 'intelligence' }).expect(200);
    expect(preview.body).toMatchObject({ blockId: livrable.id, original: livrable.text });
    expect(preview.body.simplified.length).toBeGreaterThan(0);
    const after = (await client.get(`/api/documents/${id}/analysis`).expect(200)).body;
    expect(after.analysis.targetedEdits).toHaveLength(before.analysis.targetedEdits.length);
    expect(after.analysis.revision).toBe(before.analysis.revision);
    await client.post(`/api/documents/${id}/simplify-preview`).send({ blockId: livrable.id, workspace: 'analyze' }).expect(403);
  });
});
