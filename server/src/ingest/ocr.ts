import { copyFile, mkdir, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { AppError, errorMessage } from '../errors.js';
import { logger } from '../util/logger.js';

const require = createRequire(import.meta.url);

export interface OcrResult {
  text: string;
  confidence: number;
}

export interface OcrEngine {
  recognize(image: Buffer): Promise<OcrResult>;
  dispose(): Promise<void>;
}

type TesseractWorker = {
  recognize(image: Buffer): Promise<{ data: { text: string; confidence: number } }>;
  terminate(): Promise<unknown>;
};
type CreateWorker = (langs: string, oem: number, options: Record<string, unknown>) => Promise<TesseractWorker>;

async function prepareLanguageDir(langs: string[], cacheDir: string): Promise<string> {
  const dir = join(cacheDir, 'tessdata');
  await mkdir(dir, { recursive: true });
  for (const lang of langs) {
    const target = join(dir, `${lang}.traineddata.gz`);
    const exists = await stat(target).then(() => true, () => false);
    if (!exists) {
      const source = join(dirname(require.resolve(`@tesseract.js-data/${lang}/package.json`)), '4.0.0', `${lang}.traineddata.gz`);
      await copyFile(source, target);
    }
  }
  return dir;
}

export async function createOcrEngine(langs: string[], cacheDir: string): Promise<OcrEngine> {
  const languages = langs.length > 0 ? langs : ['eng'];
  let worker: TesseractWorker;
  try {
    const langPath = await prepareLanguageDir(languages, cacheDir);
    const mod = (await import('tesseract.js')) as unknown as { createWorker?: CreateWorker; default?: { createWorker: CreateWorker } };
    const createWorker = mod.createWorker ?? mod.default?.createWorker;
    if (!createWorker) throw new Error('tesseract.js createWorker introuvable');
    worker = await createWorker(languages.join('+'), 1, {
      langPath,
      cachePath: langPath,
      gzip: true,
      logger: () => undefined,
    });
  } catch (error) {
    logger.warn('ocr.init_failed', { error: errorMessage(error) });
    throw new AppError('OCR_FAILED', `Le moteur OCR n'a pas pu démarrer : ${errorMessage(error)}`);
  }

  return {
    async recognize(image: Buffer): Promise<OcrResult> {
      try {
        const { data } = await worker.recognize(image);
        return { text: data.text ?? '', confidence: data.confidence ?? 0 };
      } catch (error) {
        throw new AppError('OCR_FAILED', `Échec de la reconnaissance OCR : ${errorMessage(error)}`);
      }
    },
    async dispose(): Promise<void> {
      await worker.terminate().catch(() => undefined);
    },
  };
}
