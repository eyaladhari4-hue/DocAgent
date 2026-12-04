import { Columns2, GitCompareArrows } from 'lucide-react';
import { useState } from 'react';
import { DocumentPicker } from '../../components/layout/DocumentPicker';
import { PageHeader } from '../../components/layout/PageHeader';
import { useApp } from '../../store/app';
import { ComparePanel } from './ComparePanel';
import { ProposalsPanel } from './ProposalsPanel';

export function ReviewView() {
  const { reviewDocId, setReviewDoc, documents } = useApp();
  const [mode, setMode] = useState<'proposals' | 'compare'>('proposals');
  const doc = documents.find((d) => d.id === reviewDocId) ?? null;
  const docId = doc?.id ?? null;

  return (
    <main id="page-review" className="relative z-10 flex-grow">
      <div className="max-w-[1500px] mx-auto px-4 sm:px-6 lg:px-8 pt-8 pb-24 space-y-6">
        <PageHeader kicker="Section 4" title="Révision" accent="et comparaison" icon={<Columns2 className="w-3.5 h-3.5" />} description="Relisez les propositions de l’IA côte à côte avec l’original annoté, ou comparez deux états d’un même document, voire plusieurs documents différents. Chaque différence est surlignée, navigable et peut être acceptée ou rejetée.">
          <DocumentPicker id="review-doc-picker" documents={documents} value={docId} onChange={setReviewDoc} label="Document à réviser" />
        </PageHeader>

        <div role="tablist" aria-label="Mode de révision" className="inline-flex p-1 rounded-2xl bg-slate-900/90 border border-white/10">
          <button type="button" role="tab" aria-selected={mode === 'proposals'} onClick={() => setMode('proposals')} className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl font-tech font-bold text-xs uppercase tracking-wider ${mode === 'proposals' ? 'bg-violet-500/25 text-white border border-violet-300/50' : 'text-slate-400 border border-transparent'}`}>
            <Columns2 className="w-4 h-4" /> Propositions de l’IA
          </button>
          <button type="button" role="tab" aria-selected={mode === 'compare'} onClick={() => setMode('compare')} className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl font-tech font-bold text-xs uppercase tracking-wider ${mode === 'compare' ? 'bg-violet-500/25 text-white border border-violet-300/50' : 'text-slate-400 border border-transparent'}`}>
            <GitCompareArrows className="w-4 h-4" /> Comparer deux états ou plusieurs documents
          </button>
        </div>

        {mode === 'compare' ? (
          <ComparePanel docId={docId} />
        ) : doc ? (
          <ProposalsPanel key={doc.id} docId={doc.id} />
        ) : (
          <div className="rounded-3xl bg-[#0B1121]/90 border border-dashed border-white/20 p-10 text-center space-y-2">
            <p className="font-tech font-bold uppercase tracking-wider text-white">Aucun document sélectionné</p>
            <p className="text-sm text-slate-400">{documents.length ? 'Choisissez le document à réviser dans le sélecteur ci-dessus.' : 'Importez d’abord un document dans Analyser ou dans Intelligence documentaire.'}</p>
          </div>
        )}
      </div>
    </main>
  );
}
