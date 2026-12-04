import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NAV } from '../components/layout/Navbar';
import { chipLabel } from '../components/security/SecurityStatus';
import { authRouteFromHash, hashParams, passwordCriteria, passwordStrength, PUBLIC_AUTH_ROUTES, safeInternalHash } from './auth';
import { viewFromHash, VIEWS } from '../store/app';

const SRC = join(import.meta.dirname, '..');
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? files(full) : /\.(tsx?|css)$/.test(name) && !name.endsWith('.test.ts') ? [full] : [];
  });

describe('écrans d’accès et navigation', () => {
  it('reconnaît les routes d’accès sans en faire des sections de navigation', () => {
    expect(authRouteFromHash('#/connexion')).toBe('connexion');
    expect(authRouteFromHash('#/reinitialisation?token=abc')).toBe('reinitialisation');
    expect(authRouteFromHash('#/profil')).toBe('profil');
    expect(authRouteFromHash('#/analyser')).toBeNull();
    expect(viewFromHash('#/connexion')).toBeNull();
    expect(viewFromHash('#/profil')).toBeNull();
    expect(PUBLIC_AUTH_ROUTES).not.toContain('profil');
    expect(hashParams('#/oauth?statut=ok&suite=%23%2Fgrot').get('suite')).toBe('#/grot');
  });

  it('garde exactement six sections dans la barre de navigation', () => {
    expect(VIEWS).toEqual(['home', 'analyze', 'intelligence', 'review', 'reports', 'grot']);
    expect(NAV.map((n) => n.label)).toEqual(['Accueil', 'Analyser', 'Intelligence documentaire', 'Révision et comparaison', 'Génération de rapports', 'GROT']);
  });

  it('limite les redirections après connexion aux destinations internes', () => {
    expect(safeInternalHash('#/grot')).toBe('#/grot');
    expect(safeInternalHash('//evil.example')).toBe('#/accueil');
    expect(safeInternalHash('https://evil.example/#/grot')).toBe('#/accueil');
    expect(safeInternalHash('#/../../x')).toBe('#/accueil');
    expect(safeInternalHash(null)).toBe('#/accueil');
  });
});

describe('force du mot de passe (barre et texte, mêmes règles que le serveur)', () => {
  it('évalue les critères et la force', () => {
    expect(passwordStrength('').acceptable).toBe(false);
    expect(passwordStrength('court1').label).toBe('Trop faible');
    expect(passwordStrength('password123').acceptable).toBe(false);
    expect(passwordStrength('alice-secret-99', 'alice@docuhero.test').acceptable).toBe(false);
    expect(passwordStrength('Hammer-Of-Thor-2026')).toMatchObject({ acceptable: true, score: 4, label: 'Très robuste' });
    expect(passwordStrength('valkyrie12')).toMatchObject({ acceptable: true, score: 2 });
    expect(passwordCriteria('abc').map((c) => c.met)).toEqual([false, false, true, true]);
  });
});

describe('indicateurs de sécurité des fichiers', () => {
  it('affiche des libellés honnêtes, jamais « garanti sain »', () => {
    expect(chipLabel('clean')).toBe('Aucune menace détectée');
    expect(chipLabel('infected')).toBe('Fichier bloqué : menace détectée');
    expect(chipLabel('scan_failed')).toBe('Analyse impossible, réessayez');
    const all = files(SRC).map((f) => readFileSync(f, 'utf8')).join('\n');
    expect(all).not.toMatch(/garanti sain|100 % sûr|sans aucun risque/i);
  });
});

describe('isolation des effets visuels', () => {
  const authFiles = files(join(SRC, 'components', 'auth'));
  it('n’utilise ni marteau, ni éclair, ni tonnerre, ni tornade sur les écrans d’accès', () => {
    for (const file of authFiles) {
      const text = readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/is-cracked|is-lightning|ThorStorm|thunder|playThunder|tornado|Mjolnir|Mjölnir/i);
      expect(text, file).not.toMatch(/new AudioContext|AudioContext\(/);
    }
  });

  it('préfixe toutes les nouvelles classes et animations par auth-', () => {
    const css = readFileSync(join(SRC, 'index.css'), 'utf8');
    const added = css.slice(css.indexOf('.auth-stage'));
    const classes = [...added.matchAll(/\.([a-z][a-z0-9-]*)/g)].map((m) => m[1]).filter((c) => !['doc-sheet', 'sheet-1', 'sheet-2', 'sheet-3', 'sheet-4', 'corner-bracket', 'tl', 'tr', 'bl', 'br', 'octahedron', 'octa-glow', 'light-theme'].includes(c));
    for (const c of classes) expect(c, c).toMatch(/^auth-/);
    for (const k of added.matchAll(/@keyframes ([a-z-]+)/g)) expect(k[1]).toMatch(/^auth-/);
  });

  it('n’applique aucune transformation ni filtre à html ou body, et ne stocke aucun document dans localStorage', () => {
    const css = readFileSync(join(SRC, 'index.css'), 'utf8');
    const added = css.slice(css.indexOf('.auth-stage'));
    expect(added).not.toMatch(/(^|\s|,)(html|body)\s*\{[^}]*(transform|filter|perspective)/);
    for (const file of [...authFiles, join(SRC, 'store', 'auth.ts'), join(SRC, 'lib', 'logout.ts'), join(SRC, 'lib', 'upload.ts')]) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/localStorage|sessionStorage/);
    }
  });

  it('respecte les mouvements réduits sur les écrans d’accès', () => {
    const css = readFileSync(join(SRC, 'index.css'), 'utf8');
    expect(css).toMatch(/html\[data-a11y-motion\] \.auth-card\.auth-shake/);
    expect(css).toMatch(/html\[data-a11y-motion\] \.auth-card\.auth-unfolding \.auth-panel/);
  });
});
