import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx|css)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('régression du code de l’interface', () => {
  const sources = files(ROOT).map((path) => ({ path, text: readFileSync(path, 'utf8') }));

  it('ne contient plus aucune trace d’architecture multi-agents, de déploiement 3D ni d’historique de versions', () => {
    for (const { path, text } of sources) {
      expect(text, path).not.toMatch(/\bagents?\b|Agent[A-Z]|AgentName|deploy|DeployView|HistoryView|saveVersion|versions\b/i);
    }
  });

  it('ne contient aucun commentaire de code', () => {
    for (const { path, text } of sources) {
      const stripped = text.replace(/(['"`])(?:\\.|(?!\1)[^\\\n])*\1/g, '""');
      expect(stripped, path).not.toMatch(/(^|[^:\w])\/\/(?!\/)|\/\*|\{\s*\/\*/m);
    }
  });
});
