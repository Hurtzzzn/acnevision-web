import { useEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Check, Circle, Eye, EyeOff, Loader2, Lock, Mail, User, type LucideIcon } from 'lucide-react';
import { ApiRequestError, COPY } from '@acnevision/shared';
import { useAuth } from '../store/auth';
import { recoverySignals, USE_MOCK } from '../lib/runtime';
import { resolveRecovery, type InvalidReason } from '../lib/recovery';
import { authPath, DEFAULT_AFTER_LOGIN, safeRedirect } from '../lib/redirect';
import {
  NAME_MAX_LENGTH, PASSWORD_MIN_LENGTH, validateConfirmPassword, validateEmail, validateLoginPassword, validateName, validateNewPassword,
} from '../lib/authForm';
import { ErrorBox, Spinner } from '../components/ui';
import { Crescent } from '../components/home/Crescent';

type Mode = 'login' | 'register';
type FieldName = 'name' | 'email' | 'password';
type FieldErrors = Partial<Record<FieldName, string>>;

const c = COPY.auth;

/** A requested destination wins for everyone; otherwise admins land on /admin and users on the default page. */
function destinationFor(role: string | undefined, redirectTo: string | null): string {
  return redirectTo ?? (role === 'admin' ? '/admin' : DEFAULT_AFTER_LOGIN);
}

function useRedirectTo(): string | null {
  const [params] = useSearchParams();
  return safeRedirect(params.get('redirectTo'));
}

function AuthCard({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[30rem] py-2 md:py-8">
      <div className="card space-y-6 p-6 md:p-8">{children}</div>
    </div>
  );
}

/** Desktop: calm brand panel on the left, form card on the right. Mobile: the form only. */
function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto grid w-full max-w-5xl items-stretch gap-6 py-2 md:py-8 lg:grid-cols-[1fr_30rem]">
      <aside className="relative hidden overflow-hidden rounded-card bg-tint p-10 lg:flex lg:flex-col lg:justify-center">
        <Crescent className="pointer-events-none absolute -bottom-24 -right-24 h-80 w-80 opacity-25" />
        <div className="relative space-y-6">
          <h2>{c.panel.title}</h2>
          <ul className="space-y-4">
            {c.panel.items.map((item) => (
              <li key={item} className="flex gap-3 text-ink-700">
                <Check className="mt-1 h-4 w-4 shrink-0 text-primary-600" aria-hidden />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      </aside>
      <div className="card mx-auto w-full max-w-[30rem] space-y-6 p-6 md:p-8 lg:max-w-none">{children}</div>
    </div>
  );
}

interface FieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  error?: string;
  hint?: ReactNode;
  icon: LucideIcon;
  inputMode?: 'email' | 'text';
  inputRef: RefObject<HTMLInputElement>;
  type?: string;
  autoComplete?: string;
  placeholder?: string;
  maxLength?: number;
  /** Right side of the label row, e.g. a "forgot password" link. */
  labelAside?: ReactNode;
  /** Inside the input, right edge, e.g. the show/hide button. */
  trailing?: ReactNode;
}

/** Label tied to its input; the message line is always mounted so screen readers announce changes (aria-live). */
function Field({
  id, label, value, onChange, onBlur, error, hint, icon: Icon, inputRef, type = 'text', inputMode, autoComplete, placeholder, maxLength, labelAside, trailing,
}: FieldProps) {
  const msgId = `${id}-msg`;
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between gap-3">
        <label htmlFor={id} className="text-label-md text-ink-900">{label}</label>
        {labelAside}
      </div>
      <div className="relative">
        <Icon className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-ink-500" aria-hidden />
        <input
          ref={inputRef}
          id={id}
          type={type}
          inputMode={inputMode}
          autoCapitalize={type === 'email' ? 'none' : undefined}
          spellCheck={type === 'email' ? false : undefined}
          value={value}
          autoComplete={autoComplete}
          placeholder={placeholder}
          maxLength={maxLength}
          onChange={(e) => onChange(e.target.value)}
          onBlur={onBlur}
          aria-invalid={error ? true : undefined}
          aria-describedby={msgId}
          className={`input py-3 pl-11 text-base ${trailing ? 'pr-12' : 'pr-3'} ${error ? 'border-danger' : ''}`}
        />
        {trailing}
      </div>
      <p id={msgId} aria-live="polite" className={`mt-1.5 min-h-[1.125rem] text-body-sm ${error ? 'text-danger' : 'text-ink-500'}`}>
        {error ?? hint}
      </p>
    </div>
  );
}

