import { CircleAlert, CircleCheck, CircleX, ExternalLink, Eye, EyeOff, Inbox, LoaderCircle, LogIn, Mail, RefreshCw, RotateCcw, UserPlus } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiError } from '../../api/client';
import { isMotionReduced } from '../../lib/a11y/settings';
import { hashParams, passwordCriteria, passwordStrength, safeInternalHash, type AuthRoute } from '../../lib/auth';
import { useAuth } from '../../store/auth';
import { errorText } from '../../store/app';
import type { AuthUser, OutboxMessage } from '../../types';
import { AuthStage, type StagePhase } from './AuthStage';

const PRIMARY =
  'w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl font-tech font-bold text-sm uppercase tracking-wider text-[#050911] shadow-[0_0_20px_rgba(0,229,255,0.3)] disabled:opacity-60';
const PRIMARY_STYLE = { background: 'linear-gradient(90deg, #00E5FF, #F5B82E)' };
const LINK = 'text-cyan-300 underline underline-offset-2 hover:text-cyan-200';

export function Field({ label, type = 'text', value, onChange, autoComplete, required = true, describedBy, invalid, children }: { label: string; type?: string; value: string; onChange: (v: string) => void; autoComplete?: string; required?: boolean; describedBy?: string; invalid?: boolean; children?: ReactNode }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="block font-tech font-bold text-xs uppercase tracking-wider text-slate-300 mb-1.5">
        {label}
      </label>
      <div className="auth-field relative flex items-center rounded-xl border border-white/15 bg-[#070C16]">
        <input
          id={id}
          type={type}
          value={value}
          required={required}
          autoComplete={autoComplete}
          aria-describedby={describedBy}
          aria-invalid={invalid || undefined}
          onChange={(e) => onChange(e.target.value)}
          className="w-full min-h-[44px] bg-transparent px-3.5 py-2.5 text-sm text-white outline-none font-sans"
        />
        {children}
      </div>
    </div>
  );
}

