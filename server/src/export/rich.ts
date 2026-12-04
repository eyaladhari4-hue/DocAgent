import type { Block, Report, ReportItem, SourceRef, Summary, SummaryItem } from '../types.js';

type Draft = Omit<Block, 'id' | 'index'>;

function finalize(drafts: Draft[]): Block[] {
  return drafts.filter((d) => d.text.trim()).map((d, i) => ({ ...d, id: `x${i}`, index: i }));
}

const LENGTH_LABEL: Record<Summary['length'], string> = { quick: 'Résumé court', standard: 'Résumé moyen', detailed: 'Résumé détaillé' };

function summaryRef(sources: SourceRef[]): string {
  const pages = [...new Set(sources.map((s) => s.page).filter((p): p is number => p !== undefined))];
  const sections = [...new Set(sources.map((s) => s.section).filter((s): s is string => Boolean(s)))];
  const parts = [pages.length ? `p. ${pages.join(', ')}` : '', sections.slice(0, 2).join(' · ')].filter(Boolean);
  return parts.length ? ` (${parts.join(' · ')})` : '';
}

export function summaryToBlocks(summary: Summary, filename: string): Block[] {
  const drafts: Draft[] = [
    { type: 'heading', level: 1, text: `Synthèse — ${filename}` },
    { type: 'paragraph', text: `${LENGTH_LABEL[summary.length]}${summary.focus ? ` · centrée sur : ${summary.focus}` : ''} · généré le ${new Date(summary.generatedAt).toLocaleString('fr-FR')}` },
    { type: 'heading', level: 2, text: 'Vue d’ensemble' },
    { type: 'paragraph', text: summary.overview.text + summaryRef(summary.overview.sources) },
  ];
  if (summary.paragraphs.length) {
    drafts.push({ type: 'heading', level: 2, text: 'Résumé' });
    for (const p of summary.paragraphs) drafts.push({ type: 'paragraph', text: p.text + summaryRef(p.sources) });
  }
  for (const section of summary.outline) {
    drafts.push({ type: 'heading', level: 2, text: section.heading });
    for (const p of section.points) drafts.push({ type: 'list-item', text: p.text + summaryRef(p.sources) });
  }
  const list = (title: string, items: SummaryItem[]) => {
    if (!items.length) return;
    drafts.push({ type: 'heading', level: 2, text: title });
    for (const item of items) drafts.push({ type: 'list-item', text: item.text + summaryRef(item.sources) });
  };
  list('Points clés', summary.mainIdeas);
  list('Faits importants', summary.importantFacts);
  list('Dates et chiffres clés', summary.keyDatesFigures);
  list('Décisions', summary.decisions);
  list('Actions à mener', summary.actionItems);
  list('Questions ouvertes', summary.openQuestions);
  return finalize(drafts);
}

export function reportToBlocks(report: Report, documentNames: string[] = []): Block[] {
  const references: string[] = [];
  const refIndex = new Map<string, number>();
  const cite = (item: ReportItem): string => {
    const numbers = item.sources.map((s) => {
      const label = `${s.filename}${s.page ? `, p. ${s.page}` : ''}${s.section ? `, section « ${s.section} »` : ''}`;
      if (!refIndex.has(label)) {
        references.push(label);
        refIndex.set(label, references.length);
      }
      return refIndex.get(label) as number;
    });
    const unique = [...new Set(numbers)].sort((a, b) => a - b);
    return (unique.length ? ` [${unique.join(', ')}]` : '') + (item.verified === false ? ' (à vérifier)' : '');
  };
  const listSection = (title: string, items: ReportItem[]) => {
    if (!items.length) return;
    drafts.push({ type: 'heading', level: 2, text: title });
    for (const item of items) drafts.push({ type: 'list-item', text: item.text + cite(item) });
  };
  const drafts: Draft[] = [{ type: 'heading', level: 1, text: report.title }];
  drafts.push({ type: 'paragraph', text: `Rapport généré le ${new Date(report.createdAt).toLocaleString('fr-FR')} à partir de ${report.documentIds.length} document(s).` });
  if (report.executiveSummary) {
    drafts.push({ type: 'heading', level: 2, text: 'Résumé exécutif' });
    drafts.push({ type: 'paragraph', text: report.executiveSummary.text + cite(report.executiveSummary) });
  }
  if (report.context.length) {
    drafts.push({ type: 'heading', level: 2, text: 'Contexte' });
    for (const item of report.context) drafts.push({ type: 'paragraph', text: item.text + cite(item) });
  }
  if (documentNames.length) {
    drafts.push({ type: 'heading', level: 2, text: 'Documents sources' });
    documentNames.forEach((name, i) => drafts.push({ type: 'list-item', text: `D${i + 1} — ${name}` }));
  }
  for (const section of report.sections) {
    drafts.push({ type: 'heading', level: 2, text: section.title });
    for (const p of section.paragraphs) drafts.push({ type: 'paragraph', text: p.text + cite(p) });
    if (section.table) {
      if (section.table.title) drafts.push({ type: 'paragraph', text: section.table.title });
      drafts.push({ type: 'table-row', text: section.table.columns.join(' | ') });
      for (const row of section.table.rows) drafts.push({ type: 'table-row', text: row.map((c) => c || '—').join(' | ') });
    }
  }
  listSection('Constats clés', report.findings);
  listSection('Informations extraites', report.extractedInformation);
  listSection('Incohérences', report.inconsistencies);
  listSection('Points à vérifier', report.pointsToVerify);
  if (report.conclusion) {
    drafts.push({ type: 'heading', level: 2, text: 'Conclusion' });
    drafts.push({ type: 'paragraph', text: report.conclusion.text + cite(report.conclusion) });
  }
  listSection('Recommandations', report.recommendations);
  if (references.length) {
    drafts.push({ type: 'heading', level: 2, text: 'Références' });
    references.forEach((ref, i) => drafts.push({ type: 'list-item', text: `[${i + 1}] ${ref}` }));
  }
  return finalize(drafts);
}
