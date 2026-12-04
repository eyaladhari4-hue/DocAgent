import type { CompletionOptions, LLMMessage, LLMProvider } from '../../src/llm/provider.js';
import { contentTokens, splitSentences } from '../../src/util/text.js';

export type Handler = (messages: LLMMessage[], options: CompletionOptions) => string | Promise<string>;

export class ScriptedLLM implements LLMProvider {
  readonly name = 'scripted';
  readonly model = 'scripted-model';
  readonly configured: boolean;
  readonly calls: { purpose?: string; messages: LLMMessage[]; options: CompletionOptions }[] = [];
  private readonly handlers = new Map<string, Handler>();

  constructor(configured = true) {
    this.configured = configured;
  }

  on(purpose: string, handler: Handler): this {
    this.handlers.set(purpose, handler);
    return this;
  }

  async complete(messages: LLMMessage[], options: CompletionOptions = {}): Promise<string> {
    this.calls.push({ purpose: options.purpose, messages, options });
    const handler = this.handlers.get(options.purpose ?? '') ?? this.handlers.get('*');
    if (!handler) throw new Error(`No scripted handler for purpose "${options.purpose}"`);
    return handler(messages, options);
  }

  callsFor(purpose: string) {
    return this.calls.filter((c) => c.purpose === purpose);
  }
}

export const lastUser = (messages: LLMMessage[]): string => [...messages].reverse().find((m) => m.role === 'user')?.content ?? '';

export function promptBlocks(prompt: string): { id: string; text: string }[] {
  const out: { id: string; text: string }[] = [];
  for (const line of prompt.split('\n')) {
    const m = /^\[(b\d+)\] \([^)]*\) (.*)$/.exec(line);
    if (m) out.push({ id: m[1], text: m[2] });
  }
  return out;
}

export function promptPassages(prompt: string): { id: string; text: string }[] {
  const out: { id: string; text: string }[] = [];
  const re = /<passage id="([^"]+)"[^>]*>\n([\s\S]*?)\n<\/passage>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(prompt)) !== null) out.push({ id: m[1], text: m[2] });
  return out;
}

const KNOWN_ERRORS: Array<[RegExp, string, string, string]> = [
  [/Les livrable serons envoyer/, 'Les livrables seront transmis', 'grammar', 'Accord du pluriel et futur du verbe être.'],
  [/recieve/, 'receive', 'spelling', 'Spelling.'],
];

export const correctionResponder: Handler = (messages) => {
  const corrections = [];
  for (const block of promptBlocks(lastUser(messages))) {
    for (const [re, fix, category, explanation] of KNOWN_ERRORS) {
      const m = re.exec(block.text);
      if (m) corrections.push({ blockId: block.id, original: m[0], corrected: fix, category, explanation, confidence: 0.95 });
    }
  }
  return JSON.stringify({ corrections });
};

export const consistencyResponder: Handler = (messages) => {
  const blocks = promptBlocks(lastUser(messages));
  const find = (needle: string) => blocks.find((b) => b.text.includes(needle));
  const issues = [];
  const budgetA = find("4,2 millions d'euros");
  const budgetB = find("3,8 millions d'euros");
  if (budgetA && budgetB) {
    issues.push({
      kind: 'quantity',
      certainty: 'confirmed',
      description: 'Le budget total diffère entre le contexte (4,2 M€) et le calendrier (3,8 M€).',
      blockId: budgetB.id,
      originalText: "Le budget total du projet s'élève à 3,8 millions d'euros",
      evidence: [{ blockId: budgetA.id, text: "Le budget total alloué au projet est de 4,2 millions d'euros" }],
      suggestedResolution: 'Vérifier le montant correct auprès du client et harmoniser les deux sections.',
      confidence: 0.92,
    });
  }
  const sig = find('18 mars 2026');
  const audit = find('24 mars 2026');
  if (sig && audit) {
    issues.push({
      kind: 'date',
      certainty: 'confirmed',
      description: "La signature (18 mars) est annoncée après l'audit, alors que l'audit est prévu le 24 mars.",
      blockId: sig.id,
      originalText: 'La signature du contrat est fixée au 18 mars 2026',
      evidence: [{ blockId: audit.id, text: 'Audit de sécurité prévu le 24 mars 2026' }],
      confidence: 0.88,
    });
  }
  issues.push({ kind: 'name', certainty: 'confirmed', description: 'Nom incohérent', blockId: 'b1', originalText: 'Jean-Pierre Martin', evidence: [], confidence: 0.4 });
  return JSON.stringify({ issues });
};

