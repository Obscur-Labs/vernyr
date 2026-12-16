'use client';

import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { GET, POST } from '@/le/api';
import { AuthShell, Notice, PasswordField, PhoneLogo, fieldErrors, msg, useEnter } from '@/le/auth';
import { FormGrid, type Vals } from '@/le/form';
import { DETAIL_FIELDS, type Any } from '@/le/a';

/** The registration link from the approval email: company details and a password. */
export default function Invite({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const enter = useEnter();
  const [d, setD] = useState<Any | null>(null), [v, setV] = useState<Vals>({}), [p1, setP1] = useState(''), [p2, setP2] = useState('');
  const [err, setErr] = useState<Record<string, string>>({}), [error, setError] = useState(''), [ok, setOk] = useState(''), [busy, setBusy] = useState(false), [agree, setAgree] = useState(false);
  const base = `/auth/invite/${encodeURIComponent(token)}`;
  useEffect(() => {
    GET(base).then((r) => { setD(r); setV({ company_name: r.company_name, country_code: r.country_code || '+91', phone: r.phone, registration_no: r.registration_no, address: r.address, signatory_name: r.signatory_name, designation: r.designation }); })
      .catch((e) => setD({ valid: false, message: msg(e) }));
  }, [base]);
  const ask = async () => { try { const r = await POST(`${base}/request-new`); setOk(r.message || 'Your request was sent. You get a new link by email.'); } catch (e) { setError(msg(e)); } };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr({}); setError('');
    try { enter(await POST(`${base}/accept`, { ...v, password: p1, confirm: p2, agree })); } catch (er) { setErr(fieldErrors(er)); setError(msg(er)); setBusy(false); }
  };
  if (!d) return <AuthShell><div className="empty">Loading...</div></AuthShell>;
  if (!d.valid) return (
    <AuthShell><form onSubmit={(e) => e.preventDefault()}>
      <PhoneLogo /><h2>This link cannot be used</h2><Notice error={error} ok={ok} /><p>{d.message}</p>
      {d.can_ask && !ok ? <button className="btn primary block" type="button" onClick={ask}>Ask for a new link</button> : null}
      <p style={{ marginTop: 14 }}><Link href="/login">Go to login</Link></p></form></AuthShell>
  );
  return (
    <AuthShell>
      <form className="wide" onSubmit={submit} noValidate>
        <PhoneLogo />
        <h2>Register your company</h2>
        <p className="muted" style={{ margin: '0 0 16px' }}>Your login email is <b>{d.email}</b>. These details are printed in the Agent Declaration & Consent that you sign in the next step.</p>
        <Notice error={error} />
        <FormGrid fields={DETAIL_FIELDS} vals={v} set={(k, x) => setV((s) => ({ ...s, [k]: x }))} errors={err} />
        <div style={{ height: 16 }} />
        <PasswordField id="p1" label="Password (at least 8 characters, with a letter and a number)" value={p1} onChange={setP1} error={err.password} />
        <PasswordField id="p2" label="Confirm password" value={p2} onChange={setP2} error={err.confirm} />
        <label className={`consent${err.agree ? ' err' : ''}`}><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
          <span>I agree to the <a href="/constitution" target="_blank" rel="noopener">Agent Constitution</a> and to the <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>. I can read and download both in full.</span></label>
        <button className="btn primary block" type="submit" disabled={busy || !agree}>{busy ? 'Please wait...' : 'Register and continue'}</button>
      </form>
    </AuthShell>
  );
}
