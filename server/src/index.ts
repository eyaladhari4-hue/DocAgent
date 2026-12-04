import { mkdir } from 'node:fs/promises';
import { runningJobs } from './intelligence/documentIntelligenceService.js';
import { createPlatform } from './bootstrap.js';
import { loadConfig } from './config.js';
import { SecurityWorker } from './security/worker.js';
import { createApp } from './http/app.js';
import { ConcurrencyLimitedProvider, OpenAICompatibleProvider } from './llm/provider.js';
import { createEmbedder, DeferredEmbedder } from './rag/embeddings.js';
import { Retriever } from './rag/retriever.js';
import { Store } from './store/store.js';
import { logger } from './util/logger.js';

async function main(): Promise<void> {
  const config = loadConfig();
  await mkdir(config.dataDir, { recursive: true });
  const store = new Store(config.dataDir);
  await store.init();

  const llm = new ConcurrencyLimitedProvider(
    new OpenAICompatibleProvider({
      apiKey: config.llm.apiKey,
      baseUrl: config.llm.baseUrl,
      model: config.llm.model,
      fastModel: config.llm.fastModel,
      timeoutMs: config.llm.timeoutMs,
      tokensPerMinute: config.llm.tokensPerMinute,
    }),
    config.llm.concurrency,
  );
  if (!llm.configured) logger.warn('llm.not_configured', { hint: 'Set GROQ_API_KEY in .env to enable analysis and chat.' });

  logger.info('embeddings.loading', { provider: config.embeddings.provider, model: config.embeddings.model });
  const embedder = new DeferredEmbedder(createEmbedder(config.embeddings));
  embedder.ready.then(
    (e) => logger.info('embeddings.active', { embedder: e.name }),
    (error) => logger.error('embeddings.failed', { error: String(error) }),
  );
  const retriever = new Retriever(store, embedder, { k: config.rag.topK, minScore: config.rag.minScore, rerank: config.rag.rerank });

  if (config.production && config.auth.secretGenerated) throw new Error('AUTH_SECRET (32 caractères minimum) est obligatoire en production.');
  if (config.auth.secretGenerated) logger.warn('auth.secret_generated', { hint: 'AUTH_SECRET absent : un secret temporaire est utilisé, les liens envoyés par e-mail expireront au redémarrage.' });
  const platform = await createPlatform(config);
  const engine = await platform.security.scanner.engineStatus();
  if (!engine.configured) logger.warn('security.antivirus_not_configured', { hint: 'CLAMD_HOST ou CLAMD_SOCKET absent : les fichiers importés resteront bloqués en attente d’analyse.' });
  else if (!engine.available) logger.warn('security.antivirus_unreachable', { hint: 'clamd ne répond pas : les fichiers importés seront bloqués (scan_failed).' });
  else logger.info('security.antivirus_ready', { engine: engine.version?.engine, version: engine.version?.engineVersion, signatures: engine.version?.signatureVersion });
  if (!config.email) logger.warn('email.not_configured', { hint: 'EMAIL_TRANSPORT=none : vérification d’e-mail et réinitialisation de mot de passe inactives.' });
  else if (config.email.transport === 'outbox') logger.warn('email.dev_outbox', { hint: `Mode développement : aucun e-mail n’est envoyé sur Internet. Les messages sont déposés dans ${config.email.dir} et visibles sur ${config.auth.baseUrl}/#/boite-mail-dev. Configurez SMTP_URL pour un envoi réel.` });
  else logger.info('email.smtp_ready', { from: config.email.from });
  const worker = new SecurityWorker({ config, store, retriever, security: platform.security }, platform.auth.sessions);
  worker.start();

  const app = createApp({ config, store, llm, retriever, auth: platform.auth, oauth: platform.oauth, security: platform.security });
  const server = app.listen(config.port, () => {
    logger.info('server.listening', { url: `http://localhost:${config.port}`, model: llm.model, llmConfigured: llm.configured });
  });
  server.on('error', (error) => {
    logger.error('server.listen_failed', { port: config.port, error: String(error) });
    process.exit(1);
  });

  const shutdown = async (signal: string) => {
    logger.info('server.shutdown', { signal });
    server.close();
    await Promise.race([Promise.allSettled(runningJobs()), new Promise((r) => setTimeout(r, 5000))]);
    worker.stop();
    await store.flush();
    platform.db.close();
    process.exit(0);
  };
  process.on('unhandledRejection', (reason) => logger.error('process.unhandled_rejection', { error: String(reason) }));
  process.on('uncaughtException', (error) => logger.error('process.uncaught_exception', { error: String(error) }));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((error) => {
  logger.error('server.start_failed', { error: String(error) });
  process.exit(1);
});
