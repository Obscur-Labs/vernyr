'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuthStore } from '@/stores/authStore';
import api from '@/lib/api';
import { AuthShell, Notice, PasswordField, apiMessage, deviceKeys, keepDevice, sixDigits } from '@/components/auth/ClientAuth';

type Step = { superStep?: 'email' | 'totp'; otpId?: string; masked?: string; ticket?: string; setup?: { secret: string; qr: string }; token?: string; user?: never; access?: never; device?: string };

// The Super Admin: email and password, then the email code, then Google Authenticator. Every time.
function SuperLogin() {
  const router = useRouter();
  const reset = useSearchParams().get('reset');
  const { setAuth } = useAuthStore();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<Step | null>(null);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);
  const at = step?.superStep;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!at && (!email.trim() || !password)) return setError('Enter your email and password');
    if (at && code.length !== 6) return setError('Enter the 6-digit code');
    setBusy(true); setError(''); setOk('');
    const device = deviceKeys();
    try {
      const { data } = await (!at ? api.post<Step>('/auth/login', { identifier: email.trim(), password, app: 'crm', door: 'super', device })
        : at === 'email' ? api.post<Step>('/auth/super/email', { otpId: step.otpId, code, device }) : api.post<Step>('/auth/super/totp', { ticket: step.ticket, code, device }));
      setCode('');
      if (data.token && data.user) {
        keepDevice(data.device); localStorage.setItem('crm_door', 'super');
        setAuth(data.user, data.token, data.access ?? null);
        router.push('/dashboard');
      } else { setStep(data); setPassword(''); }
    } catch (err) { setCode(''); setError(apiMessage(err)); } finally { setBusy(false); }
  };
  const again = () => { setStep(null); setCode(''); setError(''); setOk(''); };
  const resend = async () => { try { await api.post('/auth/otp/resend', { otpId: step?.otpId, app: 'crm' }); setOk('A new code has been sent'); setError(''); } catch (err) { setError(apiMessage(err)); } };

  return (
    <AuthShell>
      <form onSubmit={submit} noValidate key={at ?? 'start'}>
        <h2>{!at ? 'Super Admin' : at === 'email' ? 'Email code' : step?.setup ? 'Set up Google Authenticator' : 'Google Authenticator'}</h2>
        <p className="muted" style={{ margin: '0 0 18px' }}>{!at ? 'This page is only for the Super Admin.' : at === 'email' ? `We sent a 6-digit code to ${step?.masked} (valid for 10 minutes).`
          : step?.setup ? 'Open Google Authenticator on your phone, press +, choose "Scan a QR code" and scan this picture. Then enter the 6 digits the app shows.' : 'Enter the 6 digits that Google Authenticator shows for Vernyr Super Admin.'}</p>
        <Notice error={error} ok={ok || (!at && reset ? 'Your password has been changed. Please log in.' : undefined)} />
        {!at ? <>
          <div className="f"><label htmlFor="em">Email</label><input id="em" type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          <PasswordField id="pw" label="Password" value={password} onChange={setPassword} />
          <div className="row between" style={{ margin: '4px 0 16px' }}><span /><Link href="/forgot?super=1">Forgot password?</Link></div>
        </> : <>
          {step?.setup ? <div style={{ margin: '0 0 16px' }}>{/* eslint-disable-next-line @next/next/no-img-element */}<img src={step.setup.qr} alt="QR code for Google Authenticator" width={220} height={220} />
            <div className="small muted">Cannot scan? Enter this key in the app: <span className="mono" style={{ wordBreak: 'break-all' }}>{step.setup.secret}</span></div></div> : null}
          <div className="f"><label htmlFor="code">6-digit code</label><input id="code" className="otp-input" inputMode="numeric" maxLength={6} autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(sixDigits(e.target.value))} /></div>
        </>}
        <button className="btn primary" type="submit" disabled={busy}>{busy ? 'Please wait...' : at ? 'Continue' : 'Login'}</button>
        {at ? <div className="row between" style={{ marginTop: 14 }}><a href="#" onClick={(e) => { e.preventDefault(); again(); }}>Start again</a>{at === 'email' ? <button type="button" className="btn ghost sm" onClick={resend}>Send a new code</button> : null}</div>
          : <p className="small muted" style={{ marginTop: 14 }}>You have 3 tries. After 3 wrong ones the login is locked for 24 hours.</p>}
      </form>
    </AuthShell>
  );
}

export default function Page() {
  return <Suspense><SuperLogin /></Suspense>;
}
