import { z } from 'zod';
import { AppError } from '../../errors.js';
import { completeStructured } from '../../llm/structured.js';
import { languageInstruction, renderBlocks, withInstructions, UNTRUSTED_DATA_RULES } from '../../llm/prompts.js';
import { ENTITY_TYPES, type Block, type EntityType, type StructuredData } from '../../types.js';
import { settleLimit } from '../../util/concurrency.js';
import { shortId } from '../../util/ids.js';
import { canonical, findAllTolerant, tokenCoverage } from '../../util/text.js';
import { locateQuote, splitIntoSections, type TaskContext } from './shared.js';

const RawStructureSchema = z.object({
  documentType: z.string().default('document'),
  entities: z
    .array(
      z.object({
        type: z.string(),
        value: z.string().min(1),
        normalized: z.string().nullable().optional(),
        sourceText: z.string().min(1),
        blockId: z.string().default(''),
        uncertain: z.boolean().optional(),
      }),
    )
    .default([]),
  fields: z
    .array(
      z.object({
        name: z.string().min(1),
        value: z.string().nullable().optional(),
        status: z.string().default('found'),
        sourceText: z.string().nullable().optional(),
        blockId: z.string().nullable().optional(),
      }),
    )
    .default([]),
  tables: z
    .array(
      z.object({
        title: z.string().default(''),
        columns: z.array(z.string()).min(1),
        rows: z.array(z.array(z.union([z.string(), z.number(), z.null()]))).default([]),
        sourceBlockIds: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  lists: z
    .array(
      z.object({
        title: z.string().default(''),
        items: z.array(z.string()).default([]),
        sourceBlockIds: z.array(z.string()).default([]),
      }),
    )
    .default([]),
});
type RawStructure = z.infer<typeof RawStructureSchema>;

export const StructuredDataSchema = z.object({
  documentType: z.string().max(200),
  entities: z.array(
    z.object({
      id: z.string().max(60),
      type: z.enum(ENTITY_TYPES),
      value: z.string().max(2000),
      normalized: z.string().max(2000).optional(),
      sourceText: z.string().max(4000),
      blockId: z.string().max(40),
      uncertain: z.boolean(),
    }),
  ),
  fields: z.array(
    z.object({
      id: z.string().max(60),
      name: z.string().min(1).max(200),
      value: z.string().max(4000).nullable(),
      status: z.enum(['found', 'missing', 'uncertain']),
      sourceText: z.string().max(4000).optional(),
      blockId: z.string().max(40).optional(),
    }),
  ),
  tables: z.array(
    z.object({
      id: z.string().max(60),
      title: z.string().max(300),
      columns: z.array(z.string().max(300)).min(1).max(40),
      rows: z.array(z.array(z.string().max(2000))).max(2000),
      sourceBlockIds: z.array(z.string().max(40)),
    }),
  ),
  lists: z.array(
    z.object({
      id: z.string().max(60),
      title: z.string().max(300),
      items: z.array(z.string().max(2000)).max(2000),
      sourceBlockIds: z.array(z.string().max(40)),
    }),
  ),
  editedByUser: z.boolean(),
  updatedAt: z.string(),
});

const SYSTEM = (lang: 'fr' | 'en') => `You are the Smart Structuring (data extraction) task of the DocuHero document intelligence service. You turn unstructured text into reusable structured data.
${UNTRUSTED_DATA_RULES}
Produce:
- documentType: short label (e.g. "contract", "invoice", "meeting minutes", "report").
- entities: people, organizations, dates, amounts, locations, identifiers found in the text. type is one of: ${ENTITY_TYPES.join(', ')}.
  "value" as written, "normalized" optional (ISO date YYYY-MM-DD, number with currency code…), "sourceText" = exact quote containing it, "blockId".
- fields: the 5-12 key fields a reader of this documentType expects (e.g. for an invoice: number, date, total, supplier…).
  status "found" with value + exact sourceText + blockId; "missing" (value null) when the document does not contain it; "uncertain" when ambiguous.
- tables: data that is naturally tabular in the text (rows of comparable items). Every cell must come from the text.
- lists: enumerations, steps, action items, requirements found in the text.
STRICT RULES: never add information absent from the document; never guess a missing value; quotes must be exact.
${languageInstruction(lang)}
Return JSON with keys documentType, entities, fields, tables, lists.`;

function normalizeEntityType(raw: string): EntityType {
  const key = raw.toLowerCase();
  const direct = ENTITY_TYPES.find((t) => key === t);
  if (direct) return direct;
  if (/person|people|name|personne/.test(key)) return 'person';
  if (/org|company|entreprise|société|institution/.test(key)) return 'organization';
  if (/date|time|deadline|échéance/.test(key)) return 'date';
  if (/amount|money|price|montant|cost|total|currency|budget/.test(key)) return 'amount';
  if (/loc|place|address|city|country|lieu|adresse/.test(key)) return 'location';
  if (/id|number|ref|code|numéro/.test(key)) return 'identifier';
  return 'other';
}

const cellText = (c: string | number | null): string => (c === null ? '' : String(c).trim());

export function validateStructure(blocks: Block[], raw: RawStructure): { data: StructuredData; dropped: number } {
  let dropped = 0;
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const textOf = (ids: string[]) => ids.map((id) => byId.get(id)?.text ?? '').join('\n');
  const entities: StructuredData['entities'] = [];
  const entityKeys = new Set<string>();
  for (const e of raw.entities) {
    const hit = locateQuote(blocks, e.sourceText, e.blockId);
    if (!hit) {
      dropped++;
      continue;
    }
    const type = normalizeEntityType(e.type);
    const key = `${type}|${canonical(e.value)}`;
    if (entityKeys.has(key)) continue;
    entityKeys.add(key);
    const quote = hit.block.text.slice(hit.start, hit.end);
    const valueInQuote = findAllTolerant(quote, e.value).length > 0 || findAllTolerant(hit.block.text, e.value).length > 0;
    entities.push({
      id: shortId('ent'),
      type,
      value: e.value.trim(),
      ...(e.normalized ? { normalized: e.normalized.trim() } : {}),
      sourceText: quote,
      blockId: hit.block.id,
      uncertain: Boolean(e.uncertain) || !valueInQuote,
    });
  }

  const fields: StructuredData['fields'] = [];
  const fieldNames = new Set<string>();
  for (const f of raw.fields) {
    const nameKey = canonical(f.name);
    if (fieldNames.has(nameKey)) continue;
    fieldNames.add(nameKey);
    const value = f.value?.trim() || null;
    const declared = f.status.toLowerCase();
    if (!value || declared.startsWith('miss')) {
      fields.push({ id: shortId('fld'), name: f.name.trim(), value: null, status: 'missing' });
      continue;
    }
    const hit = f.sourceText ? locateQuote(blocks, f.sourceText, f.blockId ?? undefined) : null;
    const supported = hit !== null && tokenCoverage(value, hit.block.text) >= 0.6;
    fields.push({
      id: shortId('fld'),
      name: f.name.trim(),
      value,
      status: supported && !declared.startsWith('uncert') ? 'found' : 'uncertain',
      ...(hit ? { sourceText: hit.block.text.slice(hit.start, hit.end), blockId: hit.block.id } : {}),
    });
  }

  const allText = blocks.map((b) => b.text).join('\n');
  const tables: StructuredData['tables'] = [];
  for (const t of raw.tables) {
    const sourceIds = t.sourceBlockIds.filter((id) => byId.has(id));
    const reference = sourceIds.length ? textOf(sourceIds) : allText;
    const rows = t.rows.map((r) => t.columns.map((_, i) => cellText(r[i] ?? null)));
    const cells = rows.flat().filter(Boolean);
    const supported = cells.filter((c) => tokenCoverage(c, reference) >= 0.5 || findAllTolerant(reference, c).length > 0);
    if (rows.length === 0 || cells.length === 0 || supported.length / cells.length < 0.75) {
      dropped++;
      continue;
    }
    tables.push({ id: shortId('tbl'), title: t.title.trim(), columns: t.columns.map((c) => c.trim()), rows, sourceBlockIds: sourceIds });
  }

  const lists: StructuredData['lists'] = [];
  for (const l of raw.lists) {
    const sourceIds = l.sourceBlockIds.filter((id) => byId.has(id));
    const reference = sourceIds.length ? textOf(sourceIds) : allText;
    const items = l.items.map((i) => i.trim()).filter((i) => i && tokenCoverage(i, reference) >= 0.5);
    dropped += l.items.length - items.length;
    if (items.length > 0) lists.push({ id: shortId('lst'), title: l.title.trim(), items, sourceBlockIds: sourceIds });
  }

  return {
    data: {
      documentType: raw.documentType.trim() || 'document',
      entities,
      fields,
      tables,
      lists,
      editedByUser: false,
      updatedAt: new Date().toISOString(),
    },
    dropped,
  };
}

function mergeRaw(parts: RawStructure[]): RawStructure {
  const fields = new Map<string, RawStructure['fields'][number]>();
  for (const part of parts) {
    for (const f of part.fields) {
      const key = canonical(f.name);
      const existing = fields.get(key);
      if (!existing || (!existing.value && f.value)) fields.set(key, f);
    }
  }
  const types = parts.map((p) => p.documentType).filter(Boolean);
  return {
    documentType: types.sort((a, b) => types.filter((t) => t === b).length - types.filter((t) => t === a).length)[0] ?? 'document',
    entities: parts.flatMap((p) => p.entities),
    fields: [...fields.values()],
    tables: parts.flatMap((p) => p.tables),
    lists: parts.flatMap((p) => p.lists),
  };
}

export async function runStructuringTask(blocks: Block[], ctx: TaskContext): Promise<{ data: StructuredData; dropped: number }> {
  const sections = splitIntoSections(blocks, 9000);
  let done = 0;
  const results = await settleLimit(sections, ctx.concurrency, async (section) => {
    const reply = await completeStructured(ctx.llm, {
      system: withInstructions(SYSTEM(ctx.lang), ctx.instructions),
      user: `${sections.length > 1 ? `Part ${section.index + 1}/${sections.length} of a longer document. Report fields as "missing" only if absent from this part.\n` : ''}${renderBlocks(section.blocks)}`,
      schema: RawStructureSchema,
      options: { purpose: 'structuring', maxTokens: 3500 },
    });
    done++;
    ctx.onProgress?.(done / sections.length, `Partie ${done}/${sections.length}`);
    return reply;
  });
  const ok = results.filter((r): r is { ok: true; value: RawStructure } => r.ok).map((r) => r.value);
  if (ok.length === 0) {
    const first = results[0];
    throw first && !first.ok ? first.error : new AppError('LLM_INVALID_RESPONSE', 'Structuration impossible.');
  }
  return validateStructure(blocks, mergeRaw(ok));
}
