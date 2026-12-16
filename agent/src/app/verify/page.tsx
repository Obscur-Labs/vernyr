'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { GET } from '@/le/api';
import { AuthShell, PhoneLogo, msg } from '@/le/auth';
import { Kv, type Any } from '@/le/a';
import { fmtDT, qs } from '@/le/format';

/** Where the QR code on a signed Agent Declaration & Consent leads. */
function Result() {
  const q = useSearchParams();
  const id = q.get('id'), k = q.get('k');
  const [d, setD] = useState<Any | null>(null), [error, setError] = useState('');
  useEffect(() => { GET(`/auth/verify${qs({ id, k })}`).then(setD).catch((e) => setError(msg(e))); }, [id, k]);
  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <PhoneLogo /><h2>Document check</h2>
      {error ? <div className="err-box">{error}</div> : !d ? <p className="muted">Checking...</p> : <>
        {d.intact ? <div className="ok-box" style={{ marginBottom: 16 }}><b>Genuine.</b> This document was signed on Vernyr and has not been changed.</div> : d.intact === null ? <div className="warn-box" style={{ marginBottom: 16 }}>This document is registered at Vernyr, but the stored file could not be read just now. Please try again later.</div>
          : <div className="err-box" style={{ marginBottom: 16 }}><b>Not intact.</b> The stored document does not match its signature record. Please contact Vernyr.</div>}
        <div className="kv" style={{ gridTemplateColumns: '1fr' }}><Kv k="Document">{d.document} (version {d.version})</Kv><Kv k="Accepted with it">{d.constitution_version ? `Agent Constitution (version ${d.constitution_version})` : ''}</Kv><Kv k="Document ID">{d.doc_code}</Kv><Kv k="Company">{d.company}</Kv><Kv k="Signed by">{d.signer}</Kv><Kv k="Signed on">{/T/.test(d.signed_on) ? fmtDT(d.signed_on) : d.signed_on}</Kv>
          <Kv k="Fingerprint (SHA-256)"><span className="small" style={{ wordBreak: 'break-all' }}>{d.fingerprint}</span></Kv></div></>}
    </form>
  );
}
export default function Page() { return <AuthShell><Suspense><Result /></Suspense></AuthShell>; }
