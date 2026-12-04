import { inflateRawSync, inflateSync } from 'node:zlib';

export interface FormatLimits {
  maxUnzippedBytes: number;
  maxZipRatio: number;
  maxZipEntries: number;
  maxNesting: number;
}

export interface FormatFinding {
  verdict: 'ok' | 'suspicious';
  threat?: string;
  reason?: string;
  metadata: Record<string, unknown>;
}

const DANGEROUS_EXT = /\.(exe|dll|bat|cmd|com|scr|js|jse|mjs|vbs|vbe|wsf|wsh|ps1|psm1|sh|bash|zsh|msi|msp|jar|apk|app|lnk|hta|cpl|pif|reg|iso|img|vhd|docm|dotm|xlsm|xltm|pptm|potm|ppsm)\.[a-z0-9]{1,8}$/i;
export const MACRO_EXT = /\.(docm|dotm|xlsm|xltm|xlam|pptm|potm|ppsm|ppam)$/i;

const suspicious = (threat: string, reason: string, metadata: Record<string, unknown> = {}): FormatFinding => ({ verdict: 'suspicious', threat: `DocuHero.${threat}`, reason, metadata });

export function executableSignature(buffer: Buffer): string | null {
  if (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) return 'Windows PE (MZ)';
  if (buffer.length >= 4 && buffer.readUInt32BE(0) === 0x7f454c46) return 'ELF';
  if (buffer.length >= 4 && [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe].includes(buffer.readUInt32BE(0))) return 'Mach-O';
  if (buffer.length >= 4 && buffer.readUInt32BE(0) === 0xcafebabe) return 'Java class / Mach-O universel';
  if (buffer.length >= 4 && buffer.subarray(0, 4).toString('latin1') === '\0asm') return 'WebAssembly';
  const head = buffer.subarray(0, 64).toString('latin1').trimStart();
  if (head.startsWith('#!')) return 'Script (shebang)';
  if (/^@echo\s+off/i.test(head)) return 'Script batch';
  return null;
}

export function preflight(filename: string, buffer: Buffer): FormatFinding | null {
  if (DANGEROUS_EXT.test(filename)) return suspicious('Format.DoubleExtension', 'Nom de fichier à double extension trompeuse.', { filename });
  const exe = executableSignature(buffer);
  if (exe) return suspicious('Format.DisguisedExecutable', 'Ce fichier est un programme ou un script déguisé en document.', { detected: exe });
  return null;
}

interface ZipEntry {
  name: string;
  flags: number;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  externalAttrs: number;
  localOffset: number;
}

