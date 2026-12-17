'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuthStore } from '@/stores/authStore';
import api from '@/lib/api';
import { AuthShell, Notice, PasswordField, apiMessage, deviceKeys, keepDevice } from '@/components/auth/ClientAuth';

type LoginResult = { token?: string; user?: never; access?: { permissions?: Record<string, { read?: boolean }> } };
const ROLES: [string, string][] = [['admin', 'Admin (Owner)'], ['manager', 'Manager'], ['counsellor', 'Counsellor']];

// Each role has its own door. A new system waits for the approval of the Super Admin, who signs in at /super.
function Login() {
  const router = useRouter();
  const params = useSearchParams();
  const { setAuth } = useAuthStore();
  const [door, setDoor] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [hp, setHp] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!door) return setError('Choose your role first');
    if (!username.trim()) return setError('Enter your username or email');
    if (!password) return setError('Enter your password');
    setBusy(true); setError('');
    try {
      const { data } = await api.post<LoginResult>('/auth/login', { identifier: username.trim(), password, remember, hp, app: 'crm', door, device: deviceKeys() });
      if (!data.access?.permissions?.dashboard?.read || !data.token || !data.user) { setError('Invalid login or password'); return; }
      localStorage.setItem('crm_door', door);
      setAuth(data.user, data.token, data.access as never);
      router.push('/dashboard');
    } catch (err) {
      const d = (err as { response?: { data?: { code?: string; device?: string } } }).response?.data;
      if (d?.code === 'device_pending') { keepDevice(d.device); if (waiting) setError('Not approved yet. Please ask the Super Admin.'); setWaiting(true); } else { setWaiting(false); setError(apiMessage(err)); }
    } finally {
      setBusy(false);
    }
  };

  if (waiting) return (
    <AuthShell>
      <form onSubmit={submit} noValidate>
        <h2>Waiting for approval</h2>
        <p style={{ margin: '0 0 12px' }}>Your password is right, but this is a new system. The Super Admin has been told and must approve it before you can log in.</p>
        <p className="muted" style={{ margin: '0 0 18px' }}>This is needed only once on this browser. After the approval, press the button.</p>
        <Notice error={error} />
        <button className="btn primary" type="submit" disabled={busy}>{busy ? 'Checking...' : 'I am approved, log in'}</button>
        <p style={{ marginTop: 14 }}><a href="#" onClick={(e) => { e.preventDefault(); setWaiting(false); setPassword(''); setError(''); }}>Back to login</a></p>
      </form>
    </AuthShell>
  );

  return (
    <AuthShell>
      <form onSubmit={submit} noValidate>
        <h2>Log in</h2>
        <p className="muted" style={{ margin: '0 0 18px' }}>Staff access only. Ask Admin for an account.</p>
        <Notice error={error} ok={params.get('reset') ? 'Your password has been changed. Please log in.' : undefined} />
        <div className="f">
          <label id="role">I am</label>
          <div className="row" role="radiogroup" aria-labelledby="role" style={{ gap: 8 }}>
            {ROLES.map(([k, label]) => <button key={k} type="button" role="radio" aria-checked={door === k} className={`chip${door === k ? '' : ' off'}`} style={{ cursor: 'pointer', minHeight: 40 }} onClick={() => { setDoor(k); setError(''); }}>{label}</button>)}
          </div>
        </div>
        <div className="f">
          <label htmlFor="em">Username or email</label>
          <input id="em" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
            value={username} onChange={(e) => setUsername(e.target.value)} />
        </div>
        <PasswordField id="pw" label="Password" value={password} onChange={setPassword} />
        <div className="row between" style={{ margin: '4px 0 16px' }}>
          <label className="row" style={{ gap: 6 }}>
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Remember me (7 days)
          </label>
          <Link href="/forgot">Forgot password?</Link>
        </div>
        <input name="hp" className="hp-field" tabIndex={-1} autoComplete="off" aria-hidden="true" value={hp} onChange={(e) => setHp(e.target.value)} />
        <button className="btn primary" type="submit" disabled={busy}>{busy ? 'Logging in...' : 'Login'}</button>
        <p className="small muted" style={{ marginTop: 14 }}>You have 3 tries. After 3 wrong ones the login is locked for 24 hours.</p>
      </form>
    </AuthShell>
  );
}

export default function LoginPage() {
  return <Suspense><Login /></Suspense>;
}
