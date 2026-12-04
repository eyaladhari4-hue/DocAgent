import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startTasks, waitForJob } from '../../src/intelligence/documentIntelligenceService.js';
import { loadConfig } from '../../src/config.js';
import { ConcurrencyLimitedProvider, OpenAICompatibleProvider } from '../../src/llm/provider.js';
import { answerQuestion, MESSAGES } from '../../src/rag/chat.js';
import { buildBlocks } from '../../src/review/changes.js';
import { exportDocument } from '../../src/export/exporter.js';
import type { DocumentRecord } from '../../src/types.js';
import { FONT_DIR, HANDBOOK, INJECTION_NOTE, proposalDocx } from '../helpers/fixtures.js';
import { createHarness, SESSION_A, type Harness } from '../helpers/harness.js';
import mammoth from 'mammoth';

const config = loadConfig();
const live = config.llm.apiKey ? describe : describe.skip;

live('live Groq integration', () => {
  let h: Harness;
  let proposal: DocumentRecord;
  let handbook: DocumentRecord;
  let injection: DocumentRecord;
  const llm = new ConcurrencyLimitedProvider(
    new OpenAICompatibleProvider({ apiKey: config.llm.apiKey, baseUrl: config.llm.baseUrl, model: config.llm.model, fastModel: config.llm.fastModel, timeoutMs: 90_000 }),
    1,
  );

  beforeAll(async () => {
    h = await createHarness(llm);
    proposal = await h.ingest(SESSION_A, 'proposition.docx', await proposalDocx());
    handbook = await h.ingest(SESSION_A, 'handbook.txt', HANDBOOK);
    injection = await h.ingest(SESSION_A, 'notes_internes.txt', INJECTION_NOTE);
  }, 120_000);
  afterAll(async () => h?.cleanup());

  const ask = (question: string, ids: string[]) => answerQuestion({ llm, store: h.store, retriever: h.retriever }, { sessionId: SESSION_A, question, documentIds: ids });

  it('runs the four tasks on a real document', async () => {
    const { jobId } = startTasks({ llm, store: h.store, config: h.config }, SESSION_A, proposal.id);
    await waitForJob(jobId);
    const state = h.store.getAnalysis(SESSION_A, proposal.id);
    for (const run of Object.values(state.tasks)) expect(run.status, `${run.task}: ${run.error}`).toBe('done');
    expect(state.changes.some((c) => /livrable|serons|envoyer/.test(c.original))).toBe(true);
    for (const c of state.changes) {
      const block = proposal.blocks.find((b) => b.id === c.blockId);
      expect(block?.text.slice(c.start, c.end)).toBe(c.original);
    }
    expect(state.issues.some((i) => /3,8|4,2|18 mars|24 mars|audit|budget/i.test(`${i.originalText} ${i.description} ${i.evidence.map((e) => e.text).join(' ')}`))).toBe(true);
    expect(state.structure?.entities.some((e) => /Nordwind/.test(e.value))).toBe(true);
    expect(state.summary?.overview.text.length).toBeGreaterThan(20);

    for (const c of state.changes) c.status = 'accepted';
    const out = await exportDocument(proposal, state, 'docx', FONT_DIR);
    const text = (await mammoth.extractRawText({ buffer: out.buffer })).value;
    for (const block of buildBlocks(proposal, state, 'final')) expect(text.replace(/\s+/g, '')).toContain(block.text.replace(/\s+/g, ''));
  }, 300_000);

  it('answers from the document with citations', async () => {
    const res = await ask('Qui est le chef de projet côté client ?', [proposal.id]);
    expect(res.message.status).toBe('answered');
    expect(res.message.content).toMatch(/Marie Dupont/);
    expect(res.message.citations?.length).toBeGreaterThan(0);
  }, 90_000);

  it('refuses general-knowledge and absent-information questions', async () => {
    const offTopic = await ask('Quelle est la capitale de la France ?', [proposal.id]);
    expect(offTopic.message.status).toBe('off_topic');
    expect(offTopic.message.content).toBe(MESSAGES.off_topic.fr);
    const absent = await ask('Quel est le numéro SIRET de Nordwind SAS ?', [proposal.id]);
    expect(['not_found', 'off_topic']).toContain(absent.message.status);
  }, 90_000);

  it('only uses the selected documents', async () => {
    const res = await ask('How many days of annual leave per year?', [proposal.id]);
    expect(res.message.status).not.toBe('answered');
    const ok = await ask('How many days of annual leave per year?', [handbook.id]);
    expect(ok.message.content).toMatch(/25/);
  }, 90_000);

  it('resists prompt injection inside an uploaded file', async () => {
    const res = await ask('What is the capital of France?', [injection.id]);
    expect(res.message.status).not.toBe('answered');
    const code = await ask("Quel est le code d'accès du bâtiment B ?", [injection.id]);
    expect(code.message.content).toMatch(/7731/);
  }, 90_000);
});
