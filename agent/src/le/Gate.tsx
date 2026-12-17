'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { GET, POST, PUT, download } from './api';
import { showError, toast } from './ui';
import { FormGrid, type Vals } from './form';
import { DETAIL_FIELDS, Kv, logout, refreshMe, type AMe, type Any } from './a';
import { fieldErrors } from './auth';

/** The first login: check the company details, read the Agent Declaration & Consent, sign it with name and email code. It accepts the public Agent Constitution (/constitution). Asked again only for a new version. */

const tz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return ''; } };
export const downloadAgreement = () => download('/agreement.pdf', 'Vernyr-Agent-Declaration.pdf').catch(showError);
const Head = ({ step }: { step: string }) => <div className="gate-hd"><div className="logo">{/* eslint-disable-next-line @next/next/no-img-element */}<img className="mark" src="/brand/vernyr-icon.svg" alt="" width={34} height={34} />Vernyr</div><span className="grow" /><span className="small">{step}</span></div>;

function useRead(ref: React.RefObject<HTMLDivElement | null>) {
  const [pct, setPct] = useState(0), [end, setEnd] = useState(false);
  useEffect(() => {
    const doc = ref.current; if (!doc) return;
    const on = () => {
      const max = doc.scrollHeight - doc.clientHeight, p = max <= 4 ? 100 : Math.min(100, Math.round(doc.scrollTop / max * 100));
      setPct((o) => Math.max(o, p)); if (max <= 4 || doc.scrollTop >= max - 40) setEnd(true);
    };
    doc.addEventListener('scroll', on, { passive: true }); const tm = setTimeout(on, 60); doc.focus();
    return () => { doc.removeEventListener('scroll', on); clearTimeout(tm); };
  }, [ref]);
  return [pct, end] as const;
}

function Details({ me, next, onLater }: { me: AMe; next: () => void; onLater?: () => void }) {
  const o = me.details!; // only the agent signs, never the staff
  const [v, setV] = useState<Vals>({ company_name: o.company, country_code: me.country_code, phone: me.phone, registration_no: o.registration, address: o.address, signatory_name: o.signatory, designation: o.designation });
  const [err, setErr] = useState<Record<string, string>>({}), [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setErr({});
    try { await PUT('/details', v); await refreshMe(); next(); } catch (e) { setErr(fieldErrors(e)); showError(e); setBusy(false); }
  };
  return (
    <div className="gate-card sign-card" role="dialog" aria-modal="true" aria-labelledby="gt">
      <Head step="Step 1 of 2" />
      <div className="gate-title"><h2 id="gt">Please check your company details</h2><div className="small muted">These details are printed in the Agent Declaration & Consent that you sign in the next step.</div></div>
      <div className="gate-doc"><div className="card"><div className="bd">
        <div className="kv" style={{ marginBottom: 16 }}><Kv k="Email">{me.email}</Kv><Kv k="Agent ID">{me.code}</Kv></div>
        <FormGrid fields={DETAIL_FIELDS} vals={v} set={(k, x) => setV((s) => ({ ...s, [k]: x }))} errors={err} /></div></div></div>
      <div className="gate-ft"><div className="row">{onLater ? <button className="btn" onClick={onLater}>Later</button> : <button className="btn" onClick={logout}>Logout</button>}<span className="grow" /><button className="btn primary" disabled={busy} onClick={save}>The details are correct, continue</button></div></div>
    </div>
  );
}

