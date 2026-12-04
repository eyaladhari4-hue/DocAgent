import { ArrowLeft, Copy, Download, RefreshCw } from 'lucide-react';
import { paragraphLabel } from '../../lib/segments';
import { useApp } from '../../store/app';
import type { Block, DocumentSummary, RichFormat, Summary, SummaryItem } from '../../types';
import { useIntelligenceUi } from './ui';

export type Density = 'compact' | 'comfortable';

export const LENGTH_LABEL = { quick: 'Résumé rapide', standard: 'Résumé standard', detailed: 'Résumé détaillé' } as const;
export const FORMAT_LABEL = { key_points: 'Points clés', paragraphs: 'Paragraphes exécutifs', structured: 'Plan structuré' } as const;
export const FOCUS_LABEL = { full: 'Synthèse complète', decisions: 'Décisions et actions', citations: 'Citations traçables' } as const;

const EXPORTS: { format: RichFormat; label: string }[] = [
  { format: 'docx', label: 'DOCX' },
  { format: 'pdf', label: 'PDF' },
  { format: 'txt', label: 'TXT' },
  { format: 'md', label: 'Markdown' },
];

function sourceLabel(item: SummaryItem, blocks: Block[] = []): string {
  const paragraphs = item.sources.map((s) => blocks.findIndex((b) => b.id === s.blockId)).filter((i) => i >= 0).map(paragraphLabel);
  const pages = [...new Set(item.sources.map((s) => s.page).filter((p): p is number => p !== undefined))];
  const sections = [...new Set(item.sources.map((s) => s.section).filter((s): s is string => Boolean(s)))];
  return [paragraphs.length ? [...new Set(paragraphs)].join(', ') : '', pages.length ? `page ${pages.join(', ')}` : '', sections.slice(0, 2).join(' · ')].filter(Boolean).join(' · ');
}

export function summaryToMarkdown(summary: Summary, doc: DocumentSummary): string {
  const out = [`# Résumé — ${doc.filename}`, '', `_${LENGTH_LABEL[summary.length]} · ${FORMAT_LABEL[summary.format]} · ${FOCUS_LABEL[summary.focus]} · ${summary.strategy === 'hierarchical' ? `stratégie hiérarchique (${summary.sectionCount} parties)` : 'stratégie directe'}_`, '', '## Vue d’ensemble', summary.overview.text, ''];
  const list = (title: string, items: SummaryItem[]) => {
    if (!items.length) return;
    out.push(`## ${title}`, ...items.map((i) => `- ${i.text}${sourceLabel(i) ? ` (${sourceLabel(i)})` : ''}`), '');
  };
  if (summary.paragraphs.length) out.push('## Synthèse', ...summary.paragraphs.map((p) => `${p.text}\n`));
  list('Idées principales', summary.mainIdeas);
  list('Faits importants', summary.importantFacts);
  list('Dates et chiffres', summary.keyDatesFigures);
  list('Décisions', summary.decisions);
  list('Actions', summary.actionItems);
  list('Questions ouvertes', summary.openQuestions);
  for (const section of summary.outline) list(section.heading, section.points);
  return out.join('\n');
}

