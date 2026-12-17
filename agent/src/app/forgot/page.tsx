'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { POST } from '@/le/api';
import { toast } from '@/le/ui';
import { AuthShell, Notice, PasswordField, PhoneLogo, msg } from '@/le/auth';

export default function Forgot() {
  const router = useRouter();
  const [email, setEmail] = useState(''), [codeId, setCodeId] = useState<string | null>(null);
  const [code, setCode] = useState(''), [p1, setP1] = useState(''), [p2, setP2] = useState('');
  const [error, setError] = useState(''), [ok, setOk] = useState('');
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    try { const r = await POST('/auth/forgot', { email: email.trim() }); setCodeId(r.code_id); setOk(r.message); setError(''); } catch (er) { setError(msg(er)); }
  };
  const save = async () => {
    try { await POST('/auth/reset', { code_id: codeId, code: code.trim(), password: p1, confirm: p2 }); toast('Your password is changed. Please log in.', 'ok'); router.push('/login'); } catch (er) { setError(msg(er)); }
  };
  return (
    <AuthShell>
      <form onSubmit={send} noValidate>
        <PhoneLogo />
        <h2>Forgot password</h2>
        <p className="muted" style={{ margin: '0 0 16px' }}>Enter your email. We will send you a 6-digit code (valid 10 minutes).</p>
        <Notice error={error} ok={ok} />
        <div className="f"><label htmlFor="fe">Email</label><input id="fe" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        <button className={`btn block ${codeId ? '' : 'primary'}`} type="submit">{codeId ? 'Email the code again' : 'Email me a code'}</button>
        {codeId ? (
          <div style={{ marginTop: 16 }}>
            <div className="f"><label htmlFor="rc">6-digit code</label><input id="rc" className="otp-input" inputMode="numeric" maxLength={6} autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} /></div>
            <PasswordField id="r1" label="New password (at least 8 characters, with a letter and a number)" value={p1} onChange={setP1} />
            <PasswordField id="r2" label="Confirm new password" value={p2} onChange={setP2} />
            <button className="btn primary block" type="button" onClick={save}>Save new password</button>
          </div>
        ) : null}
        <p style={{ marginTop: 14 }}><Link href="/login">Back to login</Link></p>
      </form>
    </AuthShell>
  );
}
