import { connect, type Socket } from 'node:net';
import type { ClamdSettings } from '../config.js';
import { errorMessage } from '../errors.js';
import { logger } from '../util/logger.js';

export type ClamdOutcome = { status: 'clean' } | { status: 'infected'; threat: string } | { status: 'error'; reason: string };

export interface ClamdVersion {
  engine: string;
  engineVersion: string;
  signatureVersion: string | null;
}

const CHUNK = 64 * 1024;

export class ClamdClient {
  constructor(private readonly settings: ClamdSettings) {}

  private open(): Socket {
    return this.settings.socket ? connect(this.settings.socket) : connect(this.settings.port, this.settings.host);
  }

  private exchange(write: (socket: Socket) => void): Promise<string> {
    return new Promise((resolve, reject) => {
      const socket = this.open();
      const chunks: Buffer[] = [];
      let settled = false;
      const done = (error: Error | null, value?: string) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        if (error) reject(error);
        else resolve(value ?? '');
      };
      socket.setTimeout(this.settings.timeoutMs, () => done(new Error(`délai de ${this.settings.timeoutMs} ms dépassé`)));
      socket.on('error', (error) => done(error));
      socket.on('data', (data: Buffer | string) => {
        chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(data));
        const text = Buffer.concat(chunks).toString('utf8');
        if (text.includes('\0')) done(null, text.slice(0, text.indexOf('\0')));
      });
      socket.on('end', () => done(null, Buffer.concat(chunks).toString('utf8').replace(/\0+$/, '')));
      socket.on('connect', () => {
        try {
          write(socket);
        } catch (error) {
          done(error as Error);
        }
      });
    });
  }

  async version(): Promise<ClamdVersion> {
    const reply = (await this.exchange((s) => s.write('zVERSION\0'))).trim();
    const [engineFull, signatures, ...date] = reply.split('/');
    const [engine, engineVersion] = (engineFull ?? '').trim().split(/\s+/);
    if (!engine || !engineVersion) throw new Error('réponse VERSION inattendue');
    const signature = signatures?.trim();
    return { engine, engineVersion, signatureVersion: signature ? `${signature}${date.length ? ` (${date.join('/').trim()})` : ''}` : null };
  }

  private async scanOnce(buffer: Buffer): Promise<ClamdOutcome> {
    const reply = await this.exchange((socket) => {
      socket.write('zINSTREAM\0');
      for (let at = 0; at < buffer.length; at += CHUNK) {
        const part = buffer.subarray(at, Math.min(buffer.length, at + CHUNK));
        const size = Buffer.alloc(4);
        size.writeUInt32BE(part.length, 0);
        socket.write(size);
        socket.write(part);
      }
      socket.write(Buffer.alloc(4));
    });
    const text = reply.trim();
    const found = /^stream:\s*(.+)\s+FOUND$/.exec(text);
    if (found) return { status: 'infected', threat: found[1].trim().slice(0, 200) };
    if (/^stream:\s*OK$/.test(text)) return { status: 'clean' };
    return { status: 'error', reason: text.slice(0, 200) || 'réponse vide' };
  }

  async scan(buffer: Buffer): Promise<ClamdOutcome> {
    if (buffer.length > this.settings.maxStreamBytes) return { status: 'error', reason: 'fichier plus gros que la taille maximale analysable' };
    let last = 'inconnue';
    for (let attempt = 0; attempt <= this.settings.retries; attempt++) {
      try {
        const outcome = await this.scanOnce(buffer);
        if (outcome.status !== 'error') return outcome;
        last = outcome.reason;
        if (/size limit/i.test(outcome.reason)) break;
      } catch (error) {
        last = errorMessage(error);
      }
      logger.warn('clamd.retry', { attempt, reason: last });
    }
    return { status: 'error', reason: last };
  }
}
