// Account settings: name, password, theme.
import { useId, useState, type FormEvent } from 'react';
import type { User } from '@facet/shared';
import { api, ApiRequestError } from '../app/api';
import { useAuth } from '../app/auth';
import ConnectClaude from './ConnectClaude';
import { IconMoon, IconSun } from './icons';
import { useTheme } from './theme';
import { errorMessage, useToast } from './toast';
import { validatePassword } from './utils';
import { Avatar, ViewHeader } from './views';

export default function SettingsView() {
  const { user, refresh } = useAuth();
  const toast = useToast();
  const [theme, applyTheme] = useTheme();

  const [name, setName] = useState(user?.name ?? '');
  const [nameError, setNameError] = useState<string | null>(null);
  const [savingName, setSavingName] = useState(false);

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [pwErrors, setPwErrors] = useState<{ current?: string; next?: string; confirm?: string; form?: string }>({});
  const [savingPw, setSavingPw] = useState(false);

  const ids = { name: useId(), cur: useId(), next: useId(), conf: useId(), nameErr: useId(), curErr: useId(), nextErr: useId(), confErr: useId() };

  async function saveName(e: FormEvent) {
    e.preventDefault();
    const v = name.trim();
    if (!v) return setNameError('Enter your name.');
    setSavingName(true);
    setNameError(null);
    try {
      await api.patch<{ user: User }>('/auth/me', { name: v });
      await refresh();
      toast.show('Name saved');
    } catch (err) {
      setNameError(errorMessage(err));
    } finally {
      setSavingName(false);
    }
  }

  async function savePassword(e: FormEvent) {
    e.preventDefault();
    const errs: typeof pwErrors = {};
    if (!current) errs.current = 'Enter your current password.';
    const nv = validatePassword(next);
    if (nv) errs.next = nv;
    if (!errs.next && confirm !== next) errs.confirm = 'Passwords don’t match.';
    setPwErrors(errs);
    if (Object.keys(errs).length) return;
    setSavingPw(true);
    try {
      await api.patch('/auth/me', { currentPassword: current, newPassword: next });
      setCurrent('');
      setNext('');
      setConfirm('');
      toast.show('Password changed');
    } catch (err) {
      if (err instanceof ApiRequestError && (err.code === 'invalid_password' || err.status === 401 || /current/i.test(err.message))) {
        setPwErrors({ current: 'That’s not your current password.' });
      } else setPwErrors({ form: errorMessage(err) });
    } finally {
      setSavingPw(false);
    }
  }

  if (!user) return null;

  return (
    <>
      <ViewHeader title="Settings" />
      <div className="dash-content dash-settings">
        <section className="dash-card" aria-labelledby="set-profile">
          <div className="dash-card__head">
            <h2 id="set-profile" className="dash-card__title">
              Profile
            </h2>
            <p className="dash-card__desc">Your name is shown on comments, cursors and team member lists.</p>
          </div>
          <div className="dash-profile">
            <Avatar name={user.name} color={user.avatarColor} size={48} />
            <div>
              <div className="dash-profile__name">{user.name}</div>
              <div className="dash-profile__email">{user.email}</div>
            </div>
          </div>
          <form onSubmit={saveName} noValidate className="dash-form">
            <div className="dash-field">
              <label className="dash-field__label" htmlFor={ids.name}>
                Name
              </label>
              <input
                id={ids.name}
                className="dash-input"
                value={name}
                maxLength={80}
                autoComplete="name"
                aria-invalid={nameError ? true : undefined}
                aria-describedby={nameError ? ids.nameErr : undefined}
                onChange={(e) => setName(e.target.value)}
              />
              {nameError && (
                <p id={ids.nameErr} className="dash-field__error" role="alert">
                  {nameError}
                </p>
              )}
            </div>
            <div className="dash-form__actions">
              <button type="submit" className="dash-btn dash-btn--primary" disabled={savingName || name.trim() === user.name}>
                {savingName ? 'Saving…' : 'Save name'}
              </button>
            </div>
          </form>
        </section>

        <section className="dash-card" aria-labelledby="set-password">
          <div className="dash-card__head">
            <h2 id="set-password" className="dash-card__title">
              Password
            </h2>
            <p className="dash-card__desc">Use at least 8 characters.</p>
          </div>
          <form onSubmit={savePassword} noValidate className="dash-form">
            {/* hidden username helps password managers associate the change */}
            <input type="text" autoComplete="username" value={user.email} readOnly hidden />
            {(
              [
                ['cur', 'Current password', current, setCurrent, 'current-password', pwErrors.current, ids.curErr],
                ['next', 'New password', next, setNext, 'new-password', pwErrors.next, ids.nextErr],
                ['conf', 'Confirm new password', confirm, setConfirm, 'new-password', pwErrors.confirm, ids.confErr],
              ] as const
            ).map(([k, label, value, set, ac, err, errId]) => (
              <div className="dash-field" key={k}>
                <label className="dash-field__label" htmlFor={ids[k]}>
                  {label}
                </label>
                <input
                  id={ids[k]}
                  className="dash-input"
                  type="password"
                  autoComplete={ac}
                  value={value}
                  aria-invalid={err ? true : undefined}
                  aria-describedby={err ? errId : undefined}
                  onChange={(e) => set(e.target.value)}
                />
                {err && (
                  <p id={errId} className="dash-field__error" role="alert">
                    {err}
                  </p>
                )}
              </div>
            ))}
            {pwErrors.form && (
              <p className="dash-field__error" role="alert">
                {pwErrors.form}
              </p>
            )}
            <div className="dash-form__actions">
              <button type="submit" className="dash-btn dash-btn--primary" disabled={savingPw}>
                {savingPw ? 'Changing…' : 'Change password'}
              </button>
            </div>
          </form>
        </section>

        <ConnectClaude />

        <section className="dash-card" aria-labelledby="set-theme">
          <div className="dash-card__head">
            <h2 id="set-theme" className="dash-card__title">
              Appearance
            </h2>
            <p className="dash-card__desc">Applies to the dashboard and editor on this device.</p>
          </div>
          <div className="dash-themes" role="radiogroup" aria-labelledby="set-theme">
            {(['light', 'dark'] as const).map((t) => (
              <label key={t} className={`dash-theme dash-theme--${t}${theme === t ? ' is-on' : ''}`}>
                <input type="radio" name="theme" value={t} checked={theme === t} onChange={() => applyTheme(t)} />
                <span className="dash-theme__preview" aria-hidden="true">
                  <span className="dash-theme__bar" />
                  <span className="dash-theme__side" />
                  <span className="dash-theme__tile" />
                  <span className="dash-theme__tile" />
                </span>
                <span className="dash-theme__label">
                  {t === 'light' ? <IconSun size={14} /> : <IconMoon size={14} />}
                  {t === 'light' ? 'Light' : 'Dark'}
                </span>
              </label>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}
