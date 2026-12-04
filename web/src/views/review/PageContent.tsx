import { Check, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CATEGORY_LABEL, categoryTone, ISSUE_LABEL, originalSegments, revisedSegments, segmentsText, type Segment } from '../../lib/segments';
import type { Block, Change, ConsistencyIssue } from '../../types';

const TONE_MARK = {
  cyan: 'bg-cyan-400/15 text-cyan-100 border-b-2 border-cyan-400/70',
  purple: 'bg-purple-500/20 text-purple-100 border-b-2 border-purple-400/70',
  amber: 'bg-amber-400/15 text-amber-100 border-b-2 border-amber-400/70',
};
const STATUS_MARK: Record<Change['status'], string> = {
  pending: 'bg-violet-500/20 text-violet-100 border-b-2 border-violet-400/80',
  accepted: 'bg-emerald-500/20 text-emerald-100 border-b-2 border-emerald-400/80',
  manually_edited: 'bg-fuchsia-500/20 text-fuchsia-100 border-b-2 border-fuchsia-400/80',
  rejected: 'text-slate-200 border-b border-dashed border-slate-500',
};

function blockClass(block: Block): string {
  return `a11y-doc ${blockTypeClass(block)}`;
}

function blockTypeClass(block: Block): string {
  switch (block.type) {
    case 'heading':
      return block.level === 1 ? 'font-display font-bold text-lg text-white' : 'font-display font-semibold text-base text-white';
    case 'list-item':
      return 'pl-4 relative before:content-["•"] before:absolute before:left-0 before:text-slate-500';
    case 'quote':
      return 'pl-3 border-l-2 border-slate-600 italic';
    case 'code':
      return 'font-mono text-xs whitespace-pre-wrap bg-slate-950/60 rounded p-2';
    case 'table-row':
      return 'font-mono text-xs text-slate-300';
    default:
      return '';
  }
}

interface Common {
  blocks: Block[];
  changes: Change[];
  activeId: string | null;
  hoverId: string | null;
  onHover: (id: string | null) => void;
  onSelect: (id: string) => void;
}

function Mark({ segment, cls, active, onHover, onSelect }: { segment: Extract<Segment, { kind: 'change' }>; cls: string; active: boolean; onHover: (id: string | null) => void; onSelect: (id: string) => void }) {
  return (
    <mark
      data-change={segment.change.id}
      tabIndex={0}
      role="button"
      aria-label={`${CATEGORY_LABEL[segment.change.category]} : ${segment.text}`}
      onMouseEnter={() => onHover(segment.change.id)}
      onMouseLeave={() => onHover(null)}
      onFocus={() => onHover(segment.change.id)}
      onBlur={() => onHover(null)}
      onClick={() => onSelect(segment.change.id)}
      onKeyDown={(e) => e.key === 'Enter' && onSelect(segment.change.id)}
      className={`diff-mark ${cls} ${active ? 'is-active' : ''}`}
    >
      {segment.text || '∅'}
    </mark>
  );
}

