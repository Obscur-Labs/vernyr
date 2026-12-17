'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import '@/styles/le-fonts.css';
import '@/styles/le-ui.css';
import '@/styles/le-app.css';
import '@/styles/le-agent.css';
import { ApiError } from './api';
import { signIn } from './a';
import { UiHost, toast } from './ui';

/** Ink brand panel, white form: the screens before the login. */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="le-ui">
      <div className="auth">
        <div className="art">
          <div className="logo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="mark-full" src="/brand/vernyr-logo-white.svg" alt="Vernyr" width={97} height={72} />
            <span className="logo-sep" />
            Agent <b>Portal</b>
          </div>
          <div>
            <h1>Your students and applications, <b>in one place</b>.</h1>
            <p>Add your students, upload their documents, apply to universities and follow every step. Your counsellor is one message away.</p>
            <div className="flow">{['Student', 'Documents', 'Application', 'Offer', 'Visa', 'Enrolled', 'Commission'].map((s) => <span key={s}>{s}</span>)}</div>
          </div>
          <div />
        </div>
        <div className="box">{children}</div>
      </div>
      <UiHost />
    </div>
  );
}
/** the logo above the form on a phone, where the brand panel is hidden */
// eslint-disable-next-line @next/next/no-img-element
export const PhoneLogo = () => <img className="phone-only" src="/brand/vernyr-icon.svg" alt="Vernyr" width={72} height={72} />;
export const Notice = ({ error, ok }: { error?: string; ok?: string }) => (
  <>
    {error ? <div className="err-box" role="alert" style={{ marginBottom: 12 }}>{error}</div> : null}
    {ok ? <div className="ok-box" role="status" style={{ marginBottom: 12 }}>{ok}</div> : null}
  </>
);
export function PasswordField({ id, label, value, onChange, auto = 'new-password', error }: { id: string; label: React.ReactNode; value: string; onChange: (v: string) => void; auto?: string; error?: string }) {
  const [shown, setShown] = useState(false);
  return (
    <div className={`f c6${error ? ' err' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <div className="pw">
        <input id={id} type={shown ? 'text' : 'password'} autoComplete={auto} value={value} onChange={(e) => onChange(e.target.value)} />
        <button type="button" onClick={() => setShown((s) => !s)}>{shown ? 'Hide' : 'Show'}</button>
      </div>
      <div className="msg">{error ?? ''}</div>
    </div>
  );
}
export const msg = (e: unknown) => (e as ApiError)?.message || 'Something went wrong';
export const fieldErrors = (e: unknown) => (e instanceof ApiError ? e.data.errors : undefined) ?? {};
/** after a sign-in: keep the token, go where the visitor was heading */
export function useEnter() {
  const router = useRouter();
  return (d: { token: string }) => {
    signIn(d.token); toast('Welcome', 'ok');
    const a = sessionStorage.getItem('lea:after'); sessionStorage.removeItem('lea:after');
    router.replace(a && a.startsWith('/') && !/^\/(\/|login|invite|request|forgot|verify)/.test(a) ? a : '/dashboard');
  };
}
