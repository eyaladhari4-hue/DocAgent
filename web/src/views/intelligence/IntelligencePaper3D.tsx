import { FileText, MousePointerClick, RotateCcw } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { useAnimationFrame } from '../../lib/hooks';
import { finalBlocks, locateIssue, paragraphLabel, revisedSegments } from '../../lib/segments';
import { useViewActive } from '../../lib/viewActive';
import { useApp, type IntelligenceMode, type Selection } from '../../store/app';
import type { AnalysisPayload, Block, ConsistencyIssue, DocumentSummary } from '../../types';
import { describeSelection, selectedBlockIds, useIntelligenceUi } from './ui';

const MODE_LABEL: Record<IntelligenceMode, string> = { resume: 'Résumé', correction: 'Correction', consistency: 'Cohérence', structuring: 'Structuration' };

function textOffset(container: Element, node: Node, offset: number): number {
  const range = document.createRange();
  range.setStart(container, 0);
  try {
    range.setEnd(node, offset);
  } catch {
    return 0;
  }
  return range.toString().length;
}

function blockTextElement(node: Node | null): HTMLElement | null {
  const el = node instanceof HTMLElement ? node : node?.parentElement;
  return el?.closest<HTMLElement>('[data-block-text]') ?? null;
}

function issueSpans(text: string, issues: ConsistencyIssue[]): ReactNode[] {
  const spans: { start: number; end: number; issue: ConsistencyIssue }[] = [];
  for (const issue of issues) {
    for (const quote of [issue.originalText, ...issue.evidence.map((e) => e.text)]) {
      const hit = locateIssue(text, quote);
      if (hit && !spans.some((s) => hit[0] < s.end && hit[1] > s.start)) spans.push({ start: hit[0], end: hit[1], issue });
    }
  }
  spans.sort((a, b) => a.start - b.start);
  const out: ReactNode[] = [];
  let cursor = 0;
  spans.forEach((s, i) => {
    if (s.start > cursor) out.push(text.slice(cursor, s.start));
    out.push(
      <span key={i} className={`consistency-pulse ${s.issue.certainty === 'confirmed' ? 'is-confirmed' : ''}`} title={s.issue.description}>
        {text.slice(s.start, s.end)}
      </span>,
    );
    cursor = s.end;
  });
  if (cursor < text.length) out.push(text.slice(cursor));
  return out;
}

