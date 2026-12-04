import { BrainCircuit, Columns2, FileChartColumn, House, Expand, Menu, Moon, Shrink, RotateCcw, Scan, ShieldCheck, Sprout, Sun, X, Zap } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { POWER_MODES } from '../../lib/modes';
import { useApp, VIEW_ROUTE, VIEW_TITLE, type View } from '../../store/app';
import { VoiceNavigator } from '../voice/VoiceNavigator';
import { UserMenu } from '../auth/UserMenu';
import { StrikeButton, type StrikeHandle } from '../fx/StrikeButton';

export const NAV: { view: View; label: string; icon: ReactNode }[] = [
  { view: 'home', label: 'Accueil', icon: <House className="w-4 h-4" /> },
  { view: 'analyze', label: 'Analyser', icon: <Zap className="w-4 h-4" /> },
  { view: 'intelligence', label: 'Intelligence documentaire', icon: <BrainCircuit className="w-4 h-4" /> },
  { view: 'review', label: 'Révision et comparaison', icon: <Columns2 className="w-4 h-4" /> },
  { view: 'reports', label: 'Génération de rapports', icon: <FileChartColumn className="w-4 h-4" /> },
  { view: 'grot', label: 'GROT', icon: <Sprout className="w-4 h-4" /> },
];

export function Navbar() {
  const { view, setView, mode, theme, toggleTheme, triggerScan, resetUi, notify } = useApp();
  const [mobileOpen, setMobileOpen] = useState(false);
  const strikeRefs = useRef<Partial<Record<View, StrikeHandle | null>>>({});
  const cfg = POWER_MODES[mode];
  const [fullscreen, setFullscreen] = useState(() => typeof document !== 'undefined' && document.fullscreenElement !== null);
  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  const toggleFullscreen = () => {
    const request = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
    void Promise.resolve(request).catch(() => notify('warning', 'Le plein écran est refusé par ce navigateur.'));
  };

  const go = async (target: View) => {
    setMobileOpen(false);
    await strikeRefs.current[target]?.strike();
    window.setTimeout(() => setView(target), 220);
  };
  const href = (target: View) => `#${VIEW_ROUTE[target]}`;

  return (
    <header className="sticky top-0 z-50 border-b border-white/10 bg-[#040711]/80 backdrop-blur-xl">
      <div className="max-w-[1760px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
        <button type="button" onClick={() => setView('home')} className="flex items-center gap-2.5 shrink-0">
          <span className="relative w-9 h-9 rounded-xl border flex items-center justify-center transition-colors duration-700" style={{ backgroundColor: cfg.secondary, borderColor: cfg.color, boxShadow: `0 0 18px ${cfg.secondary}` }}>
            <ShieldCheck className="w-5 h-5" style={{ color: cfg.color }} />
            <Zap className="w-3 h-3 text-amber-400 absolute -bottom-0.5 -right-0.5" />
          </span>
          <span className="text-left leading-none">
            <span className="block font-display font-black text-base tracking-tight text-white">
              DOCU<span className="text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 to-amber-300">HERO</span>
            </span>
            <span className="hidden sm:block 2xl:hidden min-[1760px]:block font-tech text-[10px] uppercase tracking-[0.22em] text-slate-400 mt-0.5">QG documentaire tactique</span>
            <span className="sr-only"> — retour à l’accueil</span>
          </span>
        </button>

        <nav className="hidden 2xl:flex items-center gap-1" aria-label="Navigation principale">
          {NAV.map((item) => {
            const active = view === item.view;
            return (
              <StrikeButton
                key={item.view}
                ref={(h) => {
                  strikeRefs.current[item.view] = h;
                }}
                id={item.view === 'analyze' ? 'nav-btn-analyse' : `nav-view-${item.view}`}
                size="nav"
                title={VIEW_TITLE[item.view]}
                onClick={() => void go(item.view)}
                className={`overflow-hidden flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg font-tech font-bold text-[12.5px] uppercase tracking-wide border transition-all whitespace-nowrap ${
                  active ? 'text-white' : 'text-slate-300 border-transparent hover:text-white'
                }`}
                style={active ? { backgroundColor: cfg.secondary, borderColor: cfg.color, boxShadow: `0 0 18px ${cfg.secondary}` } : undefined}
                ariaCurrent={active}
              >
                <span className="2xl:hidden min-[1760px]:inline-flex">{item.icon}</span>
                {item.label}
              </StrikeButton>
            );
          })}
        </nav>

        <div className="flex items-center gap-1.5">
          <VoiceNavigator />
          <IconButton label={theme === 'dark' ? 'Thème clair' : 'Thème sombre'} onClick={toggleTheme}>
            {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-300" /> : <Moon className="w-4 h-4 text-indigo-400" />}
          </IconButton>
          <IconButton label={fullscreen ? 'Quitter le plein écran' : 'Plein écran'} onClick={toggleFullscreen} className="hidden sm:block">
            {fullscreen ? <Shrink className="w-4 h-4 text-slate-200" /> : <Expand className="w-4 h-4 text-slate-200" />}
          </IconButton>
          <IconButton
            className="hidden sm:block"
            label="Lancer un balayage laser"
            onClick={() => {
              if (view !== 'home') setView('home');
              triggerScan();
            }}
          >
            <Scan className="w-4 h-4 text-cyan-300" />
          </IconButton>
          <IconButton
            label="Réinitialiser l’interface"
            onClick={() => {
              resetUi();
              notify('info', 'Interface réinitialisée (accent, sélection). Vos documents et vos modifications sont conservés.');
            }}
          >
            <RotateCcw className="w-4 h-4 text-slate-300" />
          </IconButton>
          <UserMenu />
          <button type="button" className="2xl:hidden p-2 rounded-lg border border-white/15 text-slate-200" onClick={() => setMobileOpen((o) => !o)} aria-label="Menu" aria-expanded={mobileOpen}>
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <nav id="mobile-nav" aria-label="Navigation principale (mobile)" className="2xl:hidden border-t border-white/10 bg-[#040711]/95 px-4 py-3 grid grid-cols-2 sm:grid-cols-3 gap-1.5">
          {NAV.map((item) => (
            <a
              key={item.view}
              id={`mob-view-${item.view}`}
              href={href(item.view)}
              aria-current={view === item.view ? 'page' : undefined}
              onClick={(e) => {
                e.preventDefault();
                setView(item.view);
                setMobileOpen(false);
              }}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-lg font-tech font-bold text-sm uppercase tracking-wider border ${view === item.view ? 'text-white' : 'text-slate-300 border-white/10'}`}
              style={view === item.view ? { backgroundColor: cfg.secondary, borderColor: cfg.color } : undefined}
            >
              {item.icon}
              {item.label}
            </a>
          ))}
        </nav>
      )}
    </header>
  );
}

function IconButton({ label, onClick, children, className = '' }: { label: string; onClick: () => void; children: ReactNode; className?: string }) {
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label} className={`p-2 rounded-lg bg-slate-900/70 border border-white/10 hover:border-cyan-400/50 transition-all ${className}`}>
      {children}
    </button>
  );
}
