import type { Passage } from './contracts.js';
import type { AgentTools } from './runtime.js';

type SearchIn = { queries: string[]; k: number };

export function retrievalAgent() {
  return {
    async search(tools: AgentTools, input: SearchIn): Promise<{ results: { query: string; passages: Passage[] }[] }> {
      const queries = [...new Set(input.queries.map((q) => q.trim()).filter(Boolean))];
      const results = await Promise.all(queries.map(async (query) => ({ query, passages: await tools.search(query, input.k) })));
      return { results };
    },
  };
}
