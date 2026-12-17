'use client';

import { GET, POST, PUT } from '@/le/api';
import { Kv, Loaded, logout, refreshMe, useLoad, useMe, type Any } from '@/le/a';
import { downloadAgreement } from '@/le/Gate';
import { fmtDT } from '@/le/format';
import { formModal, type Vals } from '@/le/form';
import { toast } from '@/le/ui';
import { TOKEN_KEY } from '@/lib/api';

const india = (v: Vals) => v.country !== 'Other';
function BankCard() {
  const st = useLoad(() => GET('/bank'), []);
  const edit = async (b: Any | null) => {
    const r = await formModal<Any>({ title: b ? 'Change bank details' : 'Add bank details', values: { country: 'India', account_type: 'Current', ...b, account_no: '' },
      intro: <p style={{ marginTop: 0 }}>Vernyr pays your commission to this account. The account must be in the legal name of your company.</p>,
      fields: [
        { k: 'country', label: 'Where is the account?', type: 'select', noBlank: true, req: true, opts: [['India', 'In India'], ['Other', 'In another country']], col: 6 },
        { k: 'account_name', label: 'Account holder name', req: true, col: 6, maxlength: 120, help: 'Exactly as at the bank' }, { k: 'bank_name', label: 'Bank name', req: true, col: 3, maxlength: 120 }, { k: 'branch', label: 'Branch', col: 3, maxlength: 150 },
        { k: 'account_no', label: 'Account number / IBAN', req: true, col: 3, maxlength: 40 }, { k: 'account_no_again', label: 'Account number again', req: true, col: 3, maxlength: 40 },
        { k: 'ifsc', label: 'IFSC', req: true, col: 3, maxlength: 11, placeholder: 'HDFC0001234', show: india }, { k: 'account_type', label: 'Account type', type: 'select', noBlank: true, opts: ['Current', 'Savings'], col: 3, show: india },
        { k: 'swift', label: 'SWIFT / BIC', col: 3, maxlength: 11, help: 'Needed for an account outside India' },
        { k: 'password', label: 'Your portal password', type: 'password', req: true, col: 6, help: 'To be sure that it is you' },
      ], save: (v) => PUT('/bank', v) });
    if (r) { toast('Bank details saved', 'ok'); st.reload(); refreshMe(); }
  };
  return <Loaded state={st}>{({ bank: b }) => (
    <div className="card"><div className="hd"><h2 className="grow">Bank account for commission</h2><button className={`btn sm${b ? '' : ' primary'}`} onClick={() => edit(b)}>{b ? 'Change' : 'Add bank details'}</button></div><div className="bd">
      {b ? <><div className="kv"><Kv k="Account holder">{b.account_name}</Kv><Kv k="Bank">{b.bank_name}</Kv><Kv k="Branch">{b.branch}</Kv><Kv k="Account number">{b.account_no}</Kv>{b.country === 'India' ? <><Kv k="IFSC">{b.ifsc}</Kv><Kv k="Account type">{b.account_type}</Kv></> : null}<Kv k="SWIFT / BIC">{b.swift}</Kv><Kv k="Saved on">{fmtDT(b.updated_at)}</Kv></div>
        <p className="small muted" style={{ marginBottom: 0 }}>The account number is stored encrypted. Only the last 4 digits are shown here.</p></>
        : <p style={{ margin: 0 }}>No bank details yet. Add them so that Vernyr can pay your commission.</p>}</div></div>
  )}</Loaded>;
}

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
          <Kv k="Company name">{d.company}</Kv><Kv k="Registration number / GSTIN">{d.registration}</Kv><Kv k="Authorised person">{d.signatory}</Kv><Kv k="Designation">{d.designation}</Kv><Kv k="Email">{d.email}</Kv><Kv k="Mobile number">{d.phone}</Kv><Kv k="Your counsellor">{me.counsellor?.name}</Kv><Kv k="Address" full>{d.address}</Kv></div>
          <p className="small muted" style={{ marginBottom: 0 }}>These details are part of your signed document. To change them, write to your counsellor in the chat.</p></div></div>
        <BankCard />
        <div className="card"><div className="hd"><h2 className="grow">Agent Declaration & Consent</h2><a className="btn sm" href="/constitution" target="_blank" rel="noopener">Read the Agent Constitution</a><button className="btn sm" onClick={downloadAgreement}>Download signed PDF</button></div><div className="bd">
          <Loaded state={st}>{(a) => <div className="kv"><Kv k="Document ID">{a.doc_code}</Kv><Kv k="Version">{a.version}</Kv><Kv k="Agent Constitution accepted">{a.constitution_version ? `Version ${a.constitution_version}` : ''}</Kv><Kv k="Account active since">{fmtDT(me.signed_at)}</Kv><Kv k="Signed by">{a.typed_name}</Kv><Kv k="Signed on">{fmtDT(a.signed_at)}</Kv><Kv k="Fingerprint (SHA-256)" full><span className="small" style={{ wordBreak: 'break-all' }}>{a.sha256}</span></Kv></div>}</Loaded></div></div>
      </div>
    </>
  );
}
