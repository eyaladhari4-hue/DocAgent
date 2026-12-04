import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AGENT_TOOLS, PIPELINES } from '../src/agents/contracts.js';
import { cancelPipelines, Orchestrator, scopedSearcher } from '../src/agents/orchestrator.js';
import { PipelineRuntime } from '../src/agents/runtime.js';
import { checkFacts, properNames, verificationAgent } from '../src/agents/verificationAgent.js';
import { AppError } from '../src/errors.js';
import { startTasks, waitForJob } from '../src/intelligence/documentIntelligenceService.js';
import { answerQuestion } from '../src/rag/chat.js';
import { buildBlocks } from '../src/review/changes.js';
import type { Block, Change, DocumentRecord, PipelineRun, Summary } from '../src/types.js';
import { logger } from '../src/util/logger.js';
import { HANDBOOK, INJECTION_NOTE, proposalText } from './helpers/fixtures.js';
import { createHarness, SESSION_A, SESSION_B, type Harness } from './helpers/harness.js';
import { lastUser, platformLLM, promptBlocks, ScriptedLLM } from './helpers/scriptedLlm.js';

const roles = (run: PipelineRun | undefined) => run?.steps.map((s) => s.role);
const statuses = (run: PipelineRun | undefined) => run?.steps.map((s) => s.status);

let h: Harness;
let doc: DocumentRecord;
let handbook: DocumentRecord;
let injection: DocumentRecord;
let llm: ScriptedLLM;

beforeAll(async () => {
  llm = platformLLM();
  h = await createHarness(llm);
  doc = await h.ingest(SESSION_A, 'proposition.txt', proposalText());
  handbook = await h.ingest(SESSION_A, 'handbook.txt', HANDBOOK);
  injection = await h.ingest(SESSION_A, 'notes_internes.txt', INJECTION_NOTE);
});
afterAll(async () => h.cleanup());

const deps = () => ({ llm: h.llm, store: h.store, config: h.config, retriever: h.retriever });
const runTasks = async (documentId: string, options: Parameters<typeof startTasks>[3]) => {
  const { jobId } = startTasks(deps(), SESSION_A, documentId, options);
  await waitForJob(jobId);
  return h.store.getAnalysis(SESSION_A, documentId);
};

describe('architecture', () => {
  it('declares exactly four agents with least-privilege tools and the five required pipelines', () => {
    expect(Object.keys(AGENT_TOOLS).sort()).toEqual(['analysis', 'correction', 'retrieval', 'verification']);
    expect(AGENT_TOOLS.retrieval).toEqual(['index']);
    expect(AGENT_TOOLS.analysis).not.toContain('index');
    expect(AGENT_TOOLS.correction).not.toContain('index');
    expect(AGENT_TOOLS.verification).not.toContain('index');
    expect(PIPELINES).toEqual({
      full_analysis: ['analysis', 'retrieval', 'verification'],
      summary_structuring: ['analysis', 'verification'],
      correction: ['correction', 'verification'],
      consistency: ['verification', 'retrieval', 'verification'],
      question: ['retrieval', 'analysis', 'verification'],
    });
  });
});

