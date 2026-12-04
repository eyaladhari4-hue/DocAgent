import { LoaderCircle, PencilLine, RotateCcw, Save, Sparkles, Undo2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import { finalBlocks, OPERATION_LABEL, paragraphLabel } from '../../lib/segments';
import { errorText, useApp } from '../../store/app';
import type { AnalysisPayload, TargetedOperation } from '../../types';
import { ProposalCard } from './ProposalCard';

const ACTIONS: { operation: TargetedOperation; instruction: string }[] = [
  { operation: 'correct', instruction: 'Corrige les fautes d’orthographe, de grammaire et de ponctuation.' },
  { operation: 'rephrase', instruction: 'Reformule avec d’autres mots, sans changer le sens ni les faits.' },
  { operation: 'simplify', instruction: 'Simplifie pour que ce soit compris par tous, sans perdre d’information.' },
  { operation: 'expand', instruction: 'Développe en explicitant ce qui est implicite, uniquement à partir du document.' },
  { operation: 'tone', instruction: 'Rends le ton plus formel et professionnel.' },
];

export function ParagraphEditor({ docId, payload }: { docId: string; payload: AnalysisPayload }) {
  const { selection, setAnalysis, notify } = useApp();
  const blocks = useMemo(() => finalBlocks(payload), [payload]);
  const blockId = selection.kind === 'blocks' && selection.blockIds.length === 1 ? selection.blockIds[0] : selection.kind === 'passage' && selection.start.blockId === selection.end.blockId ? selection.start.blockId : null;
  const index = blocks.findIndex((b) => b.id === blockId);
  const block = index >= 0 ? blocks[index] : null;
  const original = payload.workingBlocks.find((b) => b.id === blockId)?.text ?? '';
  const passage = selection.kind === 'passage' && block && selection.end.offset > selection.start.offset ? { start: selection.start.offset, end: selection.end.offset } : undefined;
  const [text, setText] = useState(block?.text ?? '');
  const [custom, setCustom] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => setText(block?.text ?? ''), [block?.text, blockId]);

  if (selection.kind === 'document') return null;
  if (!block) {
    return (
      <section className="rounded-2xl bg-[#0B121E]/95 border border-white/10 p-4 text-sm text-slate-400" id="paragraph-editor">
        Plusieurs paragraphes sont sélectionnés : ils servent de cible aux modes Résumé, Correction, Cohérence et Structuration. Sélectionnez un seul paragraphe ou un passage dans un paragraphe pour l’éditer.
      </section>
    );
  }

  const run = async (key: string, fn: () => Promise<AnalysisPayload>, ok: string) => {
    setBusy(key);
    try {
      setAnalysis(docId, await fn());
      notify('success', ok);
    } catch (e) {
      notify('error', errorText(e));
    } finally {
      setBusy(null);
    }
  };

  const propose = (operation: TargetedOperation, instruction: string) =>
    run(operation, () => api.proposeTargetedEdit(docId, { blockId: block.id, instruction, operation, ...(passage ? { selection: passage } : {}) }), 'Proposition prête : rien n’est appliqué tant que vous ne l’avez pas acceptée.');

  const pending = payload.analysis.targetedEdits.filter((e) => e.blockId === block.id && e.status === 'pending');
  const hasSuggestion = payload.analysis.targetedEdits.some((e) => e.blockId === block.id && e.status !== 'rejected') || payload.analysis.changes.some((c) => c.blockId === block.id);
  const modified = block.text !== original;

  return (
    <section className="rounded-2xl bg-[#0B121E]/95 border border-cyan-400/40 p-5 space-y-3 shadow-[0_0_30px_rgba(0,229,255,0.08)]" id="paragraph-editor">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-tech font-bold text-sm uppercase tracking-wider text-cyan-300 flex items-center gap-2">
          <PencilLine className="w-4 h-4" /> Modifier ce paragraphe · {paragraphLabel(index)}
        </h3>
        {passage && <span className="text-xs text-slate-400">Passage ciblé : « {block.text.slice(passage.start, passage.end).slice(0, 80)} »</span>}
      </div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} aria-label="Texte du paragraphe" className="w-full rounded-xl bg-slate-950 border border-white/10 focus:border-cyan-400/60 focus:outline-none px-3 py-2 text-sm text-white leading-relaxed font-[Inter]" />
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy !== null || text === block.text || !text.trim()} onClick={() => void run('save', () => api.setBlock(docId, block.id, text), 'Modification du paragraphe enregistrée.')} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-cyan-400/60 text-cyan-100 text-xs font-tech font-bold uppercase disabled:opacity-40">
          {busy === 'save' ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Enregistrer la modification
        </button>
        <button type="button" disabled={busy !== null || !hasSuggestion} onClick={() => void run('suggestion', () => api.resetBlock(docId, block.id, 'suggestion'), 'Paragraphe remis à la suggestion de l’IA.')} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-violet-400/50 text-violet-100 text-xs font-tech font-bold uppercase disabled:opacity-40">
          <Sparkles className="w-3.5 h-3.5" /> Revenir à la suggestion de l’IA
        </button>
        <button type="button" disabled={busy !== null || !modified} onClick={() => void run('original', () => api.resetBlock(docId, block.id, 'original'), 'Paragraphe remis à l’original.')} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/20 text-slate-200 text-xs font-tech font-bold uppercase disabled:opacity-40">
          <Undo2 className="w-3.5 h-3.5" /> Revenir à l’original
        </button>
      </div>
      <div className="space-y-2 pt-1 border-t border-white/10">
        <span className="font-tech font-bold text-[11px] uppercase tracking-wider text-slate-400">Demander une proposition à l’IA {passage ? 'pour le passage sélectionné' : 'pour ce paragraphe'}</span>
        <div className="flex flex-wrap gap-1.5">
          {ACTIONS.map((a) => (
            <button key={a.operation} type="button" disabled={busy !== null || !payload.llmConfigured} onClick={() => void propose(a.operation, a.instruction)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-white/15 text-xs font-tech font-bold uppercase text-slate-200 hover:border-cyan-400/50 disabled:opacity-40">
              {busy === a.operation && <LoaderCircle className="w-3 h-3 animate-spin" />} {OPERATION_LABEL[a.operation]}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <input value={custom} onChange={(e) => setCustom(e.target.value.slice(0, 600))} placeholder="Instruction personnalisée, ex. : rends ce passage plus percutant pour des décideurs" aria-label="Instruction personnalisée" className="flex-1 min-w-0 rounded-lg bg-slate-950 border border-white/10 px-3 py-1.5 text-sm text-white focus:outline-none focus:border-cyan-400/60" />
          <button type="button" disabled={busy !== null || custom.trim().length < 2 || !payload.llmConfigured} onClick={() => void propose('custom', custom.trim())} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-cyan-400/50 text-cyan-100 text-xs font-tech font-bold uppercase disabled:opacity-40">
            {busy === 'custom' ? <LoaderCircle className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5 rotate-180" />} Proposer
          </button>
        </div>
      </div>
      {pending.map((edit) => (
        <ProposalCard key={edit.id} docId={docId} edit={edit} />
      ))}
    </section>
  );
}