export function SummaryResult({
  summary,
  doc,
  blocks,
  density,
  onDensity,
  onCopy,
  onExport,
  onAgain,
  onBack,
}: {
  summary: Summary;
  doc: DocumentSummary;
  blocks: Block[];
  density: Density;
  onDensity: (d: Density) => void;
  onCopy: () => void;
  onExport: (format: RichFormat) => void;
  onAgain: () => void;
  onBack: () => void;
}) {
  const { highlight, setHighlight } = useIntelligenceUi();
  const setSelection = useApp((s) => s.setSelection);
  const compact = density === 'compact';
  let delay = 0;
  const next = () => `${(delay++ * 0.09).toFixed(2)}s`;

  const trace = (item: SummaryItem) => {
    const ids = item.sources.map((s) => s.blockId).filter((id) => blocks.some((b) => b.id === id));
    if (!ids.length) return;
    setHighlight(ids);
    setSelection({ kind: 'blocks', blockIds: ids });
  };

  const renderItem = (item: SummaryItem, tone: string) => {
    const label = sourceLabel(item, blocks);
    const active = item.sources.some((s) => highlight.includes(s.blockId));
    return (
      <li key={item.text} className={`${compact ? 'text-[13px] leading-snug' : 'text-sm leading-relaxed'} text-slate-200 flex gap-2`}>
        <span className={tone}>▸</span>
        <span>
          <span className="a11y-doc">{item.text}</span>
          {label && (
            <button type="button" onClick={() => trace(item)} title="Mettre en évidence le passage source dans le document 3D" className={`ml-1.5 inline-block text-[10px] font-tech uppercase tracking-wider border rounded px-1 transition-all ${active ? 'border-amber-300 text-amber-200 bg-amber-500/15' : 'border-white/10 text-slate-400 hover:text-amber-200 hover:border-amber-400/50'}`}>
              {label}
            </button>
          )}
        </span>
      </li>
    );
  };

  const block = (title: string, items: SummaryItem[], tone: string) =>
    items.length > 0 && (
      <section className={`card-reveal rounded-2xl bg-[#0B121E]/90 border border-white/10 ${compact ? 'p-3 space-y-1' : 'p-5 space-y-2'}`} style={{ animationDelay: next() }}>
        <h3 className={`font-tech font-bold text-xs uppercase tracking-[0.25em] ${tone}`}>{title}</h3>
        <ul className={compact ? 'space-y-1' : 'space-y-2'}>
          {items.map((i) => renderItem(i, tone))}
        </ul>
      </section>
    );

  return (
    <div className={compact ? 'space-y-3' : 'space-y-5'} id="summary-result">
      <div className="card-reveal flex flex-wrap items-end justify-between gap-3" style={{ animationDelay: next() }}>
        <div>
          <div className="font-tech font-bold text-xs uppercase tracking-[0.3em] text-amber-300">Résumé du document</div>
          <h2 className="font-display font-black text-xl text-white">{doc.filename}</h2>
          <div className="text-xs text-slate-400 mt-1">
            {LENGTH_LABEL[summary.length]} · {FORMAT_LABEL[summary.format]} · {FOCUS_LABEL[summary.focus]} · {summary.scope.kind === 'document' ? 'document entier' : 'sélection'} ·{' '}
            {summary.strategy === 'hierarchical' ? `stratégie hiérarchique sur ${summary.sectionCount} parties (document complet)` : 'stratégie directe'} · {new Date(summary.generatedAt).toLocaleString('fr-FR')}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="inline-flex p-0.5 rounded-xl bg-slate-950 border border-white/10" role="group" aria-label="Densité">
            {(['compact', 'comfortable'] as Density[]).map((d) => (
              <button key={d} type="button" aria-pressed={density === d} onClick={() => onDensity(d)} className={`px-2.5 py-1.5 rounded-lg text-[11px] font-tech font-bold uppercase ${density === d ? 'bg-amber-500/20 text-white' : 'text-slate-400'}`}>
                {d === 'compact' ? 'Compacte' : 'Confortable'}
              </button>
            ))}
          </div>
          <button type="button" onClick={onCopy} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-cyan-400/40 text-cyan-100 text-xs font-tech font-bold uppercase tracking-wider hover:bg-cyan-500/10">
            <Copy className="w-4 h-4" /> Copier le résumé
          </button>
          {EXPORTS.map((e) => (
            <button key={e.format} type="button" onClick={() => onExport(e.format)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-cyan-400/40 text-cyan-100 text-xs font-tech font-bold uppercase tracking-wider hover:bg-cyan-500/10">
              <Download className="w-4 h-4" /> {e.label}
            </button>
          ))}
          <button type="button" onClick={onAgain} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-400/40 text-amber-100 text-xs font-tech font-bold uppercase tracking-wider hover:bg-amber-500/10">
            <RefreshCw className="w-4 h-4" /> Régénérer
          </button>
          <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/15 text-slate-300 text-xs font-tech font-bold uppercase tracking-wider hover:text-white">
            <ArrowLeft className="w-4 h-4" /> Réglages
          </button>
        </div>
      </div>

      <section className={`card-reveal rounded-2xl bg-gradient-to-br from-amber-500/10 to-cyan-500/10 border border-amber-400/40 ${compact ? 'p-4' : 'p-6'} space-y-2`} style={{ animationDelay: next() }}>
        <h3 className="font-tech font-bold text-xs uppercase tracking-[0.25em] text-amber-300">Vue d’ensemble</h3>
        <ul>
          {renderItem(summary.overview, 'text-amber-300')}
        </ul>
      </section>

      {summary.format === 'paragraphs' && summary.paragraphs.length > 0 && block('Paragraphes exécutifs', summary.paragraphs, 'text-sky-300')}

      {summary.format === 'structured' &&
        summary.outline.map((section) => (
          <div key={section.heading}>{block(section.heading, section.points, 'text-violet-300')}</div>
        ))}

      <div className={`grid md:grid-cols-2 ${compact ? 'gap-2' : 'gap-4'}`}>
        {block('Idées principales', summary.mainIdeas, 'text-cyan-300')}
        {block('Faits importants', summary.importantFacts, 'text-sky-300')}
        {block('Dates et chiffres', summary.keyDatesFigures, 'text-amber-300')}
        {block('Décisions', summary.decisions, 'text-emerald-300')}
        {block('Actions', summary.actionItems, 'text-violet-300')}
        {block('Questions ouvertes', summary.openQuestions, 'text-rose-300')}
      </div>
    </div>
  );
}