export const structuringResponder: Handler = (messages) => {
  const blocks = promptBlocks(lastUser(messages));
  const entities = [];
  const fields = [];
  const nordwind = blocks.find((b) => b.text.includes('Nordwind SAS'));
  if (nordwind) {
    entities.push({ type: 'organization', value: 'Nordwind SAS', sourceText: 'La société Nordwind SAS', blockId: nordwind.id });
    entities.push({ type: 'amount', value: "4,2 millions d'euros", normalized: '4200000 EUR', sourceText: "4,2 millions d'euros", blockId: nordwind.id });
    fields.push({ name: 'Client', value: 'Nordwind SAS', status: 'found', sourceText: 'La société Nordwind SAS', blockId: nordwind.id });
  }
  const dupont = blocks.find((b) => b.text.includes('Marie Dupont'));
  if (dupont) entities.push({ type: 'person', value: 'Marie Dupont', sourceText: 'Marie Dupont', blockId: dupont.id });
  entities.push({ type: 'person', value: 'Paul Invented', sourceText: 'Paul Invented signe le contrat', blockId: 'b1' });
  fields.push({ name: 'Numéro de contrat', value: null, status: 'missing' });
  const items = blocks.filter((b) => /Audit|Formation|Rapport final/.test(b.text));
  return JSON.stringify({
    documentType: 'proposition commerciale',
    entities,
    fields,
    tables: [],
    lists: items.length ? [{ title: 'Livrables', items: items.map((b) => b.text), sourceBlockIds: items.map((b) => b.id) }] : [],
  });
};

export const summaryResponder: Handler = (messages) => {
  const prompt = lastUser(messages);
  const blocks = promptBlocks(prompt);
  const first = blocks.find((b) => b.text.includes('Nordwind')) ?? blocks[0];
  const ids = blocks.map((b) => b.id);
  return JSON.stringify({
    overview: { text: 'Nordwind SAS prévoit une infrastructure IA souveraine sur 3 centres européens.', sources: first ? [first.id] : [] },
    mainIdeas: [{ text: 'Le projet couvre 3 centres européens.', sources: first ? [first.id] : [] }],
    importantFacts: [
      { text: "Budget annoncé : 4,2 millions d'euros.", sources: first ? [first.id] : [] },
      { text: "Retour sur investissement de 68 % dès l'an 1.", sources: [] },
    ],
    keyDatesFigures: blocks.filter((b) => /2026/.test(b.text)).slice(0, 2).map((b) => ({ text: b.text, sources: [b.id] })),
    decisions: [],
    actionItems: [],
    openQuestions: [],
    outline: [],
    paragraphs: [],
    _seen: ids.length,
  });
};

export const chatResponder: Handler = (messages) => {
  const prompt = lastUser(messages);
  const question = /Question: (.*)$/s.exec(prompt)?.[1] ?? '';
  if (/capital|capitale|weather|météo|recipe|recette|python/i.test(question)) {
    return JSON.stringify({ status: 'off_topic', answer: '', citations: [] });
  }
  const qTokens = new Set(contentTokens(question));
  let best: { id: string; sentence: string; score: number } | null = null;
  for (const passage of promptPassages(prompt)) {
    for (const sentence of splitSentences(passage.text)) {
      const score = contentTokens(sentence).filter((t) => qTokens.has(t)).length;
      if (score >= 2 && (!best || score > best.score)) best = { id: passage.id, sentence, score };
    }
  }
  if (!best) return JSON.stringify({ status: 'not_found', answer: '', citations: [] });
  return JSON.stringify({ status: 'answered', answer: best.sentence, citations: [{ chunkId: best.id, quote: best.sentence }] });
};

export function fullAnalysisLLM(): ScriptedLLM {
  return new ScriptedLLM()
    .on('correction', correctionResponder)
    .on('consistency', consistencyResponder)
    .on('structuring', structuringResponder)
    .on('summary', summaryResponder)
    .on('chat', chatResponder);
}

const docRefs = (prompt: string): { ref: string; text: string }[] => {
  const out: { ref: string; text: string }[] = [];
  for (const line of prompt.split('\n')) {
    const m = /^\[(D\d+:b\d+)\] (?:\([^)]*\) )?(.*)$/.exec(line);
    if (m) out.push({ ref: m[1], text: m[2] });
  }
  return out;
};