export function IntelligencePaper3D({ doc, payload, mode }: { doc: DocumentSummary; payload: AnalysisPayload; mode: IntelligenceMode }) {
  const { selection, setSelection } = useApp();
  const { highlight, setFocusChange, replay } = useIntelligenceUi();
  const viewActive = useViewActive();
  const stageRef = useRef<HTMLDivElement>(null);
  const rigRef = useRef<HTMLDivElement>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const tilt = useRef({ x: 0, y: 0, tx: 0, ty: 0, frozen: false });
  const blocks = useMemo(() => finalBlocks(payload), [payload]);
  const unstructured = doc.layout === 'unstructured';
  const elevated = new Set(selectedBlockIds(selection, blocks));
  const highlighted = new Set(highlight);
  const { changes, issues, blockOverrides } = payload.analysis;

  useEffect(() => {
    const paper = paperRef.current;
    if (!paper) return;
    paper.classList.remove('is-unfolding');
    void paper.offsetWidth;
    paper.classList.add('is-unfolding');
  }, [doc.id, replay]);

  useEffect(() => {
    const target = highlight[0] ?? (selection.kind === 'blocks' ? selection.blockIds[0] : null);
    if (!target) return;
    bodyRef.current?.querySelector<HTMLElement>(`[data-block-id="${target}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [highlight, selection]);

  useAnimationFrame(() => {
    const t = tilt.current;
    t.x += (t.tx - t.x) * 0.07;
    t.y += (t.ty - t.y) * 0.07;
    if (rigRef.current) rigRef.current.style.transform = `rotateX(${(6 - t.y * 4).toFixed(2)}deg) rotateY(${(t.x * 5).toFixed(2)}deg)`;
  }, viewActive);

  const onMove = (e: ReactMouseEvent) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || tilt.current.frozen) return;
    tilt.current.tx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
    tilt.current.ty = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
  };

  const captureSelection = (): boolean => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return false;
    const range = sel.getRangeAt(0);
    if (!bodyRef.current?.contains(range.commonAncestorContainer)) return false;
    let startEl = blockTextElement(range.startContainer);
    let endEl = blockTextElement(range.endContainer);
    const all = [...bodyRef.current.querySelectorAll<HTMLElement>('[data-block-text]')];
    if (!startEl) startEl = all.find((el) => range.intersectsNode(el)) ?? null;
    if (!endEl) endEl = [...all].reverse().find((el) => range.intersectsNode(el)) ?? null;
    if (!startEl || !endEl) return false;
    const startOffset = startEl.contains(range.startContainer) ? textOffset(startEl, range.startContainer, range.startOffset) : 0;
    const endOffset = endEl.contains(range.endContainer) ? textOffset(endEl, range.endContainer, range.endOffset) : (endEl.textContent ?? '').length;
    const text = sel.toString().trim();
    if (!text) return false;
    const next: Selection = {
      kind: 'passage',
      start: { blockId: startEl.dataset.blockText as string, offset: startOffset },
      end: { blockId: endEl.dataset.blockText as string, offset: endOffset },
      text,
    };
    setSelection(next);
    return true;
  };

  const onParagraphClick = (e: Pick<ReactMouseEvent, 'ctrlKey' | 'metaKey' | 'shiftKey'>, block: Block, fromKeyboard = false) => {
    if (!fromKeyboard && captureSelection()) return;
    if (unstructured) return;
    const current = selection.kind === 'blocks' ? selection.blockIds : [];
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      const next = current.includes(block.id) ? current.filter((id) => id !== block.id) : [...current, block.id];
      setSelection(next.length ? { kind: 'blocks', blockIds: next } : { kind: 'document' });
    } else if (current.length === 1 && current[0] === block.id) {
      setSelection({ kind: 'document' });
    } else {
      setSelection({ kind: 'blocks', blockIds: [block.id] });
    }
  };

  const sectionIndex = useMemo(() => {
    const map = new Map<string, number>();
    let section = 0;
    blocks.forEach((b, i) => {
      if (b.type === 'heading' && i > 0) section++;
      map.set(b.id, section);
    });
    return map;
  }, [blocks]);

  const renderText = (block: Block): ReactNode => {
    if (mode === 'correction' && blockOverrides[block.id] === undefined) {
      const working = payload.workingBlocks.find((b) => b.id === block.id);
      const blockChanges = changes.filter((c) => c.blockId === block.id);
      if (working && blockChanges.length) {
        return revisedSegments(working.text, blockChanges, 'final').map((seg, i) =>
          seg.kind === 'change' && seg.change.status === 'pending' ? (
            <mark
              key={i}
              className="paper-change"
              title={`Suggestion : « ${seg.change.proposed} »`}
              onClick={(e) => {
                e.stopPropagation();
                setFocusChange(seg.change.id);
              }}
            >
              {seg.text}
            </mark>
          ) : (
            <Fragment key={i}>{seg.text}</Fragment>
          ),
        );
      }
    }
    if (mode === 'consistency') {
      const blockIssues = issues.filter((i) => i.status !== 'dismissed' && (i.location.blockId === block.id || i.evidence.some((e) => e.blockId === block.id)));
      if (blockIssues.length) return issueSpans(block.text, blockIssues);
    }
    return block.text;
  };

  const words = blocks.reduce((n, b) => n + (b.text.trim() ? b.text.trim().split(/\s+/).length : 0), 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-xs text-slate-400">
          <MousePointerClick className="w-4 h-4 text-cyan-300" />
          {unstructured ? 'Texte non structuré : sélectionnez librement un passage à la souris.' : 'Cliquez un paragraphe (Ctrl ou Maj pour en ajouter) ou sélectionnez librement un passage.'}
        </span>
        <span className="flex items-center gap-2">
          {selection.kind !== 'document' && (
            <button type="button" onClick={() => setSelection({ kind: 'document' })} className="px-2.5 py-1 rounded-lg border border-white/15 text-[11px] font-tech font-bold uppercase text-slate-300 hover:text-white">
              Tout le document
            </button>
          )}
          <button type="button" onClick={() => useIntelligenceUi.getState().replayUnfold()} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-white/15 text-[11px] font-tech font-bold uppercase text-slate-300 hover:text-white">
            <RotateCcw className="w-3 h-3" /> Rejouer le dépliage
          </button>
        </span>
      </div>

      <div
        ref={stageRef}
        className="paper-stage"
        onMouseMove={onMove}
        onMouseLeave={() => {
          tilt.current.tx = 0;
          tilt.current.ty = 0;
        }}
        onMouseDown={() => {
          tilt.current.frozen = true;
        }}
        onMouseUp={() => {
          tilt.current.frozen = false;
          captureSelection();
        }}
      >
        <div ref={rigRef} className="paper-rig">
          <div ref={paperRef} id="intelligence-paper" className={`paper-3d is-unfolding paper-mode-${mode}`} data-mode={mode}>
            <header className="paper-panel paper-header">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="w-4 h-4 shrink-0 text-slate-500" />
                <span className="font-semibold text-slate-900 truncate">{doc.metadata.title ?? doc.filename}</span>
              </div>
              <span className="paper-mode-badge">{MODE_LABEL[mode]}</span>
            </header>
            <div ref={bodyRef} className={`paper-panel paper-body ${unstructured ? 'is-flow' : ''}`} role="document" aria-label={`Contenu de ${doc.filename}`}>
              {blocks.map((block, i) => {
                const classes = [
                  'paper-para',
                  `paper-${block.type}`,
                  elevated.has(block.id) ? 'is-elevated' : '',
                  highlighted.has(block.id) ? 'is-highlighted' : '',
                  blockOverrides[block.id] !== undefined ? 'is-edited' : '',
                ].join(' ');
                const depth = mode === 'structuring' ? (sectionIndex.get(block.id) ?? 0) % 4 : 0;
                const Tag = unstructured ? 'span' : 'div';
                return (
                  <Tag
                    key={block.id}
                    data-block-id={block.id}
                    className={classes}
                    style={mode === 'structuring' ? ({ '--depth': `${depth * 14}px`, animationDelay: `${i * 35}ms` } as CSSProperties) : undefined}
                    onClick={(e) => onParagraphClick(e, block)}
                    {...(unstructured
                      ? {}
                      : {
                          role: 'button',
                          tabIndex: 0,
                          'aria-pressed': elevated.has(block.id),
                          onKeyDown: (e: ReactKeyboardEvent) => {
                            if (e.key !== 'Enter' && e.key !== ' ') return;
                            e.preventDefault();
                            onParagraphClick(e, block, true);
                          },
                        })}
                  >
                    {!unstructured && <span className="paper-para-id">{paragraphLabel(i)}<span className="sr-only"> : </span></span>}
                    <span data-block-text={block.id} className="paper-para-text a11y-doc">
                      {renderText(block)}
                    </span>
                    {unstructured && ' '}
                  </Tag>
                );
              })}
            </div>
            <footer className="paper-panel paper-footer">
              <span>
                {blocks.length} {unstructured ? 'segments' : 'paragraphes'} · {words} mots{doc.pageCount ? ` · ${doc.pageCount} p.` : ''}
              </span>
              <span className="truncate">Cible : {describeSelection(selection, blocks)}</span>
            </footer>
          </div>
          <div className="paper-contact-shadow" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}
