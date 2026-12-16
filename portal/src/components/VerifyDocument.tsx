'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { isAxiosError } from 'axios';
import api from '@/lib/api';

/** Public check of a signed document, by Document ID and / or the PDF itself. The PDF is hashed in the browser and never uploaded. */

interface Result {
  valid: boolean; doc_code?: string; signed_ist?: string; initials?: string; versions?: string; pdf_sha256?: string;
  stored_file_intact?: boolean | null; record_sealed?: boolean | null; file_matches?: boolean;
}
async function sha256(file: File) {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function verdict(r: Result, hasId: boolean): { tone: 'ok' | 'err' | 'warn' | 'info'; title: string; text: string } {
  if (!r.valid) return hasId
    ? { tone: 'err', title: 'Document ID not found', text: 'La Europa Education has no signed document with this ID. Check the ID printed on the first page of the PDF and try again.' }
    : { tone: 'err', title: 'This PDF is not in our records', text: 'It was not signed on our portal, or the file was changed or saved again after signing. Enter the Document ID printed on it to see the original record.' };
  if (r.stored_file_intact === false || r.record_sealed === false)
    return { tone: 'err', title: 'Integrity check failed', text: 'This document is in our records, but the stored copy no longer matches what was recorded at signing. Please contact La Europa Education.' };
  if (r.file_matches === false)
    return { tone: 'err', title: 'This PDF is not the signed original', text: 'The Document ID is real, but the PDF you chose is different from the one that was signed. It may have been edited, printed to PDF or saved again.' };
  if (r.stored_file_intact !== true)
    return { tone: 'warn', title: 'Document found, full check not possible now', text: `${r.file_matches ? 'Your PDF matches the fingerprint recorded at signing, but our' : 'Our'} stored copy could not be read at this moment. Please try again later.` };
  if (r.file_matches) return { tone: 'ok', title: 'Verified: this is the signed original', text: 'Your PDF is exactly the file that was made and locked when the document was signed.' };
  return { tone: 'info', title: 'This Document ID is genuine', text: 'To be sure that the PDF you have is the original, choose it above as well. An ID alone does not prove that a copy was not edited.' };
}

export function VerifyDocument() {
  const fromLink = useSearchParams().get('id') ?? '';
  const [id, setId] = useState(fromLink), [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [done, setDone] = useState<{ r: Result; hasId: boolean } | null>(null);

  const check = useCallback(async (code: string, pdf: File | null) => {
    setBusy(true); setError(''); setDone(null);
    try {
      const hash = pdf ? await sha256(pdf) : undefined;
      const { data } = await api.get<Result>('/legal/verify', { params: { id: code || undefined, hash } });
      setDone({ r: data, hasId: !!code });
    } catch (e) {
      const status = isAxiosError(e) ? e.response?.status : undefined;
      setError(status === 429 ? 'Too many checks from this network. Please wait a minute and try again.' : 'The check could not be done right now. This says nothing about the document. Please try again.');
    } finally { setBusy(false); }
  }, []);
  // the link printed in the PDF carries the Document ID
  useEffect(() => { if (fromLink) check(fromLink.trim(), null); }, [fromLink, check]);

  const v = done && verdict(done.r, done.hasId);
  const r = done?.r;
  const yes = (ok: boolean | null | undefined) => (ok === true ? <span className="badge green">Yes</span> : ok === false ? <span className="badge red">No</span> : <span className="badge grey">Not checked</span>);
  const rows: [string, React.ReactNode][] = r?.valid ? [
    ['Document ID', <b key="id">{r.doc_code}</b>], ['Document', r.versions], ['Signed on', r.signed_ist], ['Signer (initials only)', r.initials],
    ['Your PDF is the signed original', yes(r.file_matches)], ['Our stored copy is unchanged', yes(r.stored_file_intact)], ['Signing record is unchanged', yes(r.record_sealed)],
    ['SHA-256 of the signed PDF', <code key="h" style={{ overflowWrap: 'anywhere' }}>{r.pdf_sha256}</code>],
  ] : [];
  return (
    <>
      <p style={{ margin: '0 0 18px' }}><b>La Europa Education</b></p>
      <h1 style={{ margin: '0 0 6px' }}>Verify a signed document</h1>
      <p className="muted" style={{ margin: '0 0 18px' }}>Check that a document was signed on the La Europa Education student portal and was not changed afterwards. Anyone can use this page; no login is needed.</p>
      <form className="p-card" style={{ marginBottom: 18 }} onSubmit={(e) => { e.preventDefault(); check(id.trim(), file); }}><div className="bd">
        <div className="f"><label htmlFor="v-id">Document ID</label>
          <input id="v-id" className="input" maxLength={40} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="LE-SD-2026-00001" value={id} onChange={(e) => { setId(e.target.value); setDone(null); }} />
          <div className="small muted" style={{ marginTop: 4 }}>Printed at the top of every page of the signed PDF.</div></div>
        <div className="f" style={{ marginTop: 14 }}><label htmlFor="v-file">Signed PDF (recommended)</label>
          <input id="v-file" className="input" type="file" accept="application/pdf,.pdf" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setDone(null); }} />
          <div className="small muted" style={{ marginTop: 4 }}>The file is checked on your device. It is not uploaded.</div></div>
        <button className="btn primary" style={{ marginTop: 16 }} disabled={busy || (!id.trim() && !file)}>{busy ? 'Checking...' : 'Verify'}</button>
      </div></form>
      <div aria-live="polite">
        {error ? <div className="p-banner warn">{error}</div> : null}
        {v ? <div className={`p-banner ${v.tone}`}><div className="grow"><b>{v.title}</b><div>{v.text}</div></div></div> : null}
        {rows.length ? <div className="p-card"><div className="bd flush">{rows.map(([k, x]) => (
          <div key={k} className="rowx" style={{ flexWrap: 'wrap' }}><span className="small muted" style={{ flex: '0 0 210px' }}>{k}</span><span style={{ flex: '1 1 220px', minWidth: 0 }}>{x}</span></div>))}</div></div> : null}
      </div>
    </>
  );
}
