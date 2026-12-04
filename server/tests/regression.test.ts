import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? files(full) : full.endsWith('.ts') ? [full] : [];
  });

const SRC = join(import.meta.dirname, '..', 'src');

describe('regression: central service with supervised pipelines', () => {
  it('has no activity or version-history code', () => {
    for (const file of files(SRC)) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/logActivity|DocumentVersion|restoreVersion|\/api\/activity|\/versions/i);
    }
  });

  it('keeps the agents confined to src/agents, behind the single orchestrator', () => {
    const agentFiles = files(join(SRC, 'agents')).map((f) => f.split(/[\\/]/).pop());
    expect(agentFiles.sort()).toEqual(['analysisAgent.ts', 'contracts.ts', 'correctionAgent.ts', 'orchestrator.ts', 'retrievalAgent.ts', 'runtime.ts', 'verificationAgent.ts']);
    for (const file of files(SRC).filter((f) => !f.includes(`${join('src', 'agents')}`))) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/from '\.\.?\/(?:\.\.\/)?agents\/(?!orchestrator\.js)/);
    }
    for (const entry of ['intelligence/documentIntelligenceService.ts', 'intelligence/reportJobs.ts', 'rag/chat.ts', 'http/app.ts']) {
      expect(readFileSync(join(SRC, entry), 'utf8'), entry).toMatch(/from '\.\.\/agents\/orchestrator\.js'/);
    }
    expect(readFileSync(join(SRC, 'http', 'app.ts'), 'utf8')).not.toMatch(/runTargetedEdit|runCorrectionTask|runSummaryTask|runConsistencyTask/);
  });

  it('has no comments in the source code', () => {
    for (const file of files(SRC)) {
      const text = readFileSync(file, 'utf8').replace(/(['"`])(?:\\.|(?!\1)[^\\])*\1/g, '""');
      expect(text, file).not.toMatch(/(^|[^:])\/\/(?!\/)|\/\*/m);
    }
  });
});
