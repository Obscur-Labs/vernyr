'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { isAxiosError } from 'axios';
import api from '@/lib/api';

/** Public check of a signed document: the visitor gives their details and confirms an email code. From the QR code the original opens at once;
 *  by Document ID the request goes to the counsellor, who approves it, and the emailed link (`#view=`) opens the original. */

interface Found { valid: boolean; doc_code?: string; document?: string; from_qr?: boolean }
interface Result {
  doc_code: string; document: string; version: string; signed_ist: string; signer: string;
  file_intact: boolean | null; record_intact: boolean | null; pdf_sha256?: string; view: string | null;
}
interface Waiting { pending: true; doc_code: string; masked: string }
type Errors = Record<string, string>;
const FIELDS = [
  { k: 'name', label: 'Your full name', max: 100, auto: 'name' },
  { k: 'organisation', label: 'Organisation name', max: 150, auto: 'organization' },
  { k: 'designation', label: 'Designation', max: 100, auto: 'organization-title' },
  { k: 'purpose', label: 'Purpose of verification', max: 300, auto: 'off', hint: 'For example: university admission, visa application, education loan' },
  { k: 'email', label: 'Email', max: 120, auto: 'email', type: 'email', hint: 'We send a 6-digit code to this address' },
  { k: 'mobile', label: 'Mobile number', max: 20, auto: 'tel', type: 'tel', hint: 'With the country code, for example +91 98765 43210' },
];

function failure(e: unknown): { text: string; fields: Errors } {
  const d = isAxiosError(e) ? (e.response?.data as { error?: string; message?: string; errors?: Errors } | undefined) : undefined;
  return { text: d?.error ?? d?.message ?? 'This could not be done right now. Please try again.', fields: d?.errors ?? {} };
}