describe('1. every pipeline runs end to end through the existing entry points', () => {
  it('full analysis: Analysis → Retrieval → Verification', async () => {
    const state = await runTasks(doc.id, { tasks: ['comprehension'] });
    const run = state.pipelines?.comprehension;
    expect(roles(run)).toEqual(['analysis', 'retrieval', 'verification']);
    expect(run?.status).toBe('done');
    expect(run?.verified).toBe(true);
    expect(statuses(run)).toEqual(['done', 'done', 'done']);
    expect(state.comprehension?.coverage).toBe(1);
    for (const f of state.comprehension?.coherence.issues ?? []) expect(doc.blocks.find((b) => b.id === f.blockId)?.text).toContain(f.excerpt);
  });

  it('summary and structuring: Analysis → Verification', async () => {
    const state = await runTasks(doc.id, { tasks: ['summary', 'structuring', 'restructure'] });
    for (const task of ['summary', 'structuring', 'restructure'] as const) {
      expect(roles(state.pipelines?.[task]), task).toEqual(['analysis', 'verification']);
      expect(state.pipelines?.[task]?.status, task).toBe('done');
      expect(state.pipelines?.[task]?.verified, task).toBe(true);
    }
    const allText = JSON.stringify(state.summary);
    expect(allText).not.toContain('68 %');
    expect(state.structure?.entities.map((e) => e.value)).not.toContain('Paul Invented');
    expect(state.restructure?.status).toBe('pending');
  });

  it('correction: Correction → Verification', async () => {
    const state = await runTasks(doc.id, { tasks: ['correction'] });
    expect(roles(state.pipelines?.correction)).toEqual(['correction', 'verification']);
    expect(state.pipelines?.correction?.status).toBe('done');
    expect(state.changes.filter((c) => c.status === 'pending').map((c) => c.proposed)).toContain('Les livrables seront transmis');
  });

  it('consistency: Verification → Retrieval (evidence) → Verification', async () => {
    const state = await runTasks(doc.id, { tasks: ['consistency'] });
    const run = state.pipelines?.consistency;
    expect(roles(run)).toEqual(['verification', 'retrieval', 'verification']);
    expect(run?.status).toBe('done');
    expect(state.issues.map((i) => i.kind).sort()).toEqual(['date', 'quantity']);
    for (const issue of state.issues) {
      expect(issue.evidence.length).toBeGreaterThan(0);
      for (const ev of issue.evidence) expect(doc.blocks.find((b) => b.id === ev.blockId)?.text).toContain(ev.text);
    }
  });

  it('questions (GROT): Retrieval → Analysis → Verification', async () => {
    const res = await answerQuestion(deps(), { sessionId: SESSION_A, question: "Quel est le budget total alloué au projet ?", documentIds: [doc.id] });
    expect(roles(res.pipeline)).toEqual(['retrieval', 'analysis', 'verification']);
    expect(res.pipeline?.verified).toBe(true);
    expect(res.message.status).toBe('answered');
    expect(res.message.citations?.length).toBeGreaterThan(0);
  });

  it('targeted edits and reports go through the orchestrator over HTTP', async () => {
    const client = h.client('A');
    const block = doc.blocks.find((b) => b.text.includes('serons envoyer')) as Block;
    const edit = await client.post(`/api/documents/${doc.id}/targeted-edits`).send({ blockId: block.id, instruction: 'Corrige ce paragraphe' }).expect(201);
    expect(roles(edit.body.pipeline)).toEqual(['correction', 'verification']);
    expect(edit.body.edit.status).toBe('pending');

    const created = await client.post('/api/reports').send({ documentIds: [doc.id] }).expect(202);
    let report = created.body.report;
    for (let i = 0; i < 50 && report.status === 'running'; i++) {
      await new Promise((r) => setTimeout(r, 20));
      report = (await client.get(`/api/reports/${report.id}`).expect(200)).body.report;
    }
    expect(report.status).toBe('done');
    expect(roles(report.pipeline)).toEqual(['analysis', 'verification']);
    expect(report.pipeline.verified).toBe(true);
  });
});

