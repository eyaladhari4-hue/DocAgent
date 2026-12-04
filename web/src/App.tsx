import { ShieldCheck } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { setUnauthenticatedHandler } from './api/client';
import { AccessibilityCenter } from './components/a11y/AccessibilityCenter';
import { AuthScreens } from './components/auth/AuthScreens';
import { ProfileView } from './components/auth/ProfileView';
import { SessionExpiredModal } from './components/auth/SessionExpiredModal';
import { ThorStorm } from './components/fx/ThorStorm';
import { Background } from './components/layout/Background';
import { Navbar } from './components/layout/Navbar';
import { Toasts } from './components/layout/Toasts';
import { authRouteFromHash, PUBLIC_AUTH_ROUTES } from './lib/auth';
import { applyAccent } from './lib/modes';
import { ViewActiveContext } from './lib/viewActive';
import { useApp, viewFromHash, VIEW_ROUTE, VIEWS, type View } from './store/app';
import { useAuth } from './store/auth';
import { AnalyzeView } from './views/analyze/AnalyzeView';
import { GrotView } from './views/grot/GrotView';
import { HomeView } from './views/home/HomeView';
import { IntelligenceView } from './views/intelligence/IntelligenceView';
import { ReportsView } from './views/reports/ReportsView';
import { ReviewView } from './views/review/ReviewView';

const RENDER: Record<View, () => ReactNode> = {
  home: () => <HomeView />,
  analyze: () => <AnalyzeView />,
  intelligence: () => <IntelligenceView />,
  review: () => <ReviewView />,
  reports: () => <ReportsView />,
  grot: () => <GrotView />,
};

function MainApp({ profile }: { profile: boolean }) {
  const { view, visited, loadHealth, refreshDocuments, setView } = useApp();

  useEffect(() => {
    void loadHealth();
    void refreshDocuments();
  }, [loadHealth, refreshDocuments]);

  useEffect(() => {
    if (!viewFromHash(window.location.hash) && authRouteFromHash(window.location.hash) !== 'profil') window.history.replaceState(null, '', `#${VIEW_ROUTE[useApp.getState().view]}`);
    const onHash = () => {
      const target = viewFromHash(window.location.hash);
      if (target) setView(target, { fromHash: true });
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [setView]);

  return (
    <>
      <ThorStorm />
      <Navbar />
      {profile && <ProfileView />}
      {VIEWS.filter((v) => visited.includes(v)).map((v) => (
        <ViewActiveContext.Provider key={v} value={v === view && !profile}>
          <div id={`view-${v}`} hidden={v !== view || profile} className="relative z-10 flex-grow">
            {RENDER[v]()}
          </div>
        </ViewActiveContext.Provider>
      ))}
      <footer className="relative z-10 border-t border-white/10 py-6 text-center text-xs font-tech uppercase tracking-[0.2em] text-slate-500">
        DocuHero © 2026 — Plateforme d’intelligence documentaire · Réponses fondées uniquement sur vos documents
      </footer>
      <SessionExpiredModal />
    </>
  );
}

function SessionCheck() {
  return (
    <main className="relative z-10 min-h-[70vh] flex items-center justify-center" role="status" aria-live="polite">
      <span className="flex items-center gap-2.5 px-4 py-2.5 rounded-xl border border-cyan-400/40 bg-[#0B121E]/85 backdrop-blur-md font-tech font-bold text-xs uppercase tracking-widest text-cyan-100">
        <ShieldCheck className="w-4 h-4 text-cyan-300 animate-pulse" aria-hidden="true" /> Vérification de la session…
      </span>
    </main>
  );
}

export function App() {
  const status = useAuth((s) => s.status);
  const load = useAuth((s) => s.load);
  const { mode, theme } = useApp();
  const [hash, setHash] = useState(() => window.location.hash);

  useEffect(() => {
    void load();
    setUnauthenticatedHandler(() => useAuth.getState().markExpired());
    const onHash = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onHash);
    return () => {
      setUnauthenticatedHandler(null);
      window.removeEventListener('hashchange', onHash);
    };
  }, [load]);

  useEffect(() => applyAccent(mode), [mode]);
  useEffect(() => {
    document.body.classList.toggle('light-theme', theme === 'light');
  }, [theme]);

  const route = authRouteFromHash(hash);
  useEffect(() => {
    if (status === 'authenticated' && (route === 'connexion' || route === 'inscription' || route === 'mot-de-passe-oublie')) window.location.replace('#/accueil');
  }, [status, route]);

  let content: ReactNode;
  if (status === 'loading') content = <SessionCheck />;
  else if (route && PUBLIC_AUTH_ROUTES.includes(route) && (status === 'anonymous' || route === 'verification' || route === 'reinitialisation' || route === 'oauth' || route === 'boite-mail-dev')) content = <AuthScreens route={route} hash={hash} />;
  else if (status === 'anonymous') content = <AuthScreens route="connexion" hash={viewFromHash(hash) ? `#/connexion?suite=${encodeURIComponent(hash.split('?')[0])}` : '#/connexion'} />;
  else content = <MainApp profile={route === 'profil'} />;

  return (
    <>
      <Background />
      {content}
      <Toasts />
      <AccessibilityCenter />
    </>
  );
}
