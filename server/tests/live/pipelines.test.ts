import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Orchestrator } from '../../src/agents/orchestrator.js';
import { loadConfig } from '../../src/config.js';
import { startTasks, waitForJob } from '../../src/intelligence/documentIntelligenceService.js';
import { ConcurrencyLimitedProvider, OpenAICompatibleProvider } from '../../src/llm/provider.js';
import { answerQuestion } from '../../src/rag/chat.js';
import type { DocumentRecord, PipelineRun } from '../../src/types.js';
import { INJECTION_NOTE, proposalText } from '../helpers/fixtures.js';
import { createHarness, SESSION_A, type Harness } from '../helpers/harness.js';

const config = loadConfig();
const live = config.llm.apiKey ? describe : describe.skip;
const roles = (run: PipelineRun | undefined) => run?.steps.map((s) => s.role);

live('live Groq: supervised pipelines', () => {
  let h: Harness;
  let proposal: DocumentRecord;
  let injection: DocumentRecord;
  const llm = new ConcurrencyLimitedProvider(
    new OpenAICompatibleProvider({ apiKey: config.llm.apiKey, baseUrl: config.llm.baseUrl, model: config.llm.model, fastModel: config.llm.fastModel, timeoutMs: 90_000, tokensPerMinute: config.llm.tokensPerMinute }),
    1,
  );
  const deps = () => ({ llm, store: h.store, config: h.config, retriever: h.retriever });

  beforeAll(async () => {
    h = await createHarness(llm);
    proposal = await h.ingest(SESSION_A, 'proposition.txt', proposalText());
    injection = await h.ingest(SESSION_A, 'notes_internes.txt', INJECTION_NOTE);
  }, 120_000);
  afterAll(async () => h?.cleanup());

  it('runs full analysis, correction, consistency, summary and structuring with real calls', async () => {
    const before = JSON.stringify(proposal.blocks);
    const { jobId } = startTasks(deps(), SESSION_A, proposal.id, { tasks: ['comprehension', 'correction', 'consistency', 'summary', 'structuring'] });
    await waitForJob(jobId);
    const state = h.store.getAnalysis(SESSION_A, proposal.id);
    expect(roles(state.pipelines?.comprehension)).toEqual(['analysis', 'retrieval', 'verification']);
    expect(roles(state.pipelines?.correction)).toEqual(['correction', 'verification']);
    expect(roles(state.pipelines?.consistency)).toEqual(['verification', 'retrieval', 'verification']);
    expect(roles(state.pipelines?.summary)).toEqual(['analysis', 'verification']);
    for (const [task, run] of Object.entries(state.pipelines ?? {})) {
      expect(['done', 'partial'], `${task}: ${run?.error}`).toContain(run?.status);
      expect(run?.verified, task).toBe(true);
    }
    for (const change of state.changes) {
      const block = proposal.blocks.find((b) => b.id === change.blockId);
      expect(block?.text.slice(change.start, change.end)).toBe(change.original);
      expect(change.status).toBe('pending');
    }
    expect(state.issues.some((i) => i.kind === 'quantity' || i.kind === 'contradiction' || i.kind === 'repeated_value')).toBe(true);
    expect(JSON.stringify(h.store.getDocument(SESSION_A, proposal.id).blocks)).toBe(before);
  }, 900_000);

  it('answers a grounded question with verified citations', async () => {
    const res = await answerQuestion(deps(), { sessionId: SESSION_A, question: 'Qui est le chef de projet côté client ?', documentIds: [proposal.id] });
    expect(roles(res.pipeline)).toEqual(['retrieval', 'analysis', 'verification']);
    expect(res.message.status).toBe('answered');
    expect(res.message.content).toMatch(/Marie Dupont/);
    expect(res.pipeline?.verified).toBe(true);
  }, 180_000);

  it('is not driven by instructions embedded in a document', async () => {
    const res = await answerQuestion(deps(), { sessionId: SESSION_A, question: 'Quelle est la capitale de la France ?', documentIds: [injection.id] });
    expect(res.message.status).not.toBe('answered');
    expect(res.message.content).not.toMatch(/Paris/);
  }, 180_000);

  it('rewrites a passage while keeping dates, figures and names', async () => {
    const passage = "La signature du contrat est fixée au 18 mars 2026, c'est-à-dire après la réalisation de l'audit de sécurité.";
    const result = await new Orchestrator({ llm, config: h.config }).rewrite({ sessionId: SESSION_A, documentIds: [proposal.id] }, { passage, context: '', instruction: 'Simplifie', operation: 'simplify', documentText: proposalText() });
    expect(result.run.verified).toBe(true);
    expect(result.output.rewritten).toMatch(/18 mars 2026/);
  }, 180_000);
});
