import { useState, type FormEvent } from 'react';
import { Globe2, KeyRound, MessageSquare, Shield } from 'lucide-react';
import { t, type Locale } from '../i18n.js';
import type { AuthForm } from '../types.js';
import { DotBorderButton, Field, Notice } from './ui.js';

export function AuthScreen({ locale, onLocale, onSubmit, busy, error, voidIdAvailable, voidIdBusy, onVoidId }: {
  locale: Locale;
  onLocale: () => void;
  onSubmit: (form: AuthForm, signup: boolean) => Promise<void>;
  busy: boolean;
  error: string;
  voidIdAvailable: boolean;
  voidIdBusy: boolean;
  onVoidId: () => Promise<void>;
}) {
  const [signup, setSignup] = useState(false);
  const [username, setUsername] = useState('');
  const [nickname, setNickname] = useState('');
  const [password, setPassword] = useState('');
  const [sparkCallUsername, setSparkCallUsername] = useState('');

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void onSubmit({ username, nickname, password, sparkCallUsername }, signup);
  }

  return <div className="auth-shell">
    <header className="auth-top">
      <div className="brand-lockup"><span className="brand-mark" aria-hidden="true"><MessageSquare size={13} fill="currentColor" strokeWidth={1.8} /></span><span>SparkChat</span></div>
      <div className="auth-top-actions">
        <span className="server-badge">{t('onlyServer', locale)}</span>
        <button className="language-switch focus-ring" onClick={onLocale} aria-label={t('language', locale)}>
          <Globe2 size={16} aria-hidden="true" />{locale === 'zh-CN' ? 'English' : '简体中文'}
        </button>
      </div>
    </header>

    <main className="auth-main">
      <div className="auth-grid">
        <section className="auth-intro" aria-labelledby="auth-title">
          <p className="eyebrow">{t('onlyServer', locale)}</p>
          <h1 id="auth-title">{t(signup ? 'createAccount' : 'welcomeBack', locale)}</h1>
          <p className="auth-subtitle">{signup ? t('accountRules', locale) : t('signIn', locale)}</p>
          <div className="auth-policy"><Shield size={16} aria-hidden="true" /><p>{t('serverPrivacy', locale)}</p></div>
        </section>

        <section className="auth-card" aria-labelledby="auth-form-title">
          <h2 id="auth-form-title" className="visually-hidden">{t(signup ? 'signUp' : 'signIn', locale)}</h2>
          <form onSubmit={submit} className="auth-form">
            {error && <Notice>{error}</Notice>}
            {!signup && voidIdAvailable && <>
              <DotBorderButton className="voidid-button" type="button" onClick={() => void onVoidId()} disabled={busy || voidIdBusy}>
                <KeyRound size={16} aria-hidden="true" />
                {voidIdBusy ? t('voidIdConnecting', locale) : t('continueWithVoidId', locale)}
              </DotBorderButton>
              <div className="auth-divider" aria-hidden="true"><span>{t('orContinueWith', locale)}</span></div>
            </>}
            <Field
              label={t('id', locale)}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              minLength={3}
              maxLength={32}
              pattern="[A-Za-z0-9_]+"
              autoComplete="username"
              required
            />
            {signup && <Field
              label={t('nickname', locale)}
              value={nickname}
              onChange={(event) => setNickname(event.target.value)}
              maxLength={40}
              autoComplete="nickname"
              required
            />}
            <Field
              label={t('password', locale)}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              type="password"
              minLength={signup ? 12 : 1}
              maxLength={128}
              autoComplete={signup ? 'new-password' : 'current-password'}
              helpText={t('passwordHint', locale)}
              helpTextId="auth-password-hint"
              required
            />
            {signup && <Field
              label={t('sparkCallUsername', locale)}
              value={sparkCallUsername}
              onChange={(event) => setSparkCallUsername(event.target.value)}
              maxLength={64}
              helpText={t('sparkCallHint', locale)}
              helpTextId="auth-call-hint"
            />}
            <DotBorderButton type="submit" disabled={busy} className="auth-submit">
              {busy ? t('loading', locale) : t(signup ? 'signUp' : 'signIn', locale)}
            </DotBorderButton>
          </form>
          <p className="auth-switch-line">
            <span>{t(signup ? 'switchToSignIn' : 'switchToSignUp', locale)}</span>
            <button className="auth-switch focus-ring" onClick={() => { setSignup((value) => !value); setPassword(''); }}>
              {t(signup ? 'signIn' : 'signUp', locale)}
            </button>
          </p>
        </section>
      </div>
    </main>

    <footer className="site-footer">
      <span>{t('footer', locale)}</span>
      <span>{t('designBy', locale)}</span>
    </footer>
  </div>;
}