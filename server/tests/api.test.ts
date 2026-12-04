import mammoth from 'mammoth';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { waitForJob } from '../src/intelligence/documentIntelligenceService.js';
import { proposalDocx } from './helpers/fixtures.js';
import { createHarness, type Harness } from './helpers/harness.js';
import { correctionResponder, fullAnalysisLLM } from './helpers/scriptedLlm.js';

let h: Harness;
beforeAll(async () => {
  const llm = fullAnalysisLLM().on('correction', async (messages, options) => {
    await new Promise((r) => setTimeout(r, 300));
    return correctionResponder(messages, options);
  });
  h = await createHarness(llm);
});
afterAll(async () => h.cleanup());

const binary = (res: NodeJS.ReadableStream, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

describe('end-to-end workflow over HTTP', () => {
  it('upload → analyse → review → export → chat', async () => {
    const client = h.client();
    const health = await client.get('/api/health').expect(200);
    expect(health.body.llm.configured).toBe(true);
    expect(health.headers['set-cookie']).toBeUndefined();

    const upload = await client
      .post('/api/documents').field('workspace', 'intelligence')
      .attach('files', await proposalDocx(), 'Proposition été.docx')
      .attach('files', Buffer.from('not a pdf'), 'faux.pdf')
      .expect(201);
    expect(upload.body.results).toHaveLength(2);
    expect(upload.body.results[0]).toMatchObject({ ok: true, filename: 'Proposition été.docx' });
    expect(upload.body.results[1]).toMatchObject({ ok: false, error: { code: 'CORRUPTED_DOCUMENT' } });
    const docId: string = upload.body.results[0].document.id;
    expect(upload.body.results[0].document.blocks).toBeUndefined();

    const full = await client.get(`/api/documents/${docId}`).expect(200);
    expect(full.body.document.blocks.length).toBeGreaterThan(5);

    const started = await client.post(`/api/documents/${docId}/analysis`).send({}).expect(202);
    expect(started.body.analysis.status).toBe('running');
    await client.post(`/api/documents/${docId}/analysis`).send({}).expect(409);
    await waitForJob(started.body.jobId);
    const analysis = (await client.get(`/api/documents/${docId}/analysis`).expect(200)).body;
    expect(analysis.analysis.status).toBe('done');
    expect(analysis.analysis.changes).toHaveLength(1);
    expect(analysis.analysis.issues).toHaveLength(2);
    expect(analysis.analysis.structure.entities.length).toBeGreaterThan(1);
    expect(analysis.analysis.summary.overview.text).toMatch(/Nordwind/);
    expect(analysis.counts).toMatchObject({ total: 1, pending: 1 });

    const cmp = (await client.get(`/api/documents/${docId}/comparison`).expect(200)).body;
    const livrable = cmp.blocks.find((b: { original: string }) => b.original.startsWith('Les livrable'));
    expect(livrable.proposed).toMatch(/^Les livrables seront transmis/);
    expect(livrable.final).toBe(livrable.original);

    const changeId = analysis.analysis.changes[0].id;
    const edited = await client.patch(`/api/documents/${docId}/changes/${changeId}`).send({ action: 'edit', text: 'Les livrables seront remis' }).expect(200);
    expect(edited.body.change.status).toBe('manually_edited');
    expect(edited.body.counts).toMatchObject({ manually_edited: 1, pending: 0 });
    const titleBlock = full.body.document.blocks[0];
    await client.put(`/api/documents/${docId}/blocks/${titleBlock.id}`).send({ text: 'Proposition de mission — version finale' }).expect(200);
    await client.patch(`/api/documents/${docId}/changes/chg_doesnotexist`).send({ action: 'accept' }).expect(404);
    await client.patch(`/api/documents/${docId}/changes/${changeId}`).send({ action: 'explode' }).expect(400);

    const issueId = analysis.analysis.issues[0].id;
    await client.patch(`/api/documents/${docId}/issues/${issueId}`).send({ status: 'acknowledged' }).expect(200);
    const structure = { ...analysis.analysis.structure, documentType: 'proposition (révisée)' };
    const put = await client.put(`/api/documents/${docId}/structure`).send(structure).expect(200);
    expect(put.body.analysis.structure).toMatchObject({ documentType: 'proposition (révisée)', editedByUser: true });
    await client.put(`/api/documents/${docId}/structure`).send({ documentType: 1 }).expect(400);
    const structJson = await client.get(`/api/documents/${docId}/structure/export?format=json`).expect(200);
    expect(structJson.headers['content-type']).toMatch(/json/);

    const docx = await client.get(`/api/documents/${docId}/export?format=docx`).buffer(true).parse(binary as never).expect(200);
    expect(docx.headers['content-disposition']).toMatch(/filename\*=UTF-8''Proposition%20%C3%A9t%C3%A9_revise\.docx/);
    const text = (await mammoth.extractRawText({ buffer: docx.body as Buffer })).value;
    expect(text).toContain('Proposition de mission — version finale');
    expect(text).toContain('Les livrables seront remis au client');
    expect(text).not.toContain('Les livrable serons');
    for (const format of ['pdf', 'txt', 'md', 'json']) {
      await client.get(`/api/documents/${docId}/export?format=${format}`).buffer(true).parse(binary as never).expect(200);
    }
    await client.get(`/api/documents/${docId}/export?format=exe`).expect(400);
    const original = await client.get(`/api/documents/${docId}/original`).buffer(true).parse(binary as never).expect(200);
    expect((await mammoth.extractRawText({ buffer: original.body as Buffer })).value).toContain('Les livrable serons envoyer');

    const chat = await client.post('/api/chat').send({ question: 'Qui est le chef de projet côté client ?', documentIds: [docId] }).expect(200);
    expect(chat.body.message.status).toBe('answered');
    expect(chat.body.message.content).toContain('Marie Dupont');
    const offTopic = await client.post('/api/chat').send({ question: 'Quelle est la capitale de la France ?', documentIds: [docId], conversationId: chat.body.conversationId }).expect(200);
    expect(offTopic.body.message.status).toBe('off_topic');
    const conv = await client.get(`/api/conversations/${chat.body.conversationId}`).expect(200);
    expect(conv.body.conversation.messages).toHaveLength(4);
  });

  it('isolates documents between sessions', async () => {
    const alice = h.client();
    const bob = h.client();
    const up = await alice.post('/api/documents').field('workspace', 'intelligence').attach('files', Buffer.from('Note privée : le code est 4471.'), 'prive.txt').expect(201);
    const id = up.body.results[0].document.id;
    await bob.get(`/api/documents/${id}`).expect(404);
    await bob.get(`/api/documents/${id}/original`).expect(404);
    await bob.get(`/api/documents/${id}/export?format=txt`).expect(404);
    await bob.post('/api/chat').send({ question: 'Quel est le code ?', documentIds: [id] }).expect(404);
    expect((await bob.get('/api/documents').expect(200)).body.documents).toHaveLength(0);
    await alice.get(`/api/documents/${id}`).expect(200);
  });

  it('rejects unsafe or invalid requests', async () => {
    const client = h.client();
    await client.get('/api/documents/..%2F..%2Fetc%2Fpasswd').expect(404);
    await client.get('/api/documents/not-a-uuid/original').expect(404);
    await client.post('/api/documents').field('workspace', 'intelligence').expect(400);
    const traversal = await client.post('/api/documents').field('workspace', 'intelligence').attach('files', Buffer.from('Contenu légitime du fichier.'), '../../../etc/cron.txt').expect(201);
    expect(traversal.body.results[0].document.filename).toBe('cron.txt');
    await client.post('/api/chat').set('content-type', 'application/json').send('{bad json').expect(400);
    const forged = await h.anonymous().get('/api/documents').set('Cookie', 'dh_session=../../etc').expect(401);
    expect(forged.body.error.code).toBe('UNAUTHENTICATED');
    await h.anonymous().get('/api/documents').set('Cookie', 'da_sid=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa').expect(401);
  });
});
