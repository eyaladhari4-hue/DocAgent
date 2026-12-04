const QUOTE_MAP: Record<string, string> = {
  '‘': "'",
  '’': "'",
  '‚': "'",
  '‛': "'",
  '“': '"',
  '”': '"',
  '„': '"',
  '«': '"',
  '»': '"',
  '–': '-',
  '—': '-',
  ' ': ' ',
  ' ': ' ',
  ' ': ' ',
};

export function canonical(text: string): string {
  return text
    .normalize('NFC')
    .replace(/[‘’‚‛“”„«»–—   ]/g, (c) => QUOTE_MAP[c] ?? c)
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function cleanWhitespace(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[\t\f\v  ]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim();
}

export function stripControlChars(text: string): string {
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

export function wordCount(text: string): number {
  const matches = text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu);
  return matches ? matches.length : 0;
}

export function tokenize(text: string): string[] {
  const words = canonical(text).match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.filter((w) => w.length > 1 || /\d/.test(w));
}

const STOPWORDS = new Set(
  (
    'the a an and or of to in on for with is are was were be been it this that these those as at by from ' +
    'le la les un une des du de et ou à au aux en dans sur pour par avec est sont était été ce cette ces qui que ' +
    'quoi dont il elle ils elles nous vous je tu on se sa son ses leur leurs ne pas plus'
  ).split(' '),
);

export function contentTokens(text: string): string[] {
  return tokenize(text).filter((t) => !STOPWORDS.has(t));
}

export function findAllTolerant(haystack: string, needle: string): Array<[number, number]> {
  if (!needle) return [];
  const results: Array<[number, number]> = [];
  let from = 0;
  for (;;) {
    const idx = haystack.indexOf(needle, from);
    if (idx === -1) break;
    results.push([idx, idx + needle.length]);
    from = idx + 1;
  }
  if (results.length > 0) return results;

  const map: number[] = [];
  let norm = '';
  let lastWasSpace = false;
  for (let i = 0; i < haystack.length; i++) {
    const ch = QUOTE_MAP[haystack[i]] ?? haystack[i];
    if (/\s/.test(ch)) {
      if (lastWasSpace) continue;
      norm += ' ';
      lastWasSpace = true;
    } else {
      norm += ch.toLowerCase();
      lastWasSpace = false;
    }
    map.push(i);
  }
  const target = needle
    .split('')
    .map((c) => QUOTE_MAP[c] ?? c)
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!target) return [];
  from = 0;
  for (;;) {
    const idx = norm.indexOf(target, from);
    if (idx === -1) break;
    const start = map[idx];
    const end = map[idx + target.length - 1] + 1;
    results.push([start, end]);
    from = idx + 1;
  }
  return results;
}

export function tokenCoverage(needle: string, haystack: string): number {
  const n = contentTokens(needle);
  if (n.length === 0) return 0;
  const h = new Set(contentTokens(haystack));
  return n.filter((t) => h.has(t)).length / n.length;
}

export function extractNumbers(text: string): string[] {
  const raw = text.match(/\d+(?:[.,\s]\d{3})*(?:[.,]\d+)?/g) ?? [];
  return raw.map((n) => n.replace(/[\s,.](?=\d{3}\b)/g, '').replace(',', '.'));
}

export function splitSentences(text: string): string[] {
  const parts = text.match(/[^.!?…]+(?:[.!?…]+["'»”)]*|$)/g) ?? [text];
  return parts.map((p) => p.trim()).filter(Boolean);
}

function syllables(word: string): number {
  const w = word.toLowerCase().replace(/[^a-zàâäéèêëîïôöùûüÿœæ]/g, '');
  if (!w) return 0;
  const groups = w.match(/[aeiouyàâäéèêëîïôöùûüÿœæ]+/g);
  let count = groups ? groups.length : 1;
  if (w.length > 3 && w.endsWith('e') && !w.endsWith('le')) count -= 1;
  return Math.max(1, count);
}

export function readability(text: string): number {
  const sentences = Math.max(1, splitSentences(text).length);
  const words = text.match(/[\p{L}]+/gu) ?? [];
  if (words.length === 0) return 0;
  const syl = words.reduce((sum, w) => sum + syllables(w), 0);
  const score = 206.835 - 1.015 * (words.length / sentences) - 84.6 * (syl / words.length);
  return Math.max(0, Math.min(100, Math.round(score * 10) / 10));
}

const FRENCH_HINTS = /(?<![\p{L}])(le|la|les|des|est|une|que|quoi|quel|quelle|quels|pourquoi|comment|où|qui|dans|pour|avec|sur|du|au|aux|je|tu|nous|vous|mon|ma|mes|combien|et)(?![\p{L}])|[éèêàùçôî]/giu;
const ENGLISH_HINTS = /\b(the|and|is|are|of|to|what|which|how|why|where|who|when|does|do|with|for|this|that|my|your|in)\b/gi;

export function detectLanguage(text: string): 'fr' | 'en' {
  const fr = (text.match(FRENCH_HINTS) ?? []).length;
  const en = (text.match(ENGLISH_HINTS) ?? []).length;
  return fr >= en && fr > 0 ? 'fr' : 'en';
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
