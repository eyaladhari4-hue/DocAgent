import nodemailer from 'nodemailer';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { errorMessage } from '../errors.js';
import { logger } from '../util/logger.js';

export type EmailTransport = 'smtp' | 'outbox';

export interface Mail {
  to: string;
  subject: string;
  text: string;
  action?: { label: string; url: string };
}

export interface Mailer {
  readonly kind?: EmailTransport;
  send(mail: Mail): Promise<void>;
}

export interface OutboxMessage {
  id: string;
  to: string;
  subject: string;
  text: string;
  links: string[];
  createdAt: string;
}

const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

export function renderHtml(mail: Mail): string {
  const body = escapeHtml(mail.text)
    .split('\n')
    .map((line) => (line.trim() ? `<p style="margin:0 0 12px">${line}</p>` : ''))
    .join('');
  const button = mail.action
    ? `<p style="margin:24px 0"><a href="${escapeHtml(mail.action.url)}" style="display:inline-block;padding:12px 22px;border-radius:12px;background:#00b8c4;color:#040711;font-weight:700;text-decoration:none">${escapeHtml(mail.action.label)}</a></p>`
    : '';
  return `<!doctype html><html lang="fr"><body style="margin:0;background:#040711;padding:32px;font-family:Inter,Arial,sans-serif;color:#e2e8f0"><div style="max-width:560px;margin:auto;background:#0b1121;border:1px solid rgba(255,255,255,0.1);border-radius:18px;padding:28px"><p style="margin:0 0 18px;font-weight:800;letter-spacing:0.12em;color:#00f0ff">DOCUHERO</p>${body}${button}</div></body></html>`;
}

export function createSmtpMailer(smtpUrl: string, from: string): Mailer {
  const transport = nodemailer.createTransport(smtpUrl);
  return {
    kind: 'smtp',
    async send(mail) {
      try {
        await transport.sendMail({ from, to: mail.to, subject: mail.subject, text: mail.text, html: renderHtml(mail) });
        logger.info('email.sent', { subject: mail.subject });
      } catch (error) {
        logger.error('email.failed', { subject: mail.subject, error: errorMessage(error) });
        throw error;
      }
    },
  };
}

export function createOutboxMailer(dir: string, from: string): Mailer {
  const transport = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix' });
  return {
    kind: 'outbox',
    async send(mail) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const info = await transport.sendMail({ from, to: mail.to, subject: mail.subject, text: mail.text, html: renderHtml(mail) });
      const createdAt = new Date().toISOString();
      const id = `${createdAt.replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
      const message: OutboxMessage = { id, to: mail.to, subject: mail.subject, text: mail.text, links: extractLinks(mail), createdAt };
      writeFileSync(join(dir, `${id}.eml`), info.message as Buffer, { mode: 0o600 });
      writeFileSync(join(dir, `${id}.json`), JSON.stringify(message), { mode: 0o600 });
      logger.info('email.outbox', { subject: mail.subject, file: `${id}.eml` });
    },
  };
}

function extractLinks(mail: Mail): string[] {
  const found = new Set(mail.text.match(/https?:\/\/\S+/g) ?? []);
  if (mail.action) found.add(mail.action.url);
  return [...found];
}

export function readOutbox(dir: string, limit = 30): OutboxMessage[] {
  let names: string[];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith('.json'));
  } catch {
    return [];
  }
  return names
    .sort()
    .reverse()
    .slice(0, limit)
    .flatMap((name) => {
      try {
        return [JSON.parse(readFileSync(join(dir, name), 'utf8')) as OutboxMessage];
      } catch {
        return [];
      }
    });
}
