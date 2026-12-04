import { Archive, CircleCheck, CircleX, LoaderCircle, LogOut, Save, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from '../../api/client';
import { useAnimationFrame } from '../../lib/hooks';
import { errorText, useApp } from '../../store/app';
import { useAuth } from '../../store/auth';
import { Field, Notice } from './AuthScreens';
import { Avatar, ConfirmLogout, LogoutOverlay, useLogout } from './UserMenu';

const PROVIDER_LABEL = { email: 'E-mail et mot de passe', google: 'Google', github: 'GitHub' } as const;

const date = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

export function ProfileView() {
  const user = useAuth((s) => s.user);
  const config = useAuth((s) => s.config);
  const notify = useApp((s) => s.notify);
  const refreshDocuments = useApp((s) => s.refreshDocuments);
  const logout = useLogout();
  const [name, setName] = useState(user?.displayName ?? '');
  const [avatar, setAvatar] = useState(user?.avatarUrl ?? '');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [legacy, setLegacy] = useState<{ available: boolean; documents: number; reports: number } | null>(null);
  const [antivirus, setAntivirus] = useState<Awaited<ReturnType<typeof api.securityStatus>> | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const tilt = useRef({ x: 0, y: 0, tx: 0, ty: 0 });

  useAnimationFrame(() => {
    const t = tilt.current;
    t.x += (t.tx - t.x) * 0.06;
    t.y += (t.ty - t.y) * 0.06;
    if (card.current) card.current.style.transform = `rotateX(${-t.y * 2.5}deg) rotateY(${t.x * 3}deg)`;
  });

  useEffect(() => {
    void api.legacyStatus().then(setLegacy).catch(() => setLegacy(null));
    void api.securityStatus().then(setAntivirus).catch(() => setAntivirus(null));
  }, []);

  if (!user) return null;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      useAuth.getState().setUser(await api.updateProfile({ displayName: name, avatarUrl: avatar.trim() || null }));
      setMessage({ kind: 'success', text: 'Profil enregistré.' });
    } catch (err) {
      setMessage({ kind: 'error', text: errorText(err) });
    } finally {
      setSaving(false);
    }
  };

  const claim = async () => {
    try {
      const res = await api.claimLegacy();
      setLegacy({ available: false, documents: 0, reports: 0 });
      notify('success', `${res.documents} document(s) et ${res.reports} rapport(s) rattachés. Les fichiers restent bloqués jusqu’à leur analyse antivirus.`);
      void refreshDocuments();
    } catch (err) {
      notify('error', errorText(err));
    }
  };

  return (
    <main className="relative z-10 max-w-4xl mx-auto px-4 py-10" aria-labelledby="profile-title">
      <div
        className="auth-card-scene"
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          tilt.current.tx = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
          tilt.current.ty = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
        }}
      >
        <div ref={card} className="auth-card rounded-3xl p-7 sm:p-9 space-y-8">
          <span className="corner-bracket tl" aria-hidden="true" />
          <span className="corner-bracket tr" aria-hidden="true" />
          <span className="corner-bracket bl" aria-hidden="true" />
          <span className="corner-bracket br" aria-hidden="true" />
          <header className="flex flex-wrap items-center gap-5">
            <span className="rounded-full p-1" style={{ boxShadow: '0 0 0 2px var(--accent-color), 0 0 30px var(--accent-glow)' }}>
              <Avatar size={72} />
            </span>
            <div className="min-w-0">
              <p className="font-tech text-xs uppercase tracking-[0.25em] text-cyan-300">Profil</p>
              <h1 id="profile-title" className="font-display font-bold text-2xl text-white uppercase tracking-wide truncate">
                {user.displayName || user.email}
              </h1>
              <p className="text-sm text-slate-400 truncate">{user.email}</p>
            </div>
            <a href="#/accueil" className="ml-auto text-sm text-cyan-300 underline underline-offset-2">Retour à l’accueil</a>
          </header>

          <dl className="grid sm:grid-cols-2 gap-4 text-sm">
            <div className="rounded-xl border border-white/10 bg-[#070C16] p-4">
              <dt className="font-tech text-xs uppercase tracking-wider text-slate-400">Adresse e-mail</dt>
              <dd className={`mt-1 flex items-center gap-1.5 ${user.emailVerified ? 'text-emerald-300' : 'text-amber-200'}`}>
                {user.emailVerified ? <CircleCheck className="w-4 h-4" aria-hidden="true" /> : <CircleX className="w-4 h-4" aria-hidden="true" />}
                {user.emailVerified ? 'Vérifiée' : 'Non vérifiée'}
              </dd>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#070C16] p-4">
              <dt className="font-tech text-xs uppercase tracking-wider text-slate-400">Méthode de connexion</dt>
              <dd className="mt-1 text-slate-200">{PROVIDER_LABEL[user.authProvider]}{user.authProvider !== 'email' && user.hasPassword ? ' + mot de passe' : ''}</dd>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#070C16] p-4">
              <dt className="font-tech text-xs uppercase tracking-wider text-slate-400">Compte créé le</dt>
              <dd className="mt-1 text-slate-200">{date(user.createdAt)}</dd>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#070C16] p-4">
              <dt className="font-tech text-xs uppercase tracking-wider text-slate-400">Dernière connexion</dt>
              <dd className="mt-1 text-slate-200">{date(user.lastLoginAt)}</dd>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#070C16] p-4 sm:col-span-2">
              <dt className="font-tech text-xs uppercase tracking-wider text-slate-400">Analyse antivirus des fichiers</dt>
              <dd className="mt-1 flex items-center gap-1.5 text-slate-200">
                <ShieldCheck className={`w-4 h-4 ${antivirus?.antivirus === 'available' ? 'text-emerald-300' : 'text-amber-300'}`} aria-hidden="true" />
                {antivirus === null
                  ? 'État inconnu'
                  : antivirus.antivirus === 'available'
                    ? `${antivirus.engine} ${antivirus.engineVersion}${antivirus.signatureVersion ? ` — signatures ${antivirus.signatureVersion}` : ''}`
                    : antivirus.antivirus === 'unavailable'
                      ? 'Moteur configuré mais injoignable : les imports de fichiers sont bloqués.'
                      : 'Aucun moteur configuré : les imports de fichiers restent bloqués en attente d’analyse.'}
              </dd>
            </div>
          </dl>

          {!user.emailVerified && config?.email && (
            <button
              type="button"
              className="min-h-[44px] px-4 rounded-xl border border-cyan-400/50 text-sm font-tech font-bold uppercase text-cyan-200"
              onClick={() =>
                void api
                  .resendVerification()
                  .then((r) => setMessage({ kind: 'info', text: r.message }))
                  .catch((err: unknown) => setMessage({ kind: 'error', text: errorText(err) }))
              }
            >
              Renvoyer le lien de vérification
            </button>
          )}

          <form onSubmit={(e) => void save(e)} className="grid sm:grid-cols-2 gap-4 items-end" noValidate>
            <Field label="Nom affiché" value={name} onChange={setName} autoComplete="name" />
            <Field label="Avatar (URL https, facultatif)" type="url" value={avatar} onChange={setAvatar} required={false} />
            <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
              <button type="submit" disabled={saving} className="min-h-[44px] inline-flex items-center gap-2 px-5 rounded-xl font-tech font-bold text-sm uppercase tracking-wider text-[#050911] disabled:opacity-60" style={{ background: 'linear-gradient(90deg, #00E5FF, #F5B82E)' }}>
                {saving ? <LoaderCircle className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Save className="w-4 h-4" aria-hidden="true" />} Enregistrer
              </button>
              <button type="button" onClick={logout.request} className="min-h-[44px] inline-flex items-center gap-2 px-5 rounded-xl border border-amber-400/50 text-sm font-tech font-bold uppercase text-amber-100">
                <LogOut className="w-4 h-4" aria-hidden="true" /> Se déconnecter
              </button>
            </div>
          </form>
          <div aria-live="polite">{message && <Notice kind={message.kind}>{message.text}</Notice>}</div>

          {legacy?.available && (
            <section className="rounded-xl border border-amber-400/40 bg-amber-500/5 p-4 space-y-3" aria-labelledby="legacy-title">
              <h2 id="legacy-title" className="flex items-center gap-2 font-tech font-bold uppercase tracking-wider text-amber-100">
                <Archive className="w-4 h-4" aria-hidden="true" /> Données d’une ancienne session anonyme
              </h2>
              <p className="text-sm text-slate-300">
                Ce navigateur conserve {legacy.documents} document(s) et {legacy.reports} rapport(s) importés avant la création des comptes. Ils ne sont visibles par personne tant que vous ne les rattachez pas ; une fois rattachés, chaque fichier est analysé par l’antivirus avant de redevenir accessible.
              </p>
              <button type="button" onClick={() => void claim()} className="min-h-[44px] px-4 rounded-xl border border-amber-400/60 text-sm font-tech font-bold uppercase text-amber-100">
                Rattacher à mon compte
              </button>
            </section>
          )}
        </div>
      </div>
      {logout.confirming && <ConfirmLogout reasons={logout.confirming} onConfirm={logout.confirm} onCancel={logout.cancel} />}
      {logout.leaving && <LogoutOverlay />}
    </main>
  );
}