export function platformLLM(): ScriptedLLM {
  return fullAnalysisLLM()
    .on('comprehension', (m) => {
      const bs = promptBlocks(lastUser(m));
      const paragraphs = bs.filter((b) => b.text.length > 40);
      const first = paragraphs[0] ?? bs[0];
      const faulty = bs.find((b) => /\b(serons|livrable serons|doivent)\b/.test(b.text));
      const number = bs.find((b) => /\d[\d\s,.]*\s?(millions?|euros?|€)/i.test(b.text));
      const numberText = number ? /\d[\d\s,.]*\s?(millions?|euros?|€)/i.exec(number.text)![0].trim() : '';
      return JSON.stringify({
        documentType: 'document professionnel',
        summary: (first?.text ?? 'Document').slice(0, 140),
        errors: { count: faulty ? 2 : 0, examples: faulty ? [{ blockId: faulty.id, excerpt: /serons|doivent/.exec(faulty.text)![0], detail: 'Conjugaison incorrecte.', suggestion: 'seront' }] : [] },
        structure: { count: 2, suggestions: [{ blockId: '', excerpt: '', detail: 'Ajouter une conclusion récapitulant les engagements.' }, { blockId: paragraphs[1]?.id ?? '', excerpt: '', detail: 'Scinder ce paragraphe trop long.' }] },
        coherence: { count: number ? 1 : 0, issues: number ? [{ blockId: number.id, excerpt: numberText, detail: 'Ce montant est différent ailleurs dans le document.' }] : [] },
      });
    })
    .on('restructure', (m) => {
      const ids = promptBlocks(lastUser(m)).map((b) => b.id);
      const half = Math.ceil(ids.length / 2);
      return JSON.stringify({
        sections: [
          { title: 'Contexte et objectifs', level: 1, blockIds: ids.slice(0, half) },
          { title: 'Mise en œuvre et échéances', level: 1, blockIds: ids.slice(half) },
        ],
        merges: [],
        splits: [],
        rationale: 'Regroupement en deux parties : le contexte puis la mise en œuvre.',
      });
    })
    .on('targeted-edit', (m) => {
      const passage = /Passage to rewrite:\n<document>\n([\s\S]*?)\n<\/document>/.exec(lastUser(m))?.[1] ?? '';
      const rewritten = passage.replace(/\bdoivent\b/g, 'devront').replace(/\bserons\b/g, 'seront').replace(/^./, (c) => c.toUpperCase());
      return JSON.stringify({ rewritten: rewritten === passage ? `${passage.replace(/\.$/, '')} — formulation clarifiée.` : rewritten, explanation: 'Formulation plus claire, sens conservé.' });
    })
    .on('report-notes', (m) => JSON.stringify({ notes: docRefs(lastUser(m)).slice(0, 6).map((r) => ({ text: r.text.slice(0, 160), sources: [r.ref] })) }))
    .on('report', (m) => {
      const refs = docRefs(lastUser(m)).filter((r) => r.text.length > 30);
      const item = (i: number) => (refs[i] ? { text: refs[i].text.slice(0, 200), sources: [refs[i].ref] } : { text: 'Aucune information.', sources: [] });
      return JSON.stringify({
        title: 'Rapport de synthèse',
        executiveSummary: item(0),
        sections: [
          { title: 'Contexte', paragraphs: [item(1), item(2)], table: null },
          { title: 'Engagements et échéances', paragraphs: [item(3)], table: { title: 'Points clés', columns: ['Élément', 'Référence'], rows: refs.slice(0, 3).map((r) => [r.text.slice(0, 60), r.ref]) } },
        ],
        context: [item(1)],
        findings: [item(4)],
        extractedInformation: [item(2)],
        inconsistencies: [],
        pointsToVerify: [{ text: 'Confirmer les montants avec le client.', sources: [] }],
        conclusion: item(5),
        recommendations: [{ text: 'Valider les points ouverts avec les parties prenantes.', sources: [] }],
      });
    })
    .on('report-section', (m) => {
      const refs = docRefs(lastUser(m)).filter((r) => r.text.length > 30);
      return JSON.stringify({ paragraphs: refs.slice(0, 2).map((r) => ({ text: r.text.slice(0, 200), sources: [r.ref] })) });
    })
    .on('voice-command', () => JSON.stringify({ action: 'none' }));
}
