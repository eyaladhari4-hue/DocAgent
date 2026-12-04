import { createHash } from 'node:crypto';
import type { AppConfig } from '../config.js';
import { AppError, errorMessage } from '../errors.js';
import { logger } from '../util/logger.js';
import { canonical } from '../util/text.js';

export interface Embedder {
  readonly name: string;
  readonly dimensions: number;
  embed(texts: string[]): Promise<Float32Array[]>;
}

function l2normalize(v: Float32Array): Float32Array {
  let norm = 0;
  for (const x of v) norm += x * x;
  norm = Math.sqrt(norm);
  if (norm > 0) for (let i = 0; i < v.length; i++) v[i] /= norm;
  return v;
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}

export function stem(token: string): string {
  const t = token.normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (t.length <= 4) return t;
  return t.replace(/(ements|ement|ations|ation|ments|ment|ings|ing|ies|es|s|e)$/, '') || t;
}

export class HashingEmbedder implements Embedder {
  readonly name = 'hashing-1024';
  readonly dimensions = 1024;

  private bucket(feature: string): [number, number] {
    const h = createHash('md5').update(feature).digest();
    return [h.readUInt32LE(0) % this.dimensions, h[4] & 1 ? 1 : -1];
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    return texts.map((text) => {
      const v = new Float32Array(this.dimensions);
      const counts = new Map<string, number>();
      const words = canonical(text).match(/[\p{L}\p{N}]+/gu) ?? [];
      for (const word of words) {
        const s = stem(word);
        counts.set(`w:${s}`, (counts.get(`w:${s}`) ?? 0) + 1);
        const padded = `#${s}#`;
        for (let i = 0; i + 3 <= padded.length; i++) {
          const tri = `t:${padded.slice(i, i + 3)}`;
          counts.set(tri, (counts.get(tri) ?? 0) + 0.35);
        }
      }
      for (const [feature, count] of counts) {
        const [index, sign] = this.bucket(feature);
        v[index] += sign * (1 + Math.log(1 + count));
      }
      return l2normalize(v);
    });
  }
}

type FeaturePipeline = (texts: string[], opts: { pooling: 'mean'; normalize: boolean }) => Promise<{ tolist(): number[][] }>;

export class TransformersEmbedder implements Embedder {
  readonly name: string;
  readonly dimensions = 384;

  private constructor(private readonly pipe: FeaturePipeline, model: string) {
    this.name = `transformers:${model}`;
  }

  static async create(model: string, cacheDir: string): Promise<TransformersEmbedder> {
    const moduleName = '@huggingface/transformers';
    const lib = (await import(moduleName)) as {
      pipeline: (task: string, model: string, opts: Record<string, unknown>) => Promise<FeaturePipeline>;
      env: { cacheDir: string };
    };
    lib.env.cacheDir = cacheDir;
    const pipe = await lib.pipeline('feature-extraction', model, { dtype: 'q8' });
    const embedder = new TransformersEmbedder(pipe, model);
    await embedder.embed(['warm-up']);
    return embedder;
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    const out: Float32Array[] = [];
    for (let i = 0; i < texts.length; i += 16) {
      const batch = texts.slice(i, i + 16).map((t) => t.slice(0, 2000));
      const result = await this.pipe(batch, { pooling: 'mean', normalize: true });
      for (const row of result.tolist()) out.push(Float32Array.from(row));
    }
    return out;
  }
}

export async function createEmbedder(config: AppConfig['embeddings']): Promise<Embedder> {
  if (config.provider === 'hashing') return new HashingEmbedder();
  try {
    const embedder = await TransformersEmbedder.create(config.model, config.cacheDir);
    logger.info('embeddings.ready', { embedder: embedder.name });
    return embedder;
  } catch (error) {
    if (config.provider === 'transformers') {
      throw new AppError('EMBEDDING_FAILED', `Le modèle d'embeddings local n'a pas pu être chargé : ${errorMessage(error)}`);
    }
    logger.warn('embeddings.fallback_hashing', { error: errorMessage(error) });
    return new HashingEmbedder();
  }
}

export class DeferredEmbedder implements Embedder {
  private inner: Embedder | null = null;
  readonly ready: Promise<Embedder>;

  constructor(load: Promise<Embedder>) {
    this.ready = load.then((embedder) => (this.inner = embedder));
  }

  get name(): string {
    return this.inner?.name ?? 'chargement';
  }

  get dimensions(): number {
    return this.inner?.dimensions ?? 0;
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    return (await this.ready).embed(texts);
  }
}
