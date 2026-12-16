'use client';

import { GET, POST } from '@/le/api';
import { Kv, Loaded, logout, refreshMe, useLoad, useMe } from '@/le/a';
import { downloadAgreement } from '@/le/Gate';
import { fmtDT } from '@/le/format';
import { formModal } from '@/le/form';
import { toast } from '@/le/ui';
import { TOKEN_KEY } from '@/lib/api';

export default function Account() {
  const me = useMe((s) => s.me);
  const st = useLoad(() => GET('/agreement'), []);
  const password = async () => {
    const r = await formModal<{ token: string }>({ title: 'Change password', size: 'sm', fields: [{ k: 'current', label: 'Current password', type: 'password', req: true, col: 6 },
      { k: 'password', label: 'New password', type: 'password', req: true, col: 6, help: 'At least 8 characters, with a letter and a number' }, { k: 'confirm', label: 'Confirm new password', type: 'password', req: true, col: 6 }], save: (v) => POST('/password', v) });
    if (r) { localStorage.setItem(TOKEN_KEY, r.token); toast('Password changed', 'ok'); refreshMe(); }
  };
  if (!me) return null;
  const d = me.details;
  return (
    <>
      <div className="page-head"><div className="grow"><h1>Account</h1><div className="sub">{me.code}</div></div><button className="btn" onClick={password}>Change password</button><button className="btn" onClick={logout}>Logout</button></div>
      <div className="a-stack">
        <div className="card"><div className="hd"><h2>Company details</h2></div><div className="bd"><div className="kv">
          <Kv k="Company name">{d.company}</Kv><Kv k="Registration number">{d.registration}</Kv><Kv k="Authorised signatory">{d.signatory}</Kv><Kv k="Email">{d.email}</Kv><Kv k="Mobile number">{d.phone}</Kv><Kv k="Your counsellor">{me.counsellor?.name}</Kv><Kv k="Address" full>{d.address}</Kv></div>
          <p className="small muted" style={{ marginBottom: 0 }}>These details are part of your signed document. To change them, write to your counsellor in the chat.</p></div></div>
        <div className="card"><div className="hd"><h2 className="grow">Agent Constitution (Terms & Conditions)</h2><button className="btn sm" onClick={downloadAgreement}>Download signed PDF</button></div><div className="bd">
          <Loaded state={st}>{(a) => <div className="kv"><Kv k="Document ID">{a.doc_code}</Kv><Kv k="Version">{a.version}</Kv><Kv k="Signed by">{a.typed_name}</Kv><Kv k="Signed on">{fmtDT(a.signed_at)}</Kv><Kv k="Fingerprint (SHA-256)" full><span className="small" style={{ wordBreak: 'break-all' }}>{a.sha256}</span></Kv></div>}</Loaded></div></div>
      </div>
    </>
  );
}