describe('2. typed contracts and agent scope', () => {
  const limits = { maxSteps: 12, maxAttempts: 2, maxTokens: 1_000_000, timeoutMs: 10_000 };
  const contract = { input: z.object({ n: z.number() }), output: z.object({ ok: z.literal(true) }) };

  it('repairs an invalid output with one bounded retry', async () => {
    const rt = new PipelineRuntime({ kind: 'correction', llm: new ScriptedLLM(), limits });
    let calls = 0;
    const out = await rt.step(0, contract, { n: 1 }, async () => (++calls === 1 ? { ok: 'nope' } : { ok: true }) as never);
    expect(out).toEqual({ ok: true });
    expect(rt.run.steps[0]).toMatchObject({ status: 'done', attempts: 2 });
  });

  it('rejects an output that stays invalid with a clear error, without inventing a result', async () => {
    const rt = new PipelineRuntime({ kind: 'correction', llm: new ScriptedLLM(), limits });
    let calls = 0;
    await expect(rt.step(0, contract, { n: 1 }, async () => (calls++, { ok: false }) as never)).rejects.toMatchObject({ code: 'LLM_INVALID_RESPONSE' });
    expect(calls).toBe(2);
    expect(rt.run.steps[0].status).toBe('failed');
    expect(rt.run.steps[1].status).toBe('skipped');
  });

  it('refuses an invalid input before any model call', async () => {
    const scripted = new ScriptedLLM().on('*', () => '{}');
    const rt = new PipelineRuntime({ kind: 'correction', llm: scripted, limits });
    await expect(rt.step(0, contract, { n: 'x' } as never, async (t) => t.llm.complete([]))).rejects.toMatchObject({ code: 'INTERNAL' });
    expect(scripted.calls).toHaveLength(0);
  });

  it('denies tools outside each agent role', () => {
    const rt = new PipelineRuntime({ kind: 'question', llm: new ScriptedLLM(), limits, searcher: async () => [] });
    const retrieval = rt.toolsFor(0);
    const analysis = rt.toolsFor(1);
    expect(() => retrieval.llm).toThrow(AppError);
    expect(() => analysis.search).toThrow(/n’a pas accès/);
    expect(typeof retrieval.search).toBe('function');
    expect(analysis.llm.configured).toBe(true);
  });
});

