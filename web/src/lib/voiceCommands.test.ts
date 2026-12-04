import { describe, expect, it } from 'vitest';
import { matchVoiceCommand } from './voiceCommands';

describe('navigation vocale globale', () => {
  it.each([
    ['Va à l’accueil', { action: 'navigate', section: 'home' }],
    ['Go to home', { action: 'navigate', section: 'home' }],
    ['Ouvre Analyser', { action: 'navigate', section: 'analyze' }],
    ['Ouvre intelligence documentaire', { action: 'navigate', section: 'intelligence' }],
    ['Open document intelligence', { action: 'navigate', section: 'intelligence' }],
    ['Va à la révision', { action: 'navigate', section: 'review' }],
    ['Open reports', { action: 'navigate', section: 'reports' }],
    ['Ouvre GROT', { action: 'navigate', section: 'grot' }],
    ['Descends', { action: 'scroll', direction: 'down' }],
    ['Scroll up', { action: 'scroll', direction: 'up' }],
    ['Remonte tout en haut', { action: 'scroll' }],
    ['Importe un document', { action: 'import_document' }],
    ['Import a file', { action: 'import_document' }],
    ['Lance l’analyse', { action: 'start_analysis' }],
    ['Start the analysis', { action: 'start_analysis' }],
    ['Génère le résumé', { action: 'generate_summary' }],
    ['Generate the summary', { action: 'generate_summary' }],
    ['Corrige la sélection', { action: 'correct_selection' }],
    ['Correct the selected paragraph', { action: 'correct_selection' }],
    ['Lis le résumé', { action: 'read_summary' }],
    ['Read the summary', { action: 'read_summary' }],
    ['Arrête d’écouter', { action: 'stop_listening' }],
    ['Stop listening', { action: 'stop_listening' }],
  ])('« %s »', (text, expected) => {
    expect(matchVoiceCommand(text)).toMatchObject(expected);
  });

  it('ignore les phrases hors liste autorisée', () => {
    expect(matchVoiceCommand('Supprime tous mes documents')).toBeNull();
    expect(matchVoiceCommand('Quel temps fait-il ?')).toBeNull();
    expect(matchVoiceCommand('Ouvre le déploiement 3D')).toBeNull();
    expect(matchVoiceCommand('Affiche l’historique des versions')).toBeNull();
  });
});
