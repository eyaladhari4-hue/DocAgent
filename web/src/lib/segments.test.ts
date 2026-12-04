import { describe, expect, it } from 'vitest';
import type { AnalysisPayload, Change, ConsistencyIssue } from '../types';
import { charDiff, finalBlocks, originalSegments, revisedSegments, segmentsText, toDocumentChange } from './segments';

const text = 'Les livrable serons envoyer au client avant le 30 avril, conformément au planning validé.';
const mk = (id: string, original: string, proposed: string, status: Change['status'], editedText?: string): Change => {
  const start = text.indexOf(original);
  return { id, source: 'correction', blockId: 'b1', start, end: start + original.length, original, proposed, category: 'grammar', explanation: '', confidence: 0.9, status, createdAt: '', ...(editedText ? { editedText } : {}) };
};

describe('segment builder (mirrors server rebuild)', () => {
  const changes = [mk('chg_1', 'Les livrable serons envoyer', 'Les livrables seront transmis', 'pending'), mk('chg_2', 'planning', 'calendrier', 'rejected')];

  it('left page keeps the exact original text', () => {
    expect(segmentsText(originalSegments(text, changes, []))).toBe(text);
  });

  it('right page shows pending proposals in "proposed" mode and nothing pending in "final" mode', () => {
    expect(segmentsText(revisedSegments(text, changes, 'proposed'))).toBe('Les livrables seront transmis au client avant le 30 avril, conformément au planning validé.');
    expect(segmentsText(revisedSegments(text, changes, 'final'))).toBe(text);
  });

  it('uses the user edit for manually edited changes', () => {
    const edited = [mk('chg_1', 'Les livrable serons envoyer', 'Les livrables seront transmis', 'manually_edited', 'Les livrables seront remis')];
    expect(segmentsText(revisedSegments(text, edited, 'final'))).toMatch(/^Les livrables seront remis au client/);
  });

  it('places consistency issues that do not overlap a change', () => {
    const issue = { id: 'iss_1', originalText: '30 avril', kind: 'date' } as ConsistencyIssue;
    const segs = originalSegments(text, changes, [issue]);
    expect(segs.find((s) => s.kind === 'issue')?.text).toBe('30 avril');
  });

  it('computes a word-level diff', () => {
    expect(charDiff('budget de 4,2 M€', 'budget de 4,20 M€').filter((d) => d.op !== 'equal').map((d) => d.text)).toEqual(['2', '20']);
  });

  it('maps a change to the DocumentChange contract', () => {
    const dc = toDocumentChange(changes[0], 3, 'formal');
    expect(dc).toMatchObject({ id: 'chg_1', badgeLabel: 'Corriger la grammaire', originalSnippet: 'Les livrable serons envoyer', revisedSnippet: 'Les livrables seront transmis', paragraphIndex: 3, accepted: false, confidence: 0.9 });
  });
});

describe('finalBlocks', () => {
  it('applique les décisions puis les modifications manuelles sur la version de travail', () => {
    const accepted = mk('chg_a', 'Les livrable serons envoyer', 'Les livrables seront transmis', 'accepted');
    const payload = {
      workingBlocks: [
        { id: 'b1', index: 0, type: 'paragraph', text },
        { id: 'b2', index: 1, type: 'paragraph', text: 'Texte initial.' },
      ],
      analysis: { changes: [accepted], blockOverrides: { b2: 'Texte réécrit à la main.' } },
    } as unknown as AnalysisPayload;
    const [first, second] = finalBlocks(payload);
    expect(first.text.startsWith('Les livrables seront transmis au client')).toBe(true);
    expect(second.text).toBe('Texte réécrit à la main.');
  });
});
