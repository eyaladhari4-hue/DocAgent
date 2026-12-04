import { runConsistencyTask } from '../intelligence/tasks/consistency.js';
import { verifyReportItem, type ReportOutput, type ReportSource } from '../intelligence/tasks/report.js';
import { locateQuote, numbersSupported, sourceRef } from '../intelligence/tasks/shared.js';
import { verifyAnswer } from '../rag/chat.js';
import type { Chunk } from '../rag/chunker.js';
import type { Block, Change, ChatCitation, Comprehension, ConsistencyIssue, OverviewFinding, ReportItem, RestructureProposal, StructuredData, Summary, SummaryItem } from '../types.js';
import { extractNumbers, findAllTolerant, splitSentences } from '../util/text.js';
import type { Passage, Verdict } from './contracts.js';
import type { AgentEnv, DocumentInput } from './analysisAgent.js';
import type { AgentTools } from './runtime.js';

const MONTHS = [
  'janvier', 'fevrier', 'mars', 'avril', 'mai', 'juin', 'juillet', 'aout', 'septembre', 'octobre', 'novembre', 'decembre',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
];

const fold = (text: string): string => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const words = (text: string): string[] => text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? [];

function months(text: string): string[] {
  return words(fold(text)).filter((w) => MONTHS.includes(w)).sort();
}

