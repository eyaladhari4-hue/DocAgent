import { LogOut, UserRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { pendingWork, performLogout } from '../../lib/logout';
import { useAuth } from '../../store/auth';
import { AuthStage } from './AuthStage';

export function initials(name: string, email: string): string {
  const source = name.trim() || email;
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  return (parts[0]?.[0] ?? '?').toUpperCase() + (parts[1]?.[0] ?? '').toUpperCase();
}

export function Avatar({ size = 32 }: { size?: number }) {
  const user = useAuth((s) => s.user);
  const [broken, setBroken] = useState(false);
  if (!user) return null;
  return user.avatarUrl && !broken ? (
    <img src={user.avatarUrl} alt="" width={size} height={size} referrerPolicy="no-referrer" onError={() => setBroken(true)} className="rounded-full object-cover" style={{ width: size, height: size }} />
  ) : (
    <span className="rounded-full flex items-center justify-center font-tech font-bold text-cyan-100 bg-gradient-to-br from-cyan-500/30 to-violet-600/30" style={{ width: size, height: size, fontSize: size * 0.38 }} aria-hidden="true">
      {initials(user.displayName, user.email)}
    </span>
  );
}

export function useLogout() {
  const [confirming, setConfirming] = useState<string[] | null>(null);
  const [leaving, setLeaving] = useState(false);
  const request = () => {
    const reasons = pendingWork();
    if (reasons.length > 0) setConfirming(reasons);
    else void performLogout(() => setLeaving(true));
  };
  const confirm = () => {
    setConfirming(null);
    void performLogout(() => setLeaving(true));
  };
  return { request, confirm, cancel: () => setConfirming(null), confirming, leaving };
}

export function LogoutOverlay() {
  return createPortal(
    <div className="fixed inset-0 z-[90] bg-[#050911]/95 overflow-auto" role="status" aria-live="polite">
      <AuthStage phase="closing" replayKey="logout" eyebrow="Fin de session" title="Déconnexion" granted="Session fermée">
        <p className="text-sm text-slate-300">Fermeture de la session et effacement des documents, résultats et conversations gardés en mémoire…</p>
      </AuthStage>
    </div>,
    document.body,
  );
}

export function ConfirmLogout({ reasons, onConfirm, onCancel }: { reasons: string[]; onConfirm: () => void; onCancel: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.querySelector<HTMLButtonElement>('button')?.focus(), []);
  return createPortal(
    <div className="fixed inset-0 z-[85] flex items-center justify-center bg-[#040711]/70 backdrop-blur-sm p-4" onKeyDown={(e) => e.key === 'Escape' && onCancel()}>
      <div ref={ref} role="alertdialog" aria-modal="true" aria-labelledby="logout-title" aria-describedby="logout-desc" className="auth-card auth-fade rounded-3xl w-full max-w-md p-6 space-y-4">
        <h2 id="logout-title" className="font-display font-bold text-lg uppercase tracking-wide text-white">Se déconnecter ?</h2>
        <p id="logout-desc" className="text-sm text-slate-300">Attention : {reasons.join(' et ')}. Les résultats déjà enregistrés sur le serveur sont conservés, mais l’affichage en cours sera fermé.</p>
        <div className="flex gap-2 justify-end">
          <button type="button" onClick={onCancel} className="min-h-[44px] px-4 rounded-xl border border-white/15 text-sm font-tech font-bold uppercase text-slate-200">Annuler</button>
          <button type="button" onClick={onConfirm} className="min-h-[44px] px-4 rounded-xl border border-amber-400/60 bg-amber-500/10 text-sm font-tech font-bold uppercase text-amber-100">Se déconnecter</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function UserMenu() {
  const user = useAuth((s) => s.user);
  const [open, setOpen] = useState(false);
  const logout = useLogout();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  if (!user) return null;
  return (
    <div ref={root} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open} aria-label={`Compte de ${user.displayName || user.email}`} className="flex items-center gap-2 p-1 pr-2 rounded-lg bg-slate-900/70 border border-white/10 hover:border-cyan-400/50 transition-all min-h-[36px]">
        <Avatar size={28} />
        <span className="hidden sm:block max-w-[120px] truncate font-tech font-bold text-xs text-slate-200">{user.displayName || user.email}</span>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 mt-2 w-60 rounded-xl border border-cyan-400/30 bg-[#0B121E]/95 backdrop-blur-xl shadow-[0_18px_40px_rgba(0,0,0,0.55)] p-1.5 z-[60]">
          <p className="px-3 py-2 text-xs text-slate-400 truncate">{user.email}</p>
          <a role="menuitem" href="#/profil" onClick={() => setOpen(false)} className="flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm font-tech font-bold uppercase tracking-wide text-slate-100 hover:bg-cyan-500/10">
            <UserRound className="w-4 h-4 text-cyan-300" aria-hidden="true" /> Profil
          </a>
          <button
            role="menuitem"
            type="button"
            onClick={() => {
              setOpen(false);
              logout.request();
            }}
            className="w-full flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm font-tech font-bold uppercase tracking-wide text-amber-100 hover:bg-amber-500/10"
          >
            <LogOut className="w-4 h-4 text-amber-300" aria-hidden="true" /> Se déconnecter
          </button>
        </div>
      )}
      {logout.confirming && <ConfirmLogout reasons={logout.confirming} onConfirm={logout.confirm} onCancel={logout.cancel} />}
      {logout.leaving && <LogoutOverlay />}
    </div>
  );
}
