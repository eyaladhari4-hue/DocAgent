import { FileCheck, Layers, Scan, Sparkles, TriangleExclamationPoint, WandSparkles } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useAnimationFrame } from '../../lib/hooks';
import { useViewActive } from '../../lib/viewActive';
import { POWER_MODES } from '../../lib/modes';
import { useApp } from '../../store/app';

export type Module = 'correction' | 'consistency' | 'structuring';

interface CalloutDef {
  key: 'structural' | 'syntax' | 'readability' | 'factuality';
  module: Module | 'readability';
  title: string;
  subtitle: string;
  sample: string;
  border: string;
  glow: string;
  color: string;
  position: CSSProperties;
  target: string;
}

const CALLOUTS: CalloutDef[] = [
  { key: 'structural', module: 'structuring', title: 'Risque structurel', subtitle: 'Voix passive', sample: '2 tournures', border: 'border-amber-400/70', glow: 'rgba(255,184,0,0.55)', color: '#FBBF24', position: { left: '-6%', top: '62%' }, target: 'target-structuring' },
  { key: 'syntax', module: 'correction', title: 'Écart syntaxique', subtitle: 'Accord du verbe', sample: '« serons » → « seront »', border: 'border-purple-400/70', glow: 'rgba(168,85,247,0.55)', color: '#C084FC', position: { right: '-8%', top: '22%' }, target: 'target-correction' },
  { key: 'readability', module: 'readability', title: 'Lisibilité', subtitle: 'Score de lecture', sample: '54 → 68', border: 'border-white/15', glow: 'rgba(0,240,255,0.45)', color: '#67E8F9', position: { right: '-4%', bottom: '4%' }, target: 'target-readability' },
  { key: 'factuality', module: 'consistency', title: 'Factuel', subtitle: 'Dates & affirmations', sample: '18 mars ≠ 24 mars', border: 'border-white/15', glow: 'rgba(255,184,0,0.45)', color: '#FCD34D', position: { left: '-8%', top: '12%' }, target: 'target-consistency' },
];

function offsetWithin(el: HTMLElement, ancestor: HTMLElement): { top: number; left: number } {
  let top = 0;
  let left = 0;
  let node: HTMLElement | null = el;
  while (node && node !== ancestor) {
    top += node.offsetTop;
    left += node.offsetLeft;
    node = node.offsetParent as HTMLElement | null;
  }
  return { top, left };
}

export const OCTA_FACES = [0, 1, 2, 3].flatMap((k) => [
  { top: 0, origin: '50% 100%', clip: 'polygon(50% 0, 100% 100%, 0 100%)', transform: `rotateY(${k * 90}deg) translateZ(22px) rotateX(35.4deg)`, shade: 0.9 - k * 0.12 },
  { top: 38, origin: '50% 0', clip: 'polygon(0 0, 100% 0, 50% 100%)', transform: `rotateY(${k * 90}deg) translateZ(22px) rotateX(-35.4deg)`, shade: 0.6 - k * 0.08 },
]);