export function OriginalPage({ blocks, changes, issues, activeId, hoverId, onHover, onSelect, activeIssueId, onSelectIssue }: Common & { issues: ConsistencyIssue[]; activeIssueId: string | null; onSelectIssue: (id: string) => void }) {
  return (
    <div className="space-y-3 text-[13px] leading-relaxed text-slate-200">
      {blocks.map((block) => {
        const blockChanges = changes.filter((c) => c.blockId === block.id);
        const blockIssues = issues.filter((i) => i.location.blockId === block.id && i.status !== 'dismissed');
        const segments = originalSegments(block.text, blockChanges, blockIssues);
        return (
          <div key={block.id} data-block={block.id} className="group grid grid-cols-[1fr_auto] gap-2">
            <p className={blockClass(block)}>
              {segments.map((s, i) =>
                s.kind === 'text' ? (
                  <span key={i}>{s.text}</span>
                ) : s.kind === 'change' ? (
                  <Mark key={i} segment={s} cls={TONE_MARK[categoryTone(s.change.category)]} active={activeId === s.change.id || hoverId === s.change.id} onHover={onHover} onSelect={onSelect} />
                ) : (
                  <mark
                    key={i}
                    data-issue={s.issue.id}
                    onClick={() => onSelectIssue(s.issue.id)}
                    className={`diff-mark bg-transparent text-amber-100 underline decoration-wavy decoration-amber-400 underline-offset-4 ${activeIssueId === s.issue.id ? 'is-active' : ''}`}
                  >
                    {s.text}
                  </mark>
                ),
              )}
            </p>
            <div className="flex flex-col items-end gap-1 pt-0.5 max-w-[150px]">
              {blockChanges.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelect(c.id)}
                  onMouseEnter={() => onHover(c.id)}
                  onMouseLeave={() => onHover(null)}
                  className={`text-[9px] font-tech uppercase tracking-wider px-1.5 py-0.5 rounded-full border whitespace-nowrap transition-all ${
                    activeId === c.id || hoverId === c.id ? 'bg-violet-500/30 border-violet-300 text-white shadow-[0_0_12px_rgba(168,85,247,0.6)]' : 'bg-slate-900/80 border-white/15 text-slate-300'
                  } ${c.status === 'rejected' ? 'line-through opacity-60' : ''}`}
                >
                  {CATEGORY_LABEL[c.category]}
                </button>
              ))}
              {blockIssues.map((i) => (
                <button
                  key={i.id}
                  type="button"
                  onClick={() => onSelectIssue(i.id)}
                  className={`text-[9px] font-tech uppercase tracking-wider px-1.5 py-0.5 rounded-full border whitespace-nowrap ${activeIssueId === i.id ? 'bg-amber-500/30 border-amber-300 text-white' : 'bg-amber-500/10 border-amber-400/40 text-amber-200'}`}
                >
                  {ISSUE_LABEL[i.kind]}
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function RevisedPage({
  blocks,
  changes,
  overrides,
  activeId,
  hoverId,
  onHover,
  onSelect,
  mode,
  freeEdit,
  onAccept,
  onSaveBlock,
  onRestoreBlock,
}: Common & {
  overrides: Record<string, string>;
  mode: 'proposed' | 'final';
  freeEdit: boolean;
  onAccept: (id: string) => void;
  onSaveBlock: (blockId: string, text: string) => void;
  onRestoreBlock: (blockId: string) => void;
}) {
  return (
    <div className="space-y-3 text-[13px] leading-relaxed text-slate-200">
      {blocks.map((block) => {
        const blockChanges = changes.filter((c) => c.blockId === block.id);
        const override = overrides[block.id];
        if (freeEdit) {
          const current = override ?? segmentsText(revisedSegments(block.text, blockChanges, 'final'));
          return <EditableBlock key={block.id} block={block} value={current} overridden={override !== undefined} onSave={(t) => onSaveBlock(block.id, t)} onRestore={() => onRestoreBlock(block.id)} />;
        }
        if (override !== undefined) {
          if (!override.trim()) return <p key={block.id} className="text-[11px] italic text-slate-500">[bloc supprimé manuellement]</p>;
          return (
            <div key={block.id} data-block={block.id} className="relative">
              <p className={`${blockClass(block)} bg-fuchsia-500/10 rounded px-1`}>{override}</p>
              <span className="text-[9px] font-tech uppercase tracking-wider text-fuchsia-300">Édition manuelle</span>
            </div>
          );
        }
        const segments = revisedSegments(block.text, blockChanges, mode);
        return (
          <div key={block.id} data-block={block.id} className="grid grid-cols-[1fr_auto] gap-2">
            <p className={blockClass(block)}>
              {segments.map((s, i) =>
                s.kind === 'change' ? (
                  mode === 'final' && s.change.status !== 'accepted' && s.change.status !== 'manually_edited' ? (
                    <span key={i} data-change={s.change.id}>
                      {s.text}
                    </span>
                  ) : (
                    <Mark key={i} segment={s} cls={STATUS_MARK[s.change.status]} active={activeId === s.change.id || hoverId === s.change.id} onHover={onHover} onSelect={onSelect} />
                  )
                ) : (
                  <span key={i}>{s.text}</span>
                ),
              )}
            </p>
            <div className="flex flex-col items-end gap-1 pt-0.5">
              {mode === 'proposed' &&
                blockChanges.map((c) =>
                  c.status === 'pending' ? (
                    <button key={c.id} type="button" onClick={() => onAccept(c.id)} onMouseEnter={() => onHover(c.id)} onMouseLeave={() => onHover(null)} className="text-[9px] font-tech uppercase tracking-wider px-1.5 py-0.5 rounded-full border border-emerald-400/50 bg-emerald-500/10 text-emerald-200 whitespace-nowrap hover:bg-emerald-500/25">
                      + Accepter la révision (✓)
                    </button>
                  ) : (
                    <span key={c.id} className={`text-[9px] font-tech uppercase tracking-wider px-1.5 py-0.5 rounded-full border whitespace-nowrap ${c.status === 'rejected' ? 'border-slate-500/40 text-slate-400' : c.status === 'manually_edited' ? 'border-fuchsia-400/40 text-fuchsia-200' : 'border-emerald-400/40 text-emerald-200'}`}>
                      {c.status === 'rejected' ? '✕ Rejetée' : c.status === 'manually_edited' ? '✎ Modifiée' : '✓ Acceptée'}
                    </span>
                  ),
                )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function EditableBlock({ block, value, overridden, onSave, onRestore }: { block: Block; value: string; overridden: boolean; onSave: (t: string) => void; onRestore: () => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <div data-block={block.id} className="space-y-1">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={Math.max(1, Math.ceil(text.length / 70))}
        aria-label={`Texte final du bloc ${block.index + 1}`}
        className={`w-full resize-y rounded-lg bg-slate-950/70 border px-2 py-1.5 text-[13px] text-slate-100 focus:outline-none ${overridden ? 'border-fuchsia-400/50' : 'border-white/10 focus:border-violet-400'} ${block.type === 'heading' ? 'font-display font-semibold' : ''}`}
      />
      <div className="flex gap-2 text-[10px] font-tech uppercase tracking-wider">
        {text !== value && (
          <button type="button" onClick={() => onSave(text)} className="inline-flex items-center gap-1 text-emerald-300 hover:text-white">
            <Check className="w-3 h-3" /> Enregistrer
          </button>
        )}
        {overridden && (
          <button type="button" onClick={onRestore} className="inline-flex items-center gap-1 text-slate-400 hover:text-white">
            <RotateCcw className="w-3 h-3" /> Restaurer la version issue des révisions
          </button>
        )}
      </div>
    </div>
  );
}
