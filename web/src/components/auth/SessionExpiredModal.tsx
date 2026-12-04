import { LoaderCircle, LogIn, ShieldAlert } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../../api/client';
import { errorText } from '../../store/app';
import { useAuth } from '../../store/auth';
import { Notice, PasswordField, Field } from './AuthScreens';

export function SessionExpiredModal() {
  const expired = useAuth((s) => s.expired);
  const user = useAuth((s) => s.user);
  const [email, setEmail] = useState(user?.email ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!expired) return;
    setEmail(useAuth.getState().user?.email ?? '');
    setPassword('');
    setError(null);
    const previous = document.activeElement as HTMLElement | null;
    window.setTimeout(() => dialog.current?.querySelector<HTMLInputElement>('input[type="password"]')?.focus(), 30);
    const trap = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || !dialog.current) return;
      const items = [...dialog.current.querySelectorAll<HTMLElement>('input, button, a[href]')].filter((el) => !el.hasAttribute('disabled'));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', trap);
    return () => {
      document.removeEventListener('keydown', trap);
      previous?.focus?.();
    };
  }, [expired]);

  if (!expired) return null;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const next = await api.login(email, password);
      if (user && next.id !== user.id) {
        window.location.hash = '#/accueil';
        window.location.reload();
        return;
      }
      useAuth.getState().setUser(next);
    } catch (err) {
      setError(errorText(err));
      dialog.current?.classList.remove('auth-shake');
      void dialog.current?.offsetWidth;
      dialog.current?.classList.add('auth-shake', 'auth-alert');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-[#040711]/70 backdrop-blur-sm p-4">
      <div ref={dialog} role="dialog" aria-modal="true" aria-labelledby="session-expired-title" className="auth-card auth-fade rounded-3xl w-full max-w-md p-7 space-y-4">
        <span className="corner-bracket tl" aria-hidden="true" />
        <span className="corner-bracket tr" aria-hidden="true" />
        <span className="corner-bracket bl" aria-hidden="true" />
        <span className="corner-bracket br" aria-hidden="true" />
        <div className="flex items-center gap-2.5">
          <ShieldAlert className="w-5 h-5 text-amber-300" aria-hidden="true" />
          <h2 id="session-expired-title" className="font-display font-bold text-lg uppercase tracking-wide text-white">
            Session expirée
          </h2>
        </div>
        <p className="text-sm text-slate-300">Reconnectez-vous pour continuer : la page, vos sélections et vos saisies en cours sont conservées.</p>
        <form onSubmit={(e) => void submit(e)} className="space-y-3.5" noValidate>
          <Field label="Adresse e-mail" type="email" value={email} onChange={setEmail} autoComplete="username" />
          <PasswordField label="Mot de passe" value={password} onChange={setPassword} autoComplete="current-password" />
          <div aria-live="assertive">{error && <Notice kind="error">{error}</Notice>}</div>
          <button type="submit" disabled={busy} className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl font-tech font-bold text-sm uppercase tracking-wider text-[#050911] disabled:opacity-60" style={{ background: 'linear-gradient(90deg, #00E5FF, #F5B82E)' }}>
            {busy ? <LoaderCircle className="w-4 h-4 animate-spin" aria-hidden="true" /> : <LogIn className="w-4 h-4" aria-hidden="true" />} Se reconnecter
          </button>
          {user?.authProvider !== 'email' && !user?.hasPassword && (
            <p className="text-xs text-slate-400">
              Compte {user?.authProvider === 'github' ? 'GitHub' : 'Google'} : <a className="text-cyan-300 underline" href={`/api/auth/oauth/${user?.authProvider}/start?next=${encodeURIComponent(window.location.hash.split('?')[0] || '#/accueil')}`}>se reconnecter via le fournisseur</a> (la page sera rechargée ; enregistrez d’abord vos modifications).
            </p>
          )}
        </form>
      </div>
    </div>
  );
}
