import { describe, expect, it } from 'vitest';
import { detectLang, IMPORTANT, parseGrotCommand, resolveTarget } from './grotCommands';

describe('commandes GROT', () => {
  it.each([
    ['Va à l’accueil', { kind: 'navigate', view: 'home' }],
    ['Ouvre les rapports', { kind: 'navigate', view: 'reports' }],
    ['Open the review', { kind: 'navigate', view: 'review' }],
    ['Ouvre la cohérence', { kind: 'navigate', view: 'intelligence', mode: 'consistency' }],
    ['ouvre la synthèse', { kind: 'navigate', view: 'intelligence', mode: 'resume' }],
    ['Lance la correction', { kind: 'run_task', task: 'correction' }],
    ['Lance l’analyse', { kind: 'run_task', task: 'comprehension' }],
    ['run the summary', { kind: 'run_task', task: 'summary' }],
    ['démarre la structuration', { kind: 'run_task', task: 'restructure' }],
    ['Exporte en PDF', { kind: 'export', format: 'pdf' }],
    ['export to word', { kind: 'export', format: 'docx' }],
    ['Accepte toutes les corrections', { kind: 'bulk', action: 'accept_all' }],
    ['reject all', { kind: 'bulk', action: 'reject_all' }],
    ['Génère un rapport', { kind: 'report' }],
    ['Generate a report', { kind: 'report' }],
    ['Montre les résultats', { kind: 'results' }],
    ['Show me the results', { kind: 'results' }],
    ['Reformule le paragraphe 2', { kind: 'targeted', target: { kind: 'paragraph', index: 2 }, operation: 'rephrase' }],
    ['simplifie le troisième paragraphe', { kind: 'targeted', target: { kind: 'paragraph', index: 3 }, operation: 'simplify' }],
    ['Simplifie le paragraphe trois', { kind: 'targeted', target: { kind: 'paragraph', index: 3 }, operation: 'simplify' }],
    ['Rewrite paragraph 4', { kind: 'targeted', target: { kind: 'paragraph', index: 4 }, operation: 'rephrase' }],
    ['Simplifie la conclusion', { kind: 'targeted', target: { kind: 'section', name: 'conclusion' }, operation: 'simplify' }],
    ['Expand the introduction', { kind: 'targeted', target: { kind: 'section', name: 'introduction' }, operation: 'expand' }],
    ['Développe le dernier paragraphe', { kind: 'targeted', target: { kind: 'position', which: 'last' }, operation: 'expand' }],
    ['oui', { kind: 'confirm' }],
    ['yes', { kind: 'confirm' }],
    ['Non', { kind: 'cancel' }],
    ['aide', { kind: 'help' }],
    ['help', { kind: 'help' }],
  ])('« %s »', (text, expected) => {
    expect(parseGrotCommand(text)).toMatchObject(expected);
  });

  it('laisse passer les vraies questions vers le RAG', () => {
    expect(parseGrotCommand('Quel est le budget total du projet ?')).toBeNull();
    expect(parseGrotCommand('Quelles sont les dates clés ?')).toBeNull();
    expect(parseGrotCommand('What is the total budget?')).toBeNull();
    expect(parseGrotCommand('Que dit la section sur la correction des erreurs ?')).toBeNull();
  });

  it('détecte la langue de la demande', () => {
    expect(detectLang('What is the main goal of the document?')).toBe('en');
    expect(detectLang('Quel est l’objectif principal du document ?')).toBe('fr');
  });

  it('exige une confirmation pour les opérations importantes', () => {
    expect(IMPORTANT).toEqual(expect.arrayContaining(['run_task', 'report', 'export', 'bulk']));
    expect(IMPORTANT).not.toContain('navigate');
    expect(IMPORTANT).not.toContain('targeted');
  });
});

describe('résolution des cibles GROT', () => {
  const blocks = [
    { id: 'b1', type: 'heading', text: 'Introduction', level: 1 },
    { id: 'b2', type: 'paragraph', text: 'Premier paragraphe.' },
    { id: 'b3', type: 'heading', text: 'Conclusion', level: 2 },
    { id: 'b4', type: 'paragraph', text: 'Dernier paragraphe.' },
  ] as unknown as Parameters<typeof resolveTarget>[0];

  it('trouve un paragraphe par numéro, une section par nom et le dernier paragraphe', () => {
    expect(resolveTarget(blocks, { kind: 'paragraph', index: 1 })?.block.id).toBe('b2');
    expect(resolveTarget(blocks, { kind: 'section', name: 'conclusion' })?.block.id).toBe('b4');
    expect(resolveTarget(blocks, { kind: 'section', name: 'intro' })?.block.id).toBe('b2');
    expect(resolveTarget(blocks, { kind: 'position', which: 'last' })?.block.id).toBe('b4');
    expect(resolveTarget(blocks, { kind: 'paragraph', index: 9 })).toBeNull();
  });
});