export function HoloStack({ selected, onSelect }: { selected: Module; onSelect: (m: Module) => void }) {
  const { mode, scanPulse } = useApp();
  const active = useViewActive();
  const cfg = POWER_MODES[mode];

  const viewportRef = useRef<HTMLDivElement>(null);
  const stackRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const beamRef = useRef<HTMLDivElement>(null);
  const beamHRef = useRef<HTMLDivElement>(null);
  const flareRef = useRef<HTMLDivElement>(null);
  const pctRef = useRef<HTMLSpanElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const tilt = useRef({ x: 0, y: 0, tx: 0, ty: 0 });
  const scannedAt = useRef(new Map<HTMLElement, number>());
  const [hovered, setHovered] = useState<CalloutDef['key'] | null>(null);
  const [scanKey, setScanKey] = useState(0);

  useEffect(() => {
    if (scanPulse > 0) setScanKey((k) => k + 1);
  }, [scanPulse]);

  const onMove = (e: React.MouseEvent) => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    tilt.current.tx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
    tilt.current.ty = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
  };

  useAnimationFrame((now) => {
    if (!active) return;
    const t = tilt.current;
    t.x += (t.tx - t.x) * 0.08;
    t.y += (t.ty - t.y) * 0.08;
    if (stackRef.current) stackRef.current.style.transform = `rotateX(${16 - t.y * 7}deg) rotateY(${-20 + t.x * 10}deg) rotateZ(3deg)`;

    const sheet = sheetRef.current;
    const beam = beamRef.current;
    if (!sheet || !beam) return;
    const beamY = beam.offsetTop + 1.5;
    const sheetH = sheet.clientHeight || 1;
    if (pctRef.current) pctRef.current.textContent = `BALAYAGE LASER… ${Math.max(0, Math.min(100, Math.round((beamY / sheetH) * 100)))}%`;
    if (flareRef.current && beamHRef.current) {
      flareRef.current.style.left = `${beamHRef.current.offsetLeft + 1}px`;
      flareRef.current.style.top = `${beamY}px`;
      flareRef.current.style.opacity = getComputedStyle(beam).opacity;
    }
    sheet.querySelectorAll<HTMLElement>('.scan-target').forEach((el) => {
      const { top } = offsetWithin(el, sheet);
      const inside = beamY >= top - 6 && beamY <= top + el.offsetHeight + 6;
      if (inside) scannedAt.current.set(el, now);
      const hit = now - (scannedAt.current.get(el) ?? -1e9) < 650;
      el.classList.toggle('is-scanned', hit);
    });

    const vp = viewportRef.current;
    const svg = svgRef.current;
    if (!vp || !svg) return;
    const base = vp.getBoundingClientRect();
    for (const c of CALLOUTS) {
      const line = svg.querySelector<SVGPathElement>(`[data-line="${c.key}"]`);
      const dot = svg.querySelector<SVGCircleElement>(`[data-dot="${c.key}"]`);
      const box = vp.querySelector<HTMLElement>(`[data-callout="${c.key}"]`)?.getBoundingClientRect();
      const target = vp.querySelector<HTMLElement>(`#${c.target}`)?.getBoundingClientRect();
      if (!line || !dot || !box || !target) continue;
      const tx = target.left + target.width / 2 - base.left;
      const ty = target.top + target.height / 2 - base.top;
      const fromLeft = box.left + box.width / 2 - base.left < tx;
      const sx = (fromLeft ? box.right : box.left) - base.left;
      const sy = box.top + box.height / 2 - base.top;
      const mx = sx + (tx - sx) * 0.5;
      line.setAttribute('d', `M${sx},${sy} C${mx},${sy} ${mx},${ty} ${tx},${ty}`);
      dot.setAttribute('cx', String(tx));
      dot.setAttribute('cy', String(ty));
    }
  }, active);

  const activeCallout = (c: CalloutDef) => hovered === c.key || c.module === selected;
  const elevated = (m: Module) => (selected === m ? 'is-elevated' : '');

  return (
    <div className="relative flex flex-col items-center justify-center w-full">
      <div className="mb-12 flex items-center gap-3 px-4 py-2 rounded-xl bg-slate-900/75 border border-white/15 backdrop-blur-md">
        <span className="text-xs font-tech uppercase tracking-widest text-slate-400">Pile Holographique :</span>
        <span id="active-scanner-label" className="font-tech font-bold text-sm uppercase tracking-wider flex items-center gap-1.5" style={{ color: cfg.color }}>
          <Scan className="w-4 h-4" /> {cfg.scannerLabel}
        </span>
      </div>

      <div
        id="hero-3d-viewport"
        ref={viewportRef}
        onMouseMove={onMove}
        onMouseLeave={() => {
          tilt.current.tx = 0;
          tilt.current.ty = 0;
        }}
        className="scene-3d w-full max-w-[500px] h-[580px] sm:h-[620px] relative flex items-center justify-center cursor-crosshair select-none"
        style={{ '--scan-duration': '4.2s', '--scan-intensity': 1 } as CSSProperties}
      >
        <div id="holo-base" className="absolute -bottom-4 w-80 h-24 rounded-full blur-2xl opacity-45 transition-colors duration-500" style={{ background: 'var(--scan-color)', transform: 'rotateX(75deg)' }} />

        <div id="vertical-sheets-stack" ref={stackRef} className="stack-3d relative w-[315px] sm:w-[365px] h-[500px] sm:h-[530px]">
          <div className="doc-sheet sheet-4 absolute inset-0 rounded-2xl p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between border-b border-white/15 pb-2">
              <span className="font-tech text-[10px] font-bold tracking-widest text-slate-300/70 uppercase truncate">Feuille #04 • Annexes</span>
              <span className="w-2 h-2 rounded-full bg-cyan-400/50" />
            </div>
            <div className="grid grid-cols-3 gap-2 my-auto opacity-60">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-20 rounded-lg border border-cyan-400/25 bg-cyan-500/5" />
              ))}
            </div>
            <div className="h-2 w-2/3 bg-white/10 rounded" />
          </div>

          <div className="doc-sheet sheet-3 absolute inset-0 rounded-2xl p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between border-b border-white/15 pb-2">
              <span className="font-tech text-[10px] font-bold tracking-widest text-purple-300/80 uppercase truncate">Feuille #03 • Chronologie & dates</span>
              <span className="text-[10px] font-tech text-purple-300/70">VECTEURS IA</span>
            </div>
            <div className="space-y-2.5 my-auto opacity-75">
              <div className="h-2 w-full bg-white/15 rounded" />
              <div className="h-2 w-5/6 bg-white/15 rounded" />
              <div className="h-14 rounded-xl border border-purple-400/25 bg-purple-500/5" />
            </div>
            <div className="flex justify-between text-[10px] font-tech text-slate-300/70">
              <span>INDEXATION TRANSPARENTE</span>
              <span>COUCHE 3/4</span>
            </div>
          </div>

          <div className="doc-sheet sheet-2 absolute inset-0 rounded-2xl p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between border-b border-white/15 pb-2">
              <span className="font-tech text-[10px] font-bold tracking-widest text-amber-300/85 uppercase truncate">Feuille #02 • Clauses</span>
              <span className="px-1.5 py-0.5 text-[9px] font-tech rounded border border-amber-400/30 text-amber-200/80">CALQUE</span>
            </div>
            <div className="space-y-2.5 my-auto opacity-80">
              <div className="h-2.5 w-3/4 bg-white/20 rounded" />
              <div className="h-2 w-full bg-white/15 rounded" />
              <div className="h-2 w-4/5 bg-white/15 rounded" />
            </div>
            <div className="text-[10px] font-tech text-amber-200/70 uppercase tracking-wider">Superposition optique active</div>
          </div>

          <div ref={sheetRef} className="doc-sheet sheet-1 absolute inset-0 rounded-2xl p-4 sm:p-5 flex flex-col justify-between">
            <div id="laser-scanner" key={scanKey}>
              <div ref={beamRef} className="scanner-beam">
                <div className="scanner-trail" />
              </div>
              <div ref={beamHRef} className="scanner-beam-h" />
              <div ref={flareRef} className="intersection-flare" />
            </div>

            <div className="flex items-center justify-between border-b border-white/20 pb-2.5">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 shrink-0 rounded-lg bg-cyan-500/20 border border-cyan-400/50 flex items-center justify-center text-cyan-300">
                  <FileCheck className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="font-tech font-bold text-xs uppercase tracking-wider text-white truncate">EXEMPLE_PROPOSITION.DOCX</div>
                  <div className="text-[10px] text-slate-300/80">Démonstration illustrative • aucun résultat réel</div>
                </div>
              </div>
              <span id="sheet-badge" className="shrink-0 px-2 py-0.5 rounded text-[10px] font-tech font-bold uppercase tracking-wider border" style={{ color: cfg.color, borderColor: cfg.color, backgroundColor: cfg.secondary }}>
                {cfg.sheetBadge}
              </span>
            </div>

            <div className="space-y-2.5 my-2 relative" style={{ transformStyle: 'preserve-3d' }}>
              <div id="card-correction" onClick={() => onSelect('correction')} className={`analysis-pill cursor-pointer p-2.5 rounded-xl border border-cyan-400/50 space-y-1 ${selected === 'correction' ? 'active-feature' : ''}`}>
                <div className="flex items-center justify-between">
                  <span className="font-tech font-bold text-[11px] uppercase tracking-wider text-cyan-300 flex items-center gap-1.5">
                    <WandSparkles className="w-3.5 h-3.5" /> 1. Correction intelligente
                  </span>
                  <span className="text-[9px] font-tech uppercase px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-200">Style & Orthographe</span>
                </div>
                <p className="text-[11px] leading-snug text-slate-200">
                  <span id="target-correction" className={`scan-target ${elevated('correction')}`}>
                    <span className="line-through text-rose-400/90 decoration-rose-400">« Les livrable serons envoyer »</span>
                    <span className="text-cyan-300 font-semibold block sm:inline sm:ml-1">→ « Les livrables seront transmis »</span>
                  </span>
                </p>
              </div>

              <div id="card-consistency" onClick={() => onSelect('consistency')} className={`analysis-pill cursor-pointer p-2.5 rounded-xl border border-amber-400/45 space-y-1 ${selected === 'consistency' ? 'active-feature' : ''}`}>
                <div className="flex items-center justify-between">
                  <span className="font-tech font-bold text-[11px] uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                    <TriangleExclamationPoint className="w-3.5 h-3.5" /> 2. Vérificateur de cohérence
                  </span>
                  <span className="text-[9px] font-tech uppercase px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200">Conflit d’exemple</span>
                </div>
                <p className="text-[11px] leading-snug text-slate-200">
                  <span id="target-consistency" className={`scan-target ${elevated('consistency')}`}>
                    Contradiction : <span className="text-amber-300 font-semibold">Signature le 18 mars</span> (p.1) antérieure à l’audit prévu le <span className="text-amber-300 font-semibold">24 mars</span> (p.3).
                  </span>
                </p>
              </div>

              <div id="card-structuring" onClick={() => onSelect('structuring')} className={`analysis-pill cursor-pointer p-2.5 rounded-xl border border-purple-400/45 space-y-1.5 ${selected === 'structuring' ? 'active-feature' : ''}`}>
                <div className="flex items-center justify-between">
                  <span className="font-tech font-bold text-[11px] uppercase tracking-wider text-purple-300 flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5" /> 3. Structuration intelligente
                  </span>
                  <span className="text-[9px] font-tech uppercase px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-200">Plan optimisé</span>
                </div>
                <div id="target-structuring" className={`scan-target scan-block grid grid-cols-3 gap-1.5 text-[10px] font-tech text-center ${elevated('structuring')}`}>
                  {['I. Objectifs', 'II. Budget', 'III. Jalons'].map((s) => (
                    <div key={s} className="py-1 px-1.5 rounded bg-purple-500/15 border border-purple-400/30 text-purple-100 truncate" title={s}>
                      {s}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-white/15 text-[10px] font-tech">
              <span id="target-readability" className="scan-target text-slate-300 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                Transparence 3D • 4 Feuilles
              </span>
              <span ref={pctRef} id="scan-percentage" className="font-bold text-cyan-300">
                BALAYAGE LASER…
              </span>
            </div>
          </div>

          <span className="corner-bracket tl" />
          <span className="corner-bracket tr" />
          <span className="corner-bracket bl" />
          <span className="corner-bracket br" />

          <div className="crystal-anchor -right-5 -top-12" aria-hidden="true">
            <div className="octahedron">
              <div className="octa-glow" />
              {OCTA_FACES.map((f, i) => (
                <div
                  key={i}
                  className="octa-face"
                  style={{ top: f.top, clipPath: f.clip, transformOrigin: f.origin, transform: f.transform, filter: `brightness(${f.shade + 0.35})` }}
                />
              ))}
            </div>
          </div>

          <div className="floating-hud hidden sm:flex items-center gap-2.5 absolute -right-11 top-10 px-3.5 py-2 rounded-xl bg-[#0B1121]/85 backdrop-blur-md border border-cyan-400/40 shadow-[0_10px_25px_rgba(0,0,0,0.6)] z-40">
            <div className="w-8 h-8 rounded-lg bg-cyan-500/20 flex items-center justify-center text-cyan-300">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <div className="text-[10px] font-tech uppercase tracking-wider text-slate-400">Exemple</div>
              <div className="text-xs font-bold text-white">Démonstration</div>
            </div>
          </div>
        </div>

        <svg ref={svgRef} className="absolute inset-0 w-full h-full pointer-events-none z-[55] hidden md:block" aria-hidden="true">
          {CALLOUTS.map((c) => (
            <g key={c.key} style={{ color: c.color }}>
              <path data-line={c.key} className={`leader-line ${activeCallout(c) ? 'is-active' : ''}`} stroke="currentColor" />
              <circle data-dot={c.key} r="3.5" className={`leader-dot ${activeCallout(c) ? 'is-active' : ''}`} fill="currentColor" />
            </g>
          ))}
        </svg>

        {CALLOUTS.map((c) => (
          <button
            key={c.key}
            type="button"
            data-callout={c.key}
            onMouseEnter={() => setHovered(c.key)}
            onMouseLeave={() => setHovered(null)}
            onClick={() => c.module !== 'readability' && onSelect(c.module)}
            className={`callout-3d hidden md:block text-left border ${c.border} ${activeCallout(c) ? 'is-active' : ''}`}
            style={{ ...c.position, '--callout-glow': c.glow, animationDelay: `${CALLOUTS.indexOf(c) * -1.3}s` } as CSSProperties}
          >
            <span className="block font-tech font-bold text-[11px] uppercase tracking-wider" style={{ color: c.color }}>
              {c.title}
            </span>
            <span className="block text-[10px] text-slate-400">{c.subtitle}</span>
            <span className="block mt-1 font-display font-bold text-xs text-white">{c.sample}</span>
          </button>
        ))}
      </div>

      <p className="text-xs font-tech uppercase tracking-widest text-slate-400 mt-2 text-center">Exemple illustratif • ces annotations ne proviennent d’aucune analyse réelle</p>
    </div>
  );
}
