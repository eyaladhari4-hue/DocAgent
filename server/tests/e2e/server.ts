import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createPlatform } from '../../src/bootstrap.js';
import { loadConfig } from '../../src/config.js';
import { FakeClamd } from '../helpers/fakeClamd.js';
import { createApp } from '../../src/http/app.js';
import { HashingEmbedder } from '../../src/rag/embeddings.js';
import { Retriever } from '../../src/rag/retriever.js';
import { Store } from '../../src/store/store.js';
import { platformLLM, type Handler } from '../helpers/scriptedLlm.js';

const dataDir = await mkdtemp(join(tmpdir(), 'docagent-e2e-'));
const clamd = new FakeClamd();
const clamdPort = await clamd.start();
const base = loadConfig();
const config = { ...base, dataDir, db: { path: join(dataDir, 'docuhero.sqlite'), backupDir: join(dataDir, 'backups') }, security: { ...base.security, quarantineDir: join(dataDir, 'quarantine'), clamd: { host: '127.0.0.1', port: clamdPort, timeoutMs: 2000, retries: 1, maxStreamBytes: 25 * 1024 * 1024 } } };
const platform = await createPlatform(config, { mailer: null });
const store = new Store(dataDir);
await store.init();
const llm = platformLLM();
for (const purpose of ['comprehension', 'correction', 'consistency', 'structuring', 'restructure', 'summary', 'report', 'chat']) {
  const original = (llm as unknown as { handlers: Map<string, Handler> }).handlers.get(purpose)!;
  llm.on(purpose, async (m, o) => {
    await new Promise((r) => setTimeout(r, purpose === 'chat' ? 400 : 1500));
    return original(m, o);
  });
}
const app = createApp({ config, store, llm, retriever: new Retriever(store, new HashingEmbedder()), auth: platform.auth, oauth: platform.oauth, security: platform.security, staticDir: resolve(import.meta.dirname, '../../../web/dist') });
const port = Number(process.env.E2E_PORT ?? 8799);
app.listen(port, () => console.log(`e2e server on http://localhost:${port}`));
