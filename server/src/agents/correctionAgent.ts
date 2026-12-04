import { runCorrectionTask } from '../intelligence/tasks/correction.js';
import { runTargetedEdit } from '../intelligence/tasks/targeted.js';
import type { TargetedOperation, Tone } from '../types.js';
import type { AgentEnv, DocumentInput } from './analysisAgent.js';
import type { AgentTools } from './runtime.js';

export function correctionAgent(env: AgentEnv) {
  return {
    correct(tools: AgentTools, input: DocumentInput & { tone: Tone }) {
      return runCorrectionTask(input.blocks, input.tone, {
        llm: tools.llm,
        lang: input.lang,
        concurrency: env.concurrency,
        ...(input.instructions ? { instructions: input.instructions } : {}),
        ...(env.onProgress ? { onProgress: env.onProgress } : {}),
      });
    },

    async rewrite(tools: AgentTools, input: { passage: string; context: string; instruction: string; operation: TargetedOperation }): Promise<{ rewritten: string; explanation: string }> {
      const { after, explanation } = await runTargetedEdit(tools.llm, {
        blockText: input.passage,
        instruction: input.instruction,
        operation: input.operation,
        context: input.context,
        documentText: `${input.context}\n${input.passage}`,
      });
      return { rewritten: after, explanation };
    },
  };
}