function readCentralDirectory(buf: Buffer): ZipEntry[] | string {
  const min = Math.max(0, buf.length - 65_557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return 'structure ZIP introuvable';
  const total = buf.readUInt16LE(eocd + 10);
  const size = buf.readUInt32LE(eocd + 12);
  const offset = buf.readUInt32LE(eocd + 16);
  if (total === 0xffff || size === 0xffffffff || offset === 0xffffffff) return 'archive ZIP64 non prise en charge';
  if (offset + size > buf.length) return 'répertoire ZIP hors limites';
  const entries: ZipEntry[] = [];
  let at = offset;
  for (let i = 0; i < total; i++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) return 'répertoire ZIP corrompu';
    const nameLen = buf.readUInt16LE(at + 28);
    const extraLen = buf.readUInt16LE(at + 30);
    const commentLen = buf.readUInt16LE(at + 32);
    entries.push({
      flags: buf.readUInt16LE(at + 8),
      method: buf.readUInt16LE(at + 10),
      compressedSize: buf.readUInt32LE(at + 20),
      uncompressedSize: buf.readUInt32LE(at + 24),
      externalAttrs: buf.readUInt32LE(at + 38),
      localOffset: buf.readUInt32LE(at + 42),
      name: buf.subarray(at + 46, at + 46 + nameLen).toString('utf8'),
    });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function readEntry(buf: Buffer, entry: ZipEntry, cap: number): string | null {
  const at = entry.localOffset;
  if (at + 30 > buf.length || buf.readUInt32LE(at) !== 0x04034b50) return null;
  const start = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28);
  const data = buf.subarray(start, start + entry.compressedSize);
  const limit = Math.min(entry.uncompressedSize, cap);
  try {
    if (entry.method === 0) return data.subarray(0, limit).toString('utf8');
    if (entry.method === 8) return inflateRawSync(data, { maxOutputLength: limit + 1 }).toString('utf8');
  } catch {
    return null;
  }
  return null;
}

const XML_CAP = 20 * 1024 * 1024;
const unsafePath = (name: string) => name.startsWith('/') || name.startsWith('\\') || /^[a-z]:/i.test(name) || name.split(/[\\/]/).includes('..');
const isSymlink = (attrs: number) => ((attrs >>> 16) & 0o170000) === 0o120000;
const NESTED_ARCHIVE = /\.(zip|jar|rar|7z|gz|tgz|docx|docm|xlsx|xlsm|pptx|pptm|odt|cab)$/i;
const DANGEROUS_REL = /\/(attachedTemplate|oleObject|subDocument|frame|package|externalLinkPath|control)"/;

function tagText(xml: string, tag: string): string | undefined {
  const m = new RegExp(`<${tag}[^>]*>([^<]{1,300})</${tag}>`).exec(xml);
  return m?.[1].trim();
}

export function inspectZipContainer(buf: Buffer, limits: FormatLimits): FormatFinding {
  const parsed = readCentralDirectory(buf);
  if (typeof parsed === 'string') return suspicious('Archive.Malformed', `Conteneur illisible (${parsed}).`);
  const entries = parsed;
  if (entries.length > limits.maxZipEntries) return suspicious('Archive.TooManyEntries', 'Archive contenant un nombre anormal d’éléments.', { entries: entries.length });
  let total = 0;
  for (const e of entries) {
    if (unsafePath(e.name)) return suspicious('Archive.PathTraversal', 'Archive contenant un chemin dangereux.', { entry: e.name.slice(0, 120) });
    if (isSymlink(e.externalAttrs)) return suspicious('Archive.Symlink', 'Archive contenant un lien symbolique.');
    if (e.flags & 0x1) return suspicious('Format.Encrypted', 'Document chiffré ou protégé par mot de passe : déverrouillez-le avant l’import.');
    total += e.uncompressedSize;
    if (total > limits.maxUnzippedBytes) return suspicious('Archive.Bomb', 'Taille décompressée excessive (bombe de décompression possible).', { uncompressed: total });
    if (e.compressedSize > 0 && e.uncompressedSize > 1024 * 1024 && e.uncompressedSize / e.compressedSize > limits.maxZipRatio) {
      return suspicious('Archive.Bomb', 'Taux de compression anormal (bombe de décompression possible).', { ratio: Math.round(e.uncompressedSize / e.compressedSize) });
    }
  }
  const nested = entries.filter((e) => NESTED_ARCHIVE.test(e.name)).length;
  if (nested > 0 && limits.maxNesting <= 1) return suspicious('Archive.Nested', 'Document contenant une archive ou un document incorporé.', { nested });
  const names = entries.map((e) => e.name);
  if (names.some((n) => /vbaProject\.bin$/i.test(n) || /vbaData\.xml$/i.test(n))) return suspicious('Office.Macro', 'Document contenant des macros (VBA).');
  if (names.some((n) => /activeX/i.test(n))) return suspicious('Office.ActiveX', 'Document contenant des contrôles ActiveX.');
  if (names.some((n) => /(^|\/)embeddings\//i.test(n) || /oleObject\d*\.bin$/i.test(n))) return suspicious('Office.EmbeddedObject', 'Document contenant des objets OLE incorporés.');

  const parts = entries.filter((e) => /\.(xml|rels)$/i.test(e.name) && e.uncompressedSize <= XML_CAP);
  let links = 0;
  let tables = 0;
  const metadata: Record<string, unknown> = { entries: entries.length, uncompressedBytes: total, images: names.filter((n) => /\/media\//i.test(n)).length, macros: false, encrypted: false, embedded: 0 };
  for (const entry of parts) {
    const xml = readEntry(buf, entry, XML_CAP);
    if (xml === null) return suspicious('Archive.Malformed', 'Élément du document illisible.', { entry: entry.name.slice(0, 120) });
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) return suspicious('Xml.ExternalEntity', 'Déclaration DTD ou entité XML interdite (XXE).', { entry: entry.name.slice(0, 120) });
    if (entry.name === '[Content_Types].xml' && /macroEnabled|vbaProject/i.test(xml)) return suspicious('Office.Macro', 'Document Office prévu pour les macros.');
    if (/\.rels$/i.test(entry.name)) {
      for (const rel of xml.match(/<Relationship\b[^>]*>/g) ?? []) {
        if (!/TargetMode\s*=\s*"External"/i.test(rel)) continue;
        if (/\/hyperlink"/.test(rel)) {
          links++;
          continue;
        }
        if (DANGEROUS_REL.test(rel)) return suspicious('Office.ExternalRelationship', 'Document qui charge un modèle ou un objet distant.');
        return suspicious('Office.ExternalRelationship', 'Document contenant une relation externe non autorisée.');
      }
    }
    if (/^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/i.test(entry.name)) {
      const runs = [...xml.matchAll(/<w:instrText[^>]*>([^<]*)<\/w:instrText>/g)].map((x) => x[1]).join('');
      const simple = [...xml.matchAll(/w:instr="([^"]*)"/g)].map((x) => x[1]).join(' ');
      const instr = `${runs} ${simple}`;
      if (/\bDDE(AUTO)?\b/i.test(instr)) return suspicious('Office.DDE', 'Document contenant un champ DDE (exécution de commande).');
      if (/\bINCLUDE(TEXT|PICTURE)\b/i.test(instr) && /https?:|\\\\/i.test(instr)) return suspicious('Office.ExternalRelationship', 'Document qui insère un contenu distant.');
      tables += (xml.match(/<w:tbl>/g) ?? []).length;
    }
    if (entry.name === 'docProps/core.xml') {
      metadata.title = tagText(xml, 'dc:title');
      metadata.author = tagText(xml, 'dc:creator');
      metadata.created = tagText(xml, 'dcterms:created');
      metadata.modified = tagText(xml, 'dcterms:modified');
    }
  }
  metadata.links = links;
  metadata.tables = tables;
  return { verdict: 'ok', metadata };
}

const decodeNames = (text: string) => text.replace(/\/([A-Za-z0-9#._-]+)/g, (m) => (m.includes('#') ? m.replace(/#([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(Number.parseInt(h, 16))) : m));

export function inspectPdf(buf: Buffer): FormatFinding {
  const headerAt = buf.subarray(0, 1024).indexOf('%PDF-');
  if (headerAt < 0) return suspicious('Pdf.Malformed', 'En-tête PDF introuvable.');
  if (headerAt > 0 && buf.subarray(0, headerAt).toString('latin1').trim().length > 0) return suspicious('Format.Polyglot', 'Fichier polyglotte : données inattendues avant l’en-tête PDF.');
  let text = decodeNames(buf.toString('latin1'));
  let inflated = 0;
  const raw = text;
  for (let at = raw.indexOf('/ObjStm'); at >= 0 && inflated < 50 * 1024 * 1024; at = raw.indexOf('/ObjStm', at + 7)) {
    const marker = /stream\r?\n/.exec(raw.slice(at, at + 4096));
    if (!marker) continue;
    const start = at + marker.index + marker[0].length;
    const end = raw.indexOf('endstream', start);
    if (end < 0) break;
    try {
      const out = inflateSync(buf.subarray(start, end), { maxOutputLength: 10 * 1024 * 1024 });
      inflated += out.length;
      text += `\n${decodeNames(out.toString('latin1'))}`;
    } catch {
      continue;
    }
  }
  const metadata: Record<string, unknown> = {
    pages: (text.match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length,
    images: (text.match(/\/Subtype\s*\/Image\b/g) ?? []).length,
    links: (text.match(/\/Subtype\s*\/Link\b/g) ?? []).length,
    encrypted: /\/Encrypt\s/.test(text),
    javascript: /\/(JavaScript|JS)(?![A-Za-z])/.test(text),
  };
  const title = /\/Title\s*\(([^)]{1,200})\)/.exec(text)?.[1];
  const author = /\/Author\s*\(([^)]{1,200})\)/.exec(text)?.[1];
  if (title) metadata.title = title;
  if (author) metadata.author = author;
  if (metadata.encrypted) return suspicious('Format.Encrypted', 'PDF chiffré ou protégé par mot de passe : déverrouillez-le avant l’import.', metadata);
  if (metadata.javascript) return suspicious('Pdf.JavaScript', 'PDF contenant du JavaScript.', metadata);
  if (/\/Launch(?![A-Za-z])/.test(text)) return suspicious('Pdf.Launch', 'PDF capable de lancer un programme.', metadata);
  if (/\/(EmbeddedFile|EmbeddedFiles)(?![A-Za-z])/.test(text)) return suspicious('Pdf.EmbeddedFile', 'PDF contenant des fichiers incorporés.', metadata);
  if (/\/XFA(?![A-Za-z])/.test(text)) return suspicious('Pdf.XFA', 'PDF contenant un formulaire XFA.', metadata);
  if (/\/(RichMedia|SubmitForm|ImportData)(?![A-Za-z])/.test(text)) return suspicious('Pdf.ActiveContent', 'PDF contenant des éléments actifs.', metadata);
  if (/\/AA(?![A-Za-z])/.test(text)) return suspicious('Pdf.AutoAction', 'PDF contenant des actions automatiques.', metadata);
  const open = /\/OpenAction\s*(\[|<<|\d+\s+\d+\s+R)/.exec(text);
  if (open && open[1] !== '[') return suspicious('Pdf.OpenAction', 'PDF exécutant une action à l’ouverture.', metadata);
  if (buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) > 0 && buf.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04])) > 0) return suspicious('Format.Polyglot', 'Fichier polyglotte : archive cachée dans le PDF.', metadata);
  return { verdict: 'ok', metadata };
}

export function inspectText(buf: Buffer, html: boolean): FormatFinding {
  let text: string;
  let encoding = 'utf-8';
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    text = buf.toString('latin1');
    encoding = 'latin1';
  }
  const controls = (text.match(/[\u0001-\u0008\u000b\u000e-\u001f\u007f]/g) ?? []).length;
  if (controls > Math.max(8, text.length * 0.005)) return suspicious('Text.ControlCharacters', 'Texte contenant des caractères de contrôle anormaux.', { encoding });
  if ((text.match(/[‪-‮⁦-⁩]/g) ?? []).length > 3) return suspicious('Text.BidiOverride', 'Texte contenant des caractères de contrôle bidirectionnels trompeurs.', { encoding });
  const metadata: Record<string, unknown> = { encoding, links: (text.match(/https?:\/\/\S+/g) ?? []).length };
  if (html) {
    if (/<!DOCTYPE[^>]*\[|<!ENTITY/i.test(text)) return suspicious('Xml.ExternalEntity', 'Déclaration d’entité interdite (XXE).', metadata);
    metadata.activeContent = /<script\b|javascript:|<iframe\b|<object\b|<embed\b|\son[a-z]+\s*=/i.test(text);
  }
  return { verdict: 'ok', metadata };
}

export function inspectFormat(ext: string, buffer: Buffer, limits: FormatLimits): FormatFinding {
  if (ext === 'pdf') return inspectPdf(buffer);
  if (ext === 'docx') return inspectZipContainer(buffer, limits);
  if (ext === 'txt' || ext === 'md') return inspectText(buffer, false);
  if (ext === 'html') return inspectText(buffer, true);
  if (ext === 'png' || ext === 'jpg') {
    const zipTail = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (zipTail > 0) return suspicious('Format.Polyglot', 'Image contenant une archive cachée.');
    return { verdict: 'ok', metadata: {} };
  }
  return suspicious('Format.Unknown', 'Format non vérifiable.');
}