export function properNames(text: string): string[] {
  const out: string[] = [];
  const re = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;
  let match: RegExpExecArray | null;
  let first = true;
  while ((match = re.exec(text)) !== null) {
    const token = match[0];
    const before = text.slice(Math.max(0, match.index - 3), match.index);
    const sentenceStart = first || /[.!?:;\n«"“(]\s*$/.test(before);
    first = false;
    if (sentenceStart) continue;
    if (/^\p{Lu}/u.test(token) && token.length > 1) out.push(token);
  }
  return out;
}

export interface FactCheck {
  ok: boolean;
  problem?: string;
}

export function checkFacts(before: string, after: string, allowedSource?: string): FactCheck {
  const beforeNumbers = extractNumbers(before).sort();
  const afterNumbers = extractNumbers(after).sort();
  if (allowedSource === undefined) {
    if (beforeNumbers.length !== afterNumbers.length || beforeNumbers.some((n, i) => n !== afterNumbers[i])) return { ok: false, problem: 'un chiffre a été modifié' };
  } else {
    if (!beforeNumbers.every((n) => afterNumbers.includes(n))) return { ok: false, problem: 'un chiffre a été retiré' };
    if (!numbersSupported(after, `${before}\n${allowedSource}`)) return { ok: false, problem: 'un chiffre absent du document a été ajouté' };
  }
  const monthsBefore = months(before);
  const monthsAfter = months(after);
  if (allowedSource === undefined ? monthsBefore.join() !== monthsAfter.join() : !monthsBefore.every((m) => monthsAfter.includes(m))) {
    return { ok: false, problem: 'une date a été modifiée' };
  }
  const reference = fold(`${before}\n${allowedSource ?? ''}`);
  const afterFolded = fold(after);
  for (const name of properNames(before)) {
    if (!afterFolded.includes(fold(name))) return { ok: false, problem: `le nom « ${name} » a disparu` };
  }
  for (const name of properNames(after)) {
    if (!reference.includes(fold(name))) return { ok: false, problem: `le nom « ${name} » est absent du document` };
  }
  return { ok: true };
}

export function itemGrounded(text: string, sourceText: string, documentText: string): FactCheck {
  if (!numbersSupported(text, sourceText) && !numbersSupported(text, documentText)) return { ok: false, problem: 'chiffre absent du document' };
  const doc = fold(documentText);
  for (const name of properNames(text)) {
    if (!doc.includes(fold(name))) return { ok: false, problem: `nom « ${name} » absent du document` };
  }
  return { ok: true };
}

function verdict<T>(output: T, kept: number, problems: string[], retry = false): Verdict<T> {
  return { output, kept, rejected: problems.length, problems: problems.slice(0, 20), retry };
}

function keyFacts(text: string): string[] {
  return [...new Set([...extractNumbers(text).filter((n) => n.replace(/\D/g, '').length >= 2), ...properNames(text).filter((n) => n.length >= 3)])];
}

export function evidenceFromPassages(blocks: Block[], passages: Passage[], subject: string, exclude: string, max = 2): (ReturnType<typeof sourceRef> & { text: string })[] {
  const facts = keyFacts(subject);
  if (facts.length === 0) return [];
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const out: (ReturnType<typeof sourceRef> & { text: string })[] = [];
  for (const passage of passages) {
    for (const id of passage.blockIds) {
      const block = byId.get(id);
      if (!block || block.id === exclude || out.some((e) => e.blockId === block.id)) continue;
      const sentence = splitSentences(block.text).find((s) => facts.some((f) => s.includes(f)) || keyFacts(s).some((f) => facts.includes(f)));
      if (!sentence || findAllTolerant(block.text, sentence).length === 0) continue;
      out.push({ ...sourceRef(block), text: sentence });
      if (out.length >= max) return out;
    }
  }
  return out;
}


export function verificationAgent(env: AgentEnv) {
  return {
    checkConsistency(tools: AgentTools, input: DocumentInput) {
      return runConsistencyTask(input.blocks, {
        llm: tools.llm,
        lang: input.lang,
        concurrency: env.concurrency,
        ...(input.instructions ? { instructions: input.instructions } : {}),
        ...(env.onProgress ? { onProgress: env.onProgress } : {}),
      });
    },

    verifyChanges(_tools: AgentTools, input: { blocks: Block[]; changes: Change[] }): Verdict<Change[]> {
      const byId = new Map(input.blocks.map((b) => [b.id, b]));
      const problems: string[] = [];
      const reject = (message: string): false => {
        problems.push(message);
        return false;
      };
      const kept = input.changes.filter((c) => {
        const block = byId.get(c.blockId);
        if (!block) return reject(`${c.id} : paragraphe inexistant`);
        if (block.text.slice(c.start, c.end) !== c.original) return reject(`${c.id} : extrait introuvable à la position indiquée`);
        const facts = checkFacts(c.original, c.proposed);
        return facts.ok || reject(`${c.id} : ${facts.problem}`);
      });
      return verdict(kept, kept.length, problems);
    },

    verifyRewrite(_tools: AgentTools, input: { passage: string; rewritten: string; operation: string; documentText: string }): Verdict<{ rewritten: string }> {
      const facts = input.operation === 'expand' ? checkFacts(input.passage, input.rewritten, input.documentText) : checkFacts(input.passage, input.rewritten);
      if (!facts.ok) return verdict({ rewritten: '' }, 0, [facts.problem ?? 'fait modifié'], true);
      return verdict({ rewritten: input.rewritten }, 1, []);
    },

    verifyIssues(_tools: AgentTools, input: { blocks: Block[]; issues: ConsistencyIssue[]; passages: Passage[] }): Verdict<ConsistencyIssue[]> {
      const problems: string[] = [];
      const kept: ConsistencyIssue[] = [];
      for (const issue of input.issues) {
        const anchor = locateQuote(input.blocks, issue.originalText, issue.location.blockId);
        if (!anchor) {
          problems.push(`${issue.id} : citation introuvable dans le document`);
          continue;
        }
        const evidence = issue.evidence.filter((e) => locateQuote(input.blocks, e.text, e.blockId));
        if (evidence.length < issue.evidence.length) problems.push(`${issue.id} : ${issue.evidence.length - evidence.length} preuve(s) inexistante(s) retirée(s)`);
        const found = evidenceFromPassages(input.blocks, input.passages, `${issue.originalText} ${issue.description}`, anchor.block.id).filter(
          (e) => !evidence.some((x) => x.blockId === e.blockId),
        );
        const merged = [...evidence, ...found].slice(0, 4);
        const needsProof = issue.kind === 'contradiction' || issue.kind === 'date' || issue.kind === 'quantity' || issue.kind === 'name';
        const certainty: ConsistencyIssue['certainty'] = issue.certainty === 'confirmed' && needsProof && evidence.length === 0 ? 'possible' : issue.certainty;
        kept.push({ ...issue, location: sourceRef(anchor.block), originalText: anchor.block.text.slice(anchor.start, anchor.end), evidence: merged, certainty });
      }
      return verdict(kept, kept.length, problems.filter((p) => p.includes('introuvable')));
    },

    verifyOverview(_tools: AgentTools, input: { blocks: Block[]; overview: Comprehension; passages: Passage[] }): Verdict<Comprehension> {
      const problems: string[] = [];
      const drop = (message: string): OverviewFinding[] => {
        problems.push(message);
        return [];
      };
      const check = (list: OverviewFinding[], requireExcerpt: boolean, attach: boolean): OverviewFinding[] =>
        list.flatMap((f) => {
          if (!f.excerpt) return requireExcerpt ? drop('extrait manquant') : [f];
          const hit = locateQuote(input.blocks, f.excerpt, f.blockId);
          if (!hit) return drop(`extrait « ${f.excerpt.slice(0, 40)} » introuvable`);
          const evidence = attach ? evidenceFromPassages(input.blocks, input.passages, `${f.excerpt} ${f.detail}`, hit.block.id) : [];
          return [{ ...f, blockId: hit.block.id, excerpt: hit.block.text.slice(hit.start, hit.end), ...(evidence.length ? { evidence } : {}) }];
        });
      const errors = check(input.overview.errors.examples, true, false);
      const structure = check(input.overview.structure.suggestions, false, false);
      const coherence = check(input.overview.coherence.issues, true, true);
      const removedCoherence = input.overview.coherence.issues.length - coherence.length;
      const output: Comprehension = {
        ...input.overview,
        errors: { count: input.overview.errors.count, examples: errors },
        structure: { count: input.overview.structure.count, suggestions: structure },
        coherence: { count: Math.max(coherence.length, input.overview.coherence.count - removedCoherence), issues: coherence },
      };
      return verdict(output, errors.length + structure.length + coherence.length, problems);
    },

    verifySummary(_tools: AgentTools, input: { blocks: Block[]; summary: Summary }): Verdict<Summary> {
      const byId = new Map(input.blocks.map((b) => [b.id, b]));
      const documentText = input.blocks.map((b) => b.text).join('\n');
      const problems: string[] = [];
      let kept = 0;
      const check = (item: SummaryItem): SummaryItem | null => {
        const sources = item.sources.filter((s) => byId.has(s.blockId));
        if (item.sources.length > 0 && sources.length === 0) {
          problems.push(`sources inexistantes pour « ${item.text.slice(0, 40)} »`);
          return null;
        }
        const grounded = itemGrounded(item.text, sources.map((s) => byId.get(s.blockId)?.text ?? '').join('\n'), documentText);
        if (!grounded.ok) {
          problems.push(`${grounded.problem} : « ${item.text.slice(0, 40)} »`);
          return null;
        }
        kept++;
        return { ...item, sources };
      };
      const list = (items: SummaryItem[]) => items.map(check).filter((x): x is SummaryItem => x !== null);
      const overview = check(input.summary.overview);
      const output: Summary = {
        ...input.summary,
        overview: overview ?? input.summary.overview,
        mainIdeas: list(input.summary.mainIdeas),
        importantFacts: list(input.summary.importantFacts),
        keyDatesFigures: list(input.summary.keyDatesFigures),
        decisions: list(input.summary.decisions),
        actionItems: list(input.summary.actionItems),
        openQuestions: list(input.summary.openQuestions),
        outline: input.summary.outline.map((o) => ({ heading: o.heading, points: list(o.points) })).filter((o) => o.points.length > 0),
        paragraphs: list(input.summary.paragraphs),
      };
      return verdict(output, kept, problems, overview === null);
    },

    verifyStructure(_tools: AgentTools, input: { blocks: Block[]; data: StructuredData }): Verdict<StructuredData> {
      const problems: string[] = [];
      const entities = input.data.entities.filter((e) => {
        if (locateQuote(input.blocks, e.sourceText, e.blockId)) return true;
        problems.push(`entité « ${e.value.slice(0, 40)} » non sourcée`);
        return false;
      });
      const fields = input.data.fields.map((f) => {
        if (f.status !== 'found' || !f.sourceText) return f;
        if (locateQuote(input.blocks, f.sourceText, f.blockId)) return f;
        problems.push(`champ « ${f.name} » non sourcé`);
        return { ...f, status: 'uncertain' as const };
      });
      const ids = new Set(input.blocks.map((b) => b.id));
      const tables = input.data.tables.map((t) => ({ ...t, sourceBlockIds: t.sourceBlockIds.filter((id) => ids.has(id)) }));
      const lists = input.data.lists.map((l) => ({ ...l, sourceBlockIds: l.sourceBlockIds.filter((id) => ids.has(id)) }));
      return verdict({ ...input.data, entities, fields, tables, lists }, entities.length + fields.length, problems);
    },

    verifyRestructure(_tools: AgentTools, input: { blocks: Block[]; proposal: RestructureProposal }): Verdict<RestructureProposal> {
      const content = input.blocks.filter((b) => b.type !== 'heading');
      const ids = input.proposal.sections.flatMap((s) => s.blockIds);
      const problems: string[] = [];
      if (new Set(ids).size !== ids.length) problems.push('un paragraphe apparaît deux fois');
      const known = new Set(content.map((b) => b.id));
      if (ids.some((id) => !known.has(id))) problems.push('un paragraphe inexistant est référencé');
      if (content.some((b) => !ids.includes(b.id))) problems.push('un paragraphe a été omis');
      const bag = (texts: string[]) => words(texts.join(' ')).sort().join('\u0000');
      if (bag(content.map((b) => b.text)) !== bag(input.proposal.proposedBlocks.filter((b) => b.type !== 'heading').map((b) => b.text))) problems.push('le contenu des paragraphes a été modifié');
      return verdict(input.proposal, problems.length === 0 ? 1 : 0, problems, problems.length > 0);
    },

    verifyAnswer(
      _tools: AgentTools,
      input: { answer: { status: 'answered' | 'not_found' | 'off_topic'; answer: string; citations: { chunkId: string; quote: string }[] }; passages: Passage[]; documentIds: string[] },
    ): Verdict<{ status: 'answered' | 'not_found' | 'off_topic'; answer: string; citations: ChatCitation[] }> {
      if (input.answer.status !== 'answered') return verdict({ status: input.answer.status, answer: '', citations: [] }, 0, []);
      const allowed = new Set(input.documentIds);
      const chunks: Chunk[] = input.passages
        .filter((p) => allowed.has(p.documentId))
        .map((p) => ({ id: p.chunkId, sessionId: '', workspace: 'intelligence', documentId: p.documentId, filename: p.filename, paragraphIds: p.paragraphIds, blockIds: p.blockIds, text: p.text, ...(p.page !== undefined ? { page: p.page } : {}), ...(p.section !== undefined ? { section: p.section } : {}) }));
      const check = verifyAnswer(input.answer.answer, input.answer.citations, chunks);
      if (!check.ok) return verdict({ status: 'not_found' as const, answer: '', citations: [] }, 0, [check.reason ?? 'réponse non vérifiable'], true);
      const names = itemGrounded(input.answer.answer, check.citations.map((c) => c.quote).join('\n'), chunks.filter((c) => check.citations.some((x) => x.chunkId === c.id)).map((c) => c.text).join('\n'));
      if (!names.ok) return verdict({ status: 'not_found' as const, answer: '', citations: [] }, 0, [names.problem ?? 'réponse non vérifiable'], true);
      return verdict({ status: 'answered' as const, answer: input.answer.answer.trim(), citations: check.citations }, check.citations.length, []);
    },

    verifyReport(_tools: AgentTools, input: { report: Omit<ReportOutput, 'dropped'> & { dropped: number }; sources: ReportSource[] }): Verdict<ReportOutput> {
      const allowed = new Set(input.sources.map((s) => s.doc.id));
      const problems: string[] = [];
      let kept = 0;
      const recheck = (item: ReportItem | null): ReportItem | null => {
        if (!item) return null;
        const sources = item.sources.filter((s) => allowed.has(s.documentId));
        if (sources.length < item.sources.length) problems.push('source hors des documents sélectionnés retirée');
        const verified = verifyReportItem({ text: item.text, sources }, input.sources);
        kept++;
        return verified;
      };
      const list = (items: ReportItem[]) => items.map(recheck).filter((x): x is ReportItem => x !== null);
      const r = input.report;
      const output: ReportOutput = {
        ...r,
        executiveSummary: recheck(r.executiveSummary),
        context: list(r.context),
        sections: r.sections.map((s) => ({ ...s, paragraphs: list(s.paragraphs) })),
        findings: list(r.findings),
        extractedInformation: list(r.extractedInformation),
        inconsistencies: list(r.inconsistencies),
        pointsToVerify: list(r.pointsToVerify),
        conclusion: recheck(r.conclusion),
        recommendations: list(r.recommendations),
      };
      return verdict(output, kept, problems);
    },

    verifyParagraphs(_tools: AgentTools, input: { paragraphs: ReportItem[]; sources: ReportSource[] }): Verdict<ReportItem[]> {
      const allowed = new Set(input.sources.map((s) => s.doc.id));
      const output = input.paragraphs.map((p) => verifyReportItem({ text: p.text, sources: p.sources.filter((s) => allowed.has(s.documentId)) }, input.sources));
      return verdict(output, output.length, []);
    },
  };
}