const SAMPLE_ACCOUNTS = {
  user: { email: 'demo@acnevision.test', password: 'demo12345' },
  admin: { email: 'admin@acnevision.test', password: 'admin12345' },
} as const;

/** Dev only: import.meta.env.DEV is false in production builds, so the sample credentials never ship. */
function SampleAccounts({ onFill }: { onFill: (account: { email: string; password: string }) => void }) {
  if (!USE_MOCK || !import.meta.env.DEV) return null;
  const btn = 'rounded px-1 text-body-sm text-ink-500 underline-offset-2 transition-colors hover:text-primary-700 hover:underline';
  return (
    <p className="flex justify-center gap-4">
      <button type="button" className={btn} onClick={() => onFill(SAMPLE_ACCOUNTS.user)}>{c.sample.user}</button>
      <button type="button" className={btn} onClick={() => onFill(SAMPLE_ACCOUNTS.admin)}>{c.sample.admin}</button>
    </p>
  );
}

/** Live check for the new-password rule: neutral until met, then a calm blue tick. */
function PasswordRule({ met }: { met: boolean }) {
  const Icon = met ? Check : Circle;
  return (
    <span className={`inline-flex items-center gap-1.5 transition-colors duration-200 ${met ? 'text-primary-700' : 'text-ink-500'}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden />
      {c.fields.passwordRule}
    </span>
  );
}

function SubmitLabel({ busy, label, busyLabel }: { busy: boolean; label: string; busyLabel: string }) {
  return busy ? (
    <>
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
      {busyLabel}
    </>
  ) : (
    <>{label}</>
  );
}

function ModeTabs({ mode, redirectTo }: { mode: Mode; redirectTo: string | null }) {
  const tab = (target: Mode) => {
    const active = target === mode;
    return (
      <Link
        to={authPath(target === 'login' ? '/login' : '/register', redirectTo)}
        replace
        aria-current={active ? 'page' : undefined}
        className={`flex min-h-11 items-center justify-center rounded-[10px] px-4 text-center text-label-md transition-[color,background-color,box-shadow,transform] duration-200 motion-safe:active:scale-[0.97] ${
          active ? 'bg-white text-primary-700 shadow-card' : 'text-ink-600 hover:text-ink-900'
        }`}
      >
        {c[target].tab}
      </Link>
    );
  };
  return (
    <nav aria-label={c.tabsLabel} className="grid grid-cols-2 gap-1 rounded-btn bg-tint p-1">
      {tab('login')}
      {tab('register')}
    </nav>
  );
}

function AuthForm({ mode, redirectTo }: { mode: Mode; redirectTo: string | null }) {
  const { login, register } = useAuth();
  const navigate = useNavigate();
  const isRegister = mode === 'register';
  const copy = c[mode];

  const [values, setValues] = useState<Record<FieldName, string>>({ name: '', email: '', password: '' });
  const [errors, setErrors] = useState<FieldErrors>({});
  // A signed-in user whose account was deactivated lands here with the reason; it is shown once, then cleared from the store.
  const [formError, setFormError] = useState<string | null>(() => (isRegister ? null : useAuth.getState().notice));
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState<string | null>(null);

  const refs: Record<FieldName, RefObject<HTMLInputElement>> = {
    name: useRef<HTMLInputElement>(null),
    email: useRef<HTMLInputElement>(null),
    password: useRef<HTMLInputElement>(null),
  };
  const fields: FieldName[] = isRegister ? ['name', 'email', 'password'] : ['email', 'password'];
  const validators: Record<FieldName, (v: string) => string | null> = {
    name: validateName,
    email: validateEmail,
    password: isRegister ? validateNewPassword : validateLoginPassword,
  };

  const setError = (f: FieldName, message: string | null) =>
    setErrors((prev) => ({ ...prev, [f]: message ?? undefined }));

  function change(f: FieldName, value: string) {
    setValues((prev) => ({ ...prev, [f]: value }));
    setFormError(null);
    // Once a field showed an error, re-check while typing so the message disappears as soon as it is fixed.
    if (errors[f]) setError(f, validators[f](value));
  }

  // Do not scold untouched fields: only check on blur when there is something to check.
  function blur(f: FieldName) {
    if (values[f]) setError(f, validators[f](values[f]));
  }

  // Focus the first field on arrival (the form remounts per mode, so this also runs after switching tabs).
  useEffect(() => { refs[fields[0]].current?.focus(); }, []);
  useEffect(() => { useAuth.getState().clearNotice(); }, []);

  function fail(err: unknown) {
    if (!(err instanceof ApiRequestError)) {
      setFormError(c.errors.generic);
    } else if (!isRegister && (err.status === 401 || err.code === 'UNAUTHORIZED')) {
      // One message for "wrong password" and "unknown email", so the form never reveals who has an account.
      setFormError(c.errors.invalidCredentials);
      refs.password.current?.focus();
    } else if (!isRegister && err.status === 403) {
      // The password was right but the account is deactivated (the API answers 403 to a suspended account).
      setFormError(c.errors.accountSuspended);
    } else if (isRegister && /terdaftar|already|registered/i.test(err.message)) {
      setError('email', c.errors.emailTaken);
      refs.email.current?.focus();
    } else {
      setFormError(c.errors.generic);
    }
    setBusy(false);
  }

  function fillSample(account: { email: string; password: string }) {
    setValues((prev) => ({ ...prev, ...account }));
    setErrors({});
    setFormError(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setFormError(null);

    const next: FieldErrors = {};
    for (const f of fields) {
      const message = validators[f](values[f]);
      if (message) next[f] = message;
    }
    setErrors(next);
    const firstInvalid = fields.find((f) => next[f]);
    if (firstInvalid) {
      refs[firstInvalid].current?.focus();
      return;
    }

    setBusy(true);
    const email = values.email.trim();
    try {
      if (isRegister) {
        const me = await register(email, values.password, values.name.trim());
        if (me) navigate(destinationFor(me.role, redirectTo), { replace: true });
        else { setConfirmEmail(email); setBusy(false); }
      } else {
        const me = await login(email, values.password);
        navigate(destinationFor(me.role, redirectTo), { replace: true });
      }
    } catch (err) {
      fail(err);
    }
  }

  if (confirmEmail) {
    return (
      <AuthCard>
        <div className="space-y-2 text-center">
          <h1>{c.confirmTitle}</h1>
          <p>{c.confirmText} <b className="break-all text-ink-900">{confirmEmail}</b>.</p>
        </div>
        <Link to={authPath('/login', redirectTo)} className="btn-primary w-full py-3">{c.confirmAction}</Link>
      </AuthCard>
    );
  }

  const otherPath = authPath(isRegister ? '/login' : '/register', redirectTo);
  return (
    <AuthShell>
      <ModeTabs mode={mode} redirectTo={redirectTo} />

      <header className="space-y-2">
        <h1>{copy.title}</h1>
        <p>{copy.lead}</p>
      </header>

      <form onSubmit={submit} noValidate className="space-y-2">
        {isRegister && (
          <Field
            id="name" label={c.fields.name} icon={User} inputRef={refs.name} autoComplete="name"
            placeholder={c.fields.namePlaceholder} value={values.name} error={errors.name} maxLength={NAME_MAX_LENGTH}
            onChange={(v) => change('name', v)} onBlur={() => blur('name')}
          />
        )}
        <Field
          id="email" label={c.fields.email} icon={Mail} inputRef={refs.email} type="email" inputMode="email" autoComplete="email"
          placeholder={c.fields.emailPlaceholder} value={values.email} error={errors.email}
          onChange={(v) => change('email', v)} onBlur={() => blur('email')}
        />
        <Field
          id="password" label={c.fields.password} icon={Lock} inputRef={refs.password}
          type={showPassword ? 'text' : 'password'} autoComplete={isRegister ? 'new-password' : 'current-password'}
          placeholder={c.fields.passwordPlaceholder} value={values.password} error={errors.password}
          hint={isRegister ? <PasswordRule met={values.password.length >= PASSWORD_MIN_LENGTH} /> : undefined}
          onChange={(v) => change('password', v)} onBlur={() => blur('password')}
          labelAside={!isRegister && (
            <Link to="/forgot-password" className="-my-2 inline-flex min-h-11 items-center rounded text-label-sm text-primary-600 hover:text-primary-700 hover:underline">
              {c.fields.forgot}
            </Link>
          )}
          trailing={(
            <button
              type="button"
              onClick={() => setShowPassword((s) => !s)}
              aria-label={showPassword ? c.fields.hide : c.fields.show}
              className="absolute right-0.5 top-1/2 flex h-[42px] w-11 -translate-y-1/2 items-center justify-center rounded-control text-ink-500 transition-colors hover:bg-tint hover:text-ink-900"
            >
              {showPassword ? <EyeOff className="h-[18px] w-[18px]" aria-hidden /> : <Eye className="h-[18px] w-[18px]" aria-hidden />}
            </button>
          )}
        />

        {formError && <ErrorBox message={formError} />}

        <button type="submit" className="btn-primary w-full py-3 text-base" disabled={busy} aria-busy={busy}>
          <SubmitLabel busy={busy} label={copy.submit} busyLabel={copy.submitting} />
        </button>
      </form>

      <p className="text-center">
        {copy.switchPrompt}{' '}
        <Link to={otherPath} replace className="font-semibold text-primary-600 hover:text-primary-700 hover:underline">{copy.switchAction}</Link>
      </p>

      <div className="space-y-3 border-t border-border pt-5 text-center">
        <Link to="/scan" className="inline-flex min-h-11 items-center rounded px-2 text-label-md text-ink-600 transition-colors hover:text-primary-700 hover:underline">
          {c.skip}
        </Link>
        {!isRegister && <SampleAccounts onFill={fillSample} />}
      </div>
    </AuthShell>
  );
}

function AuthPage({ mode }: { mode: Mode }) {
  const { user } = useAuth();
  const redirectTo = useRedirectTo();
  // Already signed in: skip the form. A carried destination still wins over the default page.
  if (user) return <Navigate to={destinationFor(user.role, redirectTo)} replace />;
  return <AuthForm key={mode} mode={mode} redirectTo={redirectTo} />;
}

export function Login() { return <AuthPage mode="login" />; }
export function Register() { return <AuthPage mode="register" />; }

export function ForgotPassword() {
  const { resetPassword } = useAuth();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setFormError(null);
    const message = validateEmail(email);
    setError(message ?? undefined);
    if (message) { emailRef.current?.focus(); return; }
    setBusy(true);
    try { await resetPassword(email.trim()); setSent(true); }
    catch (err) { setFormError(err instanceof ApiRequestError && err.message ? err.message : c.errors.generic); }
    finally { setBusy(false); }
  }

  return (
    <AuthCard>
      <header className="space-y-2">
        <h1>{c.reset.title}</h1>
        {!sent && <p>{c.reset.lead}</p>}
      </header>

      {sent ? (
        <p role="status">{c.reset.sent}</p>
      ) : (
        <form onSubmit={submit} noValidate className="space-y-2">
          <Field
            id="email" label={c.fields.email} icon={Mail} inputRef={emailRef} type="email" autoComplete="email"
            placeholder={c.fields.emailPlaceholder} value={email} error={error}
            onChange={(v) => { setEmail(v); setFormError(null); if (error) setError(validateEmail(v) ?? undefined); }}
            onBlur={() => { if (email) setError(validateEmail(email) ?? undefined); }}
          />
          {formError && <ErrorBox message={formError} />}
          <button type="submit" className="btn-primary w-full py-3 text-base" disabled={busy} aria-busy={busy}>
            <SubmitLabel busy={busy} label={c.reset.submit} busyLabel={c.reset.submitting} />
          </button>
        </form>
      )}

      <p className="text-center">
        <Link to="/login" className="font-semibold text-primary-600 hover:text-primary-700 hover:underline">{c.reset.back}</Link>
      </p>
    </AuthCard>
  );
}

type RecoveryStatus = 'checking' | 'ready' | 'invalid';

/** The screen behind the e-mailed link. `status` comes from the page below; it is a prop so each state can be rendered on its own. */
export function NewPasswordScreen({ status, invalidReason = 'unknown', submitPassword }: {
  status: RecoveryStatus;
  /** Only read when `status` is 'invalid'. */
  invalidReason?: InvalidReason;
  submitPassword: (password: string) => Promise<void>;
}) {
  const nc = c.newPassword;
  const navigate = useNavigate();
  const [values, setValues] = useState({ password: '', confirm: '' });
  const [errors, setErrors] = useState<{ password?: string; confirm?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [expired, setExpired] = useState(false); // the session ran out while the form was open
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);

  useEffect(() => { if (status === 'ready') passwordRef.current?.focus(); }, [status]);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => navigate('/login', { replace: true }), 2500);
    return () => clearTimeout(timer);
  }, [done, navigate]);

  const checkPassword = (v: string) => validateNewPassword(v) ?? undefined;
  const checkConfirm = (password: string, v: string) => validateConfirmPassword(password, v) ?? undefined;

  function changePassword(v: string) {
    setValues((prev) => ({ ...prev, password: v }));
    setFormError(null);
    if (errors.password) setErrors((prev) => ({ ...prev, password: checkPassword(v) }));
    if (errors.confirm && values.confirm) setErrors((prev) => ({ ...prev, confirm: checkConfirm(v, values.confirm) }));
  }
  function changeConfirm(v: string) {
    setValues((prev) => ({ ...prev, confirm: v }));
    setFormError(null);
    if (errors.confirm) setErrors((prev) => ({ ...prev, confirm: checkConfirm(values.password, v) }));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setFormError(null);
    const next = { password: checkPassword(values.password), confirm: checkConfirm(values.password, values.confirm) };
    setErrors(next);
    if (next.password) { passwordRef.current?.focus(); return; }
    if (next.confirm) { confirmRef.current?.focus(); return; }
    setBusy(true);
    try {
      await submitPassword(values.password);
      setDone(true);
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === 'UNAUTHORIZED') setExpired(true);
      else if (err instanceof ApiRequestError && err.code === 'SAME_PASSWORD') setFormError(c.errors.passwordSame);
      else setFormError(c.errors.generic);
    } finally {
      setBusy(false);
    }
  }

  if (status === 'checking') {
    return <AuthCard><div className="py-6 text-center"><Spinner label={nc.checking} /></div></AuthCard>;
  }

  if (status === 'invalid' || expired) {
    // A session that ran out while the form was open is an expired link too.
    const isExpired = expired || invalidReason === 'expired';
    return (
      <AuthCard>
        <header className="space-y-2">
          <h1>{isExpired ? nc.expiredTitle : nc.invalidTitle}</h1>
          <p role="alert">{isExpired ? nc.expired : nc.invalid}</p>
        </header>
        <Link to="/forgot-password" className="btn-primary w-full py-3 text-base">{nc.resend}</Link>
        <p className="text-center">
          <Link to="/login" className="font-semibold text-primary-600 hover:text-primary-700 hover:underline">{c.reset.back}</Link>
        </p>
      </AuthCard>
    );
  }

  if (done) {
    return (
      <AuthCard>
        <header className="space-y-2">
          <h1>{nc.doneTitle}</h1>
          <p role="status">{nc.done}</p>
        </header>
        <Link to="/login" replace className="btn-primary w-full py-3 text-base">{nc.toLogin}</Link>
      </AuthCard>
    );
  }

  const toggle = (
    <button
      type="button"
      onClick={() => setShowPassword((s) => !s)}
      aria-label={showPassword ? c.fields.hide : c.fields.show}
      className="absolute right-0.5 top-1/2 flex h-[42px] w-11 -translate-y-1/2 items-center justify-center rounded-control text-ink-500 transition-colors hover:bg-tint hover:text-ink-900"
    >
      {showPassword ? <EyeOff className="h-[18px] w-[18px]" aria-hidden /> : <Eye className="h-[18px] w-[18px]" aria-hidden />}
    </button>
  );

  return (
    <AuthCard>
      <header className="space-y-2">
        <h1>{nc.title}</h1>
        <p>{nc.lead}</p>
      </header>

      <form onSubmit={submit} noValidate className="space-y-2">
        <Field
          id="new-password" label={nc.password} icon={Lock} inputRef={passwordRef}
          type={showPassword ? 'text' : 'password'} autoComplete="new-password"
          placeholder={c.fields.passwordPlaceholder} value={values.password} error={errors.password}
          hint={<PasswordRule met={values.password.length >= PASSWORD_MIN_LENGTH} />}
          onChange={changePassword}
          onBlur={() => { if (values.password) setErrors((prev) => ({ ...prev, password: checkPassword(values.password) })); }}
          trailing={toggle}
        />
        <Field
          id="confirm-password" label={nc.confirm} icon={Lock} inputRef={confirmRef}
          type={showPassword ? 'text' : 'password'} autoComplete="new-password"
          placeholder={nc.confirmPlaceholder} value={values.confirm} error={errors.confirm}
          onChange={changeConfirm}
          onBlur={() => { if (values.confirm) setErrors((prev) => ({ ...prev, confirm: checkConfirm(values.password, values.confirm) })); }}
        />

        {formError && <ErrorBox message={formError} />}

        <button type="submit" className="btn-primary w-full py-3 text-base" disabled={busy} aria-busy={busy}>
          <SubmitLabel busy={busy} label={nc.submit} busyLabel={nc.submitting} />
        </button>
      </form>
    </AuthCard>
  );
}

/** /reset-password: opened from the e-mailed link. Public, no login guard; the link itself is the credential. */
export function NewPassword() {
  const updatePassword = useAuth((s) => s.updatePassword);
  // Demo mode has no e-mail link, so the form is simply shown.
  const [status, setStatus] = useState<RecoveryStatus>(USE_MOCK ? 'ready' : 'checking');
  const [reason, setReason] = useState<InvalidReason>('unknown');

  useEffect(() => {
    if (USE_MOCK) return;
    if (!recoverySignals) { setStatus('invalid'); return; }
    let alive = true;
    resolveRecovery(recoverySignals).then((result) => {
      if (!alive) return;
      if (result.status === 'invalid') setReason(result.reason);
      setStatus(result.status);
    });
    return () => { alive = false; };
  }, []);

  return <NewPasswordScreen status={status} invalidReason={reason} submitPassword={updatePassword} />;
}
