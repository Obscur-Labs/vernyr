'use client';

import { useState } from 'react';
import Link from 'next/link';
import { POST } from '@/le/api';
import { AuthShell, Notice, PasswordField, PhoneLogo, msg, useEnter } from '@/le/auth';
import { LegalLinks } from '@/le/Legal';

export default function Login() {
  const enter = useEnter();
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError('');
    try { enter(await POST('/auth/login', { email: email.trim(), password })); } catch (er) { setError(msg(er)); setBusy(false); }
  };
  return (
    <AuthShell>
      <form onSubmit={submit} noValidate>
        <PhoneLogo />
        <h2>Agent login</h2>
        <p className="muted" style={{ margin: '0 0 16px' }}>For agents approved by Vernyr, and their staff.</p>
        <Notice error={error} />
        <div className="f"><label htmlFor="em">Email</label><input id="em" type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        <PasswordField id="pw1" label="Password" value={password} onChange={setPassword} auto="current-password" />
        <div className="row between" style={{ margin: '6px 0 16px' }}><span /><Link href="/forgot">Forgot password?</Link></div>
        <button className="btn primary block" type="submit" disabled={busy}>{busy ? 'Please wait...' : 'Login'}</button>
        <p style={{ marginTop: 16 }}>No account yet? <Link href="/request"><b>Request access</b></Link></p>
        <LegalLinks />
      </form>
    </AuthShell>
  );
}
