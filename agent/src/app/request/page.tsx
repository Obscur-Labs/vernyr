'use client';

import { useState } from 'react';
import Link from 'next/link';
import { POST } from '@/le/api';
import { AuthShell, Notice, PhoneLogo, fieldErrors, msg } from '@/le/auth';
import { LegalLinks } from '@/le/Legal';
import { FormGrid, type Field, type Vals } from '@/le/form';

const FIELDS: Field[] = [
  { k: 'company_name', label: 'Company name', req: true, col: 6, maxlength: 150 },
  { k: 'signatory_name', label: 'Your full name', req: true, col: 6, maxlength: 100 },
  { k: 'email', label: 'Email', type: 'email', req: true, col: 6, maxlength: 120, help: 'This will be your login. The registration link is sent here.' },
  { k: 'phone', label: 'Mobile number', type: 'phone', req: true, col: 6 },
  { k: 'city', label: 'City', col: 6, maxlength: 80 },
  { k: 'message', label: 'About your work (optional)', type: 'textarea', rows: 3, col: 6, maxlength: 1000, placeholder: 'How many students do you send in a year, and to which countries?' },
];
export default function RequestAccess() {
  const [v, setV] = useState<Vals>({ country_code: '+91' }), [err, setErr] = useState<Record<string, string>>({}), [error, setError] = useState(''), [done, setDone] = useState(false), [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr({}); setError('');
    try { await POST('/auth/request', v); setDone(true); } catch (er) { setErr(fieldErrors(er)); setError(msg(er)); } finally { setBusy(false); }
  };
  return (
    <AuthShell>
      {done ? (
        <form onSubmit={(e) => e.preventDefault()}>
          <PhoneLogo />
          <h2>Request sent</h2>
          <p>Thank you. Vernyr checks your request. When it is approved, you get an email with a link to register and set your password.</p>
          <Link className="btn block" href="/login">Back to login</Link>
        </form>
      ) : (
        <form className="wide" onSubmit={submit} noValidate>
          <PhoneLogo />
          <h2>Become a Vernyr agent</h2>
          <p className="muted" style={{ margin: '0 0 16px' }}>Send your request. After approval you get a registration link by email.</p>
          <Notice error={error} />
          <FormGrid fields={FIELDS} vals={v} set={(k, x) => setV((s) => ({ ...s, [k]: x }))} errors={err} />
          <button className="btn primary block" type="submit" disabled={busy}>{busy ? 'Sending...' : 'Send request'}</button>
          <p style={{ marginTop: 14 }}>Already registered? <Link href="/login">Login</Link></p>
          <LegalLinks />
        </form>
      )}
    </AuthShell>
  );
}
