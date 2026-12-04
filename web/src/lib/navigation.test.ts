import { describe, expect, it } from 'vitest';
import { NAV } from '../components/layout/Navbar';
import { VIEW_ROUTE, VIEWS, viewFromHash } from '../store/app';

describe('navigation à six sections', () => {
  it('expose exactement les six sections dans l’ordre demandé', () => {
    expect(NAV.map((n) => n.label)).toEqual(['Accueil', 'Analyser', 'Intelligence documentaire', 'Révision et comparaison', 'Génération de rapports', 'GROT']);
    expect(VIEWS).toEqual(['home', 'analyze', 'intelligence', 'review', 'reports', 'grot']);
  });

  it('associe une route directe à chaque section et la relit', () => {
    for (const view of VIEWS) expect(viewFromHash(VIEW_ROUTE[view])).toBe(view);
    expect(viewFromHash('#/intelligence-documentaire')).toBe('intelligence');
    expect(viewFromHash('#/deploiement-3d')).toBeNull();
    expect(viewFromHash('#/historique')).toBeNull();
  });
});

describe('filtre des fichiers importables', () => {
  it('produit une seule extension par type, avec un seul point', async () => {
    const { acceptAttribute } = await import('./upload');
    const health = { limits: { acceptedExtensions: ['.pdf', '.docx', 'txt', '..md'] } } as Parameters<typeof acceptAttribute>[0];
    expect(acceptAttribute(health)).toBe('.pdf,.docx,.txt,.md');
    expect(acceptAttribute(null)).not.toMatch(/\.\./);
    expect(acceptAttribute(null)).toContain('.docx');
  });
});