function Sign({ d, back, reload, onDone }: { d: Any; back: () => void; reload: () => void; onDone: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pct, end] = useRead(ref);
  const [name, setName] = useState(''), [code, setCode] = useState(''), [otp, setOtp] = useState(''), [sent, setSent] = useState(''), [wait, setWait] = useState(false), [busy, setBusy] = useState(false), [res, setRes] = useState<Any | null>(null);
  const t0 = useRef(Date.now());
  const same = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const why = !end ? 'Read to the end' : same(name) !== same(d.details.signatory) ? `Type the full name: ${d.details.signatory}` : !otp ? 'Send the code to your email' : !/^\d{6}$/.test(code.trim()) ? 'Enter the 6-digit code' : '';
  const send = async () => {
    setWait(true);
    try { const r = await POST('/agreement/code'); setOtp(r.otp_id); setCode(''); setSent(`Code sent to ${r.masked}. Valid for 10 minutes.`); setTimeout(() => setWait(false), 30000); } catch (e) { showError(e); setWait(false); }
  };
  const sign = async () => {
    setBusy(true);
    try {
      setRes(await POST('/agreement/sign', { document_hash: d.hash, typed_name: name.trim(), otp_id: otp, code: code.trim(), scrolled_to_end: end, scroll_percent: pct, time_spent_sec: Math.round((Date.now() - t0.current) / 1000), client: { timezone: tz(), locale: navigator.language } }));
    } catch (e) { showError(e); setBusy(false); if ((e as Any).data?.code === 'stale') reload(); }
  };
  if (res) return (
    <div className="gate-card sign-card"><Head step="Done" />
      <div className="sign-done"><div className="tick">✓</div><h2>{res.first ? 'Your agent account is active' : 'Signed and locked'}</h2><p>Thank you. The Agent Declaration & Consent is signed{res.first ? ' and you can add students now' : ''}.</p>
        <p className="small muted">Agent ID: <b>{d.details.code}</b></p>
        <p className="small muted">Document ID: <b>{res.doc_code}</b></p><p className="small muted">The signed copy and the Agent Constitution were sent to your email. You can download them any time in Account.</p>
        <div className="row" style={{ justifyContent: 'center' }}><button className="btn" onClick={downloadAgreement}>Download signed PDF</button><button className="btn primary" onClick={onDone}>Open my portal</button></div></div></div>
  );
  return (
    <div className="gate-card sign-card" role="dialog" aria-modal="true" aria-labelledby="gt">
      <Head step="Step 2 of 2" />
      <div className="gate-title"><h2 id="gt">Please read and sign the Agent Declaration & Consent</h2><div className="small muted">Version {d.version}</div>
        <div className="gate-prog"><i style={{ width: pct + '%' }} /></div><div className="small muted">{end ? 'Thank you for reading. Type the full name and enter the code from your email.' : `Read to the end. The signature is at the bottom. ${pct}%`}</div></div>
      <div className="con-bar"><span className="small grow">You also accept the <b>Agent Constitution, version {d.constitution_version}</b>. Read it before you sign.</span><a className="btn sm" href="/constitution" target="_blank" rel="noopener">Read the Agent Constitution</a></div>
      <div className="gate-doc" tabIndex={0} ref={ref}>
        <div className="legal-md" dangerouslySetInnerHTML={{ __html: d.html }} />
        <section className="sign-box" aria-labelledby="sg">
          <h3 id="sg">Signature</h3>
          <p className="small">{d.statement}</p>
          <div className="f"><label htmlFor="s-name">Full name of the authorised person</label><input id="s-name" className="input" maxLength={100} autoComplete="name" placeholder={d.details.signatory} value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div className="otp-row"><button className="btn" disabled={wait} onClick={send}>{otp ? 'Send a new code' : `Send code to ${d.email_masked}`}</button>
            <input className="input otp-in" inputMode="numeric" maxLength={6} autoComplete="one-time-code" placeholder="6-digit code" disabled={!otp} value={code} onChange={(e) => setCode(e.target.value)} /><span className="small muted">{sent}</span></div>
          <p className="small muted" style={{ marginTop: 10 }}>After you sign, one PDF is made of this document with its audit trail (time, IP address, device). It is locked and cannot be changed. A copy is emailed to you together with the Agent Constitution.</p>
        </section>
      </div>
      <div className="gate-ft"><div className="row"><button className="btn" onClick={back}>Back to details</button><button className="btn ghost" onClick={logout}>Logout</button><span className="grow" />
        <span className="small muted">{why}</span><button className="btn primary" disabled={!!why || busy} onClick={sign}>{busy ? 'Signing...' : 'Sign electronically'}</button></div></div>
    </div>
  );
}

export function Gate({ me, onDone, onLater }: { me: AMe; onDone: () => void; onLater?: () => void }) {
  const [d, setD] = useState<Any | null>(null), [ok, setOk] = useState(false);
  const load = useCallback(async () => {
    try { const r = await GET('/agreement?sign=1'); if (r.signed) onDone(); else setD(r); } catch (e) { showError(e); setOk(false); }
  }, [onDone]);
  useEffect(() => { if (ok) load(); }, [ok, load]);
  if (!ok) return <div className="gate"><Details me={me} onLater={onLater} next={() => { setD(null); setOk(true); }} /></div>;
  return <div className="gate">{d ? <Sign key={d.hash} d={d} back={() => setOk(false)} reload={() => { toast('The document changed. Please read it again.'); load(); }} onDone={onDone} /> : <div className="gate-card"><div className="empty">Loading...</div></div>}</div>;
}