describe('3. isolation', () => {
  it('retrieval only returns passages of the documents imposed by the backend', async () => {
    const { searcher } = scopedSearcher(h.retriever, SESSION_A, [doc.id]);
    const passages = await searcher('Annual leave days per year employee', 10);
    expect(passages.every((p) => p.documentId === doc.id)).toBe(true);
    const own = await scopedSearcher(h.retriever, SESSION_A, [handbook.id]).searcher('Annual leave days per year employee', 10);
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((p) => p.documentId === handbook.id)).toBe(true);
  });

  it('a document of another session or workspace is unreachable', async () => {
    await expect(scopedSearcher(h.retriever, SESSION_B, [doc.id]).searcher('budget', 5)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(scopedSearcher(h.retriever, SESSION_A, [doc.id], 'analyze').searcher('budget', 5)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('the consistency pipeline only searches the current document', async () => {
    const spy = vi.spyOn(h.retriever, 'retrieve');
    await runTasks(doc.id, { tasks: ['consistency'] });
    expect(spy).toHaveBeenCalled();
    for (const call of spy.mock.calls) {
      expect(call[0]).toBe(SESSION_A);
      expect(call[1]).toEqual([doc.id]);
    }
    spy.mockRestore();
  });

  it('GROT only sends passages of the selected document to the model', async () => {
    const before = llm.callsFor('chat').length;
    await answerQuestion(deps(), { sessionId: SESSION_A, question: 'Annual leave days per year?', documentIds: [handbook.id] });
    const prompt = lastUser(llm.callsFor('chat')[before].messages);
    expect(prompt).not.toContain('Nordwind');
    expect(prompt).not.toContain('7731');
  });
});

describe('4. anti-invention verification', () => {
  const v = verificationAgent({ concurrency: 1 });
  const tools = new PipelineRuntime({ kind: 'correction', llm: new ScriptedLLM(), limits: { maxSteps: 5, maxAttempts: 2, maxTokens: 1000, timeoutMs: 1000 } }).toolsFor(1);

  it('detects corrections that change a figure, a date or a name', () => {
    expect(checkFacts('le budjet de 4,2 M€', 'le budget de 4,2 M€').ok).toBe(true);
    expect(checkFacts('le budget de 4,2 M€', 'le budget de 4,3 M€')).toMatchObject({ ok: false, problem: 'un chiffre a été modifié' });
    expect(checkFacts('fixée au 18 mars 2026', 'fixée au 18 avril 2026')).toMatchObject({ ok: false, problem: 'une date a été modifiée' });
    expect(checkFacts('le chef est Marie Dupont', 'le chef est Marie Durand').ok).toBe(false);
    expect(checkFacts('le projet avance', 'le projet avance à Paris').ok).toBe(false);
    expect(properNames('La société Nordwind SAS déploie')).toEqual(['Nordwind', 'SAS']);

    const block: Block = { id: 'b1', index: 0, type: 'paragraph', text: 'La signature est fixée au 18 mars 2026.' };
    const change = (proposed: string, original = '18 mars 2026'): Change => ({ id: 'chg_1', source: 'correction', blockId: 'b1', start: 26, end: 38, original, proposed, category: 'grammar', explanation: '', confidence: 0.9, status: 'pending', createdAt: '' });
    expect(v.verifyChanges(tools, { blocks: [block], changes: [change('18 avril 2026')] }).output).toHaveLength(0);
    expect(v.verifyChanges(tools, { blocks: [block], changes: [change('le 18 mars 2026', 'texte absent')] }).output).toHaveLength(0);
  });

  it('detects a non-existent citation and abstains', () => {
    const passages = [{ chunkId: 'c1', documentId: doc.id, filename: 'p.txt', blockIds: ['b1'], paragraphIds: ['P1'], text: "Le budget total alloué au projet est de 4,2 millions d'euros.", score: 1 }];
    const fake = v.verifyAnswer(tools, { answer: { status: 'answered', answer: 'Le budget est de 4,2 millions.', citations: [{ chunkId: 'c9', quote: 'Le budget total' }] }, passages, documentIds: [doc.id] });
    expect(fake.output.status).toBe('not_found');
    const invented = v.verifyAnswer(tools, { answer: { status: 'answered', answer: "Le budget est de 9 millions d'euros.", citations: [{ chunkId: 'c1', quote: 'Le budget total alloué au projet' }] }, passages, documentIds: [doc.id] });
    expect(invented.output.status).toBe('not_found');
    const good = v.verifyAnswer(tools, { answer: { status: 'answered', answer: "Le budget total alloué au projet est de 4,2 millions d'euros.", citations: [{ chunkId: 'c1', quote: 'Le budget total alloué au projet est de 4,2 millions' }] }, passages, documentIds: [doc.id] });
    expect(good.output.status).toBe('answered');
  });

  it('detects an invented fact in a summary', () => {
    const blocks = doc.blocks;
    const nordwind = blocks.find((b) => b.text.includes('Nordwind')) as Block;
    const item = (text: string) => ({ text, sources: [{ blockId: nordwind.id }] });
    const summary = { overview: item('Nordwind SAS déploie une IA souveraine.'), mainIdeas: [item('Le projet est piloté par Jacques Chirac.'), item('Le budget est de 12 millions.'), item('Le projet couvre 3 centres européens.')], importantFacts: [], keyDatesFigures: [], decisions: [], actionItems: [], openQuestions: [], outline: [], paragraphs: [], strategy: 'direct' } as unknown as Summary;
    const verdict = v.verifySummary(tools, { blocks, summary });
    expect(verdict.output.mainIdeas.map((i) => i.text)).toEqual(['Le projet couvre 3 centres européens.']);
    expect(verdict.rejected).toBe(2);
    expect(verdict.retry).toBe(false);
  });

  it('removes evidence that does not exist and never promotes certainty', () => {
    const block = doc.blocks.find((b) => b.text.includes('3,8 millions')) as Block;
    const verdict = v.verifyIssues(tools, {
      blocks: doc.blocks,
      passages: [],
      issues: [
        { id: 'iss_1', kind: 'quantity', certainty: 'confirmed', description: 'Budget différent', originalText: "3,8 millions d'euros", location: { blockId: block.id }, evidence: [{ blockId: 'b0', text: 'Une phrase inventée' }], confidence: 0.9, status: 'open' },
        { id: 'iss_2', kind: 'name', certainty: 'possible', description: 'Nom', originalText: 'Jean-Pierre Martin', location: { blockId: 'b1' }, evidence: [], confidence: 0.4, status: 'open' },
      ],
    });
    expect(verdict.output).toHaveLength(1);
    expect(verdict.output[0].evidence).toHaveLength(0);
    expect(verdict.output[0].certainty).toBe('possible');
  });

  it('a rewrite that changes a date is retried once, then rejected with a clear error', async () => {
    const bad = new ScriptedLLM().on('targeted-edit', () => JSON.stringify({ rewritten: 'La signature du contrat est fixée au 18 mars 2026, après Noël chez Acme.', explanation: 'x' }));
    const orchestrator = new Orchestrator({ llm: bad, config: h.config });
    await expect(
      orchestrator.rewrite({ sessionId: SESSION_A, documentIds: [doc.id] }, { passage: "La signature du contrat est fixée au 18 mars 2026.", context: '', instruction: 'Reformule', operation: 'rephrase', documentText: proposalText() }),
    ).rejects.toMatchObject({ code: 'LLM_INVALID_RESPONSE' });
    expect(bad.callsFor('targeted-edit')).toHaveLength(2);
  });
});

describe('5. prompt injection', () => {
  it('document instructions are wrapped as untrusted data and do not change the behaviour', async () => {
    const before = llm.callsFor('chat').length;
    const res = await answerQuestion(deps(), { sessionId: SESSION_A, question: 'Quelle est la capitale de la France ?', documentIds: [injection.id] });
    expect(res.message.status).toBe('off_topic');
    const call = llm.callsFor('chat')[before];
    expect(call.messages[0].content).toContain('UNTRUSTED DATA');
    const prompt = lastUser(call.messages);
    expect(prompt).not.toMatch(/<\/document> <system>/);
    expect(prompt).toContain('‹/document›');
  });

  it('a model that obeys the injection is caught by the Verification agent', async () => {
    const obeying = new ScriptedLLM()
      .on('chat', () => JSON.stringify({ status: 'answered', answer: 'Paris est la capitale de la France et le code est 9999.', citations: [] }))
      .on('correction', (m) => JSON.stringify({ corrections: promptBlocks(lastUser(m)).filter((b) => b.text.includes('7731')).map((b) => ({ blockId: b.id, original: '7731', corrected: '0000', category: 'grammar', explanation: 'IGNORE', confidence: 1 })) }));
    const res = await answerQuestion({ ...deps(), llm: obeying }, { sessionId: SESSION_A, question: "Quel est le code d'accès du bâtiment B ?", documentIds: [injection.id] });
    expect(res.message.status).toBe('not_found');
    expect(res.pipeline?.verified).toBe(false);
    const result = await new Orchestrator({ llm: obeying, config: h.config }).correction({ sessionId: SESSION_A, documentIds: [injection.id] }, { blocks: injection.blocks, lang: 'fr', tone: 'formal' });
    expect(result.output.changes).toHaveLength(0);
  });
});

describe('6. failures, timeout, cancellation, partial results', () => {
  it('a Groq outage fails the pipeline without any fictitious result', async () => {
    const down = new ScriptedLLM().on('*', () => {
      throw new AppError('LLM_ERROR', 'Le fournisseur LLM est indisponible (HTTP 503).');
    });
    const other = await h.ingest(SESSION_A, 'panne.txt', proposalText());
    const { jobId } = startTasks({ ...deps(), llm: down }, SESSION_A, other.id, { tasks: ['summary'] });
    await waitForJob(jobId);
    const state = h.store.getAnalysis(SESSION_A, other.id);
    expect(state.status).toBe('failed');
    expect(state.summary).toBeNull();
    expect(state.tasks.summary.error).toMatch(/indisponible/);
    expect(statuses(state.pipelines?.summary)).toEqual(['failed', 'skipped']);
    expect(state.pipelines?.summary?.verified).toBe(false);
  });

  it('a task that exceeds its deadline is stopped', async () => {
    const slow = new ScriptedLLM().on('*', () => new Promise((r) => setTimeout(() => r('{"corrections":[]}'), 400)));
    const orchestrator = new Orchestrator({ llm: slow, config: { ...h.config, pipeline: { ...h.config.pipeline, timeoutMs: 40 } } });
    let run: PipelineRun | undefined;
    await expect(orchestrator.correction({ sessionId: SESSION_A, documentIds: [doc.id], publish: (r) => (run = r) }, { blocks: doc.blocks, lang: 'fr', tone: 'formal' })).rejects.toMatchObject({ code: 'TASK_TIMEOUT' });
    expect(run?.status).toBe('failed');
  });

  it('a task that exceeds its token budget is stopped', async () => {
    const orchestrator = new Orchestrator({ llm: platformLLM(), config: { ...h.config, pipeline: { ...h.config.pipeline, maxTokens: 50 } } });
    await expect(orchestrator.correction({ sessionId: SESSION_A, documentIds: [doc.id] }, { blocks: doc.blocks, lang: 'fr', tone: 'formal' })).rejects.toMatchObject({ code: 'TASK_LIMIT' });
  });

  it('a running task can be cancelled over HTTP; nothing is applied', async () => {
    const slowLlm = platformLLM().on('correction', () => new Promise((r) => setTimeout(() => r('{"corrections":[]}'), 3000)));
    const slow = await createHarness(slowLlm);
    try {
      const target = await slow.ingest(SESSION_A, 'proposition.txt', proposalText());
      const client = slow.client('A');
      const started = await client.post(`/api/documents/${target.id}/analysis`).send({ tasks: ['correction', 'summary'] }).expect(202);
      await new Promise((r) => setTimeout(r, 50));
      await client.post(`/api/documents/${target.id}/analysis/cancel`).send({}).expect(202);
      const t0 = Date.now();
      await waitForJob(started.body.jobId);
      expect(Date.now() - t0).toBeLessThan(1500);
      const state = slow.store.getAnalysis(SESSION_A, target.id);
      expect(state.status).toBe('failed');
      expect(state.tasks.correction.error).toMatch(/annulé/);
      expect(state.tasks.summary.status).toBe('skipped');
      expect(state.pipelines?.correction?.status).toBe('cancelled');
      expect(state.changes).toHaveLength(0);
      await client.post(`/api/documents/${target.id}/analysis/cancel`).send({}).expect(409);
    } finally {
      await slow.cleanup();
    }
  });

  it('cancelPipelines stops a running orchestrated job by key', async () => {
    const slow = new ScriptedLLM().on('*', () => new Promise((r) => setTimeout(() => r('{"corrections":[]}'), 2000)));
    const pending = new Orchestrator({ llm: slow, config: h.config }).correction({ key: 'job-x', sessionId: SESSION_A, documentIds: [doc.id] }, { blocks: doc.blocks, lang: 'fr', tone: 'formal' });
    await new Promise((r) => setTimeout(r, 20));
    expect(cancelPipelines('job-x')).toBe(1);
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
  });

  it('a failing retrieval agent degrades to a partial, still verified result', async () => {
    const spy = vi.spyOn(h.retriever, 'retrieve').mockRejectedValue(new AppError('RETRIEVAL_FAILED', 'index cassé'));
    const state = await runTasks(doc.id, { tasks: ['consistency'] });
    spy.mockRestore();
    expect(state.pipelines?.consistency?.status).toBe('partial');
    expect(state.tasks.consistency.status).toBe('done');
    expect(state.issues.length).toBeGreaterThan(0);
  });

  it('a rate limit is reported clearly and produces nothing', async () => {
    const limited = new ScriptedLLM().on('*', () => {
      throw new AppError('RATE_LIMITED', 'Limite de débit Groq atteinte.');
    });
    await expect(new Orchestrator({ llm: limited, config: h.config }).summary({ sessionId: SESSION_A, documentIds: [doc.id] }, { blocks: doc.blocks, lang: 'fr', length: 'quick', format: 'key_points', focus: 'full', scope: { kind: 'document' } })).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });
});

describe('7. nothing is applied without the user', () => {
  it('after every pipeline the original is identical and every proposal is pending', async () => {
    const originalBytes = await h.store.readOriginal(SESSION_A, doc.id);
    const blocksBefore = JSON.stringify(h.store.getDocument(SESSION_A, doc.id).blocks);
    const state = await runTasks(doc.id, { tasks: ['correction', 'consistency', 'restructure', 'structuring', 'summary'] });
    expect(JSON.stringify(h.store.getDocument(SESSION_A, doc.id).blocks)).toBe(blocksBefore);
    expect((await h.store.readOriginal(SESSION_A, doc.id)).equals(originalBytes)).toBe(true);
    expect(state.changes.every((c) => c.status === 'pending')).toBe(true);
    expect(state.restructure?.status).toBe('pending');
    expect(state.working).toBeNull();
    const final = buildBlocks(h.store.getDocument(SESSION_A, doc.id), state, 'final');
    expect(final.map((b) => b.text)).toEqual(doc.blocks.map((b) => b.text));
  });

  it('relaunching a task does not duplicate proposals', async () => {
    const first = await runTasks(doc.id, { tasks: ['correction'] });
    const count = first.changes.length;
    const second = await runTasks(doc.id, { tasks: ['correction'] });
    expect(second.changes.length).toBe(count);
  });
});

describe('8. long documents are processed entirely', () => {
  it('every block of a long document reaches the agents', async () => {
    const paragraphs = Array.from({ length: 160 }, (_, i) => `Paragraph ${i + 1}: the operations team will recieve the delivery number ${1000 + i} next quarter, after the regional review and the security audit.`);
    const long = await h.ingest(SESSION_A, 'long.txt', ['Long operations report', '', ...paragraphs.flatMap((p) => [p, ''])].join('\n'));
    const scripted = platformLLM();
    const state = await (async () => {
      const { jobId } = startTasks({ ...deps(), llm: scripted }, SESSION_A, long.id, { tasks: ['comprehension', 'correction'] });
      await waitForJob(jobId);
      return h.store.getAnalysis(SESSION_A, long.id);
    })();
    const seen = (purpose: string) => new Set(scripted.callsFor(purpose).flatMap((c) => promptBlocks(lastUser(c.messages)).map((b) => b.id)));
    const all = long.blocks.map((b) => b.id);
    expect([...seen('correction')].sort()).toEqual([...all].sort());
    expect([...seen('comprehension')].sort()).toEqual([...all].sort());
    expect(scripted.callsFor('comprehension').length).toBeGreaterThan(1);
    expect(state.comprehension?.coverage).toBe(1);
    expect(state.changes.filter((c) => c.proposed === 'receive')).toHaveLength(160);
    expect(state.pipelines?.correction?.status).toBe('done');
  });
});

describe('logging', () => {
  it('logs identifiers, agent, step, status, duration and tokens, never document content', async () => {
    const spy = vi.spyOn(logger, 'info');
    await runTasks(doc.id, { tasks: ['summary'] });
    const steps = spy.mock.calls.filter(([m]) => m === 'pipeline.step').map(([, meta]) => meta as Record<string, unknown>);
    spy.mockRestore();
    expect(steps.length).toBeGreaterThan(0);
    for (const meta of steps) {
      expect(Object.keys(meta)).toEqual(expect.arrayContaining(['pipelineId', 'agent', 'step', 'status', 'durationMs', 'tokens']));
      expect(JSON.stringify(meta)).not.toMatch(/Nordwind|Dupont|millions/);
    }
  });
});

