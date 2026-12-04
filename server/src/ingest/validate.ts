import { fileTypeFromBuffer } from 'file-type';
import { basename } from 'node:path';
import { AppError } from '../errors.js';
import type { SupportedExtension } from '../types.js';
import { stripControlChars } from '../util/text.js';

const EXTENSIONS: Record<string, SupportedExtension> = {
  pdf: 'pdf',
  docx: 'docx',
  txt: 'txt',
  md: 'md',
  markdown: 'md',
  html: 'html',
  htm: 'html',
  png: 'png',
  jpg: 'jpg',
  jpeg: 'jpg',
};

const MIME: Record<SupportedExtension, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
  md: 'text/markdown',
  html: 'text/html',
  png: 'image/png',
  jpg: 'image/jpeg',
};

const DETECTED_TO_EXT: Record<string, SupportedExtension> = {
  pdf: 'pdf',
  docx: 'docx',
  png: 'png',
  jpg: 'jpg',
};

export const ACCEPTED_EXTENSIONS = Object.keys(EXTENSIONS).map((e) => `.${e}`);

export interface ValidatedFile {
  filename: string;
  ext: SupportedExtension;
  mime: string;
  buffer: Buffer;
}

export function sanitizeFilename(raw: string): string {
  const name = stripControlChars(basename(String(raw).replace(/\\/g, '/')))
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/^\.+/, '')
    .trim();
  const safe = name.length > 180 ? `${name.slice(0, 160)}…${name.slice(name.lastIndexOf('.'))}` : name;
  return safe || 'document';
}

export async function validateUpload(originalName: string, buffer: Buffer, maxBytes: number): Promise<ValidatedFile> {
  const filename = sanitizeFilename(originalName);
  const dot = filename.lastIndexOf('.');
  const rawExt = dot >= 0 ? filename.slice(dot + 1).toLowerCase() : '';
  const ext = EXTENSIONS[rawExt];
  if (!ext) {
    throw new AppError(
      'UNSUPPORTED_FORMAT',
      `Format non pris en charge (« .${rawExt || '?'} »). Formats acceptés : PDF, DOCX, TXT, MD, HTML, PNG, JPG.`,
    );
  }
  if (buffer.length === 0) throw new AppError('EMPTY_DOCUMENT', `« ${filename} » est vide (0 octet).`);
  if (buffer.length > maxBytes) {
    throw new AppError('FILE_TOO_LARGE', `« ${filename} » dépasse la taille maximale de ${Math.round(maxBytes / 1048576)} Mo.`);
  }

  const detected = await fileTypeFromBuffer(buffer);
  if (ext === 'txt' || ext === 'md' || ext === 'html') {
    if (detected && detected.ext !== 'txt' && detected.ext !== 'xml' && detected.ext !== 'html') {
      throw new AppError('INVALID_UPLOAD', `« ${filename} » n'est pas un fichier texte (contenu détecté : ${detected.ext}).`);
    }
    if (buffer.includes(0)) throw new AppError('CORRUPTED_DOCUMENT', `« ${filename} » contient des données binaires.`);
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
    }
  } else {
    const detectedExt = detected ? DETECTED_TO_EXT[detected.ext] : undefined;
    if (!detectedExt) {
      throw new AppError(
        'CORRUPTED_DOCUMENT',
        `« ${filename} » est illisible ou corrompu : sa signature ne correspond pas à un fichier ${ext.toUpperCase()}.`,
      );
    }
    if (detectedExt !== ext) {
      throw new AppError(
        'INVALID_UPLOAD',
        `L'extension de « ${filename} » (.${ext}) ne correspond pas à son contenu réel (${detectedExt.toUpperCase()}).`,
      );
    }
  }
  return { filename, ext, mime: MIME[ext], buffer };
}
