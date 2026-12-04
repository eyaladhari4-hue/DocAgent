import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyA11y, clearA11y, paletteCss } from './apply';
import { collectText } from './reader';
import { A11Y_STORAGE_KEY, A11Y_VERSION, activeModes, conflicts, DEFAULTS, loadSettings, parseSettings, saveSettings, useA11y } from './settings';

afterEach(() => {
  clearA11y();
  localStorage.clear();
  document.body.innerHTML = '';
});

describe('préférences d’accessibilité', () => {
  it('valide le schéma et ignore les valeurs invalides', () => {
    expect(parseSettings({ version: A11Y_VERSION, settings: { font: 'opendyslexic', letterSpacing: 0.1, docTextScale: 9, colorVision: 'rouge', highContrast: 'oui' } })).toMatchObject({ font: 'opendyslexic', letterSpacing: 0.1, docTextScale: 1, colorVision: 'none', highContrast: false });
    expect(parseSettings({ version: 99, settings: {} })).toBeNull();
    expect(parseSettings('n’importe quoi')).toBeNull();
  });

  it('purge une valeur corrompue et revient aux valeurs par défaut', () => {
    localStorage.setItem(A11Y_STORAGE_KEY, '{cassé');
    expect(loadSettings().settings).toEqual({ ...DEFAULTS, highContrast: false });
    expect(localStorage.getItem(A11Y_STORAGE_KEY)).toBeNull();
  });

  it('ne stocke que des préférences d’interface sous une clé versionnée', () => {
    saveSettings({ ...DEFAULTS, font: 'arial' });
    const stored = JSON.parse(localStorage.getItem(A11Y_STORAGE_KEY) as string);
    expect(stored.version).toBe(A11Y_VERSION);
    expect(Object.keys(stored.settings).sort()).toEqual(Object.keys(DEFAULTS).sort());
  });

  it('le contraste élevé l’emporte sur le fond de lecture et le signale', () => {
    const s = { ...DEFAULTS, highContrast: true, readingBackground: 'cream' as const };
    applyA11y(s);
    expect(document.documentElement.hasAttribute('data-a11y-contrast')).toBe(true);
    expect(document.documentElement.hasAttribute('data-a11y-bg')).toBe(false);
    expect(conflicts(s).map((c) => c.setting)).toContain('Fond de lecture');
    expect(activeModes(s)).not.toContain('Fond crème');
  });

  it('une seule palette daltonienne, appliquée par variables et jamais par filtre', () => {
    applyA11y({ ...DEFAULTS, colorVision: 'deuteranopia' });
    applyA11y({ ...DEFAULTS, colorVision: 'monochrome' });
    expect(document.querySelectorAll('#a11y-palette')).toHaveLength(1);
    expect(document.documentElement.getAttribute('data-a11y-cvd')).toBe('monochrome');
    const css = paletteCss('protanopia');
    expect(css).toContain('--color-emerald-500');
    expect(css).toContain('--scan-color');
    expect(css).not.toMatch(/filter|transform|perspective|will-change/);
  });

  it('« Tout réinitialiser » ne laisse aucun attribut, style ni variable', () => {
    document.documentElement.style.setProperty('--scan-color', '#00f0ff');
    applyA11y({ ...DEFAULTS, font: 'verdana', letterSpacing: 0.1, docTextScale: 1.4, highContrast: true, colorVision: 'tritanopia', readingRuler: true, motion: 'reduce' });
    useA11y.getState().reset();
    applyA11y(useA11y.getState().settings);
    const html = document.documentElement;
    expect([...html.attributes].filter((a) => a.name.startsWith('data-a11y') && a.name !== 'data-a11y-motion').map((a) => a.name)).toEqual([]);
    expect(html.style.cssText).not.toContain('a11y');
    expect(html.style.getPropertyValue('--scan-color')).toBe('#00f0ff');
    expect(document.getElementById('a11y-palette')).toBeNull();
    expect(localStorage.getItem(A11Y_STORAGE_KEY)).toBeNull();
  });
});

describe('effets 3D par défaut', () => {
  it('garde la frappe de Mjölnir et la tempête même si le système demande moins d’animations', () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    try {
      expect(DEFAULTS.motion).toBe('full');
      applyA11y({ ...DEFAULTS });
      expect(document.documentElement.hasAttribute('data-a11y-motion')).toBe(false);
      expect(conflicts({ ...DEFAULTS }).map((c) => c.setting)).toContain('Animations complètes');
      applyA11y({ ...DEFAULTS, motion: 'system' });
      expect(document.documentElement.getAttribute('data-a11y-motion')).toBe('reduce');
    } finally {
      window.matchMedia = original;
    }
  });
});

describe('lecteur vocal', () => {
  it('lit le texte visible du contenu sans les boutons ni les éléments masqués', () => {
    document.body.innerHTML = '<div id="r"><p class="a11y-doc">Bonjour le monde</p><button>Ignorer</button><span aria-hidden="true">P1</span><p hidden>caché</p><p class="a11y-doc">Deuxième phrase.</p></div>';
    const { text, segments } = collectText([document.getElementById('r') as Element]);
    expect(text).toContain('Bonjour le monde');
    expect(text).toContain('Deuxième phrase.');
    expect(text).not.toMatch(/Ignorer|P1|caché/);
    const second = segments[1];
    expect(text.slice(second.start, second.end)).toBe('Deuxième phrase.');
  });
});

describe('protection des scènes 3D', () => {
  it('aucune règle d’accessibilité n’applique filter, transform, perspective ou will-change à html ou body', () => {
    const css = readFileSync(join(__dirname, '..', '..', 'index.css'), 'utf8');
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector]) => selector.includes('data-a11y'));
    expect(rules.length).toBeGreaterThan(20);
    for (const [, selector, body] of rules) {
      for (const sel of selector.split(',')) {
        if (/^\s*html(\[[^\]]*\])*\s*(body(\.[\w-]+|:not\([^)]*\))*)?\s*$/.test(sel)) expect(body, sel).not.toMatch(/\b(filter|transform|perspective|will-change)\s*:/);
      }
    }
  });
});