export function VerifyDocument() {
  const q = useSearchParams();
  const linkId = (q.get('id') ?? '').trim(), k = (q.get('k') ?? '').trim();
  const [typed, setTyped] = useState(''), [id, setId] = useState(linkId);
  const [found, setFound] = useState<Found | null>(null);
  const [form, setForm] = useState<Record<string, string>>({}), [agree, setAgree] = useState(false), [errs, setErrs] = useState<Errors>({});
  const [otp, setOtp] = useState<{ id: string; masked: string } | null>(null), [code, setCode] = useState(''), [wait, setWait] = useState(false);
  const [res, setRes] = useState<Result | null>(null), [pdf, setPdf] = useState('');
  const [sent, setSent] = useState<Waiting | null>(null), [opening, setOpening] = useState(false);
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState('');

  const run = useCallback(async (fn: () => Promise<void>) => {
    setBusy(true); setMsg(''); setErrs({});
    try { await fn(); } catch (e) { const f = failure(e); setErrs(f.fields); setMsg(f.text); } finally { setBusy(false); }
  }, []);
  const look = useCallback((code: string) => run(async () => { setFound((await api.get<Found>('/legal/verify', { params: { id: code, k: k || undefined } })).data); }), [k, run]);
  useEffect(() => { if (linkId) look(linkId); }, [linkId, look]);
  useEffect(() => () => { if (pdf) URL.revokeObjectURL(pdf); }, [pdf]);

  const show = useCallback(async (data: Result) => {
    setRes(data);
    if (data.view) setPdf(URL.createObjectURL((await api.post<Blob>('/legal/verify/document', { view: data.view }, { responseType: 'blob' })).data));
  }, []);
  useEffect(() => {
    const view = /^#view=([0-9a-f]{64})$/.exec(window.location.hash)?.[1];
    if (!view) return;
    setOpening(true);
    run(async () => { await show((await api.post<Result>('/legal/verify/result', { view })).data); }).finally(() => setOpening(false));
  }, [run, show]);

  const send = () => run(async () => {
    const { data } = await api.post<{ otp_id: string; masked: string }>('/legal/verify/code', { id, k: k || undefined, ...form, agree });
    setOtp({ id: data.otp_id, masked: data.masked }); setCode(''); setWait(true); setTimeout(() => setWait(false), 30000);
  });
  const confirm = () => run(async () => {
    const { data } = await api.post<Result | Waiting>('/legal/verify/confirm', { otp_id: otp?.id, code: code.trim() });
    if ('pending' in data) setSent(data); else await show(data);
  });

  const note = msg && !Object.keys(errs).length ? <div className="p-banner err" role="alert">{msg}</div> : null;
  const head = <>
    <p style={{ margin: '0 0 18px' }}><b>La Europa Education</b></p>
    <h1 style={{ margin: '0 0 6px' }}>Verify a signed document</h1>
  </>;

  if (sent) return <>
    {head}
    <div className="p-banner ok" role="status" style={{ marginTop: 14 }}><div className="grow"><b>Request sent</b>
      <div>A La Europa Education counsellor will check your details for document <b>{sent.doc_code}</b>. Once approved, a link to the original document is emailed to <b>{sent.masked}</b> automatically.</div></div></div>
  </>;
  if (res) {
    const broken = res.file_intact === false || res.record_intact === false, unsure = !broken && res.file_intact !== true;
    const yes = (ok: boolean | null) => (ok === true ? <span className="badge green">Yes</span> : ok === false ? <span className="badge red">No</span> : <span className="badge grey">Not checked</span>);
    const rows: [string, React.ReactNode][] = [['Document ID', <b key="i">{res.doc_code}</b>], ['Document', `${res.document}, ${res.version}`], ['Signed by', res.signer], ['Signed on', res.signed_ist],
      ['Stored original is unchanged', yes(res.file_intact)], ['Signing record is unchanged', yes(res.record_intact)], ['SHA-256 of the original PDF', <code key="h" style={{ overflowWrap: 'anywhere' }}>{res.pdf_sha256}</code>]];
    return <>
      {head}
      <div className={`p-banner ${broken ? 'err' : unsure ? 'warn' : 'ok'}`} role="status" style={{ marginTop: 14 }}><div className="grow">
        <b>{broken ? 'Integrity check failed' : unsure ? 'Document found, full check not possible now' : 'Genuine: signed on the La Europa Education portal'}</b>
        <div>{broken ? 'The stored copy or its record no longer matches what was recorded at signing. Please contact La Europa Education.' : unsure ? 'The stored original could not be read at this moment. Please try again later.'
          : 'The original is shown below. Compare it with the copy you were given: the original is what counts.'}</div></div></div>
      <div className="p-card" style={{ marginBottom: 18 }}><div className="bd flush">{rows.map(([a, b]) => (
        <div key={a} className="rowx" style={{ flexWrap: 'wrap' }}><span className="small muted" style={{ flex: '0 0 210px' }}>{a}</span><span style={{ flex: '1 1 220px', minWidth: 0 }}>{b}</span></div>))}</div></div>
      {note}
      {pdf ? <><p style={{ margin: '0 0 14px' }}><a className="btn primary" href={pdf} target="_blank" rel="noopener noreferrer">Open the original document</a></p>
        {navigator.pdfViewerEnabled ? <iframe src={pdf} title={`Original document ${res.doc_code}`} style={{ width: '100%', height: '80vh', border: '1px solid var(--line)', borderRadius: 16, background: 'var(--white)' }} /> : null}</>
        : busy && res.view ? <p className="muted">Loading the original document...</p> : null}
    </>;
  }
  if (opening) return <>{head}<p className="muted">Opening the document...</p></>;
  if (!found?.valid) return <>
    {head}
    <p className="muted" style={{ margin: '0 0 18px' }}>Scan the QR code printed on the signed PDF to see the original right away. Or enter the Document ID: a La Europa Education counsellor checks your request, and the document is emailed to you once approved.</p>
    {note}
    {found ? <div className="p-banner err" role="alert"><div className="grow"><b>Not found</b><div>{k ? 'This QR code was not made by La Europa Education, or it was read wrongly. Please scan it again.' : 'La Europa Education has no signed document with this ID. Please check the ID and try again.'}</div></div></div> : null}
    {linkId && busy ? <p className="muted">Checking...</p> : <form className="p-card" onSubmit={(e) => { e.preventDefault(); setId(typed.trim()); look(typed.trim()); }}><div className="bd">
      <div className="f"><label htmlFor="v-id">Document ID</label>
        <input id="v-id" className="input" maxLength={40} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="LE-SD-2026-00001" value={typed} onChange={(e) => setTyped(e.target.value)} /></div>
      <button className="btn" style={{ marginTop: 14 }} disabled={busy || !typed.trim()}>Continue</button></div></form>}
  </>;
  return <>
    {head}
    <p className="muted" style={{ margin: '0 0 18px' }}>{found.document} · <b>{found.doc_code}</b></p>
    {note}
    <form className="p-card" noValidate onSubmit={(e) => { e.preventDefault(); if (otp) confirm(); else send(); }}><div className="bd">
      {otp ? <>
        <p style={{ marginTop: 0 }}>We sent a 6-digit code to <b>{otp.masked}</b>. It is valid for 10 minutes.</p>
        <div className="f" style={{ marginTop: 14 }}><label htmlFor="v-code">Code from the email</label><input id="v-code" className="input otp-in" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus value={code} onChange={(e) => setCode(e.target.value)} /></div>
        <div className="row" style={{ gap: 8, marginTop: 16, flexWrap: 'wrap' }}><button className="btn primary" disabled={busy || !/^\d{6}$/.test(code.trim())}>{busy ? 'Checking...' : found.from_qr ? 'Verify and show the document' : 'Confirm and send my request'}</button>
          <button type="button" className="btn" disabled={busy || wait} onClick={send}>Send a new code</button><button type="button" className="btn ghost" disabled={busy} onClick={() => { setOtp(null); setMsg(''); }}>Change my details</button></div>
      </> : <>
        <p style={{ marginTop: 0 }}>Please tell us who is verifying this document.{found.from_qr ? '' : ' A counsellor checks these details before the document is shared.'}</p>
        {FIELDS.map((f) => <div key={f.k} className="f" style={{ marginTop: 14 }}><label htmlFor={`v-${f.k}`}>{f.label}</label>
          <input id={`v-${f.k}`} className="input" type={f.type ?? 'text'} maxLength={f.max} autoComplete={f.auto} aria-invalid={!!errs[f.k]} aria-describedby={`v-${f.k}-m`} value={form[f.k] ?? ''} onChange={(e) => setForm({ ...form, [f.k]: e.target.value })} />
          <div id={`v-${f.k}-m`}>{errs[f.k] ? <span className="msg" role="alert">{errs[f.k]}</span> : f.hint ? <span className="help">{f.hint}</span> : null}</div></div>)}
        <label className="consent" style={{ marginTop: 16 }}><input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> <span>I agree that La Europa Education keeps these details as a record of who verified this document. <Link href="/legal/privacy-policy" target="_blank">Privacy Policy</Link></span></label>
        {errs.agree ? <span className="msg" role="alert">{errs.agree}</span> : null}
        <button className="btn primary" style={{ marginTop: 16 }} disabled={busy || !agree || FIELDS.some((f) => !form[f.k]?.trim())}>{busy ? 'Sending...' : 'Send the code to my email'}</button>
      </>}
    </div></form>
  </>;
}