export function PasswordField({ label, value, onChange, autoComplete, describedBy }: { label: string; value: string; onChange: (v: string) => void; autoComplete: string; describedBy?: string }) {
  const [visible, setVisible] = useState(false);
  return (
    <Field label={label} type={visible ? 'text' : 'password'} value={value} onChange={onChange} autoComplete={autoComplete} describedBy={describedBy}>
      <button type="button" onClick={() => setVisible((v) => !v)} className="shrink-0 w-11 h-11 flex items-center justify-center text-slate-400 hover:text-cyan-300" aria-label={visible ? 'Masquer le mot de passe' : 'Afficher le mot de passe'} aria-pressed={visible}>
        {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
      </button>
    </Field>
  );
}

export function Notice({ kind, children }: { kind: 'error' | 'success' | 'info'; children: ReactNode }) {
  const Icon = kind === 'error' ? CircleAlert : kind === 'success' ? CircleCheck : Mail;
  const tone = kind === 'error' ? 'border-amber-400/60 bg-amber-500/10 text-amber-100' : kind === 'success' ? 'border-emerald-400/60 bg-emerald-500/10 text-emerald-100' : 'border-cyan-400/40 bg-cyan-500/10 text-cyan-100';
  return (
    <div role={kind === 'error' ? 'alert' : 'status'} className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm ${tone}`}>
      <Icon className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
      <div>{children}</div>
    </div>
  );
}

function StrengthMeter({ password, email, id }: { password: string; email: string; id: string }) {
  const strength = passwordStrength(password, email);
  const criteria = passwordCriteria(password, email);
  const colors = ['bg-slate-700', 'bg-amber-400', 'bg-cyan-400', 'bg-emerald-400', 'bg-emerald-300'];
  return (
    <div id={id} className="space-y-2" aria-live="polite">
      <div className="flex items-center gap-2">
        <div className="flex-1 grid grid-cols-4 gap-1" aria-hidden="true">
          {[1, 2, 3, 4].map((i) => (
            <span key={i} className={`h-1.5 rounded-full ${strength.score >= i ? colors[strength.score] : 'bg-slate-800'}`} />
          ))}
        </div>
        <span className="font-tech text-xs uppercase tracking-wider text-slate-300">Force : {strength.label}</span>
      </div>
      <ul className="grid gap-1 text-xs">
        {criteria.map((c) => (
          <li key={c.id} className={`flex items-center gap-1.5 ${c.met ? 'text-emerald-300' : 'text-slate-400'}`}>
            {c.met ? <CircleCheck className="w-3.5 h-3.5" aria-hidden="true" /> : <CircleX className="w-3.5 h-3.5" aria-hidden="true" />}
            <span>
              {c.label}
              <span className="sr-only">{c.met ? ' : respecté' : ' : non respecté'}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4" aria-hidden="true">
      <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.24 1.4-1.7 4.1-5.5 4.1-3.3 0-6-2.7-6-6.1s2.7-6.1 6-6.1c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.8 3.5 14.6 2.5 12 2.5 6.8 2.5 2.6 6.7 2.6 12S6.8 21.5 12 21.5c6.9 0 9.2-4.8 9.2-7.3 0-.5-.05-.9-.12-1.3H12Z" />
    </svg>
  );
}

function GithubMark() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4" aria-hidden="true" fill="currentColor">
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.71 1.26 3.37.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.42-2.7 5.39-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
    </svg>
  );
}

function OAuthButtons({ next = '#/accueil' }: { next?: string }) {
  const providers = useAuth((s) => s.config?.providers ?? []);
  const [pending, setPending] = useState<string | null>(null);
  if (providers.length === 0) return null;
  const go = (provider: string) => {
    setPending(provider);
    window.location.assign(`/api/auth/oauth/${provider}/start?next=${encodeURIComponent(next)}`);
  };
  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-3 text-[11px] font-tech uppercase tracking-widest text-slate-500" aria-hidden="true">
        <span className="h-px flex-1 bg-white/10" /> ou <span className="h-px flex-1 bg-white/10" />
      </div>
      {providers.map((p) => (
        <button
          key={p}
          type="button"
          onClick={() => go(p)}
          disabled={pending !== null}
          className="w-full min-h-[44px] inline-flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-xl border border-white/15 bg-slate-950/70 text-sm font-tech font-bold uppercase tracking-wider text-slate-200 hover:border-cyan-400/60 hover:shadow-[0_0_18px_rgba(0,229,255,0.25)] active:scale-[0.99] transition-all disabled:opacity-60"
        >
          {pending === p ? <LoaderCircle className="w-4 h-4 animate-spin" aria-hidden="true" /> : p === 'google' ? <GoogleMark /> : <GithubMark />}
          Se connecter avec {p === 'google' ? 'Google' : 'GitHub'}
        </button>
      ))}
    </div>
  );
}

function DevMailNotice() {
  const devMailbox = useAuth((s) => s.config?.devMailbox ?? false);
  if (!devMailbox) return null;
  return (
    <Notice kind="info">
      <span className="font-bold">Mode développement :</span> aucun e-mail n’est envoyé sur Internet. Le message a été déposé dans la boîte locale du serveur.{' '}
      <a className={LINK} href="#/boite-mail-dev">
        Ouvrir la boîte de développement
      </a>
    </Notice>
  );
}

function ResendForm({ initialEmail = '' }: { initialEmail?: string }) {
  const [email, setEmail] = useState(initialEmail);
  const [state, setState] = useState<'idle' | 'loading' | 'done'>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setState('loading');
    setError(null);
    try {
      setMessage((await api.resendVerificationFor(email)).message);
      setState('done');
    } catch (err) {
      setError(errorText(err));
      setState('idle');
    }
  };
  if (state === 'done' && message)
    return (
      <div className="space-y-3">
        <Notice kind="info">{message}</Notice>
        <DevMailNotice />
      </div>
    );
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3 rounded-xl border border-cyan-400/25 bg-cyan-500/5 p-3.5" noValidate>
      <Field label="Adresse e-mail à vérifier" type="email" value={email} onChange={setEmail} autoComplete="email" />
      {error && <Notice kind="error">{error}</Notice>}
      <button type="submit" disabled={state === 'loading'} className="w-full inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl border border-cyan-400/50 text-sm font-tech font-bold uppercase tracking-wider text-cyan-200 hover:shadow-[0_0_18px_rgba(0,229,255,0.25)] disabled:opacity-60">
        {state === 'loading' ? <LoaderCircle className="w-4 h-4 animate-spin" aria-hidden="true" /> : <RotateCcw className="w-4 h-4" aria-hidden="true" />}
        Renvoyer le lien de vérification
      </button>
    </form>
  );
}

function useStage() {
  const [phase, setPhase] = useState<StagePhase>('idle');
  const [errorKey, setErrorKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const fail = (e: unknown) => {
    setError(errorText(e));
    setPhase('error');
    setErrorKey((k) => k + 1);
  };
  return { phase, setPhase, errorKey, error, setError, fail };
}

function grantAccess(stage: ReturnType<typeof useStage>, user: AuthUser, next: string) {
  const fast = isMotionReduced();
  stage.setPhase('success');
  window.setTimeout(() => stage.setPhase('closing'), fast ? 0 : 420);
  window.setTimeout(() => {
    window.location.hash = next;
    useAuth.getState().setUser(user);
  }, fast ? 60 : 860);
}

function LoginScreen({ next }: { next: string }) {
  const stage = useStage();
  const emailEnabled = useAuth((s) => s.config?.email ?? false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [unverified, setUnverified] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    stage.setPhase('loading');
    stage.setError(null);
    setUnverified(false);
    try {
      grantAccess(stage, await api.login(email, password), next);
    } catch (err) {
      setUnverified(err instanceof ApiError && err.code === 'EMAIL_NOT_VERIFIED');
      stage.fail(err);
    }
  };
  return (
    <AuthStage
      phase={stage.phase}
      errorKey={stage.errorKey}
      replayKey="connexion"
      eyebrow="Accès au QG documentaire"
      title="Connexion"
      footer={
        <p>
          Pas encore de compte ? <a className={LINK} href="#/inscription">Créer un compte</a>
        </p>
      }
    >
      <form onSubmit={(e) => void submit(e)} className="space-y-4" noValidate>
        <Field label="Adresse e-mail" type="email" value={email} onChange={setEmail} autoComplete="username" invalid={stage.phase === 'error'} />
        <PasswordField label="Mot de passe" value={password} onChange={setPassword} autoComplete="current-password" />
        <div className="text-xs">
          {emailEnabled ? (
            <a className={LINK} href="#/mot-de-passe-oublie">
              Mot de passe oublié ?
            </a>
          ) : (
            <span className="text-slate-500">Réinitialisation par e-mail indisponible : aucun service d’e-mail n’est configuré sur ce serveur.</span>
          )}
        </div>
        <div aria-live="assertive">{stage.error && <Notice kind="error">{stage.error}</Notice>}</div>
        <button type="submit" className={PRIMARY} style={PRIMARY_STYLE} disabled={stage.phase === 'loading' || stage.phase === 'success' || stage.phase === 'closing'}>
          {stage.phase === 'loading' ? <LoaderCircle className="w-4 h-4 animate-spin" aria-hidden="true" /> : <LogIn className="w-4 h-4" aria-hidden="true" />}
          {stage.phase === 'loading' ? 'Vérification…' : 'Se connecter'}
        </button>
        <OAuthButtons next={next} />
      </form>
      {unverified && (
        <div className="mt-4">
          <ResendForm key={email} initialEmail={email} />
        </div>
      )}
    </AuthStage>
  );
}

function RegisterScreen() {
  const stage = useStage();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const meterId = useId();
  const strength = passwordStrength(password, email);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!strength.acceptable) {
      stage.fail(new Error('Le mot de passe ne respecte pas encore tous les critères.'));
      return;
    }
    stage.setPhase('loading');
    stage.setError(null);
    try {
      const res = await api.register(email, password, name);
      if (res.status === 'signed_in') grantAccess(stage, res.user, '#/accueil');
      else {
        setSent(res.message);
        stage.setPhase('success');
      }
    } catch (err) {
      stage.fail(err);
    }
  };
  return (
    <AuthStage
      phase={stage.phase}
      errorKey={stage.errorKey}
      replayKey="inscription"
      eyebrow="Nouveau compte DocuHero"
      title="Inscription"
      granted={sent ? 'Compte créé' : 'Accès autorisé'}
      footer={
        <p>
          Déjà inscrit ? <a className={LINK} href="#/connexion">Se connecter</a>
        </p>
      }
    >
      {sent ? (
        <div className="space-y-3">
          <Notice kind="success">{sent}</Notice>
          <p className="text-sm text-slate-300">La connexion reste bloquée tant que le lien de vérification n’a pas été ouvert.</p>
          <DevMailNotice />
        </div>
      ) : (
        <form onSubmit={(e) => void submit(e)} className="space-y-4" noValidate>
          <Field label="Nom affiché" value={name} onChange={setName} autoComplete="name" required={false} />
          <Field label="Adresse e-mail" type="email" value={email} onChange={setEmail} autoComplete="email" />
          <PasswordField label="Mot de passe" value={password} onChange={setPassword} autoComplete="new-password" describedBy={meterId} />
          <StrengthMeter password={password} email={email} id={meterId} />
          <div aria-live="assertive">{stage.error && <Notice kind="error">{stage.error}</Notice>}</div>
          <button type="submit" className={PRIMARY} style={PRIMARY_STYLE} disabled={stage.phase === 'loading'}>
            {stage.phase === 'loading' ? <LoaderCircle className="w-4 h-4 animate-spin" aria-hidden="true" /> : <UserPlus className="w-4 h-4" aria-hidden="true" />}
            Créer mon compte
          </button>
          <OAuthButtons />
        </form>
      )}
    </AuthStage>
  );
}

function ForgotScreen() {
  const stage = useStage();
  const emailEnabled = useAuth((s) => s.config?.email ?? false);
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    stage.setPhase('loading');
    try {
      const res = await api.forgotPassword(email);
      stage.setPhase('closing');
      window.setTimeout(() => {
        setSent(res.message);
        stage.setPhase('idle');
      }, isMotionReduced() ? 0 : 520);
    } catch (err) {
      stage.fail(err);
    }
  };
  return (
    <AuthStage phase={stage.phase} errorKey={stage.errorKey} replayKey={sent ? 'envoye' : 'oubli'} eyebrow="Récupération d’accès" title="Mot de passe oublié" footer={<a className={LINK} href="#/connexion">Retour à la connexion</a>}>
      {!emailEnabled ? (
        <Notice kind="error">Fonction inactive : aucun service d’e-mail n’est configuré sur ce serveur. Contactez l’administrateur pour réinitialiser votre mot de passe.</Notice>
      ) : sent ? (
        <div className="space-y-3">
          <Notice kind="info">{sent}</Notice>
          <DevMailNotice />
        </div>
      ) : (
        <form onSubmit={(e) => void submit(e)} className="space-y-4" noValidate>
          <Field label="Adresse e-mail du compte" type="email" value={email} onChange={setEmail} autoComplete="email" />
          <div aria-live="assertive">{stage.error && <Notice kind="error">{stage.error}</Notice>}</div>
          <button type="submit" className={PRIMARY} style={PRIMARY_STYLE} disabled={stage.phase === 'loading'}>
            {stage.phase === 'loading' ? <LoaderCircle className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Mail className="w-4 h-4" aria-hidden="true" />}
            Envoyer le lien
          </button>
        </form>
      )}
    </AuthStage>
  );
}

function ResetScreen({ token }: { token: string }) {
  const stage = useStage();
  const [password, setPassword] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const meterId = useId();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!passwordStrength(password).acceptable) {
      stage.fail(new Error('Le mot de passe ne respecte pas encore tous les critères.'));
      return;
    }
    stage.setPhase('loading');
    try {
      const res = await api.resetPassword(token, password);
      setDone(res.message);
      stage.setPhase('success');
    } catch (err) {
      stage.fail(err);
    }
  };
  return (
    <AuthStage phase={stage.phase} errorKey={stage.errorKey} replayKey="reinitialisation" eyebrow="Récupération d’accès" title="Nouveau mot de passe" granted="Mot de passe modifié" footer={<a className={LINK} href="#/connexion">Retour à la connexion</a>}>
      {!token ? (
        <Notice kind="error">Lien de réinitialisation incomplet : ouvrez le lien reçu par e-mail.</Notice>
      ) : done ? (
        <div className="space-y-4">
          <Notice kind="success">{done}</Notice>
          <a href="#/connexion" className={PRIMARY} style={PRIMARY_STYLE}>
            <LogIn className="w-4 h-4" aria-hidden="true" /> Se connecter
          </a>
        </div>
      ) : (
        <form onSubmit={(e) => void submit(e)} className="space-y-4" noValidate>
          <PasswordField label="Nouveau mot de passe" value={password} onChange={setPassword} autoComplete="new-password" describedBy={meterId} />
          <StrengthMeter password={password} email="" id={meterId} />
          <div aria-live="assertive">{stage.error && <Notice kind="error">{stage.error}</Notice>}</div>
          <button type="submit" className={PRIMARY} style={PRIMARY_STYLE} disabled={stage.phase === 'loading'}>
            Enregistrer le mot de passe
          </button>
        </form>
      )}
    </AuthStage>
  );
}

function VerifyScreen({ token }: { token: string }) {
  const stage = useStage();
  const status = useAuth((s) => s.status);
  const [resent, setResent] = useState<string | null>(null);
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !token) return;
    started.current = true;
    stage.setPhase('loading');
    api
      .verifyEmail(token)
      .then((user) => {
        stage.setPhase('success');
        if (useAuth.getState().status === 'authenticated') useAuth.getState().setUser(user);
      })
      .catch((err: unknown) => stage.fail(err));
  }, [token]);
  const resend = async () => {
    try {
      setResent((await api.resendVerification()).message);
    } catch (err) {
      stage.fail(err);
    }
  };
  return (
    <AuthStage phase={stage.phase} errorKey={stage.errorKey} replayKey="verification" eyebrow="Vérification" title="Adresse e-mail" crystal={stage.phase === 'loading' ? 'waiting' : 'idle'} granted="E-mail vérifié" footer={<a className={LINK} href={status === 'authenticated' ? '#/accueil' : '#/connexion'}>Continuer</a>}>
      <div aria-live="polite" className="space-y-4">
        {!token && <Notice kind="error">Lien de vérification incomplet : ouvrez le lien reçu par e-mail.</Notice>}
        {stage.phase === 'loading' && (
          <p className="flex items-center gap-2 text-sm text-slate-300">
            <LoaderCircle className="w-4 h-4 animate-spin text-cyan-300" aria-hidden="true" /> Vérification du lien en cours…
          </p>
        )}
        {stage.phase === 'success' && <Notice kind="success">Votre adresse e-mail est vérifiée.</Notice>}
        {stage.error && (
          <>
            <Notice kind="error">{stage.error}</Notice>
            {status === 'authenticated' ? (
              <button type="button" onClick={() => void resend()} className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl border border-cyan-400/50 text-sm font-tech font-bold uppercase text-cyan-200">
                <RotateCcw className="w-4 h-4" aria-hidden="true" /> Renvoyer un lien
              </button>
            ) : (
              <ResendForm />
            )}
          </>
        )}
        {resent && <Notice kind="info">{resent}</Notice>}
      </div>
    </AuthStage>
  );
}

function OAuthReturnScreen({ params }: { params: URLSearchParams }) {
  const stage = useStage();
  const ok = params.get('statut') === 'ok';
  const next = safeInternalHash(params.get('suite'));
  const [step, setStep] = useState<'session' | 'done' | 'failed'>(ok ? 'session' : 'failed');
  const started = useRef(false);
  useEffect(() => {
    if (!ok || started.current) return;
    started.current = true;
    api
      .me()
      .then((user) => {
        setStep('done');
        grantAccess(stage, user, next);
      })
      .catch((err: unknown) => {
        setStep('failed');
        stage.fail(err instanceof ApiError && err.status === 401 ? new Error('La session n’a pas pu être ouverte. Réessayez la connexion.') : err);
      });
  }, [ok]);
  return (
    <AuthStage phase={stage.phase} errorKey={stage.errorKey} replayKey="oauth" aside="orbit" eyebrow="Connexion externe" title="Retour du fournisseur" crystal="scanning" footer={<a className={LINK} href="#/connexion">Retour à la connexion</a>}>
      <ol className="space-y-2 text-sm" aria-live="polite">
        <li className="flex items-center gap-2">
          {ok ? <CircleCheck className="w-4 h-4 text-emerald-300" aria-hidden="true" /> : <CircleX className="w-4 h-4 text-amber-300" aria-hidden="true" />}
          {ok ? 'Réponse du fournisseur vérifiée par le serveur' : 'Réponse du fournisseur refusée par le serveur'}
        </li>
        {ok && (
          <li className="flex items-center gap-2">
            {step === 'session' ? <LoaderCircle className="w-4 h-4 animate-spin text-cyan-300" aria-hidden="true" /> : step === 'done' ? <CircleCheck className="w-4 h-4 text-emerald-300" aria-hidden="true" /> : <CircleX className="w-4 h-4 text-amber-300" aria-hidden="true" />}
            {step === 'session' ? 'Ouverture de la session…' : step === 'done' ? 'Session ouverte' : 'Session non ouverte'}
          </li>
        )}
      </ol>
      {!ok && <div className="mt-4"><Notice kind="error">{params.get('message') ?? 'La connexion a échoué.'}</Notice></div>}
      {stage.error && ok && <div className="mt-4"><Notice kind="error">{stage.error}</Notice></div>}
      {step === 'failed' && (
        <a href="#/connexion" className={`${PRIMARY} mt-5`} style={PRIMARY_STYLE}>
          <RotateCcw className="w-4 h-4" aria-hidden="true" /> Réessayer
        </a>
      )}
    </AuthStage>
  );
}

function DevMailboxScreen() {
  const [messages, setMessages] = useState<OutboxMessage[] | null>(null);
  const [directory, setDirectory] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = () => {
    setLoading(true);
    api
      .devOutbox()
      .then((box) => {
        setMessages(box.messages);
        setDirectory(box.directory);
        setError(null);
      })
      .catch((err: unknown) => setError(err instanceof ApiError && err.status === 404 ? 'Boîte de développement indisponible : ce serveur envoie de vrais e-mails (SMTP), l’envoi est désactivé, ou la page n’est pas ouverte depuis la machine du serveur.' : errorText(err)))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);
  const local = (link: string) => {
    try {
      const url = new URL(link);
      return url.origin === window.location.origin ? url.hash : link;
    } catch {
      return link;
    }
  };
  return (
    <AuthStage phase="idle" errorKey={0} replayKey="boite-mail-dev" eyebrow="Mode développement" title="Boîte e-mail locale" crystal="idle" footer={<a className={LINK} href="#/connexion">Retour à la connexion</a>}>
      <div className="space-y-4">
        <Notice kind="info">
          Aucun de ces messages n’a été envoyé sur Internet : le serveur les dépose dans <code className="font-mono text-xs break-all">{directory || 'data/outbox'}</code>. Configurez <code className="font-mono text-xs">SMTP_URL</code> pour un envoi réel.
        </Notice>
        <button type="button" onClick={load} disabled={loading} className="inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl border border-white/15 text-sm font-tech font-bold uppercase tracking-wider text-slate-200 hover:border-cyan-400/60 disabled:opacity-60">
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" /> Actualiser
        </button>
        {error && <Notice kind="error">{error}</Notice>}
        {messages && messages.length === 0 && <p className="text-sm text-slate-400">Aucun message pour l’instant.</p>}
        <ul className="space-y-3 max-h-[52vh] overflow-y-auto pr-1" aria-label="Messages déposés">
          {messages?.map((m) => (
            <li key={m.id} className="rounded-xl border border-white/10 bg-[#070C16] p-3.5">
              <div className="flex items-start gap-2">
                <Inbox className="w-4 h-4 mt-0.5 text-cyan-300 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-sm font-bold text-white break-words">{m.subject}</p>
                  <p className="text-xs text-slate-400">
                    À {m.to} · {new Date(m.createdAt).toLocaleString('fr-FR')}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {m.links.map((link) => (
                  <a key={link} href={local(link)} className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-lg text-xs font-tech font-bold uppercase tracking-wider text-[#050911]" style={PRIMARY_STYLE}>
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    {link.includes('/verification') ? 'Ouvrir le lien de vérification' : link.includes('/reinitialisation') ? 'Ouvrir le lien de réinitialisation' : 'Ouvrir le lien'}
                  </a>
                ))}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </AuthStage>
  );
}

export function AuthScreens({ route, hash }: { route: AuthRoute; hash: string }) {
  const params = hashParams(hash);
  if (route === 'inscription') return <RegisterScreen />;
  if (route === 'mot-de-passe-oublie') return <ForgotScreen />;
  if (route === 'reinitialisation') return <ResetScreen token={params.get('token') ?? ''} />;
  if (route === 'verification') return <VerifyScreen token={params.get('token') ?? ''} />;
  if (route === 'oauth') return <OAuthReturnScreen params={params} />;
  if (route === 'boite-mail-dev') return <DevMailboxScreen />;
  return <LoginScreen next={safeInternalHash(params.get('suite'))} />;
}
