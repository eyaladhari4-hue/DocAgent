import { AppError } from '../errors.js';
import { regenerateReportSection, runReportTask, type ReportSource } from '../intelligence/tasks/report.js';
import { buildOverview, documentStats, OVERVIEW_CHAR_BUDGET, qualityScore, runComprehensionTask } from '../intelligence/tasks/comprehension.js';
import { runRestructureTask } from '../intelligence/tasks/restructure.js';
import { splitIntoSections, type TaskContext } from '../intelligence/tasks/shared.js';
import { runStructuringTask } from '../intelligence/tasks/structuring.js';
import { runSummaryTask } from '../intelligence/tasks/summary.js';
import { composeAnswer } from '../rag/chat.js';
import type { Block, Comprehension, OverviewFinding, Scope, SummaryFocus, SummaryFormat, SummaryLength } from '../types.js';
import { settleLimit } from '../util/concurrency.js';
import type { Passage } from './contracts.js';
import type { AgentTools } from './runtime.js';

export interface DocumentInput {
  blocks: Block[];
  lang: 'fr' | 'en';
  instructions?: string;
}

export interface AgentEnv {
  concurrency: number;
  onProgress?: (progress: number, detail?: string) => void;
}

const taskContext = (tools: AgentTools, env: AgentEnv, input: { lang: 'fr' | 'en'; instructions?: string }): TaskContext => ({
  llm: tools.llm,
  lang: input.lang,
  concurrency: env.concurrency,
  ...(input.instructions ? { instructions: input.instructions } : {}),
  ...(env.onProgress ? { onProgress: env.onProgress } : {}),
});

export function splitOversized(blocks: Block[], budget: number): Block[] {
  return blocks.flatMap((b) => {
    if (b.text.length <= budget) return [b];
    const parts: Block[] = [];
    for (let at = 0; at < b.text.length; at += budget) parts.push({ ...b, text: b.text.slice(at, at + budget) });
    return parts;
  });
}

function mergeFindings(lists: OverviewFinding[][], max: number): OverviewFinding[] {
  const seen = new Set<string>();
  const out: OverviewFinding[] = [];
  for (const finding of lists.flat()) {
    const key = `${finding.blockId}|${finding.excerpt}|${finding.detail}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(finding);
    if (out.length >= max) break;
  }
  return out;
}

export function analysisAgent(env: AgentEnv) {
  return {
    async overview(tools: AgentTools, input: DocumentInput): Promise<{ result: Comprehension; dropped: number }> {
      const ctx = taskContext(tools, env, input);
      const pieces = splitOversized(input.blocks, OVERVIEW_CHAR_BUDGET - 200);
      const sections = splitIntoSections(pieces, OVERVIEW_CHAR_BUDGET - 200);
      if (sections.length <= 1) {
        const single = await runComprehensionTask(pieces, ctx);
        const stats = documentStats(input.blocks);
        const result = { ...single.result, stats, quality: qualityScore(stats, single.result.errors.count, single.result.structure.count, single.result.coherence.count), coverage: 1 };
        return { result, dropped: single.dropped };
      }
      let done = 0;
      const results = await settleLimit(sections, env.concurrency, async (section) => {
        const part = await runComprehensionTask(section.blocks, { ...ctx, onProgress: undefined });
        done++;
        env.onProgress?.(done / sections.length, `Bloc ${done}/${sections.length}`);
        return { section, part };
      });
      const ok = results.flatMap((r) => (r.ok ? [r.value] : []));
      if (ok.length === 0) {
        const first = results[0];
        throw first && !first.ok ? first.error : new AppError('LLM_ERROR', 'Analyse impossible.');
      }
      const first = ok[0].part.result;
      const merged = buildOverview(input.blocks, input.blocks, {
        documentType: first.documentType,
        summary: first.summary,
        errors: { count: ok.reduce((n, r) => n + r.part.result.errors.count, 0), examples: [] },
        structure: { count: ok.reduce((n, r) => n + r.part.result.structure.count, 0), suggestions: [] },
        coherence: { count: ok.reduce((n, r) => n + r.part.result.coherence.count, 0), issues: [] },
      });
      const analysedChars = ok.reduce((n, r) => n + r.section.blocks.reduce((m, b) => m + b.text.length, 0), 0);
      const totalChars = pieces.reduce((n, b) => n + b.text.length, 0) || 1;
      const result: Comprehension = {
        ...merged.result,
        errors: { count: merged.result.errors.count, examples: mergeFindings(ok.map((r) => r.part.result.errors.examples), 5) },
        structure: { count: merged.result.structure.count, suggestions: mergeFindings(ok.map((r) => r.part.result.structure.suggestions), 5) },
        coherence: { count: merged.result.coherence.count, issues: mergeFindings(ok.map((r) => r.part.result.coherence.issues), 5) },
        coverage: Math.min(1, Math.round((analysedChars / totalChars) * 100) / 100),
      };
      return { result, dropped: ok.reduce((n, r) => n + r.part.dropped, 0) };
    },

    summarize(tools: AgentTools, input: DocumentInput & { length: SummaryLength; format: SummaryFormat; focus: SummaryFocus; scope: Scope }) {
      return runSummaryTask(input.blocks, taskContext(tools, env, input), { length: input.length, format: input.format, focus: input.focus, scope: input.scope });
    },

    structure(tools: AgentTools, input: DocumentInput) {
      return runStructuringTask(input.blocks, taskContext(tools, env, input));
    },

    restructure(tools: AgentTools, input: DocumentInput & { revision: number }) {
      return runRestructureTask(input.blocks, input.revision, taskContext(tools, env, input));
    },

    answer(tools: AgentTools, input: { question: string; catalogue: string; history: string; passages: Passage[] }) {
      return composeAnswer(tools.llm, input);
    },

    report(tools: AgentTools, input: { sources: ReportSource[]; title?: string; instructions: string }) {
      return runReportTask(tools.llm, input.sources, {
        title: input.title,
        instructions: input.instructions,
        concurrency: env.concurrency,
        ...(env.onProgress ? { onProgress: (p: number) => env.onProgress?.(p) } : {}),
      });
    },

    reportSection(tools: AgentTools, input: { sources: ReportSource[]; title: string; instructions: string; passages: Passage[] }) {
      return regenerateReportSection(
        tools.llm,
        input.sources,
        input.passages.map((p) => ({ documentId: p.documentId, blockIds: p.blockIds })),
        { title: input.title, instructions: input.instructions },
      );
    },
  };
}
