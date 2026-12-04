import type { Store } from '../store/store.js';
import { AppError, errorMessage } from '../errors.js';
import type { DocumentRecord, Workspace } from '../types.js';
import { logger } from '../util/logger.js';
import { contentTokens, tokenCoverage } from '../util/text.js';
import { chunkDocument, type Chunk } from './chunker.js';
import { cosine, stem, type Embedder } from './embeddings.js';

interface IndexedDocument {
  chunks: Chunk[];
  vectors: Float32Array[] | null;
  tokens: string[][];
}

export interface RetrievedPassage {
  chunk: Chunk;
  score: number;
  semantic: number;
  lexical: number;
}

export interface RetrievalOptions {
  k?: number;
  minScore?: number;
  workspace?: Workspace;
  rerank?: boolean;
}

export interface RetrievalResult {
  passages: RetrievedPassage[];
  mode: 'hybrid' | 'lexical';
}

const stemTokens = (text: string): string[] => contentTokens(text).map(stem);

export class Retriever {
  private readonly indexes = new Map<string, IndexedDocument>();
  private readonly pending = new Map<string, Promise<void>>();

  constructor(
    private readonly store: Store,
    private readonly embedder: Embedder,
    private readonly defaults: { k: number; minScore: number; rerank: boolean } = { k: 6, minScore: 0, rerank: false },
  ) {}

  get embedderName(): string {
    return this.embedder.name;
  }

  private key(sessionId: string, documentId: string): string {
    return `${sessionId}:${documentId}`;
  }

  ensureIndexed(doc: DocumentRecord): Promise<void> {
    const key = this.key(doc.sessionId, doc.id);
    if (this.indexes.has(key)) return Promise.resolve();
    const inflight = this.pending.get(key);
    if (inflight) return inflight;
    const task = (async () => {
      const chunks = chunkDocument(doc);
      const tokens = chunks.map((c) => stemTokens(`${c.section ?? ''} ${c.text}`));
      let vectors: Float32Array[] | null = null;
      try {
        vectors = await this.embedder.embed(chunks.map((c) => (c.section ? `${c.section}\n${c.text}` : c.text)));
        this.store.setIndexInfo(doc.sessionId, doc.id, { status: 'ready', embedder: this.embedder.name, chunks: chunks.length });
      } catch (error) {
        logger.warn('rag.embedding_failed', { documentId: doc.id, error: errorMessage(error) });
        this.store.setIndexInfo(doc.sessionId, doc.id, {
          status: 'failed',
          embedder: this.embedder.name,
          chunks: chunks.length,
          error: `Embeddings indisponibles (${errorMessage(error)}) : recherche lexicale utilisée.`,
        });
      }
      this.indexes.set(key, { chunks, vectors, tokens });
    })().finally(() => this.pending.delete(key));
    this.pending.set(key, task);
    return task;
  }

  remove(sessionId: string, documentId: string): void {
    this.indexes.delete(this.key(sessionId, documentId));
  }

  async retrieve(sessionId: string, documentIds: string[], query: string, options: RetrievalOptions = {}): Promise<RetrievalResult> {
    const k = options.k ?? this.defaults.k;
    const minScore = options.minScore ?? this.defaults.minScore;
    const rerank = options.rerank ?? this.defaults.rerank;
    const docs = documentIds.map((id) => this.store.getDocument(sessionId, id));
    if (options.workspace && docs.some((d) => d.workspace !== options.workspace)) {
      throw new AppError('FORBIDDEN', "Un document sélectionné n'appartient pas à cet espace de travail.");
    }
    await Promise.all(docs.map((d) => this.ensureIndexed(d)));
    const selected = docs.map((d) => this.indexes.get(this.key(sessionId, d.id))).filter((x): x is IndexedDocument => Boolean(x));
    const all = selected.flatMap((idx) => idx.chunks.map((chunk, i) => ({ chunk, tokens: idx.tokens[i], vector: idx.vectors?.[i] ?? null })));
    if (all.length === 0) return { passages: [], mode: 'lexical' };

    const queryTokens = [...new Set(stemTokens(query))];
    const df = new Map<string, number>();
    for (const item of all) for (const t of new Set(item.tokens)) df.set(t, (df.get(t) ?? 0) + 1);
    const avgLen = all.reduce((n, i) => n + i.tokens.length, 0) / all.length || 1;
    const bm25 = all.map((item) => {
      const tf = new Map<string, number>();
      for (const t of item.tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
      let score = 0;
      for (const q of queryTokens) {
        const f = tf.get(q) ?? 0;
        if (!f) continue;
        const idf = Math.log(1 + (all.length - (df.get(q) ?? 0) + 0.5) / ((df.get(q) ?? 0) + 0.5));
        score += idf * ((f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (item.tokens.length / avgLen))));
      }
      return score;
    });
    const maxBm25 = Math.max(...bm25, 0);

    let semantic: number[] = all.map(() => 0);
    let mode: RetrievalResult['mode'] = 'lexical';
    if (all.every((i) => i.vector)) {
      try {
        const [qv] = await this.embedder.embed([query]);
        semantic = all.map((i) => Math.max(0, cosine(qv, i.vector as Float32Array)));
        mode = 'hybrid';
      } catch (error) {
        logger.warn('rag.query_embedding_failed', { error: errorMessage(error) });
      }
    }

    const scored = all.map((item, i) => {
      const lexical = maxBm25 > 0 ? bm25[i] / maxBm25 : 0;
      const score = mode === 'hybrid' ? 0.6 * semantic[i] + 0.4 * lexical : lexical;
      return { chunk: item.chunk, score, semantic: semantic[i], lexical: bm25[i] };
    });
    scored.sort((a, b) => b.score - a.score);
    let ranked = scored.filter((p) => p.score > 0 && p.score >= minScore && p.chunk.sessionId === sessionId);
    if (rerank) {
      ranked = ranked
        .slice(0, k * 3)
        .map((p) => ({ ...p, score: 0.7 * p.score + 0.3 * tokenCoverage(query, `${p.chunk.section ?? ''} ${p.chunk.text}`) }))
        .sort((a, b) => b.score - a.score);
    }
    return { passages: ranked.slice(0, k), mode };
  }
}
