// Login and signup. Honours ?next= (same-origin paths only).
import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiRequestError } from '../app/api';
import { useAuth } from '../app/auth';
import { FacetLogo, IconEye, IconEyeOff } from '../app/icons';
import { applyStoredTheme } from './theme';
import { facetPattern, safeNext, validateEmail, validatePassword } from './utils';
import './dashboard.css';
import './AuthPage.css';

applyStoredTheme();

type Errors = { name?: string; email?: string; password?: string; form?: string };

function Mosaic() {
  const facets = useMemo(() => facetPattern('facet-auth', 7, 10, 700, 1000), []);
  return (
    <svg className="auth-mosaic" viewBox="0 0 700 1000" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {facets.map((f, i) => (
        <polygon key={i} points={f.points} style={{ fillOpacity: 0.03 + f.weight * 0.26 }} />
      ))}
    </svg>
  );
}

export default function AuthPage({ mode }: { mode: 'login' | 'signup' }) {
  const { user, loading, login, signup } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const next = safeNext(params.get('next'));
  const isSignup = mode === 'signup';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const ids = { name: useId(), email: useId(), pw: useId(), nameErr: useId(), emailErr: useId(), pwErr: useId(), pwHint: useId() };

  useEffect(() => {
    document.title = isSignup ? 'Create account – Facet' : 'Log in – Facet';
    setErrors({});
  }, [isSignup]);

  if (loading) return <div className="auth" aria-busy="true" />;
  if (user) return <Navigate to={next} replace />;

  const otherHref = `${isSignup ? '/login' : '/signup'}${params.get('next') ? `?next=${encodeURIComponent(next)}` : ''}`;

  async function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Errors = {};
    if (isSignup && !name.trim()) errs.name = 'Enter your name.';
    const ee = validateEmail(email);
    if (ee) errs.email = ee;
    const pe = isSignup ? validatePassword(password) : password ? null : 'Enter your password.';
    if (pe) errs.password = pe;
    setErrors(errs);
    if (Object.keys(errs).length) {
      const first = errs.name ? ids.name : errs.email ? ids.email : ids.pw;
      document.getElementById(first)?.focus();
      return;
    }
    setBusy(true);
    try {
      if (isSignup) await signup({ name: name.trim(), email: email.trim(), password });
      else await login({ email: email.trim(), password });
      navigate(next, { replace: true });
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiRequestError) {
        if (err.code === 'email_taken') {
          setErrors({ email: 'An account with this email already exists.' });
          document.getElementById(ids.email)?.focus();
          return;
        }
        if (err.code === 'invalid_credentials' || err.status === 401) {
          setErrors({ form: 'That email and password don’t match an account.' });
          return;
        }
        if (err.status === 429) {
          setErrors({ form: 'Too many attempts. Wait a minute, then try again.' });
          return;
        }
        setErrors({ form: err.message || 'Something went wrong. Try again.' });
        return;
      }
      setErrors({ form: 'Cannot reach the Facet server. Check your connection and try again.' });
    }
  }

  return (
    <div className="auth">
      <main className="auth-panel">
        <div className="auth-panel__inner">
          <Link to="/login" className="auth-brand" aria-label="Facet">
            <FacetLogo size={28} />
            <span>Facet</span>
          </Link>
          <h1 className="auth-title">{isSignup ? 'Create your account' : 'Log in'}</h1>
          <p className="auth-sub">
            {isSignup ? 'Your drafts, teams and files live on this Facet server.' : 'Welcome back. Pick up where you left off.'}
          </p>

          <form className="auth-form" onSubmit={submit} noValidate aria-describedby={errors.form ? 'auth-form-error' : undefined}>
            {errors.form && (
              <div id="auth-form-error" className="auth-alert" role="alert">
                {errors.form}
              </div>
            )}
            {isSignup && (
              <div className="auth-field">
                <label htmlFor={ids.name}>Name</label>
                <input
                  id={ids.name}
                  className="dash-input auth-input"
                  autoComplete="name"
                  value={name}
                  maxLength={80}
                  aria-invalid={errors.name ? true : undefined}
                  aria-describedby={errors.name ? ids.nameErr : undefined}
                  onChange={(e) => setName(e.target.value)}
                />
                {errors.name && (
                  <p id={ids.nameErr} className="dash-field__error">
                    {errors.name}
                  </p>
                )}
              </div>
            )}
            <div className="auth-field">
              <label htmlFor={ids.email}>Email</label>
              <input
                id={ids.email}
                className="dash-input auth-input"
                type="email"
                autoComplete="email"
                inputMode="email"
                value={email}
                aria-invalid={errors.email ? true : undefined}
                aria-describedby={errors.email ? ids.emailErr : undefined}
                onChange={(e) => setEmail(e.target.value)}
              />
              {errors.email && (
                <p id={ids.emailErr} className="dash-field__error">
                  {errors.email}{' '}
                  {/exists/.test(errors.email) && (
                    <Link to={`/login${params.get('next') ? `?next=${encodeURIComponent(next)}` : ''}`}>Log in instead</Link>
                  )}
                </p>
              )}
            </div>
            <div className="auth-field">
              <label htmlFor={ids.pw}>Password</label>
              <div className="auth-pw">
                <input
                  id={ids.pw}
                  className="dash-input auth-input"
                  type={showPw ? 'text' : 'password'}
                  autoComplete={isSignup ? 'new-password' : 'current-password'}
                  value={password}
                  aria-invalid={errors.password ? true : undefined}
                  aria-describedby={[errors.password ? ids.pwErr : '', isSignup ? ids.pwHint : ''].filter(Boolean).join(' ') || undefined}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="dash-iconbtn auth-pw__toggle"
                  aria-label={showPw ? 'Hide password' : 'Show password'}
                  aria-pressed={showPw}
                  onClick={() => setShowPw(!showPw)}
                >
                  {showPw ? <IconEyeOff /> : <IconEye />}
                </button>
              </div>
              {errors.password ? (
                <p id={ids.pwErr} className="dash-field__error">
                  {errors.password}
                </p>
              ) : (
                isSignup && (
                  <p id={ids.pwHint} className="auth-hint">
                    At least 8 characters.
                  </p>
                )
              )}
            </div>
            <button type="submit" className="dash-btn dash-btn--primary auth-submit" disabled={busy}>
              {busy ? (isSignup ? 'Creating account…' : 'Logging in…') : isSignup ? 'Create account' : 'Log in'}
            </button>
          </form>

          <p className="auth-switch">
            {isSignup ? 'Already have an account?' : 'New to Facet?'} <Link to={otherHref}>{isSignup ? 'Log in' : 'Create an account'}</Link>
          </p>
        </div>
      </main>
      <aside className="auth-art" aria-hidden="true">
        <Mosaic />
        <div className="auth-art__copy">
          <p className="auth-art__line">Design in the open.</p>
          <ul className="auth-art__facts">
            <li>Free and open source</li>
            <li>Live multiplayer editing</li>
            <li>Runs on your own server</li>
          </ul>
        </div>
      </aside>
    </div>
  );
}
